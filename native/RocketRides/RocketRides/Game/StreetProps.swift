import Foundation
import simd

// game/streetprops.js: a post box or two and a hot dog cart on the kerb, which the taxi knocks over.
// What is here is the run-time half: the hit test, the fall, the lie, the sink into the pavement and
// the rise back, and the spray of letters or hot dogs each one throws. Where they stand is
// `planStreetProps`, which needs the built city (the sightline field, the lamps), so the plan is
// baked: Data/world.json `streetProps.plan` (tools/worldstate.mjs reads it back off the kit).
// The meshes are the kit's (`streetProps`): one holder group per prop with its body under it, and
// two instance pools (letters, hot dogs).
//
// Default path: free driving (`taxi.free`), where anything driven into at more than a crawl goes
// over (`freeBump`), and the rails' `overtake` mode (a pass up onto the pavement, `bump`).
// The square by the V (city/yjunction.js `SQUARE`) has its own: café tables, a sandwich board and two
// newspaper boxes round the little flatiron. Those stand well in from the kerb where no overtake
// reaches, so they are Joystick mode's, and they go over the way the car is going.
//
// The riverwalk (city/riverwalk.js) is on the square's terms: post boxes, newspaper boxes, benches and café
// tables. And every park's benches (`planParkBenches`). On the web a standing park bench is part of the
// parks' own mesh until it is hit; here the bake folds them all out of it and each is a body in the kit.
//
// `?propsmash=classic` (the Loco swipe that steers the taxi into the prop) and
// `?streetprops=classic` / `?freeprops=classic` are not ported.

enum StreetPropsK {
    static let FREE_SMASH_V = 1.0
    static let COUNTS = ["mailbox": 2, "cart": 1]
    static let PROP_SCALE = 1.25
    /// The bench is the parks' own, at the parks' size.
    static func scaleOf(_ kind: String) -> Double { kind == "bench" ? 1 : PROP_SCALE }
    /// Of one kind with their spray out at once; past it the oldest pieces go.
    static let POOL_PROPS = 12
    static let TAXI_HALF_LEN = 2.0
    static let TAXI_HALF_W = 1.0
    static let PAVE_PASS = 0.5
    static let FALL = 0.95
    static let LIE = 7.0
    static let SINK = 0.8
    static let RESPAWN = 35.0
    static let RESPAWN_CLEAR = 28.0
    static let RISE = 0.6
    static let BURY = 1.6
    struct Spray { let count: Int, trail: Int; let gravity: Double, terminal: Double; let up: [Double]; let out: Double, carry: Double, spin: Double, bounce: Double; var scale = 1.0 }
    /// Letters flutter down (a low terminal speed, no bounce); hot dogs drop and bounce once. The big hits'
    /// (game/bighits.js, `?bighits=classic` not ported): `count` at the hit, `trail` more out of the box in the air.
    static let SPRAY: [String: Spray] = [
        "mailbox": Spray(count: 64, trail: 26, gravity: 11, terminal: 2.4, up: [5, 13.5], out: 7, carry: 0.45, spin: 9, bounce: 0, scale: 1.7),
        "cart": Spray(count: 30, trail: 10, gravity: 24, terminal: 99, up: [7, 15], out: 5, carry: 0.4, spin: 14, bounce: 0.45, scale: 1.2),
        "cafe": Spray(count: 3, trail: 0, gravity: 24, terminal: 99, up: [8, 12], out: 5, carry: 0.45, spin: 11, bounce: 0.4, scale: PROP_SCALE),
        "bench": Spray(count: 9, trail: 0, gravity: 24, terminal: 99, up: [6, 13], out: 5, carry: 0.45, spin: 14, bounce: 0.4),
        "newsbox": Spray(count: 40, trail: 16, gravity: 11, terminal: 2.4, up: [5, 12.5], out: 6.5, carry: 0.45, spin: 8, bounce: 0, scale: 1.35),
    ]
    /// How the prop itself goes: its peak at the gas top, how far for each u/s, where in the fall it first
    /// lands, how much of the peak its second hop has, and the push off a shopfront behind it.
    static let HOP = ["mailbox": 3.0, "cart": 1.7, "cafe": 2.0, "sandwich": 3.4, "newsbox": 2.8, "bench": 1.9]
    static let THROW = 0.3
    static let HOP_AT = 0.74
    static let HOP_BOUNCE = 0.2
    static let OFF_WALL = 0.3
    /// The square's own props, which land one combo between them (SmashPay) and tip the way they are pushed.
    static let SQUARE_KINDS = ["cafe", "sandwich", "newsbox"]
    static let PIECE_LIE = 4.0
    static let PIECE_FADE = 0.5
    /// The pools, in the order the web builds (and steps) them.
    static let KINDS = ["mailbox", "cart", "cafe", "bench", "newsbox"]
    /// Each pool's instanced mesh in the kit. A sandwich board throws nothing.
    static let POOL_NAMES = [("mailbox", "streetprop-letters"), ("cart", "streetprop-hotdogs"), ("cafe", "streetprop-stools"), ("bench", "streetprop-planks"), ("newsbox", "streetprop-papers")]
}
private typealias K = StreetPropsK

