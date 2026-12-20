import Foundation
import simd

// game/flatbed.js: one of the city's trucks carries a stack of crates on an open deck, and some
// while into the run it starts going over bumps and dropping them. Anything that drives into one
// smashes it (the crates are not in the collision model: scenery, for free).
//
// The meshes are the kit's, under the group `flatbed`: the deck `flatbed-deck` (posed onto the
// truck each frame) and two instanced pools, `flatbed-crates` (8, coloured) and `flatbed-chips`
// (36). The truck's own pose is read back from the traffic's render pass (`trucks` instances), as
// the web reads `truckMesh.getMatrixAt`, so the traffic needs its rig.

private let SHED_WAIT = (35.0, 75.0)
private let SOON_WAIT = 3.0
private let CLAIM_RETRY = 2.0
// The taxi has to be within this of the truck for a crate to go: a load shed where nobody sees it
// is a load wasted.
private let DROP_RANGE = 55.0
private let MOVING_V = 1.2
// Not on a bridge, nor with the road behind it on one: a crate has to land on flat ground.
private let FLAT_BEHIND = 7.0
private let RIVER_MARGIN = 6.0
private let BUMP_GAP = (0.9, 2.1)
private let DROP_SPACING = (16.0, 28.0)
private let JOLT_Y = 0.14
private let JOLT_ROLL = 0.06
private let JOLT_PITCH = 0.05
private let JOLT_W = 21.0
private let JOLT_DECAY = 6.5
private let LOAD_HOP = 0.2
private let LOAD_LAG = 0.05
private let SLIDE_KICK = 1.6
private let SLIDE_ACC = 9.0
private let GRAVITY = 24.0
private let POP_VY = (1.2, 2.6)
private let SPREAD = 0.9
private let TUMBLE = (5.0, 9.0)
private let SKID_DECEL = 11.0
private let SETTLE = 0.24
private let LANDING_HOP = 0.3
private let REST_LIFE = 22.0
private let SINK_TIME = 0.9
private let HIT_Y = 1.5
private let CHIPS_PER = 9
private let CHIP_POOL = 36
private let CHIP_GRAVITY = 30.0
private let CHIP_SETTLE = 0.35
private let ACROSS = SIMD3<Double>(0, 0, 1)
private let TIP_MAX = 0.5
private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
private func smoothstep(_ t: Double) -> Double { t * t * (3 - 2 * t) }

private let ROW = CRATE / 2 + 0.02
private let PITCH_X = 1.0
private let X_REAR = CRATE_TRUCK_BOX_X - PITCH_X
private let Y_LOW = CRATE_DECK_TOP + CRATE / 2
private let Y_HIGH = Y_LOW + CRATE
struct FlatbedSlot { let x: Double, y: Double, z: Double, top: Bool }
// The order they go in: the two on top first, then the bottom row from the tailgate forward.
private let SLOTS: [FlatbedSlot] = [
    FlatbedSlot(x: X_REAR + PITCH_X / 2, y: Y_HIGH, z: -ROW, top: true),
    FlatbedSlot(x: X_REAR + PITCH_X * 1.5, y: Y_HIGH, z: ROW, top: true),
    FlatbedSlot(x: X_REAR, y: Y_LOW, z: -ROW, top: false),
    FlatbedSlot(x: X_REAR, y: Y_LOW, z: ROW, top: false),
    FlatbedSlot(x: X_REAR + PITCH_X, y: Y_LOW, z: ROW, top: false),
    FlatbedSlot(x: X_REAR + PITCH_X, y: Y_LOW, z: -ROW, top: false),
    FlatbedSlot(x: X_REAR + PITCH_X * 2, y: Y_LOW, z: -ROW, top: false),
    FlatbedSlot(x: X_REAR + PITCH_X * 2, y: Y_LOW, z: ROW, top: false),
]
let FLATBED_CRATES = SLOTS.count
let FLATBED_LOAD_YAW = 0.04

