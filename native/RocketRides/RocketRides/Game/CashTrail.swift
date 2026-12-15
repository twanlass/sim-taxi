import Foundation
import simd

// game/cashtrail.js: banknotes fluttering out of the back of the taxi while it boosts with a robber
// aboard. The one thing in the robbery that pays the player in the moment: the bonus does not show
// until the drop-off, and a stream of cash off the back while the pill is held is the payoff
// arriving as it is earned.
//
// Two pools, because cash comes in two weights:
//   - loose notes, a flutter pool: low gravity, heavy drag on both axes, flipped once or twice by
//     the throw and then a falling-leaf swing;
//   - wrapped bundles, a handful per press: thrown heavier, tumbling, one bounce, flopping flat.
//
// Both pools are lit (money reflects, it does not emit) and stay out of the bloom's draw list.
// The state arrays are float32 on the web (`Float32Array`), so they are `[Float]` here and every
// store rounds as the web's does.

/// What the trail reads of the car it is thrown from: the taxi (`Car`), or the bank job's sack.
protocol CashTrailCar {
    var x: Double { get }
    var z: Double { get }
    var yaw: Double { get }
    var v: Double { get }
    var crashed: Bool { get }
}
extension Car: CashTrailCar {}
/// game/bankjob.js's `cut.sack`: `{ x, z, yaw, v, crashed }`.
struct CashTrailSack: CashTrailCar {
    var x = 0.0, z = 0.0, yaw = 0.0, v = 0.0
    var crashed = false
}

final class CashTrail {
    /// The note pool. ~22 notes a second, about half staying ~7s on the road, on top of ~50 in the
    /// air, plus a KICK in one frame; a wrapped slot silently truncates the stream.
    let MAX_NOTES = 160
    /// The burst the press itself throws (halved from 24 with the gust rates).
    let KICK = 12
    /// The gust clock: a gust runs GUST seconds at GUST_RATE, a lull LULL at LULL_RATE, each drawn
    /// fresh. A flat rate is a rope; the gaps have to be gaps, but not silent.
    let GUST = (0.16, 0.44)
    let LULL = (0.14, 0.42)
    let GUST_RATE = 39.0
    let LULL_RATE = 3.5
    /// Seconds a note is in the air, and the last fraction of that spent fading.
    let LIFE = 2.4
    let FADE_FROM = 0.74
    /// A trail on the road: GROUND_STAY of the notes that come down lie there GROUND_LINGER seconds,
    /// fading over the last GROUND_FADE.
    let GROUND_STAY = 0.5
    let GROUND_LINGER = 7.0
    let GROUND_FADE = 1.5
    // Paper physics: a note launched at 9 u/s covers 9/3.4 = 2.6 units before it stops; the drag on
    // the fall is what makes it flutter (about a unit a second) instead of rain.
    let GRAVITY = 7.0
    let DRAG = 3.4
    let FALL_DRAG = 2.6
    /// The throw's flip: a whole number of half turns in FLIP_T seconds, easing out, so it always
    /// comes out lying flat.
    let FLIP_T = 0.5
    let FLIP_HALVES = (1, 3)
    /// The falling-leaf swing: displaced SWING_AMP·sin φ, tilted SWING_TILT at the extremes, raised
    /// SWING_BOB at the ends, eased in over SWING_IN after the flip. About one rock a second.
    let SWING_HZ = (0.8, 1.3)
    let SWING_AMP = (0.22, 0.45)
    let SWING_TILT = 0.7
    let SWING_BOB = 0.12
    let SWING_IN = 0.3
    let YAW_DRIFT = 1.4
    let YAW_DRAG = 0.8
    // The throw: back out of the tailpipe, a lane wide sideways (4.2), up least.
    let BACK = (5.5, 11.5)
    let SIDE = 4.2
    let UP = (1.6, 4.8)
    /// How much of the taxi's own speed a note keeps (the car drives out from under it).
    let NOTE_CARRY = 0.3
    /// A note, in world units: 6.8 x 3.7px at 7.7px a unit.
    let NOTE_L = 0.88
    let NOTE_W = 0.48
    /// How far each half of a note rises off its centre crease (the baked geometry is a shallow V).
    static let NOTE_FOLD = 0.09
    /// How much of the way to `cashBack` the back of a note is painted (see LOOK below).
    let BACK_FLIP = 0.35
    /// The spread of the note's own face, from `cashNote` down to `cashShade`.
    let FACE_SPREAD = 1.0
    /// How far above the tailpipe the stream starts.
    let LIFT = 0.15
    /// How far above the road surface a settled note or bundle lies.
    let SETTLE = 0.02
    /// How far behind the car's own origin a note appears: the drawn half-length (4.01 / 2).
    let TAIL_BACK = TAXI_TAILPIPE_BACK

