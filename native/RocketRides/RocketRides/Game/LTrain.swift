import Foundation
import simd

// game/ltrain.js, what moves: the line's path (`planLTrain`), the train's timetable and its run
// along the track, the four cars and the lamp groups at each end, the sparks it asks for, where its
// rumble plays from, and the two things it tells its shaders (the fade slots over riders the deck
// would hide, and the headlight beams' strength). The structure (deck, trusses, bents) is baked.
// The meshes are the kit's (`ltrain` > `ltrainCars`, `ltrainLamps`).
//
// Default path only: the small city runs the line north-south down the first z-running arterial's
// median (`planStraight`; LTRAIN_WEST, the corner out through the west edge, is big-city only and
// not ported, though the path keeps its arc so it can be). `intro` is off by default (main.js passes
// `intro: false`), so the bents-rise-then-spans-drop entrance and its schedule are not ported.

enum LTrainK {
    static let DECK_TOP = 6.4
    static let GIRDER_D = 0.6
    static let DECK_UNDERSIDE = DECK_TOP - GIRDER_D
    static let TRACK_OFF = 0.0
    static let DECK_HALF_W = 1.35
    static let TIE_H = 0.1
    static let RAIL_H = 0.1
    static let RAIL_TOP = DECK_TOP + TIE_H + RAIL_H
    static let COLUMN_NOSE = 0.55
    static let OFFSHORE_PITCH = 11.0
    static let RING_CLEAR = 0.65
    static let ARC_STEP = 0.9
    static let CARS = 4
    static let CAR_LEN = 5.2
    static let CAR_GAP = 0.35
    static let CAR_W = 1.75
    static let BODY_H = 1.3
    static let TRAIN_LEN = Double(CARS) * CAR_LEN + Double(CARS - 1) * CAR_GAP
    static let ROOF_TOP = 0.3 + BODY_H + 0.15
    static let SPEED = 12.0
    static let RAMP = 2.5
    static let WAIT = [5.0, 14.0]
    static let BEAM_STRENGTH = 0.45
    static let SPARK_GAP = [1.2, 4.0]
    static let SPARK_MIN_SPEED = 6.0
    static let SPARK_PULSES = 3
    static let SPARK_PULSE_GAP = 0.09
    static let SPARK_COUNT = [6, 10]
    static let BOGIE_AT = CAR_LEN / 2 - 0.9
    static let FADE_SLOTS = 8
    static let FADE_IN = 2.6
    static let FADE_OUT = 5.0
    static let FADE_FLOOR = 0.22
    static let SUBJECT_Y = 1.1
    /// The deck hides what is up-screen of it: a rider's fade point is lifted along the view to deck height.
    static let FADE_LIFT = (DECK_TOP - GIRDER_D / 2 - SUBJECT_Y) * (VIEW_DIR.x / VIEW_DIR.y)
    /// A coast, as a distance from the origin.
    static func COAST(_ end: String) -> Double {
        switch end {
        case "west": return -coastWest()
        case "east": return coastEast()
        case "north": return -coastNorth()
        default: return coastSouth()
        }
    }
    /// Where the line ends: past the coast, past the fade, and a train's half-length more.
    static func LINE_END(_ end: String) -> Double { COAST(end) + EDGE_FADE + TRAIN_LEN / 2 + 2 }
    static func COAST_FROM(_ end: String) -> Double { COAST(end) - 5 }
    static let COAST_BAND = EDGE_FADE * 0.6
    /// `uLCoast`: the west, east, north and south coasts' distances from the origin, where the fade starts.
    static let uLCoast = (COAST_FROM("west"), COAST_FROM("east"), COAST_FROM("north"), COAST_FROM("south"))
    /// How much of the structure is left at (x, z): 1 on the island, 0 past the coast's fade band.
    static func coastKeep(_ x: Double, _ z: Double) -> Double {
        let c = uLCoast
        let past = max(-x - c.0, x - c.1, -z - c.2, z - c.3)
        let e = max(0, min(1, past / COAST_BAND))
        return 1 - e * e * (3 - 2 * e)
    }
}
private typealias K = LTrainK

