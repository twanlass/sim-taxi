import Foundation
import simd

// The fez (shop part `fez`): geometry/fez.js, the tassel and the curve it hangs along, and game/fez.js, what swings
// it. The hat is one of the shop's hats. Like PartsRig.swift there is no kit in here, so tools/partstrace builds it and
// traces it against the web's. PartsMesh.swift hands the renderer the bent tassel.

/// Radians round from where it hangs standing still, radians out from straight down, and how far its end is left behind.
struct TasselPose { var yaw = 0.0, lift = TASSEL.least, trail = 0.0 }

/// geometry/rooftoys.js `FEZ`, and geometry/fez.js `TASSEL`, `TASSEL_REST` and `TASSEL_IN`.
private enum FEZ { static let top = 0.45, high = 0.86 }
enum TASSEL { static let length = 1.2, hang = 0.66, rest = 2.2, least = 0.34 }

/// `tasselGeometry`'s bend, off the kit's straight one.
func tasselStrap(_ positions: [Float], _ normals: [Float]) -> Flexible {
    Flexible(positions: positions, normals: normals,
             along: { max(0, min(1, Double(positions[$0 * 3]) / TASSEL.length)) }, mid: { $0 * TASSEL.length })
}

/// `tasselCurve`: off the hat's own foot. `way` -1 for a hat facing the back of the car, on the ejector seat.
func tasselCurve(_ p: TasselPose, way: Double) -> FlexCurve {
    let round = TASSEL.rest + p.yaw + (way < 0 ? Double.pi : 0)
    let x = cos(round), z = sin(round)
    let edge = FEZ.top + 0.09
    let reach = edge + sin(p.lift) * TASSEL.hang
    let end = FEZ.high - cos(p.lift) * TASSEL.hang
    // The end comes in steeper than the whole leans, so it droops.
    let droop = p.lift * 0.8
    let pull = TASSEL.hang * 0.75
    let near = reach - sin(droop) * pull
    let late = p.trail * 0.3
    return FlexCurve(a: V3(0, FEZ.high + 0.05, 0),
                     b: V3(x * edge * 0.9, FEZ.high + 0.21 + 0.08 * sin(p.lift), z * edge * 0.9),
                     c: V3(x * near - z * late, end + cos(droop) * pull, z * near + x * late),
                     d: V3(x * reach - z * p.trail, end, z * reach + x * p.trail),
                     across: V3(-z, 0, x))
}

/// `fezIdle`: standing about, `clock` seconds in and `since` seconds after it was dropped on.
func fezIdle(_ clock: Double, since: Double = .infinity) -> TasselPose {
    // Flung up while it falls, then down and once round the edge as it lands.
    let t = min(since, 9)
    let left = since < 0 ? 1 : exp(-3.2 * t)
    let swing = since < 0 ? 1 : exp(-4 * t) * abs(cos(9 * t))
    return TasselPose(yaw: -2.6 * left + 0.09 * sin(clock * 1.5),
                      lift: TASSEL.least + 1.7 * swing + 0.03 + 0.03 * sin(clock * 2.1),
                      trail: 0.04 * sin(clock * 1.5 - 0.8))
}

/// game/fez.js `createFez`: out behind at speed, round to the outside of a turn, up off jumps. It does nothing else.
final class Fez {
    private let taxi: Car
    private let fitted: () -> Bool
    private let pose: (TasselPose) -> Void
    private let forces: CarForces
    private let yaw = PartSpring(k: 70, c: 6)
    private let lift = PartSpring(k: 90, c: 6.5, min: 0, max: 2)
    private var clock = 0.0

    /// - height: the drawn taxi's y, for the kerbs and landings.
    init(taxi: Car, height: @escaping () -> Double, fitted: @escaping () -> Bool, pose: @escaping (TasselPose) -> Void) {
        self.taxi = taxi; self.fitted = fitted; self.pose = pose
        forces = CarForces(taxi, height: height)
    }

    func update(_ dt: Double) {
        if !fitted() || !(dt > 0) { return }
        clock += dt
        forces.update(dt)
        let (along, side, jolt) = (forces.along, forces.side, forces.jolt)
        let gust = max(0, min(1, (abs(taxi.v) - 2) / 20))
        let wind = taxi.crashed ? 0 : gust * gust * (3 - 2 * gust)
        let air = airborneHeight(taxi) > 0.25 ? 1.0 : 0
        // What pulls it, flat: its own way of hanging, the wind, and the car being driven out from under it.
        let x = 0.3 * cos(TASSEL.rest) - wind - along * 0.035
        let z = 0.3 * sin(TASSEL.rest) * (1 - wind) + side * 0.05
        // The short way round from where it is.
        let off = atan2(z, x) - TASSEL.rest - yaw.x
        let to = yaw.x + atan2(sin(off), cos(off))
        yaw.step(to + 0.16 * wind * sin(clock * 11), dt)
        lift.v += abs(jolt) * 0.9
        let pulled = 0.48 * wind + 0.012 * hypot(along, side) + 0.8 * air
        lift.step(pulled + 0.13 * wind * sin(clock * 19), dt)
        pose(TasselPose(yaw: yaw.x, lift: TASSEL.least + lift.x, trail: max(-0.3, min(0.3, -yaw.v * 0.05))))
    }

    func reset() { forces.reset(); yaw.reset(); lift.reset() }
}