    // The bundles.
    let MAX_BUNDLES = 16
    let KICK_BUNDLES = 2
    /// The chance a gust opens with a bundle of its own.
    let GUST_BUNDLE = 0.15
    /// Seconds on the road before it shrinks away, and how long the shrink takes.
    let BUNDLE_LIFE = 7.0
    let BUNDLE_SHRINK = 0.3
    static let BRICK_L = 0.92
    static let BRICK_W = 0.5
    static let BRICK_H = 0.26
    // Brick physics: heavy, little drag, one bounce at RESTITUTION, then it lies down.
    let B_GRAVITY = 24.0
    let B_DRAG = 0.9
    let B_BACK = (3.5, 7.5)
    let B_SIDE = 2.6
    let B_UP = (3.5, 6.0)
    let B_SPIN = (6.0, 11.0)
    let RESTITUTION = 0.32
    /// A landing slower than this does not bounce, it stops.
    let BOUNCE_MIN = 2.2
    /// How quickly a landed brick flops flat and how quickly it stops sliding, both per second.
    let FLOP = 16.0
    let SLIDE = 5.0

    // util/carry.js `CARRY_CAP`, geometry/taxi.js `TAXI_TAILPIPE_HEIGHT`: what the callers add the
    // surface height to before passing `y` (main.js L6846, L7726; bankjob.js L739).
    private let CARRY_CAP = 26.0
    static let TAILPIPE_HEIGHT = 0.42 + CHASSIS_LIFT

    // palette.js, as three holds them (linear).
    private let FACE = effectsColor(0x5FD182)      // cashNote
    private let SHADE = effectsColor(0x3C9A5E)     // cashShade
    /// LOOK: the notes' material. A white, transparent, depthWrite-off, DoubleSide Lambert (not
    /// flat-shaded: real per-face normals, flipped by three on the back face), renderOrder 5, not
    /// frustum-culled, not in the bloom's list, casting no shadow. Its colour node (WebGPU) is
    ///   mix(vInstanceColor * materialColor, BACK_COL, frontFacing ? 0 : BACK_FLIP) / max(vInstanceColor, 1e-4)
    /// which three then multiplies by the instance colour again: a front face shows the instance
    /// colour, a back face that colour mixed 0.35 of the way to `cashBack` (#EDE9CF, linear). The
    /// fragment alpha is multiplied by the per-instance `aAlpha` (`instanceAlpha`, util/gpunodes.js).
    /// The bundles are an opaque `propMaterial({ ao: false })` with baked vertex colours (cashNote
    /// brick, cashBand band), no shadow, no instance colour, no alpha.
    let BACK_COL = effectsColor(0xEDE9CF)          // cashBack

    private let rng: Rng

    // The notes.
    private var life: [Float], age: [Float]
    private var px: [Float], py: [Float], pz: [Float]
    private var vx: [Float], vy: [Float], vz: [Float]
    // Orientation, as a heading about the vertical and a roll about the note's own long axis.
    private var yaw: [Float], yawRate: [Float]
    private var flip: [Float]                       // total roll the throw's flip lands on, k·π
    private var phase: [Float], freq: [Float]       // freq in rad/s
    private var amp: [Float]                        // 0 once landed: the swing is baked into px/pz
    private var stays: [Bool]                       // a note lying on as part of the trail
    // The surface this note settles onto, so a getaway over a bridge lands on the deck.
    private var floor: [Float]
    /// `mesh` ('cashtrail-notes'): matrices, `instanceColor`, and `aAlpha`.
    private(set) var notes = InstanceSet()
    // The web's `dummy` (rotation order 'YXZ'): a dead slot only zeroes its scale, so the matrix it
    // writes keeps the position the dummy was last given.
    private var dummyPosition = SIMD3<Double>(0, 0, 0)
    private var dummyQuaternion = identityQ
    private var dummyScale = SIMD3<Double>(1, 1, 1)