/// One piece of the line: a straight (`x`, `z`, heading `hx`, `hz` at `a0`) or an arc about `cx`, `cz`.
struct LTrainSeg {
    var kind: String
    var a0: Double, a1: Double
    var x = 0.0, z = 0.0, hx = 0.0, hz = 0.0
    var cx = 0.0, cz = 0.0, r = 0.0, t0 = 0.0, turn = 0.0
}

/// `makePath`: the line as a distance `a` along it. `frame` is the point and heading there, `world`
/// the point `o` to the left of it.
struct LTrainPath {
    let segs: [LTrainSeg]
    private func segAt(_ a: Double) -> LTrainSeg {
        for s in segs where a <= s.a1 { return s }
        return segs[segs.count - 1]
    }
    func frame(_ a: Double) -> (x: Double, z: Double, hx: Double, hz: Double) {
        let s = segAt(a)
        if s.kind == "line" {
            let t = a - s.a0
            return (s.x + s.hx * t, s.z + s.hz * t, s.hx, s.hz)
        }
        let phi = s.t0 + s.turn * (a - s.a0) / s.r
        return (s.cx + s.r * cos(phi), s.cz + s.r * sin(phi), -s.turn * sin(phi), s.turn * cos(phi))
    }
    func world(_ a: Double, _ o: Double = 0) -> XZ {
        let f = frame(a)
        return XZ(x: f.x - f.hz * o, z: f.z + f.hx * o)
    }
    func yaw(_ a: Double) -> Double {
        let f = frame(a)
        return atan2(-f.hz, f.hx)
    }
    func nearest(_ x: Double, _ z: Double) -> (a: Double, d: Double) {
        var best = (a: segs[0].a0, d: Double.infinity)
        for (k, s) in segs.enumerated() {
            var a: Double
            if s.kind == "line" {
                // The first and last straights run on past their ends: a point off the map is still "along".
                let lo = k == 0 ? -Double.infinity : 0
                let hi = k == segs.count - 1 ? Double.infinity : s.a1 - s.a0
                let t = max(lo, min(hi, (x - s.x) * s.hx + (z - s.z) * s.hz))
                a = s.a0 + t
            } else {
                var du = atan2(z - s.cz, x - s.cx) - s.t0
                du = atan2(sin(du), cos(du)) * s.turn
                a = s.a0 + max(0, min((s.a1 - s.a0) / s.r, du)) * s.r
            }
            let p = world(a)
            let d = hypot(p.x - x, p.z - z)
            if d < best.d { best = (a, d) }
        }
        return best
    }
    func alongOf(_ x: Double, _ z: Double) -> Double { nearest(x, z).a }
    func straight(_ a0: Double, _ a1: Double) -> Bool {
        segs.contains { $0.kind == "line" && a0 >= $0.a0 - 1e-6 && a1 <= $0.a1 + 1e-6 }
    }
}

struct LTrainPlan {
    let path: LTrainPath
    let route: String           // "ns" | "ew"
    let line: Int
    /// The world point at the median's middle, where the group stands.
    let x: Double, z: Double
    let focus: XZ
    let introMid: Double
    let from: Double, to: Double
    /// Where the bents stand, as distances along the line.
    let columns: [Double]
    let laneOff: Double
    func world(_ a: Double, _ o: Double = 0) -> XZ { path.world(a, o) }
    func yaw(_ a: Double) -> Double { path.yaw(a) }
    func nearest(_ x: Double, _ z: Double) -> (a: Double, d: Double) { path.nearest(x, z) }
    func alongOf(_ x: Double, _ z: Double) -> Double { path.alongOf(x, z) }
}

/// `planLTrain`: nil on a city with no arterial to run down. (`lroute=classic`, the east-west line,
/// is `ns: false` here; the default is north-south.)
func planLTrain(ns: Bool = true) -> LTrainPlan? {
    var iz: Int? = nil
    var jx: Int? = nil
    for i in 1..<GRID_I where isArterialZ(i) { iz = i; break }
    for j in 0...GRID_J where isArterialX(j) { jx = j; break }
    // LTRAIN_WEST (big city only) would turn the line west here: `planWest`, not ported.
    return planStraight(ns ? iz : jx, ns)
}

