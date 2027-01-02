import Foundation
import simd

// game/roadwork.js (and what it builds from geometry/roadworks.js): a street closed for roadworks.
// A striped trestle in two halves across each end, a scatter of cones, a hole with a sawhorse at
// either end of it, rubble in the lanes, and two workers standing over it. The taxi barrels through
// on the road: it smashes the trestle at both ends, bounces over the rubble, and goes through the
// cones and the sawhorses.
//
// **Ambient traffic routes around it; the taxi has never heard of it.** The closure is two lane
// ids handed to `setClosedLanes` (Sim/Traffic.swift), where they zero the weight of any turn that
// would enter them, and to `setRoadworkLanes` (game/route.js), which makes them cheap to the taxi's
// router. Smashing the first trestle is the Stuntman combo (main.js, `roadwork.onSmash`).
//
// Scheduling is off the difficulty curve: one zone a run, one cooldown, and it packs up once the
// taxi has been through and the crew has gone.
//
// `?roadworks=classic` (ROADWORKS_MODE 'classic': the plywood ramp, `launchHop` off the trestle,
// one full-width trestle, the spoil heap) is not ported: every `BARREL` test below is taken as true.

/// The constants of game/roadwork.js and geometry/roadworks.js, under one name so none of them can
/// clash with another file's.
private enum RWK {
    // The bounce. Render-only, on the car's `jolt`, `joltRoll`, `joltPitch` (which the sim adds into
    // the pose it draws), so the taxi's simulated position never leaves the lane. At play zoom 0.22
    // is under two pixels of chassis, which is why the pitch and roll carry most of it.
    static let DEBRIS_Y = 0.22
    static let DEBRIS_PITCH = 0.09
    static let DEBRIS_ROLL = 0.07
    static let DEBRIS_W = 19.0            // rad/s
    static let DEBRIS_DECAY = 5.5
    static let DEBRIS_LIFE = 1.1          // seconds before a bounce is written back to exactly zero
    static let BUMP_RUBBLE = 1.0          // relative sizes of what the taxi hits
    static let BUMP_TRESTLE = 1.25
    static let BUMP_HORSE = 0.55
    // Rubble piles: one a lane in every stretch the works leave free, this far off the trestles and
    // the hole.
    static let RUBBLE_CLEAR = 2.9
    static let RUBBLE_HIT_R = 1.3         // the pile's own reach plus half a car's width
    static let HORSE_GAP = 0.45           // clear of the hole's end, so a foot does not stand in it
    static let HORSE_KNOCK_R = 1.2 + SAWHORSE_HALF_W   // has to reach a sawhorse's ends, not only its middle
    static let HORSE_POWER = 0.65         // heavier than a cone: the same hit throws it less far

    static let FIRST_WAIT = (40.0, 75.0)  // seconds. A three-to-four minute session sees exactly one.
    static let RETRY_WAIT = 5.0
    static let FADE_IN = 1.1
    static let RISE = 1.1                 // how far under the road the zone starts
    // Packing up. LEAVE_DWELL is measured from the taxi being clear AND the crew being gone.
    static let LEAVE_DWELL = 0.8
    static let FADE_OUT = 1.4
    static let SINK = 1.1                 // matches RISE, so it leaves the way it arrived
    static let WORKER_HOLD = 0.45         // a beat at the kerb, turned round, before they go
    static let WORKER_FADE = 0.5
    static let PLACE_CLEARANCE = 45.0     // how far the taxi has to be for a zone to appear
    static let BARRIER_S = 2.1            // how far along a closed lane its trestle stands
    // BARRIER_S + HOP_LEN + STOP_SETBACK: the run the old launch chain needed, still the filter on
    // the site (a side street with an arterial at one end is 0.33 too short: 22 of 56 side lanes).
    static let RAMP_RUN_NEEDED = BARRIER_S + HOP_LEN + STOP_SETBACK
    static let CONES = 12
    static let MAX_HORSES = 2
    static let WORKERS = 2
    // Two rows, one either side, this far off the road centreline: the near row is squarely in the
    // taxi's way and the far row survives to be seen.
    static let CONE_ROW = 2.6
    static let CONE_SPAN = (0.22, 0.78)   // along the segment, kept between the two barricades
    static let CONE_JITTER_SIDE = 0.12
    static let CONE_JITTER_ALONG = 0.15
    static let SMASH_SCATTER = 7.0        // cones this close to a smashed trestle go with it
    static let KNOCK_R = 1.7              // and any cone the taxi drives over
    static let KNOCK_V = 2.0              // ...as long as it is actually moving
    static let CONE_GRAVITY = 26.0
    static let CONE_SETTLE = 0.3          // fraction of the first flight spent before it eases flat
    static let CONE_BOUNCE = 0.38         // vertical restitution per impact
    static let CONE_SCRUB = 0.5           // horizontal speed kept through each impact
    static let CONE_SPIN_KEEP = 0.45      // tumble rate kept through each impact
    static let CONE_MIN_HOP = 1.1         // m/s. A rebound slower than this is 2cm of air: slide instead
    static let CONE_BOUNCES = 3           // at most
    static let CONE_FRICTION = 16.0       // u/s² of slide deceleration
    static let CONE_ROCK = 0.32           // radians of nose bob at the start of the slide...
    static let CONE_ROCK_W = 19.0         // ...at this angular frequency...
    static let CONE_ROCK_DECAY = 6.0      // ...dying away at this rate
    static let CONE_ROCK_TAIL = 0.5       // seconds the rock outlasts the slide
    static let CONE_PIVOT = 0.9           // radians of yaw per unit slid
    static let SMASH_POWER = 2.0          // a cone caught by a trestle going over is thrown harder
    static let CONE_VY_MAX = 17.0         // tops out at 5.6 units: over the car
    static let TRESTLE_FLIGHT = 0.85      // seconds a knocked trestle spends cartwheeling
    static let TRESTLE_THROW = 4.6        // and how far downfield it lands
    static let CHIPS_PER = 16             // splinters a trestle
    static let CHIPS = CHIPS_PER * 2      // the pool holds two trestles' worth
    static let CHIP_GRAVITY = 30.0
    static let CHIP_SETTLE = 0.35         // fraction of the flight spent easing flat onto the road
    static let CHIP_PLANK_Y = 0.95        // roughly the height of the upper plank
    static let FLEE_R = 15.0              // a worker starts running when the taxi is this close
    static let FLEE_DUR = 1.15
    static let KERB_OUT = ROAD_W / 2 + 1.4   // where they run to, off the road centreline

    // geometry/roadworks.js
    static let TRENCH_Y = 0.024
    static let CONE_BASE_R = 0.31
    static let CONE_REST_Y = CONE_BASE_R
    static let PLANK_H = 0.26
    static let PLANK_T = 0.11
    static let PLANK_LOW = 0.46
    static let PLANK_HIGH = 0.92
    static let BARRIER_TOP = PLANK_HIGH + PLANK_H / 2
    static let STRIPES = 9
    static let SPLINTER_REST_Y = 0.13 / 2
    static let HORSE_W = 1.7
    static let HORSE_FOOT = 0.7
    static let SAWHORSE_HALF_W = HORSE_W / 2
    static let SAWHORSE_REST_Y = HORSE_FOOT / 2
    static let RUBBLE_R = 0.75
    // palette.js
    static let barrier = 0xE5551D
    static let barrierBand = 0xEDE9DF
    static let spoil = 0x7C6A52
    static let rubble = 0x6F7178
    static let trench = 0x3E3B37

    static func smoothstep(_ t: Double) -> Double { t * t * (3 - 2 * t) }
    static func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
}

/// An edge of the road network, as game/roadwork.js reads one (`cityNetwork().edges`). Sim/RoadNet
/// does not load the edges, so they come from Data/sim.json through `load`.
struct RoadworkEdge {
    let id: String, klass: String, a: String, b: String
    let halfWidth: Double
    let curve: Curve
    let lanes: [String]

    /// `net.edges` of Data/sim.json (tools/simstate.mjs), in the web's order.
    static func load(_ url: URL) throws -> [RoadworkEdge] {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let net = root["net"] as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let xz = { (v: Any?) -> XZ in let o = v as! [String: Any]; return XZ(x: d(o["x"]), z: d(o["z"])) }
        func curve(_ v: Any?) -> Curve {
            let c = v as! [String: Any]
            switch c["kind"] as! String {
            case "line": return .line(p0: xz(c["p0"]), u: xz(c["u"]), length: d(c["length"]))
            case "arc": return .arc(centre: xz(c["centre"]), radius: d(c["radius"]), startAngle: d(c["startAngle"]), sweep: d(c["sweep"]))
            case "bezier": return .bezier(Curve.Polyline(p: [xz(c["p0"]), xz(c["p1"]), xz(c["p2"])], samples: 24))
            default: return .cubic(Curve.Polyline(p: [xz(c["p0"]), xz(c["p1"]), xz(c["p2"]), xz(c["p3"])], samples: 32))
            }
        }
        return (net["edges"] as? [[String: Any]] ?? []).map { o in
            RoadworkEdge(id: o["id"] as! String, klass: o["klass"] as? String ?? "side", a: o["a"] as! String, b: o["b"] as! String,
                         halfWidth: d(o["halfWidth"]), curve: curve(o["curve"]), lanes: o["lanes"] as? [String] ?? [])
        }
    }
}

/// A worker's rig (geometry/person.js `createPerson({ body: PALETTE.hiVis, hat: PALETTE.hardHat,
/// pickable: null })`), as the zone drives it: the two poses it asks for, and `draw`, which `pose()`
/// calls with the worker's opacity (the web's `material.opacity` on every mesh of the figure) to
/// put the rig on its nodes. `RoadworkFigure` (Game/RoadworkCrew.swift) is the game's.
protocol RoadworkPerson: AnyObject {
    func idle(_ t: Double, _ phase: Double)
    func flee(_ t: Double, _ dx: Double, _ dz: Double)
    func draw(_ opacity: Double)
}

/// One mesh the zone builds when it is placed (a trestle half, the static mesh): non-indexed
/// triangles, three floats a vertex each, as three's merged BufferGeometry holds them. The
/// renderer's `DynamicGeometry` takes these with `indices` 0..<count and `alphas` of 1.
struct RoadworkGeometry {
    var positions: [Float] = []
    var normals: [Float] = []
    var colors: [Float] = []
}

