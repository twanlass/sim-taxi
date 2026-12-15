// deps: Game/CrushSlowMo.swift
import Foundation

// tools/crashtrace/crushslowmo.mjs, line for line.
func traceCrushSlowMo(_ t: TraceOut) {
    let on = CrushSlowMo()
    let off = CrushSlowMo(enabled: false)
    for frame in 0...400 {
        let now = 1000 + Double(frame) * 16.7
        if frame == 5 || frame == 120 || frame == 150 || frame == 300 { on.start(now); off.start(now) }
        if frame == 260 { on.reset() }
        let holding = frame >= 120 && frame < 190
        let scale = on.scale(now, holding)
        t.emit(frame, state: .o([("scale", .n(scale)), ("active", .b(on.active())), ("off", .n(off.scale(now))), ("offActive", .b(off.active()))]))
    }
}
