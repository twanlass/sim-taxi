// src/game/creditegg.js: the pixel Claude beside his credit, and the easter egg behind him. Tap him
// and a pixel taxi pulls up, he hops in, and it Loco-boosts off the right of the screen; he pops
// back a moment later. This file is the part with no view in it, so it can be traced
// (tools/eggtrace): the grids, their colours, the run's timings, and `pose(at:)`, which is every
// `el.animate(...)` the web starts, as a function of the milliseconds since the tap. The view is
// UI/CreditEggView.swift.
//
// The web runs the egg as setTimeouts that start Web Animations with `fill: 'forwards'`, each one
// overriding the last on the same element. Here that is one timeline: whichever animation the web
// would have running on the element at t is the one evaluated, with its effect-level easing bending
// the whole iteration (`Keyframes.whole`), keyframes linear in between, as WAAPI does.
// Foundation only.
import Foundation

enum CreditEgg {
    static let CELL = 2.0

    /// Claude's pixel mascot: X body, E eye. 11 x 8.
    static let CLAUDE = [
        ".XXXXXXXXX.",
        ".XXXXXXXXX.",
        "XXEXXXXXEXX",
        "XXXXXXXXXXX",
        ".XXXXXXXXX.",
        ".XXXXXXXXX.",
        ".X.X...X.X.",
        ".X.X...X.X.",
    ]

    /// The taxi, facing right: S roof sign, Y body, G glass, K checker and tyres, H headlight, R tail
    /// light. 24 x 13.
    static let TAXI = [
        "..........SSSS..........",
        ".......YYYYYYYYYY.......",
        "......YGGGGYYGGGGGY.....",
        ".....YGGGGGYYGGGGGGY....",
        "....YYGGGGGYYGGGGGGGY...",
        "YYYYYYYYYYYYYYYYYYYYYYYY",
        "RYYYYYYYYYYYYYYYYYYYYYYH",
        "KYKYKYKYKYKYKYKYKYKYKYKY",
        "YKYKYKYKYKYKYKYKYKYKYKYK",
        "YYYYYYYYYYYYYYYYYYYYYYYY",
        "...KKKK..........KKKK...",
        "...KKKK..........KKKK...",
        "....KK............KK....",
    ]

    /// Claude at the wheel, over the front window once he has landed: the same grid as the taxi.
    static let RIDER = [
        "........................",
        "........................",
        "..............XXX.......",
        ".............XXXEX......",
        ".............XXXXXX.....",
    ]

    /// The Loco flame out of the back: O outer, M mid, C core.
    static let FLAME = [
        "..OOO..",
        ".OMMMOO",
        "OMMCCCM",
        ".OMMMOO",
        "..OOO..",
    ]

    /// `COLOURS`, from src/palette.js.
    static let COLOURS: [Character: UInt32] = [
        "X": 0xD97757,   // claudeClay
        "E": 0x141413,   // claudeEye
        "S": 0xF2F0E8,   // taxiSign
        "Y": 0xF5C130,   // taxiBody
        "G": 0x7B93A8,   // glass
        "K": 0x2B2B30,   // taxiTrim
        "H": 0xFFF6D8,   // locoFlameCore
        "R": 0xFF3A26,   // taxiHitFlash
        "O": 0xFF5D18,   // locoFlameOuter
        "M": 0xFF9E12,   // locoFlameMid
        "C": 0xFFF6D8,   // locoFlameCore
    ]

    // The run, in ms from the tap.
    static let PULL_UP = 650.0
    static let HOP = 420.0
    static let REV = 380.0
    static let BOOST = 520.0
    static let AWAY = 700.0
    /// The pop back into his spot (`duration: 260`).
    static let POP = 260.0
    /// When he pops back and the layer goes.
    static let BACK = PULL_UP + HOP + REV + BOOST + AWAY
    /// The sound's close, 800 ms after that.
    static let CLOSE_AFTER = 800.0

    static let PULL_EASE = CubicBezier(x1: 0.2, y1: 0.7, x2: 0.3, y2: 1)
    static let BOOST_EASE = CubicBezier(x1: 0.6, y1: 0, x2: 0.9, y2: 0.6)

    /// index.html `.title-egg-flame`: `left: -14px; top: 10px`, and its flicker
    /// (`title-egg-flicker 120ms steps(2) infinite`, scaleX 1 to 1.5 about its right edge: steps(2)
    /// shows 1 for 60 ms, then 1.25).
    static let FLAME_LEFT = -14.0
    static let FLAME_TOP = 10.0
    static let FLICKER_MS = 120.0

