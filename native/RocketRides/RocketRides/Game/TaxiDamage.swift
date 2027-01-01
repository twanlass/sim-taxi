import Foundation
import simd

// game/taxidamage.js: what the taxi's health looks like. Three tiers off `hp / maxHp`: hit at all
// (a loose lamp, steam), under BOOT_FRACTION (the boot flapping, a bumper dragging and sparking,
// a rattle), under SMOKE_FRACTION (smoke, a lean). The lids and lamps are small integrators
// shared with the ambient cars (game/cardamage.js).

// ?hits=classic is not ported: these are the default thresholds.
let BOOT_FRACTION = 0.8      // MID
let SMOKE_FRACTION = 0.6     // LOW
let CRITICAL = 0.34
private let PLUME_EVERY = 0.04
private let PLUME_SIZE = 0.8
private let SMOKE_Y = TAXI_DECK_Y + 0.1
private let SMOKE_AHEAD = 1.1
private func smokeDrift(_ moving: Double) -> Double { 0.15 + 0.85 * moving }
private let FLASH_TIME = 0.3
private let TD_FLASH_PEAK = 0.55
// The repair-me pulse: from the smoke line (60%, where one hit can first be the wreck) down the body beats red, twice and then a rest, until mended.
private let PULSE_EVERY = 1.5
private let PULSE_BEAT = 0.27
private let PULSE_GAP = 0.33
private let PULSE_PEAK = 0.6
// The last-hit pulse: even and fast, from the HP a rear-end takes (24, or 12 with the ram bar on).
let LAST_HIT = 0.24
private let LAST_EVERY = 0.4
private let LAST_BEAT = 0.32
private let LAST_PEAK = 0.75
func criticalPulse(_ t: Double, _ last: Bool = false) -> Double {
    if last {
        let at = t.truncatingRemainder(dividingBy: LAST_EVERY)
        if at >= LAST_BEAT { return 0 }
        let s = sin(Double.pi * (at / LAST_BEAT))
        return LAST_PEAK * s * s
    }
    let at = t.truncatingRemainder(dividingBy: PULSE_EVERY)
    let beat = at < PULSE_GAP ? at : at - PULSE_GAP
    if beat >= PULSE_BEAT { return 0 }
    let s = sin(Double.pi * (beat / PULSE_BEAT))
    return PULSE_PEAK * s * s
}
private let WEAR_FIRST = 0.3
private let WEAR_SPREAD = 0.6
private let CORNER_KEYS = ["1,1", "1,-1", "-1,1", "-1,-1"]
private let STEAM_SLOW = 0.26
private let STEAM_FAST = 0.14
private let STEAM_SIZE = 0.8
private let STEAM_BURST = 5
private let LAMP_G = 30.0
private let LAMP_C = 1.6
private let LAMP_ACCEL = 0.9
private let LAMP_ROAD_KICK = 3.0
let LAMP_HIT_KICK = 6.0
private let LAMP_SWING_OUT = 1.2
private let LAMP_SWING_IN = 0.35
private let LAMP_CLACK = 0.45
let BOOT_REST = 0.6
private let BOOT_MAX = 1.35
private let BOOT_K = 55.0
private let BOOT_C = 3.0
private let BOOT_SLAM = 0.55
private let BOOT_ROAD = (0.12, 0.35)
private let BOOT_ROAD_KICK = 7.0
private let BOOT_ACCEL = 1.2
let BOOT_HIT_KICK = 14.0
let HOOD_REST = 0.45
let HOOD_POP = 11.0
private let SPARK_EVERY = 0.045
let SPARK_MIN_V = 2.5
private let SMOKE_SLOW = 0.2
private let SMOKE_FAST = 0.06
private let TD_LEAN = 0.07
private let LEAN_SINK = 0.05
private let RATTLE = 0.035
private let RATTLE_BOB = 0.03

final class DamageLid { var angle: Double, v: Double, roadIn: Double, rest: Double; var open = false
    init(angle: Double, v: Double, roadIn: Double, rest: Double) { self.angle = angle; self.v = v; self.roadIn = roadIn; self.rest = rest } }
final class DamageLamp { let end: Double, side: Double; var angle = 0.0, v: Double, roadIn: Double
    init(end: Double, side: Double, v: Double, roadIn: Double) { self.end = end; self.side = side; self.v = v; self.roadIn = roadIn } }

