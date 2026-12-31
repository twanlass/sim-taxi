import Foundation
import simd

// game/drawbridge.js: the lifting span. The state machine (a request, the deck clearing, the arms
// coming down, the leaves going up, the hold, and the way back), what it closes to traffic and to
// the router, the jump it offers the taxi (`stunt`), what free driving reads (`arms`, `barred`),
// and the pose of its leaves, arms and lamps. The meshes are the kit's (`drawbridge`): nothing here
// builds geometry, so the web's `rng` (the deck's and the gate's colour jitter) has no reader.
//
// Default path only: `stunt` is on (`?bridgejump=classic`, the one long leaf, is not ported).

enum DrawbridgeK {
    // How far the leaves tip. 70° is steep enough to read as "open" from the game's fixed diagonal.
    static let LIFT_ANGLE = 70 * (Double.pi / 180)
    static let LIFT_SECONDS = 6.8
    static let LOWER_SECONDS = 6.0
    static let BARRIER_SECONDS = 2.2
    static let BARRIER_DROP = 88 * (Double.pi / 180)
    static let BARRIER_R = 0.16
    static let BARRIER_SETBACK = 0.1
    static let ARM_Y = 1.08
    /// The pillars, on the corner where the footway meets the walk along the river, and the fixed end of
    /// each footway they stand on.
    static let HOUSE_W = 1.4
    static let HOUSE_X = 0.35
    static let LEDGE = River.DECK_OVERHANG + 0.1
    static let ARM_REACH = 0.92
    static let LAMP_PERIOD = 1.0
    static let LAMP_TAIL = 1.0
    static let LAMP_AT = [0.16, 0.9]
    static let LAMP_H = 0.2
    /// The span comes down on its own after this long, whoever asked for it.
    static let HOLD_SECONDS = 20.0
    /// The jump window's leaf angles.
    static let STUNT_FROM = 8 * (Double.pi / 180)
    static let STUNT_TO = 45 * (Double.pi / 180)
    static let ARM_KNOCK_SECONDS = 1.6
    /// The steepest leaf a snapped arm's pieces lie on; past it they fall into the channel.
    static let DEBRIS_HOLD = 20 * (Double.pi / 180)
    /// city/river.js WATER_Y: where a piece that falls off the leaf ends up.
    static let WATER_Y = -2.0
    static let PHASES = ["open", "clearing", "closing", "lifting", "up", "lowering", "raising"]
    /// Nothing may cross: the router's answer.
    static let SHUT: Set<String> = ["clearing", "closing", "lifting", "up", "lowering"]
    /// The arms bar the road: free driving's answer.
    static let BARRED: Set<String> = ["closing", "lifting", "up", "lowering"]
}
private typealias K = DrawbridgeK

/// The seconds from the arms starting down to the leaves fully up (game/boats.js reads it).
let OPEN_SECONDS = DrawbridgeK.BARRIER_SECONDS + DrawbridgeK.LIFT_SECONDS

struct DrawbridgeState {
    var phase = "open"
    var t = 0.0
    /// 0 down, 1 fully raised.
    var lift = 0.0
    /// 0 up (out of the way), 1 down across the road.
    var barrier = 0.0
    var requested = false
    /// Seconds the warning lamps have been running, or -1 while they are dark.
    var flash = -1.0
    /// Counts lifts, so a jump the gate let through belongs to one cycle only.
    var cycle = 0
    /// Seconds since the taxi went through each arm, or -1 (`?armbreak=classic` only; not ported).
    var knocked = [-1.0, -1.0]
    /// Snapped by the taxi this cycle (game/armbreak.js).
    var broken = [false, false]
}

/// The road between the two arms, for free driving (game/freedrive.js `bridgeGate`).
struct DrawbridgeArms { let cx: Double, half: Double, z0: Double, z1: Double }

final class Drawbridge {
    let line: Int
    let span: BridgeSpan
    /// The two lanes over the span: southbound (enters at z0) then northbound (enters at z1).
    let laneIds: [String]
    let leafLen: Double
    var state = DrawbridgeState()
    let arms: DrawbridgeArms