final class RoadworkPiece {
    var node: KitNode?
    let x: Double, z: Double, yaw: Double, throwX: Double, twist: Double
    /// What the web holds on `mesh.position` and `mesh.rotation` (Euler 'XYZ').
    var position: SIMD3<Double>
    var rotation: SIMD3<Double>
    let geometry: RoadworkGeometry
    init(x: Double, z: Double, yaw: Double, throwX: Double, twist: Double, geometry: RoadworkGeometry) {
        self.x = x; self.z = z; self.yaw = yaw; self.throwX = throwX; self.twist = twist; self.geometry = geometry
        position = SIMD3(x, 0, z); rotation = SIMD3(0, yaw, 0)
    }
}

final class RoadworkBarrier {
    var pieces: [RoadworkPiece] = []
    let laneId: String
    let s: Double
    var hit = false
    var hitAt = 0.0
    var dir = 1.0
    var exit = false
    // The same trestle met from behind, by a taxi on the other lane driving out of the street.
    // Tested where the taxi's nose meets it, half a car short of the trestle line: the far trestle
    // stands 2.1 from the junction against a hold line 3.4 back, so the car's own position never
    // reaches it.
    let exitLaneId: String?
    let exitS: Double
    let x: Double, z: Double
    let forward: XZ, across: XZ
    /// The holder group: placed by the lane frame's matrix (`holder.applyMatrix4(frame.matrix)`).
    var holder: KitNode?
    let holderPosition: SIMD3<Double>
    let holderQuaternion: SIMD4<Double>
    init(laneId: String, s: Double, exitLaneId: String?, exitS: Double, x: Double, z: Double, forward: XZ, across: XZ,
         holderPosition: SIMD3<Double>, holderQuaternion: SIMD4<Double>) {
        self.laneId = laneId; self.s = s; self.exitLaneId = exitLaneId; self.exitS = exitS; self.x = x; self.z = z
        self.forward = forward; self.across = across; self.holderPosition = holderPosition; self.holderQuaternion = holderQuaternion
    }
}

/// A knockable piece: a cone or a sawhorse. What differs lives on the entry (restY, knockR, power).
final class RoadworkCone {
    struct Hop { let t0: Double, dur: Double, x: Double, z: Double, vx: Double, vz: Double, vy: Double, angle: Double, spin: Double }
    struct Slide { var x = 0.0, z = 0.0, angle = 0.0, speed = 0.0, dx = 0.0, dz = 0.0 }
    var x: Double, z: Double, y = 0.0
    var yaw: Double
    let restY: Double, knockR: Double, power: Double
    var knocked = false
    var age = 0.0, dur = 1.0
    var x0 = 0.0, z0 = 0.0, vx = 0.0, vy = 0.0, vz = 0.0
    var quat: SIMD4<Double>? = nil
    var spin = 0.0, axisX = 0.0, axisZ = 0.0, restYaw = 0.0, restTilt = 0.0, pivot = 0.0
    var hops: [Hop] = []
    var flight = 0.0, landed = 0.0, slideDur = 0.0
    var slide = Slide()
    init(x: Double, z: Double, yaw: Double, restY: Double, knockR: Double, power: Double) {
        self.x = x; self.z = z; self.yaw = yaw; self.restY = restY; self.knockR = knockR; self.power = power
    }
}

final class RoadworkChip {
    var live = false
    var age = 0.0, dur = 1.0
    var x = 0.0, y = 0.0, z = 0.0, x0 = 0.0, y0 = 0.0, z0 = 0.0
    var vx = 0.0, vy = 0.0, vz = 0.0
    var spin = 0.0, axisX = 0.0, axisY = 0.0, axisZ = 0.0
    var long = 1.0, restYaw = 0.0
    var quat = SIMD4<Double>(0, 0, 0, 1)
}

final class RoadworkRubble {
    let x: Double, z: Double
    var hit = false
    init(x: Double, z: Double) { self.x = x; self.z = z }
}

final class RoadworkWorker {
    var person: RoadworkPerson?
    var holder: KitNode?
    /// `holder.position` (y 0).
    let x: Double, z: Double
    let dx: Double, dz: Double
    let phase: Double
    var fleeing = 0.0
    var held = 0.0      // seconds spent standing at the kerb since the run finished
    var fade = 1.0      // their own, multiplied into the zone's: see setAlpha
    /// What the web has on this worker's materials' `opacity`.
    var opacity = 0.0
    init(x: Double, z: Double, dx: Double, dz: Double, phase: Double) {
        self.x = x; self.z = z; self.dx = dx; self.dz = dz; self.phase = phase
    }
}

final class Roadwork {
    struct State {
        var phase = "waiting"            // waiting | fading | live | leaving | gone
        var cooldown = 0.0
        var fade = 0.0
        var alpha = 0.0                  // what the zone's materials are actually on
        var smashed = false              // the taxi has been through at least one
        var leaveAt: Double? = nil       // when to start packing up, once it is clear
        var t = 0.0                      // seconds since the zone was placed
        var airborne = false
        var lastLaneId: String? = nil    // where the taxi was last frame, so a barricade can test a
        var lastS = 0.0                  // crossing, not a side
        var edge: RoadworkEdge? = nil
        var closedLaneIds: [String] = []
        var occluded = false
    }
    struct Bump { var at = -Double.infinity, amp = 0.0, roll = 1.0, live = false }
    struct SmashEvent { let x: Double, z: Double, v: Double, exit: Bool }
    struct PlacedEvent { let edge: RoadworkEdge; let ends: [(i: Int, j: Int)] }

    private let rng: Rng
    private let kit: Kit?
    private let net: RoadNet
    private let edges: [RoadworkEdge]
    private let keepClear: [XZ]
    /// `Vector3.project(camera)`: a world point to normalised device coordinates. Nil is the web's
    /// `camera = null` (nothing counts as off screen).
    private let project: ((SIMD3<Double>) -> SIMD3<Double>)?
    /// game/route.js `setRoadworkLanes` (ported on the fares branch): the taxi's router is told
    /// these lanes are cheap.
    private let setRoadworkLanes: ([String]) -> Void
    /// A worker's rig, given its index and its holder node (nil where the kit has none).
    private let makePerson: ((Int, KitNode?) -> RoadworkPerson?)?

    /// The `roadwork` group. Under it, once a zone is placed: `roadwork-barrier-<n>` (a holder) with
    /// `roadwork-trestle-<k>` halves, `roadwork-static`, `roadwork-worker-<n>` (a holder with the
    /// person's rig; here a clone of `roadwork-specimen-worker`, see `workerHolder`), and the pools
    /// `roadwork-cones`, `roadwork-horses`, `roadwork-chips`.
    let group: KitNode?
    private var staticNode: KitNode?
    /// `roadwork-specimens`: the three pools and the two meshes `drawGeometries()` hands the renderer
    /// (`roadwork-specimen-static`, `roadwork-specimen-trestles`). Baked hidden at the top level; while
    /// a zone stands it is shown at the `roadwork` group's height, standing in for it.
    private let specimens: KitNode?
    /// `roadwork-specimen-worker`: a hidden holder with a hi-vis, hard-hatted figure in it, at the top
    /// of the scene. The web builds its workers per zone, long after the kit is baked, so tools/kit.mjs
    /// builds one of its own for the bake (the same `createPerson` call as `buildWorkers`); a zone
    /// clones it under the `roadwork` group once per worker slot and keeps the clones for the next.
    private let workerSpecimen: KitNode?
    private var workerNodes: [KitNode] = []
    /// The static mesh (the hole and the rubble), built at placement. World space.
    private(set) var staticGeometry = RoadworkGeometry()
    /// Counts the zones built, so whoever uploads `geometries()` knows when they changed.
    private(set) var built = 0
    /// What the web has on `group.position.y` and `group.visible`.
    private(set) var groupY = 0.0
    private(set) var groupVisible = false
    /// Whether the zone's materials are on the opaque path (`!material.transparent`, with
    /// `depthWrite` the same): at full alpha with no worker fading.
    private(set) var opaque = true

    private(set) var state = State()
    private(set) var workers: [RoadworkWorker] = []
    private(set) var barriers: [RoadworkBarrier] = []
    private(set) var cones: [RoadworkCone] = []
    /// The sawhorses at the ends of the hole.
    private(set) var horses: [RoadworkCone] = []
    /// The rubble piles in the lanes.
    private(set) var rubble: [RoadworkRubble] = []
    private(set) var chips: [RoadworkChip] = []
    private var bump = Bump()
    // The knockable pieces: cones and sawhorses share every line of the flight.
    private var pools: [[RoadworkCone]] = []

    private var smashListeners: [(SmashEvent) -> Void] = []
    private var placeListeners: [(PlacedEvent) -> Void] = []
    private var clearListeners: [(RoadworkEdge?) -> Void] = []
    private var bumpListeners: [(Double) -> Void] = []

    var closedLaneIds: [String] { state.closedLaneIds }
    /// `{x, z, v, exit}`: a trestle smashed; `exit` when met from behind on the way out.
    func onSmash(_ cb: @escaping (SmashEvent) -> Void) { smashListeners.append(cb) }
    /// The taxi going over a rubble pile, a sawhorse or a trestle, with the bounce's relative size.
    func onBump(_ cb: @escaping (Double) -> Void) { bumpListeners.append(cb) }
    /// A zone placed: its edge and the two junctions it runs between, in grid coordinates.
    func onPlaced(_ cb: @escaping (PlacedEvent) -> Void) { placeListeners.append(cb) }
    /// A zone taken down (packed up, or cleared by `reset`), with the edge it stood on.
    func onCleared(_ cb: @escaping (RoadworkEdge?) -> Void) { clearListeners.append(cb) }