    // The bundle pool.
    private var bLife: [Float]
    private var bx: [Float], by: [Float], bz: [Float]
    private var bvx: [Float], bvy: [Float], bvz: [Float]
    private var bSpin: [Float]
    private var bBounces: [Int], bLanded: [Bool]
    private var bFloor: [Float]
    private var bAxis: [SIMD3<Double>]
    private var bQuat: [SIMD4<Double>], bFlat: [SIMD4<Double>]
    private let UP_AXIS = SIMD3<Double>(0, 1, 0)
    /// `bundleMesh` ('cashtrail-bundles'): matrices only.
    private(set) var bricks = InstanceSet()

    private var next = 0
    private var nextBundle = 0
    private var pending = 0.0      // fractional notes owed, so the rate survives a variable frame length
    // The gust clock. `left` counts the current phase down; a hold that ends resets both, so the
    // next press opens on a gust.
    private var gusting = true
    private var left = 0.0
    // Set by `turnover` when a gust opens with a bundle; paid by `feed`, which has the car.
    private var bundleOwed = false

    /// `createCashTrail(scene, rng)`: main.js L2982 passes `makeRng(runSeed + 211)`.
    init(_ rng: Rng) {
        self.rng = rng
        let n = MAX_NOTES, b = MAX_BUNDLES
        life = [Float](repeating: 0, count: n); age = life
        px = life; py = life; pz = life; vx = life; vy = life; vz = life
        yaw = life; yawRate = life; flip = life; phase = life; freq = life; amp = life; floor = life
        stays = [Bool](repeating: false, count: n)
        bLife = [Float](repeating: 0, count: b)
        bx = bLife; by = bLife; bz = bLife; bvx = bLife; bvy = bLife; bvz = bLife; bSpin = bLife; bFloor = bLife
        bBounces = [Int](repeating: 0, count: b)
        bLanded = [Bool](repeating: false, count: b)
        bAxis = [SIMD3<Double>](repeating: .zero, count: b)
        bQuat = [SIMD4<Double>](repeating: identityQ, count: b)
        bFlat = bQuat

        // Collapsed and painted up front (the web does it so no shader compiles on the getaway's
        // first frame).
        notes.count = n
        notes.matrices = [Float](repeating: 0, count: n * 16)
        notes.colors = [Float](repeating: 0, count: n * 3)
        notes.alphas = [Float](repeating: 0, count: n)
        dummyScale = .zero
        let collapsed = compose(dummyPosition, dummyQuaternion, dummyScale)
        for slot in 0..<n {
            notes.put(slot, collapsed)
            setColor(slot, FACE)
        }
        bricks.count = b
        bricks.matrices = [Float](repeating: 0, count: b * 16)
        for slot in 0..<b { bricks.put(slot, collapsed) }
    }

    private func setColor(_ slot: Int, _ c: SIMD3<Double>) {
        notes.colors[slot * 3] = Float(c.x); notes.colors[slot * 3 + 1] = Float(c.y); notes.colors[slot * 3 + 2] = Float(c.z)
    }

    /// Start the next phase, and answer the rate it runs at.
    @discardableResult
    private func turnover() -> Double {
        gusting = !gusting
        let span = gusting ? GUST : LULL
        left = rng.range(span.0, span.1)
        if gusting && rng.chance(GUST_BUNDLE) { bundleOwed = true }
        return gusting ? GUST_RATE : LULL_RATE
    }

