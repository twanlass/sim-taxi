import Foundation
import simd

// game/tubeman.js: the inflatable tube man on the roadside business's corner. A chain of capsules,
// each jointed to the one under it, each joint a spring chasing the air in its own segment. The
// blower blasts in bursts: each one climbs the tube, straightening him from the bottom up until his
// arms are thrown over his head; between them he goes limp and sags, and every few bursts the gap
// runs long enough that he folds right over at the hips. Only the motion is here: the meshes are
// the kit's (`tube-man` and the nodes named in `pose(kit:)`).
//
// He stands where `roadside.site.tubeMan` says, and that is null for a gas station with a pump
// lane, which is what the baked city builds (ambient.json `tubeman.at`): there the web returns a stub
// whose `update` does nothing, and the app should not construct one.
//
// LOOK: the body is one SkinnedMesh (`tube-man-body`, util/rigidskin.js): every vertex follows
// exactly one bone at weight 1 (`skinIndex.x`), bones `tube-man-bone-0...13` in skeleton order (0 the
// blower, 1-7 the body's segments, 8-10 the left arm, 11-13 the right), bind matrices identity. The
// renderer has to draw each piece by its bone's world matrix; `pose` writes the bones' parents and
// the body bones' girth.

/// Body: capsule radius, joint spacing, and how many.
private let SEG = 0.55
private let SEGS = 7
/// The joint the arms hang off.
private let SHOULDER = 4
private let ARM_SEGS = 3
/// The hinge he folds at: his hips.
private let HIP = 3
/// Fully limp angles: the hip, the joint above it, each joint further up, and each below the hip.
private let FOLD_HIP = 1.65
private let FOLD_NEXT = 0.4
private let FOLD_DROOP = 0.08
private let FOLD_LOW = 0.06
/// Spring stiffness at the blower and at the head (1/s²), full; limp, it falls to this share.
private let K_BASE = 150.0
private let K_TIP = 55.0
private let K_LIMP = 0.18
private let ZETA = 0.22
private let ZETA_FOLD = 0.5
/// The blower's rhythm, in seconds: a burst, a gap, and every few bursts a long one.
private let BURST = (0.35, 0.75)
private let GAP = (0.3, 0.7)
private let LONG_GAP = (0.9, 1.4)
private let LONG_EVERY = (3, 6)
/// How fast a segment fills from the one below while it blows, and empties when it stops (1/s).
private let FILL = 22.0
private let DRAIN = 4.5
private let BURST_KICK = 3.2
private let GUST_GAP = (0.12, 0.35)
private let GUST_KICK = 2.0
private let SWAY = 0.12
private let SWAY_W = 5.5
private let ARM_DOWN = 0.25
private let ARM_UP = 2.85
private let ARM_FLAP = 0.35
private let ARM_K = 110.0
private let ARM_ZETA = 0.3
private let ELBOW_FLOP = 0.35
/// A limp segment's girth, as a share of a full one's.
private let SLACK = 0.8

final class TubeMan {
    struct Spring { var k: Double, c: Double, cf: Double; var f = 0.0, fv = 0.0, l = 0.0, lv = 0.0 }
    struct Arm { let side: Double, phase: Double, rate: Double }
    struct ArmSpring { var a = ARM_DOWN, v = 0.0; var e = [0.0, 0.0, 0.0], ev = [0.0, 0.0, 0.0] }

    let rng: Rng
    let arms: [Arm]
    private(set) var springs: [Spring]
    private(set) var armSprings: [ArmSpring]
    private let phase: [Double]
    private(set) var clock = 0.0
    private(set) var air = [Double](repeating: 1, count: SEGS)
    private var blowing = true
    private var switchAt: Double
    private var untilLong: Int
    private var topWasFull = true
    private var lean: Double
    private var leanTo: Double
    private var fold = [0.0, 0.0]
    private var gustAt: Double
    /// Which way he folds: screen-left or screen-right, back over the lot (Math.SQRT1_2).
    private static let SQRT1_2 = (0.5 as Double).squareRoot()
    private static let FOLD_DIRS = [[SQRT1_2, -SQRT1_2], [-SQRT1_2, -SQRT1_2]]