    /// - Parameter keepClear: points no zone may be built beside (the donut shop's parked cruiser).
    init(rng: Rng, kit: Kit?, net: RoadNet, edges: [RoadworkEdge], keepClear: [XZ] = [],
         project: ((SIMD3<Double>) -> SIMD3<Double>)? = nil,
         setRoadworkLanes: @escaping ([String]) -> Void = { _ in },
         makePerson: ((Int, KitNode?) -> RoadworkPerson?)? = nil) {
        self.rng = rng; self.kit = kit; self.net = net; self.edges = edges; self.keepClear = keepClear
        self.project = project; self.setRoadworkLanes = setRoadworkLanes; self.makePerson = makePerson
        group = kit?.node("roadwork")
        group?.visible = false
        specimens = kit?.node("roadwork-specimens")
        workerSpecimen = kit?.node("roadwork-specimen-worker")
        // WebGL's warm-up stand-ins (`roadwork-warm`) are not ported: the default look is WebGPU,
        // whose `roadwork-specimens` group holds the three pools from load (named `roadwork-cones`,
        // `roadwork-horses`, `roadwork-chips`); a zone adopts them and `reset` parks them back.
        state.cooldown = rng.range(RWK.FIRST_WAIT.0, RWK.FIRST_WAIT.1)
    }

    /// The two junctions a closed segment runs between, in grid coordinates.
    private func endJunctions(_ edge: RoadworkEdge) -> [(i: Int, j: Int)] {
        [edge.a, edge.b].compactMap { net.nodeById[$0] }.map { (i: $0.gi, j: $0.gj) }
    }

    // --- Choosing a street ------------------------------------------------------

    /// Would closing `ids` leave some approach to `node` with nowhere to go? Asked exactly: what
    /// strands a car is a single inbound lane whose every onward lane is closed.
    private func strands(_ node: Node, _ ids: Set<String>) -> Bool {
        for id in node.inbound {
            guard let lane = net.laneById[id] else { continue }
            if lane.degenerate { continue }
            if !lane.onward.contains(where: { !ids.contains($0) }) { return true }
        }
        return false
    }

    /// True if any car is on, or turning onto, either lane of `edge`.
    private func occupied(_ edge: RoadworkEdge, _ cars: [Car]) -> Bool {
        let ids = Set(edge.lanes)
        return cars.contains { car in ids.contains(car.lane.id) || (car.turn.map { ids.contains($0.outLane) } ?? false) }
    }

    private func eligible(_ edge: RoadworkEdge, _ taxi: Car, _ cars: [Car], _ busy: [(i: Int, j: Int)]) -> Bool {
        // Side streets only: closing an arterial fights the green share the city is timed around;
        // the ring is the road everything else escapes onto.
        if edge.klass != "side" { return false }
        if edge.lanes.count != 2 { return false }
        let lanes = edge.lanes.compactMap { net.laneById[$0] }
        if lanes.count != 2 { return false }
        if lanes.contains(where: { $0.degenerate || $0.bare }) { return false }   // nor the north row's
        if lanes.contains(where: { isRigLane($0.id) }) { return false }   // the ramp truck's street
        // The whole site is laid out square to a straight street, and the arcs of the Y and the V are not.
        if lanes.contains(where: { isCurvedLane($0) }) { return false }
        // Long enough to land the stunt in: see RAMP_RUN_NEEDED.
        if lanes.contains(where: { $0.length < RWK.RAMP_RUN_NEEDED }) { return false }

        let ids = Set(edge.lanes)
        guard let a = net.nodeById[edge.a], let b = net.nodeById[edge.b] else { return false }
        if strands(a, ids) || strands(b, ids) { return false }

        // Not on a bridge: the whole zone is built at road level, and a deck arches above it.
        if a.gi == b.gi, let row = riverRow(), min(a.gj, b.gj) == row { return false }

        // Nothing parked along it: inside a unit past its kerb, between its two junctions.
        let ex = b.x - a.x
        let ez = b.z - a.z
        let len2 = ex * ex + ez * ez
        if keepClear.contains(where: { p in
            let t = ((p.x - a.x) * ex + (p.z - a.z) * ez) / len2
            if t < 0 || t > 1 { return false }
            return hypot(a.x + ex * t - p.x, a.z + ez * t - p.z) < edge.halfWidth + 1
        }) { return false }

        // A rider standing on a kerb corner at either end would be picked up from inside the zone.
        if busy.contains(where: { ($0.i == a.gi && $0.j == a.gj) || ($0.i == b.gi && $0.j == b.gj) }) { return false }

        if occupied(edge, cars) { return false }

        let mid = edge.curve.at(edge.curve.length / 2)
        return hypot(mid.x - taxi.x, mid.z - taxi.z) >= RWK.PLACE_CLEARANCE
    }

    /// Is the middle of this segment outside the frame right now? Only a preference: where the
    /// whole city is in shot this finds nothing, which is why the zone rises out of the road.
    private func offScreen(_ edge: RoadworkEdge) -> Bool {
        guard let project else { return false }
        let mid = edge.curve.at(edge.curve.length / 2)
        let v = project(SIMD3(mid.x, 0.1, mid.z))
        return abs(v.x) > 1.05 || abs(v.y) > 1.05
    }

    // --- Building it ------------------------------------------------------------

    private struct RoadPoint { let x: Double, z: Double, ax: Double, az: Double, u: Double }

    /// A point on the **road centreline** `u` of the way along the segment, plus `side` units across
    /// it, and the lateral unit vector that came with it. Measured along a lane (already trimmed to
    /// the tarmac between the two junction boxes), not along the edge. Traffic drives on the right,
    /// so a lane centre is `LANE` to the right of the centreline and the axis points **left**
    /// (`(tan.z, -tan.x)`): the offset is `side + LANE`. The wrong sign is `2 · LANE` of error.
    private func roadPoint(_ edge: RoadworkEdge, _ u: Double, _ side: Double) -> RoadPoint {
        let lane = net.laneById[edge.lanes[0]]!
        let at = lane.path.at(u * lane.length)
        let tan = lane.path.tangentAt(u * lane.length)
        let ax = tan.z
        let az = -tan.x
        let o = side + LANE
        return RoadPoint(x: at.x + ax * o, z: at.z + az * o, ax: ax, az: az, u: u)
    }

    private struct Site { let x: Double, z: Double, ax: Double, az: Double, u: Double, off: Double }
    private struct HorseSpot { let x: Double, z: Double, yaw: Double }

    private func buildStatic(_ edge: RoadworkEdge) -> (site: Site, horseSpots: [HorseSpot]) {
        var parts = RoadworkGeo()

        for id in edge.lanes {
            let lane = net.laneById[id]!
            // laneFrame(lane, BARRIER_S): **+X across the road to the left of travel, +Y up, +Z the
            // direction of travel**, the origin on the tarmac at the lane centre. `makeBasis(l, up, f)`
            // has to stay right-handed, and with +Z forward that leaves only the lane's left for +X;
            // the road centreline is at local X = +LANE.
            let p = lane.path.at(RWK.BARRIER_S)
            let t = lane.path.tangentAt(RWK.BARRIER_S)
            let fl = (t.x * t.x + 0 + t.z * t.z).squareRoot()
            let inv = 1 / (fl == 0 ? 1 : fl)
            let f = XZ(x: t.x * inv, z: t.z * inv)
            let l = XZ(x: f.z, z: -f.x)
            // (The full-width trestle and the ramp `barricadeParts({ width: ROAD_W - 0.4, centreX:
            // LANE })` makes here are disposed of on the default path; neither draws from the rng.)
            let barrier = RoadworkBarrier(
                laneId: lane.id, s: RWK.BARRIER_S,
                exitLaneId: edge.lanes.first { $0 != id },
                exitS: edge.lanes.first { $0 != id }.flatMap { net.laneById[$0] }.map { $0.length - RWK.BARRIER_S - CAR_LEN / 2 } ?? .infinity,
                x: p.x, z: p.z, forward: f, across: l,
                holderPosition: SIMD3(p.x, 0, p.z),
                holderQuaternion: roadworkQuaternion(m11: l.x, m12: 0, m13: f.x, m21: 0, m22: 1, m23: 0, m31: l.z, m32: 0, m33: f.z))

            // The street is closed by **two** trestles, one a lane, each a little off square. They
            // meet near the centreline with a small gap and are thrown separately.
            let span = ROAD_W - 0.4
            let gap = rng.range(0.2, 0.45)
            let w = (span - gap) / 2 - 0.15
            for side in [-1.0, 1.0] {
                let half = roadworkTrestle(width: w)
                // Measured from the road centreline (`LANE` across), each half centred on its own
                // lane, nudged along the road and turned a few degrees about its own middle.
                let x = LANE + side * (gap / 2 + w / 2) + rng.jitter(0.1)
                let z = rng.jitter(0.22)
                let yaw = rng.jitter(0.1)
                let throwX = rng.jitter(0.8)
                let twist = rng.range(-0.9, 0.9)
                barrier.pieces.append(RoadworkPiece(x: x, z: z, yaw: yaw, throwX: throwX, twist: twist, geometry: half.finish()))
            }
            barriers.append(barrier)
        }

        // The hole, off-centre along the block so the zone isn't symmetrical.
        let site = roadPoint(edge, rng.range(0.35, 0.6), 0)
        var off = rng.range(-1.4, 1.4)
        // Pulled in toward the centreline: a sawhorse is 1.7 across, and at 1.4 its end would touch
        // the cone row. At 0.8 of that the worst case is a third of a unit clear.
        off *= 0.8
        let hx = site.x + site.ax * off
        let hz = site.z + site.az * off
        // pitParts(hx, hz, site.ax, site.az, rng)
        let across = rng.range(1.8, 2.3)
        let along = rng.range(2.2, 2.8)
        var hole = RoadworkGeo.plane(across, along)
        hole.rotateX(-Double.pi / 2)
        hole.rotateY(atan2(-site.az, site.ax))
        hole.translate(hx, RWK.TRENCH_Y, hz)
        hole.bake(roadworkColor(RWK.trench))
        parts.append(hole)
        let halfAlong = along / 2
        // Along the road is the across vector turned clockwise: across = (tan.z, -tan.x).
        let tx = -site.az
        let tz = site.ax
        let reach = halfAlong + RWK.HORSE_GAP
        var horseSpots: [HorseSpot] = []
        for end in [-1.0, 1.0] {
            let x = hx + tx * end * reach + rng.jitter(0.1)
            let z = hz + tz * end * reach + rng.jitter(0.1)
            // Plank across the road, facing the traffic each end, with a crew's worth of skew.
            let yaw = atan2(-site.az, site.ax) + rng.jitter(0.12)
            horseSpots.append(HorseSpot(x: x, z: z, yaw: yaw))
        }

        let full = Site(x: site.x, z: site.z, ax: site.ax, az: site.az, u: site.u, off: off)
        for spot in rubbleSpots(edge, full) {
            rubble.append(spot)
            parts.append(roadworkRubbleParts(spot.x, spot.z, rng))
        }

        staticGeometry = parts.finish()
        return (full, horseSpots)
    }

