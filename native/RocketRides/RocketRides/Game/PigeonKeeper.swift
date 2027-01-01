import Foundation
import simd

// game/pigeonkeeper.js: who lives on the pigeon roof. A keeper with a long pole and a rag on the end
// of it, and the eleven homing pigeons they fly: about once a minute the pole goes up, the flock goes
// with it, and they turn laps over the block until it comes down again. Scenery: nothing is tappable
// and nothing in the game reads it. `-pigeons classic` for the city without them (its shed stays: that
// is in city.bin).
//
// The roof is the city's (Data/ambient.json `pigeons`, tools/ambientstate/pigeons.mjs); who stands where
// and when they fly is the run's (`makeRng(runSeed + 971)`), drawn here in the web's order. A flight is a
// closed form of its own clock: a blend from the roof to a place on a turning ring, and a blend back.
//
// The birds are three pools and the pole and the rag two meshes, all under the kit's `pigeon-keeper`. The
// keeper is a mesh the game rewrites, as the neighbors are (Neighbors.swift), and only while in view.

/// `?pigeons=classic`, and `-people classic`, whose old figure has no hands to hold a pole with.
let PIGEONS_CLASSIC = PEOPLE_CLASSIC || UserDefaults.standard.string(forKey: "pigeons") == "classic"

let PIGEONS = 11
private let TAU = Double.pi * 2
private let LAP_R = 5.2                  // city/pigeonloft.js
private let FIRST = (7.0, 12.0)
private let STAY = (24.0, 38.0)
private let LIFT = 1.1
private let LAP_TIME = 4.6
private let LAPS = (3.0, 4.2)
private let UP = 2.0
private let UP_STAGGER = 0.55
private let DOWN = 2.3
private let DOWN_STAGGER = 3.4
private let SIZE_DOWN = 0.66
private let SIZE_UP = 1.0
private let WALK = 0.5
private let PECK_TIME = 0.42
private let OVER = 3.1
private let POLE = 5.0
private let GRIP = 0.95
// geometry/bird.js and game/birds.js
private let WING_ROOT = SIMD3<Double>(0.05 * 1.2, 0.09 * 1.2, 0.10 * 1.2)
private let FOLD_SWEEP = 1.45
private let FOLD_DROOP = -0.25

private func wrap(_ a: Double) -> Double { jsAtan2(jsSin(a), jsCos(a)) }
private func clamp(_ x: Double, _ a: Double = 0, _ b: Double = 1) -> Double { blockClamp(x, a, b) }
private func ease(_ k: Double) -> Double { blockEase(k) }
private func lerp(_ a: Double, _ b: Double, _ k: Double) -> Double { blockLerp(a, b, k) }

/// The grandpa's build in the keeper's colours (palette.js `PEOPLE.keeper`).
private func keeperLook() -> PersonLook {
    let l = castLook("grandpa").copy()
    l.skin = "#B9825A"; l.hair = "#DEDAD3"; l.tash = "#DEDAD3"; l.cap = "#5B6470"; l.top = "#F2EFE6"
    l.shirt = "#8B5E4A"; l.legs = "#46506B"; l.shoe = "#3A2A22"
    l.leg = 1.05; l.torso = 1.16; l.stoop = 0.06
    l.move.bounce = 0.8
    return l
}

final class PigeonKeeper {
    struct Rect { var x0: Double, x1: Double, z0: Double, z1: Double }
    struct Spot { var x: Double, y: Double, z: Double }
    struct Pigeon {
        let i: Int, walks: Bool
        var x: Double, y: Double, z: Double, tx: Double, tz: Double, yaw: Double
        /// Where it stands, or last stood.
        var hx: Double, hy: Double, hz: Double
        var dwell: Double, peck = 0.0, step: Double, moving = false, beat: Double
        var roll = 0.0, pitch = 0.0, flap = FOLD_DROOP, sweep = FOLD_SWEEP, size = SIZE_DOWN
        /// Where in the flock it flies: back along the ring, out from its middle, and up.
        let back: Double, out: Double, lift: Double
        var go = 0.0, home = 0.0, air = false
        var next: Spot?
    }
    struct State {
        var mode = "down", t = 0.0, wait = 0.0, clock = 0.0, flights = 0, landings = 0
        var rising = false, dir = 1.0, from = 0.0, end = 0.0, up = 0.0
    }