private func planStraight(_ line: Int?, _ ns: Bool) -> LTrainPlan? {
    guard let line else { return nil }
    let c = ns ? lineX(line) : lineZ(line)
    // A bent at each end of every planted median on the line.
    var columns: [Double] = []
    for run in medianRuns() {
        if run.axis != (ns ? "z" : "x") || run.line != line { continue }
        if ns { columns.append(-run.to + K.COLUMN_NOSE); columns.append(-run.from - K.COLUMN_NOSE) }
        else { columns.append(run.from + K.COLUMN_NOSE); columns.append(run.to - K.COLUMN_NOSE) }
    }
    let ends = ns ? ["south", "north"] : ["west", "east"]
    // Past the last median the line is over the ring road and then the sea: bents at a pitch of
    // their own, the first one clear of the ring road's far kerb.
    let ringFrom = max(columns.map { abs($0) }.max() ?? 0, 0)
    let ringKerb = ns ? HALF_SPAN_Z + max(halfRoadX(0), halfRoadX(GRID_J)) : HALF_SPAN_X + max(halfRoadZ(0), halfRoadZ(GRID_I))
    let firstOffshore = max(ringFrom + K.OFFSHORE_PITCH, ringKerb + K.RING_CLEAR)
    for side in [-1.0, 1.0] {
        let end = K.LINE_END(ends[side < 0 ? 0 : 1])
        var x = firstOffshore
        // Over the north row it is still in the street: a bent clear of each junction where an island's noses would
        // be, and on its own pitch from past the street behind.
        if ns && side > 0 && northRow() < 0 {
            let clear = MEDIAN_END_GAP + K.COLUMN_NOSE
            columns.append(-lineZ(0) + halfRoadX(0) + clear)
            columns.append(-lineZ(-1) - halfRoadX(-1) - clear)
            x = -lineZ(-1) + halfRoadX(-1) + K.RING_CLEAR
        }
        while x < end { columns.append(side * x); x += K.OFFSHORE_PITCH }
    }
    columns.sort()
    let from = -K.LINE_END(ends[0])
    let to = K.LINE_END(ends[1])
    let path = LTrainPath(segs: [ns
        ? LTrainSeg(kind: "line", a0: from, a1: to, x: c, z: -from, hx: 0, hz: -1)
        : LTrainSeg(kind: "line", a0: from, a1: to, x: from, z: c, hx: 1, hz: 0)])
    let focus = path.world(ns ? 0 : 10)
    return LTrainPlan(path: path, route: ns ? "ns" : "ew", line: line, x: ns ? c : 0, z: ns ? 0 : c, focus: focus,
                      introMid: 0, from: from, to: to, columns: columns, laneOff: ns ? laneOffZ(line) : laneOffX(line))
}

struct LTrainState {
    var phase = "wait"          // "wait" | "run"
    var dir: Double
    /// The train's middle, as a distance along the line.
    var x = 0.0
    var t = 0.0
    var speed = 0.0
    var wait: Double
    /// Bumped once per departure: the hook a rumble or a horn would count.
    var runs = 0
}

/// `sparks.burst(x, y, z, yaw, count, speed, { reach, lift, floor })` (game/sparks.js).
struct LTrainSparks { let x: Double, y: Double, z: Double, yaw: Double; let count: Int; let speed: Double; let reach: Double, lift: Double, floor: Double }

final class LTrain {
    let plan: LTrainPlan
    var state: LTrainState
    private let rng: Rng
    /// The pool the wheels throw sparks into, or nil for none (then the stream takes no spark draws).
    var sparks: ((LTrainSparks) -> Void)?
    /// util/geo.js `lampOverSnow()`: 1 unless it is snowing.
    var lampOverSnow: () -> Double = { 1 }

    let runLength: Double
    private let cruiseLen: Double
    let runTime: Double

    // The pose `place()` leaves: each car's position (in the group's frame) and `rotation.y`, and the
    // lamp groups at the leading and trailing ends.
    private(set) var running = false
    private(set) var carPos = [SIMD3<Double>](repeating: SIMD3(0, 0, 0), count: LTrainK.CARS)
    private(set) var carYaw = [Double](repeating: 0, count: LTrainK.CARS)
    private(set) var headPos = SIMD3<Double>(0, 0, 0), headYaw = 0.0
    private(set) var tailPos = SIMD3<Double>(0, 0, 0), tailYaw = 0.0

