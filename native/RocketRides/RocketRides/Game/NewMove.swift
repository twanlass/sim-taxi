import Foundation

// game/newmove.js: "New Move Unlocked". The card that teaches a move the first time it comes up:
// a short clip of the move over the keys that throw it. Once ever per move (`simTaxi.seen.*`).
// The world is held still under it (main.js stops the frame while `isOpen()`).
//
// The DOM, the pedal art and the clip's rendering are out; this is the table of moves, the card's
// open/close with its tap guard, and what the keys and the combo meter show as the clip plays.
// The clips themselves (game/moveclip.js and friends) are Game/MoveClip.swift and MoveClipFilm.swift:
// a clip is anything that answers `MoveClip`.

struct MoveDef {
    var seenKey: String
    /// Deliveries a run needs before this move's card can show.
    var after: Int
    var line: String
    /// The card's heading when it is not "New Move Unlocked" (the depot's card).
    var title: String? = nil
    /// The keys in press order: [name in the clip's key state, which pedal's art].
    var keys: [(name: String, id: String)]
    /// The keys show whose finger is on them (a ring that fills): the overtake is two holds.
    var holds = false
}

/// What one key is doing at a moment of the clip (`clipKeys(t)[name]`).
struct MoveKeyState {
    var lit: Bool
    var down: Bool
    /// 0...1 how far a hold has filled, or nil for a key with no ring.
    var hold: Double? = nil
}

/// The move acted out (game/moveclip.js: Game/MoveClipFilm.swift; game/repairclip.js, the depot's
/// card: Game/RepairClip.swift and Game/RepairClipFilm.swift).
protocol MoveClip: AnyObject {
    var time: Double { get }
    func update(_ dt: Double)
    func restart()
    func dispose()
    /// Where the taxi's roof is in the clip's frame, 0...1 each way, for the combo word.
    func taxiAt() -> (x: Double, y: Double)?
    /// The clock stopped for a still (`-newmove name,t`): the combo word stays up rather than fading.
    var held: Bool { get }
}

/// One of main.js's `moves` entries (L8667): the table row plus what main.js adds to it.
final class MoveCard {
    let key: String
    let def: MoveDef
    let seen: SeenFlag
    let clipKeys: (Double) -> [String: MoveKeyState]
    /// The combo the move lands in its clip: its word, its step on the meter, and when (clip seconds).
    let combo: (label: String, step: Double, at: Double)?
    let makeClip: () -> MoveClip?
    init(key: String, def: MoveDef, seen: SeenFlag, clipKeys: @escaping (Double) -> [String: MoveKeyState],
         combo: (label: String, step: Double, at: Double)? = nil, makeClip: @escaping () -> MoveClip? = { nil }) {
        self.key = key; self.def = def; self.seen = seen; self.clipKeys = clipKeys; self.combo = combo; self.makeClip = makeClip
    }
}

