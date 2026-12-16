import Foundation
import simd

// game/ducks.js traced: the Swift side of tools/streettrace/ducks.mjs (the game's pond, then the
// round one the web side made up, each with its own stream).

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    let ponds = J.a(ctx.scenario["ponds"]).map { v -> DuckPond? in
        guard let p = v as? [String: Any] else { return nil }
        return DuckPond(shape: p["shape"] as? String, x: J.d(p["x"]), z: J.d(p["z"]), hx: J.d(p["hx"]), hz: J.d(p["hz"]),
                        rc: J.d(p["rc"]), bank: J.d(p["bank"]), r: J.d(p["r"]), water: J.d(p["water"]))
    }
    let all = ponds.enumerated().map { k, pond in Ducks(rng: Rng(ctx.run + 299 + k), pond: pond) }
    for (k, d) in all.enumerated() { trace.line(0, "P", k, d.ducks.count) }
    for step in 0..<ctx.steps {
        for d in all { d.update(ctx.dt) }
        if step % ctx.every != 0 { continue }
        for (k, d) in all.enumerated() {
            for (i, u) in d.ducks.enumerated() {
                trace.line(step, "D", "\(k).\(i)", u.x, u.y, u.z, u.yaw, u.pitch, u.roll, u.speed, u.phase, u.bobRate,
                           u.dwell, u.dabble, u.tx, u.tz)
            }
            trace.pools(step, d.instances())
        }
    }
}