    private(set) var state = State()
    private(set) var birds: [Pigeon] = []
    let person: Person
    /// Where the keeper stands and which way they face, in the world.
    let root = T3Object("pigeon-person")
    /// The building's own middle: where the flock is heard from.
    let anchor: XZ
    private let rng: Rng
    private let bounds: Rect, blocked: [Rect], perches: [Spot]
    private let deckY: Double, lapY: Double, keeper: XZ, centre: XZ
    private var body = InstanceSet(), wings = [InstanceSet(), InstanceSet()]   // side -1, then +1
    private(set) var castShadow = true
    private(set) var polePosition = T3Vec(0, 0, 0), poleQ = T3Quat()
    private(set) var ragPosition = T3Vec(0, 0, 0), ragTurn = T3Vec(0, 0, 0)
    private var lag: XZ?
    private var node: KitNode?
    private var seen = true
    static let KEY = "pigeon-person"
    static let POOLS = ["pigeons-body", "pigeons-wing-left", "pigeons-wing-right"]

    init?(site: AmbientSection, rng: Rng) {
        guard site.exists else { return nil }
        self.rng = rng
        func rect(_ s: AmbientSection) -> Rect { let n = s.nums; return Rect(x0: n[0], x1: n[1], z0: n[2], z1: n[3]) }
        func xz(_ s: AmbientSection) -> XZ { let n = s.nums; return XZ(x: n[0], z: n[1]) }
        bounds = rect(site["bounds"])
        deckY = site["y"].num; lapY = site["lapY"].num
        keeper = xz(site["keeper"]); centre = xz(site["centre"]); anchor = xz(site["anchor"])
        perches = site["perches"].list.map { let n = $0.nums; return Spot(x: n[0], y: n[1], z: n[2]) }
        let PAD = 0.38
        blocked = (site["keep"].list.map(rect) + [rect(site["solid"]),
                   Rect(x0: keeper.x - 0.55, x1: keeper.x + 0.55, z0: keeper.z - 0.55, z1: keeper.z + 0.55)])
            .map { Rect(x0: $0.x0 - PAD, x1: $0.x1 + PAD, z0: $0.z0 - PAD, z1: $0.z1 + PAD) }
        person = Person(look: keeperLook())
        root.position = T3Vec(keeper.x, deckY, keeper.z)
        // Facing the middle of the roof, held round toward the camera so there is a face to see.
        let toMid = jsAtan2(centre.x - keeper.x, centre.z - keeper.z)
        root.rotation = T3Vec(0, Double.pi / 4 + clamp(wrap(toMid - Double.pi / 4), -0.7, 0.7), 0)

        // Nearly all white, two dark ones so the white reads as a choice.
        for i in 0..<PIGEONS {
            let c = SIMD3<Double>(repeating: i == 3 || i == 8 ? 0.22 : rng.range(0.92, 1.05))
            body.paint(i, c); wings[0].paint(i, c); wings[1].paint(i, c)
        }
        body.count = PIGEONS; wings[0].count = PIGEONS; wings[1].count = PIGEONS
        for i in 0..<PIGEONS {
            let on = (i < PIGEONS - perches.count ? spot() : nil) ?? perches[i % perches.count]
            // The web's object literal, draw for draw.
            let yaw = rng.range(0, TAU), dwell = rng.range(0, 2.5), step = rng.range(0, TAU), beat = rng.range(0, TAU)
            let back = (Double(i) / Double(PIGEONS)) * 1.5 + rng.jitter(0.07)
            let lift = rng.range(-0.7, 0.7)
            birds.append(Pigeon(i: i, walks: on.y == deckY, x: on.x, y: on.y, z: on.z, tx: on.x, tz: on.z, yaw: yaw,
                                hx: on.x, hy: on.y, hz: on.z, dwell: dwell, step: step, beat: beat, back: back,
                                out: (Double(i) * 0.618).truncatingRemainder(dividingBy: 1) * 2 - 1, lift: lift))
        }
        state.wait = rng.range(FIRST.0, FIRST.1)
        state.clock = rng.range(0, 30)
        for i in birds.indices { strut(i, 1e-3) }
        drawKeeper(1e-3)
        drawBirds()
    }