    /// Where the run goes, measured off the mark's box at the tap (in the title screen's own
    /// coordinates) and the screen's width.
    struct Placement: Equatable {
        var markX, markY, markW, markH: Double
        var rootWidth: Double

        var taxiW: Double { Double(TAXI[0].count) * CELL }
        var taxiH: Double { Double(TAXI.count) * CELL }
        var centreX: Double { markX + markW / 2 }
        var centreY: Double { markY + markH / 2 }
        /// The taxi parked with its front window under Claude and its tyres on his feet.
        var parkX: Double { centreX - 15.5 * CELL }
        var y: Double { markY + markH - taxiH }
        var start: Double { -taxiW - 8 * CELL }
        var gone: Double { rootWidth + 12 * CELL }
        /// The hop's landing, relative to his own box: where the rider is drawn.
        var landX: Double { parkX + 16 * CELL - centreX }
        var landY: Double { y + 3.5 * CELL - centreY }
    }

    struct Pose: Equatable {
        /// The layer (taxi, flame, rider) is up.
        var layer = false
        var taxiX = 0.0, taxiY = 0.0
        var flame = false, flameScale = 1.0
        var rider = false
        /// Claude's own transform about his centre, and his opacity.
        var claudeX = 0.0, claudeY = 0.0, claudeScale = 1.0, claudeOpacity = 1.0
    }

    /// The frame `t` ms after the tap. t < 0 or past the pop is Claude at rest.
    static func pose(at t: Double, _ p: Placement) -> Pose {
        var o = Pose()
        guard t >= 0 else { return o }
        if t < BACK {
            o.layer = true
            o.taxiY = p.y
            // The pull-up, then the rev's shudder, then the boost: each fills forwards until the next.
            if t < PULL_UP + HOP {
                o.taxiX = Keyframes.whole(t / PULL_UP, PULL_EASE, [(0, p.start), (1, p.parkX)])
            } else if t < PULL_UP + HOP + REV {
                let u = (t - PULL_UP - HOP) / REV
                let half = CELL / 2
                o.taxiX = Keyframes.linear(u, [(0, p.parkX), (0.25, p.parkX - CELL), (0.5, p.parkX + half), (0.75, p.parkX - half), (1, p.parkX)])
                o.taxiY = p.y + Keyframes.linear(u, [(0, 0), (0.25, -half), (0.5, 0), (0.75, -half), (1, 0)])
            } else {
                let u = (t - PULL_UP - HOP - REV) / BOOST
                o.taxiX = Keyframes.whole(u, BOOST_EASE, [(0, p.parkX), (1, p.gone)])
            }
            // The rider and the flame show as the rev starts; the flicker runs from the tap.
            o.rider = t >= PULL_UP + HOP
            o.flame = o.rider
            o.flameScale = Int((t / (FLICKER_MS / 2)).rounded(.down)) % 2 == 0 ? 1 : 1.25
            // The hop: up and over, shrinking into the window, then gone (and held so).
            if t >= PULL_UP {
                let u = (t - PULL_UP) / HOP
                let e = CubicBezier.easeInOut(min(1, max(0, u)))
                o.claudeX = Keyframes.linear(e, [(0, 0), (0.45, p.landX * 0.5), (0.9, p.landX), (1, p.landX)])
                o.claudeY = Keyframes.linear(e, [(0, 0), (0.45, -10 * CELL), (0.9, p.landY), (1, p.landY)])
                o.claudeScale = Keyframes.linear(e, [(0, 1), (0.45, 0.9), (0.9, 0.4), (1, 0.4)])
                o.claudeOpacity = Keyframes.linear(e, [(0, 1), (0.9, 1), (1, 0)])
            }
        } else if t < BACK + POP {
            // He pops back into his spot: scale 0, 1.2 at 0.6, 1, ease-out over the whole.
            let e = CubicBezier.easeOut((t - BACK) / POP)
            o.claudeScale = Keyframes.linear(e, [(0, 0), (0.6, 1.2), (1, 1)])
        }
        return o
    }

    /// The cells of a grid, one list of (x, y) per colour letter, for drawing as one path a colour.
    static func cells(_ grid: [String]) -> [(colour: UInt32, cells: [(Int, Int)])] {
        var out: [Character: [(Int, Int)]] = [:]
        var order: [Character] = []
        for (y, row) in grid.enumerated() {
            for (x, c) in row.enumerated() where COLOURS[c] != nil {
                if out[c] == nil { order.append(c) }
                out[c, default: []].append((x, y))
            }
        }
        return order.map { (COLOURS[$0]!, out[$0]!) }
    }
}