final class NewMove {
    /// Legacy name: the U-turn was the only move the card taught for a long time.
    static let SEEN_KEY = "simTaxi.seen.uturn"
    /// Deliveries before the overtake's card.
    static let AFTER_DELIVERED = 2
    /// In teaching order: main.js takes the first one not yet seen.
    static let MOVES: [(key: String, def: MoveDef)] = [
        // First, on the first drop-off (Tyler, 2026-10-30: "make drift the first combo to be unlocked").
        ("drift", MoveDef(seenKey: "simTaxi.seen.drift", after: 1, line: "Drift",
                          keys: [("boost", "boost"), ("brake", "brake"), ("kick", "boost")])),
        // Second: holding Loco Mode behind a car rams it unless the combo is thrown.
        ("overtake", MoveDef(seenKey: "simTaxi.seen.overtake", after: AFTER_DELIVERED, line: "Overtake",
                             keys: [("boost", "boost"), ("blip", "boost")], holds: true)),
        ("uturn", MoveDef(seenKey: SEEN_KEY, after: 4, line: "U-Turn",
                          keys: [("boost", "boost"), ("brake1", "brake"), ("brake2", "brake")])),
    ]
    /// The garage's New Move card, and the depot's call: driven into, with no finger to tap it.
    /// Here and not in Platform/: the Linux traces build Game/ alone.
    #if os(tvOS)
    static let REPAIRS = "Drive in for Repairs"
    #else
    static let REPAIRS = "Tap for Repairs"
    #endif
    /// The depot's card: the same layer and clip mount, about the garage. No keys.
    static let REPAIR = MoveDef(seenKey: "simTaxi.seen.repair", after: 0, line: REPAIRS, title: "Taxi Garage", keys: [])
    /// Seconds between the unlocking delivery and the card (only under `?newmove=classic`, and the depot's card).
    static let SHOW_DELAY = 0.9
    // A tap that lands this soon after the card opens was aimed at the game, not the card.
    static let TAP_GUARD_MS = 300.0
    /// How long the combo word lives over the clip, ms (cubic-bezier(0.22, 1, 0.36, 1)).
    static let WORD_MS = 1400.0
    // With no clip, the keys run their sequence on a loop of this many seconds.
    static let IDLE_KEYS_LOOP = 5.0
    static let TITLE = "New Move Unlocked"
    static let HINT = "Tap to continue"
    // The combo word may not rise off the top of the clip: its top edge stays this far down, px.
    static let MIN_RISE_ROOM = 76.0
    /// The flat key art: fill and letter per pedal.
    static let FLAT: [String: (fill: String, letter: String)] = ["boost": ("#F8A21D", "A"), "brake": ("#E33E3E", "B")]

    /// One key on the card (`.nm-key.nm-<id>`), as drawn now.
    struct KeyView: Equatable {
        var name: String
        var id: String
        var isLit = false           // already pressed in the sequence
        var isPressed = false       // the press pop; `presses` counts retriggers
        var presses = 0
        var isNext = false          // the ring on the key to press next
        var isDown = false          // a finger is on it now
        /// `stroke-dashoffset` of the hold ring: 1 - fill. Nil for a key with no ring.
        var holdOffset: Double? = nil
        var hasRing = false
    }
    /// The clip's own combo meter and word (`comboOverlay`, `playCombo`).
    struct ComboView: Equatable {
        var on = false
        var mult = 1.0
        var text = "1"              // `.combo-num`: the multiplier without its "x"
        var flameSize = 1.0         // `--flame-size`
        var rolls = 0               // counts landings: the number rolls and the flame flares
        var leaving: String? = nil  // the count a roll pushed out of the top (`.combo-count.is-leaving`)
        var word: String? = nil     // "Drift 1.5x", popped over the taxi on a landing
        var wordAt: (x: Double, y: Double)? = nil     // the roof, 0...1 of the clip (0.5, 0.5 without one)
        static func == (a: ComboView, b: ComboView) -> Bool {
            a.on == b.on && a.mult == b.mult && a.text == b.text && a.flameSize == b.flameSize && a.rolls == b.rolls && a.word == b.word
                && a.leaving == b.leaving
        }
    }

    private let timers: Timers
    private let bubble: SpeechBubble
    private let onClose: () -> Void
    private let format: (Double) -> String
    private let tier: (Double) -> Int
    private let comboOn: Bool

    private var clip: MoveClip? = nil
    private var current: MoveCard? = nil
    private var open = false
    private var openedAt = 0.0
    private var idleT = 0.0
    private var lastT = 0.0
    private var wordToken = 0
    private(set) var keys: [KeyView] = []
    private(set) var combo = ComboView()
    private(set) var title = ""
    private(set) var line = ""
    /// False when the clip could not be made: the card shows the title, the line and the keys alone.
    private(set) var showsClip = false

    /// `format` and `tier` are the HUD combo meter's own (`formatMult`, main.js `comboFlameTier`).
    init(timers: Timers, bubble: SpeechBubble, onClose: @escaping () -> Void = {},
         format: @escaping (Double) -> String, tier: @escaping (Double) -> Int, comboOn: Bool = true) {
        self.timers = timers; self.bubble = bubble; self.onClose = onClose
        self.format = format; self.tier = tier; self.comboOn = comboOn
    }

