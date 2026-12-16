import Foundation
import simd

// game/windshield.js: the windscreen going out ahead of the taxi (and, without the flash, the
// struck car's glass). One pool of 44 tetrahedra (`windscreen-glass`) and a starburst
// (`windscreen-flash`). Every shard is a closed form of the time since the hit, so the replay can
// `seek` it.

private let GLASS_COUNT = 44
private let Y_LO = 1.25
private let Y_HI = 1.85
private let DROP_SHARE = 0.25
private let FWD_LO = 5.0
private let FWD_HI = 15.0
private let DROP_FWD_LO = 0.5
private let DROP_FWD_HI = 3.0
private let CONE = 0.55
private let UP_LO = 1.0
private let UP_HI = 6.5
private let GLASS_GRAVITY = 30.0
private let GLASS_FLOOR = 0.045
private let GLASS_SKID_KEEP = 0.35
private let GLASS_DRAG = 7.0
private let SIZE_LO = 0.22
private let SIZE_HI = 0.42
private let GLASS_SPIN = 22.0
private let GLINT_POWER_AIR = 6.0
private let GLINT_POWER_REST = 24.0
private let GLINT_AIR_LO = 14.0
private let GLINT_AIR_HI = 30.0
private let GLINT_REST_LO = 1.2
private let GLINT_REST_HI = 3.2
private let FLASH_LIFE = 0.13
private let FLASH_PEAK = 0.6

final class Windshield {
    struct Shard {
        var x0 = 0.0, y0 = 0.0, z0 = 0.0, vx = 0.0, vz = 0.0, vy = 0.0, air = 0.0
        var wx = 0.0, wy = 0.0, wz = 0.0, ax = 0.0, ay = 0.0, az = 0.0, rest = 0.0
        var size = 0.0, phase = 0.0, rateAir = 0.0, rateRest = 0.0
    }
    // LOOK: windscreen-glass. TetrahedronGeometry(1, 0), unlit, transparent, material opacity
    // 0.92, depthWrite off, renderOrder 7. Colour = instanceColor (windscreenGlass lerped to
    // glassGlint by each shard's glint). No per-instance alpha.
    let mesh = CrashPool("windscreen-glass", GLASS_COUNT)
    // LOOK: windscreen-flash. A merged starburst (an octahedron core, radius 0.4, and seven
    // octahedron spikes 1.9 long, every other one 0.6 of that), unlit in windscreenGlass,
    // transparent, AdditiveBlending, depthWrite off, depthTest OFF (it draws over the cab it came
    // out of), renderOrder 7. `flash.opacity` is its material opacity.
    let flash: CrNode?
    private let rng: Rng?
    private let roadY: Double
    private let glass = CrashPalette.windscreenGlass
    private let glint = CrashPalette.glassGlint
    private(set) var sh = [Shard](repeating: Shard(), count: GLASS_COUNT)
    private var fired = false
    private var age = 0.0
    private var dummy = CrDummy()

    /// main.js L3053/3057: `rng: makeRng(runSeed + 919)` for the taxi's, `runSeed + 921` and
    /// `withFlash: false` for the struck car's.
    init(rng: Rng?, roadY: Double = 0, withFlash: Bool = true) {
        self.rng = rng
        self.roadY = roadY
        for k in 0..<GLASS_COUNT {
            mesh.setMatrixAt(k, zeroMatrix)
            mesh.setColorAt(k, glass)
        }
        if withFlash {
            let f = CrNode("windscreen-flash")
            f.scale = CV3(0, 0, 0)
            flash = f
        } else { flash = nil }
    }
    private func random() -> Double { rng?.next() ?? mathRandom() }
    private func between(_ lo: Double, _ hi: Double) -> Double { lo + (hi - lo) * random() }

    func instances() -> [String: InstanceSet] { [mesh.name: mesh.set()] }