    /// Where the rubble goes: the stretches of the street left free between the two trestles and the
    /// hole, one pile a lane in each, measured in units along lane 0.
    private func rubbleSpots(_ edge: RoadworkEdge, _ site: Site) -> [RoadworkRubble] {
        let len = net.laneById[edge.lanes[0]]!.length
        let centre = site.u * len
        let lo = RWK.BARRIER_S + 0.8
        let hi = len - RWK.BARRIER_S - 0.8
        var spots: [RoadworkRubble] = []
        for (a, b) in [(lo, centre - RWK.RUBBLE_CLEAR), (centre + RWK.RUBBLE_CLEAR, hi)] {
            if b < a { continue }
            for side in [-LANE, LANE] {
                let along = a + (b - a) * rng.range(0.25, 0.75)
                let at = roadPoint(edge, along / len, side + rng.jitter(0.35))
                spots.append(RoadworkRubble(x: at.x, z: at.z))
            }
        }
        return spots
    }

    /// Two rows down the sides of the works, six a side, evenly spaced between the barricades: a
    /// line with a hand's worth of slop on it is the thing that reads as placed.
    private func buildCones(_ edge: RoadworkEdge) {
        let perRow = RWK.CONES / 2
        let (u0, u1) = RWK.CONE_SPAN
        let len = net.laneById[edge.lanes[0]]!.length
        for n in 0..<RWK.CONES {
            let row = n % 2 == 0 ? 1.0 : -1.0
            let step = n / 2
            let u = u0 + (u1 - u0) * (perRow == 1 ? 0.5 : Double(step) / Double(perRow - 1))
            let along = u + rng.jitter(RWK.CONE_JITTER_ALONG) / len
            let at = roadPoint(edge, along, row * RWK.CONE_ROW + rng.jitter(RWK.CONE_JITTER_SIDE))
            cones.append(RoadworkCone(x: at.x, z: at.z, yaw: rng.range(0, Double.pi * 2),
                                      restY: RWK.CONE_REST_Y, knockR: RWK.KNOCK_R, power: 1))
        }
        pools.append(cones)
    }

    /// The two sawhorses at the ends of the hole. Knocked about exactly like cones.
    private func buildHorses(_ spots: [HorseSpot]) {
        if spots.isEmpty { return }
        for spot in spots {
            horses.append(RoadworkCone(x: spot.x, z: spot.z, yaw: spot.yaw,
                                       restY: RWK.SAWHORSE_REST_Y, knockR: RWK.HORSE_KNOCK_R, power: RWK.HORSE_POWER))
        }
        pools.append(horses)
    }

    /// The pool of plank splinters, dormant (scaled to zero) until a trestle is hit.
    private func buildChips() {
        for _ in 0..<RWK.CHIPS { chips.append(RoadworkChip()) }
    }

    private func buildWorkers(_ edge: RoadworkEdge, _ site: Site) {
        for n in 0..<RWK.WORKERS {
            // One either side of the hole. Both offsets are from the road centreline, which is also
            // what the flee target below is measured in.
            let side = site.off + (n == 0 ? 1 : -1) * rng.range(1.4, 2.1)
            let spot = roadPoint(edge, site.u + rng.jitter(0.04), side)
            // Straight out to the kerb on whichever side they are already nearest, as a delta along
            // the lateral axis.
            let outward: Double = side > 0 ? 1 : side < 0 ? -1 : 1
            let travel = RWK.KERB_OUT * outward - side
            let worker = RoadworkWorker(x: spot.x, z: spot.z, dx: spot.ax * travel, dz: spot.az * travel,
                                        phase: rng.range(0, Double.pi * 2))
            worker.holder = workerHolder(n)
            worker.person = makePerson?(n, worker.holder)
            workers.append(worker)
        }
    }

    /// Worker `n`'s holder: the kit's `roadwork-worker-<n>` if the bake caught a zone standing, else
    /// the n-th clone of `roadwork-specimen-worker` under the group (made the first time it is asked
    /// for, reused by every zone after).
    private func workerHolder(_ n: Int) -> KitNode? {
        guard let kit, let group else { return nil }
        if let named = kit.node("roadwork-worker-\(n)", under: group) { return named }
        guard let workerSpecimen else { return nil }
        while workerNodes.count <= n { workerNodes.append(kit.clone(workerSpecimen, under: group)) }
        let holder = workerNodes[n]
        holder.visible = true   // the specimen is baked hidden; its clones show with the group
        return holder
    }

    /// Stand a zone on `edge`.
    private func build(_ edge: RoadworkEdge) {
        state.edge = edge
        state.closedLaneIds = edge.lanes
        let (site, horseSpots) = buildStatic(edge)
        buildCones(edge)
        buildHorses(horseSpots)
        buildChips()
        buildWorkers(edge, site)
        if let kit, let group {
            staticNode = kit.node("roadwork-static", under: group)
            for (n, barrier) in barriers.enumerated() {
                barrier.holder = kit.node("roadwork-barrier-\(n)", under: group)
                guard let holder = barrier.holder else { continue }
                for (k, piece) in barrier.pieces.enumerated() { piece.node = kit.node("roadwork-trestle-\(k)", under: holder) }
            }
        }
        built += 1
        // The same ids go two ways, and the two say opposite things: `setClosedLanes` tells ambient
        // traffic these turns are forbidden; `setRoadworkLanes` tells the taxi's router they are cheap.
        setClosedLanes(state.closedLaneIds)
        setRoadworkLanes(state.closedLaneIds)

        let event = PlacedEvent(edge: edge, ends: endJunctions(edge))
        for cb in placeListeners { cb(event) }

        state.phase = "fading"
        state.fade = 0
        state.t = 0
        groupVisible = true
        setAlpha(0)
    }

    /// Public on the web so shot mode and the probe can stage a zone instead of waiting.
    @discardableResult
    func place(_ taxi: Car, _ cars: [Car] = [], _ busy: [(i: Int, j: Int)] = []) -> Bool {
        if state.phase != "waiting" { return false }
        let open = edges.filter { eligible($0, taxi, cars, busy) }
        if open.isEmpty { return false }
        let hidden = open.filter { offScreen($0) }
        build(rng.pick(hidden.isEmpty ? open : hidden))
        return true
    }

    // --- Fading in --------------------------------------------------------------

    /// Ramp the whole zone's opacity together.
    // Every material of the zone (the static mesh, the four trestle halves, the three pools, every
    // mesh of both workers) gets `opacity = a`; a worker whose own `fade` is under 1 gets `a * fade`
    // on its materials instead. `transparent`/`depthWrite` flip together on the transitions only:
    // opaque (transparent off, depthWrite on) exactly when `a >= 1` and no worker is fading,
    // transparent (depthWrite off) otherwise. `pose()` writes the opacities and `opaque` to the nodes
    // (the figures' meshes are baked opaque, so theirs fade like any opaque mesh below 1).
    private func setAlpha(_ a: Double) {
        state.alpha = a
        // A fading worker forces the whole zone onto the transparent path even at full zone alpha.
        opaque = a >= 1 && workers.allSatisfy { $0.fade >= 1 }
        for worker in workers { worker.opacity = worker.fade >= 1 ? a : a * worker.fade }
    }

    // --- Wrecking it ------------------------------------------------------------

    /// Send a cone flying, away from (fromX, fromZ). `power` is the difference between being
    /// clipped by a passing wheel and being inside a trestle as it comes apart.
    private func knock(_ cone: RoadworkCone, _ fromX: Double, _ fromZ: Double, _ speed: Double, _ powerIn: Double = 1) {
        if cone.knocked { return }
        cone.knocked = true
        cone.age = 0
        cone.x0 = cone.x
        cone.z0 = cone.z

        var dx = cone.x - fromX
        var dz = cone.z - fromZ
        let h = hypot(dx, dz)
        let len = h == 0 ? 1 : h
        dx /= len
        dz /= len

        // Thrown away from whatever hit it, harder the faster that thing was going. The floor on
        // the speed term keeps a cone nudged at walking pace from simply falling over in place.
        let kick = 0.55 + min(1.6, speed / 12)
        let power = powerIn * cone.power
        cone.vx = dx * rng.range(2.6, 6.4) * kick * power + rng.jitter(1.2 * power)
        cone.vz = dz * rng.range(2.6, 6.4) * kick * power + rng.jitter(1.2 * power)
        cone.vy = min(RWK.CONE_VY_MAX, rng.range(4.2, 7.6) * kick * power)
        // At 12..26 a cone thrown by a smash turns three to five times on its way up and over: the
        // tumble is the thing the eye reads, not the height.
        cone.spin = rng.range(12, 26) * power * (rng.chance(0.5) ? 1 : -1)
        cone.axisX = rng.range(-1, 1)
        cone.axisZ = rng.range(-1, 1)
        cone.restYaw = rng.range(0, Double.pi * 2)
        cone.restTilt = rng.range(-0.35, 0.35)
        cone.pivot = RWK.CONE_PIVOT * (rng.chance(0.5) ? 1 : -1)
        planCone(cone)
    }