/// A hinged lid (boot or bonnet) on a spring, knocked about by the road and by the car's own
/// acceleration, slamming at both stops.
func stepLid(_ lid: DamageLid, _ dt: Double, _ moving: Double, _ accel: Double, _ rng: () -> Double) {
    lid.roadIn -= dt
    if lid.roadIn <= 0 && moving > 0.05 {
        lid.roadIn = BOOT_ROAD.0 + (BOOT_ROAD.1 - BOOT_ROAD.0) * rng()
        lid.v += (rng() - 0.35) * 2 * BOOT_ROAD_KICK * moving
    }
    lid.v += max(-40, min(40, accel)) * BOOT_ACCEL * dt
    lid.v += (-BOOT_K * (lid.angle - lid.rest) - BOOT_C * lid.v) * dt
    lid.angle += lid.v * dt
    if lid.angle < 0 {
        lid.angle = 0
        lid.v = -lid.v * BOOT_SLAM
    }
    if lid.angle > BOOT_MAX {
        lid.angle = BOOT_MAX
        lid.v = -lid.v * BOOT_SLAM
    }
}
/// A lamp hanging on its wire: a pendulum, clacking against the body on one side.
func stepLamp(_ lamp: DamageLamp, _ dt: Double, _ moving: Double, _ accel: Double, _ rng: () -> Double) {
    lamp.roadIn -= dt
    if lamp.roadIn <= 0 && moving > 0.05 {
        lamp.roadIn = BOOT_ROAD.0 + (BOOT_ROAD.1 - BOOT_ROAD.0) * rng()
        lamp.v += (rng() - 0.5) * 2 * LAMP_ROAD_KICK * moving
    }
    let a = max(-40, min(40, accel))
    lamp.v += (-LAMP_G * sin(lamp.angle) - LAMP_C * lamp.v - a * LAMP_ACCEL * cos(lamp.angle)) * dt
    lamp.angle += lamp.v * dt
    let lo = lamp.end > 0 ? -LAMP_SWING_IN : -LAMP_SWING_OUT
    let hi = lamp.end > 0 ? LAMP_SWING_OUT : LAMP_SWING_IN
    if lamp.angle < lo {
        lamp.angle = lo
        lamp.v = -lamp.v * LAMP_CLACK
    }
    if lamp.angle > hi {
        lamp.angle = hi
        lamp.v = -lamp.v * LAMP_CLACK
    }
}
func looseLamp(_ end: Double, _ side: Double, _ rng: () -> Double) -> DamageLamp {
    DamageLamp(end: end, side: side, v: end * LAMP_HIT_KICK, roadIn: rng() * 0.3)
}

/// What the damage asks of game/dust.js and game/sparks.js (their own argument orders).
struct CrashFx {
    /// dust.add(x, z, yaw, scale, spread, tint, y, drift); `drift` nil where the web passes none.
    var dustAdd: (_ x: Double, _ z: Double, _ yaw: Double, _ scale: Double, _ spread: Double, _ tint: CV3, _ y: Double, _ drift: Double?) -> Void = { _, _, _, _, _, _, _, _ in }
    /// sparks.burst(x, y, z, yaw, count, speed, {reach, lift}).
    var sparksBurst: (_ x: Double, _ y: Double, _ z: Double, _ yaw: Double, _ count: Int, _ speed: Double, _ reach: Double?, _ lift: Double?) -> Void = { _, _, _, _, _, _, _, _ in }
}