    /// `ahead` defaults to ejection.js's START_FWD: the taxi's windscreen.
    func fire(x: Double, z: Double, yaw: Double, scale: Double = 1, ahead: Double = EJECT_START_FWD, drop lower: Double = 0) {
        let fx = cos(yaw)
        let fz = -sin(yaw)
        let rx = -fz
        let rz = fx
        for k in 0..<GLASS_COUNT {
            var s = sh[k]
            let drop = random() < DROP_SHARE
            let across = between(-1, 1)
            s.x0 = x + fx * ahead + rx * across * 0.8
            s.z0 = z + fz * ahead + rz * across * 0.8
            s.y0 = roadY + between(Y_LO, Y_HI) - lower
            let speed = (drop ? between(DROP_FWD_LO, DROP_FWD_HI) : between(FWD_LO, FWD_HI)) * scale
            let a = (across * 0.5 + between(-0.5, 0.5)) * CONE
            let ca = cos(a)
            let sa = sin(a)
            s.vx = (fx * ca + rx * sa) * speed
            s.vz = (fz * ca + rz * sa) * speed
            s.vy = drop ? between(0, UP_LO) : between(UP_LO, UP_HI)
            let h = s.y0 - roadY - GLASS_FLOOR
            s.air = (s.vy + (s.vy * s.vy + 2 * GLASS_GRAVITY * h).squareRoot()) / GLASS_GRAVITY
            s.wx = between(-GLASS_SPIN, GLASS_SPIN)
            s.wy = between(-GLASS_SPIN, GLASS_SPIN)
            s.wz = between(-GLASS_SPIN, GLASS_SPIN)
            s.ax = between(0, Double.pi * 2)
            s.ay = between(0, Double.pi * 2)
            s.az = between(0, Double.pi * 2)
            s.rest = between(0, Double.pi * 2)
            s.size = between(SIZE_LO, SIZE_HI)
            s.phase = between(0, Double.pi * 2)
            s.rateAir = between(GLINT_AIR_LO, GLINT_AIR_HI)
            s.rateRest = between(GLINT_REST_LO, GLINT_REST_HI)
            sh[k] = s
        }
        flash?.position = CV3(x + fx * ahead, roadY + (Y_LO + Y_HI) / 2 - lower, z + fz * ahead)
        fired = true
        age = 0
        pose(0)
    }
    private func pose(_ at: Double) {
        if let flash {
            let f = at >= 0 && at < FLASH_LIFE ? at / FLASH_LIFE : 1
            flash.scale = CV3(repeating: f < 1 ? 0.45 + 0.75 * (1 - pow(1 - f, 3)) : 0)
            flash.opacity = FLASH_PEAK * pow(1 - f, 2)
        }
        if at < 0 {
            for k in 0..<GLASS_COUNT { mesh.setMatrixAt(k, zeroMatrix) }
            return
        }
        for k in 0..<GLASS_COUNT {
            let s = sh[k]
            var g: Double
            if at < s.air {
                let t = at
                dummy.position = CV3(s.x0 + s.vx * t, s.y0 + s.vy * t - 0.5 * GLASS_GRAVITY * t * t, s.z0 + s.vz * t)
                dummy.rotationSet(s.ax + s.wx * t, s.ay + s.wy * t, s.az + s.wz * t)
                g = pow(abs(sin(s.phase + s.rateAir * t)), GLINT_POWER_AIR)
            } else {
                let u = at - s.air
                let slide = GLASS_SKID_KEEP * (1 - exp(-GLASS_DRAG * u)) / GLASS_DRAG
                dummy.position = CV3(s.x0 + s.vx * (s.air + slide), roadY + GLASS_FLOOR, s.z0 + s.vz * (s.air + slide))
                dummy.rotationSet(0, s.rest, 0)
                g = pow(abs(sin(s.phase + s.rateRest * u)), GLINT_POWER_REST)
            }
            dummy.scale = CV3(s.size, s.size * 0.06, s.size * 0.7)
            mesh.setMatrixAt(k, dummy.matrix)
            mesh.setColorAt(k, CM.lerp(glass, glint, g))
        }
    }
    func update(_ dt: Double) {
        if !fired { return }
        age += dt
        pose(age)
    }
    /// The replay's scrub: `at` seconds after the hit (nil: where it really is).
    func seek(_ at: Double? = nil) {
        if !fired { return }
        pose(at ?? age)
    }
    func clear() {
        pose(-1)
        fired = false
        age = 0
    }
    func active() -> Bool { fired }
    /// The last shard down.
    func airTime() -> Double { fired ? sh.map { $0.air }.max()! : 0 }
}