/// One prop of the plan (`planStreetProps`), as Data/world.json carries it.
struct StreetPropPlan: Decodable {
    struct Bounds: Decodable { let x0: Double, x1: Double, z0: Double, z1: Double }
    /// The pavement round a prop on the square: the block's side of the arc of kerb it ends at
    /// (`curve` in city/yjunction.js), in the V's own frame.
    struct Paved: Decodable {
        let alongX: Bool; let x: Double, z: Double, f: Double, r: Double, slideW: Double, slideV: Double
        func contains(_ px: Double, _ pz: Double) -> Bool {
            let u = alongX ? px - x : pz - z
            let v = alongX ? f * (pz - z) : f * (px - x)
            let w = max(0, PITCH - abs(u))
            return v < slideV - (r * r - (w + slideW) * (w + slideW)).squareRoot()
        }
    }
    /// The ground under the riverwalk's (`bankFloor`) and a park bench's (its park's own kerb, and the pond in it).
    struct Floor: Decodable {
        struct Pond: Decodable {
            let x: Double, z: Double, hx: Double, hz: Double, rc: Double
            /// `pondDist` (city/pond.js) is under 0: a rounded rectangle, ice or water.
            func contains(_ px: Double, _ pz: Double) -> Bool {
                let qx = abs(px - x) - hx + rc, qz = abs(pz - z) - hz + rc
                return hypot(max(qx, 0), max(qz, 0)) + min(max(qx, qz), 0) - rc < 0
            }
        }
        let park: Bounds?; let pond: Pond?
        func callAsFunction(_ x: Double, _ z: Double) -> Double {
            guard let b = park else {
                guard let y = Sandbar.bankFloor(x, z) else { return 0 }
                // A piece that lands past the railing goes under (the water is opaque from above).
                return y < 0 ? y - 0.6 : y
            }
            if let pond, pond.contains(x, z) { return -0.6 }
            return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? KERB_H + 0.01 : 0
        }
    }
    let kind: String            // "mailbox" | "cart", or one of `SQUARE_KINDS`
    let x: Double, z: Double
    /// A kerb prop's: the lane past it, and the block it stands on, whose pavement is where a piece
    /// lands a kerb higher. The square's have `paved` instead.
    let lane: String?
    let s: Double?
    let kerb: Double?
    let bounds: Bounds?
    let paved: Paved?
    let floor: Floor?
    /// Which way it faces, about the vertical.
    let turn: Double?
    /// In from the kerb, where there is no façade behind it.
    var open: Bool { paved != nil || floor != nil }
}
struct StreetPropHalf: Decodable { let x: Double, z: Double }

/// What `update` reads off the taxi (`traffic.taxi`).
struct StreetPropsTaxi {
    var x: Double, z: Double, yaw: Double, v: Double
    var free = true
    var crashed = false
    var staged = false
    var passOffset = 0.0
}