    // What `pose()` writes on the web, kept for `pose(kit:)` and the trace.
    /// `joints[k].quaternion`, k = 0 the identity it is built with.
    private(set) var jointQ = [Q4](repeating: identityQ, count: SEGS)
    /// The body bones' `scale.set(girth, 1, girth)`.
    private(set) var girth = [Double](repeating: 1, count: SEGS)
    /// `arm.root.quaternion` and `arm.chain[k].quaternion` (k = 0 untouched).
    private(set) var armRootQ = [identityQ, identityQ]
    private(set) var armChainQ = [[Q4]](repeating: [Q4](repeating: identityQ, count: ARM_SEGS), count: 2)

    /// `createTubeMan(scene, makeRng(runSeed + 331), spot)` for a non-null spot.
    init(rng: Rng) {
        self.rng = rng
        // `{ phase: rng.range(...), rate: rng.range(...) }`: phase first.
        arms = [-1.0, 1.0].map { side in
            let phase = rng.range(0, Double.pi * 2)
            return Arm(side: side, phase: phase, rate: rng.range(5.2, 6.6))
        }
        springs = (0..<SEGS).map { k in
            let t = Double(k) / Double(SEGS - 1)
            let kk = K_BASE + (K_TIP - K_BASE) * t
            return Spring(k: kk, c: 2 * ZETA * kk.squareRoot(), cf: 2 * ZETA_FOLD * kk.squareRoot())
        }
        armSprings = [ArmSpring(), ArmSpring()]
        let p0 = rng.range(0, 6.3)
        phase = [p0, rng.range(0, 6.3)]
        switchAt = rng.range(BURST.0, BURST.1)
        untilLong = rng.int(LONG_EVERY.0, LONG_EVERY.1)
        lean = rng.next()
        leanTo = lean
        gustAt = rng.range(GUST_GAP.0, GUST_GAP.1)
        // A few seconds in, so he is mid-flail when the run opens.
        update(rng.range(2, 6))
    }

    private func blower(_ dt: Double) {
        if clock >= switchAt {
            blowing = !blowing
            if blowing { switchAt = clock + rng.range(BURST.0, BURST.1) } else {
                untilLong -= 1
                let long = untilLong <= 0
                if long { untilLong = rng.int(LONG_EVERY.0, LONG_EVERY.1) }
                switchAt = clock + (long ? rng.range(LONG_GAP.0, LONG_GAP.1) : rng.range(GAP.0, GAP.1))
                leanTo = rng.next()
            }
        }
        air[0] = blowing ? 1 : 0
        for k in 1..<SEGS {
            if blowing { air[k] += (air[k - 1] - air[k]) * min(1, FILL * dt) } else { air[k] -= air[k] * min(1, DRAIN * dt) }
        }
        lean += (leanTo - lean) * min(1, 2 * dt)
        let a = TubeMan.FOLD_DIRS[0], b = TubeMan.FOLD_DIRS[1]
        let x = a[0] + (b[0] - a[0]) * lean
        let z = a[1] + (b[1] - a[1]) * lean
        let n = jsHypot(x, z)
        fold[0] = x / n
        fold[1] = z / n
    }