final class FlatbedCrate {
    let slot: FlatbedSlot
    var phase = "deck"            // deck | slide | air | skid | rest | sink | smashed | gone
    let turn: Double
    let yaw: Double               // loaded by hand, not by a machine
    let wobble: Double
    let tint: SIMD3<Double>       // its wood, so a crate thrown off by a ram keeps it (`knockOff`)
    var age = 0.0
    // slide, in the truck frame
    var lx: Double
    var edge = 0.0
    // flight and skid, in the world
    var x = 0.0, y = 0.0, z = 0.0
    var x0 = 0.0, y0 = 0.0, z0 = 0.0
    var vx = 0.0, vy = 0.0, vz = 0.0
    var tAir = 0.0
    var dirX = 0.0, dirZ = 0.0
    var skidV = 0.0, tSkid = 0.0
    var sx = 0.0, sz = 0.0
    var spinAxis = SIMD3<Double>(0, 0, 0)
    var spin = 0.0
    var q0 = identityQ, quat = identityQ, qLand = identityQ
    var restYaw = 0.0
    init(slot: FlatbedSlot, turn: Double, yaw: Double, wobble: Double, tint: SIMD3<Double>) {
        self.slot = slot; self.turn = turn; self.yaw = yaw; self.wobble = wobble; self.tint = tint; lx = slot.x
    }
}

struct FlatbedChip {
    var live = false
    var age = 0.0, dur = 1.0
    var x0 = 0.0, y0 = 0.0, z0 = 0.0
    var x = 0.0, y = 0.0, z = 0.0
    var vx = 0.0, vy = 0.0, vz = 0.0
    var spin = 0.0
    var axis = SIMD3<Double>(0, 0, 0)
    var restYaw = 0.0
    var quat = identityQ
}

struct FlatbedState {
    var phase = "unclaimed"       // unclaimed | loaded | shedding | empty
    var t = 0.0                   // seconds since construction
    var claimIn = 0.0
    var shedAt = 0.0
    var bumpIn = 0.0
    var bumpAt = -Double.infinity
    var bumpRoll = 1.0
    var rolled = 0.0              // road covered since the last crate went, while shedding is live
    var spacing = 0.0             // ...and how much it has to be before the next one does (0: first)
    var next = 0                  // index into SLOTS of the next crate to go
    var truck: Car? = nil
    var posed = false             // truckMatrix holds a real pose (one frame read since the claim)
}

struct FlatbedSmash { var x: Double, z: Double, yaw: Double, v: Double, byTaxi: Bool }
struct FlatbedLand { var x: Double, z: Double, v: Double }

final class Flatbed {
    var state = FlatbedState()
    let crates: [FlatbedCrate]
    private(set) var chips = [FlatbedChip](repeating: FlatbedChip(), count: CHIP_POOL)
    private let rng: Rng
    private let traffic: Traffic
    private let soon: Bool
    /// The web's `offScreen(x, z)`: the point (x, 1, z) projected by the game camera lands more
    /// than 1.05 outside the frame on either axis. Nil is the web's "no camera": never off screen.
    private let offScreenFn: ((Double, Double) -> Bool)?
    private var smashListeners: [(FlatbedSmash) -> Void] = []
    private var landListeners: [(FlatbedLand) -> Void] = []
    private var truckMatrix: M4 = compose(.zero, identityQ, crateOne)
    private var crateSet = InstanceSet()
    private var chipSet = InstanceSet()
    /// `deck.visible` and `deck.matrix` (the truck's own instance matrix).
    private(set) var deckVisible = false
    private(set) var deckMatrix: M4? = nil
    private let deck: KitNode?

    /// `createFlatbed(rng, scene, traffic, camera, { soon })` (main.js L3511: rng is
    /// `makeRng(runSeed + 523)`, `soon` is `?flatbed=soon`, false on the default path).
    init(rng: Rng, kit: Kit?, traffic: Traffic, offScreen: ((Double, Double) -> Bool)? = nil, soon: Bool = false) {
        self.rng = rng; self.traffic = traffic; self.soon = soon; offScreenFn = offScreen
        deck = kit?.node("flatbed").flatMap { kit?.node("flatbed-deck", under: $0) }
        state.shedAt = soon ? SOON_WAIT : rng.range(SHED_WAIT.0, SHED_WAIT.1)
        var list: [FlatbedCrate] = []
        for (n, slot) in SLOTS.enumerated() {
            let look = crateLook(rng)
            crateSet.paint(n, look.tint)
            let yaw = look.turn + rng.jitter(FLATBED_LOAD_YAW)
            list.append(FlatbedCrate(slot: slot, turn: look.turn, yaw: yaw, wobble: rng.range(0, Double.pi * 2), tint: look.tint))
        }
        crates = list
        crateSet.count = FLATBED_CRATES
        chipSet.count = CHIP_POOL
        write(nil)
        pose()
    }

