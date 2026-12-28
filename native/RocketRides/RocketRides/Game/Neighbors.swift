import Foundation
import simd

// game/neighbors.js: the people who live here and do not want a taxi, walking round their block, in
// line at a shop door, on a park bench, stood on the grass talking. `-neighbors classic` for the city
// without them.
//
// Scenery on the hoopers' terms (Hoopers.swift): no collisions, nothing the fare loop knows about, off
// the run seed. One rule keeps them from costing the player anything: **a neighbor never raises an
// arm.** A raised arm is a rider. They also keep off the corners, which is where riders stand, and a
// walker who comes up to a rider on a corner turns round.
//
// Where they can be is planned here, off the run seed, from what the city has standing (Data/people.json's
// `neighbors`, tools/neighborsstate.mjs) and the sightline's height field. The web draws them six to a
// skinned mesh, so that a batch off the screen is one not drawn; here everybody in view goes into one
// mesh the game rewrites, and nobody else is posed at all.

/// `?neighbors=classic`, and `?people=classic` has none either.
let NEIGHBORS_CLASSIC = PEOPLE_CLASSIC || UserDefaults.standard.string(forKey: "neighbors") == "classic"

private let WALKERS = 24
private let LINES = 5
private let SITTERS = 12
private let CHATS = 5
/// `PER_BATCH * BATCHES`.
private let MOST = 54
/// How far in from the kerb a walker walks.
private let WALK_IN = 0.75 + (SIDEWALK_EXTRA - 0.75) / 2
private let CORNER_R = 0.7
private let PATH_STEP = 0.25
/// A stretch of clear sidewalk shorter than this is not a walk.
private let MIN_RUN = 6.0
private let WALK_SPEED = (1.0, 1.5)
/// Standing at the end of a stretch before turning round.
private let PAUSE = (1.5, 4.0)
/// Nearer than this to a waiting rider, a walker turns back.
private let RIDER_ROOM = 2.0
/// People standing still keep at least this far from a corner, where riders turn up.
private let CORNER_ROOM = 3.4
let NEIGHBOR_STAND_Y = KERB_H + 0.01
private let BENCH_SEAT_Y = 0.44            // city/props.js
/// A figure's radius on a sidewalk, where the height field has already rounded the shopfront out.
private let TIGHT = 0.2
/// Seconds of warning a neighbor gets. The parks' players get 1.2; at that the whole sidewalk jumps
/// every time the taxi turns a corner.
private let WARNING = 0.55
/// main.js `NEIGHBOR_STEP`: taller than a kerb, a bench or a lawn is in the way.
private let NEIGHBOR_STEP = 0.9

extension NeighborCity {
    /// main.js `neighborClear`: nothing standing within `r` of here.
    func clear(_ x: Double, _ z: Double, _ r: Double) -> Bool {
        for p in points where jsHypot(p.x - x, p.z - z) < p.r + r { return false }
        for a in areas where x > a.x0 - r && x < a.x1 + r && z > a.z0 - r && z < a.z1 + r { return false }
        if Sightline.heightAt(x, z) > NEIGHBOR_STEP { return false }
        for k in 0..<8 {
            let a = Double(k) * Double.pi / 4
            if Sightline.heightAt(x + jsCos(a) * r, z + jsSin(a) * r) > NEIGHBOR_STEP { return false }
        }
        return true
    }
}

/// A clear stretch of the walk round a block, and somebody on it.
struct NeighborWalk {
    var path: [XZ]
    var start: Int, length: Double, loop: Bool
    var at = 0.0, dir = 1.0, speed = 1.0

    /// `onPath`: the place `s` units along, with the heading for somebody going forwards.
    func on(_ s: Double) -> (x: Double, z: Double, yaw: Double) {
        let n = path.count
        let at = Double(start) + s / PATH_STEP
        let i = Int(at.rounded(.down))
        let a = path[((i % n) + n) % n], b = path[(((i + 1) % n) + n) % n]
        let k = at - Double(i)
        return (a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k, jsAtan2(b.x - a.x, b.z - a.z))
    }
}
struct NeighborSpot {
    enum Act { case walk, line, sit, chat }
    var x: Double, z: Double, yaw: Double, act: Act
    /// Place in the line, how they sit, or whose turn it is to talk.
    var n = 0
    /// The bench they sit on.
    var bench: XZ? = nil
}

