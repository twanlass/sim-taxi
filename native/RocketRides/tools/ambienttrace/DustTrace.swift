// deps: Game/Dust.swift Game/Carry.swift
import Foundation

// tools/ambienttrace/dust.mjs, line for line.
func traceDust(_ t: TraceOut) {
    let dust = Dust(rng: Rng(TRACE_SEED + 77), wreckSmoke: t.ambient.color("wreckSmoke"))
    let tint = t.ambient.color("wreckSmoke")
    for frame in 0...720 {
        let x = Double(frame % 97) * 0.25 - 12
        let z = Double(frame % 61) * 0.4 - 12
        let yaw = Double(frame) * 0.37
        if frame < 400 && frame % 5 == 0 { for side in [-1.0, 1.0] { dust.add(x + side, z - side, yaw) } }
        if frame == 30 { dust.burst(x, z, yaw, 30, 1.2, ring: 2.2, linger: 1.3, y: DUST_ROAD_Y + 1.5) }
        if frame == 90 { dust.burst(x, z, yaw, 14, 0.85) }
        if frame == 150 { dust.burst(x, z, yaw) }
        if frame == 200 { dust.wreckSmoke(x, z, yaw, 31) }
        if frame == 260 { dust.burst(x, z, Double.pi / 2, 14, 0.7, tint: tint, linger: 1.3) }
        if frame == 300 { dust.add(x, z, yaw, 2.5, 0.6, tint: tint, y: 1.25, drift: 0.5, opacity: 0.4, startSize: 0.9) }
        if frame == 420 { dust.burst(x, z, yaw, 12, 0.6, startSize: 0.8, carry: 6) }
        dust.update(1.0 / 60)
        if frame % 6 == 0 {
            t.emit(frame, state: .o([("DUST_ROAD_Y", .n(DUST_ROAD_Y))]), buf: .o([("dust", tracePool(dust.set))]))
        }
    }
}
