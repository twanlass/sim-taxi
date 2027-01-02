// The shell's screens, fed from Game/ShellWire.swift and the crash each frame: the tutorial's
// bubble (`#coach`), its pool (`#spotlight`) and the Loco pill's pulse (`body.coach-boost`); the
// depot's repair line (`#depot-call`) and the drive-through's subtitles (`#order-talk`); the combo
// meter's words off the roof; the hit cue (`#hit-chip`, `#hit-edge`, behind `-hitcue`); the replay's
// cut flash (`#replay .replay-flash`). Per-frame values go to the small live objects, never to a
// published field of HUDModel unless they changed.
import SwiftUI

enum ShellBridge {
    /// What each channel last went up with, so an unchanged line only moves its tag.
    private static var shown: [HUDModel.SpeechChannel: (key: String, hud: Int)] = [:]

    /// Once, from `GameUI.attach`.
    static func attach(_ game: Game, _ model: HUDModel) {
        game.shell?.onCue = { [weak model] cue in
            guard let model else { return }
            switch cue {
            case .comboLanded(let label, let mult):
                // main.js `landCombo`: `popLabel(\`${label} ${formatMult(mult)}\`, 'run-combo')`.
                model.popLabel("\(label) \(formatMult(mult))", cls: ["run-combo"])
            case .comboLost:
                // `comboTag.lost`: the meter's shake. The meter itself rides the fuel gauge, which
                // is hidden on the default path (`body.fuel-bottomless`), so nothing else shows.
                model.comboBroken += 1
            }
        }
        if let hc = game.crash?.hitCue { model.hitCueLive.ticks = [hc.lowAt, hc.midAt] }
    }

    /// Each frame, after GameBridge's own feed.
    static func feed(_ game: Game, _ model: HUDModel, size: CGSize) {
        feedNewMove(game, model)
        // In 180 steps, not every frame: a published value redraws the controls.
        model.put(\.gasBoost, (game.gasBoost.fraction() * 180).rounded(.up) / 180)
        if game.gasCard.isUp(), let layout = model.layout {
            let at = game.traffic.taxi, slot = layout.itemSlot.mid
            model.gasCardLive.put(game.gasCard.pose(taxi: game.screenPoint(at.x, 1.2, at.z), slot: SIMD2(Double(slot.x), Double(slot.y)),
                                                    short: Double(min(size.width, size.height))))
        } else {
            model.gasCardLive.put(nil)
        }
        guard let shell = game.shell else { return }
        func screen(_ p: SIMD2<Double>) -> CGPoint { CGPoint(x: p.x, y: p.y) }
        let robberTalk = game.story?.robberLineOpen ?? false

        // The tutorial. Its bubble and pool are hidden while the robber talks (`body.robber-talk`).
        if let t = shell.tutorial, let coach = shell.coach, coach.isOpen(), !robberTalk {
            let a = t.anchorPoint().map { CGPoint(x: $0.x, y: $0.y) }
            model.anchorLive.putBeside(.coach, coach.perched ? t.besidePoint().map { CGPoint(x: $0.x, y: $0.y) } : nil)
            say(model, .coach, key: "\(coach.serial)", title: coach.title, line: coach.line,
                anchor: coach.tagged || Paper.on ? a : nil, typedOut: coach.cutShort, perched: coach.perched)
        } else if let f = shell.hail.fare, !robberTalk {
            // "Hey! Taxi!" as shift 1 gets going, on the same card (Game/Tutorial.swift `Hail`).
            let k = kerbFor(f)
            func at(_ y: Double) -> CGPoint {
                let p = game.camera.project(SIMD3(k.x, y, k.z))
                return CGPoint(x: (p.x + 1) / 2 * size.width, y: (1 - p.y) / 2 * size.height)
            }
            model.anchorLive.putBeside(.coach, at(Tutorial.RIDER_SIDE_Y))
            say(model, .coach, key: "hail\(shell.hail.serial)", title: "", line: Tutorial.LINES.rider,
                anchor: at(Tutorial.RIDER_TIP_Y), perched: true)
        } else {
            hush(model, .coach)
        }
        if let t = shell.tutorial, t.spotlightOn {
            func px(_ s: String) -> CGFloat { CGFloat(Double(s.dropLast(2)) ?? 0) }
            let s = t.spotlight
            model.spotlight = HUDModel.Spotlight(center: CGPoint(x: px(s.sx), y: px(s.sy)), r0: px(s.r0), r1: px(s.r1))
        } else {
            model.spotlight = nil
        }
        model.put(\.coachBoost, shell.tutorial?.coachBoost ?? false)

        // The depot's line, and its "!" on the garage door afterwards.
        if let d = shell.depotCall, d.bubble.isOpen() {
            let b = d.bubble
            say(model, .depotCall, key: b.tagOnly ? "mark" : "line", title: b.tagOnly ? "" : DEPOT_CALL_TITLE,
                line: b.tagOnly ? "" : DEPOT_CALL_LINE, anchor: b.target().map(screen), tagOnly: b.tagOnly, quest: b.tagQuest)
        } else {
            hush(model, .depotCall)
        }

        // The drive-through's subtitles, each line typed over its voice.
        if let o = shell.orderTalk, o.open, o.showing >= 0 {
            let line = ORDER_LINES[o.showing]
            let text = Speech.parseLine(line.line).text
            say(model, .orderTalk, key: "\(o.showing)", title: ORDER_TITLE, line: line.line, anchor: o.bubble.target().map(screen),
                perChar: Speech.pacedPerChar(text, seconds: line.said - line.at))
        } else {
            hush(model, .orderTalk)
        }

        // The hit cue (`-hitcue`): the chip over the roof and the red edge.
        if let hc = game.crash?.hitCue, hc.mode.chip || hc.mode.edge {
            let d = hc.drawn
            var chip: HitCueLive.Chip? = nil
            if d.chipShown {
                let q = game.camera.project(SIMD3(d.chipAt.x, d.chipAt.y, d.chipAt.z))
                chip = .init(at: CGPoint(x: (q.x + 1) / 2 * size.width, y: (1 - q.y) / 2 * size.height),
                             scale: d.chipScale, opacity: d.chipOpacity, fill: d.fill, lost: d.lost, low: d.chipLow)
            }
            if model.hitCueLive.chip != chip { model.hitCueLive.chip = chip }
            if model.hitCueLive.edge != d.edge { model.hitCueLive.edge = d.edge }
        }

        // The replay's flash on each cut.
        if let crash = game.crash { model.put(\.replayFlash, crash.cutFlashes) }
    }

