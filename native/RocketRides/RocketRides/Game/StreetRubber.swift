import Foundation
import simd

// main.js `copRubber`, `raceRubber` and `raceBurnout` (L8224-8340): the rubber and the smoke other
// cars lay, ticked after the taxi's own (`layRubber`, `kickDust`) and the two plumes. The sounds that
// go with them are Audio/GameSound.swift's (`copRubber`'s squeal, the burnout's); this is what they
// leave on the road and the taxi's squat. The pools are handed in as closures, so the Mac trace
// (tools/storytrace) can record what is laid.

/// `COP_REAR`: `wheelAnchors(CAR_LEN, CAR_W).find((w) => !w.front && w.z > 0)` (geometry/wheels.js:
/// x = -len * 0.3, z = width / 2 + WHEEL_PROUD 0.11 - WHEEL_W 0.52 / 2).
let COP_REAR = (x: -CAR_LEN * 0.3, z: CAR_W / 2 + 0.11 - 0.52 / 2)

final class StreetRubber {
    // The burnout on the line: the pill down through the count with the taxi held. The plume is
    // already burning (Loco Mode is on); this is the smoke off the back tyres, the rubber under them,
    // and the body squatting and shivering on its springs. `?raceburnout=classic` is not ported.
    static let BURNOUT_PUFF_EVERY = 0.07
    static let BURNOUT_PUFF_SCALE = 1.35
    static let BURNOUT_RUBBER_EVERY = 0.3
    static let BURNOUT_SQUAT = 0.035
    static let BURNOUT_SHIVER = 0.018

    /// A mark on the road (`skids.add(x, z, yaw)`).
    var skid: (Double, Double, Double) -> Void = { _, _, _ in }
    /// A puff off the dust pool (`dust.add(x, z, yaw, scale, spread)`).
    var puff: (Double, Double, Double, Double, Double) -> Void = { _, _, _, _, _ in }
    /// The taxi's rear pair (`stampRearRubber`).
    var rearRubber: (Car) -> Void = { _ in }
    /// geometry/taxi.js's rear axle (`TAXI_REAR_AXLE_BACK`, `TAXI_REAR_TRACK`), from the bake.
    var rearAxleBack = 1.2, rearTrack = 1.04

    /// The loser of a street race, skidding in beside the winner (the race's 'skid' event to its
    /// 'decided' or 'void', and the run's reset).
    var raceSkid: Car? = nil
    private var raceSkidAt = -Double.infinity
    /// The web's WeakMap, kept whole: a run holds a handful of police cars.
    private var copSkidAt: [ObjectIdentifier: Double] = [:]
    private struct Burnout { var on = false, t = 0.0, puff = 0.0, rubber = 0.0 }
    private var burnout = Burnout()

    /// main.js L8903-8904 (`resetRun`).
    func reset() {
        raceSkid = nil
        raceSkidAt = -.infinity
    }

    /// `copRubber`: a police car that slides (`copLaysRubber`) lays a pair off its back wheels every
    /// 0.42 units it travels.
    func copRubber(_ policeCars: [Car]) {
        for car in policeCars {
            let id = ObjectIdentifier(car)
            if !copLaysRubber(car) { copSkidAt[id] = car.travelled; continue }
            if car.travelled - (copSkidAt[id] ?? -.infinity) < 0.42 { continue }
            copSkidAt[id] = car.travelled
            let fx = cos(car.yaw)
            let fz = -sin(car.yaw)
            let rx = sin(car.yaw)
            let rz = cos(car.yaw)
            for side in [-1.0, 1.0] {
                skid(car.x + fx * COP_REAR.x + rx * side * COP_REAR.z,
                     car.z + fz * COP_REAR.x + rz * side * COP_REAR.z, car.yaw)
            }
        }
    }

    /// `raceRubber`: the cop's stamp off the race loser's two back wheels, scaled up for the taxi,
    /// whose drawn body is TAXI_SCALE longer.
    func raceRubber() {
        guard let car = raceSkid, car.v >= 0.5 else { raceSkidAt = -.infinity; return }
        if car.travelled - raceSkidAt < 0.42 { return }
        raceSkidAt = car.travelled
        let k = car.isTaxi ? TAXI_SCALE : 1
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        for side in [-1.0, 1.0] {
            skid(car.x + (fx * COP_REAR.x + rx * side * COP_REAR.z) * k,
                 car.z + (fz * COP_REAR.x + rz * side * COP_REAR.z) * k, car.yaw)
        }
    }

    /// `raceBurnout`: `on` is `race.burningOut() && !fares.state.gameOver`. The squeal every
    /// BURNOUT_SQUEAL_EVERY is the sound's (GameSound.swift).
    func raceBurnout(_ dt: Double, _ car: Car, _ on: Bool) {
        if !on {
            if burnout.on {
                burnout.on = false
                car.joltRoll = 0
                car.joltPitch = 0
            }
            return
        }
        if !burnout.on { burnout = Burnout(on: true) }
        burnout.t += dt
        // Eased in over a fifth of a second, so it winds up rather than switching on.
        let k = min(1, burnout.t / 0.2)
        car.joltPitch = k * (StreetRubber.BURNOUT_SQUAT + StreetRubber.BURNOUT_SHIVER * sin(burnout.t * 47))
        car.joltRoll = k * StreetRubber.BURNOUT_SHIVER * sin(burnout.t * 59 + 1.3)

        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let rx = sin(car.yaw)
        let rz = cos(car.yaw)
        burnout.puff -= dt
        if burnout.puff <= 0 {
            burnout.puff += StreetRubber.BURNOUT_PUFF_EVERY
            for side in [-1.0, 1.0] {
                puff(car.x - fx * rearAxleBack + rx * side * rearTrack,
                     car.z - fz * rearAxleBack + rz * side * rearTrack,
                     car.yaw, StreetRubber.BURNOUT_PUFF_SCALE, 0.45)
            }
        }
        burnout.rubber -= dt
        if burnout.rubber <= 0 {
            burnout.rubber += StreetRubber.BURNOUT_RUBBER_EVERY
            rearRubber(car)
        }
    }
}