    private func offScreen(_ x: Double, _ z: Double) -> Bool { offScreenFn?(x, z) ?? false }

    private func usable(_ car: Car) -> Bool { car.isTruck && !car.crashed && !car.isTaxi && !car.police }

    private func claim() -> Bool {
        let pool = traffic.trucks.filter(usable)
        if pool.isEmpty { return false }
        let hidden = pool.filter { offScreen($0.x, $0.z) }
        let truck = rng.pick(hidden.isEmpty ? pool : hidden)
        truck.flatbed = true
        state.truck = truck
        state.phase = "loaded"
        state.posed = false
        deckVisible = true
        return true
    }

    private func onFlat(_ truck: Car) -> Bool {
        guard let banks = riverBanks() else { return true }
        let bz = truck.z + sin(truck.yaw) * FLAT_BEHIND
        func over(_ z: Double) -> Bool { z > banks.z0 - RIVER_MARGIN && z < banks.z1 + RIVER_MARGIN }
        return !over(truck.z) && !over(bz)
    }

    private func readTruck() {
        if let m = crateTruckMatrix(traffic, state.truck!) { truckMatrix = m; state.posed = true }
    }

    // A pothole, faked: a decaying sine on the truck's height, roll and pitch.
    private func joltAt(_ age: Double) -> Double {
        if age < 0 || age > 1.2 { return 0 }
        return exp(-JOLT_DECAY * age) * sin(JOLT_W * age)
    }

    /// Past anything a ram has already thrown off (`knockOff`) to the next crate still loaded.
    private func skipGone() {
        while state.next < crates.count && crates[state.next].phase != "deck" { state.next += 1 }
    }

    private func bump() {
        state.bumpAt = state.t
        state.bumpRoll = rng.chance(0.5) ? 1 : -1
        skipGone()
        if state.rolled >= state.spacing && state.next < crates.count {
            startSlide(crates[state.next])
            state.next += 1
            state.rolled = 0
            state.spacing = rng.range(DROP_SPACING.0, DROP_SPACING.1)
        }
    }

    private func writeJolt(_ truck: Car) {
        let a = joltAt(state.t - state.bumpAt)
        truck.jolt = max(-0.4 * JOLT_Y, JOLT_Y * a)
        truck.joltRoll = JOLT_ROLL * state.bumpRoll * joltAt(state.t - state.bumpAt - 0.03)
        truck.joltPitch = JOLT_PITCH * joltAt(state.t - state.bumpAt - 0.06)
    }

    private func slideEdge(_ crate: FlatbedCrate) -> Double {
        if !crate.slot.top { return CRATE_DECK_REAR }
        return X_REAR - CRATE / 2
    }

    private func startSlide(_ crate: FlatbedCrate) {
        crate.phase = "slide"
        crate.age = 0
        crate.lx = crate.slot.x
        crate.edge = slideEdge(crate)
    }

    private func loadHop(_ crate: FlatbedCrate) -> Double {
        let a = joltAt(state.t - state.bumpAt - LOAD_LAG)
        return max(0, LOAD_HOP * a) * (0.8 + 0.4 * sin(crate.wobble))
    }

    private func composeOnDeck(_ crate: FlatbedCrate, _ lx: Double, _ extraY: Double, _ tip: Double) -> M4 {
        let pos = SIMD3(lx, crate.slot.y + extraY, crate.slot.z)
        var quat = axisAngle(crateUp, crate.yaw)
        if tip != 0 { quat = multiplyQuaternions(axisAngle(ACROSS, tip), quat) }
        return multiply(truckMatrix, compose(pos, quat, crateOne))
    }

    private func tipFor(_ crate: FlatbedCrate) -> Double {
        TIP_MAX * clamp01(1 - (crate.lx - crate.edge) / (CRATE * 0.6))
    }

