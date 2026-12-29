import Foundation
import simd

// game/spook.js: the getaway's easter egg. One glowing pill a getaway floats in the road, out of frame and
// a few blocks off. Nothing announces it. Driven through, it turns the fleet into ghosts, purple with a white
// face, shaking and running (`Robbery.spook` does the driving), and while that lasts the taxi eats them: its
// nose pops up, comes down on the cop and pops it like a bubble, and it is off the map for the rest of the
// getaway, for cash. One the boxing glove gets to first flies instead, and is out of the chase all the same.
//
// This owns the pill, the ghosts' look and the eating; the light and smoke are Game/SpookFx.swift. Heat chase
// only; `-spook classic` has none of it.
//
// The shapes are baked: `spook-orb` (its core and the glow under it) and the pools `spook-shells`,
// `spook-faces` and `spook-gulp`. The pill's stars are the fender's glint, as the mirror ball's are (PartsFx).

/// Seconds the police run for.
let SPOOK_TIME = 8.0
/// What each cop caught on one pill pays.
let SPOOK_PAY = [5, 10, 15, 20]
/// How far off it turns up: always out of frame, so it is a drive.
private let ORB_NEAR = 2.5 * PITCH
private let ORB_FAR = 5 * PITCH
/// The pill floats on the centreline and a lane is 2.25 off it, so driving past in either lane takes it.
private let ORB_REACH = 3.0
private let ORB_R = 0.95
private let ORB_Y = 1.5
private let GROW = 0.45
/// Daylight at which the taxi bites: before the bodies meet, so there is a cop there for the nose to go over.
private let BITE_SLACK = 0.9
/// How far ahead of the taxi's middle the cop is flattened, and how far behind it the rear axle is.
private let UNDER = 2.2
private let REAR = 1.3
/// At most the whole getaway fleet, reinforcements and all.
private let GHOSTS = POLICE_FLEET + POLICE_REINFORCEMENTS
/// palette.js `spookGlow`, `spookOrb` (`COP_SPOOKED` is Sim/Vehicles.swift's).
let SPOOK_GLOW = colorHex(0x9B5CFF)
let SPOOK_ORB = colorHex(0xB68CFF)

/// Everywhere the pill could float: the middle of every straight, open block of road the camera can see, off
/// the bridges. On the centreline of an ordinary street, and in the lane where a median is in the way.
func orbSpots() -> [XZ] {
    var spots: [XZ] = []
    for lane in cityNet.lanes {
        if lane.degenerate || lane.length < 9 || isLaneClosed(lane.id) || !laneOpen(lane) { continue }
        let a = lane.path.at(lane.length * 0.4)
        let b = lane.path.at(lane.length * 0.6)
        let p = lane.path.at(lane.length / 2)
        let len = jsHypot(b.x - a.x, b.z - a.z)
        let fx = (b.x - a.x) / len
        let fz = (b.z - a.z) / len
        // Straight down an axis: the curved roads have centrelines of their own.
        if max(abs(fx), abs(fz)) < 0.999 { continue }
        let d = cityNet.dirOfLane(lane)
        var off = Double.infinity
        if let to = cityNet.nodeById[lane.to], to.gi >= 0 { off = laneOffsetFor(d, to.gi, to.gj) }
        let side = off <= LANE + 1e-6 ? off : 0
        let x = p.x + fz * side
        let z = p.z - fx * side
        if deckHeightAt(x, z).y > 0.01 || !Sightline.sightlineClear(x, ORB_Y, z) { continue }
        spots.append(XZ(x: x, z: z))
    }
    return spots
}

private func f3(_ p: V3) -> SIMD3<Float> { SIMD3(Float(p.x), Float(p.y), Float(p.z)) }
private func fq(_ q: Q4) -> simd_quatf { simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)) }

final class Spook {
    struct State {
        /// Where the pill is, or nil.
        var orb: XZ? = nil
        /// Has this getaway's been taken?
        var taken = false
        /// Cops eaten on it so far.
        var caught = 0
        var t = 0.0, age = 0.0
    }
    private(set) var state = State()
    let fx: SpookFx
    /// Driven through; a cop caught, and what it pays; the nose landing on it; and it going pop.
    var onTake: (Double, Double) -> Void = { _, _ in }
    var onCatch: (Int) -> Void = { _ in }
    var onShut: (Double, Double) -> Void = { _, _ in }
    var onPop: (Double, Double) -> Void = { _, _ in }

    private let taxi: Car
    private let traffic: Traffic
    private let robbery: Robbery
    private let rng: Rng
    private let inShot: (Double, Double) -> Bool
    /// Being flattened right now: the pose in the taxi's own frame as it was bitten.
    private struct Gulp { var x: Double, z: Double, yaw: Double, t = 0.0, down = false }
    private var gulps: [Gulp] = []
    private(set) var shells = InstanceSet(), faces = InstanceSet(), bodies = InstanceSet()
    private let stars = Sparkles(every: 0.3)
    private(set) var grown = 1.0, breath = 1.0, height = ORB_Y