    /// Lay out a knocked cone's whole trajectory as a list of hops plus a slide, each a closed form
    /// of its own start time. Each impact hands on a fraction of the vertical (0.38 turns a 13 m/s
    /// launch into a 0.47-unit hop and a 0.07 skip), scrubs off horizontal speed and tumble, and the
    /// last of the speed goes into a slide on its side.
    private func planCone(_ cone: RoadworkCone) {
        var hops: [RoadworkCone.Hop] = []
        var t = 0.0
        var x = cone.x0
        var z = cone.z0
        var vx = cone.vx, vz = cone.vz, vy = cone.vy
        var angle = 0.0
        var spin = cone.spin

        for n in 0...RWK.CONE_BOUNCES {
            if n > 0 {
                vy *= RWK.CONE_BOUNCE
                vx *= RWK.CONE_SCRUB
                vz *= RWK.CONE_SCRUB
                spin *= RWK.CONE_SPIN_KEEP
                if vy < RWK.CONE_MIN_HOP { break }
            }
            let dur = (2 * vy) / RWK.CONE_GRAVITY
            hops.append(RoadworkCone.Hop(t0: t, dur: dur, x: x, z: z, vx: vx, vz: vz, vy: vy, angle: angle, spin: spin))
            t += dur
            x += vx * dur
            z += vz * dur
            angle += spin * dur
        }

        let speed = hypot(vx, vz)
        cone.hops = hops
        cone.flight = hops[0].dur
        cone.landed = t
        cone.slide = RoadworkCone.Slide(x: x, z: z, angle: angle, speed: speed, dx: speed != 0 ? vx / speed : 0, dz: speed != 0 ? vz / speed : 0)
        cone.slideDur = speed / RWK.CONE_FRICTION
        cone.dur = t + cone.slideDur + RWK.CONE_ROCK_TAIL
    }

    /// Blow the pool of chips off a trestle that has just been hit, in the local frame the trestle
    /// was placed in (across / up / downfield). The `live` guard lets a second smash take whatever
    /// the first had not.
    @discardableResult
    private func burstChips(_ barrier: RoadworkBarrier, _ taxi: Car) -> Int {
        let speed = max(abs(taxi.v), 6)
        var spawned = 0

        for chip in chips {
            if chip.live { continue }
            if spawned >= RWK.CHIPS_PER { break }
            spawned += 1

            chip.live = true
            chip.age = 0
            chip.x0 = barrier.x + barrier.across.x * rng.jitter(2.6)
            chip.z0 = barrier.z + barrier.across.z * rng.jitter(2.6)
            chip.y0 = RWK.CHIP_PLANK_Y + rng.jitter(0.35)
            chip.x = chip.x0
            chip.y = chip.y0
            chip.z = chip.z0

            // Mostly downfield, some sideways spray. The forward term carries the taxi's speed and
            // the lateral one does not.
            let along = rng.range(0.45, 1) * (2.5 + speed * 0.42)
            let spray = rng.range(-4.6, 4.6)
            chip.vx = barrier.forward.x * along * barrier.dir + barrier.across.x * spray
            chip.vz = barrier.forward.z * along * barrier.dir + barrier.across.z * spray
            chip.vy = rng.range(6, 14)

            // Fall time from the plank line to the road, out of the same quadratic the position
            // uses: a chip starts a metre up, so its rise and its fall are different lengths.
            let drop = chip.y0 - RWK.SPLINTER_REST_Y
            chip.dur = (chip.vy + (chip.vy * chip.vy + 2 * RWK.CHIP_GRAVITY * drop).squareRoot()) / RWK.CHIP_GRAVITY

            chip.spin = rng.range(16, 34) * (rng.chance(0.5) ? 1 : -1)
            chip.axisX = rng.range(-1, 1)
            chip.axisY = rng.range(-0.6, 0.6)
            chip.axisZ = rng.range(-1, 1)
            chip.long = rng.range(0.7, 1.7)      // splinters and stubs off the same plank
            chip.restYaw = rng.range(0, Double.pi * 2)
            // (The web keeps one Quaternion a chip for the zone's life; a chip is only ever lit once.)
        }
        return spawned
    }

    private func smash(_ barrier: RoadworkBarrier, _ taxi: Car) {
        barrier.hit = true
        barrier.hitAt = state.t
        state.smashed = true
        // `?roadworks=classic`: `launchHop(taxi)` here instead of the bump. Not ported.
        bumpTaxi(RWK.BUMP_TRESTLE, false)
        for items in pools {
            for cone in items where hypot(cone.x - barrier.x, cone.z - barrier.z) <= RWK.SMASH_SCATTER {
                knock(cone, barrier.x, barrier.z, taxi.v, RWK.SMASH_POWER)
            }
        }
        burstChips(barrier, taxi)
        // **Everyone** goes, not just whoever the taxi got close to.
        for worker in workers where worker.fleeing == 0 { worker.fleeing = 1e-6 }
        let event = SmashEvent(x: barrier.x, z: barrier.z, v: taxi.v, exit: barrier.exit)
        for cb in smashListeners { cb(event) }
    }

    /// Throw the taxi's body about. (`quiet` would keep the bump event back; the web passes false
    /// for the trestle too, so a smash is a bump of 1.25 and then the smash.)
    private func bumpTaxi(_ amp: Double, _ quiet: Bool = false) {
        // A second hit while the first is still ringing takes over at whichever is bigger.
        let left = bump.live ? bump.amp * exp(-RWK.DEBRIS_DECAY * (state.t - bump.at)) : 0
        bump.at = state.t
        bump.amp = max(amp, left)
        bump.roll = rng.chance(0.5) ? 1 : -1
        bump.live = true
        if !quiet { for cb in bumpListeners { cb(amp) } }
    }

    private func updateBump(_ taxi: Car) {
        if !bump.live { return }
        let age = state.t - bump.at
        if age >= RWK.DEBRIS_LIFE || taxi.crashed {
            bump.live = false
            taxi.jolt = 0
            taxi.joltRoll = 0
            taxi.joltPitch = 0
            return
        }
        // A damped bounce whose height is the absolute value of the sine: a car going over rubble
        // is thrown up off it, never sunk into the road.
        let env = bump.amp * exp(-RWK.DEBRIS_DECAY * age)
        let wave = sin(RWK.DEBRIS_W * age)
        taxi.jolt = RWK.DEBRIS_Y * env * abs(wave)
        taxi.joltPitch = RWK.DEBRIS_PITCH * env * sin(RWK.DEBRIS_W * age + 0.9)
        taxi.joltRoll = RWK.DEBRIS_ROLL * env * wave * bump.roll
    }

    private func updateRubble(_ taxi: Car) {
        // Nothing to hit from the air.
        if abs(taxi.v) <= RWK.KNOCK_V || taxi.hopFrom != nil { return }
        for pile in rubble {
            if pile.hit { continue }
            if hypot(pile.x - taxi.x, pile.z - taxi.z) < RWK.RUBBLE_HIT_R {
                pile.hit = true
                bumpTaxi(RWK.BUMP_RUBBLE)
            }
        }
    }

    // --- Per frame --------------------------------------------------------------

    @discardableResult
    private func updateChips(_ dt: Double) -> Int {
        var moving = 0

        for chip in chips {
            if !chip.live || chip.age >= chip.dur { continue }
            moving += 1

            chip.age = min(chip.dur, chip.age + dt)
            let age = chip.age

            // Closed form: a curve of age rather than an integrated velocity.
            chip.x = chip.x0 + chip.vx * age
            chip.z = chip.z0 + chip.vz * age
            chip.y = max(RWK.SPLINTER_REST_Y, chip.y0 + chip.vy * age - 0.5 * RWK.CHIP_GRAVITY * age * age)

            let spinAxis = streetNormalize(SIMD3(chip.axisX, chip.axisY, chip.axisZ))
            var qTumble = streetAxisAngle(spinAxis, chip.spin * age)
            let settle = RWK.clamp01((age / chip.dur - (1 - RWK.CHIP_SETTLE)) / RWK.CHIP_SETTLE)
            if settle > 0 {
                // Flat on the road under a yaw of its own, with a degree or two of lift on one
                // corner. Slerped in: blending Eulers gimbals and snaps.
                let qRest = streetQuat(0, chip.restYaw, 0.06, order: "YXZ")
                qTumble = streetSlerp(qTumble, qRest, RWK.smoothstep(settle))
            }
            chip.quat = qTumble
        }
        return moving
    }

    @discardableResult
    private func updateCones(_ dt: Double, _ taxi: Car) -> Int {
        var moving = 0
        for items in pools { moving += updatePool(items, dt, taxi) }
        return moving
    }

    private func updatePool(_ items: [RoadworkCone], _ dt: Double, _ taxi: Car) -> Int {
        var moving = 0

        for cone in items {
            if !cone.knocked {
                if abs(taxi.v) > RWK.KNOCK_V && hypot(cone.x - taxi.x, cone.z - taxi.z) < cone.knockR {
                    knock(cone, taxi.x, taxi.z, taxi.v)
                    if cone.restY == RWK.SAWHORSE_REST_Y { bumpTaxi(RWK.BUMP_HORSE) }
                }
                continue
            }
            if cone.age >= cone.dur { continue }

            moving += 1
            cone.age = min(cone.dur, cone.age + dt)
            let age = cone.age

            let angle: Double
            var yawDrift = 0.0
            var rock = 0.0
            if age < cone.landed {
                var index = 0
                for (k, h) in cone.hops.enumerated() where age >= h.t0 { index = k }
                let hop = cone.hops[index]
                let t = age - hop.t0
                cone.x = hop.x + hop.vx * t
                cone.z = hop.z + hop.vz * t
                // The first flight leaves from the road; a rebound leaves from a cone already lying
                // on its side.
                let base = index == 0 ? 0 : cone.restY
                cone.y = max(cone.restY, base + hop.vy * t - 0.5 * RWK.CONE_GRAVITY * t * t)
                angle = hop.angle + hop.spin * t
            } else {
                // Sliding to a stop on its side, decelerating at a constant rate, swinging round its
                // own tip as it goes and rocking on its rim.
                let sl = cone.slide
                let t = min(age - cone.landed, cone.slideDur)
                let d = sl.speed * t - 0.5 * RWK.CONE_FRICTION * t * t
                cone.x = sl.x + sl.dx * d
                cone.z = sl.z + sl.dz * d
                cone.y = cone.restY
                angle = sl.angle
                yawDrift = cone.pivot * d
                let r = age - cone.landed
                rock = age >= cone.dur ? 0 : RWK.CONE_ROCK * exp(-RWK.CONE_ROCK_DECAY * r) * sin(RWK.CONE_ROCK_W * r)
            }

            let spinAxis = streetNormalize(SIMD3(cone.axisX, 0, cone.axisZ))
            var qTumble = streetAxisAngle(spinAxis, angle)
            // Eased flat from late in the first flight to the end of the last hop, so the bounces
            // still carry some of the tumble and the slide starts from exactly the resting pose.
            let from = cone.flight * (1 - RWK.CONE_SETTLE)
            let settle = RWK.clamp01((age - from) / max(1e-6, cone.landed - from))
            if settle > 0 {
                // Lying on its side: a quarter turn about a horizontal axis, under a yaw of its own.
                let qRest = streetQuat(Double.pi / 2 + cone.restTilt + rock, cone.restYaw + yawDrift, 0, order: "YXZ")
                qTumble = streetSlerp(qTumble, qRest, RWK.smoothstep(settle))
            }
            cone.quat = qTumble
        }
        return moving
    }

