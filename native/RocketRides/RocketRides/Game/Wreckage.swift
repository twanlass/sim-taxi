import Foundation
import simd

// game/wreckage.js: the wrecks left on the road. A shell handed over on the impact frame slides
// on the carry curve, turns, crumples (shorter, wider, lower, leaning on one side and nose-down),
// scorches toward `wreckChar` and smoulders. Everything is a closed form of the shell's age off
// the pose it was handed over in, so the replay can `seek` it to any moment either side of the hit.

private let SETTLE_TIME = 0.7
private let CRUMPLE_LEN = 0.86
private let CRUMPLE_WIDE = 1.07
private let CRUMPLE_LOW = 0.9
private let CRUMPLE_LEAN = 0.13
private let CRUMPLE_NOSE = 0.06
private let SCORCH_TIME = 1.4
private let SCORCH_KEEP = 0.68
private let SCORCH_MIX = 0.18
private let SMOULDER_EVERY = 0.3
private let SMOULDER_TIME = 6.5
private let SMOULDER_Y = 1.1
private let WRECK_UP = CV3(0, 1, 0)

final class Wreckage {
    struct Options {
        var driftX = 0.0      // u/s along world x, spent against CARRY_DRAG
        var driftZ = 0.0      // u/s along world z
        var spin = 0.0        // rad/s about world y, on the same curve
        var lean = 1.0        // sign of the roll it settles at; 0 leaves it level, still nose-down
        // The body's own footprint in sim units, for the lift. A truck is not a car and its extra
        // 2.2 of length is 6cm of sagitta at the settle pitch, which is a wheel's worth.
        var len = CAR_LEN
        var width = CAR_W
        // Whether the shell exists before the impact, for `seek()`. The taxi's shell is the taxi's
        // own group; a struck ambient car's is a copy made on the impact frame.
        var hideBefore = false
    }
    final class Entry {
        let object: CrNode
        /// The base colour of each distinct visible material under the shell (the web's
        /// `materials` map), and what `pose` last made of it.
        let materials: [CV3]
        var colors: [CV3]
        let base: CV3
        // Half-extents as *drawn*: the shell carries its own scale (TAXI_SCALE on the taxi).
        let halfLen: Double, halfWidth: Double
        let from: CV3
        let pose: CQ
        let driftX: Double, driftZ: Double, spin: Double, lean: Double
        let hideBefore: Bool
        var age = 0.0
        var nextPuff = SMOULDER_EVERY * 0.4   // the first one lands while the fire is still up
        /// The scorch as the two numbers it is made of: `colour = base * keep`, then lerped
        /// `mix` of the way to `wreckChar`. For a renderer that tints a node rather than a material.
        var keep = 1.0, mix = 0.0
        init(_ object: CrNode, _ o: Options, _ materials: [CV3]) {
            self.object = object
            self.materials = materials
            colors = materials
            base = object.scale
            halfLen = o.len / 2 * abs(object.scale.x)
            halfWidth = o.width / 2 * abs(object.scale.z)
            from = object.position
            pose = object.quaternion
            driftX = o.driftX; driftZ = o.driftZ; spin = o.spin
            lean = CM.sign(o.lean)
            hideBefore = o.hideBefore
        }
    }
    private let smoke: ((Double, Double, Double) -> Void)?
    private let soot = CrashPalette.wreckChar
    private(set) var entries: [Entry] = []

    /// main.js L3030: `smoke: (x, y, z) => dust.add(x, z, taxi.yaw, 0.5, 0.45, PALETTE.wreckSmoke, y)`.
    init(smoke: ((Double, Double, Double) -> Void)? = nil) { self.smoke = smoke }

