// deps: Game/Sparks.swift Game/Carry.swift
import Foundation

// tools/ambienttrace/sparks.mjs, line for line.
func traceSparks(_ t: TraceOut) {
    let ROAD_Y = 0.04
    let DT = 1.0 / 60
    let sparks = Sparks(rng: Rng(TRACE_RUN + 134), palette: t.ambient)
    var owed = 0.0
    for frame in 0...600 {
        let x = Double(frame % 89) * 0.3 - 13
        let z = Double(frame % 53) * 0.45 - 11
        let yaw = Double(frame) * 0.29
        if frame == 10 || frame == 140 {
            let big = frame == 140
            let v = big ? 31 : 17.5
            let deck = big ? 2.0 : 0.0
            let fx = cos(yaw), fz = -sin(yaw), rx = sin(yaw), rz = cos(yaw)
            for (along, track) in [(1.4, 1.02), (-1.3, 1.04)] {
                for side in [-1.0, 1.0] {
                    sparks.burst(x + fx * along + rx * side * track, ROAD_Y + deck, z + fz * along + rz * side * track, yaw, big ? 12 : 6, v)
                }
            }
        }
        if frame == 60 || frame == 61 {
            let floor = ROAD_Y + 0.35
            let normalYaw = Double(frame) * 0.5
            sparks.burst(x, floor + 0.6, z, normalYaw + Double.pi / 2, 13, 0, floor: floor)
            sparks.burst(x, floor + 0.6, z, normalYaw - Double.pi / 2, 13, 0, floor: floor)
        }
        if frame >= 200 && frame < 320 {
            let along = 3 + Double(frame - 200) * 0.1
            owed += 36 * min(1, (along - 3) / 11) * DT
            let n = Int(owed.rounded(.down))
            if n > 0 {
                owed -= Double(n)
                sparks.burst(x, ROAD_Y + 0.6, z, frame % 2 != 0 ? yaw : yaw + Double.pi, n, along, reach: 0.8, floor: ROAD_Y)
            }
        }
        if frame == 360 {
            sparks.burst(x, ROAD_Y + 0.6, z, 1.1 + Double.pi / 2, 14, 6)
            sparks.burst(x, ROAD_Y + 0.6, z, 1.1 - Double.pi / 2, 14, 6)
        }
        if frame == 400 { sparks.burst(x, 1.2, z, yaw) }
        if frame == 430 { sparks.burst(x, 1.2, z, yaw, 9, 40, reach: 0.5, lift: 1.6) }
        if frame == 470 { for k in 0..<5 { sparks.burst(x + Double(k), 0.5, z, yaw + Double(k), 30, 12 * Double(k), floor: 0.1 * Double(k)) } }
        sparks.update(frame % 50 < 10 ? DT * 0.4 : DT)
        if frame % 3 == 0 {
            t.emit(frame, state: .o([("live", .i(sparks.live()))]), buf: .o([("sparks", tracePool(sparks.set))]))
        }
    }
}
