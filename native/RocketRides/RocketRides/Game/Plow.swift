import Foundation

// game/plow.js: the snowplow. A guest in traffic like the garbage truck: it comes on 6-12 s into
// the run once there is a good cover to clear, roams to far junctions, clears a swath into the
// snow's track map and throws spray off both ends of its blade. Snow only (`snow` is nil
// otherwise): a Snow Day, or an Arcade snow spell once the cover at the middle of the city passes
// PLOW_COVER (main.js L2828).
//
// The truck itself is traffic's (`traffic.enterGuest`, `wearSkin`, `retireGuest`) and its route is
// `findRoute` (game/route.js): both belong to other slices, so they come in as closures of the same
// shape. The blade's clearing, the spray's spacing, the fade, the beacon and the spawn clock are
// here, in the web's order.

/// geometry/plow.js: the truck's length, the blade's width and its angle.
let PLOW_LEN = 5.6
let PLOW_BLADE_W = 2.9
let PLOW_BLADE_ANGLE = 0.32
/// Seconds into the run before it comes on, and before it comes back after a wreck.
private let SPAWN_WAIT = (6.0, 12.0)
private let RESPAWN_WAIT = 25.0
private let PLOW_FADE_TIME = 0.8
/// The swath the angled blade clears, and how far ahead of the truck's middle it rides.
private let SWATH = PLOW_BLADE_W * cos(PLOW_BLADE_ANGLE) * 0.92
private let BLADE_AHEAD = PLOW_LEN / 2 + 0.55
private let BEACON_PERIOD = 0.7
private let BEACON_DUTY = 0.45
/// A puff per this many units travelled, per side; the trailing end throws harder.
private let SPRAY_STEP = 0.3
private let SPRAY_SCALE = [1.0, 0.75]
private let SPRAY_DRIFT = [2.2, 1.6]
private let SPRAY_Y = 0.45
private let SPRAY_START = 0.9
/// A side street costs the plow double, so it keeps to the arterials and the ring.
let PLOW_SIDE_COST = 2.0
/// A track this deep under the taxi's middle is a plowed lane: no slip (main.js L2841).
let PLOWED = 0.5

/// What the plow reads of its truck (a traffic guest car).
protocol PlowTruck: AnyObject {
    var x: Double { get }
    var z: Double { get }
    var yaw: Double { get }
    var crashed: Bool { get }
    /// `truck.route?.length`.
    var hasRoute: Bool { get }
}

/// One puff of spray: `spray.add(x, z, yaw, scale, 0.25, PALETTE.plowSpray, SPRAY_Y, drift, 1, SPRAY_START)`
/// (game/dust.js `createDust`, a pool of its own seeded `runSeed + 361`).
struct PlowPuff: Equatable { var x, z, yaw, scale, drift: Double }

final class Plow {
    struct State {
        var phase = "off"            // off | working
        var wait: Double
        var clock = 0.0
        var fade = 0.0
        var fading = 0.0
        var blade: XZ? = nil         // where the blade was last frame, to clear the swath between
        var cleared = 0.0            // units of lane plowed this run
        var sprayDue = 0.0           // units travelled toward the next puff
        var puffs = 0
    }
    private(set) var state: State
    private(set) var truck: PlowTruck?
    /// POSE: `rig.shell.visible` (kit `snowplow` > shell), `rig.beacon.visible`, and the faders'
    /// `material.opacity` = `state.fade` (LOOK: the shell fades in over PLOW_FADE_TIME).
    private(set) var shellVisible = false
    /// Settable for the crash replay's tape (Game/SnowDay.swift).
    var beaconVisible = false

    private let rng: Rng
    private let snow: Snow
    private let blocked: () -> Bool
    /// `traffic.enterGuest({ x: taxi.x, z: taxi.z })` then `wearSkin`: a truck, or nil if none could enter.
    var enterGuest: () -> PlowTruck? = { nil }
    var retireGuest: (PlowTruck) -> Void = { _ in }
    /// The road network's junction nodes (`cityNetwork().nodes.filter(n => n.gi != null)`), in order.
    var nodes: [XZ] = []
    /// `findRoute(planOrigin(truck), node, cost)` and, if it found one, hand it to the truck
    /// (`truck.route = route; truck.routeConsumed = false`). Answers whether it did.
    var routeTo: (PlowTruck, Int) -> Bool = { _, _ in false }
    /// `spray.add(...)`.
    var addSpray: (PlowPuff) -> Void = { _ in }