/// createTaxiDamage. main.js L4095: `damage: traffic.taxiDamage, group: traffic.taxiGroup,
/// taxi: traffic.taxi, maxHp: TAXI_HP, sparks, dust, roadY: ROAD_Y` (classic and tint both false,
/// so the `classic` and `tint` branches are not ported), `rng` Math.random.
final class TaxiDamage {
    let damage: TaxiDamageRig
    let group: CrNode
    let taxi: Car
    let maxHp: Double
    let fx: CrashFx
    let roadY: Double
    let rng: () -> Double
    private let smokeLight = CrashPalette.damageSmokeLight
    private let smokeDark = CrashPalette.damageSmokeDark
    private var hits = 0
    private var corners: [(key: String, n: Int)] = []     // a Map: insertion order matters below
    private var worst = (end: -1.0, side: 1.0)
    private var side = 1.0
    private var phase = 0.0
    private var sparkIn = 0.0, smokeIn = 0.0, plumeIn = 0.0
    private var lamps: [(key: String, lamp: DamageLamp)] = []
    private var mirrorsOff = Set<Double>()
    private let boot = DamageLid(angle: BOOT_REST, v: 0, roadIn: 0, rest: BOOT_REST)
    private let hood = DamageLid(angle: 0, v: 0, roadIn: 0.1, rest: HOOD_REST)
    private var lastV = 0.0
    private var flashT = Double.infinity
    private var pulseT = -1.0
    /// Which red pulse the hand has been told of: 1 the slow one, 2 the last hit's. One beat as each comes on and no more:
    /// a car is red for a minute at a time, and a buzz that never stops is one nobody feels.
    private var felt = 0
    var onHeart: () -> Void = {}
    /// Shown as good as new without being it (`preview`), so nothing beats.
    private var mended = false
    private var steamIn = 0.0
    private var wornAt = 1.0

