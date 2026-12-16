import Foundation
import simd

// game/chopper.js: a helicopter that drops onto the city's one rooftop helipad every couple of
// minutes. Scenery with a flight model of its own: it comes in on a curved base leg, flares, pivots
// onto the pad's line and settles; idles with the rotor spooled down; then lifts, pivots and leaves
// the way it came. The mesh is geometry/helicopter.js's (`helicopter` in the kit); this is its
// state and its pose. The pad (`city.pad`) is baked (tools/ambientstate/chopper.mjs).
//
// `heli.setFade(fade)` sets `material.opacity = fade` on the body and both blades and on the
// beacon's lamp, and `HALO_ALPHA (0.33) * fade` on its halo; `setRotorBlur(blur)` puts
// `DISC_ALPHA (0.05) * blur * fade` on the main disc and `TAIL_DISC_ALPHA (0.1) * blur * fade` on
// the tail disc (`mainDiscOpacity`, `tailDiscOpacity`); `heli.body.castShadow` is `castsShadow`
// (the body only throws a shadow within WASH_H of the pad).

private enum K {
    static let FIRST_WAIT = (26.0, 48.0)
    static let HOLD_AFTER = 12.0            // a held visit (the police helicopter is up) waits at least this long after
    static let WAIT = (95.0, 165.0)
    static let ENTRY_DIST = 108.0
    static let FADE_IN = (78.0, 104.0)
    static let FADE_OUT = (58.0, 92.0)
    static let CRUISE = 23.0
    static let APPROACH_SPEED = 3.0
    static let ACCEL = 6.0
    static let DECEL = 11.0
    static let BRAKE_DIST = 46.0
    static let SETTLE_DIST = 3.0
    static let DESCENT_FAST = 5.0
    static let DESCENT_SLOW = 1.6
    static let SLOW_BAND = 4.0
    static let LIFT_RATE = 3.2
    static let TURN_RATE = 1.05
    static let PIVOT_RATE = 1.5
    static let ROLL_GAIN = 1.05
    static let ROLL_MAX = 0.5
    static let PITCH_CRUISE = -0.2
    static let PITCH_FLARE = 0.26
    static let WOBBLE_ROLL = [(0.055, 1.7, 0.0), (0.028, 2.9, 1.1)]
    static let WOBBLE_PITCH = [(0.035, 1.3, 0.4), (0.018, 2.3, 2.2)]
    static let WOBBLE_YAW = [(0.045, 0.9, 2.0), (0.022, 2.1, 0.6)]
    static let WOBBLE_LIFT = 1.6
    static let APPROACH_SKEW = 0.34
    static let CURVE_OFFSET = 34.0
    static let TURN_START = 52.0
    static let FINAL_DIST = 14.0
    static let IDLE = (6.5, 11.0)
    static let ROTOR_IDLE = 7.0
    static let SPOOL_DOWN = 2.6
    static let SPOOL_UP = 2.2
    static let TAIL_RATIO = 4.6
    static let BLINK_PERIOD = 1.4
    static let BLINK_ON = 0.2
    static let WASH_H = 3.6
    static let WASH_RATE = 9.0
    static let WASH_POWER = 1.0
    static let WASH_BURST = 9
    static let BURST_POWER = 0.5
    static let BURST_START_SIZE = 1.0
    static let SKID_CENTRE = 0.575
    static let LIFT_HANDOVER = 1.25
    // geometry/helicopter.js
    static let DISC_ALPHA = 0.05
    static let TAIL_DISC_ALPHA = 0.1
    static let HALO_ALPHA = 0.33
}
let CHOPPER_CRUISE_ALT = 22.0               // chopper.js CRUISE_ALT
let WEST_MARGIN = 6.0
let ROTOR_FLIGHT = 28.0
/// geometry/helicopter.js: `-(SKID_Y - SKID_H / 2)`, the skids' underside below the group's origin.
let HELI_SKID_DROP = -(-1 - 0.11 / 2)