    /// The beams' `uStrength` uniform (both `ltrainBeam` cones share one material): the renderer's
    /// cone (`ShaderFX.Kind.cone`), written in `pose`.
    private(set) var beamStrength = 0.0
    private(set) var beamLevel = 0.0
    /// `uLFade`, the shader's eight slots (x, z, strength; 0 for an empty one): the structure and
    /// the train dither down to FADE_FLOOR within FADE_IN..FADE_OUT of each, and past the coast
    /// (`LTrainK.uLCoast`, `COAST_BAND`). The renderer reads them through `shaderFade()`.
    private(set) var fadeSlots = [SIMD3<Double>](repeating: SIMD3(0, 0, 0), count: LTrainK.FADE_SLOTS)

    private var sparkWait: Double
    private var pulses = 0
    private var pulseWait = 0.0
    private var bogieX = 0.0

    /// `createLTrain(scene, rng, { sparks, lights: true, intro: false })`: nil with no line to run on.
    init?(rng: Rng, sparks: ((LTrainSparks) -> Void)? = nil) {
        guard let plan = planLTrain() else { return nil }
        self.plan = plan; self.rng = rng; self.sparks = sparks
        let dir: Double = rng.chance(0.5) ? 1 : -1
        state = LTrainState(dir: dir, wait: rng.range(1, 4))
        runLength = plan.to - plan.from
        cruiseLen = runLength - K.SPEED * K.RAMP
        runTime = K.RAMP * 2 + cruiseLen / K.SPEED
        sparkWait = rng.range(K.SPARK_GAP[0], K.SPARK_GAP[1])
        place()
    }

    /// Distance run after `t` seconds: a ramp up to cruise, the cruise, a ramp down.
    private func along(_ t: Double) -> Double {
        if t < K.RAMP { return K.SPEED * t * t / (2 * K.RAMP) }
        if t < runTime - K.RAMP { return K.SPEED * K.RAMP / 2 + K.SPEED * (t - K.RAMP) }
        let r = runTime - t
        return runLength - K.SPEED * r * r / (2 * K.RAMP)
    }

    private func place() {
        running = state.phase == "run"
        if !running { return }
        for n in 0..<K.CARS {
            // Each car rides on its two bogies: its middle is the chord's, its yaw the chord's.
            let mid = state.x - K.TRAIN_LEN / 2 + K.CAR_LEN / 2 + Double(n) * (K.CAR_LEN + K.CAR_GAP)
            let p0 = plan.world(mid - K.BOGIE_AT, K.TRACK_OFF)
            let p1 = plan.world(mid + K.BOGIE_AT, K.TRACK_OFF)
            carPos[n] = SIMD3((p0.x + p1.x) / 2 - plan.x, K.RAIL_TOP, (p0.z + p1.z) / 2 - plan.z)
            carYaw[n] = atan2(-(p1.z - p0.z), p1.x - p0.x)
        }
        let lead = state.dir > 0 ? K.CARS - 1 : 0
        let trail = state.dir > 0 ? 0 : K.CARS - 1
        let flip = state.dir > 0 ? 0 : Double.pi
        headPos = carPos[lead]; headYaw = carYaw[lead] + flip
        tailPos = carPos[trail]; tailYaw = carYaw[trail] + flip
    }

    /// How lit the night is where the train is, 0..1 (main.js: the running lights there, or the dusk).
    func setBeams(_ level: Double) {
        beamLevel = max(0, min(1, level))
        let nose = plan.world(state.x + state.dir * K.TRAIN_LEN / 2)
        beamStrength = K.BEAM_STRENGTH * beamLevel * K.coastKeep(nose.x, nose.z) * lampOverSnow()
    }

    private func depart() {
        state.phase = "run"
        state.t = 0
        state.runs += 1
    }