    init(damage: TaxiDamageRig, taxi: Car, maxHp: Double, fx: CrashFx, roadY: Double, rng: @escaping () -> Double = { mathRandom() }) {
        self.damage = damage; group = damage.group; self.taxi = taxi; self.maxHp = maxHp
        self.fx = fx; self.roadY = roadY; self.rng = rng
    }
    private func fraction() -> Double { (taxi.hp ?? maxHp) / maxHp }
    /// Whether the next square hit is the wreck: which of the two red pulses the car wears.
    func lastHit() -> Bool { hits > 0 && fraction() <= armored(LAST_HIT, taxi.armor) }
    private func bump(_ key: String) {
        if let k = corners.firstIndex(where: { $0.key == key }) { corners[k].n += 1 } else { corners.append((key, 1)) }
    }
    // The chipped paint: the corners that were hit at `w`, the rest at a spread of it.
    private func wear(_ f: Double? = nil) {
        let f = f ?? fraction()
        let w = hits != 0 ? min(1, WEAR_FIRST + (1 - WEAR_FIRST) * (1 - f)) : 0
        var levels: [String: Double] = [:]
        for key in CORNER_KEYS { levels[key] = corners.contains { $0.key == key } ? w : WEAR_SPREAD * w * w }
        damage.setWear(levels)
    }
    func tier() -> Int {
        if hits == 0 { return 0 }
        let f = fraction()
        return f <= SMOKE_FRACTION ? 3 : f <= BOOT_FRACTION ? 2 : 1
    }
    /// After a hit and before a reset, for what hangs on the trunk (PartLoss.swift).
    var onHit: () -> Void = {}, onReset: () -> Void = {}
    /// A bump at world (x, z). main.js L4133 wraps this to rumble a gamepad first (not ported).
    func hit(_ x: Double, _ z: Double, rearEnd: Bool = false) {
        let dx = x - taxi.x
        let dz = z - taxi.z
        let lx = dx * cos(taxi.yaw) - dz * sin(taxi.yaw)
        let lz = dx * sin(taxi.yaw) + dz * cos(taxi.yaw)
        let key = "\(lx >= 0 ? 1 : -1),\(lz >= 0 ? 1 : -1)"
        defer { onHit() }
        bump(key)
        var top = -1
        for (k, n) in corners {
            if n > top || (n == top && k == key) {
                top = n
                let p = k.split(separator: ",").map { Double($0)! }
                worst = (p[0], p[1])
            }
        }
        side = worst.side
        hits += 1
        wear()
        flashT = 0
        let ax = taxi.x + cos(taxi.yaw) * SMOKE_AHEAD
        let az = taxi.z - sin(taxi.yaw) * SMOKE_AHEAD
        for _ in 0..<STEAM_BURST {
            // JS evaluates the arguments left to right: the yaw's draw, then the size's.
            let yaw = taxi.yaw + (rng() - 0.5) * 2
            let size = STEAM_SIZE + 0.3 * rng()
            fx.dustAdd(ax, az, yaw, size, 0.5, smokeLight, roadY + SMOKE_Y, 0.4)
        }
        boot.v -= BOOT_HIT_KICK
        if hood.open {
            hood.v -= BOOT_HIT_KICK
        } else if rearEnd || fraction() <= SMOKE_FRACTION {
            hood.open = true
            hood.angle = 0
            hood.v = HOOD_POP
        }
        let halfW = CAR_W / 2 * TAXI_SCALE, halfLen = CAR_LEN / 2 * TAXI_SCALE
        let flank = abs(lz) / halfW > abs(lx) / halfLen
        let mirrorSide = lz >= 0 ? 1.0 : -1.0
        if flank && !mirrorsOff.contains(mirrorSide) {
            mirrorsOff.insert(mirrorSide)
            damage.setMirror(mirrorSide, false)
            fx.sparksBurst(taxi.x + sin(taxi.yaw) * mirrorSide * halfW, roadY + TAXI_DECK_Y,
                           taxi.z + cos(taxi.yaw) * mirrorSide * halfW, taxi.yaw + mirrorSide * Double.pi / 2, 4, 3, nil, nil)
        }
        if let lamp = lamps.first(where: { $0.key == key })?.lamp {
            lamp.v += (rng() - 0.5) * 2 * LAMP_HIT_KICK
        } else {
            let p = key.split(separator: ",").map { Double($0)! }
            lamps.append((key, looseLamp(p[0], p[1], rng)))
        }
    }
    /// Once a frame, after the traffic has written the taxi's pose into `group` (main.js L9640).
    /// What comes off the hood of a car with `f` of its HP left whose foot is at `at`: steam from the first hit
    /// down to the red line, then smoke, and the plume at the end. The taxi on the garage's lift burns it too.
    func smoke(_ dt: Double, _ f: Double, _ at: CV3, _ yaw: Double, _ moving: Double = 0) {
        let x = at.x + cos(yaw) * SMOKE_AHEAD, y = at.y + SMOKE_Y, z = at.z - sin(yaw) * SMOKE_AHEAD
        if f > SMOKE_FRACTION {
            let worse = min(1, max(0, (1 - f) / (1 - SMOKE_FRACTION)))
            steamIn -= dt
            if steamIn <= 0 {
                steamIn = STEAM_SLOW + (STEAM_FAST - STEAM_SLOW) * worse
                fx.dustAdd(x, z, yaw, STEAM_SIZE + 0.3 * worse, 0.2, smokeLight, y, smokeDrift(moving))
            }
            return
        }
        let worse = min(1, max(0, 1 - f / SMOKE_FRACTION))
        smokeIn -= dt
        if smokeIn <= 0 {
            smokeIn = SMOKE_SLOW + (SMOKE_FAST - SMOKE_SLOW) * worse
            fx.dustAdd(x, z, yaw, 0.9 + 0.5 * worse, 0.25, CM.lerp(smokeLight, smokeDark, worse), y, smokeDrift(moving))
        }
        if f > CRITICAL { return }
        plumeIn -= dt
        if plumeIn <= 0 {
            plumeIn = PLUME_EVERY
            fx.dustAdd(x, z, yaw, PLUME_SIZE, 0.08, smokeDark, y, smokeDrift(moving))
        }
    }
    /// The red on the paint, a frame on: the hit's flash, then the repair-me pulse. On its own because the
    /// garage has to run it too: `update` stands still in there, and a car that drove in mid-beat stayed
    /// solid red for the whole visit.
    func flash(_ dt: Double) {
        if flashT < FLASH_TIME {
            flashT += dt
            let s = sin(Double.pi * 2 * min(1, flashT / FLASH_TIME))
            damage.setFlash(flashT < FLASH_TIME && !mended ? TD_FLASH_PEAK * s * s : 0)
            // The hit's own flash has the paint; the pulse opens on its rest once that is done.
            if pulseT >= 0 { pulseT = lastHit() ? LAST_BEAT : PULSE_GAP + PULSE_BEAT }
        } else if hits > 0 && !mended && fraction() <= SMOKE_FRACTION {
            pulseT = pulseT < 0 ? 0 : pulseT + dt
            damage.setFlash(criticalPulse(pulseT, lastHit()))
            let band = lastHit() ? 2 : 1
            if band > felt { onHeart() }
            felt = band
        } else if pulseT >= 0 {
            pulseT = -1
            damage.setFlash(0)
        }
        if fraction() > SMOKE_FRACTION { felt = 0 }
    }
    func update(_ dt: Double) {
        if taxi.crashed { return }
        let t = tier()
        let v = max(0, taxi.v)
        let moving = min(1, v / 8)
        phase += dt * (5 + v * 0.7)
        if fraction() != wornAt {
            wornAt = fraction()
            wear()
        }
        let accel = dt > 1e-6 ? (v - lastV) / dt : 0
        lastV = v
        flash(dt)
        if t >= 1 { smoke(dt, fraction(), CV3(taxi.x, roadY, taxi.z), taxi.yaw, moving) }
        for (_, lamp) in lamps {
            stepLamp(lamp, dt, moving, accel, rng)
            damage.setLamp(lamp.end, lamp.side, lamp.angle)
        }
        if hood.open {
            stepLid(hood, dt, moving, accel, rng)
            damage.setHood(hood.angle)
        } else {
            damage.setHood(nil)
        }
        // `group.rotation.x += ...` on a group the traffic posed with rotation.set(roll, yaw,
        // pitch, 'YXZ'): the Euler is read back off the quaternion in that order.
        var euler: CV3? = nil
        func rotateX(_ by: Double) {
            var e = euler ?? CM.eulerFromQuat(group.quaternion, "YXZ")
            e.x += by
            euler = e
            group.quaternion = CM.quatFromEuler(e.x, e.y, e.z, "YXZ")
        }
        if t >= 2 {
            stepLid(boot, dt, moving, accel, rng)
            damage.setBoot(boot.angle)
            let lift = 0.06 * moving * max(0, sin(phase * 1.7))
            damage.setBumper(-worst.side, worst.end, lift)
            sparkIn -= dt
            let airborne = taxi.hopFrom != nil
            if v > SPARK_MIN_V && !airborne && lift < 0.02 && sparkIn <= 0 {
                sparkIn = SPARK_EVERY
                let tip = damage.bumperTip()
                fx.sparksBurst(tip.x, roadY, tip.z, taxi.yaw + Double.pi, 2, v * 0.4, nil, nil)
            }
        } else {
            boot.angle = BOOT_REST
            boot.v = 0
            damage.setBoot(nil)
            damage.setBumper(0)
        }
        if t >= 3 {
            rotateX(side * TD_LEAN)
            group.position.y += -LEAN_SINK
        }
        if t >= 2 {
            let shake = RATTLE * moving * (sin(phase * 7.3) * 0.6 + sin(phase * 11.1) * 0.4)
            rotateX(shake)
            group.position.y += RATTLE_BOB * moving * sin(phase * 9.7)
        }
    }
    /// The wreck's last mark (main.js L4279): the corner chipped as if at zero health.
    func scuff(_ x: Double, _ z: Double) {
        let dx = x - taxi.x
        let dz = z - taxi.z
        let lx = dx * cos(taxi.yaw) - dz * sin(taxi.yaw)
        let lz = dx * sin(taxi.yaw) + dz * cos(taxi.yaw)
        bump("\(lx >= 0 ? 1 : -1),\(lz >= 0 ? 1 : -1)")
        hits += 1
        wear(0)
        // `update` stops at the crash, so a beat caught halfway up would stay lit on the wreck.
        flashT = .infinity
        pulseT = -1
        damage.setFlash(0)
    }
    func reset() {
        onReset()
        hits = 0
        mended = false
        lamps.removeAll()
        mirrorsOff.removeAll()
        boot.angle = BOOT_REST
        boot.v = 0
        hood.open = false
        hood.angle = 0
        hood.v = 0
        felt = 0
        corners.removeAll()
        worst = (-1, 1)
        side = 1
        flashT = .infinity
        pulseT = -1
        steamIn = 0
        damage.reset()
    }
    /// Show the car mended without mending it (the garage, trying a repair on), or as it really is again.
    func preview(_ on: Bool) {
        mended = on
        damage.reset()
        if on { return }
        for s in mirrorsOff { damage.setMirror(s, false) }
        wear()
        for (_, lamp) in lamps { damage.setLamp(lamp.end, lamp.side, lamp.angle) }
        damage.setHood(hood.open ? hood.angle : nil)
        if tier() >= 2 {
            damage.setBoot(boot.angle)
            damage.setBumper(-worst.side, worst.end, 0)
        }
    }
    func bootAngle() -> Double { boot.angle }
    func hoodAngle() -> Double? { hood.open ? hood.angle : nil }
    func lampAngle(_ end: Int, _ s: Int) -> Double? { lamps.first(where: { $0.key == "\(end),\(s)" })?.lamp.angle }
}