final class StreetProp {
    let plan: StreetPropPlan
    var kind: String { plan.kind }
    var x: Double { plan.x }
    var z: Double { plan.z }
    let half: StreetPropHalf
    var state = "standing"      // standing | falling | lying | sinking | gone | rising
    var t = 0.0
    struct Hit {
        var fx: Double, fz: Double, tx: Double, tz: Double, slide: Double
        var k = 1.0, hop = 0.0, turns = 0.0, owed = 0.0, landed = 0, taxi: StreetPropsTaxi
    }
    var hit: Hit?
    // The pose: the holder's height, and the body's place and turn under it.
    var holderY = KERB_H + 0.01
    var bodyPos = SIMD3<Double>(0, 0, 0)
    var bodyQuat: SIMD4<Double>
    let base: SIMD4<Double>
    let c: Double, s: Double
    var bodyVisible = true
    /// Its spray has left it: a café table without its stools (`spent`), until it is stood up again.
    var spent = false
    fileprivate init(_ plan: StreetPropPlan, _ half: StreetPropHalf) {
        self.plan = plan; self.half = half
        let turn = plan.turn ?? 0
        c = cos(turn); s = sin(turn)
        base = SIMD4(0, sin(turn / 2), 0, cos(turn / 2))
        bodyQuat = base
    }
    /// How far it reaches from its middle along the unit direction (ux, uz), however it is turned.
    func reachAlong(_ ux: Double, _ uz: Double) -> Double {
        StreetPropsK.scaleOf(kind) * (half.x * abs(ux * c - uz * s) + half.z * abs(ux * s + uz * c))
    }
}

private struct StreetPiece {
    var x: Double, y: Double, z: Double
    var vx: Double, vz: Double, vy: Double
    var rx: Double, ry: Double, rz: Double
    var wx: Double, wy: Double, wz: Double
    var age = 0.0
    var rest: Double? = nil
    var bounced = false
    var phase: Double
    let prop: StreetProp
}

/// One spray's instances, as the web's InstancedMesh holds them: `count` live, 16 floats each.
struct StreetPropPool {
    let max: Int
    fileprivate var pieces: [StreetPiece] = []
    private(set) var matrices: [Float]
    var count: Int { pieces.count }
    fileprivate init(max: Int) { self.max = max; matrices = [Float](repeating: 0, count: max * 16) }
    fileprivate mutating func put(_ slot: Int, _ m: M4) { for k in 0..<16 { matrices[slot * 16 + k] = Float(m[k]) } }
}

final class StreetProps {
    let props: [StreetProp]
    private let rng: Rng
    /// `dust.burst(x, z, yaw, count, power)` (game/dust.js).
    var dust: ((Double, Double, Double, Int, Double) -> Void)?
    /// `onSmash` listeners: main.js lands the combo, the haptic, the shake and the crash sound.
    var onSmash: [(_ kind: String, _ x: Double, _ z: Double) -> Void] = []
    /// Where a launched prop comes down, which way it is going and how hard: once, and again off its hop (`onLand`).
    struct Landing { let kind: String, x: Double, y: Double, z: Double, yaw: Double, k: Double, first: Bool }
    var onLand: [(Landing) -> Void] = []
    /// The slow half of the hit's dust: `dust.burst(…, { linger, startSize })`.
    var dustCloud: ((Double, Double, Double, Int, Double, _ linger: Double, _ startSize: Double) -> Void)?
    /// Whether a building stands at (x, z): nothing comes down on top of one.
    var solidAt: ((Double, Double) -> Bool)?
    /// The two sprays' instances, by kind: the renderer uploads them to `streetprop-letters` / `-hotdogs`.
    private(set) var pools: [String: StreetPropPool] = [:]

    /// `createStreetProps(scene, plan, { dust, rng })`, in the default `overtake` mode.
    init(plan: [StreetPropPlan], halves: [String: StreetPropHalf], rng: Rng) {
        self.rng = rng
        props = plan.map { StreetProp($0, halves[$0.kind]!) }
        for kind in K.KINDS {
            let n = min(K.POOL_PROPS, max(K.COUNTS[kind] ?? 0, plan.filter { $0.kind == kind }.count))
            if n > 0 { pools[kind] = StreetPropPool(max: Int((Double(K.SPRAY[kind]!.count + K.SPRAY[kind]!.trail) * 1.25).rounded(.up)) * n) }
        }
    }