    func update(_ dt: Double) {
        if state.phase == "wait" {
            state.wait -= dt
            if state.wait <= 0 { depart() }
        }
        if state.phase == "run" {
            state.t += dt
            if state.t >= runTime {
                state.phase = "wait"
                state.wait = rng.range(K.WAIT[0], K.WAIT[1])
                state.dir = -state.dir
                state.speed = 0
            } else {
                let s = along(state.t)
                state.x = state.dir > 0 ? plan.from + s : plan.to - s
                state.speed = (along(state.t + 1e-3) - s) / 1e-3
            }
        }
        place()
        if sparks != nil { sparkle(dt) }
    }

    /// A short burst of pulses off one bogie, every few seconds while the train is at speed on the island.
    private func sparkle(_ dt: Double) {
        let mid = plan.world(state.x)
        let onIsland = K.coastKeep(mid.x, mid.z) >= 1
        if state.phase != "run" || state.speed < K.SPARK_MIN_SPEED || !onIsland {
            pulses = 0
            return
        }
        if pulses == 0 {
            sparkWait -= dt
            if sparkWait > 0 { return }
            sparkWait = rng.range(K.SPARK_GAP[0], K.SPARK_GAP[1])
            pulses = K.SPARK_PULSES
            pulseWait = 0
            let car = rng.int(0, K.CARS - 1)
            bogieX = -K.TRAIN_LEN / 2 + K.CAR_LEN / 2 + Double(car) * (K.CAR_LEN + K.CAR_GAP) + (rng.chance(0.5) ? 1 : -1) * K.BOGIE_AT
        }
        pulseWait -= dt
        if pulseWait > 0 { return }
        pulseWait = K.SPARK_PULSE_GAP
        pulses -= 1
        let yaw = plan.yaw(state.x + bogieX) + (state.dir > 0 ? 0 : Double.pi)
        let count = rng.int(K.SPARK_COUNT[0], K.SPARK_COUNT[1])
        let side = K.CAR_W / 2 + 0.05
        let at = plan.world(state.x + bogieX, K.TRACK_OFF + side)
        if K.coastKeep(at.x, at.z) < 1 { return }
        sparks?(LTrainSparks(x: at.x, y: K.RAIL_TOP + 0.08, z: at.z, yaw: yaw, count: count, speed: state.speed, reach: 0.8, lift: 1, floor: 0))
    }

    private let reach = LTrainK.DECK_HALF_W + LTrainK.FADE_OUT
    /// What the deck must not hide (riders on a kerb, the drop-off): up to FADE_SLOTS points near the
    /// line, each `strength` 0..1 (nil: 1). A nil point is skipped.
    func setFadePoints(_ points: [(x: Double, z: Double, strength: Double?)?]) {
        var n = 0
        for p in points {
            if n >= K.FADE_SLOTS { break }
            guard let p else { continue }
            let fx = p.x + K.FADE_LIFT
            let fz = p.z + K.FADE_LIFT
            if plan.nearest(fx, fz).d > reach { continue }
            fadeSlots[n] = SIMD3(fx, fz, p.strength ?? 1)
            n += 1
        }
        while n < K.FADE_SLOTS { fadeSlots[n] = SIMD3(0, 0, 0); n += 1 }
    }

    /// Put a train at cruise where the line passes `target` (the web's shot mode and title screen).
    func settle(_ target: XZ = XZ(x: 0, z: 0)) {
        state.phase = "run"
        let s = max(0, min(runLength, plan.alongOf(target.x, target.z) - plan.from))
        state.t = K.RAMP + (s - K.SPEED * K.RAMP / 2) / K.SPEED
        state.x = state.dir > 0 ? plan.from + s : plan.to - s
        state.speed = K.SPEED
        place()
        if sparks != nil {
            sparkWait = 0
            pulses = 0
            for _ in 0..<K.SPARK_PULSES { sparkle(K.SPARK_PULSE_GAP + 1e-3) }
        }
    }

    /// Send a train off now, if the line is empty.
    func launch() { if state.phase == "wait" { depart() } }