    private func detach(_ crate: FlatbedCrate, _ truck: Car) {
        let m = composeOnDeck(crate, crate.lx, 0, tipFor(crate))
        let (pos, quat, _) = crateDecompose(m)
        let fx = cos(truck.yaw)
        let fz = -sin(truck.yaw)
        let rx = sin(truck.yaw)
        let rz = cos(truck.yaw)
        // It leaves at the truck's speed less what it was sliding back at.
        let along = truck.v - (SLIDE_KICK + SLIDE_ACC * crate.age)
        let side = rng.jitter(SPREAD)
        crate.x0 = pos.x; crate.y0 = pos.y; crate.z0 = pos.z
        crate.x = pos.x; crate.y = pos.y; crate.z = pos.z
        crate.vx = fx * along + rx * side
        crate.vz = fz * along + rz * side
        crate.vy = rng.range(POP_VY.0, POP_VY.1)
        crate.q0 = quat
        crate.spinAxis = crateNormalize(SIMD3(rx, 0, rz))
        crate.spin = rng.range(TUMBLE.0, TUMBLE.1)
        let drop = crate.y0 - CRATE_REST_Y
        crate.tAir = (crate.vy + (crate.vy * crate.vy + 2 * GRAVITY * drop).squareRoot()) / GRAVITY
        crate.restYaw = truck.yaw + crate.turn + rng.range(-0.7, 0.7)
        crate.phase = "air"
        crate.age = 0
    }

    private func land(_ crate: FlatbedCrate) {
        crate.phase = "skid"
        crate.age = 0
        crate.sx = crate.x
        crate.sz = crate.z
        let h = hypot(crate.vx, crate.vz)
        crate.skidV = h
        crate.dirX = h > 1e-6 ? crate.vx / h : 0
        crate.dirZ = h > 1e-6 ? crate.vz / h : 0
        crate.tSkid = h / SKID_DECEL
        crate.qLand = crate.quat
        for cb in landListeners { cb(FlatbedLand(x: crate.x, z: crate.z, v: h)) }
    }

    private func updateCrate(_ crate: FlatbedCrate, _ dt: Double, _ truck: Car?) {
        crate.age += dt
        let age = crate.age
        if crate.phase == "slide" {
            // The truck was wrecked under it: nothing to slide off.
            guard let truck else { crate.phase = "smashed"; return }
            crate.lx = crate.slot.x - (SLIDE_KICK * age + 0.5 * SLIDE_ACC * age * age)
            if crate.lx < crate.edge { detach(crate, truck) }
            return
        }
        if crate.phase == "air" {
            crate.x = crate.x0 + crate.vx * age
            crate.z = crate.z0 + crate.vz * age
            crate.y = crate.y0 + crate.vy * age - 0.5 * GRAVITY * age * age
            crate.quat = multiplyQuaternions(axisAngle(crate.spinAxis, crate.spin * age), crate.q0)
            if age >= crate.tAir {
                crate.y = CRATE_REST_Y
                land(crate)
            }
            return
        }
        if crate.phase == "skid" {
            let t = min(age, crate.tSkid)
            let d = crate.skidV * t - 0.5 * SKID_DECEL * t * t
            crate.x = crate.sx + crate.dirX * d
            crate.z = crate.sz + crate.dirZ * d
            crate.y = CRATE_REST_Y + LANDING_HOP * max(0, sin(Double.pi * age / SETTLE)) * (age < SETTLE ? 1 : 0)
            let qRest = axisAngle(crateUp, crate.restYaw)
            crate.quat = crateSlerp(crate.qLand, qRest, smoothstep(clamp01(age / SETTLE)))
            if age >= max(crate.tSkid, SETTLE) {
                crate.phase = "rest"
                crate.age = 0
                crate.y = CRATE_REST_Y
                crate.quat = qRest
            }
            return
        }
        if crate.phase == "rest" {
            if age >= REST_LIFE { crate.phase = "sink"; crate.age = 0 }
            return
        }
        if crate.phase == "sink" {
            crate.y = CRATE_REST_Y - (CRATE + 0.1) * smoothstep(clamp01(age / SINK_TIME))
            if age >= SINK_TIME { crate.phase = "gone" }
        }
    }

    private func hitBy(_ crate: FlatbedCrate, _ car: Car) -> Bool {
        let (hl, hw) = crateExtents(car)
        let dx = crate.x - car.x
        let dz = crate.z - car.z
        let fx = cos(car.yaw)
        let fz = -sin(car.yaw)
        let along = dx * fx + dz * fz
        let across = dx * fz - dz * fx
        return abs(along) < hl + CRATE / 2 && abs(across) < hw + CRATE / 2
    }