    private func inside(_ x: Double, _ z: Double) -> Bool {
        x > bounds.x0 + 0.75 && x < bounds.x1 - 0.75 && z > bounds.z0 + 0.75 && z < bounds.z1 - 0.75
            && !blocked.contains { x > $0.x0 && x < $0.x1 && z > $0.z0 && z < $0.z1 }
    }
    /// Somewhere on the deck nobody is standing, or nil.
    private func spot(_ me: Int? = nil, near: Bool = false) -> Spot? {
        for _ in 0..<30 {
            let x: Double, z: Double
            if near { x = birds[me!].x + rng.jitter(1.6); z = birds[me!].z + rng.jitter(1.6) }
            else { x = rng.range(bounds.x0, bounds.x1); z = rng.range(bounds.z0, bounds.z1) }
            if !inside(x, z) { continue }
            if birds.contains(where: { $0.i != me && $0.walks && jsHypot($0.tx - x, $0.tz - z) < 0.62 }) { continue }
            // And nothing in the way of the walk there.
            if near, ![0.25, 0.5, 0.75].allSatisfy({ inside(lerp(birds[me!].x, x, $0), lerp(birds[me!].z, z, $0)) }) { continue }
            return Spot(x: x, y: deckY, z: z)
        }
        return nil
    }

    func launch() {
        state.mode = "up"
        state.t = 0
        state.rising = true
        state.dir = rng.chance(0.5) ? 1 : -1
        state.from = rng.range(0, TAU)
        state.end = LIFT + UP + rng.range(LAPS.0, LAPS.1) * LAP_TIME
        for i in birds.indices {
            birds[i].go = LIFT + rng.range(0, UP_STAGGER)
            birds[i].home = state.end + (Double(i) / Double(PIGEONS)) * DOWN_STAGGER + rng.range(0, 0.3)
            birds[i].hx = birds[i].x; birds[i].hy = birds[i].y; birds[i].hz = birds[i].z
            birds[i].peck = 0
            // A bird off the deck comes back to some other bit of it.
            birds[i].next = birds[i].walks ? spot(i) : nil
        }
    }

    /// Where a bird belongs on the ring at `t`: not quite a circle, and it tips and breathes.
    private func onRing(_ b: Pigeon, _ t: Double) -> Spot {
        let a = state.from + state.dir * ((t / LAP_TIME) * TAU - b.back)
        let r = LAP_R + b.out * 1.1 + 0.5 * jsSin(2 * a + 1)
        return Spot(x: centre.x + jsCos(a) * r,
                    y: lapY + b.lift + 0.45 * jsSin(a + t * 0.25) + 0.12 * jsSin(t * 2.3 + b.beat),
                    z: centre.z + jsSin(a) * r)
    }

    private func strut(_ i: Int, _ dt: Double) {
        var b = birds[i]
        b.size = SIZE_DOWN
        b.flap = FOLD_DROOP
        b.sweep = FOLD_SWEEP
        b.moving = false
        if b.dwell > 0 {
            b.dwell -= dt
            if b.peck > 0 { b.peck = max(0, b.peck - dt) }
            else if b.walks && b.dwell > PECK_TIME && rng.chance(1.5 * dt) { b.peck = PECK_TIME }
            else if !b.walks && rng.chance(0.35 * dt) { b.yaw += rng.jitter(1.2) }
        } else if !b.walks {
            b.dwell = 3
        } else {
            let dx = b.tx - b.x, dz = b.tz - b.z
            let d = jsHypot(dx, dz)
            if d < 0.06 {
                b.dwell = rng.range(0.6, 3.2)
                if let to = spot(i, near: true) { b.tx = to.x; b.tz = to.z }
            } else {
                let turn = wrap(jsAtan2(-dz, dx) - b.yaw)
                b.yaw += clamp(turn, -6 * dt, 6 * dt)
                // Straight at the mark once it is facing it: a bird that walks its own nose can orbit one.
                if abs(turn) < 0.5 {
                    let s = min(d, WALK * dt)
                    b.x += (dx / d) * s
                    b.z += (dz / d) * s
                    b.step += s * 22
                    b.moving = true
                }
            }
        }
        b.y = b.hy + (b.moving ? 0.02 * abs(jsSin(b.step)) : 0)
        b.roll = b.moving ? 0.11 * jsSin(b.step) : 0
        b.pitch = b.peck > 0 ? -0.8 * jsSin(Double.pi * (1 - b.peck / PECK_TIME)) : 0
        birds[i] = b
    }

