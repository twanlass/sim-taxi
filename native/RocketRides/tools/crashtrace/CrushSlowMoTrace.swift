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
        let u = Double(frame % 80) / 79
        let big = launchTimeScale(u, LAUNCH_SLOW_MO_MIN)
        let mega = launchTimeScale(u, MEGA_SLOW_MO_MIN)
        t.emit(frame, state: .o([("scale", .n(scale)), ("active", .b(on.active())), ("off", .n(off.scale(now))), ("offActive", .b(off.active())),
                                 ("launch", .o([("u", .n(u)), ("big", .n(big)), ("mega", .n(mega)), ("plain", .n(launchTimeScale(u))),
                                                ("hang", .n(min(scale, frame % 2 == 1 ? mega : big)))]))]))
    }
}
