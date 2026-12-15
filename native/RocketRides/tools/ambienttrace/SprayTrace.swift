// deps: Game/Spray.swift
import Foundation

// tools/ambienttrace/spray.mjs, line for line.
func traceSpray(_ t: TraceOut) {
    let spray = Spray(rng: Rng(TRACE_SEED + 78))
    let DT = 1.0 / 60
    for frame in 0...600 {
        let x = Double(frame % 83) * 0.3 - 12
        let z = Double(frame % 47) * 0.5 - 12
        let yaw = Double(frame) * 0.21
        let speed = Double(3 + (frame % 31))
        if frame < 360 && frame % 3 == 0 {
            let amount = min(1, (Double(frame % 90) / 60) * 1.25)
            for side in [-1.0, 1.0] { spray.add(x + side, z, yaw, speed, amount, side, 0.25 + Double(frame % 5) * 0.4) }
        }
        if frame == 100 || frame == 380 {
            for wheel in 0..<4 { for _ in 0..<5 { spray.add(x + Double(wheel), z, yaw, speed, 1.5, wheel % 2 != 0 ? 1 : -1, 0.367) } }
        }
        if frame > 400 && frame < 480 && frame % 4 == 0 { for side in [-1.0, 1.0] { spray.add(x, z, yaw, -6, 1.5 * 0.4, side, 0.367) } }
        if frame == 200 { spray.add(x, z, yaw, speed, 0) }
        if frame == 201 { spray.add(x, z, yaw, speed, 0.3) }
        if frame == 500 { for k in 0..<120 { spray.add(x, z, yaw + Double(k), speed, 1.5, 0, 1) } }
        spray.update(frame % 120 > 100 ? DT * 0.4 : DT)
        if frame % 6 == 0 {
            t.emit(frame, state: .o([("live", .i(spray.live())), ("SPRAY_ROAD_Y", .n(SPRAY_ROAD_Y))]), buf: .o([("spray", tracePool(spray.set))]))
        }
    }
}