private func shuffled<T>(_ rng: Rng, _ list: [T]) -> [T] {
    var out = list
    var i = out.count - 1
    while i > 0 { out.swapAt(i, rng.int(0, i)); i -= 1 }
    return out
}

/// The walk round a block as evenly spaced points, corners rounded, clockwise seen from above.
private func ringPath(_ b: NeighborCity.Rect) -> [XZ] {
    let x0 = b.x0 + WALK_IN, x1 = b.x1 - WALK_IN, z0 = b.z0 + WALK_IN, z1 = b.z1 - WALK_IN, r = CORNER_R
    var rough: [XZ] = []
    for (cx, cz, from) in [(x1 - r, z0 + r, -90.0), (x1 - r, z1 - r, 0), (x0 + r, z1 - r, 90), (x0 + r, z0 + r, 180)] {
        for k in 0...6 {
            let a = (from + Double(k) * 15) * (Double.pi / 180)
            rough.append(XZ(x: cx + jsCos(a) * r, z: cz + jsSin(a) * r))
        }
    }
    rough.append(rough[0])
    var points: [XZ] = []
    var left = 0.0
    for i in 0..<(rough.count - 1) {
        let p = rough[i], n = rough[i + 1]
        let len = jsHypot(n.x - p.x, n.z - p.z)
        var s = left
        while s < len {
            points.append(XZ(x: p.x + (n.x - p.x) * (s / len), z: p.z + (n.z - p.z) * (s / len)))
            s += PATH_STEP
        }
        left = s - len
    }
    return points
}

/// The unbroken clear stretches of a closed path, longest first.
private func clearStretches(_ path: [XZ], _ ok: (XZ) -> Bool) -> [NeighborWalk] {
    let free = path.map(ok), n = path.count
    if free.allSatisfy({ $0 }) { return [NeighborWalk(path: path, start: 0, length: Double(n) * PATH_STEP, loop: true)] }
    var out: [NeighborWalk] = []
    for i in 0..<n where free[i] && !free[(i + n - 1) % n] {
        var k = 1
        while k < n && free[(i + k) % n] { k += 1 }
        out.append(NeighborWalk(path: path, start: i, length: Double(k - 1) * PATH_STEP, loop: false))
    }
    // Longest first, ties as they came (Array.sort is stable).
    return out.enumerated().sorted { $0.element.length != $1.element.length ? $0.element.length > $1.element.length : $0.offset < $1.offset }
        .map { $0.element }
}