    private func soar(_ i: Int, _ t: Double, _ dt: Double) {
        var b = birds[i]
        // From wherever its walk had got to, not where it stood when the pole went up.
        if !b.air { b.air = true; b.hx = b.x; b.hz = b.z }
        let k = clamp((t - b.go) / UP)
        let j = clamp((t - b.home) / DOWN)
        let p = onRing(b, t)
        let px = b.x, py = b.y, pz = b.z
        if j > 0 {
            let to = b.next ?? Spot(x: b.hx, y: b.hy, z: b.hz)
            let e = ease(j)
            b.x = lerp(p.x, to.x, e)
            b.z = lerp(p.z, to.z, e)
            // Over the roof before coming down onto it.
            b.y = lerp(p.y, to.y, ease((j - 0.35) / 0.65))
        } else {
            // Straight up off the roof first, then out.
            let e = ease((k - 0.22) / 0.78)
            b.x = lerp(b.hx, p.x, e)
            b.z = lerp(b.hz, p.z, e)
            b.y = lerp(b.hy, p.y, ease(k * 1.7))
        }
        // Over the keeper rather than through them.
        let near = jsHypot(b.x - keeper.x, b.z - keeper.z)
        let held = ease(k * 4) * (1 - ease((j - 0.82) / 0.18))
        b.y = max(b.y, deckY + OVER * held * (1 - ease((near - 0.5) / 1.5)))
        let vx = (b.x - px) / dt, vz = (b.z - pz) / dt, vy = (b.y - py) / dt
        let turn = jsHypot(vx, vz) > 0.4 ? wrap(jsAtan2(-vz, vx) - b.yaw) : 0
        b.yaw += clamp(turn, -9 * dt, 9 * dt)
        let aloft = ease(k * 1.3) * (1 - ease(j))
        // Banked into the turn, all of them together.
        b.roll = state.dir * 0.62 * aloft
        // Nose up off the roof, and up again to brake onto it.
        b.pitch = clamp(vy * 0.11, -0.4, 0.7) + 0.5 * jsSin(Double.pi * clamp((j - 0.55) / 0.45))
        b.size = lerp(SIZE_DOWN, SIZE_UP, aloft)
        // Hard beats going up and coming in, easy ones with a glide in them between.
        let hard = max(1 - k, j)
        b.beat += lerp(13, 24, hard) * dt
        let glide = 0.55 + 0.45 * jsSin(t * 1.9 + Double(b.i) * 0.5)
        b.flap = lerp(0.25 + 0.55 * glide * jsSin(b.beat), jsSin(b.beat), hard)
        b.sweep = 0
        if j >= 1 {
            if let to = b.next { b.hx = to.x; b.hz = to.z }
            b.x = b.hx; b.y = b.hy; b.z = b.hz
            b.tx = b.x; b.tz = b.z
            b.dwell = rng.range(0.4, 1.8)
            b.air = false
        }
        birds[i] = b
    }

    private func drawBirds() {
        var high = 0.0
        let one = SIMD3<Double>(1, 1, 1)
        for b in birds {
            high = max(high, b.y - b.hy)
            let m = compose(SIMD3(b.x, b.y + BIRD_STAND_Y * b.size, b.z), birdBodyQuaternion(b.roll, b.yaw, b.pitch), SIMD3(repeating: b.size))
            body.put(b.i, m)
            for (w, side) in [(0, -1.0), (1, 1.0)] {
                let wing = compose(SIMD3(WING_ROOT.x, WING_ROOT.y, side * WING_ROOT.z),
                                   streetQuat(-side * b.flap, -side * b.sweep, 0, order: "YXZ"), one)
                wings[w].put(b.i, multiply(m, wing))
            }
        }
        // On the roof only: a shadow off a bird this high lands a street away.
        castShadow = high < 0.9
    }

