// deps: Game/IrisOut.swift
import Foundation

// tools/crashtrace/iris.mjs, line for line. The page's background is IrisOut.painted.
func traceIris(_ t: TraceOut) {
    var now = 0.0
    var pxPerUnit = 7.7
    let project: (Double, Double, Double) -> (x: Double, y: Double) = { x, y, z in (x * 7.7 + 195 - z * 2, z * 6.1 - y * 3.9 + 422) }
    var skips = 0
    let iris = IrisOut(project: project, pxPerUnit: { pxPerUnit }, size: { (390, 844) }, onSkip: { skips += 1 })
    var frame = 0
    func step(_ fn: () -> J) {
        now += frame % 9 == 4 ? 33.4 : 16.7
        let ret = fn()
        let p = iris.painted
        let shown = !iris.hidden && !p.black
        t.emit(frame, state: .o([("ret", ret), ("active", .b(iris.active())), ("done", .b(iris.done())), ("zoom", .n(iris.zoom())),
                                 ("elapsed", .n(iris.elapsed())), ("hidden", .b(iris.hidden)), ("skips", .i(skips)),
                                 ("black", .b(!iris.hidden && p.black)), ("paint", shown ? .nums([p.cx, p.cy, p.r]) : .null)]))
        frame += 1
    }
    let moving: () -> IrisOut.Spot = { IrisOut.Spot(x: 3 + Double(frame) * 0.05, y: 1.1, z: -2 + Double(frame) * 0.02) }
    step { .n(iris.zoom()) }
    step { iris.start(moving, now: now); return .null }
    for _ in 0..<170 { step { .b(iris.tick(now: now)) } }
    step { iris.reset(); return .null }
    step { iris.start({ IrisOut.Spot(x: -4, y: nil, z: 9) }, now: now); return .null }
    for _ in 0..<30 { step { .b(iris.tick(now: now)) } }
    step { iris.tap(); return .null }
    step { .b(iris.tick(now: now)) }
    step { iris.reset(); return .null }
    pxPerUnit = 11.3
    for f in [0, 0.1, 0.35, 0.2, 0.8, 1, 1.4, -0.5, 0.95] { step { iris.track({ IrisOut.Spot(x: 1.5, y: 0.3, z: 2.5) }, f, now: now); return .null } }
    for _ in 0..<60 { step { .b(iris.tick(now: now)) } }
    step { iris.reset(); return .null }
    step { .b(iris.tick(now: now)) }
    step { iris.tap(); return .null }
}