    /// `count` pieces out of the prop, from `at` over its foot (its own place in the air, for the trail).
    private func spray(_ prop: StreetProp, _ taxi: StreetPropsTaxi, count: Int, lift: Double, at: SIMD3<Double> = .zero) {
        guard let cfg = K.SPRAY[prop.kind], pools[prop.kind] != nil else { return }
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        let speed = min(taxi.v, 20)
        for _ in 0..<max(0, count) {
            let a = rng.range(-.pi, .pi)
            let out = cfg.out * rng.range(0.4, 1)
            let x = prop.x + at.x + rng.range(-0.2, 0.2)
            let y = KERB_H + 0.6 + at.y + rng.range(0, 0.4)
            let z = prop.z + at.z + rng.range(-0.3, 0.3)
            // The car's momentum, a burst in every direction, and a push out over the road (+X): the
            // first cut pushed it onto the pavement and half of it flew into the façade behind.
            let vx = fx * speed * cfg.carry + cos(a) * out + (prop.plan.open ? 0 : 1.4)
            let vz = fz * speed * cfg.carry + sin(a) * out
            let vy = rng.range(cfg.up[0], cfg.up[1]) * lift
            let rx = rng.range(0, 6), ry = rng.range(0, 6), rz = rng.range(0, 6)
            let wx = rng.range(-cfg.spin, cfg.spin), wy = rng.range(-cfg.spin, cfg.spin), wz = rng.range(-cfg.spin, cfg.spin)
            let piece = StreetPiece(x: x, y: y, z: z, vx: vx, vz: vz, vy: vy, rx: rx, ry: ry, rz: rz, wx: wx, wy: wy, wz: wz, phase: rng.range(0, 6), prop: prop)
            if pools[prop.kind]!.pieces.count >= pools[prop.kind]!.max { pools[prop.kind]!.pieces.removeFirst() }
            pools[prop.kind]!.pieces.append(piece)
        }
    }

    private func groundAt(_ prop: StreetProp, _ x: Double, _ z: Double) -> Double {
        if let floor = prop.plan.floor { return floor(x, z) + 0.02 }
        if let paved = prop.plan.paved { return (paved.contains(x, z) ? KERB_H + 0.01 : 0) + 0.02 }
        let b = prop.plan.bounds!
        return (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? KERB_H + 0.01 : 0) + 0.02
    }

    private static let zero: M4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
    /// three's Quaternion.setFromEuler, 'XYZ'.
    private func quatXYZ(_ x: Double, _ y: Double, _ z: Double) -> SIMD4<Double> {
        let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
        let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
        return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
    }

    private func stepPieces(_ dt: Double) {
        for kind in K.KINDS {
            guard var pool = pools[kind] else { continue }
            let cfg = K.SPRAY[kind]!
            pool.pieces = pool.pieces.filter { $0.age < K.PIECE_LIE + K.PIECE_FADE + 5 }
            for i in pool.pieces.indices {
                var p = pool.pieces[i]
                p.age += dt
                if p.rest == nil {
                    p.vy = max(p.vy - cfg.gravity * dt, -cfg.terminal)
                    // A letter is paper: it slows sideways and rocks on the way down.
                    let flutter = cfg.terminal < 10 && p.vy < 0 ? sin(p.age * 7 + p.phase) * 1.6 : 0
                    let drag = cfg.terminal < 10 ? exp(-1.8 * dt) : 1
                    p.vx *= drag
                    p.vz *= drag
                    p.x += (p.vx + flutter) * dt
                    p.z += p.vz * dt
                    p.y += p.vy * dt
                    p.rx += p.wx * dt
                    p.ry += p.wy * dt
                    p.rz += p.wz * dt
                    let g = groundAt(p.prop, p.x, p.z)
                    if p.y <= g {
                        p.y = g
                        if !p.bounced && cfg.bounce > 0 && p.vy < -3 {
                            p.bounced = true
                            p.vy = -p.vy * cfg.bounce
                            p.vx *= 0.5
                            p.vz *= 0.5
                            p.wx *= 0.5
                            p.wz *= 0.5
                        } else {
                            p.rest = p.age
                            p.rx = 0
                            p.rz = 0
                        }
                    }
                }
                pool.pieces[i] = p
                let left = p.rest == nil ? 1 : 1 - max(0, (p.age - p.rest! - K.PIECE_LIE) / K.PIECE_FADE)
                if left <= 0 {
                    pool.put(i, StreetProps.zero)
                    continue
                }
                pool.put(i, compose(SIMD3(p.x, p.y, p.z), quatXYZ(p.rx, p.ry, p.rz), SIMD3(repeating: left * cfg.scale)))
            }
            pools[kind] = pool
        }
    }

