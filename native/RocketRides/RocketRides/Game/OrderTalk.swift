import Foundation
import simd

// game/ordertalk.js: the drive-through's subtitles. The speaker clip (`driveThru`, 10.4 s) is four
// lines; each shows when its voice starts, types over the voice's own length and comes down when
// the next breath starts. The first two are tagged on the order board, the last two on the window.

struct OrderLine { let at: Double; let said: Double; let end: Double; let where_: String; let line: String }
let ORDER_LINES = [
    OrderLine(at: 0.3, said: 1.66, end: 1.95, where_: "board", line: "Welcome to {Dub Burger}."),
    OrderLine(at: 2.05, said: 4.11, end: 4.6, where_: "board", line: "Mmhmm. Uh-huh. Yeah."),
    OrderLine(at: 4.72, said: 5.69, end: 7, where_: "window", line: "Cash or {Bitcoin}?"),
    OrderLine(at: 7.7, said: 9.1, end: 10.4, where_: "window", line: "Here ya go. Later."),
]
/// Where in the clip the food is handed over (`HANDOVER_AT`): the lunch rush's visit starts it here.
let ORDER_HANDOVER_AT = 7.6
let ORDER_TITLE = "Dub Burger"

final class OrderTalk {
    private(set) var open = false
    let bubble: SpeechModel
    /// Where each tag points, in the world.
    let anchors: [String: SIMD3<Double>]
    private let project: (Double, Double, Double) -> SIMD2<Double>
    private var t: Double? = nil
    private(set) var showing = -1

    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, host: SpeechModel.Host = SpeechModel.Host(), site: LotSite) {
        bubble = SpeechModel(host: host)
        self.project = project
        let TAG_Y = KERB_H + 1.6
        anchors = [
            "board": SIMD3(site.wallX1 + 0.28, TAG_Y, site.orderZ),
            "window": SIMD3(site.wallX1 + 0.1, TAG_Y, site.pickupZ),
        ]
    }
    /// The clip has just started (main.js `driveThruSpeaker`, when `burgerRun.holdsTaxi()` turns true).
    func start() {
        t = 0
        showing = -1
    }
    /// The clip was faded out, or the run ended.
    func stop() {
        t = nil
        showing = -1
        open = false
        bubble.hide()
    }
    func update(_ dt: Double, over: Bool = false) {
        bubble.update(dt)
        if t == nil { return }
        if over {
            stop()
            return
        }
        t! += dt
        if showing + 1 < ORDER_LINES.count, t! >= ORDER_LINES[showing + 1].at {
            let next = ORDER_LINES[showing + 1]
            showing += 1
            open = true
            let a = anchors[next.where_]!
            let project = self.project
            bubble.show(ORDER_TITLE, next.line, { project(a.x, a.y, a.z) })
            bubble.pace(next.said - next.at)
        }
        // `ORDER_LINES[showing]` is undefined before the first line; `state.open` is false then.
        if open && t! >= ORDER_LINES[showing].end {
            open = false
            bubble.hide()
            if showing == ORDER_LINES.count - 1 { t = nil }
        }
    }
}
