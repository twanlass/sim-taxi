// The story events' screens (Game/GameStory.swift leaves them on `talk`, `cues` and the two glows):
// the racer's and dispatch's bubbles and the bank rider's "!", the race's labels and money, the
// race's wipe cuts, and the two washes of police light, `#siren-glow` and `#robbery-glow`.
import SwiftUI

enum StoryBridge {
    /// The story's channels onto the HUD's: the bank rider's "!" is a tag on the robber's root, and
    /// gives way (it comes first) to the robber's own line on it once they are in.
    private static let channels: [(String, HUDModel.SpeechChannel)] = [("raceTalk", .raceTalk), ("radio", .radio), ("bankMark", .robberTalk), ("robberLine", .robberTalk), ("eventMark", .eventMark)]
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
        // `#bank-mark.at-edge { visibility: hidden }`: off screen, that rider's arrow on the edge is the mark.
        func hiddenAtEdge(_ name: String, _ t: StoryTalk) -> Bool {
            guard name == "bankMark", let p = t.at().map(screen) else { return false }
            let safe = model.layout?.safe ?? Speech.Insets()
            return Double(p.x) < safe.left || Double(p.x) > Double(size.width) - safe.right
                || Double(p.y) < safe.top || Double(p.y) > Double(size.height) - safe.bottom
        }
        // The bubbles.
        for (name, channel) in channels {
            guard let t = story.talk[name], !hiddenAtEdge(name, t) else {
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
        model.put(\.robberyGlow, rg.visible ? RobberyGlowView.wash(rg) : nil)
    }

}

/// `rgba(r,g,b,a)` as robberyglow.js writes it; transparent when unset.
private func cssRGBA(_ s: String?) -> SIMD4<Double> {
    guard let s, s.hasPrefix("rgba("), s.hasSuffix(")") else { return .zero }
    let v = s.dropFirst(5).dropLast().split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
    return v.count == 4 ? SIMD4(v[0], v[1], v[2], v[3]) : .zero
}

/// `#robbery-glow`: six blooms of the siren's red and blue round the edge of the screen for as long
/// as a getaway runs, each centred on the edge so half of it shows, neighbours in opposite colours.
/// Each bloom is one gradient of the set's mixed colour (`--rob-bloom-a`: `--rob-a` 0%, `--rob-a2`
/// 45%, transparent 100%), the six composited normally inside the element and the element then
/// blended `screen` over the frame: hence the compositing group before the blend.
struct RobberyGlowView: View {
    @ObservedObject var model: HUDModel
    /// (x, y) as fractions of the screen and which set (a true, b false), clockwise from the top.
    /// The element's custom properties as robberyglow.js last wrote them.
    static func wash(_ rg: RobberyGlow) -> HUDModel.RobberyGlowWash {
        HUDModel.RobberyGlowWash(
            radius: CGFloat((Double(rg.style["--rob-w"]?.dropLast(2) ?? "") ?? 130)),
            a: cssRGBA(rg.style["--rob-a"]), a2: cssRGBA(rg.style["--rob-a2"]),
            b: cssRGBA(rg.style["--rob-b"]), b2: cssRGBA(rg.style["--rob-b2"]))
    }
    private static let spots: [(Double, Double, Bool)] = [(0.5, 0, true), (1, 0.28, false), (1, 0.72, true),
                                                          (0.5, 1, false), (0, 0.72, true), (0, 0.28, false)]

    var body: some View {
        if let glow = model.robberyGlow, model.inRun {
            GeometryReader { geo in
                ZStack {
                    ForEach(0..<RobberyGlowView.spots.count, id: \.self) { k in
                        // The first CSS layer is the top one: drawn last.
                        let s = RobberyGlowView.spots[RobberyGlowView.spots.count - 1 - k]
                        bloom(UnitPoint(x: s.0, y: s.1), s.2 ? glow.a : glow.b, s.2 ? glow.a2 : glow.b2, glow.radius)
                    }
                }
                .frame(width: geo.size.width, height: geo.size.height)
            }
            .compositingGroup()
            .blendMode(.screen)
            .allowsHitTesting(false)
        }
    }

    /// `transparent` at 100% is rgba(0,0,0,0); CSS interpolates gradients in premultiplied colour, so
    /// the hue holds all the way out (a clear copy of the shoulder's colour does the same here).
    private func bloom(_ at: UnitPoint, _ c: SIMD4<Double>, _ c2: SIMD4<Double>, _ radius: CGFloat) -> some View {
        Rectangle().fill(RadialGradient(
            stops: [.init(color: Color(rgb: c.x, c.y, c.z, c.w), location: 0), .init(color: Color(rgb: c2.x, c2.y, c2.z, c2.w), location: 0.45),
                    .init(color: Color(rgb: c2.x, c2.y, c2.z, 0), location: 1)],
            center: at, startRadius: 0, endRadius: radius))
    }
}
