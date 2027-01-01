import Foundation
import simd

// main.js's drive-through foliage (`foliageHits` L3226, `driveThroughFoliage()` L3263): a
// free-driven taxi crosses lawns and medians and so goes straight through the trees and the flower
// beds, which have no collision on purpose. Driving into one throws a handful of its leaves up out
// of it (Leaves.burst) and bends a big tree along the car's travel (TreeSway.kick). Every tree the
// city planted, one entry per trunk off its biggest lobe, and every median bed: baked in main.js's
// order by tools/ambientstate/foliage.mjs, since the order is the order two bursts on one frame
// draw from the rng.

/// How close the taxi's middle has to come to a trunk or a bed's middle to be "in" it: the body's
/// own radius plus this much of the crown's. It fires once on the way in and re-arms FOLIAGE_REARM
/// units further out, so a car parked in a hedge does not keep shedding it.
private let FOLIAGE_REACH = 0.55
private let FOLIAGE_TRUNK_SLACK = 0.3
private let FOLIAGE_REARM = 1.5
/// Below this, u/s, the car rolls through a bed rather than through it: nothing comes loose.
private let FOLIAGE_MIN_V = 1.5
/// Where a knocked-off leaf lands: on the lawn or the median's grass, both a kerb up.
private let FOLIAGE_GROUND_Y = KERB_H + 0.09

struct FoliageHit {
    var kind: String          // "tree" or "bed"
    var x: Double, z: Double, y: Double, r: Double
    var color: V3
    /// The trunk post's radius; 0 on the default path (`TREE_WALL = !TREE_SWAY`).
    var post: Double
    /// On a river bank: smaller than the parks' trees, and it bends too.
    var bank = false
    var inside = false
}

final class Foliage {
    var foliageHits: [FoliageHit]
    /// `freeDrive.tune.bodyR`.
    let bodyR: Double
    /// `PALETTE.bloom`, linear.
    let bloom: [V3]

    init(hits: [FoliageHit], bodyR: Double, bloom: [V3]) {
        foliageHits = hits; self.bodyR = bodyR; self.bloom = bloom
    }
    /// From Data/ambient.json: the `foliage` section and the palette.
    convenience init(_ ambient: AmbientData) {
        let s = ambient.section("foliage")
        self.init(hits: s["hits"].list.map {
            FoliageHit(kind: $0["kind"].string, x: $0["x"].num, z: $0["z"].num, y: $0["y"].num, r: $0["r"].num,
                       color: $0["color"].vec3, post: $0["post"].num, bank: $0["bank"].exists && $0["bank"].bool)
        }, bodyR: s["bodyR"].num, bloom: ambient.colors("bloom"))
    }

    /// The fir at the holidays (ambient.json `holidaysway.fir`): the dry bake has the statue where it
    /// stands, so its hit is put in at its place in main.js's order while the holiday city stands.
    private var firAt: Int? = nil

    /// The holiday city's trees (main.js builds `foliageHits` off whichever city it loaded).
    func setHoliday(_ on: Bool, _ ambient: AmbientData) {
        if let at = firAt { foliageHits.remove(at: at); firAt = nil }
        let fir = ambient.section("holidaysway")["fir"]
        guard on, fir.exists else { return }
        let h = fir["hit"]
        let at = min(max(fir["index"].int, 0), foliageHits.count)
        foliageHits.insert(FoliageHit(kind: h["kind"].string, x: h["x"].num, z: h["z"].num, y: h["y"].num, r: h["r"].num,
                                      color: h["color"].vec3, post: h["post"].num), at: at)
        firAt = at
    }

    /// `active` is `freeDrive.active()`. Called every tick before the traffic (main.js L9416).
    func driveThroughFoliage(car: Car, active: Bool, leaves: Leaves?, treeSway: TreeSway?) {
        guard let leaves, !foliageHits.isEmpty, active else { return }
        let body = bodyR
        let speed = abs(car.v)
        let vx = cos(car.yaw) * car.v
        let vz = -sin(car.yaw) * car.v
        for k in foliageHits.indices {
            let f = foliageHits[k]
            // A trunk the car stops against is never reached by its middle: what counts there is
            // coming up against it, FOLIAGE_TRUNK_SLACK past the post's own radius.
            let reach = max(body + f.r * FOLIAGE_REACH, f.post != 0 ? body + f.post + FOLIAGE_TRUNK_SLACK : 0)
            let dx = car.x - f.x
            let dz = car.z - f.z
            if abs(dx) > reach + FOLIAGE_REARM || abs(dz) > reach + FOLIAGE_REARM { foliageHits[k].inside = false; continue }
            let d = jsHypot(dx, dz)
            if d > reach + FOLIAGE_REARM { foliageHits[k].inside = false; continue }
            if f.inside || d > reach { continue }
            foliageHits[k].inside = true
            if car.staged || speed < FOLIAGE_MIN_V { continue }
            bigHit(f, speed, vx, vz, yaw: car.yaw, leaves, treeSway)
        }
    }

    /// main.js `dust.burst` and `controller.kickShake`, for the hit below.
    var dust: ((_ x: Double, _ z: Double, _ yaw: Double, _ count: Int, _ power: Double) -> Void)?
    var kickShake: ((Double) -> Void)?

    /// main.js `bigFoliageHit`: every tree swings, the street's as well as the parks', and the leaves come in
    /// two lots, the shower the car tears off and the ones the crown shakes loose after it has gone.
    private func bigHit(_ f: FoliageHit, _ speed: Double, _ vx: Double, _ vz: Double, yaw: Double, _ leaves: Leaves, _ treeSway: TreeSway?) {
        let k = hitForce(speed)
        if f.kind == "tree" {
            let size = min(1.2, max(0.6, f.r / 1.1))
            treeSway?.shake(f.x, f.z, vx, vz, k, f.y + f.r)
            leaves.burst(f.x, f.y, f.z, f.r, f.color, Int(jsRound(56 * k * size)), vx: vx, vz: vz, groundY: FOLIAGE_GROUND_Y, power: 1 + 0.7 * k)
            leaves.shake(f.x, f.y, f.z, f.r, f.color, Int(jsRound(24 * k * size)), 1.3, vx: vx * 0.2, vz: vz * 0.2, groundY: FOLIAGE_GROUND_Y)
            dust?(f.x, f.z, yaw, Int(jsRound(7 * k)), 0.3 + 0.2 * k)
            kickShake?(0.35 * k * size)
            return
        }
        // A bed is leaves and petals: half its own green, half off its blooms' palette.
        let n = Int(jsRound(14 * k)), power = 0.8 + 0.6 * k
        leaves.burst(f.x, f.y, f.z, f.r, f.color, n, vx: vx, vz: vz, groundY: FOLIAGE_GROUND_Y, power: power)
        for i in 0..<n {
            let tint = bloom[(i + Int(abs(f.x * 7 + f.z * 13).rounded(.down))) % bloom.count]
            leaves.burst(f.x, f.y, f.z, f.r, tint, 1, vx: vx, vz: vz, groundY: FOLIAGE_GROUND_Y, power: power)
        }
    }
}