private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }
private func chopperWrap(_ a: Double) -> Double { atan2(sin(a), cos(a)) }   // chopper.js `wrapAngle`
private func ramp(_ v: Double, _ one: Double, _ zero: Double) -> Double { clamp((v - zero) / (one - zero), 0, 1) }
func chopperHeading(_ yaw: Double) -> XZ { XZ(x: cos(yaw), z: -sin(yaw)) }   // chopper.js `heading`

final class Chopper {
    struct Pad { var x: Double, z: Double, y: Double, r: Double, cw: Double, cd: Double }
    struct State {
        var mode = "away"       // 'away' | 'in' | 'settle' | 'idle' | 'lift' | 'out'
        var visits = 0
        var landings = 0
        var cooldown: Double
        var t = 0.0             // seconds since this visit began
        var x = 0.0, y = 0.0, z = 0.0
        var side = 1.0          // which side the base leg is flown on
        var yaw = 0.0, roll = 0.0, pitch = 0.0
        var speed = 0.0
        var rotor = 0.0         // blade angle, radians
        var rotorRate = 0.0
        var inbound = 0.0       // the heading the leg arrived on
        var departYaw = 0.0
        var idleLeft = 0.0
        var washDebt = 0.0      // fractional puffs owed to the wash, so its rate is dt-independent
        var fade = 0.0
    }
    /// `onWash(x, z, y, yaw, power, count, startSize)`; `startSize` is nil for the single puffs.
    typealias Wash = (Double, Double, Double, Double, Double, Int, Double?) -> Void

    let rng: Rng
    let pad: Pad?
    let onWash: Wash
    /// The far edge the approach must stay clear of (city/westedge.js); -infinity on the small city.
    let westClearX: Double
    private(set) var state: State
    private let PARKED_Y: Double

    // The mesh, as `pose()` leaves it.
    private(set) var visible = false
    private(set) var position = V3(0, 0, 0)
    private(set) var quaternion = identityQ          // rotation.set(roll, yaw, pitch, 'YXZ') with the wobble on
    private(set) var mainHubRotationY = 0.0
    private(set) var tailHubRotationZ = 0.0
    private(set) var blur = 1.0, lit = false, shownFade = 1.0   // what the mesh's setters were last handed
    private(set) var castsShadow = false             // a Mesh's default, until the first pose
    var mainDiscOpacity: Double { K.DISC_ALPHA * blur * shownFade }
    var tailDiscOpacity: Double { K.TAIL_DISC_ALPHA * blur * shownFade }
    var haloOpacity: Double { K.HALO_ALPHA * shownFade }
    var beaconVisible: Bool { lit && shownFade > 0.35 }

    /// `section` is ambient.json's `chopper`. With no pad the helicopter never comes (`update` is a no-op).
    init(rng: Rng, section: AmbientSection, onWash: @escaping Wash = { _, _, _, _, _, _, _ in }) {
        self.rng = rng
        self.onWash = onWash
        state = State(cooldown: rng.range(K.FIRST_WAIT.0, K.FIRST_WAIT.1))
        let p = section["pad"]
        pad = p.exists ? Pad(x: p["x"].num, z: p["z"].num, y: p["y"].num, r: p["r"].num, cw: p["cw"].num, cd: p["cd"].num) : nil
        westClearX = section["WEST_CLEAR_X"].optNum ?? -Double.infinity
        PARKED_Y = (pad?.y ?? 0) + HELI_SKID_DROP
    }

    // Where the group's origin sits when the *skids* are centred on the pad at a heading.
    private func parkTarget(_ yaw: Double) -> XZ {
        let f = chopperHeading(yaw)
        return XZ(x: pad!.x - f.x * K.SKID_CENTRE, z: pad!.z - f.z * K.SKID_CENTRE)
    }
    private func outFromPad() -> Double { jsHypot(state.x - pad!.x, state.z - pad!.z) }

