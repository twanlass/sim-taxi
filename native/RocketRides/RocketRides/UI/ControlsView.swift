// The touch controls on the default path: the steering stick at the bottom left (#stick,
// src/game/joystick.js) and the Loco pill and brake at the bottom right (#boost, #brake; main.js
// L7091–7206 with src/game/pedalzones.js). UIKit takes the touches, because a thumb on the stick
// and a thumb on a pedal are two touches at once and a pedal press can slide from one pedal to the
// other; SwiftUI draws what it reports.
import SwiftUI
import UIKit

extension GameSettings {
    /// `-stick float|follow|classic`, for the launch.
    static let STICK_ASKED = UserDefaults.standard.string(forKey: "stick").flatMap { StickMode(rawValue: $0) }
    /// How a stored `stick` is held: the launch's, else the Stick row's, else the default.
    static func stickMode(_ stored: String?) -> StickMode { STICK_ASKED ?? stored.flatMap { StickMode(rawValue: $0) } ?? StickMode.allCases[0] }
    func stickMode() -> StickMode { GameSettings.stickMode(get().stick) }
}

/// What the fingers are doing, for the drawing.
final class ControlsState: ObservableObject {
    /// `.stick-knob`'s translate.
    @Published var knob = CGSize.zero
    /// `.stick-well`'s: off home while the stick stands where the thumb landed.
    @Published var well = CGSize.zero
    /// `#stick.is-held`.
    @Published var stickHeld = false
    /// The pedal painted `is-held`: claimed by a finger *and* its `hold()` took.
    @Published var heldPedal: Pedal? = nil
    /// `#shop-now.is-held`.
    @Published var shopHeld = false
    /// `#item-slot.is-down`.
    @Published var itemHeld = false
}

/// The gestures themselves, free of UIKit: touches come in by id and point, and out go the stick's
/// vector and the pedals' holds. joystick.js's pointer handlers and main.js `engagePedal`,
/// `pressPedal`, `movePedal`, `liftPedal` (L7121–7200), with pedalzones.js deciding the slide.
final class ControlsInput {
    var layout = HUDLayout(size: .zero, safe: .init())
    weak var actions: GameUIActions?
    var state: ControlsState?

    /// Game/Joystick.swift: the web's stick. Free driving reads its raw `vector()`; the street it
    /// snaps to is the rails' business, so the projection it is handed does not matter here.
    private let joystick = Joystick(toScreen: { x, y in ScreenXY(x: x, y: y) }, mode: { GameSettings.shared.stickMode() })
    private(set) var stickTouch: Int?
    // main.js `pedalPointer`, `pedalOn`, `pedalZones`.
    private(set) var pedalTouch: Int?
    private(set) var pedalOn: Pedal?
    private var zones: [PedalRect?] = []
    /// The off-duty Shop button while it is up. It is taken here rather than by a SwiftUI button because
    /// it is pressed with a third finger, the stick and a pedal still down.
    var shop: CGRect? { didSet { if shop == nil { dropShop() } } }
    private(set) var shopTouch: Int?
    private func dropShop() {
        shopTouch = nil
        if state?.shopHeld == true { state?.shopHeld = false }
    }

    /// The item button while there is one to tap. It goes off on the press, and only for a touch that starts on it: a
    /// thumb that slides up off the gas belongs to the pedals.
    var item: CGRect?
    private(set) var itemTouch: Int?

    /// `#stick::before`: 24 all round, or 48 for a stick that lands under the thumb.
    private var stickHit: CGRect {
        let reach = GameSettings.shared.stickMode() == .classic ? HUDLayout.STICK_REACH : HUDLayout.STICK_LANDS_REACH
        return layout.stick.insetBy(dx: -reach, dy: -reach)
    }
    /// Each pedal's `::before`: the press target.
    private func pressRect(_ pedal: Pedal) -> PedalRect {
        pedal == .boost ? HUDLayout.pressRect(layout.boost.zone, facing: -1) : HUDLayout.pressRect(layout.brake.zone, facing: 1)
    }
    private func pedalAt(_ p: CGPoint) -> Pedal? {
        for pedal in [Pedal.boost, .brake] {
            let r = pressRect(pedal)
            if p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom { return pedal }
        }
        return nil
    }

    /// Would a touch landing here be a control's?
    func claims(_ p: CGPoint) -> Bool { shop?.contains(p) == true || item?.contains(p) == true || pedalAt(p) != nil || (stickHit.contains(p) && stickTouch == nil) }