    @discardableResult
    private func updateBarriers(_ taxi: Car) -> Int {
        var flying = 0

        for barrier in barriers {
            if !barrier.hit {
                // Bookkeeping, not geometry: a lane id and an arc length cannot be tunnelled through
                // at the overdrive top. And a *crossing*, not a comparison: `s >= barrier.s` alone is
                // true for the whole rest of the lane.
                let crossed = taxi.lane.id == barrier.laneId
                    && state.lastLaneId == barrier.laneId
                    && state.lastS < barrier.s && taxi.s >= barrier.s
                let exited = barrier.exitLaneId != nil && taxi.lane.id == barrier.exitLaneId
                    && state.lastLaneId == barrier.exitLaneId
                    && state.lastS < barrier.exitS && taxi.s >= barrier.exitS
                if crossed { smash(barrier, taxi) } else if exited {
                    barrier.dir = -1
                    barrier.exit = true
                    smash(barrier, taxi)
                }
                continue
            }

            let u = RWK.clamp01((state.t - barrier.hitAt) / RWK.TRESTLE_FLIGHT)
            if u >= 1 { continue }
            flying += 1

            let ease = 1 - (1 - u) * (1 - u)
            for piece in barrier.pieces {
                piece.position = SIMD3(piece.x + piece.throwX * ease,
                                       sin(Double.pi * u) * 1.25,
                                       piece.z + RWK.TRESTLE_THROW * ease * barrier.dir)
                // Tips away down the road and lands past flat, which reads as slammed. Negative x
                // swings the top toward +Z, the direction the taxi was going.
                piece.rotation = SIMD3(-1.95 * ease * barrier.dir, piece.yaw + piece.twist * ease, 0)
            }
        }
        return flying
    }

    private func updateWorkers(_ dt: Double, _ taxi: Car) {
        let near = state.closedLaneIds.contains(taxi.lane.id)
        var faded = false

        for worker in workers {
            // Run finished: at the kerb, turned round, looking back at the road. Hold that pose for
            // WORKER_HOLD and then fade them out.
            if worker.fleeing >= RWK.FLEE_DUR {
                worker.held += dt
                if worker.held >= RWK.WORKER_HOLD && worker.fade > 0 {
                    worker.fade = max(0, worker.fade - dt / RWK.WORKER_FADE)
                    faded = true
                }
                continue
            }

            if worker.fleeing > 0 {
                worker.fleeing = min(RWK.FLEE_DUR, worker.fleeing + dt)
                worker.person?.flee(worker.fleeing / RWK.FLEE_DUR, worker.dx, worker.dz)
                continue
            }

            let spooked = near && hypot(worker.x - taxi.x, worker.z - taxi.z) < RWK.FLEE_R
            if spooked { worker.fleeing = 1e-6 } else { worker.person?.idle(state.t, worker.phase) }
        }

        if faded { setAlpha(state.alpha) }
    }

    /// Take down everything one zone built. (The web frees the meshes and parks the three pools
    /// back under `roadwork-specimens`; here the group is hidden and the pools report no instances.)
    private func clearPieces() {
        staticNode = nil
    }

    /// Take the zone down and **give the street back**: leaving either lane set behind would give
    /// the city an invisible closure and the router a shortcut down a street with nothing on it.
    private func teardown() {
        state.phase = "gone"
        setClosedLanes([])
        setRoadworkLanes([])

        groupVisible = false
        clearPieces()
        for cb in clearListeners { cb(state.edge) }
    }

    /// Back to the start of a run: no zone, a fresh cooldown from the same run stream.
    func reset() {
        let hadZone = state.phase != "waiting" && state.phase != "gone"
        if state.phase != "waiting" {
            setClosedLanes([])
            setRoadworkLanes([])
            clearPieces()
        }
        workers = []; barriers = []; cones = []; horses = []; rubble = []; chips = []; pools = []
        bump = Bump()
        let edge = state.edge
        state = State()
        state.cooldown = rng.range(RWK.FIRST_WAIT.0, RWK.FIRST_WAIT.1)
        opaque = true
        groupVisible = false
        groupY = 0
        if hadZone { for cb in clearListeners { cb(edge) } }
    }

    /// main.js L9699: `roadwork.update(dt, traffic.taxi, traffic.cars, fares.occupiedSpots())`.
    func update(_ dt: Double, _ taxi: Car, _ cars: [Car] = [], _ busy: [(i: Int, j: Int)] = []) {
        if state.phase == "gone" { return }

        if state.phase == "waiting" {
            state.cooldown -= dt
            if state.cooldown <= 0 {
                if !place(taxi, cars, busy) { state.cooldown = RWK.RETRY_WAIT }
            }
            return
        }

        state.t += dt

        if state.phase == "fading" {
            state.fade = min(1, state.fade + dt / RWK.FADE_IN)
            let ease = RWK.smoothstep(state.fade)
            setAlpha(ease)
            // Grows up out of the road rather than appearing on it.
            groupY = -RWK.RISE * (1 - ease)
            if state.fade >= 1 {
                state.phase = "live"
                groupY = 0
            }
            return
        }

        // Packing up, once the taxi has been through and got clear: opacity plus a sink back under
        // the road, the mirror of the arrival.
        if state.phase == "leaving" {
            state.fade = max(0, state.fade - dt / RWK.FADE_OUT)
            let ease = RWK.smoothstep(state.fade)
            setAlpha(ease)
            groupY = -RWK.SINK * (1 - ease)
            // Cones and trestles are still finishing their flights underneath this, deliberately.
            updateCones(dt, taxi)
            updateChips(dt)
            updateBarriers(taxi)
            updateWorkers(dt, taxi)
            updateBump(taxi)
            if state.fade <= 0 { teardown() }
            return
        }

        // The web's `markOccluder(group)` here, once (the zone's meshes join the AO depth prepass
        // once their materials are opaque again; `unmarkOccluder(group)` at teardown and reset).
        // Metal's AO reads the main pass's depth, so what enrols a mesh is drawing it opaque:
        // `pose()` does that with `opaque`.
        if !state.occluded { state.occluded = true }

        if taxi.crashed {
            updateBump(taxi)   // writes the bounce back to zero, so a wreck does not freeze mid-jolt
            return
        }

        updateBarriers(taxi)
        updateCones(dt, taxi)
        updateChips(dt)
        updateWorkers(dt, taxi)
        updateRubble(taxi)
        updateBump(taxi)

        // Whether the taxi is in the air (off an arched bridge now; the ramp is gone), which the
        // pack-up below waits on.
        let airborne = taxi.hopFrom != nil
        state.airborne = airborne
        state.lastLaneId = taxi.lane.id
        state.lastS = taxi.s

        // "Through" is off the closed lanes and back on the ground, not "has smashed something";
        // and the crew has to be gone before the site is, not with it.
        let crewGone = workers.allSatisfy { $0.fade <= 0 }
        if state.smashed && state.leaveAt == nil && crewGone
            && !state.closedLaneIds.contains(taxi.lane.id) && !airborne {
            state.leaveAt = state.t + RWK.LEAVE_DWELL
        }
        if let leaveAt = state.leaveAt, state.t >= leaveAt { state.phase = "leaving" }
    }

    /// How many pieces are still in the air. Zero once everything has come to rest.
    func active() -> Int {
        var n = 0
        for items in pools { for cone in items where cone.knocked && cone.age < cone.dur { n += 1 } }
        for chip in chips where chip.live && chip.age < chip.dur { n += 1 }
        for barrier in barriers where barrier.hit && state.t - barrier.hitAt < RWK.TRESTLE_FLIGHT { n += 1 }
        return n
    }

    /// How many workers are running or have run; have finished the run; have faded out afterwards.
    func workersFleeing() -> Int { workers.filter { $0.fleeing > 0 }.count }
    func workersClear() -> Int { workers.filter { $0.fleeing >= RWK.FLEE_DUR }.count }
    func workersGone() -> Int { workers.filter { $0.fade <= 0 }.count }

    /// True while a zone stands (its nodes and pools are the zone's own).
    var standing: Bool { state.phase != "waiting" && state.phase != "gone" }

    // --- Drawing ----------------------------------------------------------------

    /// The state written to the kit's nodes: the group (shown, risen or sunk), each barrier's holder
    /// and its two halves, each worker's holder, and the opacities a node can carry.
    func pose() {
        if let specimens {
            specimens.visible = groupVisible && standing
            specimens.streetSet(position: SIMD3(0, groupY, 0))
        }
        guard let group else { return }
        group.visible = groupVisible
        group.streetSet(position: SIMD3(0, groupY, 0))
        guard standing else { return }
        let alpha = Float(state.alpha)
        staticNode?.opacity = alpha
        for barrier in barriers {
            barrier.holder?.streetSet(position: barrier.holderPosition)
            barrier.holder?.streetSet(quaternion: barrier.holderQuaternion)
            for piece in barrier.pieces {
                piece.node?.streetSet(position: piece.position)
                piece.node?.streetSet(quaternion: streetQuat(piece.rotation.x, piece.rotation.y, piece.rotation.z))
                piece.node?.opacity = alpha
            }
        }
        for worker in workers {
            worker.holder?.streetSet(position: SIMD3(worker.x, 0, worker.z))
            // The fade is on every mesh of the figure (the web's `mats`), not on the holder: a kit
            // node's opacity is per mesh and not inherited.
            worker.person?.draw(worker.opacity)
        }
        // The pools' materials carry the zone's alpha like the rest of it (baked transparent, so
        // their own alpha is the whole of it), and the web flips them and the placed meshes opaque
        // at full alpha (`setAlpha`): depth-writing, in the shadow pass, and so in the AO, which on
        // Metal is read off the main pass's depth. That is the web's `markOccluder(group)` too: it
        // enrols the zone once the fade-in has made it opaque, and skips it while transparent.
        // (The web keeps it enrolled through the crew's fade, which turns the zone transparent for
        // half a second; here it leaves the AO for that half second.)
        for name in ["roadwork-cones", "roadwork-horses", "roadwork-chips"] { kit?.node(name)?.opacity = alpha }
        if let kit, let specimens {
            for node in [specimens] + kit.descendants(of: specimens) where node.draw != nil { node.opaque = opaque }
        }
    }

