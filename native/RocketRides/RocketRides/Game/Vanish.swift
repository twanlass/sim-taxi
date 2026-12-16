import Foundation
import simd

// game/vanish.js: the shrink-and-fade a crushed car's shell goes out on, under its fireball.
// (`warmWreckOf` is a web shader warm-up and has no native counterpart: pipelines are prebuilt.)

private let VANISH_TIME = 0.34
private let VANISH_UP = CV3(0, 1, 0)

final class Vanish {
    final class Entry {
        let object: CrNode
        let base: CV3
        // Where and how it was pointing on the frame it was handed over. Every frame is
        // `from + drift * carryTravel(age)` off these rather than an accumulation.
        let from: CV3
        let pose: CQ
        let driftX: Double, driftZ: Double, spin: Double
        var age = 0.0, t = 0.0
        let duration: Double
        init(_ object: CrNode, _ duration: Double, _ driftX: Double, _ driftZ: Double, _ spin: Double) {
            self.object = object; base = object.scale; from = object.position; pose = object.quaternion
            self.driftX = driftX; self.driftZ = driftZ; self.spin = spin; self.duration = duration
        }
    }
    private(set) var entries: [Entry] = []

    /// The web switches every visible material under the shell to FADED_SHELL
    /// (`transparent: true, depthWrite: false`) here and then writes `material.opacity` each
    /// frame; `object.opacity` carries that value, which `CrashWire.fadingShells` hands on as the
    /// car's instance alpha. APPROX: the renderer dissolves an opaque pool rather than blending it.
    func take(_ object: CrNode?, duration: Double = VANISH_TIME, driftX: Double = 0, driftZ: Double = 0, spin: Double = 0) {
        guard let object else { return }
        entries.append(Entry(object, duration, driftX, driftZ, spin))
    }
    func update(_ dt: Double) {
        var k = entries.count - 1
        while k >= 0 {
            let entry = entries[k]
            entry.age += dt
            entry.t = min(1, entry.t + dt / entry.duration)
            if entry.driftX != 0 || entry.driftZ != 0 || entry.spin != 0 {
                let drift = crashCarryTravel(entry.age)
                entry.object.position = CV3(entry.from.x + entry.driftX * drift, entry.from.y, entry.from.z + entry.driftZ * drift)
                if entry.spin != 0 {
                    entry.object.quaternion = multiplyQuaternions(axisAngle(VANISH_UP, entry.spin * drift), entry.pose)
                }
            }
            let shrink = 1 - entry.t * entry.t
            let fade = (1 - entry.t) * (1 - entry.t)
            entry.object.scale = CV3(entry.base.x * shrink, entry.base.y * shrink, entry.base.z * shrink)
            entry.object.opacity = fade
            if entry.t >= 1 {
                entry.object.visible = false
                entries.remove(at: k)
            }
            k -= 1
        }
    }
    func pending() -> Int { entries.count }
}