    // What main.js hands `createDrawbridge`, and what the web calls on game/route.js.
    /// The span has started a cycle (or the jump window shut): re-plan the taxi's route.
    var replan: (() -> Void)?
    /// The leaves have come home; a foot at each abutment, for the dust.
    var onLand: (([XZ]) -> Void)?
    /// An arm snapped where the taxi hit it (main.js `onSnap`): the crash, the shake, the dust.
    /// `arms` is how many are down this cycle.
    var onSnap: ((_ x: Double, _ z: Double, _ dir: Double, _ arms: Int) -> Void)?
    /// The pieces a snapped arm comes apart in.
    let debris = ArmBreak(rng: Rng(66_066), dark: colorHex(0x26282C), light: colorHex(0xEDE9DF))
    /// game/route.js `setBlockedLanes` and `setStuntLanes`, for whoever ports the router.
    var setBlockedLanes: (([String]) -> Void)?
    var setStuntLanes: (([String]) -> Void)?

    private var wasPlannable = false
    private(set) lazy var stuntObject = DrawbridgeStunt(self)
    /// The jump, for sim/traffic.js (`setBridgeStunt`).
    var stunt: BridgeStunt { stuntObject }

    /// `createDrawbridge`: nil on a city with no lifting span.
    init?(net: RoadNet, replan: (() -> Void)? = nil, onLand: (([XZ]) -> Void)? = nil,
          setBlockedLanes: (([String]) -> Void)? = nil, setStuntLanes: (([String]) -> Void)? = nil) {
        guard let line = River.drawbridgeLine(), let span = River.bridgeSpan(line) else { return nil }
        let ids = [net.laneByGrid(DIR.PZ, line, span.row + 1)?.id, net.laneByGrid(DIR.NZ, line, span.row)?.id].compactMap { $0 }
        if ids.count != 2 { return nil }
        self.line = line; self.span = span; laneIds = ids
        let length = span.z1 - span.z0
        // Split down the middle: two leaves, hinged at the banks.
        leafLen = length / 2
        arms = DrawbridgeArms(cx: span.cx, half: span.outer, z0: span.z0 - K.BARRIER_SETBACK, z1: span.z1 + K.BARRIER_SETBACK)
        self.replan = replan; self.onLand = onLand
        self.setBlockedLanes = setBlockedLanes; self.setStuntLanes = setStuntLanes
        publish()
    }

    private func smooth(_ t: Double) -> Double { t * t * (3 - 2 * t) }

    /// Nothing on the deck, and nothing in a junction committed to it.
    private func deckClear(_ cars: [Car]) -> Bool {
        !cars.contains { car in laneIds.contains(car.lane.id) || (car.turn.map { laneIds.contains($0.outLane) } ?? false) }
    }

    func angle() -> Double { state.lift * K.LIFT_ANGLE }
    /// Whether the router may still plan the jump: from the request until the leaf is past the window.
    private func plannable() -> Bool {
        state.phase == "clearing" || state.phase == "closing" || (state.phase == "lifting" && angle() <= K.STUNT_TO)
    }

    private func publish() {
        let shut = K.SHUT.contains(state.phase)
        setClosedLanes(shut ? laneIds : [], "drawbridge")
        setBlockedLanes?(shut ? laneIds : [])
        wasPlannable = plannable()
        setStuntLanes?(wasPlannable ? laneIds : [])
    }

    /// The taxi at the arm: "pass" (the deck is still a road), "hold", "go" (jump it) or "refuse".
    func gate(boost: Bool) -> String {
        switch state.phase {
        case "clearing": return "pass"
        case "closing": return "hold"
        case "lifting":
            let a = angle()
            if a > K.STUNT_TO { return "refuse" }
            return a >= K.STUNT_FROM && boost ? "go" : "hold"
        default: return "refuse"
        }
    }

    /// The hinge a lane enters over: which end, where, and which way the lane runs.
    func hingeFor(_ laneId: String) -> (end: Int, z: Double, dir: Double)? {
        guard let end = laneIds.firstIndex(of: laneId) else { return nil }
        return (end, end == 0 ? span.z0 : span.z1, end == 0 ? 1 : -1)
    }

    private func enter(_ phase: String) {
        state.phase = phase
        state.t = 0
        publish()
        if phase == "clearing" {
            state.cycle += 1
            // A new pair of arms for the new cycle, arriving vertical with the lamps just starting.
            state.broken = [false, false]
            replan?()
        }
    }

    private func flashing() -> Bool {
        state.phase != "open" || (state.flash >= 0 && state.t < K.LAMP_TAIL)
    }