    /// `rng` is `makeRng(runSeed + 359)`; `blocked` main.js's gate (shot, staged taxi, thin cover).
    init(rng: Rng, snow: Snow, blocked: @escaping () -> Bool) {
        self.rng = rng
        self.snow = snow
        self.blocked = blocked
        state = State(wait: rng.range(SPAWN_WAIT.0, SPAWN_WAIT.1))
    }

    @discardableResult
    func spawn() -> Bool {
        if truck != nil { return true }
        guard let t = enterGuest() else { return false }
        truck = t
        state.phase = "working"
        state.blade = nil
        shellVisible = true
        state.fade = 0
        state.fading = 1
        return true
    }

    /// Keep it roaming: a far junction each time the route runs out.
    private func steer(_ truck: PlowTruck) {
        if truck.hasRoute { return }
        if nodes.isEmpty { return }
        for _ in 0..<4 {
            let k = Int((rng.next() * Double(nodes.count)).rounded(.down))
            let far = nodes[k]
            if hypot(far.x - truck.x, far.z - truck.z) < 30 { continue }
            if routeTo(truck, k) { return }
        }
    }

    private func clear(_ truck: PlowTruck) {
        let fx = cos(truck.yaw)
        let fz = -sin(truck.yaw)
        let bx = truck.x + fx * BLADE_AHEAD
        let bz = truck.z + fz * BLADE_AHEAD
        if let last = state.blade, hypot(bx - last.x, bz - last.z) < 3, !truck.crashed {
            snow.plow(last.x, last.z, bx, bz, SWATH)
            let moved = hypot(bx - last.x, bz - last.z)
            state.cleared += moved
            throwSpray(bx, bz, fx, fz, moved)
        }
        state.blade = XZ(x: bx, z: bz)
    }

    private func throwSpray(_ bx: Double, _ bz: Double, _ fx: Double, _ fz: Double, _ moved: Double) {
        state.sprayDue += moved
        let sx = -fz
        let sz = fx
        let reach = SWATH / 2 + 0.2
        while state.sprayDue >= SPRAY_STEP {
            state.sprayDue -= SPRAY_STEP
            for (k, side) in [(0, -1.0), (1, 1.0)] {
                let dx = sx * side - fx * 0.35
                let dz = sz * side - fz * 0.35
                addSpray(PlowPuff(x: bx + sx * side * reach - fx * 0.3, z: bz + sz * side * reach - fz * 0.3,
                                  yaw: atan2(dz, -dx), scale: SPRAY_SCALE[k], drift: SPRAY_DRIFT[k]))
                state.puffs += 1
            }
        }
    }

    func update(_ dt: Double) {
        state.clock += dt
        // spray?.update(dt): the dust pool's own tick, the owner's.
        if let t = truck, t.crashed {
            truck = nil
            state.phase = "off"
            state.wait = RESPAWN_WAIT
        }
        if state.phase == "off" {
            if !blocked() {
                state.wait -= dt
                if state.wait <= 0 && !spawn() { state.wait = 1 }
            }
        } else if let t = truck {
            steer(t)
            clear(t)
        }
        if state.fading != 0 {
            state.fade = min(1, max(0, state.fade + (state.fading * dt) / PLOW_FADE_TIME))
            if state.fade == 1 { state.fading = 0 }
        }
        if truck == nil && state.phase == "off" { shellVisible = false }
        beaconVisible = truck != nil
            && state.clock.truncatingRemainder(dividingBy: BEACON_PERIOD) / BEACON_PERIOD < BEACON_DUTY
    }

    /// Off the road and back to waiting, for the next run.
    func reset() {
        if let t = truck { retireGuest(t) }
        truck = nil
        state.phase = "off"
        state.wait = rng.range(SPAWN_WAIT.0, SPAWN_WAIT.1)
        state.blade = nil
        state.fade = 0
        state.fading = 0
        shellVisible = false
    }
}