/// `planNeighbors`: where everybody goes.
func planNeighbors(_ rng: Rng, _ city: NeighborCity) -> (walkers: [NeighborWalk], spots: [NeighborSpot]) {
    var spots: [NeighborSpot] = []
    var used = Set<Int>()
    func nearCorner(_ x: Double, _ z: Double, _ b: NeighborCity.Rect) -> Bool {
        min(abs(x - b.x0), abs(x - b.x1)) < CORNER_ROOM && min(abs(z - b.z0), abs(z - b.z1)) < CORNER_ROOM
    }
    let built = city.blocks.filter { $0.built }.map { $0.rect }

    // Lines at shop doors the camera can see into, along the shopfront beside the door.
    var lines = 0
    for door in shuffled(rng, city.doors.filter { $0.nx + $0.nz > 0 }) {
        if lines >= LINES { break }
        guard let at = built.firstIndex(where: { door.x > $0.x0 && door.x < $0.x1 && door.z > $0.z0 && door.z < $0.z1 }),
              !used.contains(at) else { continue }
        let want = rng.int(2, 3)
        let sides = [1.0, -1.0].map { side -> [NeighborSpot] in
            var out: [NeighborSpot] = []
            for k in 0..<want {
                let along = side * (door.half + 0.35 + Double(k) * 1.25)
                let x = door.x + door.nx * 0.85 + door.nz * along
                let z = door.z + door.nz * 0.85 + door.nx * along
                if nearCorner(x, z, built[at]) || !city.clear(x, z, 0.1) { break }
                // Facing back along the line towards the door; the first has turned to the shop.
                let back = jsAtan2(-door.nz * side, -door.nx * side)
                let shop = jsAtan2(-door.nx, -door.nz)
                out.append(NeighborSpot(x: x, z: z, yaw: k == 0 ? shop + side * 0.5 * (door.nx != 0 ? 1 : -1) : back, act: .line, n: k))
            }
            return out
        }
        let line = sides[1].count > sides[0].count ? sides[1] : sides[0]
        if line.count < 2 { continue }
        used.insert(at)
        spots += line
        lines += 1
    }

    // Benches, two people on some of them.
    var sitting = 0
    for bench in shuffled(rng, city.benches) {
        if sitting >= SITTERS { break }
        let pair = rng.chance(0.45)
        let kind = rng.int(0, 2)
        for side in pair ? [-1.0, 1.0] : [rng.pick([-1.0, 1.0])] {
            let off = side * 0.47
            spots.append(NeighborSpot(x: bench.x + jsCos(bench.yaw) * off, z: bench.z - jsSin(bench.yaw) * off, yaw: bench.yaw,
                                      act: .sit, n: pair ? (side > 0 ? 1 : 0) : kind, bench: XZ(x: bench.x, z: bench.z)))
            sitting += 1
        }
    }

    // Twos on the grass, face to face.
    var tries = 0, found = 0
    while !city.plots.isEmpty && tries < 60 && found < CHATS {
        tries += 1
        let b = rng.pick(city.plots).rect
        let x = rng.range(b.x0 + 2.6, b.x1 - 2.6)
        let z = rng.range(b.z0 + 2.6, b.z1 - 2.6)
        let a = rng.range(0, Double.pi)
        let dx = jsSin(a) * 0.72, dz = jsCos(a) * 0.72
        if nearCorner(x, z, b) || !city.clear(x, z, 1.4) { continue }
        if spots.contains(where: { jsHypot($0.x - x, $0.z - z) < 3 }) { continue }
        found += 1
        spots.append(NeighborSpot(x: x - dx, z: z - dz, yaw: a, act: .chat, n: 0))
        spots.append(NeighborSpot(x: x + dx, z: z + dz, yaw: a + Double.pi, act: .chat, n: 1))
    }

    // A walker to each clear stretch of sidewalk, the longest first, two to a block at most.
    var walkers: [NeighborWalk] = []
    let rings = built.enumerated().filter { !used.contains($0.offset) }.map { $0.element } + city.plots.filter { !$0.central }.map { $0.rect }
    let stretches = shuffled(rng, rings).map { bounds in
        clearStretches(ringPath(bounds)) { p in
            city.clear(p.x, p.z, TIGHT) && !spots.contains { jsHypot($0.x - p.x, $0.z - p.z) < 0.9 }
        }.filter { $0.length >= MIN_RUN }
    }
    for k in 0..<2 {
        for s in stretches where s.count > k && walkers.count < WALKERS {
            var w = s[k]
            w.at = rng.range(0, w.length)
            w.dir = rng.pick([-1.0, 1.0])
            w.speed = rng.range(WALK_SPEED.0, WALK_SPEED.1)
            walkers.append(w)
        }
    }
    return (walkers, spots)
}

final class Neighbors {
    final class Neighbor {
        let person: Person
        /// Where they stand and which way they face, in the world.
        let root = T3Object("neighbor")
        let walk: NeighborWalk?, act: NeighborSpot.Act, n: Int
        var x: Double, z: Double, yaw: Double
        var home: XZ
        let homeYaw: Double?
        var heading: Double?
        var t: Double, cycles: Double, pause = 0.0, going: Double, gone: Double
        var phone = false, seen = true
        let bench: XZ?
        /// Where they sat, while the taxi has had their bench.
        var unseated: XZ?
        var dodge: Dodger?
        init(_ s: NeighborSpot, walk: NeighborWalk?, look: PersonLook, rng: Rng) {
            person = Person(look: look)
            root.position = T3Vec(s.x, NEIGHBOR_STAND_Y, s.z)
            self.walk = walk; act = s.act; n = s.n; bench = s.bench
            x = s.x; z = s.z; yaw = s.yaw
            home = XZ(x: s.x, z: s.z); homeYaw = walk == nil ? s.yaw : nil
            t = rng.range(0, 40); cycles = rng.next()
            going = walk?.dir ?? 1; gone = walk?.at ?? 0
        }
    }
    let city: NeighborCity
    private(set) var people: [Neighbor] = []
    private let rng: Rng
    private let watch: TaxiWatch?
    /// Whether the taxi can leave the road at all: nobody should flinch at a taxi turning a corner.
    var reachable: () -> Bool = { true }
    /// Where riders are waiting.
    var ridersAt: () -> [XZ] = { [] }
    var dancingAt: ((Double, Double) -> Bool)?
    /// Whether the bench at a place is still standing (StreetProps).
    var benchUp: (Double, Double) -> Bool = { _, _ in true }
    /// Drawn on this (`bind`), under its own key.
    private var node: KitNode?
    static let KEY = "neighbors"