    /// The car's frame. `yaw` is a sim heading: forward is (cos yaw, -sin yaw), right (sin yaw, cos yaw).
    private func frame(_ carYaw: Double) -> (fx: Double, fz: Double, rx: Double, rz: Double) {
        (cos(carYaw), -sin(carYaw), sin(carYaw), cos(carYaw))
    }
    /// `y` is the tailpipe height over the surface the car is on; the floor is recovered from it.
    private func floorFrom(_ y: Double) -> Double { y - CashTrail.TAILPIPE_HEIGHT + ROAD_Y + SETTLE }
    /// util/carry.js `carrySpeed`.
    private func carrySpeed(_ speed: Double) -> Double { min(abs(speed), CARRY_CAP) }

    /// One note, thrown out of the back of a car at (x, y, z) heading `carYaw` at `speed` u/s.
    private func emit(_ x: Double, _ y: Double, _ z: Double, _ carYaw: Double, _ speed: Double) {
        let slot = next
        next = (next + 1) % MAX_NOTES

        let (fx, fz, rx, rz) = frame(carYaw)
        let carry = carrySpeed(speed) * NOTE_CARRY

        let backV = rng.range(BACK.0, BACK.1)
        let side = rng.jitter(SIDE)
        let up = rng.range(UP.0, UP.1)

        life[slot] = Float(LIFE * rng.range(0.8, 1.2))
        age[slot] = 0
        px[slot] = Float(x - fx * TAIL_BACK + rng.jitter(0.18))
        py[slot] = Float(y + LIFT)
        pz[slot] = Float(z - fz * TAIL_BACK + rng.jitter(0.18))
        vx[slot] = Float(-fx * backV + rx * side + fx * carry)
        vy[slot] = Float(up)
        vz[slot] = Float(-fz * backV + rz * side + fz * carry)
        floor[slot] = Float(floorFrom(y))

        yaw[slot] = Float(rng.range(0, Double.pi * 2))
        yawRate[slot] = Float(rng.jitter(YAW_DRIFT))
        let halves = Double.pi * Double(rng.int(FLIP_HALVES.0, FLIP_HALVES.1))
        flip[slot] = Float(halves * (rng.chance(0.5) ? 1 : -1))
        phase[slot] = Float(rng.range(0, Double.pi * 2))
        freq[slot] = Float(Double.pi * 2 * rng.range(SWING_HZ.0, SWING_HZ.1))
        amp[slot] = Float(rng.range(SWING_AMP.0, SWING_AMP.1))
        stays[slot] = false

        // Along the greens, down from `cashNote` toward `cashShade`.
        let t = rng.next()
        setColor(slot, FACE + (SHADE - FACE) * (t * FACE_SPREAD))
        notes.alphas[slot] = 1
    }

    /// One wrapped bundle, thrown heavier and lower than a note.
    private func emitBundle(_ x: Double, _ y: Double, _ z: Double, _ carYaw: Double, _ speed: Double) {
        let slot = nextBundle
        nextBundle = (nextBundle + 1) % MAX_BUNDLES

        let (fx, fz, rx, rz) = frame(carYaw)
        let carry = carrySpeed(speed) * NOTE_CARRY
        let backV = rng.range(B_BACK.0, B_BACK.1)
        let side = rng.jitter(B_SIDE)

        bLife[slot] = Float(BUNDLE_LIFE * rng.range(0.85, 1.15))
        bx[slot] = Float(x - fx * TAIL_BACK)
        by[slot] = Float(y + LIFT)
        bz[slot] = Float(z - fz * TAIL_BACK)
        bvx[slot] = Float(-fx * backV + rx * side + fx * carry)
        bvy[slot] = Float(rng.range(B_UP.0, B_UP.1))
        bvz[slot] = Float(-fz * backV + rz * side + fz * carry)
        bFloor[slot] = Float(floorFrom(y) + CashTrail.BRICK_H / 2)
        bBounces[slot] = 1
        bLanded[slot] = false

        let ax = rng.jitter(1), ay = rng.jitter(1), az = rng.jitter(1)
        var axis = SIMD3(ax, ay, az)
        if axis.x * axis.x + axis.y * axis.y + axis.z * axis.z < 1e-6 { axis = SIMD3(0, 0, 1) }
        // Vector3.normalize: multiply by 1 / (length || 1).
        let len = (axis.x * axis.x + axis.y * axis.y + axis.z * axis.z).squareRoot()
        axis = axis * (1 / (len == 0 ? 1 : len))
        bAxis[slot] = axis
        let spin = rng.range(B_SPIN.0, B_SPIN.1)
        bSpin[slot] = Float(spin * (rng.chance(0.5) ? 1 : -1))
        bQuat[slot] = axisAngle(UP_AXIS, rng.range(0, Double.pi * 2))
    }

