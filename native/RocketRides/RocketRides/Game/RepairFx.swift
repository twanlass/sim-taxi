import Foundation
import simd

// game/repairfx.js: the depot at work on the taxi behind its shut door. A welder strikes arcs at
// random spots across the doorway; each arc lights two additive quads (a pool of light on the
// apron, `repair-glow-pool`, and the gap under the door, `repair-glow-gap`), throws sparks out
// under the door and kicks up grit.
//
// Both quads are unlit, vertexColors (weldFlash scaled per vertex: the pool fades out from the door
// and to its sides, the gap is brighter low), transparent, depthWrite off, AdditiveBlending,
// renderOrder 6, all of which the kit's draws carry. `opacity` is the arc's level, written as the
// node's `materialOpacity` (GameFx.pose: the bake caught it at 0), and they are hidden under 0.01.
// The gap is in the bloom's emissive set as 'bay'. Their geometry is static (baked in the kit).

private let ARC_MIN = 0.35
private let ARC_MAX = 0.85
private let REST_MIN = 0.2
private let REST_MAX = 0.5
private let ARC_FLOOR = 0.55
private let GLOW_DECAY = 32.0
private let SPARK_RATE = 60.0
private let SPARK_REACH = 1.6
private let SPARK_LIFT = 1.5
private let STRIKE_SPARKS = 6
private let DUST_RATE = 5.0
private let DUST_SCALE = 0.45
private let WELD_SPREAD = 0.7

final class RepairFx {
    /// city/garage.js `site`: the door curtain's x, the door's centre z and its width.
    struct Site { var curtainX: Double, doorZ: Double, doorW: Double }
    let pool = CrNode("repair-glow-pool")
    let gap = CrNode("repair-glow-gap")
    private let site: Site
    private let fx: CrashFx
    private let rng: Rng
    /// city/garage.js APRON_Y: the forecourt's surface.
    private let apronY: Double
    private let grit = CrashPalette.repairDust
    private var isWorking = false
    private var arc = false
    private var clock = 0.0
    private var weldZ: Double
    private(set) var glow = 0.0
    private var sparkDebt = 0.0
    private var dustDebt = 0.0

    /// main.js L2968: `rng: makeRng(runSeed + 135)`.
    init(site: Site, apronY: Double, fx: CrashFx, rng: Rng) {
        self.site = site; self.apronY = apronY; self.fx = fx; self.rng = rng
        weldZ = site.doorZ
        for mesh in [pool, gap] { mesh.visible = false; mesh.opacity = 0 }
    }
    private func newWeld() {
        arc = true
        clock = rng.range(ARC_MIN, ARC_MAX)
        weldZ = site.doorZ + rng.jitter(site.doorW / 2 * WELD_SPREAD)
        fx.sparksBurst(site.curtainX + 0.08, apronY, weldZ, Double.pi, STRIKE_SPARKS, 0, SPARK_REACH, SPARK_LIFT)
    }
    private func setGlow(_ level: Double) {
        glow = level
        for mesh in [pool, gap] {
            mesh.opacity = level
            mesh.visible = level > 0.01
        }
    }
    func start() {
        isWorking = true
        newWeld()
        for _ in 0..<4 {
            fx.dustAdd(site.curtainX + 0.3, site.doorZ + rng.jitter(site.doorW * 0.35), Double.pi, DUST_SCALE * 1.4, 0.5, grit, apronY + 0.15, 0.8)
        }
    }
    func stop() {
        isWorking = false
        arc = false
    }
    func update(_ dt: Double) {
        if !isWorking {
            if glow > 0 { setGlow(glow * exp(-GLOW_DECAY * dt)) }
            return
        }
        clock -= dt
        if clock <= 0 {
            if arc {
                arc = false
                clock = rng.range(REST_MIN, REST_MAX)
            } else {
                newWeld()
            }
        }
        if arc {
            setGlow(ARC_FLOOR + (1 - ARC_FLOOR) * rng.next())
            sparkDebt += SPARK_RATE * dt
            let n = Int(sparkDebt.rounded(.down))
            sparkDebt -= Double(n)
            for _ in 0..<n {
                fx.sparksBurst(site.curtainX + 0.08, apronY, weldZ + rng.jitter(0.25), Double.pi, 1, 0, SPARK_REACH, SPARK_LIFT)
            }
        } else {
            setGlow(glow * exp(-GLOW_DECAY * dt))
        }
        dustDebt += DUST_RATE * dt
        while dustDebt >= 1 {
            dustDebt -= 1
            fx.dustAdd(site.curtainX + 0.25, site.doorZ + rng.jitter(site.doorW * 0.4), Double.pi, DUST_SCALE, 0.3, grit, apronY + 0.12, 0.6)
        }
    }
    func working() -> Bool { isWorking }
}