    // MARK: the keeper's two jobs

    /// Scattering seed: the pole stood on the deck like a staff, the other hand in the bag and out.
    private func scatter(_ t: Double) -> BlockPose {
        let u = t.truncatingRemainder(dividingBy: 3.4) / 3.4
        let dip = jsSin(Double.pi * clamp(u / 0.35))
        let cast = jsSin(Double.pi * clamp((u - 0.35) / 0.4))
        var p = BlockMoves.idle(t)
        p.ln = 0.1 + 0.08 * cast; p.tw = -0.2 * dip + 0.35 * cast; p.hp = 0.28 + 0.06 * jsSin(t * 1.3); p.hy = 0.3 * jsSin(t * 0.6)
        p.Rx = 0.5 - 0.5 * dip + 0.5 * cast; p.Ry = -0.55 + 0.1 * dip + 0.2 * cast; p.Rz = 0.25 + 0.15 * dip + 0.6 * cast
        p.Lx = 0.5; p.Ly = -0.2; p.Lz = 0.5
        return p
    }
    /// Flying them: both hands on the pole, and the whole body swinging it round.
    private func swing(_ t: Double) -> BlockPose {
        let w = t * 3.1, s = jsSin(w), c = jsCos(w)
        return .with { p in
            p.cr = 0.06 + 0.03 * jsSin(w * 2); p.hx = 0.1 * s; p.ht = 0.12 * s; p.sd = -0.12 * s; p.tw = 0.22 * s; p.ln = -0.06
            p.hp = -0.5; p.hy = 0.25 * s; p.lx = 0.16; p.rx = 0.16; p.lz = 0.08; p.rz = -0.06
            p.Rx = -0.3 + 0.34 * s; p.Ry = 0.5 + 0.06 * c; p.Rz = 0.55 + 0.16 * c
            p.Lx = -0.28 - 0.08 * s; p.Ly = -0.12; p.Lz = 0.55; p.open = 1.1
        }
    }

    private func drawKeeper(_ dt: Double) {
        let k = ease(state.up), t = state.clock
        person.strike(k <= 0 ? scatter(t) : k >= 1 ? swing(t) : .mix(scatter(t), swing(t), k))
        guard let figure = person.body else { return }
        // The pole goes where the hands are.
        func hand(_ side: BlockBody.Side) -> T3Vec {
            root.position + root.quaternion.apply(person.group.position + person.group.quaternion.apply(figure.wrist(side) * PERSON_SCALE))
        }
        let upper = hand(figure.R), lower = hand(figure.L)
        func unit(_ v: T3Vec) -> T3Vec { v / t3Length(v) }
        let upright = T3Vec(0, 1, 0)
        var axis = upper - lower
        if axis.y < 0.15 { axis.y = 0.15 }
        axis = unit(axis)
        axis = unit(t3Lerp(upright, axis, ease(k * 1.15)))
        let foot = t3Lerp(T3Vec(lower.x, deckY + 0.01, lower.z), lower + axis * (-GRIP * PERSON_SCALE), k)
        polePosition = foot
        // `setFromUnitVectors(up, axis)`, which never comes near straight down.
        poleQ = T3Quat(axis.z, 0, -axis.x, axis.y + 1)
        poleQ.normalize()
        let tip = foot + axis * (POLE - 0.08)
        // The rag trails the tip: a point on a short spring behind it, and the cloth lies toward that.
        var at = lag ?? XZ(x: tip.x - 0.2, z: tip.z - 0.2)
        let f = 1 - exp(-dt * 5)
        at.x += (tip.x - at.x) * f
        at.z += (tip.z - at.z) * f
        lag = at
        let bx = at.x - tip.x - 0.16 + 0.05 * jsSin(t * 1.7)
        let bz = at.z - tip.z + 0.16 + 0.05 * jsSin(t * 2.3)
        let fly = clamp(jsHypot(bx, bz) * 1.1)
        ragPosition = tip
        ragTurn = T3Vec(0, jsAtan2(-bz, bx), -1.15 * (1 - fly) + 0.12 * jsSin(t * 7))
    }