    /// "Claimed" is the finger's business and not the pedal's: the claim moves either way and only
    /// the press is conditional, which is what `pedalHold` reports and what paints `is-held`.
    private func engagePedal(_ next: Pedal?) {
        if next == pedalOn { return }
        if let on = pedalOn {
            actions?.pedalRelease(on)
            if state?.heldPedal == on { state?.heldPedal = nil }
        }
        pedalOn = next
        if let next, actions?.pedalHold(next) ?? true { state?.heldPedal = next }
    }

    private func dropPedalGesture() {
        pedalTouch = nil
        engagePedal(nil)
    }

    private func readStick() {
        let knob = joystick.knobOffset()
        state?.knob = CGSize(width: knob.x, height: knob.y)
        let well = joystick.wellOffset()
        state?.well = CGSize(width: well.x, height: well.y)
        actions?.stick(joystick.vector())
    }

    private func releaseStick() {
        if let id = stickTouch { joystick.release(id: id) }
        stickTouch = nil
        state?.stickHeld = false
        state?.knob = .zero
        state?.well = .zero
        actions?.stick(nil)
    }

    func cancelAll() {
        if stickTouch != nil { releaseStick() }
        if pedalTouch != nil || pedalOn != nil { dropPedalGesture() }
        dropShop()
        itemTouch = nil
        if state?.itemHeld == true { state?.itemHeld = false }
    }

    /// Answers whether the touch was taken.
    @discardableResult
    func began(_ id: Int, _ p: CGPoint) -> Bool {
        if shop?.contains(p) == true, shopTouch == nil {
            shopTouch = id
            state?.shopHeld = true
            return true
        }
        if item?.contains(p) == true, itemTouch == nil {
            itemTouch = id
            state?.itemHeld = true
            actions?.useItem()
            return true
        }
        if let pedal = pedalAt(p) {
            // Measured at the press, as the web does, with the pedals at rest. A second finger
            // arriving on the row takes the gesture over (`pedalPointer = event.pointerId`).
            zones = growPedalZones([layout.boost.zone, layout.brake.zone], HUDLayout.PEDAL_REACH, HUDLayout.PEDAL_DEADBAND)
            pedalTouch = id
            engagePedal(pedal)
            return true
        }
        if stickHit.contains(p), stickTouch == nil {
            let c = layout.stick.mid
            joystick.press(id: id, x: p.x, y: p.y, centreX: c.x, centreY: c.y, isPrimary: true)
            stickTouch = id
            state?.stickHeld = true
            readStick()
            return true
        }
        return false
    }

    func moved(_ id: Int, _ p: CGPoint) {
        if id == stickTouch {
            joystick.move(id: id, x: p.x, y: p.y)
            readStick()
        } else if id == pedalTouch {
            let next = pedalAfterMove(zones, pedalOn?.rawValue ?? -1, p.x, p.y)
            engagePedal(Pedal(rawValue: next))
        }
    }

    /// `p` is where the finger lifted; none for a cancelled touch, which presses nothing.
    func ended(_ id: Int, _ p: CGPoint? = nil) {
        if id == shopTouch {
            let pressed = p.map { shop?.contains($0) == true } ?? false
            dropShop()
            if pressed { actions?.shop() }
        }
        if id == itemTouch { itemTouch = nil; state?.itemHeld = false }
        if id == stickTouch { releaseStick() }
        if id == pedalTouch { dropPedalGesture() }
    }
}