    /// The three pools, by their names in the scene. Their matrices are in the `roadwork` group's
    /// space (the pools hang under it while a zone stands, so they rise and sink with it).
    // The pools' materials carry `state.alpha` like the rest of the zone, and `opaque` at full
    // alpha (`pose()` writes both).
    func instances() -> [String: InstanceSet] {
        var cone = InstanceSet(), horse = InstanceSet(), chip = InstanceSet()
        guard standing else { return ["roadwork-cones": cone, "roadwork-horses": horse, "roadwork-chips": chip] }
        func write(_ items: [RoadworkCone], _ set: inout InstanceSet) {
            set.count = items.count
            for (n, c) in items.enumerated() {
                let q = c.quat ?? streetAxisAngle(SIMD3(0, 1, 0), c.yaw)
                set.put(n, compose(SIMD3(c.x, c.y, c.z), q, SIMD3(1, 1, 1)))
            }
        }
        write(cones, &cone)
        write(horses, &horse)
        chip.count = chips.count
        for (n, c) in chips.enumerated() {
            // A dormant slot is spelled as zero size: the mesh has no per-instance visibility.
            if !c.live { chip.put(n, compose(.zero, identityQ, .zero)) } else {
                chip.put(n, compose(SIMD3(c.x, c.y, c.z), c.quat, SIMD3(c.long, 1, 1)))
            }
        }
        return ["roadwork-cones": cone, "roadwork-horses": horse, "roadwork-chips": chip]
    }

    /// The meshes a zone builds when it is placed, by their path under the `roadwork` group:
    /// `roadwork-static` (the hole and the rubble, in the group's space) and
    /// `roadwork-barrier-<n>/roadwork-trestle-<k>` (each half in its own local frame). They change
    /// when `built` does. Material: `propMaterial()` (vertex colours); the static mesh receives
    /// shadows, the trestles only cast.
    func geometries() -> [String: RoadworkGeometry] {
        guard standing else { return [:] }
        var out = ["roadwork-static": staticGeometry]
        for (n, barrier) in barriers.enumerated() {
            for (k, piece) in barrier.pieces.enumerated() { out["roadwork-barrier-\(n)/roadwork-trestle-\(k)"] = piece.geometry }
        }
        return out
    }
}

extension Roadwork {
    /// The zone's placed meshes as the renderer takes them (`Game.geometries()`), each on a kit mesh
    /// the web names for it under `roadwork-specimens`, in the `roadwork` group's space (`pose` sets
    /// the specimens group where the group would be): `roadwork-specimen-static` is the hole and the
    /// rubble as built; `roadwork-specimen-trestles` is every trestle half, each moved by its holder
    /// and its own transform (as `pose` would move its node), merged into one. The zone's fade rides
    /// as a per-vertex alpha while it is off the opaque path.
    /// The specimens are baked `transparent` (they warm the fade first); `pose()` sets their nodes'
    /// `opaque` while the zone is (KitNode.opaque), so at full alpha these draw opaque as the web's.
    func drawGeometries() -> [String: DynamicGeometry] {
        guard standing, groupVisible else { return [:] }
        let alpha = Float(state.alpha)
        func dyn(_ g: RoadworkGeometry) -> DynamicGeometry {
            var d = DynamicGeometry(positions: g.positions, normals: g.normals, colors: g.colors)
            if !opaque { d.alphas = [Float](repeating: alpha, count: g.positions.count / 3) }
            return d
        }
        var trestles = RoadworkGeometry()
        for barrier in barriers {
            let holder = compose(barrier.holderPosition, barrier.holderQuaternion, SIMD3(1, 1, 1))
            for piece in barrier.pieces {
                let r = piece.rotation
                let m = multiply(holder, compose(piece.position, streetQuat(r.x, r.y, r.z), SIMD3(1, 1, 1)))
                let g = piece.geometry
                for v in 0..<(g.positions.count / 3) {
                    let x = Double(g.positions[v * 3]), y = Double(g.positions[v * 3 + 1]), z = Double(g.positions[v * 3 + 2])
                    trestles.positions += [Float(m[0] * x + m[4] * y + m[8] * z + m[12]),
                                           Float(m[1] * x + m[5] * y + m[9] * z + m[13]),
                                           Float(m[2] * x + m[6] * y + m[10] * z + m[14])]
                    if g.normals.count >= (v + 1) * 3 {
                        let nx = Double(g.normals[v * 3]), ny = Double(g.normals[v * 3 + 1]), nz = Double(g.normals[v * 3 + 2])
                        trestles.normals += [Float(m[0] * nx + m[4] * ny + m[8] * nz),
                                             Float(m[1] * nx + m[5] * ny + m[9] * nz),
                                             Float(m[2] * nx + m[6] * ny + m[10] * nz)]
                    }
                }
                trestles.colors += g.colors
            }
        }
        var out = ["roadwork-specimen-static": dyn(staticGeometry)]
        if !trestles.positions.isEmpty { out["roadwork-specimen-trestles"] = dyn(trestles) }
        return out
    }
}

// --- three's maths, as the zone's builders use it -------------------------------------------------

