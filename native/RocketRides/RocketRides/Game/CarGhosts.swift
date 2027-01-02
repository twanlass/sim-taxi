import Foundation
import simd

// game/carghosts.js: ghost outlines for the ambient traffic nearest the taxi, the instanced
// variant of the per-mesh outline the taxi wears (geometry/ghostoutline.js owns the stencil recipe;
// the renderer draws `stencil` 1 as a stamp and 2 as a rim, Renderer.swift `ghostMask`/`ghostRim`).
//
// Why it exists (the web's note, short): in Loco Mode the taxi runs at 2.2x through junctions it has
// flipped green, and the one moment a car hidden behind a tower matters is the one moment the player
// cannot see it. It runs whether or not the taxi is boosting: a warning that only appeared once the
// collision test was armed would only confirm a decision already made.
//
// Nothing here drives a car or recomposes a transform: the traffic's own pools have every matrix of
// this frame by the time this runs (after `traffic.update`, the collisions and the cruisers), so a
// pool copies those matrices straight back out, as `wreckShell` does.
//
// The kit holds one mask mesh per opaque part a class draws and one rim per class, each baked from
// the web's pool (`carGhostBodyMask`, `carGhostWheelMask`, `carGhostRim`; `truckGhost*` with the cab
// and box merged into one inflated hull; `convertibleGhost*` with the interior masked too;
// `westfaliaGhost*`). The rim hull is inflated in the bake; the per-instance colour is
// PALETTE.carBodyGhost at the car's paint, and the per-instance alpha (`aAlpha`) carries the
// envelope times each ghost's own distance fade.
//
// Skins (a vehicle drawn as meshes of its own: the racer, the fire engine, the garbage truck, the
// plow) wear a per-mesh outline (`outlineVehicle`), whose strength this sets on the same rules,
// outside the cap: `skinAlpha` by the skin's root, which `pose(kit:)` writes onto the group's
// `ghostMask`/`ghostRim` nodes. **One difference from the web**: the patrol cruiser, a skin there, is
// drawn in the traffic's own pools here (GameStory.swift `writeAmbient` at its slot), so its
// outline is traced from the car pool, in PALETTE.policeGhost, with the skin's alpha and outside the
// pool's cap where the slots allow. Its wheels share the body's hull (the web rims them at
// WHEEL_RIM), and the siren housing is not masked. A robo-taxi's outline shows at any
// distance, as the web's does.

enum CarGhostK {
    /// GHOST_RADIUS: 2.1 x PITCH, a *time* (1.81 s of fully-lit warning at the boost ceiling) written
    /// as a distance. See carghosts.js for the measurements behind 30 → 42 → 46.
    static let RADIUS = 46.0
    /// MAX_GHOSTS: one cap over every class, set above the 16 a 24-seed x 60 s sweep ever saw in range.
    static let MAX = 18
    /// Seconds to fade the whole set in at run start, or out when the taxi crashes.
    static let FADE = 0.35
    /// FADE_BAND: the outer band of the radius over which a single ghost fades in.
    static let FADE_BAND = 6.0
    /// GHOST_OPACITY: against the taxi's 0.85, so the player's own outline stays the loudest.
    static let OPACITY = 0.62
    /// PALETTE.carBodyGhost (palette.js): one per body colour, lightness lifted to 0.72.
    static let CAR_BODY_GHOST = ["#DA887D", "#71CDD2", "#85A7D4", "#D0CABE", "#80C5A1", "#AC96C7", "#D0C7B4", "#8D9BAD"]
    /// PALETTE.policeGhost.
    static let POLICE_GHOST = "#70C1FF"
}

private func ghostSmoothstep(_ t: Double) -> Double {
    let x = min(1, max(0, t))
    return x * x * (3 - 2 * x)
}

private func linearOf(_ hex: String) -> SIMD3<Double> {
    let c = hexLinear(hex)
    return SIMD3(Double(c.x), Double(c.y), Double(c.z))
}

