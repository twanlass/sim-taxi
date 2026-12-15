import Foundation
import simd

// game/steertip.js: the tip that teaches steering ("Swipe to turn", or "Steer with the stick" over
// the joystick). Not on the default path (main.js builds it only outside free driving).

let TIP_TITLE = "Tip"
let TIP_LINE = "Swipe to {turn}"
let STICK_LINE = "Steer with the {stick}"
private let OVER_ROOF = 3.2
private let TEACH_SWIPES = 2

final class SteerTip {
    let bubble: SpeechModel
    private let at: () -> SIMD2<Double>?
    private let line: String
    private let tagged: Bool
    let swipes: () -> Int
    let canShow: () -> Bool
    private(set) var open = false

    /// `stickTop`: the joystick's top in viewport points, when the tip is about the stick (no tag).
    init(project: @escaping (Double, Double, Double) -> SIMD2<Double>, host: SpeechModel.Host = SpeechModel.Host(), taxi: Car,
         swipes: @escaping () -> Int, canShow: @escaping () -> Bool, stickTop: (() -> SIMD2<Double>?)? = nil) {
        bubble = SpeechModel(host: host)
        at = stickTop ?? { project(taxi.x, OVER_ROOF, taxi.z) }
        line = stickTop != nil ? STICK_LINE : TIP_LINE
        tagged = stickTop == nil
        self.swipes = swipes; self.canShow = canShow
    }
    func update(_ dt: Double) {
        bubble.update(dt)
        let want = canShow() && swipes() < TEACH_SWIPES
        if want && !open {
            open = true
            bubble.show(TIP_TITLE, line, at, tag: tagged)
        } else if !want && open {
            open = false
            bubble.hide()
        }
    }
    func isOpen() -> Bool { open }
}
