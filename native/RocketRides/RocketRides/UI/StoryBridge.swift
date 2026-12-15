// The story events' screens (Game/GameStory.swift leaves them on `talk`, `cues` and the two glows):
// the racer's and dispatch's bubbles and the bank rider's "!", the race's labels and money, the
// race's wipe cuts, and the two washes of police light, `#siren-glow` and `#robbery-glow`.
import SwiftUI

enum StoryBridge {
    /// The story's channels onto the HUD's: the bank rider's "!" is a tag on the robber's root, and
    /// gives way (it comes first) to the robber's own line on it once they are in.
    private static let channels: [(String, HUDModel.SpeechChannel)] = [("raceTalk", .raceTalk), ("radio", .radio), ("bankMark", .robberTalk), ("robberLine", .robberTalk)]
    /// The id each channel last went up with, so a new line restarts the typewriter and a moving
    /// talker only moves the tag.
    private static var shown: [String: (story: Int, hud: Int)] = [:]

    /// Each frame, after GameBridge's own feed.
    static func feed(_ game: Game, _ model: HUDModel, size: CGSize) {
        guard let story = game.story else { return }
        func screen(_ p: SIMD3<Double>) -> CGPoint {
            let q = game.camera.project(p)
            return CGPoint(x: (q.x + 1) / 2 * size.width, y: (1 - q.y) / 2 * size.height)
        }
        // The bubbles.
        for (name, channel) in channels {
            guard let t = story.talk[name] else {
                if shown[name] != nil { shown[name] = nil; model.say(channel, nil) }
                continue
            }
            let anchor = t.at().map(screen)
            if let s = shown[name], s.story == t.id, model.bubbles[channel]?.id == s.hud {
                // A moving talker moves its tag alone (AnchorLive), not every view on the model.
                model.anchorLive.put(channel, anchor)
                continue
            }
            model.anchorLive.put(channel, anchor)
            var b = HUDModel.SpeechBubble(id: 0, title: t.title, line: t.line, anchor: anchor,
                                          tapDismisses: t.tapDismisses, tagOnly: t.tagOnly, quest: t.quest, replies: t.replies)
            b.id = model.nextBubbleId()
            model.say(channel, b)
            shown[name] = (t.id, b.id)
        }
        // The one-shots.
        for cue in story.takeCues() {
            switch cue {
            case .label(let text, let cls, let ms, let center):
                let at = center.map { CGPoint(x: size.width / 2, y: size.height * $0) }
                model.popLabel(text, cls: cls, ms: ms ?? HUDModel.LABEL_RISE_MS, at: at)
            case .earning(let amount, let at):
                model.popEarning(amount, to: at.map(screen), size: size)
            case .wipe(let holdMs, let atBlack):
                model.cut(holdMs: holdMs, atBlack)
            case .haptic(let name):
                Haptics.shared.tap(name)
            }
        }
        // robberline.js's pool (`#robber-spot`): round the taxi while the robber's line stops the
        // world, at 1.4 up (the middle of the car's flank, the tutorial's own aim).
        if story.robberLineOpen {
            let taxi = game.traffic.taxi
            let px = size.height / (2 * game.camera.viewZoom())
            let spot = HUDModel.Spotlight(center: screen(SIMD3(taxi.x, 1.4, taxi.z)),
                                          r0: CGFloat((Tutorial.POOL_CLEAR * px).rounded()), r1: CGFloat((Tutorial.POOL_EDGE * px).rounded()))
            if model.spotLive.robber != spot { model.spotLive.robber = spot }
        } else if model.spotLive.robber != nil {
            model.spotLive.robber = nil
        }
        // The glows.
        model.put(\.sirenGlow, story.sirenGlow.visible ? story.sirenGlow.wash.map {
            HUDModel.SirenGlow(center: CGPoint(x: $0.x, y: $0.y), radius: $0.radius, red: $0.red, blue: $0.blue)
        } : nil)
        let rg = story.robberyGlow
        model.put(\.robberyGlow, rg.visible ? HUDModel.RobberyGlowWash(
            radius: CGFloat((Double(rg.style["--rob-w"]?.dropLast(2) ?? "") ?? 130)),
            aRed: rg.wash.a.red, aBlue: rg.wash.a.blue, bRed: rg.wash.b.red, bBlue: rg.wash.b.blue) : nil)
    }

}

/// `#robbery-glow`: six blooms of the siren's red and blue round the edge of the screen for as long
/// as a getaway runs, each centred on the edge so half of it shows, neighbours in opposite colours.
struct RobberyGlowView: View {
    @ObservedObject var model: HUDModel
    /// (x, y) as fractions of the screen and which set (a true, b false), clockwise from the top.
    private static let spots: [(Double, Double, Bool)] = [(0.5, 0, true), (1, 0.28, false), (1, 0.72, true),
                                                          (0.5, 1, false), (0, 0.72, true), (0, 0.28, false)]

    var body: some View {
        if let glow = model.robberyGlow, model.inRun {
            GeometryReader { geo in
                ZStack {
                    ForEach(0..<RobberyGlowView.spots.count, id: \.self) { k in
                        let s = RobberyGlowView.spots[k]
                        let red = s.2 ? glow.aRed : glow.bRed
                        let blue = s.2 ? glow.aBlue : glow.bBlue
                        bloom(UnitPoint(x: s.0, y: s.1), 226, 75, 60, red, glow.radius)
                        bloom(UnitPoint(x: s.0, y: s.1), 77, 155, 255, blue, glow.radius)
                    }
                }
                .frame(width: geo.size.width, height: geo.size.height)
            }
            .blendMode(.screen)
            .allowsHitTesting(false)
        }
    }

    private func bloom(_ at: UnitPoint, _ r: Double, _ g: Double, _ b: Double, _ k: Double, _ radius: CGFloat) -> some View {
        Rectangle().fill(RadialGradient(
            stops: [.init(color: Color(rgb: r, g, b, k), location: 0), .init(color: Color(rgb: r, g, b, k * 0.45), location: 0.45),
                    .init(color: Color(rgb: r, g, b, 0), location: 1)],
            center: at, startRadius: 0, endRadius: radius))
    }
}
