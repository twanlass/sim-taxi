// deps: Game/Hydraulics.swift
import Foundation

// tools/crashtrace/hydraulics.mjs, line for line.
func traceHydraulics(_ t: TraceOut) {
    let KINDS = ["pump", "bigPump", "nose", "tail", "left", "right", "hop", "nope"]
    let DT = 1.0 / 60
    let h = Hydraulics()
    for frame in 0...600 {
        if frame % 23 == 4 { h.kick(KINDS[(frame / 23) % KINDS.count]) }
        if frame == 60 { h.kick("hop") }
        if frame == 62 { h.kick("hop") }
        if frame == 200 { h.setRest(-0.1, 0.05, -0.03) }
        if frame == 330 { h.setRest() }
        if frame == 450 { h.reset() }
        let dt = frame % 40 == 7 ? 1.0 / 15 : frame % 50 < 6 ? DT * 0.3 : DT
        h.update(dt)
        let s = h.state
        t.emit(frame, state: .o([("lift", .n(s.lift)), ("pitch", .n(s.pitch)), ("roll", .n(s.roll)), ("hop", .n(s.hop)),
                                 ("vLift", .n(s.vLift)), ("vPitch", .n(s.vPitch)), ("vRoll", .n(s.vRoll)), ("vHop", .n(s.vHop)),
                                 ("rest", .nums([s.rest.lift, s.rest.pitch, s.rest.roll])), ("busy", .b(h.busy()))]))
    }
}
