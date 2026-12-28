import Foundation
import simd

// sim/police.js, without its meshes: the cruiser skin a traffic car wears. Where it stands, how
// much of it is drawn, what its light bar and its two lamps are doing.

let SPOT_RANGE = 20.0
/// Running a fake siren the taxi is spotted from this many times as far, and a cop that has seen it loses it at this rate.
let FAKE_SPOT = 2.0
let FURY = 0.5
let FADE_TIME = 0.8
let LOOSE_ACCEL = 4.0
let LOOSE_SPEED = SPEED
let PATROL_LAMP = 70.0

final class Police {
    struct Loose { var dx: Double, dz: Double, v: Double, edge: Double; var done = false }
    final class State {
        var active = false
        var cop: Car? = nil
        var lit = false
        var chasing = false
        var bar = "off"
        var flash = 0.0
        var fade = 1.0
        var fading = 0.0
        var loose: Loose? = nil
    }
    let state = State()
    let lamps: Bool, patrolLights: Bool
    // The group's transform and what the JS sets on its meshes.
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    var wheelAngle = 0.0
    var shellVisible = false
    var opacity = 1.0
    var castShadow = true
    var redVisible = true, blueVisible = true
    var redLamp = 0.0, blueLamp = 0.0

    init(lamps: Bool = true, patrolLights: Bool = false) { self.lamps = lamps; self.patrolLights = patrolLights }

    private func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        position = pos
        quaternion = quat
        wheelAngle = car.wheelAngle
    }
    func wear(_ car: Car, _ traffic: Traffic, fade: Bool = true) {
        state.loose = nil
        state.cop = car
        state.active = true
        traffic.wearSkin(car, { [unowned self] p, q, c in self.skin(p, q, c) }, self)
        position = SIMD3(car.x, position.y, car.z)
        shellVisible = true
        if fade { fadeIn() } else {
            state.fade = 1
            state.fading = 0
        }
    }
    func fadeIn() { state.fade = 0; state.fading = 1 }
    func fadeOut() { state.fading = -1 }
    func release(_ d: Int, _ edge: Double) {
        let v = state.cop != nil ? max(0, state.cop!.v) : LOOSE_SPEED
        state.cop?.skin = nil
        state.cop = nil
        state.fading = 0
        wheelAngle = 0
        let dx: Double = d == 0 ? 1 : d == 2 ? -1 : 0
        let dz: Double = d == 1 ? 1 : d == 3 ? -1 : 0
        state.loose = Loose(dx: dx, dz: dz, v: v, edge: edge)
    }
    func setBar(_ mode: String) { state.bar = mode }
    func shed() {
        state.cop?.skin = nil
        state.cop = nil
        state.bar = "off"
        state.active = false
        state.lit = false
        state.chasing = false
        state.fade = 1
        state.fading = 0
        state.loose = nil
        shellVisible = false
        redLamp = 0
        blueLamp = 0
    }
    func update(_ dt: Double) {
        state.flash += dt
        if let cop = state.cop, !cop.police || (cop.crashed && !cop.flat) { shed() }
        // Flat under the monster wheels: the same, and it is back once the car is up.
        let flat = state.cop?.flat ?? false
        if state.cop != nil { shellVisible = !flat }
        if state.loose != nil && !state.loose!.done {
            state.loose!.v = min(LOOSE_SPEED, state.loose!.v + LOOSE_ACCEL * dt)
            let loose = state.loose!
            position.x += loose.dx * loose.v * dt
            position.z += loose.dz * loose.v * dt
            let along = loose.dx != 0 ? position.x * loose.dx : position.z * loose.dz
            if state.fading == 0 && state.fade > 0 && along >= loose.edge { fadeOut() }
        }
        if state.fading != 0 {
            state.fade = max(0, min(1, state.fade + state.fading * dt / FADE_TIME))
            if state.fade == 1 || state.fade == 0 { state.fading = 0 }
            if state.loose != nil && state.fade == 0 { state.loose!.done = true }
        }
        opacity = state.fade
        state.cop?.skinLamps = state.fade
        castShadow = state.fade >= 0.5
        let shown = flat || (state.bar == "patrol" && !patrolLights) ? "off" : state.bar
        state.lit = (state.cop != nil || state.loose != nil) && shown != "off"
        state.chasing = state.lit && state.bar == "strobe"
        if !state.lit || state.fade < 0.5 {
            redVisible = false
            blueVisible = false
            redLamp = 0
            blueLamp = 0
            return
        }
        if !state.chasing {
            let red = patrolSwing(state.flash)
            redVisible = red >= 0.5
            blueVisible = red < 0.5
            if lamps {
                redLamp = PATROL_LAMP * red * red * state.fade
                blueLamp = PATROL_LAMP * (1 - red) * (1 - red) * state.fade
            }
            return
        }
        let on = sirenOn(state.flash, true)
        redVisible = on
        blueVisible = !on
        if lamps {
            redLamp = on ? 130 : 14
            blueLamp = on ? 14 : 130
        }
    }
}