    /// Knock one over, as if `taxi` had just hit it.
    func smash(_ prop: StreetProp, _ taxi: StreetPropsTaxi) {
        prop.state = "falling"
        prop.t = 0
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        // It topples away from the car and out over the road, never back into the wall behind it.
        // Out on the square there is no wall behind it, so a prop there goes the way it is pushed.
        // A bench only ever goes over its back or its front: end over end it would stand on its arm.
        let bench = prop.kind == "bench"
        let way = fx * prop.s + fz * prop.c < 0 ? -1.0 : 1.0
        let tx = bench ? prop.s * way : prop.plan.open ? fx : 1 + 0.6 * fx
        let tz = bench ? prop.c * way : prop.plan.open ? fz : 0.6 * fz
        let tl = hypot(tx, tz)
        var hit = StreetProp.Hit(fx: fx, fz: fz, tx: tx / tl, tz: tz / tl, slide: 0, taxi: taxi)
        launch(prop, taxi, &hit)
        // Beside the river it stops at the railing rather than coming to rest on the air past it.
        if let floor = prop.plan.floor {
            func lands(_ s: Double) -> Bool { floor(prop.x + fx * s + hit.tx, prop.z + fz * s + hit.tz) > 0 }
            while hit.slide > 0 && !lands(hit.slide) { hit.slide = max(0, hit.slide - 0.2) }
            if !lands(hit.slide) { hit.tx *= -1; hit.tz *= -1 }
        }
        prop.hit = hit
        prop.spent = true
        let k = hit.k
        spray(prop, taxi, count: Int(jsRound(Double(K.SPRAY[prop.kind]?.count ?? 0) * (0.4 + 0.6 * k))), lift: 0.45 + 0.55 * k)
        // A wall of it along the ground, and a slower cloud that hangs where the thing stood.
        dust?(prop.x, prop.z, taxi.yaw, Int(jsRound(20 * k)), 0.45 + 0.3 * k)
        dustCloud?(prop.x, prop.z, taxi.yaw, 7, 0.45, 1.7, 1)
        for fn in onSmash { fn(prop.kind, prop.x, prop.z) }
    }

    /// The flight: which way, how far, how high and how many times over.
    private func launch(_ prop: StreetProp, _ taxi: StreetPropsTaxi, _ hit: inout StreetProp.Hit) {
        let v = min(abs(taxi.v), 22)
        hit.k = hitForce(v)
        if !prop.plan.open {
            hit.fx = max(hit.fx, 0) + K.OFF_WALL
            let l = jsHypot(hit.fx, hit.fz)
            hit.fx /= l
            hit.fz /= l
        }
        hit.slide = v * K.THROW
        // Back until where it comes down is open ground.
        if let solidAt { while hit.slide > 0 && solidAt(prop.x + hit.fx * hit.slide, prop.z + hit.fz * hit.slide) { hit.slide = max(0, hit.slide - 0.4) } }
        hit.hop = K.HOP[prop.kind]! * hit.k
        hit.turns = v > 7 ? 1 : 0
        hit.taxi = taxi
        hit.taxi.v = v * 0.6
    }