    /// `inView` says whether the roof is worth posing for (a point and a radius).
    func update(_ dtIn: Double, inView: ((SIMD3<Double>, Double) -> Bool)? = nil) {
        let dt = min(dtIn, 0.1)
        if dt <= 0 { return }
        state.clock += dt
        state.t += dt
        if state.mode == "down" {
            state.wait -= dt
            state.up = max(0, state.up - dt / 0.9)
            for i in birds.indices { strut(i, dt) }
            if state.wait <= 0 { launch() }
        } else {
            // Up before they go, and down as the first of them comes home.
            let flying = state.t < state.end + 0.4
            state.up = clamp(state.up + (flying ? dt / 0.8 : -dt / 1.2))
            // Counted as the first bird leaves: it is what the sound is read off.
            if state.rising && state.t >= LIFT { state.rising = false; state.flights += 1 }
            var out = 0
            for i in birds.indices {
                if state.t < birds[i].go || state.t - dt >= birds[i].home + DOWN { strut(i, dt) }
                else { soar(i, state.t, dt); out += 1 }
            }
            if out == 0 && state.t > state.end {
                state.mode = "down"
                state.wait = rng.range(STAY.0, STAY.1)
                state.landings += 1
            }
        }
        seen = inView?(SIMD3(centre.x, deckY + 3, centre.z), 10) ?? true
        if !seen { return }
        drawKeeper(dt)
        drawBirds()
    }

    // MARK: to the renderer

    /// The keeper's mesh at the top of the kit's tree, in the material a block person wears.
    func bind(_ kit: Kit) {
        guard let bag = kit.node("luggage-\(LUGGAGE_KINDS[0])") else { print("[native] pigeons: the kit has no luggage to wear"); return }
        // A second run finds the first one's.
        node = kit.all(bag.name).first { $0.geometryKey == PigeonKeeper.KEY } ?? kit.cloneToTop(bag)
        node!.geometryKey = PigeonKeeper.KEY
    }
    func pose(kit: Kit) {
        node?.visible = seen
        guard let group = kit.node("pigeon-keeper") else { return }
        // Everything here is in the world: the bake's group stands at the building for the web's entrance.
        group.stand()
        group.visible = seen
        for n in kit.children(of: group) { n.stand() }
        for name in PigeonKeeper.POOLS { kit.node(name, under: group)?.castShadow = castShadow }
        if let pole = kit.node("pigeon-pole", under: group) {
            pole.visible = true
            pole.setPosition(polePosition.x, polePosition.y, polePosition.z)
            pole.quaternion = simd_quatf(ix: Float(poleQ.x), iy: Float(poleQ.y), iz: Float(poleQ.z), r: Float(poleQ.w))
        }
        if let rag = kit.node("pigeon-rag", under: group) {
            rag.visible = true
            rag.setPosition(ragPosition.x, ragPosition.y, ragPosition.z)
            rag.setEuler(ragTurn.x, ragTurn.y, ragTurn.z, order: "YXZ")
        }
    }
    func instances() -> [String: InstanceSet] {
        var out: [String: InstanceSet] = [:]
        for (name, var set) in zip(PigeonKeeper.POOLS, [body] + wings) { set.count = seen ? PIGEONS : 0; out[name] = set }
        return out
    }
    func geometry() -> DynamicGeometry {
        var g = DynamicGeometry()
        guard seen, let figure = person.body else { return g }
        func f(_ m: T3Object) -> simd_float4x4 {
            let q = m.quaternion, p = m.position, s = Float(m.scale.x)
            var out = simd_float4x4(simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)))
            out.columns.0 *= s; out.columns.1 *= s; out.columns.2 *= s
            out.columns.3 = SIMD4(Float(p.x), Float(p.y), Float(p.z), 1)
            return out
        }
        figure.skin(f(root) * f(person.group) * f(person.rig), into: &g)
        return g
    }
}