    private func step(_ dt: Double) {
        clock += dt
        blower(dt)
        let topFull = air[SEGS - 1] > 0.7
        if topFull && !topWasFull {
            for k in HIP..<SEGS { springs[k].lv += rng.range(-1, 1) * BURST_KICK }
        }
        topWasFull = topFull
        if clock >= gustAt {
            gustAt = clock + rng.range(GUST_GAP.0, GUST_GAP.1)
            let k = rng.int(1, SEGS - 1)
            springs[k].lv += rng.range(-1, 1) * GUST_KICK * (0.4 + 0.6 * Double(k) / Double(SEGS)) * (0.3 + 0.7 * air[k])
            let arm = rng.int(0, 1)
            armSprings[arm].v += rng.range(-1, 1) * GUST_KICK * 1.5 * air[SHOULDER]
        }
        for k in 1..<SEGS {
            var s = springs[k]
            let p = air[k]
            let limp = 1 - p
            let foldTo = limp * (k == HIP ? FOLD_HIP : k == HIP + 1 ? FOLD_NEXT : k > HIP ? FOLD_DROOP : FOLD_LOW)
            let w = 0.4 + 0.6 * (Double(k) / Double(SEGS))
            let swayTo = p * w * SWAY * sin(SWAY_W * clock - 0.9 * Double(k) + phase[0])
            let give = K_LIMP + (1 - K_LIMP) * p
            let kk = s.k * give
            let g = give.squareRoot()
            s.fv += (kk * (foldTo - s.f) - s.cf * g * s.fv) * dt
            s.lv += (kk * (swayTo - s.l) - s.c * g * s.lv) * dt
            s.f += s.fv * dt
            s.l += s.lv * dt
            springs[k] = s
        }
        let shoulderAir = air[SHOULDER]
        for (n, arm) in arms.enumerated() {
            var a = armSprings[n]
            let flap = sin(arm.rate * clock + arm.phase)
            let to = ARM_DOWN + shoulderAir * (ARM_UP - ARM_DOWN) + shoulderAir * ARM_FLAP * flap
            a.v += (ARM_K * (to - a.a) - 2 * ARM_ZETA * ARM_K.squareRoot() * a.v) * dt
            a.a += a.v * dt
            for k in 1..<ARM_SEGS {
                let eTo = ELBOW_FLOP * sin(arm.rate * clock + arm.phase - 1.3 * Double(k)) * (0.4 + 0.6 * shoulderAir)
                a.ev[k] += (45 * (eTo - a.e[k]) - 2 * 0.25 * (45 as Double).squareRoot() * a.ev[k]) * dt
                a.e[k] += a.ev[k] * dt
            }
            armSprings[n] = a
        }
    }

    private func pose() {
        let dx = fold[0], dz = fold[1]
        let foldAxis = V3(dz, 0, -dx)
        for k in 1..<SEGS {
            let s = springs[k]
            jointQ[k] = multiplyQuaternions(axisAngle(foldAxis, s.f), axisAngle(V3(0, 0, 1), s.l))
        }
        for k in 0..<SEGS { girth[k] = SLACK + (1 - SLACK) * air[k] }
        for (n, arm) in arms.enumerated() {
            let a = armSprings[n]
            armRootQ[n] = quatEuler(0.2 * sin(arm.rate * 0.7 * clock + arm.phase), 0, arm.side * a.a)
            for k in 1..<ARM_SEGS { armChainQ[n][k] = quatEuler(0, 0, arm.side * a.e[k]) }
        }
    }

    /// Fixed sub-steps: the springs are stiff enough that a long frame would blow them up.
    func update(_ dt: Double) {
        let n = max(1, Int((dt * 120).rounded(.up)))
        for _ in 0..<n { step(dt / Double(n)) }
        pose()
    }
    func settle() { update(0) }

    /// What the web's `pose()` writes to its objects, onto the kit's nodes of the same names.
    func pose(kit: Kit) {
        guard let root = kit.node("tube-man") else { return }
        func q(_ v: Q4) -> simd_quatf { simd_quatf(ix: Float(v.x), iy: Float(v.y), iz: Float(v.z), r: Float(v.w)) }
        for k in 1..<SEGS { kit.node("tube-man-joint-\(k)", under: root)?.quaternion = q(jointQ[k]) }
        // `bodyMeshes[k]` is joint k's own bone: bone 0 is the blower's, so segment k's is k + 1.
        for k in 0..<SEGS { kit.node("tube-man-bone-\(k + 1)", under: root)?.scale = SIMD3(Float(girth[k]), 1, Float(girth[k])) }
        for n in 0..<2 {
            kit.node("tube-man-arm-\(n)", under: root)?.quaternion = q(armRootQ[n])
            for k in 1..<ARM_SEGS { kit.node("tube-man-arm-\(n)-\(k)", under: root)?.quaternion = q(armChainQ[n][k]) }
        }
    }
}
