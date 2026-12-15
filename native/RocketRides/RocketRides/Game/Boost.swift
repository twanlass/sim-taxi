import Foundation

// game/boost.js: the Loco Mode tank. A hold, not a tap: `press` starts the burn if there is fuel,
// `release` starts a one-second momentum tail (`cooldown`) the boost-only rules still key off, and
// an empty tank climbs back to a floor on its own. In Joystick mode the tank is bottomless and the
// pill is the gas: the owner writes `state.fuel = BOOST_DURATION` every frame and turns the trickle
// off (main.js L9311–9320).

let BOOST_DURATION = 15.0
let BOOST_START_FRACTION = 1.0 / 3
let BOOST_FARE_REWARD = 1.0 / 3
let BOOST_PARCEL_REWARD = 1.0 / 6
let BOOST_BURGER_REWARD = 0.15
// The tail after release: letting go a beat before impact is not a free escape.
let BOOST_COOLDOWN = 1.0
let BOOST_FLOOR_FRACTION = 1.0 / 4
let BOOST_REGEN_SECONDS = 5.0

final class Boost {
    struct State {
        /// "ready" | "active" | "cooldown" | "empty"
        var mode = "ready"
        /// Seconds of boost still in the tank, 0...duration.
        var fuel: Double
        /// Is the button currently pressed?
        var held = false
        /// Fuel queued by top-ups, poured in over ~0.7s so the bar animates.
        var pending = 0.0
        /// Seconds still owed on the post-release momentum window.
        var cooldownLeft = 0.0
        /// How long the button has been down without letting go, seconds, against sim time.
        var heldFor = 0.0
        /// Is the recharge running this frame? The HUD's cue and nothing else.
        var charging = false
    }
    var state: State
    private let freshState: State
    private var trickle = true
    private let duration: Double
    private let cooldown: Double
    private let POUR_RATE: Double
    private let FLOOR: Double
    private let REGEN_RATE: Double
    // A tank this close to dry is dry: a frame's worth.
    private let EMPTY_FUEL = 1.0 / 30

    /// `createBoost`.
    init(duration: Double = BOOST_DURATION, startFraction: Double = BOOST_START_FRACTION, cooldown: Double = BOOST_COOLDOWN) {
        self.duration = duration
        self.cooldown = cooldown
        state = State(fuel: duration * startFraction)
        freshState = state
        POUR_RATE = duration * 0.5
        FLOOR = duration * BOOST_FLOOR_FRACTION
        REGEN_RATE = FLOOR / BOOST_REGEN_SECONDS
    }

    private func enterCooldown() {
        state.mode = "cooldown"
        state.cooldownLeft = cooldown
    }

    func reset() { state = freshState }
    /// The climb out of "empty" on or off (on by default).
    func setTrickle(_ on: Bool) { trickle = on }
    func isActive() -> Bool { state.mode == "active" }
    func isReady() -> Bool { state.mode == "ready" }
    func isCoolingDown() -> Bool { state.mode == "cooldown" }
    func isEmpty() -> Bool { state.mode == "empty" }
    func isCharging() -> Bool { state.charging }
    /// What the taxi's boost-only rules key off: the hold itself and the one-second tail after it.
    func isEngaged() -> Bool { state.mode == "active" || state.mode == "cooldown" }
    /// How long the current hold has run, seconds; 0 the moment the button comes up.
    func heldSeconds() -> Double { state.held ? state.heldFor : 0 }

    /// The player started holding the button. Idempotent. True when this press started the burn.
    @discardableResult
    func press() -> Bool {
        if !state.held { state.heldFor = 0 }
        state.held = true
        if (state.mode == "ready" || state.mode == "cooldown") && state.fuel > 0 {
            state.mode = "active"
            state.cooldownLeft = 0
            return true
        }
        return false
    }

    /// The player let go. Idempotent. Starts the cooldown; the fuel that is left stays in the tank.
    func release() {
        state.held = false
        state.heldFor = 0
        if state.mode == "active" { enterCooldown() }
    }

    /// Drop the pill outright, with no momentum tail: the taxi has hit something and stopped
    /// (sim/collisions.js BUMP_STOP).
    func cut() {
        state.held = false
        state.heldFor = 0
        if state.mode == "active" || state.mode == "cooldown" {
            state.cooldownLeft = 0
            if state.fuel <= EMPTY_FUEL {
                state.fuel = 0
                state.mode = "empty"
            } else { state.mode = "ready" }
        }
    }

    /// Queue a fuel top-up (a fraction of a full tank). Drips in so the meter fills on screen.
    func topUp(_ fraction: Double) {
        if fraction <= 0 { return }
        state.pending += fraction * duration
    }

    func update(_ dt: Double) {
        if state.held { state.heldFor += dt }
        if state.mode == "active" {
            state.fuel -= dt
        } else if state.mode == "cooldown" {
            state.cooldownLeft -= dt
            if state.cooldownLeft <= 0 {
                state.cooldownLeft = 0
                if state.fuel <= EMPTY_FUEL {
                    state.fuel = 0
                    state.mode = "empty"
                } else if state.held { state.mode = "active" }
                else { state.mode = "ready" }
            }
        }
        var poured = false
        if state.pending > 0 {
            let drip = min(state.pending, POUR_RATE * dt)
            state.fuel += drip
            state.pending -= drip
            poured = drip > 0
        }
        state.charging = trickle && state.mode == "empty" && !poured && state.pending <= 0 && state.fuel < FLOOR
        if state.charging { state.fuel = min(FLOOR, state.fuel + REGEN_RATE * dt) }
        if state.fuel <= 0 {
            state.fuel = 0
            if state.mode == "active" { enterCooldown() }
        } else {
            if state.fuel > duration { state.fuel = duration }
            if state.mode == "empty" && (poured || state.fuel >= FLOOR) {
                state.mode = state.held ? "active" : "ready"
                state.charging = false
            }
        }
    }

    /// 0...1 of the dial that should be filled.
    func fraction() -> Double { state.fuel / duration }
}

// What free driving is handed as `locoSpeed` is sim/traffic.js `boostCruise()` (Sim/Traffic.swift):
// `SPEED * loco.speed`. With `FREE_TUNING.loco` set (24.2) the model never asks for it; main.js
// still reads it for the camera's lead (`followAim`, L2425).
