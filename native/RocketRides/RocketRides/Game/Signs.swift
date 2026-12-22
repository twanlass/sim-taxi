import Foundation
import simd

// The landmarks' per-frame `update`s (main.js L9436–L9446): the burger turning over the
// drive-through (city/burgerjoint.js), the vet's dog cocking its head and panting
// (city/vetclinic.js), the depot's swaying cutout with its chasing neon and the amber lamp by the
// door (city/garage.js), the graveyard's drifting mist (city/graveyard.js), and the roadside
// business (city/roadside.js). Only the motion is here; the meshes are the kit's, and what each
// starts from is ambient.json's `signs` section (tools/ambientstate/signs.mjs).

// MARK: city/burgerjoint.js

/// Radians a second the burger turns at.
let SIGN_SPIN = 0.37

final class BurgerJoint {
    /// `sign.rotation.y`, starting at `rand * 2π`.
    private(set) var signYaw: Double
    init?(_ site: AmbientSection) {
        guard site.exists else { return nil }
        signYaw = site["signYaw"].num
    }
    func update(_ dt: Double, _ spin: Double = SIGN_SPIN) { signYaw += spin * dt }
    func pose(kit: Kit) { kit.node("burger-sign")?.setEuler(0, signYaw, 0) }
}

// MARK: city/vetclinic.js

private let COCK = 0.16
private let COCK_RATE = 1.3
private let PANT = 0.12
private let PANT_RATE = 8.0

final class VetClinic {
    private(set) var clock: Double
    /// `head.rotation.z` and `tongue.scale.y`.
    private(set) var headRoll = 0.0
    private(set) var tongueScaleY = 1.0
    init?(_ site: AmbientSection) {
        guard site.exists else { return nil }
        clock = site["rand"].num * 10
        update(0)
    }
    func update(_ dt: Double) {
        clock += dt
        headRoll = COCK * sin(clock * COCK_RATE)
        tongueScaleY = 1 + PANT * (0.5 + 0.5 * sin(clock * PANT_RATE))
    }
    func pose(kit: Kit) {
        kit.node("vet-dog-head")?.setEuler(0, 0, headRoll)
        kit.node("vet-dog-tongue")?.scale.y = Float(tongueScaleY)
    }
}

// MARK: city/garage.js

/// Radians a second the wrench and the model taxi turn at (neither is the default sign).
let DEPOT_SPIN = 0.4
let CUT_SWAY_RATE = 1.05
private let DOOR_H = 3.4
private let LAMP_PERIOD = 0.9
private let LAMP_ON = 0.45
private let LAMP_DIM = 0.22
private let CHASE_RATE = 0.35        // laps a second
private let CHASE_WIDTH = 0.06       // the hot spot's half-width, as a fraction of a lap
private let CHASE_BASE = 0.8
private let CHASE_WHITE = 0.35
private let FLICKER_GAP = (4.0, 11.0)
private let FLICKER_LEN = 0.4
private let FLICKER_DIM = 0.35
private let CUT_FACING = Double.pi / 4
private let CUT_SWAY = 0.38

/// The depot as main.js builds it: the cutout sign (`sign: 'cutout'`), with the exit lamp.
final class Garage {
    private let rand: Double
    private let lap: [Double]
    private let neonColor: V3
    private(set) var doorOpen = 0.0
    private var lampClock = 0.0
    /// The exit lamp: `material.color.setScalar(lit ? 1 : LAMP_DIM)` and `userData.bloomScale`.
    private(set) var lampLit = false
    var lampLevel: Double { lampLit ? 1 : LAMP_DIM }
    private var chase: Double
    private var flickers = 0
    private var flickerAt: Double
    private var clock = 0.0
    private var phase: Double
    /// `signPivot.rotation.y`.
    private(set) var signYaw = 0.0
    /// `garage-neon`'s colour attribute (3 floats a vertex), rewritten every frame.
    private(set) var neonColors: [Float]

    /// The door curtain's positions (x, y, z per vertex), rewritten by `setDoor` once `useDoor`
    /// has handed over its rest heights (Data/opening.json); bumped `doorVersion` on each rewrite.
    private(set) var doorPositions: [Float] = []
    private(set) var doorVersion = 0
    private var doorRest: [Float] = []
    private var doorHead = 0.0

    convenience init?(_ site: AmbientSection, depotNeon: V3) {
        guard site.exists else { return nil }
        // `userData.lap` is a Float32Array; the bake wrote its values as they stand.
        self.init(rand: site["rand"].num, lap: site["lap"].nums, neonColor: depotNeon)
    }

    init(rand: Double, lap: [Double], neonColor: V3) {
        self.rand = rand
        self.lap = lap
        self.neonColor = neonColor
        neonColors = [Float](repeating: 0, count: lap.count * 3)
        chase = rand
        flickerAt = threeLerp(FLICKER_GAP.0, FLICKER_GAP.1, hash01(rand, 0.5))
        phase = rand * Double.pi * 2
        runLamp(0)
        runNeon(0)
        swing()
    }