    /// `materials`: the base colours of the shell's distinct materials, in traverse order.
    func take(_ object: CrNode?, _ options: Options = Options(), materials: [CV3] = []) {
        guard let object else { return }
        entries.append(Entry(object, options, materials))
    }
    func update(_ dt: Double) {
        for entry in entries {
            entry.age += dt
            pose(entry, entry.age)
            let object = entry.object
            if let smoke, entry.age < SMOULDER_TIME {
                while entry.age >= entry.nextPuff {
                    entry.nextPuff += SMOULDER_EVERY
                    smoke(object.position.x, object.position.y + SMOULDER_Y, object.position.z)
                }
            }
        }
    }
    /// Pose every wreck at `age` seconds after its impact (nil: where it really is). Negative is
    /// before the hit: paint restored, and a shell that did not exist yet hidden.
    func seek(_ age: Double? = nil) {
        for entry in entries {
            let at = age ?? entry.age
            if at < 0 {
                entry.colors = entry.materials
                entry.keep = 1; entry.mix = 0
                entry.object.tint = CV3(1, 1, 1)
                if entry.hideBefore { entry.object.visible = false }
                continue
            }
            entry.object.visible = true
            pose(entry, at)
        }
    }
    private func pose(_ entry: Entry, _ age: Double) {
        let object = entry.object
        let t = min(1, age / SETTLE_TIME)
        let ease = 1 - pow(1 - t, 3)
        let roll = CRUMPLE_LEAN * entry.lean * ease
        let nose = -CRUMPLE_NOSE * ease
        let len = 1 + (CRUMPLE_LEN - 1) * ease
        let wide = 1 + (CRUMPLE_WIDE - 1) * ease
        let low = 1 + (CRUMPLE_LOW - 1) * ease
        let lift = abs(sin(roll)) * entry.halfWidth * wide + abs(sin(nose)) * entry.halfLen * len
        let travel = crashCarryTravel(age)
        object.position = CV3(entry.from.x + entry.driftX * travel, entry.from.y + lift, entry.from.z + entry.driftZ * travel)
        object.quaternion = entry.pose
        if entry.spin != 0 { object.quaternion = multiplyQuaternions(axisAngle(WRECK_UP, entry.spin * travel), object.quaternion) }
        if roll != 0 || nose != 0 {
            object.quaternion = multiplyQuaternions(object.quaternion, CM.quatFromEuler(roll, 0, nose, "YXZ"))
        }
        object.scale = CV3(entry.base.x * len, entry.base.y * low, entry.base.z * wide)
        let burn = min(1, age / SCORCH_TIME)
        let keep = 1 + (SCORCH_KEEP - 1) * burn
        entry.keep = keep
        entry.mix = SCORCH_MIX * burn
        for k in entry.materials.indices {
            entry.colors[k] = CM.lerp(entry.materials[k] * keep, soot, SCORCH_MIX * burn)
        }
        // The web writes each shell material's `color` (entry.colors, in the order of
        // entry.materials). A node-level tint can only multiply, so it carries the `keep` share and
        // `entry.mix` the way toward wreckChar (#3A322C, at most 0.18): CrashWire hands both on
        // (`KitNode.toward` on the taxi, `writeWreckShell(mix:)` on a struck car).
        object.tint = CV3(repeating: keep)
    }
    func pending() -> Int { entries.count }
    /// Hand one shell back and leave the rest lying: a wrecked taxi with an extra life in it (Game/ExtraLife.swift).
    func release(_ object: CrNode) {
        guard let at = entries.firstIndex(where: { $0.object === object }) else { return }
        let entry = entries.remove(at: at)
        entry.colors = entry.materials
        object.tint = CV3(1, 1, 1)
        object.scale = entry.base
        object.visible = true
    }
    /// A new run: paint and scale restored, the shells handed back for the caller to remove.
    @discardableResult func clear() -> [CrNode] {
        var objects: [CrNode] = []
        for entry in entries {
            entry.colors = entry.materials
            entry.object.tint = CV3(1, 1, 1)
            entry.object.scale = entry.base
            entry.object.visible = true
            objects.append(entry.object)
        }
        entries.removeAll()
        return objects
    }
}
