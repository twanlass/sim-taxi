// deps: Game/Crane.swift
import Foundation

// tools/ambienttrace/crane.mjs, line for line.
func traceCrane(_ t: TraceOut) {
    let crane = Crane(site: t.ambient.section("crane"), rng: Rng(TRACE_RUN + 547))!
    func sample(_ frame: Int) {
        t.emit(frame, state: .o([
            ("slew", .q4(quatEuler(0, crane.slewYaw, 0))),
            ("trolley", .nums([crane.state.r, 0, 0])),
            ("pendulum", .q4(crane.pendulumQ)),
            ("rope", .n(crane.state.drop)),
            ("load", .o([("y", .n(-crane.state.drop)), ("q", .q4(quatEuler(0, crane.spin, 0)))])),
            ("lamp", .n(crane.lampLevel)),
        ]))
    }
    sample(-1)
    for frame in 0...21600 {
        let dt = frame == 777 ? 0 : frame == 1234 ? 0.25 : frame % 89 == 0 ? 0.05 : 1.0 / 60
        crane.update(dt)
        if frame % 30 == 0 { sample(frame) }
    }
}