final class CarGhosts {
    /// One opaque part a class draws: the traffic pool it is read back from, how many instances it
    /// holds per vehicle (`instanceIndex * per + p`) and its pooled mesh's name in the kit.
    struct Part { let source: Mesh; let per: Int; let name: String }

    /// `createPool`: a mask per part, one rim riding `body`.
    final class Pool {
        let body: Mesh
        let parts: [Part]
        let rimName: String
        var masks: [InstanceSet]
        var rim = InstanceSet()
        private var filled = 0
        init(name: String, body: Mesh, parts: [Part]) {
            self.body = body; self.parts = parts; rimName = "\(name)Rim"
            masks = parts.map { _ in InstanceSet() }
            // Seeded white, so the colour exists before the first draw; the alphas start at 0.
            for slot in 0..<CarGhostK.MAX { rim.paint(slot, SIMD3(1, 1, 1)) }
            rim.alphas = [Float](repeating: 0, count: CarGhostK.MAX)
        }
        var full: Bool { filled >= CarGhostK.MAX }

        private static func matrix(_ set: InstanceSet, _ i: Int) -> ArraySlice<Float> {
            let at = i * 16
            if at >= 0 && at + 16 <= set.matrices.count { return set.matrices[at..<(at + 16)] }
            return ArraySlice(repeating: 0, count: 16)
        }
        private static func put(_ set: inout InstanceSet, _ slot: Int, _ m: ArraySlice<Float>) {
            let need = (slot + 1) * 16
            if set.matrices.count < need { set.matrices += [Float](repeating: 0, count: need - set.matrices.count) }
            var k = slot * 16
            for v in m { set.matrices[k] = v; k += 1 }
        }

        /// Take the next free slot and trace `car` into it, at `alpha`, in `tint` (linear).
        func trace(_ car: Car, _ alpha: Double, _ tint: SIMD3<Double>, _ buffers: [InstanceSet]) {
            let slot = filled
            filled += 1
            for (k, part) in parts.enumerated() {
                let source = buffers[part.source.rawValue]
                for p in 0..<part.per {
                    Pool.put(&masks[k], slot * part.per + p, Pool.matrix(source, car.instanceIndex * part.per + p))
                }
            }
            Pool.put(&rim, slot, Pool.matrix(buffers[body.rawValue], car.instanceIndex))
            rim.paint(slot, tint)
            rim.alphas[slot] = Float(alpha)
        }

        /// Publish this frame's slots and hand back how many were claimed.
        @discardableResult func commit() -> Int {
            for k in masks.indices { masks[k].count = filled * parts[k].per }
            rim.count = filled
            let traced = filled
            filled = 0
            return traced
        }

        /// Retire the pool outright.
        func clear() {
            filled = 0
            for k in masks.indices { masks[k].count = 0 }
            rim.count = 0
        }

        func instances(into out: inout [String: InstanceSet]) {
            for (k, part) in parts.enumerated() { out[part.name] = masks[k] }
            out[rimName] = rim
        }
    }

    struct State { var strength = 0.0, active = 0, cars = 0, trucks = 0, skins = 0 }
    private(set) var state = State()

    let carPool: Pool, truckPool: Pool
    /// The rare classics (sim/traffic.js `classicMeshes`), each a car pool of its own.
    let classicPools: [String: Pool]
    private var pools: [Pool] { [carPool, truckPool] + CarGhosts.classicOrder.compactMap { classicPools[$0] } }
    private static let classicOrder = ["convertible", "westfalia", "police"]

    /// The skins' outline strengths, by their root (`car.skinRoot`), every root ever seen: one whose
    /// car has left the road reads 0, as the web's `ghost.set(0)`.
    private(set) var skinAlpha: [ObjectIdentifier: Double] = [:]

    private var near: [(car: Car, dist: Double, pool: Pool)] = []
    private let carTints = CarGhostK.CAR_BODY_GHOST.map(linearOf)
    private let policeTint = linearOf(CarGhostK.POLICE_GHOST)

