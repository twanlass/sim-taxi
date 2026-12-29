import Foundation

// game/airtrails.js: the wind off the taxi's back corners through Big Air's barrel roll. Two ribbons
// left behind in the air where each corner has been; the reasons are in the web's file. Their mesh is
// rewritten each frame (`DynamicGeometry`, "air-trails"), on a copy of the plane's streamers' node for
// its material, so no bake is owed for it.
// `-airtrails classic` is `?airtrails=classic`: none.

/// Where the wind comes off, in the drawn taxi's own space.
let AIR_CORNER = (back: TAXI_TAILPIPE_BACK - 0.15, y: TAXI_DECK_Y, side: 1.12)
let AIR_TRAIL_LIFE = 0.6
private let STEP = 0.4
private let KEEP = 1200
private let ROWS = 48
private let HEAD_W = 0.28
private let TAIL_W = 0.09
private let ALPHA = 0.8
private let RISE = 0.1
private let DECAY = 1.6
private let LOW = 0.4
private let HIGH = 1.6
private let AIR_VIEW_DIR = v3Normalize(V3(1, 0.92, 1))   // camera.js VIEW_DIR

private func clamp01(_ v: Double) -> Double { min(1, max(0, v)) }
private func strengthAt(_ height: Double) -> Double { let k = clamp01((height - LOW) / (HIGH - LOW)); return k * k * (3 - 2 * k) }

final class AirTrails {
    static let KEY = "air-trails"
    private struct Point { var t: Double, flight: Int, strength: Double, at: [V3] }
    /// The stretches of sim time whose wind may still be asked for, however old: the reel's clips.
    var keeps: () -> [(from: Double, to: Double)] = { [] }
    /// Oldest first.
    private var points: [Point] = []
    private var flight = 0
    private var flying = false
    private(set) var visible = false
    private(set) var geometry = DynamicGeometry()
    /// Out of the picture whatever is in the air: the crash replay's `hide`.
    var aside = false
    private var node: KitNode?

    init() {
        geometry.positions = [Float](repeating: 0, count: ROWS * 4 * 3)
        geometry.alphas = [Float](repeating: 0, count: ROWS * 4)
        for side in 0..<2 {
            for k in 0..<(ROWS - 1) {
                let a = UInt32((side * ROWS + k) * 2)
                geometry.indices += [a, a + 1, a + 2, a + 2, a + 1, a + 3]
            }
        }
    }

    /// The arc, the pitch and the roll alone: the drawn body has Loco's shiver on top.
    private func cornerOf(_ car: LocoFlameCar, _ side: Double) -> V3 {
        let roll = car.shownBarrel
        let up = AIR_CORNER.y - TAXI_ROLL_PIVOT
        let y = TAXI_ROLL_PIVOT + up * cos(roll) - side * AIR_CORNER.side * sin(roll)
        let z = up * sin(roll) + side * AIR_CORNER.side * cos(roll)
        let pitch = car.shownPitch
        let x = -AIR_CORNER.back * cos(pitch) - y * sin(pitch)
        let h = ROAD_Y + car.shownLift - AIR_CORNER.back * sin(pitch) + y * cos(pitch)
        return V3(car.x + x * cos(car.yaw) + z * sin(car.yaw), h, car.z - x * sin(car.yaw) + z * cos(car.yaw))
    }

    private func lay(_ t: Double, _ car: LocoFlameCar, _ strength: Double) {
        let at = [cornerOf(car, -1), cornerOf(car, 1)]
        // The newest point rides the corner; it is left behind once it is STEP on from the one before.
        if points.count > 1 {
            let last = points[points.count - 1], before = points[points.count - 2]
            if last.flight == flight && before.flight == flight && v3Length(last.at[0] - before.at[0]) < STEP { points.removeLast() }
        }
        points.append(Point(t: t, flight: flight, strength: strength, at: at))
        if points.count > KEEP {
            let old = points.count - KEEP / 2, kept = keeps()
            points = points.enumerated().filter { k, p in
                k >= old || kept.contains { p.t >= $0.from - AIR_TRAIL_LIFE && p.t <= $0.to }
            }.map(\.element)
        }
    }