    /// The amber lamp beside the door flashes while the door is open.
    private func runLamp(_ dt: Double) {
        lampClock = doorOpen > 1e-3 ? lampClock + dt : 0
        lampLit = doorOpen > 1e-3 && jsFmod(lampClock, LAMP_PERIOD) < LAMP_ON
    }
    /// The tube round the cutout: a hot spot chasing round it, and now and then a flicker.
    private func runNeon(_ dt: Double) {
        clock += dt
        chase = jsFmod(chase + CHASE_RATE * dt, 1)
        var level = 1.0
        if clock > flickerAt {
            let into = clock - flickerAt
            if into > FLICKER_LEN {
                flickers += 1
                flickerAt = clock + threeLerp(FLICKER_GAP.0, FLICKER_GAP.1, hash01(Double(flickers), rand))
            } else {
                level = hash01((into / 0.05).rounded(.down), Double(flickers) + rand) < 0.5 ? FLICKER_DIM : 1
            }
        }
        for i in 0..<lap.count {
            var d = abs(lap[i] - chase)
            d = min(d, 1 - d) / CHASE_WIDTH
            let hot = exp(-d * d)
            let k = (CHASE_BASE + (1 - CHASE_BASE) * hot) * level
            let w = CHASE_WHITE * hot * level
            neonColors[i * 3] = Float(neonColor.x * k + w)
            neonColors[i * 3 + 1] = Float(neonColor.y * k + w)
            neonColors[i * 3 + 2] = Float(neonColor.z * k + w)
        }
    }
    private func swing() { signYaw = CUT_FACING + CUT_SWAY * sin(phase) }

    /// The roller door, 0 shut to 1 open (`traffic`/the depot run call this on the web).
    /// LOOK: geometry rewritten: every vertex of `garage-door` goes to
    /// `y = min(restY + doorOpen * DOOR_H, head)`, `head = base + DOOR_H` the top of the opening.
    func setDoor(_ open: Double) {
        doorOpen = threeClamp(open, 0, 1)
        guard !doorRest.isEmpty else { return }
        let travel = doorOpen * DOOR_H
        var i = 1
        while i < doorPositions.count {
            // The web adds in double and stores to a Float32Array.
            doorPositions[i] = Float(min(Double(doorRest[i]) + travel, doorHead))
            i += 3
        }
        doorVersion += 1
    }
    /// The curtain's baked vertices and the lintel they stop at (opening.json `doorRest`, `doorHead`).
    func useDoor(rest: [Float], head: Double) {
        doorRest = rest
        doorHead = head
        doorPositions = rest
        setDoor(doorOpen)
    }
    /// The door's rise in units, for that rewrite.
    var doorTravel: Double { doorOpen * DOOR_H }

    func update(_ dt: Double) {
        runLamp(dt)
        phase += CUT_SWAY_RATE * dt
        swing()
        runNeon(dt)
        // The wrench and the model taxi (`signPivot.rotation.y += spin * dt`) are `?depot=` signs,
        // dead on the default path.
    }

    func pose(kit: Kit) {
        kit.node("garage-sign-pivot")?.setEuler(0, signYaw, 0)
        if let lamp = kit.node("garage-exit-lamp") {
            lamp.tint = SIMD3(repeating: Float(lampLevel))
            // LOOK: `userData.bloomScale` is the lamp's share of the bloom pass: 1 lit, 0 dark.
            lamp.glow = lampLit ? 1 : 0
        }
        // LOOK: `garage-neon` is unlit and vertex-coloured, and its colour attribute is rewritten
        // every frame: upload `neonColors` (rgb per vertex, in the baked mesh's vertex order).
    }
}

// MARK: city/graveyard.js

private let MIST_DAY = 0.07
private let MIST_NIGHT = 0.5

final class Graveyard {
    struct Puff { let x: Double, z: Double, vx: Double, phase: Double }
    private let hx: Double
    let puffs: [Puff]
    private(set) var time = 0.0
    /// Each puff's `mesh.position`, in the mist group's frame.
    private(set) var positions: [V3]
    /// `material.opacity`: MIST_DAY in daylight to MIST_NIGHT at full night.
    private(set) var opacity = MIST_DAY

    init?(_ site: AmbientSection) {
        guard site.exists else { return nil }
        hx = site["hx"].num
        puffs = site["puffs"].list.map { Puff(x: $0["x"].num, z: $0["z"].num, vx: $0["vx"].num, phase: $0["phase"].num) }
        positions = [V3](repeating: V3(0, 0, 0), count: puffs.count)
        place()
    }
    private func place() {
        for (k, p) in puffs.enumerated() {
            // Drift along X and wrap, bobbing a little.
            var x = p.x + p.vx * time
            x = jsFmod(jsFmod(x + hx, 2 * hx) + 2 * hx, 2 * hx) - hx
            positions[k] = V3(x, 0.18 + 0.05 * sin(time * 0.6 + p.phase), p.z)
        }
    }
    /// Advance the mist. `dark` is 0 in daylight and 1 at full night.
    func update(_ dt: Double, _ dark: Double = 0) {
        time += dt
        place()
        opacity = MIST_DAY + (MIST_NIGHT - MIST_DAY) * dark
    }
    func pose(kit: Kit) {
        guard let mist = kit.node("graveyard-mist") else { return }
        for (k, p) in positions.enumerated() {
            guard let puff = kit.node("graveyard-mist-puff-\(k)", under: mist) else { continue }
            puff.setPosition(p.x, p.y, p.z)
            // The puffs share one material baked at MIST_DAY; the node's opacity multiplies it.
            puff.opacity = Float(opacity / MIST_DAY)
        }
    }
}