    private static var lastCard: Date? = nil

    /// newmove.js over the run end: the card's words once, and its keys every frame on wall time
    /// (the world is held still under it). The clip's print is left out (`hasClip` false).
    private static func feedNewMove(_ game: Game, _ model: HUDModel) {
        guard let nm = game.newMove, nm.isOpen(), let card = nm.move() else {
            lastCard = nil
            if model.newMove != nil, model.screen != .newMove { model.newMove = nil }
            if !model.newMoveKeys.keys.isEmpty { model.newMoveKeys.keys = [] }
            if model.newMoveCombo.state.on { model.newMoveCombo.state = .init() }
            return
        }
        let now = Date()
        nm.update(lastCard.map { min(0.1, now.timeIntervalSince($0)) } ?? 0)
        lastCard = now
        let keys = nm.keys.map { k in
            HUDModel.NewMoveKey(id: k.name, pedal: k.id == "brake" ? .brake : .boost, lit: k.isLit, down: k.isDown,
                                hold: k.holdOffset.map { 1 - $0 })
        }
        let shown = HUDModel.NewMove(title: nm.title, line: nm.line, keys: keys.map { var k = $0; k.lit = false; k.down = false; k.hold = nil; return k },
                                     holds: card.def.holds, hasClip: nm.showsClip)
        if model.newMove?.line != shown.line || model.newMove?.title != shown.title { model.newMove = shown }
        if model.screen != .newMove { model.screen = .newMove }
        if model.newMoveKeys.keys != keys { model.newMoveKeys.keys = keys }
        // The combo over the clip: published only when it changes (a landing, the loop's reset).
        let c = nm.combo
        var combo = NewMoveComboLive.State(on: c.on, text: c.text, flameSize: c.flameSize, rolls: c.rolls, leaving: c.leaving,
                                           word: c.word, held: game.clips.film?.held ?? false)
        if let at = c.wordAt { combo.wordAt = CGPoint(x: at.x, y: at.y) }
        let live = model.newMoveCombo
        if live.state != combo {
            if combo.rolls != live.state.rolls { live.landedAt = now }
            live.state = combo
        }
    }