    /// Where a rumble would play from: the train's middle while it runs, nil while the line is empty.
    /// The level is its speed as a share of cruise, so it swells in and out with the ramps.
    func emitter() -> (x: Double, y: Double, z: Double, level: Double)? {
        if state.phase != "run" { return nil }
        let w = plan.world(state.x, K.TRACK_OFF)
        return (w.x, K.RAIL_TOP, w.z, state.speed / K.SPEED)
    }
    /// The train's middle at rail height while it is running on the island, else nil.
    func subject() -> SIMD3<Double>? {
        if state.phase != "run" { return nil }
        let mid = plan.world(state.x, K.TRACK_OFF)
        return K.coastKeep(mid.x, mid.z) >= 1 ? SIMD3(mid.x, K.RAIL_TOP, mid.z) : nil
    }
    /// How many seconds before that middle crosses the coast. 0 off the island. Stepped at a tenth of a second.
    func islandLeft() -> Double {
        if subject() == nil { return 0 }
        var t = state.t
        while t < runTime {
            let s = along(t)
            let mid = plan.world(state.dir > 0 ? plan.from + s : plan.to - s, K.TRACK_OFF)
            if K.coastKeep(mid.x, mid.z) < 1 { return t - state.t }
            t += 0.1
        }
        return runTime - state.t
    }

    // --- The pose ---------------------------------------------------------------------------------

    private var nodes: (body: KitNode, cars: [KitNode], lamps: KitNode?, head: KitNode?, tail: KitNode?, beams: [KitNode])?
    func find(_ kit: Kit) -> (body: KitNode, cars: [KitNode], lamps: KitNode?, head: KitNode?, tail: KitNode?, beams: [KitNode])? {
        guard let group = kit.node("ltrain"), let body = kit.node("ltrainCars", under: group) else { return nil }
        let cars = kit.children(of: body)
        if cars.count != K.CARS { return nil }
        let lamps = kit.node("ltrainLamps", under: group)
        // The head end's group then the tail end's, in the order the web adds them.
        let ends = lamps.map { kit.children(of: $0) } ?? []
        let beams = lamps.map { l in kit.descendants(of: l).filter { $0.name == "ltrainBeam" } } ?? []
        return (body, cars, lamps, ends.count > 0 ? ends[0] : nil, ends.count > 1 ? ends[1] : nil, beams)
    }

    /// Write the train to the kit, as `place()` does to the web's meshes.
    func pose(kit: Kit) {
        if nodes == nil { nodes = find(kit) }
        guard let nodes else { return }
        nodes.body.visible = running
        nodes.lamps?.visible = running
        // Written while hidden too: the state holds the last run's pose, as the web's meshes do.
        for n in 0..<K.CARS {
            nodes.cars[n].setPosition(carPos[n].x, carPos[n].y, carPos[n].z)
            nodes.cars[n].setEuler(0, carYaw[n], 0)
        }
        nodes.head?.setPosition(headPos.x, headPos.y, headPos.z)
        nodes.head?.setEuler(0, headYaw, 0)
        nodes.tail?.setPosition(tailPos.x, tailPos.y, tailPos.z)
        nodes.tail?.setEuler(0, tailYaw, 0)
        // The two cones' shared material: `uColor` PALETTE.headlightBeam, `uStrength` beamStrength.
        for b in nodes.beams {
            b.shade = ShaderFX.EFFECT
            b.params[0] = SIMD4(ShaderFX.Kind.cone.rawValue, 0, 0, 0)
            b.params[1] = SIMD4(LTrain.beamColor, Float(beamStrength))
        }
    }

    /// PALETTE.headlightBeam (#FFE2A6), linear, as three holds the uniform.
    static let beamColor = hexLinear("#FFE2A6")

    /// FADE_UNIFORMS as the renderer takes them (`ShaderState`): the slots, `uLCoast`, and
    /// `uLRadius` with `uLCoastBand` in w.
    func shaderFade() -> (slots: [SIMD3<Float>], coast: SIMD4<Float>, radius: SIMD4<Float>) {
        let c = K.uLCoast
        return (fadeSlots.map { SIMD3(Float($0.x), Float($0.y), Float($0.z)) },
                SIMD4(Float(c.0), Float(c.1), Float(c.2), Float(c.3)),
                SIMD4(Float(K.FADE_IN), Float(K.FADE_OUT), Float(K.FADE_FLOOR), Float(K.COAST_BAND)))
    }
}