    /// The burst the press throws, on top of whatever the hold goes on to feed. From
    /// `kickLocoMode` (main.js L6846) alongside the tailpipe flame and the launch rubber, and once
    /// from the bank job's cut as the robber sets off (bankjob.js L739).
    func kick(_ car: CashTrailCar?, _ y: Double) {
        guard let car, !car.crashed else { return }
        for _ in 0..<KICK { emit(car.x, y, car.z, car.yaw, car.v) }
        for _ in 0..<KICK_BUNDLES { emitBundle(car.x, y, car.z, car.yaw, car.v) }
    }

    /// Feed the stream for one frame. `on` is the whole gate (main.js: the pill is held and there is
    /// a robber in the back). **Feed before `update`**: a note's matrix is only written by the update
    /// pass. `y` is the tailpipe's height over the surface the car is driving on.
    func feed(_ dt: Double, _ on: Bool, _ car: CashTrailCar?, _ y: Double) {
        guard on, let car, !car.crashed else {
            // Reset the clock as well as the accumulator, so the next press opens on a gust.
            pending = 0
            gusting = false
            left = 0
            bundleOwed = false
            return
        }
        // The frame is spent phase by phase, so a gust that ends mid-frame is paid at its own rate
        // and a long stalled frame does not swallow a whole gust.
        var rest = dt
        while rest > 0 {
            if left <= 0 { turnover() }
            let slice = min(rest, left)
            pending += (gusting ? GUST_RATE : LULL_RATE) * slice
            left -= slice
            rest -= slice
        }
        // Capped at the pool, so a stalled frame cannot spend every slot on one tick.
        let count = min(MAX_NOTES, Int(pending.rounded(.down)))
        pending -= Double(count)
        for _ in 0..<count { emit(car.x, y, car.z, car.yaw, car.v) }
        if bundleOwed {
            bundleOwed = false
            emitBundle(car.x, y, car.z, car.yaw, car.v)
        }
    }