    /// The pose, `k` of the way through the fall.
    private func fly(_ prop: StreetProp, _ k: Double, _ dt: Double) {
        guard let h = prop.hit else { return }
        let air = min(1, k / K.HOP_AT)
        let after = max(0, (k - K.HOP_AT) / (1 - K.HOP_AT))
        let along = 0.85 * air + 0.15 * (1 - (1 - after) * (1 - after))
        // setFromAxisAngle about the horizontal axis square to the way it goes over. Flat on the first
        // landing, and only a skid and a hop after it.
        let len = (h.tz * h.tz + 0 + h.tx * h.tx).squareRoot()
        let inv = 1 / (len == 0 ? 1 : len)
        let ax = h.tz * inv, az = -h.tx * inv
        let halfAngle = air * (Double.pi / 2 + h.turns * Double.pi * 2) / 2
        let s = sin(halfAngle)
        let q = SIMD4(ax * s, 0 * inv * s, az * s, cos(halfAngle)), b = prop.base
        prop.bodyQuat = SIMD4(q.x * b.w + q.w * b.x + q.y * b.z - q.z * b.y, q.y * b.w + q.w * b.y + q.z * b.x - q.x * b.z,
                              q.z * b.w + q.w * b.z + q.x * b.y - q.y * b.x, q.w * b.w - q.x * b.x - q.y * b.y - q.z * b.z)
        let x = h.fx * h.slide * along + h.tx * 0.25 * along
        let z = h.fz * h.slide * along + h.tz * 0.25 * along
        let rest = (prop.kind == "bench" ? prop.half.z : prop.half.x) * K.scaleOf(prop.kind)
        let ground = groundAt(prop, prop.x + x, prop.z + z)
        let floor = ground - KERB_H - 0.03
        let up = 4 * h.hop * air * (1 - air) + 4 * h.hop * K.HOP_BOUNCE * after * (1 - after)
        prop.bodyPos = SIMD3(x, up + rest * air + floor * air, z)
        if prop.state != "falling" { return }
        // What is left inside it, pouring out while it is in the air.
        let trail = K.SPRAY[prop.kind]?.trail ?? 0
        if trail > 0 && air < 1 && dt > 0 {
            var owed = h.owed + (Double(trail) * h.k * dt) / (K.FALL * K.HOP_AT)
            let n = owed.rounded(.down)
            owed -= n
            prop.hit!.owed = owed
            if n > 0 { spray(prop, h.taxi, count: Int(n), lift: 0.35, at: prop.bodyPos) }
        }
        let down = k >= 1 ? 2 : air >= 1 ? 1 : 0
        if down > h.landed {
            prop.hit!.landed = down
            dust?(prop.x + x, prop.z + z, 0, down == 1 ? 8 : 4, (down == 1 ? 0.5 : 0.3) * h.k)
            let at = Landing(kind: prop.kind, x: prop.x + x, y: ground, z: prop.z + z, yaw: atan2(-h.fz, h.fx), k: h.k, first: down == 1)
            for fn in onLand { fn(at) }
        }
    }

    private func smoothstep(_ t: Double) -> Double {
        let c = min(1, max(0, t))
        return c * c * (3 - 2 * c)
    }

    /// Another player's cab (Fare Thieves), against the same props as this frame's taxi.
    func alsoHit(_ taxi: StreetPropsTaxi) { steer(taxi) }

    private func stepProp(_ prop: StreetProp, _ dt: Double, _ taxi: StreetPropsTaxi?) {
        prop.t += dt
        if prop.state == "falling" || prop.state == "lying" || prop.state == "sinking" {
            let k = min(1, prop.t / K.FALL)
            fly(prop, prop.state == "falling" ? k : 1, dt)
            if prop.state == "falling" && k >= 1 {
                prop.state = "lying"
                prop.t = 0
            }
            if prop.state == "lying" && prop.t > K.LIE {
                prop.state = "sinking"
                prop.t = 0
            }
            if prop.state == "sinking" {
                prop.holderY = KERB_H + 0.01 - K.BURY * min(1, prop.t / K.SINK)
                if prop.t >= K.SINK {
                    prop.state = "gone"
                    prop.t = 0
                    prop.bodyVisible = false
                }
            }
        } else if prop.state == "gone" {
            // It does not grow back under the player's nose.
            let far = taxi == nil || hypot(taxi!.x - prop.x, taxi!.z - prop.z) > K.RESPAWN_CLEAR
            if prop.t > K.RESPAWN && far {
                prop.state = "rising"
                prop.t = 0
                prop.bodyQuat = prop.base
                prop.bodyPos = SIMD3(0, 0, 0)
                prop.bodyVisible = true
                prop.spent = false
            }
        } else if prop.state == "rising" {
            let k = min(1, prop.t / K.RISE)
            prop.holderY = KERB_H + 0.01 - K.BURY * (1 - smoothstep(k))
            if k >= 1 {
                prop.state = "standing"
                prop.t = 0
            }
        }
    }