    /// `cars` is every car on the road, the taxi included (`traffic.cars`).
    func update(_ dt: Double, _ cars: [Car] = []) {
        state.t += dt
        debris.update(dt) { [unowned self] x, z in self.groundAt(x, z) }
        state.knocked = state.knocked.map { t in t < 0 || t > K.ARM_KNOCK_SECONDS + 0.5 ? -1 : t + dt }
        state.flash = flashing() ? (state.flash < 0 ? 0 : state.flash + dt) : -1

        switch state.phase {
        case "open":
            state.barrier = 0
            if state.requested { enter("clearing") }
        case "clearing":
            // The arms stay up while anything is still on the deck: a car is never shut in.
            state.barrier = 0
            if deckClear(cars) { enter("closing") }
        case "closing":
            state.barrier = min(1, state.t / K.BARRIER_SECONDS)
            if state.t >= K.BARRIER_SECONDS && deckClear(cars) { enter("lifting") }
        case "lifting":
            state.lift = smooth(min(1, state.t / K.LIFT_SECONDS))
            // The leaf has risen past the jump window: the router stops offering it.
            if wasPlannable && !plannable() {
                publish()
                replan?()
            }
            if state.t >= K.LIFT_SECONDS { enter("up") }
        case "up":
            state.lift = 1
            if !state.requested || state.t >= K.HOLD_SECONDS {
                state.requested = false
                enter("lowering")
            }
        case "lowering":
            state.lift = 1 - smooth(min(1, state.t / K.LOWER_SECONDS))
            if state.t >= K.LOWER_SECONDS {
                state.lift = 0
                enter("raising")
                onLand?([XZ(x: span.cx, z: span.z0), XZ(x: span.cx, z: span.z1)])
            }
        case "raising":
            state.barrier = max(0, 1 - state.t / K.BARRIER_SECONDS)
            if state.t >= K.BARRIER_SECONDS { enter("open") }
        default: break
        }
    }

    /// Barred from the moment the arms start down until they are more than half way back up.
    var barred: Bool { K.BARRED.contains(state.phase) || (state.phase == "raising" && state.barrier > 0.5) }
    /// Ask for the leaf. Idempotent while a cycle is already running.
    func request() { state.requested = true }
    /// The boat is through; come back down.
    func release() { state.requested = false }
    /// True while nothing may cross: the router's answer, not the leaf's angle.
    var closed: Bool { K.SHUT.contains(state.phase) }

    func dispose() {
        setClosedLanes([], "drawbridge")
        setBlockedLanes?([])
        setStuntLanes?([])
    }

    // --- The pose (the web's `pose()`, run at the end of every update) ------------------------------

    /// Each leaf's `rotation.x`: the north leaf tips back, the south one forward.
    func leafAngle(_ k: Int) -> Double { (k == 0 ? -1 : 1) * state.lift * K.LIFT_ANGLE }
    /// Each arm's `rotation.z`: BARRIER_DROP upright, level across the road, thrown back up while knocked.
    func armAngle(_ k: Int) -> Double {
        let t = state.knocked[k]
        let knock = t < 0 ? 0 : t < 0.12 ? t / 0.12 : max(0, 1 - (t - K.ARM_KNOCK_SECONDS) / 0.5)
        let down = state.barrier * (1 - knock)
        return K.BARRIER_DROP * (1 - down)
    }
    /// The arm's hinge and length: on the street face of the -x pillar (drawbridge.js `drawbridgeHouses`,
    /// `hingeX`).
    private var hingeX: Double { span.cx - (span.half + K.HOUSE_X + K.HOUSE_W / 2) }
    private func armPost(_ k: Int) -> V3 {
        V3(hingeX, K.ARM_Y, k == 0 ? span.z0 - K.BARRIER_SETBACK : span.z1 + K.BARRIER_SETBACK)
    }
    private var armLen: Double { span.cx + span.half * K.ARM_REACH - hingeX }

    /// Snap arm `k` where the taxi hit it (game/armbreak.js).
    func snap(_ k: Int, _ hit: ArmHit) {
        if state.broken[k] { return }
        state.broken[k] = true
        let post = armPost(k)
        debris.snap(k, post: post, angle: armAngle(k), len: armLen, hit: hit)
        onSnap?(hit.x ?? post.x + armLen / 2, post.z, hit.dir ?? 1, state.broken.filter { $0 }.count)
    }

    /// What a piece lands on: the road, a leaf at its live angle, or the water between them.
    func groundAt(_ x: Double, _ z: Double) -> Double {
        let across = abs(x - span.cx)
        if across > span.outer || z <= span.z0 || z >= span.z1 { return 0 }
        // The fixed ends of the footways.
        if across > span.half && (z < span.z0 + K.LEDGE || z > span.z1 - K.LEDGE) { return 0 }
        let a = angle()
        if a > K.DEBRIS_HOLD { return K.WATER_Y }
        let reach = leafLen * cos(a)
        let near = z - span.z0, far = span.z1 - z
        if near <= reach { return near * tan(a) }
        if far <= reach { return far * tan(a) }
        return DrawbridgeK.WATER_Y
    }