    /// `rng` is `makeRng(runSeed + 941)`; the plan draws from it first, then who they are.
    init(rng: Rng, city: NeighborCity, watch: TaxiWatch? = nil) {
        self.city = city; self.rng = rng; self.watch = watch
        let places = planNeighbors(rng, city)
        var everybody: [(NeighborSpot, NeighborWalk?)] = places.walkers.map { w in
            let p = w.on(w.at)
            return (NeighborSpot(x: p.x, z: p.z, yaw: p.yaw, act: .walk), w)
        }
        everybody += places.spots.map { ($0, nil) }
        everybody = Array(everybody.prefix(MOST))
        if everybody.isEmpty { return }
        // One of them has a cactus where a head should be, and nobody mentions it.
        let deck = LookDeck(rng, everybody.count, strange: 0)
        let odd = rng.int(0, everybody.count - 1)
        for (i, (spot, walk)) in everybody.enumerated() {
            let look: PersonLook
            if i == odd {
                let head = rng.pick(["cactus", "light"])
                look = dealLook(rng, object: head)
            } else { look = deck.next() }
            let p = Neighbor(spot, walk: walk, look: look, rng: rng)
            if watch != nil {
                p.dodge = Dodger(person: p.person, onEnd: { [unowned p] at in p.x = at.x; p.z = at.z; p.yaw = at.yaw; p.pause = 0.6 })
            }
            people.append(p)
        }
        for p in people { p.phone = rng.chance(0.5) }
        update(0)
    }

    /// The ground under somebody chased off the sidewalk (main.js `groundAt`).
    func groundAt(_ x: Double, _ z: Double) -> Double { city.onBlock(x, z) ? NEIGHBOR_STAND_Y : ROAD_Y }

    /// Walk, or stand at the end of the stretch for a moment and turn round.
    private func step(_ p: Neighbor, _ walk: NeighborWalk, _ dt: Double, _ riders: [XZ]) {
        if p.pause > 0 { p.pause -= dt; return }
        let next = p.gone + p.going * walk.speed * dt
        let spot = walk.on(next)
        let meets = riders.contains {
            let d = jsHypot($0.x - spot.x, $0.z - spot.z)
            return d < RIDER_ROOM && d < jsHypot($0.x - p.home.x, $0.z - p.home.z)
        }
        if meets || (!walk.loop && (next < 0 || next > walk.length)) {
            p.going *= -1
            p.pause = meets ? 0.4 : rng.range(PAUSE.0, PAUSE.1)
            return
        }
        p.gone = next
        p.home = XZ(x: spot.x, z: spot.z)
        p.x = spot.x
        p.z = spot.z
        p.heading = spot.yaw + (p.going < 0 ? Double.pi : 0)
        p.cycles += p.person.strollRate(walk.speed) * dt
    }

    private func pose(_ p: Neighbor) {
        let person = p.person, t = p.t
        if let dancingAt, dancingAt(p.x, p.z) { person.dance(t); return }
        if p.unseated != nil { person.loiter(p.phone ? "phone" : "idle", t); return }
        switch p.act {
        case .walk: if p.pause > 0 { person.loiter(p.phone ? "phone" : "idle", t) } else { person.stroll(p.cycles, t) }
        case .sit: person.sit(t, BENCH_SEAT_Y + 0.035, p.n)
        case .chat: person.loiter(Int((t / 5 + Double(p.n)).rounded(.down)) % 2 != 0 ? "chat" : "idle", t)
        case .line: person.loiter(["tapping", "phone", "idle"][p.n % 3], t)
        }
    }

