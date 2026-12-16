// deps: Game/Chopper.swift
import Foundation

// tools/ambienttrace/chopper.mjs, line for line.
func traceChopper(_ t: TraceOut) {
    var washes: [J] = []
    let chopper = Chopper(rng: Rng(TRACE_RUN + 233), section: t.ambient.section("chopper"), onWash: { x, z, y, yaw, power, count, startSize in
        washes.append(.nums([x, z, y, yaw, power, Double(count), startSize ?? -1]))
    })
    func held(_ frame: Int) -> Bool { (frame >= 4200 && frame < 5400) || (frame >= 21000 && frame < 21600) }
    for frame in 0...50400 {
        chopper.update(1.0 / 60, hold: held(frame))
        if frame == 44000 && chopper.state.mode == "away" { chopper.visit() }
        if frame % 10 == 0 {
            let s = chopper.state
            t.emit(frame, state: .o([
                ("state", .o([("mode", .s(s.mode)), ("visits", .i(s.visits)), ("landings", .i(s.landings)), ("cooldown", .n(s.cooldown)),
                              ("t", .n(s.t)), ("x", .n(s.x)), ("y", .n(s.y)), ("z", .n(s.z)), ("side", .n(s.side)), ("yaw", .n(s.yaw)),
                              ("roll", .n(s.roll)), ("pitch", .n(s.pitch)), ("speed", .n(s.speed)), ("rotor", .n(s.rotor)),
                              ("rotorRate", .n(s.rotorRate)), ("inbound", .n(s.inbound)), ("departYaw", .n(s.departYaw)),
                              ("idleLeft", .n(s.idleLeft)), ("washDebt", .n(s.washDebt)), ("fade", .n(s.fade))])),
                ("consts", .o([("CRUISE_ALT", .n(CHOPPER_CRUISE_ALT)), ("ROTOR_FLIGHT", .n(ROTOR_FLIGHT)), ("WEST_MARGIN", .n(WEST_MARGIN)),
                               ("HELI_SKID_DROP", .n(HELI_SKID_DROP))])),
                ("washes", .a(washes)),
                ("group", traceNode(p: chopper.position, q: chopper.quaternion, visible: chopper.visible)),
                ("mainHub", traceNode(p: V3(0.1, 1.35, 0), q: quatEuler(0, chopper.mainHubRotationY, 0))),
                ("tailHub", traceNode(p: V3(-3.85, 0.85, 0.24), q: quatEuler(0, 0, chopper.tailHubRotationZ))),
                ("beacon", .b(chopper.beaconVisible)),
                ("castShadow", .b(chopper.castsShadow)),
                ("opacity", .o([("body", .n(chopper.shownFade)), ("mainBlade", .n(chopper.shownFade)), ("tailBlade", .n(chopper.shownFade)),
                                ("mainDisc", .n(chopper.mainDiscOpacity)), ("tailDisc", .n(chopper.tailDiscOpacity)),
                                ("lamp", .n(chopper.shownFade)), ("halo", .n(chopper.haloOpacity))])),
            ]))
            washes = []
        }
    }
}
