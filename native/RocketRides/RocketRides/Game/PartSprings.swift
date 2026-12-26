import Foundation

// game/partsprings.js: what makes a part bolted to the taxi look alive: how hard the car is being
// pushed about, and a loose spring for each way a part can move on it. Render only.

private func wrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }

/// A damped spring: `k` 1/s², `c` 1/s. Stepped in slices, so a slow frame stays stable.
final class PartSpring {
    var x = 0.0, v = 0.0, k: Double
    private let c: Double, lo: Double, hi: Double
    init(k: Double, c: Double, min lo: Double = -.infinity, max hi: Double = .infinity) {
        self.k = k; self.c = c; self.lo = lo; self.hi = hi
    }
    @discardableResult func step(_ to: Double, _ dt: Double) -> Double {
        let n = max(1, Int((dt / (1.0 / 120)).rounded(.up)))
        let h = dt / Double(n)
        for _ in 0..<n {
            v += ((to - x) * k - v * c) * h
            x += v * h
            // Off its stop with a little of what it hit it at, or it sticks there looking glued.
            if x < lo { x = lo; v = abs(v) * 0.3 }
            if x > hi { x = hi; v = -abs(v) * 0.3 }
        }
        return x
    }
    func reset() { x = 0; v = 0 }
}

/// The taxi's push on what it carries, off its own numbers: `along` u/s² (+ speeding up), `side`
/// u/s² (+ turning left), and `jolt`, u/s of sudden vertical speed this frame (kerbs, landings).
/// `height` is the drawn taxi's y (`group.position.y`).
final class CarForces {
    private(set) var along = 0.0, side = 0.0, jolt = 0.0
    private let taxi: Car
    private let height: () -> Double
    private var v: Double, yaw: Double, y: Double, vy = 0.0
    init(_ taxi: Car, height: @escaping () -> Double) {
        self.taxi = taxi; self.height = height
        v = taxi.v; yaw = taxi.yaw; y = height()
    }
    func update(_ dt: Double) {
        if !(dt > 0) { return }
        let ease = 1 - exp(-dt * 18)
        along += (clamp((taxi.v - v) / dt, -45, 45) - along) * ease
        side += (clamp(taxi.v * wrap(taxi.yaw - yaw) / dt, -45, 45) - side) * ease
        let now = height()
        let up = (now - y) / dt
        jolt = clamp(up - vy, -6, 6)
        v = taxi.v
        yaw = taxi.yaw
        y = now
        vy = up
    }
    func reset() { v = taxi.v; yaw = taxi.yaw; y = height(); vy = 0; along = 0; side = 0; jolt = 0 }
}