    private func updateNotes(_ dt: Double) {
        for slot in 0..<MAX_NOTES {
            if life[slot] <= 0 { continue }

            life[slot] = Float(Double(life[slot]) - dt)
            age[slot] = Float(Double(age[slot]) + dt)
            let spent = 1 - max(0, Double(life[slot])) / LIFE    // 0 fresh, 1 spent

            // Exponential on both axes, so a long frame cannot push a note backwards through zero;
            // on the vertical too, which is what makes this a flutter rather than a fall.
            let keep = exp(-DRAG * dt)
            vx[slot] = Float(Double(vx[slot]) * keep)
            vz[slot] = Float(Double(vz[slot]) * keep)
            vy[slot] = Float((Double(vy[slot]) - GRAVITY * dt) * exp(-FALL_DRAG * dt))

            px[slot] = Float(Double(px[slot]) + Double(vx[slot]) * dt)
            py[slot] = Float(Double(py[slot]) + Double(vy[slot]) * dt)
            pz[slot] = Float(Double(pz[slot]) + Double(vz[slot]) * dt)

            yawRate[slot] = Float(Double(yawRate[slot]) * exp(-YAW_DRAG * dt))
            yaw[slot] = Float(Double(yaw[slot]) + Double(yawRate[slot]) * dt)

            // The flip, easing out onto a whole number of half turns.
            let f = min(1, Double(age[slot]) / FLIP_T)
            var roll = Double(flip[slot]) * (1 - pow(1 - f, 3))
            // ...and the swing, easing in behind it. The swing axis is the note's own width:
            // (sin yaw, cos yaw) is where local +z lands after the heading.
            let env = amp[slot] > 0 ? min(1, max(0, (Double(age[slot]) - FLIP_T) / SWING_IN)) : 0
            let s = sin(Double(phase[slot]) + Double(freq[slot]) * Double(age[slot]))
            let sway = Double(amp[slot]) * s * env
            let dx = sin(Double(yaw[slot])) * sway
            let dz = cos(Double(yaw[slot])) * sway
            // A positive roll about +x drops the +z edge, so the tilt runs against the displacement.
            roll -= SWING_TILT * s * env
            let bob = SWING_BOB * s * s * env

            // Settles rather than bounces: the swing is baked into the position and switched off,
            // and the note lies down on whichever side the flip left up.
            if py[slot] <= floor[slot] && amp[slot] > 0 {
                py[slot] = floor[slot]
                px[slot] = Float(Double(px[slot]) + dx)
                pz[slot] = Float(Double(pz[slot]) + dz)
                vx[slot] = 0
                vy[slot] = 0
                vz[slot] = 0
                yawRate[slot] = 0
                amp[slot] = 0
                age[slot] = Float(max(Double(age[slot]), FLIP_T))
                // Part of the trail now, or not.
                if rng.chance(GROUND_STAY) {
                    stays[slot] = true
                    life[slot] = Float(GROUND_LINGER * rng.range(0.8, 1.2))
                }
            }
            let landed = amp[slot] == 0
            // Back-up, the wings point down, so the crease sits a fold's height up.
            let backUp = Int(jsRound(abs(Double(flip[slot])) / Double.pi)) % 2 == 1

            // Held at full until FADE_FROM, so a note is solid for most of its flight.
            let alpha: Double = stays[slot]
                ? min(1, max(0, Double(life[slot])) / GROUND_FADE)
                : spent < FADE_FROM ? 1 : 1 - (spent - FADE_FROM) / (1 - FADE_FROM)
            notes.alphas[slot] = Float(alpha)

            if life[slot] <= 0 {
                notes.alphas[slot] = 0
                dummyScale = .zero
            } else {
                dummyPosition = SIMD3(
                    Double(px[slot]) + (landed ? 0 : dx),
                    Double(py[slot]) + (landed ? (backUp ? CashTrail.NOTE_FOLD : 0) : bob),
                    Double(pz[slot]) + (landed ? 0 : dz))
                // Heading first, then the roll about the note's own axis ('YXZ').
                dummyQuaternion = quatYXZ(landed ? Double(flip[slot]) : roll, Double(yaw[slot]), 0)
                dummyScale = SIMD3(NOTE_L, 1, NOTE_W)
            }
            notes.put(slot, compose(dummyPosition, dummyQuaternion, dummyScale))
        }
    }

    /// Quaternion.slerp (three r180).
    private func slerp(_ a: SIMD4<Double>, _ qb: SIMD4<Double>, _ t: Double) -> SIMD4<Double> {
        if t == 0 { return a }
        if t == 1 { return qb }
        let (x, y, z, w) = (a.x, a.y, a.z, a.w)
        var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
        var q = qb
        if cosHalfTheta < 0 {
            q = SIMD4(-qb.x, -qb.y, -qb.z, -qb.w)
            cosHalfTheta = -cosHalfTheta
        }
        if cosHalfTheta >= 1.0 { return a }
        let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
        if sqrSinHalfTheta <= Double.ulpOfOne {
            let s = 1 - t
            var r = SIMD4(s * x + t * q.x, s * y + t * q.y, s * z + t * q.z, s * w + t * q.w)
            var l = (r.x * r.x + r.y * r.y + r.z * r.z + r.w * r.w).squareRoot()
            if l == 0 { return identityQ }
            l = 1 / l
            r = SIMD4(r.x * l, r.y * l, r.z * l, r.w * l)
            return r
        }
        let sinHalfTheta = sqrSinHalfTheta.squareRoot()
        let halfTheta = atan2(sinHalfTheta, cosHalfTheta)
        let ratioA = sin((1 - t) * halfTheta) / sinHalfTheta
        let ratioB = sin(t * halfTheta) / sinHalfTheta
        return SIMD4(x * ratioA + q.x * ratioB, y * ratioA + q.y * ratioB, z * ratioA + q.z * ratioB, w * ratioA + q.w * ratioB)
    }