    private func wobble(_ waves: [(Double, Double, Double)], _ lift: Double) -> Double {
        var sum = 0.0
        for (amplitude, rate, phase) in waves { sum += amplitude * sin(state.t * rate + phase) }
        return sum * lift
    }

    private func pose() {
        position = V3(state.x, state.y, state.z)
        // The hover's wobble comes on with height: none on the skids, all of it WOBBLE_LIFT up.
        let lift = clamp((state.y - PARKED_Y) / K.WOBBLE_LIFT, 0, 1)
        let rx = state.roll + wobble(K.WOBBLE_ROLL, lift)
        let ry = state.yaw + wobble(K.WOBBLE_YAW, lift)
        let rz = state.pitch + wobble(K.WOBBLE_PITCH, lift)
        quaternion = quatEuler(rx, ry, rz, "YXZ")
        mainHubRotationY = state.rotor
        tailHubRotationZ = state.rotor * K.TAIL_RATIO
        blur = clamp(state.rotorRate / ROTOR_FLIGHT, 0, 1)
        lit = jsFmod(state.t, K.BLINK_PERIOD) < K.BLINK_ON
        shownFade = state.fade
        castsShadow = state.y - PARKED_Y < K.WASH_H
    }

    private func wash(_ dt: Double) {
        let pad = self.pad!
        let height = state.y - PARKED_Y
        if height > K.WASH_H { state.washDebt = 0; return }
        let strength = 1 - height / K.WASH_H
        state.washDebt += K.WASH_RATE * strength * dt
        while state.washDebt >= 1 {
            state.washDebt -= 1
            let bearing = rng.range(0, Double.pi * 2)
            let reach = pad.r * rng.range(0.55, 1.15)
            // The pool drifts a puff *backwards* from the heading it is handed, so the heading that
            // carries one outward along its own bearing is the one pointing back at the mast.
            onWash(pad.x + cos(bearing) * reach, pad.z + sin(bearing) * reach, pad.y, Double.pi - bearing, K.WASH_POWER * strength, 1, nil)
        }
    }
    private func washBurst() {
        onWash(pad!.x, pad!.z, pad!.y, state.yaw, K.BURST_POWER, K.WASH_BURST, K.BURST_START_SIZE)
    }

    func visit() {
        guard let pad = pad else { return }
        // In along the pad's long axis, from either end, a little off it.
        let alongX = pad.cw >= pad.cd
        let axis = alongX ? 0 : Double.pi / 2
        var inbound = axis + (rng.chance(0.5) ? 0 : Double.pi)
        inbound += rng.jitter(K.APPROACH_SKEW)
        state.side = rng.chance(0.5) ? 1 : -1
        func entry(_ a: Double) -> XZ {
            let f = chopperHeading(a)
            let p = XZ(x: -f.z, z: f.x)
            return XZ(x: pad.x - f.x * K.ENTRY_DIST + p.x * state.side * K.CURVE_OFFSET,
                      z: pad.z - f.z * K.ENTRY_DIST + p.z * state.side * K.CURVE_OFFSET)
        }
        if entry(inbound).x < westClearX + WEST_MARGIN { inbound += Double.pi }
        state.inbound = inbound
        let e = entry(inbound)
        state.x = e.x; state.z = e.z
        state.y = CHOPPER_CRUISE_ALT
        state.yaw = inbound
        state.speed = K.CRUISE
        state.roll = 0
        state.pitch = K.PITCH_CRUISE
        state.rotorRate = ROTOR_FLIGHT
        state.washDebt = 0
        state.t = 0
        state.mode = "in"
        state.visits += 1
        state.fade = 0
        visible = true
        pose()
    }

