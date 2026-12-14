// deps: Game/Flames.swift Game/LocoFlame.swift
import Foundation

// tools/ambienttrace/flames.mjs, line for line.
func traceFlames(_ t: TraceOut) {
    let DT = 1.0 / 60
    let flames = Flames(rng: Rng(TRACE_RUN + 133))
    for frame in 0...420 {
        let x = Double(frame % 71) * 0.35 - 12
        let z = Double(frame % 43) * 0.5 - 10
        let yaw = Double(frame) * 0.41
        let back = 2.006
        func burst(_ count: Int = 16) { flames.burst(x - cos(yaw) * back, 0.56, z + sin(yaw) * back, yaw, count) }
        if frame == 5 || frame == 70 || frame == 200 { burst() }
        if frame == 100 { burst(6) }
        if frame >= 240 && frame < 250 { burst(16) }
        if frame == 330 { burst(40) }
        flames.update(frame % 40 < 8 ? DT * 0.28 : DT)
        if frame % 3 == 0 { t.emit(frame, buf: .o([("flames", tracePool(flames.set))])) }
    }
}