    private func buildKeys(_ move: MoveDef) {
        keys = move.keys.map { KeyView(name: $0.name, id: $0.id, hasRing: move.holds) }
    }

    private func pressKeys() {
        guard let move = current else { return }
        let state = move.clipKeys(clip != nil ? clip!.time : idleT)
        var next = true
        for k in keys.indices {
            guard let s = state[keys[k].name] else { continue }
            let lit = s.lit
            if lit && !keys[k].isLit { keys[k].isPressed = true; keys[k].presses += 1 }
            if !lit { keys[k].isPressed = false }
            // The next key to press is the first one not yet lit.
            keys[k].isNext = !lit && next
            if !lit { next = false }
            keys[k].isLit = lit
            keys[k].isDown = s.down
            if let fill = s.hold { keys[k].holdOffset = 1 - fill }
        }
    }

    private func meterCount(_ mult: Double, _ roll: Bool) {
        // A roll pushes the old count out of the top; a reset (the loop) just replaces it.
        combo.leaving = roll ? combo.text : nil
        combo.mult = mult
        combo.text = String(format(mult).dropLast())
        combo.flameSize = 1 + 0.12 * Double(tier(mult))
        if roll { combo.rolls += 1 }
    }

    private func comboOverlay() {
        combo = ComboView()
        lastT = 0
        guard clip != nil, current?.combo != nil, comboOn else { return }
        combo.on = true
        meterCount(1, false)
    }

    private func playCombo() {
        guard combo.on, let clip, let c = current?.combo else { return }
        let t = clip.time
        if t < lastT {              // the clip looped
            meterCount(1, false)
            combo.word = nil
        }
        let landed = t >= c.at && (lastT < c.at || t < lastT)
        lastT = t
        if !landed { return }
        let mult = 1 + c.step
        meterCount(mult, true)
        combo.word = "\(c.label) \(format(mult))"
        combo.wordAt = clip.taxiAt() ?? (0.5, 0.5)
        // The word rises and fades over WORD_MS of wall time, then is gone (newmove.js `playCombo`).
        // A held clip (a still) keeps it.
        wordToken += 1
        if clip.held { return }
        let token = wordToken
        _ = timers.setTimeout({ [weak self] in
            guard let self, self.wordToken == token else { return }
            self.combo.word = nil
        }, NewMove.WORD_MS)
    }

    func isOpen() -> Bool { open }
    /// The move on the card, or nil.
    func move() -> MoveCard? { open ? current : nil }

    /// Answers whether it opened.
    @discardableResult
    func open(_ next: MoveCard) -> Bool {
        if open { return false }
        open = true
        current = next
        openedAt = timers.now
        idleT = 0
        buildKeys(next.def)
        title = next.def.title ?? NewMove.TITLE
        line = next.def.line
        bubble.show(title, line, tag: true)
        // A clip that cannot be made must not cost the player the card.
        clip = next.makeClip()
        showsClip = clip != nil
        if clip == nil { bubble.show(title, line, tag: true) }
        comboOverlay()
        pressKeys()
        return true
    }

    func close() {
        if !open { return }
        open = false
        bubble.hide()
        clip?.dispose()
        clip = nil
        onClose()
    }

    /// A tap anywhere on the card (or any key on the web).
    func tap() {
        if !open || timers.now - openedAt < NewMove.TAP_GUARD_MS { return }
        close()
    }

    /// The clip, the keys it presses and the bubble. Called from the frozen frame, on wall time.
    /// Answers whether the clip drew the frame.
    @discardableResult
    func update(_ dt: Double) -> Bool {
        if !open { return false }
        clip?.update(dt)
        if clip != nil { playCombo() }
        idleT = fmod(idleT + dt, NewMove.IDLE_KEYS_LOOP)
        pressKeys()
        bubble.update(dt)
        return clip != nil
    }
}