    @discardableResult
    private func steer(_ want: Double, _ dt: Double) -> Double {
        let turn = clamp(chopperWrap(want - state.yaw), -K.TURN_RATE * dt, K.TURN_RATE * dt)
        state.yaw += turn
        let rate = dt > 0 ? turn / dt : 0
        // Bank into the turn, less as it slows: a hovering helicopter turns flat.
        let authority = ramp(state.speed, K.CRUISE * 0.35, 0)
        let wantRoll = clamp(-rate * K.ROLL_GAIN, -K.ROLL_MAX, K.ROLL_MAX) * authority
        state.roll += (wantRoll - state.roll) * min(1, dt * 3.5)
        return rate
    }
    @discardableResult
    private func pivot(_ want: Double, _ dt: Double) -> Double {
        state.yaw += clamp(chopperWrap(want - state.yaw), -K.PIVOT_RATE * dt, K.PIVOT_RATE * dt)
        state.roll += (0 - state.roll) * min(1, dt * 3.5)
        return abs(chopperWrap(want - state.yaw))
    }

    private func updateIn(_ dt: Double) {
        let pad = self.pad!
        let dist = outFromPad()
        let line = chopperHeading(state.inbound)
        // The base leg: aim beside the pad's line far out, onto it as the pad comes up.
        let across = K.CURVE_OFFSET * ramp(dist, K.TURN_START, K.FINAL_DIST) * state.side
        let aimX = pad.x - line.z * across
        let aimZ = pad.z + line.x * across
        steer(atan2(-(aimZ - state.z), aimX - state.x), dt)
        let want = K.APPROACH_SPEED + (K.CRUISE - K.APPROACH_SPEED) * ramp(dist, K.BRAKE_DIST, K.SETTLE_DIST)
        state.speed += clamp(want - state.speed, -K.DECEL * dt, K.ACCEL * dt)
        let f = chopperHeading(state.yaw)
        state.x += f.x * state.speed * dt
        state.z += f.z * state.speed * dt
        state.y = CHOPPER_CRUISE_ALT
        let fast = ramp(state.speed, K.CRUISE, K.APPROACH_SPEED)
        state.pitch = K.PITCH_FLARE + (K.PITCH_CRUISE - K.PITCH_FLARE) * fast
        state.fade = ramp(dist, K.FADE_IN.0, K.FADE_IN.1)
        if dist < K.SETTLE_DIST && state.speed < K.APPROACH_SPEED * 1.35 { state.mode = "settle" }
    }

    private func updateSettle(_ dt: Double) {
        pivot(state.inbound, dt)
        let park = parkTarget(state.yaw)
        state.x += (park.x - state.x) * min(1, dt * 1.6)
        state.z += (park.z - state.z) * min(1, dt * 1.6)
        state.speed = max(0, state.speed - K.ACCEL * dt)
        let height = state.y - PARKED_Y
        let rate = height > K.SLOW_BAND ? K.DESCENT_FAST
            : K.DESCENT_SLOW + (K.DESCENT_FAST - K.DESCENT_SLOW) * pow(height / K.SLOW_BAND, 2)
        state.y = max(PARKED_Y, state.y - rate * dt)
        let level = min(1, dt * 3)
        state.roll += (0 - state.roll) * level
        state.pitch += (0 - state.pitch) * level
        state.fade = 1
        wash(dt)
        if state.y <= PARKED_Y + 1e-4 {
            state.y = PARKED_Y
            state.roll = 0
            state.pitch = 0
            state.speed = 0
            state.mode = "idle"
            state.landings += 1
            state.idleLeft = rng.range(K.IDLE.0, K.IDLE.1)
            washBurst()
        }
    }

    private func updateIdle(_ dt: Double) {
        state.idleLeft -= dt
        let spinUp = state.idleLeft < K.SPOOL_UP
        let target = spinUp ? ROTOR_FLIGHT : K.ROTOR_IDLE
        let per = (ROTOR_FLIGHT - K.ROTOR_IDLE) / (spinUp ? K.SPOOL_UP : K.SPOOL_DOWN)
        state.rotorRate += clamp(target - state.rotorRate, -per * dt, per * dt)
        state.fade = 1
        if state.idleLeft <= 0 {
            state.mode = "lift"
            state.departYaw = state.inbound + Double.pi + rng.jitter(K.APPROACH_SKEW)
            state.rotorRate = ROTOR_FLIGHT
            washBurst()
        }
    }