    private static func say(_ model: HUDModel, _ channel: HUDModel.SpeechChannel, key: String, title: String, line: String,
                            anchor: CGPoint?, tagOnly: Bool = false, quest: Bool = false, perChar: Double? = nil, typedOut: Bool = false,
                            perched: Bool = false) {
        model.anchorLive.put(channel, anchor)
        if let s = shown[channel], s.key == key, var b = model.bubbles[channel], b.id == s.hud {
            if typedOut && !b.typedOut {
                b.typedOut = true
                model.bubbles[channel] = b
            }
            return
        }
        var b = HUDModel.SpeechBubble(id: model.nextBubbleId(), title: title, line: line, anchor: anchor,
                                      tagOnly: tagOnly, quest: quest)
        b.perChar = perChar
        b.typedOut = typedOut
        b.perched = perched
        model.say(channel, b)
        shown[channel] = (key, b.id)
    }

    private static func hush(_ model: HUDModel, _ channel: HUDModel.SpeechChannel) {
        guard shown[channel] != nil else { return }
        shown[channel] = nil
        model.say(channel, nil)
        model.anchorLive.put(channel, nil)
        model.anchorLive.putBeside(channel, nil)
    }
}

/// `#hit-chip` and `#hit-edge` (hitcue.js; `-hitcue chip|edge|both`, off by default as on the web).
struct HitCueView: View {
    @ObservedObject var live: HitCueLive
    @ObservedObject var model: HUDModel

    var body: some View {
        if model.inRun && !model.gameOver {
            ZStack(alignment: .topLeading) {
                if live.edge > 0 {
                    // radial-gradient(ellipse 75% 70% at 50% 50%, red 0 at 55%, red a*0.55 at 80%, dark red a at 100%).
                    GeometryReader { g in
                        Rectangle().fill(EllipticalGradient(stops: [
                            .init(color: Color(rgb: 226, 75, 60, 0), location: 0.55),
                            .init(color: Color(rgb: 226, 75, 60, live.edge * 0.55), location: 0.8),
                            .init(color: Color(rgb: 180, 30, 25, live.edge), location: 1),
                        ], center: .center, startRadiusFraction: 0, endRadiusFraction: 1))
                        .frame(width: g.size.width * 0.75 * 2, height: g.size.height * 0.7 * 2)
                        .position(x: g.size.width / 2, y: g.size.height / 2)
                    }
                    .clipped()
                }
                if let c = live.chip {
                    // `.hit-chip`: 48 × 8, ink round it, the red lost chunk under the white (red when low).
                    ZStack(alignment: .leading) {
                        Color(rgb: 18, 20, 28, 0.78)
                        Capsule().fill(Color(hex: 0xE24B3C)).frame(width: 48 * c.lost)
                        Capsule().fill(c.low ? Color(hex: 0xE24B3C) : Color.white).frame(width: 48 * c.fill)
                        ForEach(live.ticks, id: \.self) { k in
                            Rectangle().fill(Color(rgb: 18, 20, 28, 0.78)).frame(width: 1.5).offset(x: 48 * k)
                        }
                    }
                    .frame(width: 48, height: 8)
                    .clipShape(RoundedRectangle(cornerRadius: 5))
                    .background(RoundedRectangle(cornerRadius: 6).fill(Color(rgb: 18, 20, 28, 0.78)).padding(-2))
                    .scaleEffect(c.scale, anchor: .bottom)
                    .opacity(c.opacity)
                    .position(x: c.at.x, y: c.at.y - 4)
                }
            }
            .allowsHitTesting(false)
        }
    }
}

/// `#replay .replay-flash`: white, 0.85 to 0 over FLASH_MS (260) ease-out on each of the replay's cuts.
struct ReplayFlashView: View {
    @ObservedObject var model: HUDModel
    @State private var began: Date? = nil

    /// `-flashat <p>` (with `-uipreview replayflash`): the flash held at that progress, for a still.
    private static let pin: Double? = UserDefaults.standard.string(forKey: "flashat").flatMap(Double.init)
        ?? (UserDefaults.standard.string(forKey: "uipreview") == "replayflash" ? 0.25 : nil)
    private static func level(_ t: Double) -> Double { t >= 1 ? 0 : 0.85 * (1 - CubicBezier.easeOut(t)) }

    var body: some View {
        Group {
            if let p = Self.pin, model.replaying {
                Color.white.opacity(Self.level(p))
            } else if let began, model.replaying {
                TimelineView(.animation) { ctx in
                    Color.white.opacity(Self.level(ctx.date.timeIntervalSince(began) * 1000 / 260))
                }
            }
        }
        .allowsHitTesting(false)
        .onChange(of: model.replayFlash) { _ in began = Date() }
    }
}
