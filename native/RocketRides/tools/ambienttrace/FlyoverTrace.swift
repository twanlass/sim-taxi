// deps: Game/Flyover.swift
import Foundation

// tools/ambienttrace/flyover.mjs, line for line.
func traceFlyover(_ t: TraceOut) {
    let flyover = Flyover(rng: Rng(TRACE_RUN + 155))
    for frame in 0...43200 {
        flyover.update(1.0 / 60)
        if frame == 40000 && !flyover.state.active { flyover.launch() }
        if frame % 20 == 0 {
            let s = flyover.state
            let shown = flyover.placedFade
            t.emit(frame, state: .o([
                ("state", .o([("active", .b(s.active)), ("cooldown", .n(s.cooldown)), ("flights", .i(s.flights)), ("t", .n(s.t)), ("s", .n(s.s)),
                              ("yaw", .n(s.yaw)), ("alt", .n(s.alt)), ("offset", .n(s.offset)), ("bobPhase", .n(s.bobPhase)),
                              ("rollPhase", .n(s.rollPhase)), ("fade", .n(s.fade))])),
                ("PROP_SPIN", .n(PROP_SPIN)),
                ("trailRoll", .nums([0, 0.4, 2.1, -1.3].map(trailRoll))),
                ("plane", traceNode(p: flyover.position, q: flyover.quaternion, visible: flyover.visible)),
                ("blade", traceNode(p: V3(3.2, 0, 0), q: quatEuler(flyover.bladeRotationX, 0, 0))),
                ("opacity", .o([("body", .n(shown)), ("blade", .n(shown)), ("trails", .n(shown)), ("disc", .n(0.11 * shown))])),
            ]), buf: .o([("trails", .f32(flyover.trailPositions))]))
        }
    }
}