    private func updateLift(_ dt: Double) {
        state.y = min(CHOPPER_CRUISE_ALT, state.y + K.LIFT_RATE * dt)
        let off = abs(chopperWrap(state.departYaw - state.yaw))
        if off > K.LIFT_HANDOVER { pivot(state.departYaw, dt) }
        state.fade = 1
        wash(dt)
        if state.y >= CHOPPER_CRUISE_ALT - 1e-4 && off <= K.LIFT_HANDOVER + 1e-6 { state.mode = "out" }
    }

    private func updateOut(_ dt: Double) {
        steer(state.departYaw, dt)
        state.speed = min(K.CRUISE, state.speed + K.ACCEL * dt)
        let f = chopperHeading(state.yaw)
        state.x += f.x * state.speed * dt
        state.z += f.z * state.speed * dt
        state.y = CHOPPER_CRUISE_ALT
        let fast = ramp(state.speed, K.CRUISE, 0)
        state.pitch = K.PITCH_CRUISE * fast
        state.fade = ramp(outFromPad(), K.FADE_OUT.0, K.FADE_OUT.1)
        if state.fade <= 0 {
            state.mode = "away"
            visible = false
            state.cooldown = rng.range(K.WAIT.0, K.WAIT.1)
        }
    }

    /// `hold`: the police helicopter is busy (main.js L9406), so no visit starts.
    func update(_ dt: Double, hold: Bool = false) {
        if pad == nil { return }
        if state.mode == "away" {
            if hold { state.cooldown = max(state.cooldown, K.HOLD_AFTER); return }
            state.cooldown -= dt
            if state.cooldown <= 0 { visit() }
            return
        }
        state.t += dt
        state.rotor += state.rotorRate * dt
        switch state.mode {
        case "in": updateIn(dt)
        case "settle": updateSettle(dt)
        case "idle": updateIdle(dt)
        case "lift": updateLift(dt)
        default: updateOut(dt)
        }
        pose()
    }

    /// The web's group is `helicopter`; its children are named in game/chopper.js.
    func pose(kit: Kit) {
        guard pad != nil, let group = kit.node("helicopter") else { return }
        group.visible = visible
        group.setPosition(position.x, position.y, position.z)
        group.quaternion = simd_quatf(ix: Float(quaternion.x), iy: Float(quaternion.y), iz: Float(quaternion.z), r: Float(quaternion.w))
        let fade = Float(shownFade)
        if let body = kit.node("helicopter-body", under: group) {
            body.opacity = fade
            body.castShadow = castsShadow       // only within WASH_H of the pad (chopper.js L308)
        }
        if let hub = kit.node("helicopter-main-hub", under: group) {
            hub.setEuler(0, mainHubRotationY, 0)
            kit.node("helicopter-main-blade", under: hub)?.opacity = fade
            // The kit bakes each disc at its own alpha (DISC_ALPHA, TAIL_DISC_ALPHA): the rest multiplies.
            kit.node("helicopter-main-disc", under: hub)?.opacity = Float(blur * shownFade)
        }
        if let hub = kit.node("helicopter-tail-hub", under: group) {
            hub.setEuler(0, 0, tailHubRotationZ)
            kit.node("helicopter-tail-blade", under: hub)?.opacity = fade
            kit.node("helicopter-tail-disc", under: hub)?.opacity = Float(blur * shownFade)
        }
        if let beacon = kit.node("helicopter-beacon", under: group) {
            beacon.visible = beaconVisible
            kit.node("helicopter-beacon-lamp", under: beacon)?.opacity = fade
            kit.node("helicopter-beacon-halo", under: beacon)?.opacity = fade   // baked at HALO_ALPHA
        }
    }
}