    private func smash(_ crate: FlatbedCrate, _ car: Car) {
        crate.phase = "smashed"
        let speed = max(abs(car.v), 3)
        let sign = jsSign(car.v == 0 || car.v.isNaN ? 1 : car.v)
        let fx = cos(car.yaw) * sign
        let fz = -sin(car.yaw) * sign
        var spawned = 0
        for k in chips.indices {
            if spawned >= CHIPS_PER { break }
            if chips[k].live && chips[k].age < chips[k].dur { continue }
            spawned += 1
            var chip = chips[k]
            chip.live = true
            chip.age = 0
            chip.x0 = crate.x + rng.jitter(0.35)
            chip.z0 = crate.z + rng.jitter(0.35)
            chip.y0 = max(0.2, crate.y + rng.jitter(0.3))
            let ahead = rng.range(0.4, 1) * (2 + speed * 0.45)
            let spray = rng.range(-3.8, 3.8)
            chip.vx = fx * ahead + fz * spray
            chip.vz = fz * ahead - fx * spray
            chip.vy = rng.range(3, 7.5)
            chip.dur = (chip.vy + (chip.vy * chip.vy + 2 * CHIP_GRAVITY * (chip.y0 - CRATE_CHIP_REST_Y)).squareRoot()) / CHIP_GRAVITY
            let spin = rng.range(14, 30)
            chip.spin = spin * (rng.chance(0.5) ? 1 : -1)
            let ax = rng.range(-1, 1), ay = rng.range(-0.5, 0.5), az = rng.range(-1, 1)
            chip.axis = crateNormalize(SIMD3(ax, ay, az))
            chip.restYaw = rng.range(0, Double.pi * 2)
            chips[k] = chip
        }
        for cb in smashListeners { cb(FlatbedSmash(x: crate.x, z: crate.z, yaw: car.yaw, v: car.v, byTaxi: car.isTaxi)) }
    }

    private func testHits(_ cars: [Car]) {
        for crate in crates {
            let loose = crate.phase == "skid" || crate.phase == "rest" || (crate.phase == "air" && crate.y < HIT_Y)
            if !loose { continue }
            for car in cars {
                if car === state.truck || car.crashed { continue }
                if hitBy(crate, car) {
                    smash(crate, car)
                    break
                }
            }
        }
    }

    private func updateChips(_ dt: Double) {
        for k in chips.indices {
            if !chips[k].live { continue }
            if chips[k].age >= chips[k].dur { continue }
            var chip = chips[k]
            chip.age = min(chip.dur, chip.age + dt)
            let age = chip.age
            chip.x = chip.x0 + chip.vx * age
            chip.z = chip.z0 + chip.vz * age
            chip.y = age >= chip.dur ? CRATE_CHIP_REST_Y
                : max(CRATE_CHIP_REST_Y, chip.y0 + chip.vy * age - 0.5 * CHIP_GRAVITY * age * age)
            chip.quat = axisAngle(chip.axis, chip.spin * age)
            let settle = clamp01((age / chip.dur - (1 - CHIP_SETTLE)) / CHIP_SETTLE)
            if settle > 0 {
                chip.quat = crateSlerp(chip.quat, axisAngle(crateUp, chip.restYaw), smoothstep(settle))
            }
            chips[k] = chip
        }
    }

    private func write(_ truck: Car?) {
        for (n, crate) in crates.enumerated() {
            if crate.phase == "deck" || crate.phase == "slide" {
                guard truck != nil else { crateSet.put(n, streetZeroMatrix); continue }
                let onDeck = crate.phase == "deck"
                let lx = onDeck ? crate.slot.x : crate.lx
                let tip = onDeck ? 0 : tipFor(crate)
                crateSet.put(n, composeOnDeck(crate, lx, loadHop(crate), tip))
                continue
            }
            if crate.phase == "smashed" || crate.phase == "gone" {
                crateSet.put(n, streetZeroMatrix)
                continue
            }
            crateSet.put(n, compose(SIMD3(crate.x, crate.y, crate.z), crate.quat, crateOne))
        }
        for (n, chip) in chips.enumerated() {
            if !chip.live { chipSet.put(n, streetZeroMatrix); continue }
            chipSet.put(n, compose(SIMD3(chip.x, chip.y, chip.z), chip.quat, crateOne))
        }
    }

