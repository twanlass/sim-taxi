import Foundation

// tools/splashtrace.mjs, line for line: the drop at the same cases, the same fixed step, the same
// samples. Run from native/RocketRides (it reads Data/splash.json and Data/ambient.json).

final class HeardLog: SplashSoundSink {
    var heard: [J] = []
    func play(_ name: String, _ gain: Double) { heard.append(.a([.s("play"), .s(name), .n(gain)])) }
    func fadeLoco(_ seconds: Double) { heard.append(.a([.s("fadeLoco"), .n(seconds)])) }
}

let data = try! SplashData.load(URL(fileURLWithPath: "Data/splash.json"))
let ambient = try! AmbientData(URL(fileURLWithPath: "Data/ambient.json"))
let cases: [(name: String, aspect: Double, hitch: Bool)] = [("phone", 852.0 / 393.0, false), ("square", 1, false), ("hitch", 852.0 / 393.0, true)]
let dir = "build/splash"
let H = data.consts.LOGO_HEIGHT, D = data.consts.DEPTH

for c in cases {
    seedMathRandom(7)
    let out = TraceOut(module: c.name, dir: dir)
    let logo = SplashLogo(data, base: splashLogoBase(c.aspect, logoHeight: H))
    let debris = Debris(logo)
    let pools = SplashPools(ambient: ambient)
    let log = HeardLog()
    let sim = SplashSim(data: data, debris: debris, pools: pools, sound: log, aspect: { c.aspect })
    out.emit(-1, state: .o([
        ("TOUCHDOWNS", .nums(SPLASH_TOUCHDOWNS)), ("BURN_FROM", .n(SPLASH_BURN_FROM)), ("IGNITE", .n(SPLASH_IGNITE)), ("LAND", .n(SPLASH_LAND)),
        ("exitTime", .n(splashExitTime(c.aspect))), ("fadeAt", .n(splashFadeAt(c.aspect))), ("length", .n(splashLength(c.aspect))),
        ("zoom", .n(splashZoom(c.aspect))), ("aim", .v3(splashAim(c.aspect))), ("logoBase", .n(splashLogoBase(c.aspect, logoHeight: H))),
        ("logoBottom", .n(splashLogoBottom(c.aspect, logoHeight: H, depth: D))), ("dropHeight", .n(splashDropHeight(c.aspect))),
        ("LOGO_HEIGHT", .n(H)), ("DEPTH", .n(D)),
        ("homes", .a(logo.pieces.map { .v3($0.home) })),
    ]))
    sim.clock = SPLASH_WAIT_START
    let end = splashLength(c.aspect) + 0.3
    var frame = 0
    while sim.clock < end {
        var dt = 1.0 / 60
        if c.hitch && frame % 37 == 20 { dt = 1.0 / 30 }
        let t = sim.step(dt)
        let p = sim.pose!
        let k = splashPartPose(t)
        let state = J.o([
            ("t", .n(t)), ("dt", .n(dt)), ("hitStop", .n(sim.hitStop)), ("shake", .n(sim.shake)), ("shakeRight", .n(sim.shakeRight)), ("shakeUp", .n(sim.shakeUp)),
            ("touched", .i(sim.touched)), ("ignited", .b(sim.ignited)), ("lastSkid", .n(sim.lastSkid)), ("burning", .b(sim.burning)),
            ("burnPuff", .n(sim.burnPuff)), ("burnRubber", .n(sim.burnRubber)), ("patch", .n(sim.patch)),
            ("pose", .o([("x", .n(p.x)), ("y", .n(p.y)), ("z", .n(p.z)), ("yaw", .n(p.yaw)), ("pitch", .n(p.pitch)), ("roll", .n(p.roll)),
                         ("squash", .n(p.squash)), ("along", .n(p.along)), ("wheelie", .n(p.wheelie)), ("steer", .n(p.steer))])),
            ("debris", .a(debris.state.map { d in
                .a([.n(d.pos.x), .n(d.pos.y), .n(d.pos.z), .n(d.quat.x), .n(d.quat.y), .n(d.quat.z), .n(d.quat.w),
                    .n(d.vel.x), .n(d.vel.y), .n(d.vel.z), .n(d.spin.x), .n(d.spin.y), .n(d.spin.z), .b(d.loose), .b(d.grounded), .b(d.kicked)])
            })),
            ("settled", .b(debris.settled())),
            ("part", .o([("up", .n(k.up)), ("ring", .n(k.ring)), ("drag", .n(k.drag)), ("hop", .n(k.hop)), ("look", .n(k.look)), ("punch", .n(k.punch))])),
            ("heard", .a(log.heard)),
        ])
        log.heard = []
        var buf = J.null
        if frame % 3 == 0 {
            let s = pools.plume.state
            buf = .o([
                ("dust", tracePool(pools.dust.set)), ("sparks", tracePool(pools.sparks.set)), ("flames", tracePool(pools.flames.set)),
                ("rings", tracePool(pools.blast.ringMesh.set())),
                ("skids", .o([("positions", .f32(pools.skids.positions)), ("colors", .f32(pools.skids.colors))])),
                ("plume", .o([
                    ("state", .o([("heat", .n(s.heat)), ("frame", .i(s.frame)), ("split", .n(s.split)), ("size", .n(s.size)), ("tier", .n(s.tier)), ("gas", .n(s.gas))])),
                    ("group", traceNode(p: pools.plume.groupPosition, q: pools.plume.groupQuaternion, s: pools.plume.groupScale, visible: pools.plume.groupVisible)),
                    ("frames", .a(pools.plume.frameVisible.map { .b($0) })),
                    ("opacity", .n(pools.plume.opacity)),
                ])),
            ])
        }
        out.emit(frame, state: state, buf: buf)
        frame += 1
    }
    out.close()
    // TraceOut writes <module>.native.jsonl; the web side wrote <module>.web.jsonl.
    print("\(c.name): \(out.samples) samples, ending at \(String(format: "%.3f", sim.clock)) s")
}