/// Feeds `ControlsInput` from the window's touches. A recognizer rather than a view on top: it sees
/// every touch whatever is under it, takes only the ones that land on a control, and leaves the
/// rest to the city and to the SwiftUI buttons.
final class ControlsRecognizer: UIGestureRecognizer {
    let input = ControlsInput()
    var live = false { didSet { if !live && oldValue { input.cancelAll(); mine.removeAll(); if state == .began || state == .changed { state = .cancelled } } } }
    private var mine: Set<UITouch> = []

    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = true
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    private func id(_ touch: UITouch) -> Int { ObjectIdentifier(touch).hashValue }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        input.actions?.touchDown()
        for touch in touches {
            let p = touch.location(in: view)
            if live, input.began(id(touch), p) {
                mine.insert(touch)
            } else {
                ignore(touch, for: event)
            }
        }
        if !mine.isEmpty && state == .possible { state = .began }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches where mine.contains(touch) { input.moved(id(touch), touch.location(in: view)) }
        if state == .began || state == .changed { state = .changed }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches where mine.contains(touch) {
            input.ended(id(touch), touch.location(in: view))
            mine.remove(touch)
        }
        if mine.isEmpty && (state == .began || state == .changed) { state = .ended }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        for touch in touches where mine.contains(touch) {
            input.ended(id(touch))
            mine.remove(touch)
        }
        if mine.isEmpty && (state == .began || state == .changed) { state = .cancelled }
    }

    override func reset() {
        super.reset()
        if !mine.isEmpty {
            input.cancelAll()
            mine.removeAll()
        }
    }

    /// Is this touch a control's? The city (App.swift's `GameView`) leaves those alone: on the web
    /// the stick and the pedals are elements over the canvas, and a press on them never reaches it.
    func owns(_ touch: UITouch) -> Bool { mine.contains(touch) }

    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
}

/// Hangs the recognizer on the window this view lands in. The view itself is empty and takes no touches.
final class ControlsAnchorView: UIView {
    let recognizer = ControlsRecognizer(target: nil, action: nil)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }
    required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        recognizer.view?.removeGestureRecognizer(recognizer)
        window?.addGestureRecognizer(recognizer)
    }
}

struct ControlsTouchLayer: UIViewRepresentable {
    var layout: HUDLayout
    var live: Bool
    var shop: CGRect?
    var item: CGRect?
    var actions: GameUIActions
    var state: ControlsState

    func makeUIView(context: Context) -> ControlsAnchorView { ControlsAnchorView(frame: .zero) }
    func updateUIView(_ view: ControlsAnchorView, context: Context) {
        let input = view.recognizer.input
        input.layout = layout
        input.actions = actions
        input.state = state
        if input.shop != shop { input.shop = shop }
        input.item = item
        view.recognizer.live = live
    }
    static func dismantleUIView(_ view: ControlsAnchorView, coordinator: ()) {
        view.recognizer.live = false
        view.recognizer.view?.removeGestureRecognizer(view.recognizer)
    }
}

/// `body.controls-glass #boost, #brake`: a translucent disc with a 2px ring; the pedal art is hidden.
private struct GlassPedal: View {
    var held: Bool

    var body: some View {
        Circle()
            .fill(Color.white.opacity(held ? 0.44 : 0.26))
            .overlay(Circle().strokeBorder(Color.white.opacity(0.45), lineWidth: 2).padding(-2))
            .background(OuterShadow(color: .black.opacity(0.16), blur: 10, y: 2, spread: 2))
            .scaleEffect(held ? 0.88 : 1)
            // Down in 0.07s ease-out; back up on the overshooting spring over 0.32s.
            .animation(held ? .cssEaseOut(0.07) : .timingCurve(0.34, 1.7, 0.5, 1, duration: 0.32), value: held)
    }
}

/// A CSS `box-shadow` under a see-through shape: the shadow only, with the shape's own area cut out
/// (a SwiftUI `.shadow` on a translucent fill would show through it and darken the glass).
struct OuterShadow: View {
    var color: Color
    var blur: CGFloat
    var y: CGFloat = 0
    /// Grows the casting shape (and the hole) past the view: a ring drawn outside it.
    var spread: CGFloat = 0
    var cornerRadius: CGFloat? = nil

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius ?? 10_000, style: cornerRadius == nil ? .circular : .continuous)
        shape
            .fill(Color.black)
            .padding(-spread)
            .shadow(color: color, radius: blur / 2, x: 0, y: y)
            .overlay(shape.fill(Color.black).padding(-spread).blendMode(.destinationOut))
            .compositingGroup()
            .allowsHitTesting(false)
    }
}

/// `#boost-meter` as the gas station's clock (`body.gas-boost`, game/gasboost.js): the fuel gauge's arc
/// over the pedal, running down. The band is one width all along, so it is a stroke here.
private struct GasBoostArc: View {
    var level: Double