    init(wheelsPerCar: Int, truckWheelsPerCar: Int) {
        carPool = Pool(name: "carGhost", body: .cars, parts: [
            Part(source: .cars, per: 1, name: "carGhostBodyMask"),
            Part(source: .carWheels, per: wheelsPerCar, name: "carGhostWheelMask"),
        ])
        truckPool = Pool(name: "truckGhost", body: .trucks, parts: [
            Part(source: .trucks, per: 1, name: "truckGhostCabMask"),
            Part(source: .truckBoxes, per: 1, name: "truckGhostBoxMask"),
            Part(source: .truckWheels, per: truckWheelsPerCar, name: "truckGhostWheelMask"),
        ])
        classicPools = [
            "convertible": Pool(name: "convertibleGhost", body: .carConvertible, parts: [
                Part(source: .carConvertible, per: 1, name: "convertibleGhostBodyMask"),
                Part(source: .carWheels, per: wheelsPerCar, name: "convertibleGhostWheelMask"),
                Part(source: .carConvertibleInterior, per: 1, name: "convertibleGhostInteriorMask"),
            ]),
            "westfalia": Pool(name: "westfaliaGhost", body: .carWestfalia, parts: [
                Part(source: .carWestfalia, per: 1, name: "westfaliaGhostBodyMask"),
                Part(source: .carWheels, per: wheelsPerCar, name: "westfaliaGhostWheelMask"),
            ]),
            "police": Pool(name: "policeGhost", body: .carPolice, parts: [
                Part(source: .carPolice, per: 1, name: "policeGhostBodyMask"),
                Part(source: .carPoliceWheels, per: wheelsPerCar, name: "policeGhostWheelMask"),
            ]),
        ]
        near.reserveCapacity(CarGhostK.MAX)
    }

    private func consider(_ car: Car, _ dist: Double, _ pool: Pool) {
        if near.count == CarGhostK.MAX && dist >= near[CarGhostK.MAX - 1].dist { return }
        if near.count < CarGhostK.MAX { near.append((car, dist, pool)) }
        var at = near.count - 1
        while at > 0 && near[at - 1].dist > dist {
            near[at] = near[at - 1]
            at -= 1
        }
        near[at] = (car, dist, pool)
    }

    private func scan(_ vehicles: [Car], _ taxi: Car, _ pool: (Car) -> Pool) {
        let limit = CarGhostK.RADIUS * CarGhostK.RADIUS
        for car in vehicles {
            if car.crashed { continue }
            // The flatbed's box is collapsed, and the truck rim is one hull over cab and box.
            if car.flatbed { continue }
            // A skin's instance is collapsed under it; its outline is the skin's own (below).
            if car.skin != nil { continue }
            let dx = car.x - taxi.x
            let dz = car.z - taxi.z
            let d2 = dx * dx + dz * dz
            if d2 > limit { continue }
            consider(car, d2.squareRoot(), pool(car))
        }
    }

    /// `updateSkins`: every car drawn as a skin, on the same envelope, radius and fade band.
    private func updateSkins(_ envelope: Double, _ traffic: Traffic) -> Int {
        var live = 0
        var now: [ObjectIdentifier: Double] = [:]
        if envelope > 0 {
            let limit = CarGhostK.RADIUS * CarGhostK.RADIUS
            let taxi = traffic.taxi
            for car in traffic.cars {
                guard let root = car.skinRoot, !car.crashed else { continue }
                let id = ObjectIdentifier(root)
                if skinAlpha[id] == nil { skinAlpha[id] = 0 }
                let dx = car.x - taxi.x
                let dz = car.z - taxi.z
                let d2 = dx * dx + dz * dz
                // A robo-taxi's shows at any distance: it is a race, and where they are is the point.
                if d2 > limit && !car.robo { continue }
                let near = car.robo ? 1 : ghostSmoothstep((CarGhostK.RADIUS - d2.squareRoot()) / CarGhostK.FADE_BAND)
                let alpha = ghostSmoothstep(envelope) * CarGhostK.OPACITY * near
                now[id] = alpha
                live += 1
                // The cruiser: drawn in the car pool here, so outlined from it (see the header).
                if root is Police, alpha > 0.002, !car.isTruck, let pool = classicPools["police"], !pool.full {
                    pool.trace(car, alpha, policeTint, traffic.buffers)
                }
            }
        }
        for id in skinAlpha.keys { skinAlpha[id] = now[id] ?? 0 }
        return live
    }