    /// After the traffic's update (main.js L9702): it reads the truck's pose as that left it.
    func update(_ dt: Double, _ taxi: Car, _ cars: [Car]) {
        state.t += dt
        if state.phase == "unclaimed" {
            state.claimIn -= dt
            if state.claimIn <= 0 && !claim() { state.claimIn = CLAIM_RETRY }
            pose()
            return
        }
        var truck = state.truck
        // A wrecked truck sheds nothing more: its deck goes with its shell.
        if let t = truck, t.crashed {
            deckVisible = false
            t.jolt = 0; t.joltRoll = 0; t.joltPitch = 0
            state.truck = nil
            truck = nil
            if state.phase != "empty" { state.phase = "empty" }
        }
        if truck != nil {
            readTruck()
            deckMatrix = truckMatrix
        }
        if truck != nil && state.phase == "loaded" && state.t >= state.shedAt {
            state.phase = "shedding"
            state.bumpIn = 0
        }
        if let truck, state.phase == "shedding" {
            let near = soon || hypot(truck.x - taxi.x, truck.z - taxi.z) <= DROP_RANGE
            let rolling = abs(truck.v) > MOVING_V && !truck.crashed
            if rolling && near && onFlat(truck) && !offScreen(truck.x, truck.z) {
                state.rolled += abs(truck.v) * dt
                state.bumpIn -= dt
                if state.bumpIn <= 0 {
                    bump()
                    state.bumpIn = rng.range(BUMP_GAP.0, BUMP_GAP.1)
                }
            }
            if state.next >= crates.count { state.phase = "empty" }
        }
        if let truck { writeJolt(truck) }
        for crate in crates {
            if crate.phase == "deck" || crate.phase == "smashed" || crate.phase == "gone" { continue }
            updateCrate(crate, dt, truck)
        }
        testHits(cars)
        updateChips(dt)
        write(truck)
        pose()
    }

    /// `knockOff(car, n)`: the taxi rammed (or wrecked) the flatbed. Up to `n` crates come off the
    /// deck in shedding order — top pair first, then the bottom row tail-first — as world matrices
    /// off the last pose read, for `BoxSpill.fling` to throw. The chassis jolts as a bump does.
    func knockOff(_ car: Car, _ n: Int) -> [(matrix: M4, tint: SIMD3<Double>)] {
        guard let truck = state.truck, truck === car, state.posed else { return [] }
        var out: [(matrix: M4, tint: SIMD3<Double>)] = []
        for crate in crates {
            if out.count >= n { break }
            if crate.phase != "deck" { continue }
            out.append((composeOnDeck(crate, crate.slot.x, 0, 0), crate.tint))
            crate.phase = "gone"
        }
        if out.isEmpty { return out }
        state.bumpAt = state.t
        state.bumpRoll = -state.bumpRoll
        skipGone()
        if state.next >= crates.count && state.phase != "unclaimed" { state.phase = "empty" }
        return out
    }

    /// Start it now (shot mode and the probe on the web).
    @discardableResult func stage() -> Bool {
        if state.phase == "unclaimed" && !claim() { return false }
        if state.phase == "loaded" { state.shedAt = state.t }
        return true
    }

    /// Crates still on the truck.
    func loaded() -> Int { crates.filter { $0.phase == "deck" }.count }
    /// Crates lying in the road right now, smashable.
    func loose() -> Int { crates.filter { $0.phase == "skid" || $0.phase == "rest" }.count }
    func smashed() -> Int { crates.filter { $0.phase == "smashed" }.count }
    /// Called with `{ x, z, yaw, v, byTaxi }` when anything drives into a crate.
    func onSmash(_ cb: @escaping (FlatbedSmash) -> Void) { smashListeners.append(cb) }
    /// Called with `{ x, z, v }` when a crate hits the road.
    func onLand(_ cb: @escaping (FlatbedLand) -> Void) { landListeners.append(cb) }

    /// The deck rides the truck: the web copies the truck's instance matrix into `deck.matrix`
    /// (`matrixAutoUpdate` off); a kit node takes it decomposed.
    func pose() {
        guard let deck else { return }
        deck.visible = deckVisible
        if let m = deckMatrix {
            let (p, q, s) = crateDecompose(m)
            deck.streetSet(position: p)
            deck.streetSet(quaternion: q)
            deck.streetSet(scale: s)
        }
    }

    /// The instanced pools, by their names in the scene. A chip pool with nothing live in it is one
    /// the web skips drawing (`skipWhenEmpty`); every instance is then scale 0 anyway.
    func instances() -> [String: InstanceSet] {
        ["flatbed-crates": crateSet, "flatbed-chips": chipSet]
    }
}
