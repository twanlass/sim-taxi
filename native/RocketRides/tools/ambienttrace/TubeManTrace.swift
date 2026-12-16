// deps: Game/TubeMan.swift
import Foundation

// tools/ambienttrace/tubeman.mjs, line for line.
func traceTubeMan(_ t: TraceOut) {
    let man = TubeMan(rng: Rng(TRACE_RUN + 331))
    func sample(_ frame: Int) {
        var names = ["tube-man-holder"]
        names += (0..<7).map { "tube-man-joint-\($0)" }
        names += (0..<7).map { "tube-man-bone-\($0 + 1)" }
        for n in 0..<2 { names.append("tube-man-arm-\(n)"); names += (0..<3).map { "tube-man-arm-\(n)-\($0)" } }
        t.emit(frame, state: .o([
            ("joints", .a(man.jointQ.map { .q4($0) })),
            ("girth", .a(man.girth.map { .nums([$0, 1, $0]) })),
            ("armRoot", .a(man.armRootQ.map { .q4($0) })),
            ("armChain", .a(man.armChainQ.map { .a($0.map { .q4($0) }) })),
            ("names", .a(names.map { .s($0) })),
        ]))
    }
    sample(-1)
    for frame in 0...14400 {
        let dt = frame % 97 == 0 ? 0.05 : frame % 211 == 0 ? 1.0 / 30 : 1.0 / 60
        if frame == 5000 { man.settle() } else { man.update(dt) }
        if frame % 20 == 0 { sample(frame) }
    }
}