/// three's Quaternion.setFromRotationMatrix, for the lane frame's basis.
private func roadworkQuaternion(m11: Double, m12: Double, m13: Double, m21: Double, m22: Double, m23: Double,
                                m31: Double, m32: Double, m33: Double) -> SIMD4<Double> {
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

/// `new THREE.Color(hex)`: sRGB bytes into the linear working space.
private func roadworkColor(_ hex: Int) -> SIMD3<Double> {
    func lin(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
    return SIMD3(lin(Double((hex >> 16) & 255) / 255), lin(Double((hex >> 8) & 255) / 255), lin(Double(hex & 255) / 255))
}

/// palette.js `jitterColor(base, rng, { h: 0.01, s: 0.05, l })`: three's getHSL and setHSL, both in
/// the working (linear) space, with a jitter on each of the three in between.
private func roadworkJitterColor(_ hex: Int, _ rng: Rng, l lj: Double) -> SIMD3<Double> {
    let c = roadworkColor(hex)
    let r = c.x, g = c.y, b = c.z
    let mx = max(r, g, b), mn = min(r, g, b)
    var hue = 0.0, saturation = 0.0
    let lightness = (mn + mx) / 2.0
    if mn != mx {
        let delta = mx - mn
        saturation = lightness <= 0.5 ? delta / (mx + mn) : delta / (2 - mx - mn)
        if mx == r { hue = (g - b) / delta + (g < b ? 6 : 0) } else if mx == g { hue = (b - r) / delta + 2 } else { hue = (r - g) / delta + 4 }
        hue /= 6
    }
    var h = fmod(hue + rng.jitter(0.01) + 1, 1)
    let s = max(0, min(1, saturation + rng.jitter(0.05)))
    let l = max(0.05, min(0.95, lightness + rng.jitter(lj)))
    // setHSL
    h = fmod(fmod(h, 1) + 1, 1)
    if s == 0 { return SIMD3(l, l, l) }
    let p = l <= 0.5 ? l * (1 + s) : l + s - (l * s)
    let q = (2 * l) - p
    func hue2rgb(_ p: Double, _ q: Double, _ tIn: Double) -> Double {
        var t = tIn
        if t < 0 { t += 1 }
        if t > 1 { t -= 1 }
        if t < 1.0 / 6 { return p + (q - p) * 6 * t }
        if t < 1.0 / 2 { return q }
        if t < 2.0 / 3 { return p + (q - p) * 6 * (2.0 / 3 - t) }
        return p
    }
    return SIMD3(hue2rgb(q, p, h + 1.0 / 3), hue2rgb(q, p, h), hue2rgb(q, p, h - 1.0 / 3))
}

/// A three BufferGeometry as the roadworks' builders leave one: non-indexed triangles whose
/// positions live in a Float32Array, so every operation reads float32 and stores float32 (kept
/// here as doubles holding float32 values, to round where three rounds).
private struct RoadworkGeo {
    var p: [Double] = []
    var n: [Double] = []
    var c: [Double] = []

    private static func f(_ v: Double) -> Double { Double(Float(v)) }

    /// `new THREE.BoxGeometry(w, h, d)` after `toNonIndexed()`.
    static func box(_ width: Double, _ height: Double, _ depth: Double) -> RoadworkGeo {
        var g = RoadworkGeo()
        // buildPlane(u, v, w, udir, vdir, width, height, depth) with one segment each way.
        func plane(_ u: Int, _ v: Int, _ w: Int, _ udir: Double, _ vdir: Double, _ pw: Double, _ ph: Double, _ pd: Double) {
            var verts: [[Double]] = []
            for iy in 0...1 {
                let y = Double(iy) * ph - ph / 2
                for ix in 0...1 {
                    let x = Double(ix) * pw - pw / 2
                    var vec = [0.0, 0.0, 0.0]
                    vec[u] = x * udir
                    vec[v] = y * vdir
                    vec[w] = pd / 2
                    verts.append(vec.map(f))
                }
            }
            // a = 0, b = 2, c = 3, d = 1: (a, b, d), (b, c, d)
            for k in [0, 2, 1, 2, 3, 1] { g.p += verts[k] }
        }
        plane(2, 1, 0, -1, -1, depth, height, width)
        plane(2, 1, 0, 1, -1, depth, height, -width)
        plane(0, 2, 1, 1, 1, width, depth, height)
        plane(0, 2, 1, 1, -1, width, depth, -height)
        plane(0, 1, 2, 1, -1, width, height, depth)
        plane(0, 1, 2, -1, -1, width, height, -depth)
        return g
    }

    /// `new THREE.PlaneGeometry(w, h)` after `toNonIndexed()`.
    static func plane(_ width: Double, _ height: Double) -> RoadworkGeo {
        var g = RoadworkGeo()
        var verts: [[Double]] = []
        for iy in 0...1 {
            let y = Double(iy) * height - height / 2
            for ix in 0...1 {
                let x = Double(ix) * width - width / 2
                verts.append([f(x), f(-y), 0])
            }
        }
        for k in [0, 2, 1, 2, 3, 1] { g.p += verts[k] }
        return g
    }

    /// `new THREE.DodecahedronGeometry(radius, 0)`: PolyhedronGeometry's own subdivision at detail
    /// 0, each face's corners pushed as (a→b, a→c, a), then every vertex put on the sphere.
    static func dodecahedron(_ radius: Double) -> RoadworkGeo {
        let t = (1 + 5.0.squareRoot()) / 2
        let r = 1 / t
        let vertices: [Double] = [
            -1, -1, -1, -1, -1, 1, -1, 1, -1, -1, 1, 1, 1, -1, -1, 1, -1, 1, 1, 1, -1, 1, 1, 1,
            0, -r, -t, 0, -r, t, 0, r, -t, 0, r, t,
            -r, -t, 0, -r, t, 0, r, -t, 0, r, t, 0,
            -t, 0, -r, t, 0, -r, -t, 0, r, t, 0, r,
        ]
        let indices = [
            3, 11, 7, 3, 7, 15, 3, 15, 13, 7, 19, 17, 7, 17, 6, 7, 6, 15,
            17, 4, 8, 17, 8, 10, 17, 10, 6, 8, 0, 16, 8, 16, 2, 8, 2, 10,
            0, 12, 1, 0, 1, 18, 0, 18, 16, 6, 10, 2, 6, 2, 13, 6, 13, 15,
            2, 16, 18, 2, 18, 3, 2, 3, 13, 18, 1, 9, 18, 9, 11, 18, 11, 3,
            4, 14, 12, 4, 12, 0, 4, 0, 8, 11, 9, 5, 11, 5, 19, 11, 19, 7,
            19, 5, 14, 19, 14, 4, 19, 4, 17, 1, 12, 14, 1, 14, 5, 1, 5, 9,
        ]
        var g = RoadworkGeo()
        func vertex(_ i: Int) -> SIMD3<Double> { SIMD3(vertices[i * 3], vertices[i * 3 + 1], vertices[i * 3 + 2]) }
        // Vector3.lerp: `this.x += (v.x - this.x) * alpha`.
        func lerp(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ alpha: Double) -> SIMD3<Double> {
            SIMD3(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha)
        }
        var buffer: [SIMD3<Double>] = []
        for i in stride(from: 0, to: indices.count, by: 3) {
            let a = vertex(indices[i]), b = vertex(indices[i + 1]), c = vertex(indices[i + 2])
            let a0 = lerp(a, c, 0), b0 = lerp(b, c, 0)
            let v00 = lerp(a0, b0, 0), v01 = lerp(a0, b0, 1)
            let v10 = lerp(a, c, 1)
            buffer += [v01, v10, v00]
        }
        for v in buffer {
            let len = (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot()
            let inv = 1 / (len == 0 ? 1 : len)
            g.p += [f(v.x * inv * radius), f(v.y * inv * radius), f(v.z * inv * radius)]
        }
        return g
    }

    // BufferGeometry.translate / scale / rotateX / rotateY: a Matrix4 applied to each position
    // (`Vector3.applyMatrix4`, the full row sums, then stored back to float32).
    private mutating func apply(_ e: [Double]) {
        for i in stride(from: 0, to: p.count, by: 3) {
            let x = p[i], y = p[i + 1], z = p[i + 2]
            let w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
            p[i] = RoadworkGeo.f((e[0] * x + e[4] * y + e[8] * z + e[12]) * w)
            p[i + 1] = RoadworkGeo.f((e[1] * x + e[5] * y + e[9] * z + e[13]) * w)
            p[i + 2] = RoadworkGeo.f((e[2] * x + e[6] * y + e[10] * z + e[14]) * w)
        }
    }
    mutating func translate(_ x: Double, _ y: Double, _ z: Double) { apply([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]) }
    mutating func scale(_ x: Double, _ y: Double, _ z: Double) { apply([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]) }
    mutating func rotateX(_ theta: Double) {
        let c = cos(theta), s = sin(theta)
        apply([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])
    }
    mutating func rotateY(_ theta: Double) {
        let c = cos(theta), s = sin(theta)
        apply([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])
    }

    /// util/geo.js `jitterVertices`: displace every vertex, keyed by *position* (to four decimals),
    /// so the corners a non-indexed solid repeats move together. Three draws a distinct position.
    mutating func jitterVertices(_ rng: Rng, _ amount: Double) {
        var offsets: [String: SIMD3<Double>] = [:]
        func fixed(_ v: Double) -> String { v == 0 ? "0.0000" : String(format: "%.4f", v) }
        for i in stride(from: 0, to: p.count, by: 3) {
            let x = p[i], y = p[i + 1], z = p[i + 2]
            let id = "\(fixed(x)),\(fixed(y)),\(fixed(z))"
            var offset = offsets[id]
            if offset == nil {
                let ox = rng.jitter(amount), oy = rng.jitter(amount), oz = rng.jitter(amount)
                offset = SIMD3(ox, oy, oz)
                offsets[id] = offset
            }
            p[i] = RoadworkGeo.f(x + offset!.x); p[i + 1] = RoadworkGeo.f(y + offset!.y); p[i + 2] = RoadworkGeo.f(z + offset!.z)
        }
    }

    /// util/geo.js `bakeColor`: one colour on every vertex, and `computeVertexNormals` (a triangle
    /// soup: each face's own normal on its three corners, then normalised in float32).
    mutating func bake(_ color: SIMD3<Double>) {
        let f = RoadworkGeo.f
        c = []; n = []
        for i in stride(from: 0, to: p.count, by: 9) {
            let a = SIMD3(p[i], p[i + 1], p[i + 2]), b = SIMD3(p[i + 3], p[i + 4], p[i + 5]), cc = SIMD3(p[i + 6], p[i + 7], p[i + 8])
            let cb = cc - b, ab = a - b
            let cr = SIMD3(f(cb.y * ab.z - cb.z * ab.y), f(cb.z * ab.x - cb.x * ab.z), f(cb.x * ab.y - cb.y * ab.x))
            let len = (cr.x * cr.x + cr.y * cr.y + cr.z * cr.z).squareRoot()
            let inv = 1 / (len == 0 ? 1 : len)
            let nn = [f(cr.x * inv), f(cr.y * inv), f(cr.z * inv)]
            for _ in 0..<3 { n += nn; c += [f(color.x), f(color.y), f(color.z)] }
        }
    }

    /// `mergeGeometries`: one part after another.
    mutating func append(_ g: RoadworkGeo) { p += g.p; n += g.n; c += g.c }

    func finish() -> RoadworkGeometry {
        RoadworkGeometry(positions: p.map { Float($0) }, normals: n.map { Float($0) }, colors: c.map { Float($0) })
    }
}

/// geometry/roadworks.js `barricadeParts({ width })`'s trestle, merged (centreX 0; the ramp it also
/// returns is not built). Two plank rows of nine alternating stripes on four splayed legs and two feet.
private func roadworkTrestle(width: Double) -> RoadworkGeo {
    var parts = RoadworkGeo()
    let half = width / 2
    let band = roadworkColor(RWK.barrierBand), orange = roadworkColor(RWK.barrier)
    for side in [-1.0, 1.0] {
        let x = 0 + side * (half - 0.35)
        for splay in [-1.0, 1.0] {
            var leg = RoadworkGeo.box(0.13, RWK.BARRIER_TOP, 0.13)
            leg.translate(x, RWK.BARRIER_TOP / 2, splay * 0.28)
            leg.bake(band)
            parts.append(leg)
        }
        var foot = RoadworkGeo.box(0.2, 0.08, 0.85)
        foot.translate(x, 0.04, 0)
        foot.bake(orange)
        parts.append(foot)
    }
    let seg = width / Double(RWK.STRIPES)
    for y in [RWK.PLANK_LOW, RWK.PLANK_HIGH] {
        for n in 0..<RWK.STRIPES {
            var box = RoadworkGeo.box(seg * 1.02, RWK.PLANK_H, RWK.PLANK_T)
            box.translate(0 - half + seg * (Double(n) + 0.5), y + RWK.PLANK_H / 2, 0)
            box.bake(n % 2 == 0 ? orange : band)
            parts.append(box)
        }
    }
    return parts
}

/// geometry/roadworks.js `rubbleParts(x, z, rng)`: four to six chiselled chunks in a heap.
private func roadworkRubbleParts(_ x: Double, _ z: Double, _ rng: Rng) -> RoadworkGeo {
    var parts = RoadworkGeo()
    let n = rng.int(4, 6)
    for k in 0..<n {
        let r = rng.range(0.13, 0.24)
        var chunk = RoadworkGeo.dodecahedron(r)
        chunk.jitterVertices(rng, r * 0.25)
        let sx = rng.range(1, 1.5), sy = rng.range(0.55, 0.85), sz = rng.range(1, 1.4)
        chunk.scale(sx, sy, sz)
        chunk.rotateY(rng.range(0, Double.pi * 2))
        let a = rng.range(0, Double.pi * 2)
        let d = k == 0 ? 0 : rng.range(0.2, RWK.RUBBLE_R - r)
        chunk.translate(x + cos(a) * d, r * 0.35, z + sin(a) * d)
        let base = rng.chance(0.65) ? RWK.rubble : RWK.spoil
        chunk.bake(roadworkJitterColor(base, rng, l: 0.06))
        parts.append(chunk)
    }
    return parts
}