    init(taxi: Car, traffic: Traffic, robbery: Robbery, rng: Rng, fxRng: Rng, inShot: @escaping (Double, Double) -> Bool) {
        self.taxi = taxi; self.traffic = traffic; self.robbery = robbery; self.rng = rng; self.inShot = inShot
        fx = SpookFx(taxi: taxi, rng: fxRng)
        for k in 0..<GHOSTS { bodies.paint(k, COP_SPOOKED) }
    }

    /// Somewhere out of frame, a few blocks away in any direction. Nil if nowhere will do.
    private func pick() -> XZ? {
        let spots = orbSpots().filter { s in
            let d = jsHypot(s.x - taxi.x, s.z - taxi.z)
            return d >= ORB_NEAR && d <= ORB_FAR && !inShot(s.x, s.z)
        }
        return spots.isEmpty ? nil : rng.pick(spots)
    }
    private func put(_ spot: XZ?) {
        state.orb = spot
        state.age = 0
    }
    /// The tools and `-spook here`: put it at `at` now.
    func place(_ at: XZ) { state.taken = false; put(at) }

    private func breathe(_ dt: Double) {
        state.t += dt
        state.age += dt
        let k = min(1, state.age / GROW)
        // In with a little overshoot, then a slow breath.
        let g = 1 + 2.2 * pow(k - 1, 3) + 1.2 * pow(k - 1, 2)
        breath = 1 + 0.13 * sin(state.t * 5)
        grown = max(0.001, g)
        height = ORB_Y + 0.18 * sin(state.t * 2.4)
        stars.update(dt, at: V3(0, height, 0), radius: ORB_R * 1.3, face: BILLBOARD, size: 1.9)
    }

    private func take() {
        let at = state.orb!
        put(nil)
        state.taken = true
        state.caught = 0
        robbery.spook(SPOOK_TIME)
        dress(0)
        fx.take(at.x, at.z)
        for cop in traffic.policeCars where cop.scared && inShot(cop.x, cop.z) { fx.turn(cop.x, cop.z) }
        onTake(at.x, at.z)
    }

    /// The taxi's nose up, and a stand-in for the cop it is about to come down on.
    private func bite(_ cop: Car) -> Bool {
        let c = cos(taxi.yaw)
        let sn = sin(taxi.yaw)
        let dx = cop.x - taxi.x
        let dz = cop.z - taxi.z
        if !robbery.eat(cop) { return false }
        gulps.append(Gulp(x: dx * c - dz * sn, z: dx * sn + dz * c, yaw: cop.yaw - taxi.yaw))
        taxi.chompT = 0
        return true
    }

    /// The face and the glow on every cop painted scared, and the ones going down with them.
    private func dress(_ dt: Double) {
        var n = 0
        let cars = traffic.buffers[Mesh.cars.rawValue]
        for cop in traffic.policeCars {
            if !cop.scared || cop.crashed || n >= GHOSTS { continue }
            let from = cop.instanceIndex * 16
            guard from >= 0, from + 16 <= cars.matrices.count else { continue }
            let m = Array(cars.matrices[from..<from + 16])
            Spook.copy(&shells, n, m)
            Spook.copy(&faces, n, m)
            n += 1
        }
        var m = 0
        let c = cos(taxi.yaw)
        let sn = sin(taxi.yaw)
        var k = gulps.count - 1
        while k >= 0 {
            defer { k -= 1 }
            gulps[k].t += dt
            let x0 = taxi.x + c * UNDER, z0 = taxi.z - sn * UNDER
            if !gulps[k].down && gulps[k].t >= CHOMP_SHUT {
                gulps[k].down = true
                onShut(x0, z0)
            }
            let g = gulps[k]
            if g.t >= CHOMP_POP {
                gulps.remove(at: k)
                fx.pop(x0, z0)
                onPop(x0, z0)
                continue
            }
            if n >= GHOSTS { continue }
            // The taxi drives on until the cop is under its raised nose, at full size...
            let u = min(1, g.t / 0.2)
            let pull = u * u * (3 - 2 * u)
            let x = g.x + (UNDER - g.x) * pull
            let z = g.z * (1 - pull)
            // ...and the nose, once it is on the roof, presses it flat: down by as much as there is room for,
            // and out at the sides, with a wobble while the taxi sits on it.
            let room = g.t < 0.2 ? Double.infinity : 0.3 + (UNDER + REAR) * sin(chompPitch(g.t))
            let tall = min(1, room / CABIN_TOP)
            let wide = 1 + 0.75 * (1 - tall) + (g.down ? 0.12 * sin((g.t - CHOMP_SHUT) * 70) : 0)
            let at = compose(V3(taxi.x + x * c + z * sn, ROAD_Y, taxi.z - x * sn + z * c),
                             quatYXZ(g.down ? 0 : 0.12 * sin(g.t * 60), taxi.yaw + g.yaw, 0), V3(wide, tall, wide))
            bodies.put(m, at)
            m += 1
            shells.put(n, at)
            faces.put(n, at)
            n += 1
        }
        bodies.count = m
        shells.count = n
        faces.count = n
    }
    private static func copy(_ set: inout InstanceSet, _ slot: Int, _ m: [Float]) {
        let need = (slot + 1) * 16
        if set.matrices.count < need { set.matrices += [Float](repeating: 0, count: need - set.matrices.count) }
        set.matrices.replaceSubrange(slot * 16..<need, with: m)
    }

