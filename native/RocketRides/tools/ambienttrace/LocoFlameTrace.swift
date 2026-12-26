// deps: Game/LocoFlame.swift
import Foundation

// tools/ambienttrace/locoflame.mjs: the same two plumes through the timeline the web wrote.
func traceLocoFlame(_ t: TraceOut) {
    let locoFlame = LocoFlame(palette: t.ambient)
    let racerFlame = LocoFlame(palette: t.ambient, back: CAR_LEN / 2 + 0.05, name: "racer-flame")
    func view(_ flame: LocoFlame) -> J {
        let s = flame.state
        return .o([
            ("state", .o([("heat", .n(s.heat)), ("frame", .i(s.frame)), ("split", .n(s.split)), ("size", .n(s.size)), ("tier", .n(s.tier))])),
            ("group", traceNode(p: flame.groupPosition, q: flame.groupQuaternion, s: flame.groupScale, visible: flame.groupVisible)),
            ("barrels", .a((0..<2).map { n in
                traceNode(p: SIMD3(0, 0, flame.barrelZ[n]), q: quatEuler(0, flame.barrelYaw[n], 0), s: SIMD3(1, 1, flame.barrelWide), visible: flame.barrelVisible[n])
            })),
            ("frames", .a(flame.frameVisible.map { .b($0) })),
            ("twinFrames", .a(flame.twinFrameVisible.map { .b($0) })),
            ("opacity", .n(flame.opacity)),
            ("colors", .a(flame.layerColors.map { .v3($0) })),
        ])
    }
    let consts = J.o([
        ("TAXI_TAILPIPE_BACK", .n(TAXI_TAILPIPE_BACK)), ("TAXI_TAILPIPE_HEIGHT", .n(TAXI_TAILPIPE_HEIGHT)), ("TAXI_ROLL_PIVOT", .n(TAXI_ROLL_PIVOT)),
        ("FLAME_FRAMES", .i(FLAME_FRAMES)), ("FLAME_LEN", .n(FLAME_LEN)), ("FLAME_FRAME_TIME", .n(FLAME_FRAME_TIME)),
        ("FLAME_LAYER_SCALES", .a(FLAME_LAYER_SCALES.map { .nums([$0.0, $0.1]) })),
        ("TAXI_SIDE_PIPES", .o([("back", .n(TAXI_SIDE_PIPES.back)), ("height", .n(TAXI_SIDE_PIPES.height)),
                                 ("side", .n(TAXI_SIDE_PIPES.side)), ("splay", .n(TAXI_SIDE_PIPES.splay))])),
    ])
    for (frame, f) in t.input()["frames"].list.enumerated() {
        var car = LocoFlameCar()
        car.x = f["x"].num; car.z = f["z"].num; car.yaw = f["yaw"].num; car.crashed = f["crashed"].bool
        car.shownBarrel = f["shownBarrel"].num; car.shownFlip = f["shownFlip"].num
        car.shownLift = f["shownLift"].num; car.shownPitch = f["shownPitch"].num
        car.sidePipes = f["sidePipes"].exists ? TAXI_SIDE_PIPES : nil
        let dt = f["dt"].num
        locoFlame.update(dt, car, f["on"].bool, f["surge"].bool, f["size"].num, f["tier"].num)
        var racer = LocoFlameCar()   // NO_CAR
        let r = f["racer"]
        if r.exists { racer.x = r["x"].num; racer.z = r["z"].num; racer.yaw = r["yaw"].num }
        racerFlame.update(dt, racer, f["racerOn"].bool)
        if frame % 2 == 0 {
            t.emit(frame, state: .o([("consts", consts), ("taxi", view(locoFlame)), ("racer", view(racerFlame))]))
        }
    }
}