    /// Whether lamp `i` is lit (two per arm in arm order): the pairs alternate at LAMP_PERIOD.
    func lampLit(_ i: Int) -> Bool {
        let phase = state.flash < 0 ? -1 : jsMod(state.flash / K.LAMP_PERIOD, 1)
        return phase >= 0 && (phase < 0.5) == (i % 2 == 0)
    }

    private var nodes: (leaves: [KitNode], arms: [KitNode], lamps: [KitNode])?
    /// The kit's nodes under `drawbridge`: the two leaf meshes (each under its hinge group), the two
    /// arm groups and their four lamps, in the web's order. Found by structure, so a kit baked before
    /// the groups were named (`drawbridge-pivot`, `drawbridge-gate`) poses the same.
    func find(_ kit: Kit) -> (leaves: [KitNode], arms: [KitNode], lamps: [KitNode])? {
        guard let group = kit.node("drawbridge") else { return nil }
        var leaves: [KitNode] = [], arms: [KitNode] = [], lamps: [KitNode] = []
        for child in kit.children(of: group) where child.type == "Group" {
            let under = kit.children(of: child)
            if let leaf = under.first(where: { $0.name == "drawbridge-leaf" }) { leaves.append(leaf) }
            if under.contains(where: { $0.name == "drawbridge-arm" }) {
                arms.append(child)
                lamps += under.filter { $0.name == "drawbridge-lamp" }
            }
        }
        return leaves.count == 2 && arms.count == 2 && lamps.count == 4 ? (leaves, arms, lamps) : nil
    }

    /// Write the state to the kit: `lampOn`/`lampOff` are the lamps' two colours (Data/world.json).
    func pose(kit: Kit, lampOn: SIMD3<Float>? = nil, lampOff: SIMD3<Float>? = nil) {
        if nodes == nil { nodes = find(kit) }
        guard let nodes else { return }
        for (k, leaf) in nodes.leaves.enumerated() { leaf.setEuler(leafAngle(k), 0, 0) }
        for (k, arm) in nodes.arms.enumerated() {
            arm.setEuler(0, 0, armAngle(k))
            // Snapped: the bar gone, the stub on the post (a kit baked before the stub has none).
            if let bar = kit.node("drawbridge-arm", under: arm) { bar.visible = !state.broken[k] }
            if let stub = kit.node("drawbridge-arm-stub", under: arm) { stub.visible = state.broken[k] }
        }
        for (i, lamp) in nodes.lamps.enumerated() {
            lamp.visible = !state.broken[i / 2]
            let lit = lampLit(i)
            // The web swaps the unlit material's colour (lightYellow / gateLampOff) and sets the
            // bloom's emissive scale to 1 / 0. The kit bakes the lamp dark, so the tint is the ratio
            // and the bloom is the marked level (`bloomBase`) scaled.
            if let lampOn, let lampOff { lamp.tint = lit ? lampOn / simd_max(lampOff, SIMD3(repeating: 1e-6)) : SIMD3(1, 1, 1) }
            lamp.bloomScale = lit ? 1 : 0
        }
    }
}

/// `drawbridge.stunt`: the jump, as sim/traffic.js reads it. `angle` is live: the leaf keeps rising
/// under a taxi riding up it.
final class DrawbridgeStunt: BridgeStunt {
    private unowned let bridge: Drawbridge
    let laneIds: Set<String>
    var leafLen: Double { bridge.leafLen }
    /// The jump window's leaf angles, radians.
    let window = (from: DrawbridgeK.STUNT_FROM, to: DrawbridgeK.STUNT_TO)
    fileprivate init(_ bridge: Drawbridge) { self.bridge = bridge; laneIds = Set(bridge.laneIds) }
    func gate(_ car: Car) -> String { bridge.gate(boost: car.boost) }
    func angle() -> Double { bridge.angle() }
    func hingeFor(_ laneId: String) -> (z: Double, dir: Double)? { bridge.hingeFor(laneId).map { ($0.z, $0.dir) } }
    func cycle() -> Int { bridge.state.cycle }
    /// The taxi went through the arm on `laneId`'s bank: it snaps (game/armbreak.js).
    func knock(_ laneId: String, _ hit: ArmHit) {
        guard let h = bridge.hingeFor(laneId) else { return }
        var hit = hit
        if hit.dir == nil { hit.dir = h.dir }
        bridge.snap(h.end, hit)
    }
}