    private func catchCops() {
        if taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.8 { return }
        for cop in Array(traffic.policeCars) {
            if !cop.spooked || cop.crashed { continue }
            // One the boxing glove got to first counts, and is in the air already.
            if !cop.gloved {
                if !touching(taxi, cop, BITE_SLACK) || !bite(cop) { continue }
            } else if !robbery.beat(cop) { continue }
            let pay = SPOOK_PAY[min(state.caught, SPOOK_PAY.count - 1)]
            state.caught += 1
            onCatch(pay)
        }
    }

    func update(_ dt: Double) {
        hunt(dt)
        // Light for the pill while it floats, and off the taxi while the police are scared of it.
        let left = robbery.state.active ? robbery.state.spook : 0
        fx.update(dt, state.orb.map { SpookFx.Pill(x: $0.x, y: height, z: $0.z, grown: grown) }, left > 2 ? 1 : left > 0 ? 0.35 : 0)
    }
    private func hunt(_ dt: Double) {
        let chase = robbery.state
        if !chase.active || !chase.heatChase {
            // What is already in the air is left to finish.
            if state.orb != nil || state.taken { clear() }
            return
        }
        if chase.spook > 0 { catchCops() }
        dress(dt)
        if state.taken || !chase.alarmed || !chase.spotted { return }
        guard let orb = state.orb else {
            // Ahead of the taxi with `-spook here`, for a still.
            put(UserDefaults.standard.string(forKey: "spook") == "here"
                ? XZ(x: taxi.x + cos(taxi.yaw) * 10, z: taxi.z - sin(taxi.yaw) * 10) : pick())
            return
        }
        breathe(dt)
        let d = jsHypot(taxi.x - orb.x, taxi.z - orb.z)
        if d < ORB_REACH && !taxi.crashed && !taxi.staged && airborneHeight(taxi) < 1.5 { take() }
    }
    func reset() {
        clear()
        fx.reset()
    }
    private func clear() {
        put(nil)
        gulps = []
        shells.count = 0
        faces.count = 0
        bodies.count = 0
        state.taken = false
        state.caught = 0
    }

    // MARK: drawing

    static let pools = ["spook-shells", "spook-faces", "spook-gulp"]
    private var nodes: (group: KitNode, core: KitNode?, glow: KitNode?, stars: [KitNode])? = nil
    private var looked = false
    func pose(kit: Kit) {
        if !looked {
            looked = true
            if let group = kit.node("spook-orb") {
                // The web's stars are one instanced mesh; the fender's glint is the same star on a quad of its own.
                kit.node("spook-orb-stars")?.visible = false
                let star = kit.node("taxi-glint-0")
                nodes = (group, kit.node("spook-orb-core"), kit.node("spook-orb-glow"), (0..<4).compactMap { _ in star.map { kit.clone($0) } })
            }
            // Baked hidden, as every empty pool is.
            let lost = (Spook.pools + SpookFx.pools).filter { kit.node($0) == nil } + (nodes == nil ? ["spook-orb"] : [])
            if !lost.isEmpty { print("[native] spook: the kit lacks \(lost): graft it") }
            for name in Spook.pools + SpookFx.pools { kit.node(name)?.visible = true }
        }
        guard let nodes else { return }
        nodes.group.visible = state.orb != nil
        for s in nodes.stars { s.visible = false }
        guard let orb = state.orb else { return }
        let g = Float(grown)
        nodes.group.position = SIMD3(Float(orb.x), 0, Float(orb.z))
        nodes.group.setScale(grown)
        nodes.core?.position = SIMD3(0, Float(height), 0)
        nodes.core?.setScale(breath)
        nodes.glow?.setScale(breath * breath)
        for (n, s) in zip(nodes.stars, stars.stars) where s.scale > 0 {
            n.visible = true
            n.position = SIMD3(Float(orb.x), 0, Float(orb.z)) + f3(s.position) * g
            n.quaternion = fq(s.quaternion)
            n.setScale(s.scale * grown)
            n.shade = 268435456           // Renderer.GLINT, as Glint.swift
            n.params[0] = SIMD4(1, 0.9046611743890203, 0.6724431569510133, 1)
        }
    }
    func instances() -> [String: InstanceSet] {
        var out = fx.instances()
        out["spook-shells"] = shells
        out["spook-faces"] = faces
        out["spook-gulp"] = bodies
        return out
    }
}