    /// After the taxi has moved. `t` is the sim clock the replay's tape is stamped with.
    func update(_ t: Double, _ taxi: Car) {
        update(t, LocoFlameCar(taxi), up: onDriftLaunch(taxi) && taxi.hopKind != "bridge" && !taxi.crashed, height: airborneHeight(taxi))
    }
    func update(_ t: Double, _ car: LocoFlameCar, up: Bool, height: Double) {
        if up && !flying { flight += 1 }
        flying = up
        if up { lay(t, car, strengthAt(height)) }
        draw(t)
    }

    /// The ribbons as they hung at sim time `t`, turned to face a camera looking down `-view`.
    func draw(_ t: Double, _ view: V3 = AirTrails.VIEW) {
        var hi = points.count
        while hi > 0 && points[hi - 1].t > t + 1e-6 { hi -= 1 }
        var lo = hi
        if hi > 0 {
            let of = points[hi - 1].flight
            while lo > 0 && points[lo - 1].flight == of && t - points[lo - 1].t < AIR_TRAIL_LIFE { lo -= 1 }
        }
        let n = hi - lo
        visible = n > 1
        if !visible { return }
        func point(_ i: Int) -> Point { points[min(hi - 1, max(lo, i))] }
        var at = [V3](repeating: V3(0, 0, 0), count: ROWS)
        var age = [Double](repeating: 0, count: ROWS), strength = age
        for side in 0..<2 {
            for k in 0..<ROWS {
                let f = Double(k) / Double(ROWS - 1) * Double(n - 1)
                let i = lo + min(n - 2, Int(f.rounded(.down)))
                let u = f - Double(i - lo)
                let p = point(i), q = point(i + 1)
                let uu = u * u, uuu = u * u * u
                let a = point(i - 1).at[side] * ((-u + 2 * uu - uuu) / 2)
                let b = p.at[side] * ((2 - 5 * uu + 3 * uuu) / 2)
                let c = q.at[side] * ((u + 4 * uu - 3 * uuu) / 2)
                let d = point(i + 2).at[side] * ((uuu - uu) / 2)
                at[k] = a + b + c + d
                age[k] = clamp01((t - (p.t + (q.t - p.t) * u)) / AIR_TRAIL_LIFE)
                strength[k] = p.strength + (q.strength - p.strength) * u
            }
            for k in 0..<ROWS {
                var across = v3Cross(at[min(k + 1, ROWS - 1)] - at[max(k - 1, 0)], view)
                let long = v3Length(across)
                if long * long > 1e-8 { across = across / long * (HEAD_W + (TAIL_W - HEAD_W) * age[k]) }
                let alpha = ALPHA * strength[k] * min(1, age[k] / RISE) * pow(1 - age[k], DECAY)
                let v = (side * ROWS + k) * 2
                for (w, p) in [(v, at[k] + across), (v + 1, at[k] - across)] {
                    geometry.positions[w * 3] = Float(p.x)
                    geometry.positions[w * 3 + 1] = Float(p.y)
                    geometry.positions[w * 3 + 2] = Float(p.z)
                    geometry.alphas[w] = Float(alpha)
                }
            }
        }
    }
    static let VIEW = AIR_VIEW_DIR

    /// A new run: nothing of the last one's to play back.
    func reset() { points = []; flying = false; visible = false }

    func pose(kit: Kit) {
        if node == nil, let plane = kit.node("plane"), let streamers = kit.node("plane-trails", under: plane) {
            node = kit.cloneToTop(streamers)
            node!.geometryKey = AirTrails.KEY
            node!.opacity = 1
            node!.materialOpacity = 1
        }
        node?.visible = visible && !aside
    }
    func geometries() -> [String: DynamicGeometry] { visible && !aside ? [AirTrails.KEY: geometry] : [:] }
}