    /// The taxi has had somebody's bench: they are left standing in front of where it was, and sit down again
    /// once there is a new one and nobody is looking.
    private func stepSeat(_ p: Neighbor, _ bench: XZ) {
        let up = benchUp(bench.x, bench.z)
        if up == (p.unseated == nil) { return }
        if !up {
            // In front of it, or on the walk behind if a tree or the like is there. The walk has less room.
            let yaw = p.homeYaw ?? p.yaw, sx = jsSin(yaw), sz = jsCos(yaw)
            let step = city.clear(p.home.x + sx * 1.5, p.home.z + sz * 1.5, TIGHT) ? 1.5 : -1.1
            let way = step < 0 ? -1.0 : 1.0
            p.unseated = p.home
            p.home = XZ(x: p.home.x + sx * step, z: p.home.z + sz * step)
            p.dodge?.startle(p.x, p.z, p.yaw, sx * way, sz * way, 1.5)
        } else if let seat = p.unseated, !p.seen, p.dodge?.state.phase == nil {
            p.home = seat
            p.x = seat.x
            p.z = seat.z
            p.yaw = p.homeYaw ?? p.yaw
            p.unseated = nil
        }
    }

    /// Something has gone off at (x, z): anybody on foot within `r` of it runs, hands to their head once clear.
    func startle(_ x: Double, _ z: Double, _ r: Double) {
        for p in people {
            let d = jsHypot(p.x - x, p.z - z)
            if d >= r || d < 1e-3 || p.act == .sit { continue }
            p.dodge?.startle(p.x, p.z, p.yaw, (p.x - x) / d, (p.z - z) / d, r - d)
        }
    }

    /// `inView` says who is worth posing (a point and a radius); without one, everybody is.
    func update(_ dt: Double, inView: ((SIMD3<Double>, Double) -> Bool)? = nil) {
        let riders = ridersAt()
        /// Turn towards `to` at a walking person's rate rather than snapping round.
        /// V8's own trig (JSMath.swift): on an exact about-turn the last place decides which way round.
        func ease(_ from: Double, _ to: Double) -> Double { from + jsAtan2(jsSin(to - from), jsCos(to - from)) * min(1, dt * 7) }
        for p in people {
            p.t += dt
            if let bench = p.bench { stepSeat(p, bench) }
            var dodging = false
            if let dodge = p.dodge, let watch {
                let env = DodgeEnv(free: { [city] x, z in city.clear(x, z, TIGHT) }, home: { [unowned p] in (p.home.x, p.home.z) },
                                   reachable: reachable, horizon: WARNING)
                dodging = dodge.update(dt, p.x, p.z, p.yaw, watch, env)
            }
            if dodging {
                p.x = p.dodge!.state.x
                p.z = p.dodge!.state.z
            } else if let walk = p.walk {
                step(p, walk, dt, riders)
                p.yaw = ease(p.yaw, p.heading ?? p.yaw)
            } else { p.yaw = ease(p.yaw, p.homeYaw ?? p.yaw) }
            p.seen = inView?(SIMD3(p.x, 1.4, p.z), 3.2) ?? true
            if !p.seen { continue }
            if dodging {
                p.dodge!.apply(p.root, groundAt(p.x, p.z))
            } else {
                pose(p)
                p.root.position = T3Vec(p.x, NEIGHBOR_STAND_Y, p.z)
                p.root.rotation = T3Vec(0, p.yaw, 0)
            }
        }
    }

    /// A mesh of their own at the top of the kit's tree, in the material a block person wears.
    func bind(_ kit: Kit) {
        guard let bag = kit.node("luggage-\(LUGGAGE_KINDS[0])") else { print("[native] neighbors: the kit has no luggage to wear"); return }
        // A second run finds the first one's.
        node = kit.all(bag.name).first { $0.geometryKey == Neighbors.KEY } ?? kit.cloneToTop(bag)
        node!.geometryKey = Neighbors.KEY
    }
    /// Everybody in view, in the world.
    func geometry() -> DynamicGeometry {
        var g = DynamicGeometry()
        func f(_ m: T3Object) -> simd_float4x4 {
            let q = m.quaternion, p = m.position
            var out = simd_float4x4(simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)))
            let s = Float(m.scale.x)
            out.columns.0 *= s; out.columns.1 *= s; out.columns.2 *= s
            out.columns.3 = SIMD4(Float(p.x), Float(p.y), Float(p.z), 1)
            return out
        }
        var total = 0
        for p in people where p.seen { total += p.person.look!.geometry.positions.count }
        g.positions.reserveCapacity(total * 3); g.normals.reserveCapacity(total * 3); g.colors.reserveCapacity(total * 3)
        for p in people where p.seen { p.person.body!.skin(f(p.root) * f(p.person.group) * f(p.person.rig), into: &g) }
        node?.visible = total > 0
        return g
    }
}