    /// Fare Thieves: no one cab's traffic is worth warning about on a shared screen.
    var off = false

    /// Must run after `traffic.update` (it reads the matrices composed this frame), after the
    /// collisions (a car wrecked this frame is already flagged) and after the cruisers have written
    /// their slots.
    func update(_ dt: Double, _ traffic: Traffic) {
        let taxi = traffic.taxi
        // Not gated on the boost: a warning has to inform the press, not accompany it. Off on a
        // wrecked taxi, and while it is shut in the garage for the opening (`staged`).
        let want = !taxi.crashed && !taxi.staged && !off ? 1.0 : 0.0
        let step = dt / CarGhostK.FADE
        state.strength += jsSign(want - state.strength) * min(abs(want - state.strength), step)

        // Off means gone, not transparent: a mask stamps the stencil whatever its rim's alpha.
        if state.strength <= 0.002 {
            state = State()
            for pool in pools { pool.clear() }
            _ = updateSkins(0, traffic)
            return
        }

        near.removeAll(keepingCapacity: true)
        scan(traffic.ambient, taxi) { [unowned self] car in traffic.modelOf(car).flatMap { self.classicPools[$0] } ?? self.carPool }
        scan(traffic.trucks, taxi) { [unowned self] _ in self.truckPool }

        let fade = ghostSmoothstep(state.strength) * CarGhostK.OPACITY
        for g in near {
            // A truck's cab wears PALETTE.carBody at its own colorIndex, so one paint list does both.
            let tint = carTints[min(max(g.car.colorIndex, 0), carTints.count - 1)]
            g.pool.trace(g.car, fade * ghostSmoothstep((CarGhostK.RADIUS - g.dist) / CarGhostK.FADE_BAND), tint, traffic.buffers)
        }
        // The skins before the commit: the cruiser's outline takes a car-pool slot here.
        let skins = updateSkins(state.strength, traffic)

        state.cars = carPool.commit()
        for name in CarGhosts.classicOrder { state.cars += classicPools[name]?.commit() ?? 0 }
        state.trucks = truckPool.commit()
        state.active = near.count
        state.skins = skins
    }

    /// The pools, by their kit names, for `Game.liveVehicles` (and so the replay's tape, which on the
    /// web records every dynamic instanced mesh, these included).
    func instances() -> [String: InstanceSet] {
        var out: [String: InstanceSet] = [:]
        for pool in pools { pool.instances(into: &out) }
        return out
    }

    /// The skins' outlines onto the kit: every `ghostMask`/`ghostRim` under each group, shown while
    /// its alpha is above 0.002 (`outlineVehicle`'s handle), the rims at that opacity. `groups` pairs
    /// each skin root with its kit group. Run after the owners' and the wrecks' poses: a wreck's
    /// clone strips its outline, and the live car under it is `crashed`, so it reads 0 here too.
    func pose(kit: Kit, groups: [(root: AnyObject, group: KitNode)]) {
        for (root, group) in groups {
            let alpha = skinAlpha[ObjectIdentifier(root)] ?? 0
            let on = alpha > 0.002
            if ghostNodes[group.index] == nil {
                ghostNodes[group.index] = kit.descendants(of: group).filter { $0.name == "ghostMask" || $0.name == "ghostRim" }
            }
            for n in ghostNodes[group.index]! {
                n.visible = on
                if n.name == "ghostRim" { n.materialOpacity = Float(alpha) }
            }
        }
    }
    private var ghostNodes: [Int: [KitNode]] = [:]
}