    var body: some View {
        GeometryReader { geo in
            let k = geo.size.width / 150
            ZStack {
                band(1, k).stroke(Color(red: 34 / 255, green: 21 / 255, blue: 0).opacity(0.8),
                                  style: StrokeStyle(lineWidth: CGFloat(FuelArc.W_FULL + 2 * FuelArc.RIM) * k, lineCap: .round))
                band(level, k).stroke(LinearGradient(colors: [Color(hex: 0xFFD500), Color(hex: 0xFF9200)], startPoint: .leading, endPoint: .trailing),
                                      style: StrokeStyle(lineWidth: CGFloat(FuelArc.W_FULL) * k, lineCap: .round))
            }
        }
    }

    private func band(_ to: Double, _ k: CGFloat) -> Path {
        Path { p in
            let n = max(1, Int((48 * to).rounded(.up)))
            for i in 0...n {
                let f = FuelArc.frontAt(to * Double(i) / Double(n))
                let at = CGPoint(x: CGFloat(f.x) * k, y: CGFloat(f.y) * k)
                if i == 0 { p.move(to: at) } else { p.addLine(to: at) }
            }
        }
    }
}

struct ControlsView: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var state: ControlsState
    var layout: HUDLayout

    var body: some View {
        // `body.pedals-ready` or `hud-ready` brings them up; `hud-away` and the replay take them off.
        let shown = (model.pedalsReady || model.hudReady) && !model.hudAway && !model.replaying && !model.gameOver
        let boostHeld = state.heldPedal == .boost || model.boostDown
        let brakeHeld = state.heldPedal == .brake || model.brakeOn
        ZStack(alignment: .topLeading) {
            stick
                .frame(width: layout.stick.width, height: layout.stick.height)
                .position(layout.stick.mid)
            GlassPedal(held: brakeHeld)
                .frame(width: layout.brake.width, height: layout.brake.height)
                .position(layout.brake.mid)
            if model.gasBoost > 0 {
                GasBoostArc(level: model.gasBoost)
                    .frame(width: layout.boost.width, height: layout.boost.height)
                    .position(layout.boost.mid)
                    .transition(.opacity)
            }
            GlassPedal(held: boostHeld)
                .background(coachPulse)
                .frame(width: layout.boost.width, height: layout.boost.height)
                .position(layout.boost.mid)
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
        // The entrance: up from 200% below, opacity 0.7s ease, the slide 0.85s on the rise curve,
        // 0.2s after the top bar when it is `hud-ready` that brings them; `hud-away` leaves at once.
        .opacity(shown ? 1 : 0)
        .offset(y: shown ? 0 : 2 * HUDLayout.GAS_D)
        .animation(.rise(0.85).delay(shown && model.hudReady ? 0.2 : 0), value: shown)
        .allowsHitTesting(false)
    }

    private var stick: some View {
        ZStack {
            Circle()
                .fill(Color.white.opacity(0.16))
                .background(OuterShadow(color: .black.opacity(0.14), blur: 12, y: 2))
                .opacity(state.stickHeld ? 0.45 : 1)
                .animation(.cssEase(0.25), value: state.stickHeld)
                .offset(state.well)
                .animation(state.stickHeld ? nil : .cssEase(0.12), value: state.well)
            Circle()
                .fill(Color.white.opacity(0.5))
                .overlay(Circle().strokeBorder(Color.white.opacity(0.7), lineWidth: 2).padding(-2))
                .background(OuterShadow(color: .black.opacity(0.2), blur: 8, y: 2, spread: 2))
                .frame(width: HUDLayout.KNOB_D, height: HUDLayout.KNOB_D)
                .opacity(state.stickHeld ? 0.7 : 1)
                .animation(.cssEase(0.25), value: state.stickHeld)
                .offset(state.knob)
                // Follows the thumb exactly while held; springs home in 0.12s on release.
                .animation(state.stickHeld ? nil : .cssEase(0.12), value: state.knob)
        }
    }

    /// `body.coach-boost #boost` (a gold glow breathing over 1.3s) and `#boost.is-pass-armed` (a
    /// steady white one): CSS drop-shadows, so they fall outside the disc only.
    @ViewBuilder private var coachPulse: some View {
        if model.passArmed {
            OuterShadow(color: .white, blur: 12, spread: 2)
        } else if model.coachBoost {
            TimelineView(.animation) { ctx in
                let k = 0.5 - 0.5 * cos(ctx.date.timeIntervalSinceReferenceDate / 1.3 * 2 * .pi)
                OuterShadow(color: Color(hex: UIPalette.taxiBody, 0.5 + 0.45 * k), blur: 14 * k, spread: 2)
            }
        }
    }
}