    /// On the rails: the taxi is passing up on the pavement and its box is over a prop.
    private func bump(_ taxi: StreetPropsTaxi) {
        if taxi.crashed || taxi.staged { return }
        if !(taxi.passOffset < -K.PAVE_PASS) { return }
        for p in props where p.state == "standing" {
            // A kerb prop's lane runs +Z, so across the kerb is x and along it is z; the riverwalk's roads run x.
            let alongX = abs(cos(taxi.yaw)) > 0.7
            if abs(taxi.x - p.x) < (alongX ? K.TAXI_HALF_LEN : K.TAXI_HALF_W) + p.reachAlong(1, 0)
                && abs(taxi.z - p.z) < (alongX ? K.TAXI_HALF_W : K.TAXI_HALF_LEN) + p.reachAlong(0, 1) { smash(p, taxi) }
        }
    }
    /// Free driving: the taxi's own oriented box, at anything over a crawl.
    private func freeBump(_ taxi: StreetPropsTaxi) {
        if abs(taxi.v) < K.FREE_SMASH_V { return }
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        for p in props where p.state == "standing" {
            let dx = p.x - taxi.x
            let dz = p.z - taxi.z
            // The longer half either way; a bench is three times as long as it is deep, so it is measured as it is turned.
            let far = max(p.half.x, p.half.z) * K.PROP_SCALE, bench = p.kind == "bench"
            if abs(dx * fx + dz * fz) < K.TAXI_HALF_LEN + (bench ? p.reachAlong(fx, fz) : far)
                && abs(dx * fz - dz * fx) < K.TAXI_HALF_W + (bench ? p.reachAlong(fz, -fx) : far) { smash(p, taxi) }
        }
    }

    /// The web also zeroes `taxi.swipeOffset` and `taxi.swipeSlope` here every frame (the classic
    /// swipe's levers): the caller owns the taxi, so that is its to do.
    private func steer(_ taxi: StreetPropsTaxi?) {
        guard let taxi else { return }
        if taxi.free {
            if !taxi.crashed && !taxi.staged { freeBump(taxi) }
            return
        }
        bump(taxi)
    }

    /// Whether the bench at (x, z) is there to sit on. (The two bakes round a place differently in the last digit.)
    func benchUp(_ x: Double, _ z: Double) -> Bool {
        (props.first { $0.kind == "bench" && abs($0.x - x) < 1e-3 && abs($0.z - z) < 1e-3 }?.state ?? "standing") == "standing"
    }

    /// Before `traffic.update`.
    func update(_ dt: Double, _ taxi: StreetPropsTaxi?) {
        steer(taxi)
        for p in props { stepProp(p, dt, taxi) }
        stepPieces(dt)
    }

    // --- The pose ---------------------------------------------------------------------------------

    private var nodes: [(holder: KitNode, body: KitNode, spent: KitNode?)]?
    /// The holders under `streetProps`, in plan order, each with its body, and a café table's body
    /// without its stools beside it (tools/kit.mjs).
    func find(_ kit: Kit) -> [(holder: KitNode, body: KitNode, spent: KitNode?)]? {
        guard let group = kit.node("streetProps") else { return nil }
        let holders = kit.children(of: group).filter { $0.type == "Group" }
        if holders.count != props.count { return nil }
        var out: [(holder: KitNode, body: KitNode, spent: KitNode?)] = []
        for h in holders {
            let kids = kit.children(of: h)
            guard let body = kids.first else { return nil }
            out.append((h, body, kids.count > 1 ? kids[1] : nil))
        }
        return out
    }
    func pose(kit: Kit) {
        if nodes == nil { nodes = find(kit) }
        guard let nodes else { return }
        for (k, prop) in props.enumerated() {
            nodes[k].holder.position.y = Float(prop.holderY)
            let spent = nodes[k].spent
            for b in [nodes[k].body, spent].compactMap({ $0 }) {
                b.setPosition(prop.bodyPos.x, prop.bodyPos.y, prop.bodyPos.z)
                b.quaternion = simd_quatf(ix: Float(prop.bodyQuat.x), iy: Float(prop.bodyQuat.y), iz: Float(prop.bodyQuat.z), r: Float(prop.bodyQuat.w))
            }
            nodes[k].body.visible = prop.bodyVisible && !(prop.spent && spent != nil)
            spent?.visible = prop.bodyVisible && prop.spent
        }
    }
}