    private func updateBundles(_ dt: Double) {
        for slot in 0..<MAX_BUNDLES {
            if bLife[slot] <= 0 { continue }

            if !bLanded[slot] {
                let keep = exp(-B_DRAG * dt)
                bvx[slot] = Float(Double(bvx[slot]) * keep)
                bvz[slot] = Float(Double(bvz[slot]) * keep)
                bvy[slot] = Float(Double(bvy[slot]) - B_GRAVITY * dt)
                let step = axisAngle(bAxis[slot], Double(bSpin[slot]) * dt)
                bQuat[slot] = multiplyQuaternions(step, bQuat[slot])    // premultiply
            } else {
                // Lying down: slide to a stop and flop flat onto its broad face.
                let keep = exp(-SLIDE * dt)
                bvx[slot] = Float(Double(bvx[slot]) * keep)
                bvz[slot] = Float(Double(bvz[slot]) * keep)
                bQuat[slot] = slerp(bQuat[slot], bFlat[slot], 1 - exp(-FLOP * dt))
                bLife[slot] = Float(Double(bLife[slot]) - dt)           // the clock only runs once it is on the road
            }

            bx[slot] = Float(Double(bx[slot]) + Double(bvx[slot]) * dt)
            by[slot] = Float(Double(by[slot]) + Double(bvy[slot]) * dt)
            bz[slot] = Float(Double(bz[slot]) + Double(bvz[slot]) * dt)

            if by[slot] <= bFloor[slot] && !bLanded[slot] {
                by[slot] = bFloor[slot]
                if bBounces[slot] > 0 && -Double(bvy[slot]) > BOUNCE_MIN {
                    // The thud: one bounce, most of the energy gone, and it comes off turning slower.
                    bBounces[slot] -= 1
                    bvy[slot] = Float(-Double(bvy[slot]) * RESTITUTION)
                    bvx[slot] = Float(Double(bvx[slot]) * 0.6)
                    bvz[slot] = Float(Double(bvz[slot]) * 0.6)
                    bSpin[slot] = Float(Double(bSpin[slot]) * 0.5)
                } else {
                    bvy[slot] = 0
                    bLanded[slot] = true
                    // Flat on its broad face, keeping whatever heading its long axis had.
                    let longAxis = applyQuaternion(SIMD3(1, 0, 0), bQuat[slot])
                    bFlat[slot] = axisAngle(UP_AXIS, atan2(-longAxis.z, longAxis.x))
                }
            }

            // Shrinks away rather than fading: the material is a solid prop.
            let k = bLife[slot] <= 0 ? 0 : min(1, Double(bLife[slot]) / BUNDLE_SHRINK)
            bricks.put(slot, compose(SIMD3(Double(bx[slot]), Double(by[slot]), Double(bz[slot])), bQuat[slot], SIMD3(repeating: k)))
        }
    }

    /// Every tick (main.js L10291, after `spillCash`), by the bank job's cut on its own clock
    /// (bankjob.js L744), and 4 × 15 s by the burn-out (main.js L8819).
    func update(_ dt: Double) {
        updateNotes(dt)
        updateBundles(dt)
    }

    /// The two pools by their web mesh names. A dead slot is a zero 3×3 (util/emptypools.js hides a
    /// pool whose every instance is one).
    func instances() -> [String: InstanceSet] {
        ["cashtrail-notes": notes, "cashtrail-bundles": bricks]
    }

    /// How many notes are in the air, for the tools.
    func live() -> Int { life.reduce(0) { $0 + ($1 > 0 ? 1 : 0) } }
    /// How many bundles are out, for the tools.
    func bundles() -> Int { bLife.reduce(0) { $0 + ($1 > 0 ? 1 : 0) } }
    /// Where each live bundle is, and whether it has come to rest.
    func bundleState() -> [(y: Float, floor: Float, landed: Bool)] {
        (0..<MAX_BUNDLES).filter { bLife[$0] > 0 }.map { (by[$0], bFloor[$0], bLanded[$0]) }
    }
    /// Where each landed live note is resting.
    func noteRest() -> [Float] {
        (0..<MAX_NOTES).filter { life[$0] > 0 && amp[$0] == 0 }.map { py[$0] }
    }
}
