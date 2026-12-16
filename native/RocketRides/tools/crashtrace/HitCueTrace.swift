// deps: Game/HitCue.swift
import Foundation

// tools/crashtrace/hitcue.mjs, line for line. The DOM's writes are HitCue.drawn.
func traceHitCue(_ t: TraceOut) {
    let MAX_HP = 100.0
    let HITS: [Int: Double] = [10: 12, 14: 30, 80: 55, 100: 3, 200: 70]
    let DT = 1.0 / 60
    var frameNo = 0
    for which in ["", "chip", "edge", "both"] {
        let mode = HitCue.Mode(chip: which == "chip" || which == "both", edge: which == "edge" || which == "both")
        let cue = HitCue(mode: mode, maxHp: MAX_HP, lowAt: 0.3, midAt: 0.6)
        var hp = MAX_HP
        var everDrawn = false
        for frame in 0...260 {
            let taxi: (x: Double, z: Double)? = frame >= 150 && frame < 170 ? nil : (Double(frame) * 0.21 - 9, 4 - Double(frame) * 0.13)
            if let d = HITS[frame] { hp = max(0, hp - d); cue.hit(damage: d, hp: hp, taxiX: taxi?.x ?? 0, taxiZ: taxi?.z ?? 0) }
            if frame == 230 { cue.clear() }
            if frame == 240 { hp = 80; cue.hit(damage: 20, hp: hp, taxiX: 1, taxiZ: 2) }
            let wasRunning = mode.chip && cue.c.t < 1.2 + 0.35
            cue.update(frame % 30 < 4 ? DT * 0.5 : DT, taxi: taxi)
            if wasRunning { everDrawn = true }
            var out: [(String, J)] = [("mode", .s(which))]
            let d = cue.drawn
            if mode.chip {
                out.append(("chipShown", .b(d.chipShown)))
                out.append(("chipLow", .b(d.chipLow)))
                if everDrawn {
                    out.append(("at", .nums([d.chipAt.x, d.chipAt.y, d.chipAt.z])))
                    out.append(("scale", .n(d.chipScale)))
                    out.append(("opacity", .n(d.chipOpacity)))
                    out.append(("fill", .n(d.fill * 100)))
                    out.append(("lost", .n(d.lost * 100)))
                }
            }
            if mode.edge { out.append(("edge", .n(d.edge))) }
            if mode.chip || mode.edge {
                out.append(("chipT", .n(cue.c.t))); out.append(("edgeT", .n(cue.e.t))); out.append(("strength", .n(cue.e.strength)))
            }
            t.emit(frameNo, state: .o(out))
            frameNo += 1
        }
    }
}