// MARK: city/roadside.js

/// The roadside business. The baked city has the gas station (city/gasstation.js), whose one moving
/// part is its pylon sign (`GasSign` below). The car wash's (city/carwash.js: the brushes' spinners, the round sign at SIGN_SPIN and
/// the curtain's `0.22 * sin(clock * 2.1)`) is not ported: it is not in the baked city or the kit.
final class Roadside {
    let kind: String
    init?(_ site: AmbientSection) {
        guard site.exists else { return nil }
        kind = site.string
    }
    func update(_ dt: Double) {}
    func pose(kit: Kit) {}
}

// MARK: city/gasstation.js — the pylon sign

/// city/gasstation.js `SIGN_FREQ`, `SIGN_DECAY`, `SIGN_KICK`, `SIGN_TILT_MAX`.
private let GAS_SIGN_FREQ = 10.0
private let GAS_SIGN_DECAY = 2.6
private let GAS_SIGN_KICK = 1.65
private let GAS_SIGN_TILT_MAX = 0.3
/// main.js `FOLIAGE_TRUNK_SLACK`, `FOLIAGE_REARM`, `FOLIAGE_MIN_V`, which `driveThroughSign` shares.
private let GAS_SIGN_SLACK = 0.3
private let GAS_SIGN_REARM = 1.5
private let GAS_SIGN_MIN_V = 1.5

/// The gas station's pylon: not solid (out of the collider's boxes), and it leans away along the
/// taxi's travel when the free-driven car goes through its pole, on a damped spring on its 2D tilt
/// (`kickSign`/`update` in city/gasstation.js, `driveThroughSign` in main.js). Posed on the kit's
/// `gas-station-sign-pivot`, which stands at the pole's foot.
final class GasSign {
    let x: Double, z: Double, poleR: Double
    private var inside = false
    private var tiltX = 0.0, tiltZ = 0.0, rateX = 0.0, rateZ = 0.0
    init?(_ site: AmbientSection) {
        guard site.exists else { return nil }
        x = site["x"].num; z = site["z"].num; poleR = site["poleR"].num
    }
    func kick(_ vx: Double, _ vz: Double, _ strength: Double) {
        let len = jsHypot(vx, vz)
        guard len > 0 else { return }
        rateX += vx / len * GAS_SIGN_KICK * strength
        rateZ += vz / len * GAS_SIGN_KICK * strength
    }
    /// main.js `driveThroughSign`.
    func driveThrough(car: Car, active: Bool, bodyR: Double) {
        guard active else { return }
        let reach = bodyR + poleR + GAS_SIGN_SLACK
        let d = jsHypot(car.x - x, car.z - z)
        if d > reach + GAS_SIGN_REARM { inside = false; return }
        if inside || d > reach { return }
        inside = true
        let speed = abs(car.v)
        if car.staged || speed < GAS_SIGN_MIN_V { return }
        kick(cos(car.yaw) * car.v, -sin(car.yaw) * car.v, 0.35 + speed / 16)
    }
    func update(_ dt: Double) {
        if rateX == 0 && rateZ == 0 && tiltX == 0 && tiltZ == 0 { return }
        let k = GAS_SIGN_FREQ * GAS_SIGN_FREQ + GAS_SIGN_DECAY * GAS_SIGN_DECAY
        let n = max(1, Int((dt / (1.0 / 120)).rounded(.up)))
        let h = dt / Double(n)
        for _ in 0..<n {
            rateX += (-k * tiltX - 2 * GAS_SIGN_DECAY * rateX) * h
            rateZ += (-k * tiltZ - 2 * GAS_SIGN_DECAY * rateZ) * h
            tiltX += rateX * h
            tiltZ += rateZ * h
        }
        let t = jsHypot(tiltX, tiltZ)
        if t > GAS_SIGN_TILT_MAX { tiltX *= GAS_SIGN_TILT_MAX / t; tiltZ *= GAS_SIGN_TILT_MAX / t }
        if tiltX * tiltX + tiltZ * tiltZ < 1e-8 && rateX * rateX + rateZ * rateZ < 1e-8 {
            tiltX = 0; tiltZ = 0; rateX = 0; rateZ = 0
        }
    }
    func pose(kit: Kit) {
        guard let pivot = kit.node("gas-station-sign-pivot") else { return }
        let angle = jsHypot(tiltX, tiltZ)
        // Leaning the top toward (tx, tz) is a turn about up × that direction, (tz, 0, -tx).
        pivot.quaternion = angle > 0
            ? simd_quatf(angle: Float(angle), axis: SIMD3<Float>(Float(tiltZ / angle), 0, Float(-tiltX / angle)))
            : simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
    }
}
