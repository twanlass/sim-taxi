import Foundation

// game/backstory.js: the dispatch call that opens the first run. Four lines over the title's
// backdrop, each waiting for a tap. Once per device by default (`simTaxi.backstorySeen`).
//
// The speech bubble and its typewriter are the UI's (Speech.swift); this is the lines, the gate, and
// the little state machine that walks them: voice, the punch on "rocket-powered", the nudge.

/// One line being read out (main.js `speakBackstory`), or nil when there is nothing to hear.
struct BackstoryVoice {
    var seconds: Double
    var stop: () -> Void
    var ended: () -> Bool
}

final class Backstory {
    // `{robo-taxi}` names the icon and keeps the word; `{:robotaxi}` is the icon alone. See speech.js.
    static let BACKSTORY_LINES = [
        "Dispatch to Car 9. You there?",
        "City council signed that {robo-taxi} deal. They'll be on the streets by Monday.",
        "Those rolling toasters {:robotaxi} brake for pigeons. I have no idea why people like 'em.",
        "Let's get out there and show people what a rocket-powered cab ride is all about.",
    ]
    /// One recording per line, in the same order (sfx.js).
    static let BACKSTORY_VOICES = ["dispatch1", "dispatch2", "dispatch3", "dispatch4"]
    /// The names the title screen's view reads them by, and the card's title (speech.js).
    static var LINES: [String] { BACKSTORY_LINES }
    static var VOICES: [String] { BACKSTORY_VOICES }
    static let TITLE = "Dispatch"

    // How long a line keeps asking for its recording: the first is asked for before sound is unlocked.
    static let VOICE_WAIT = 0.6
    // The typing lands this far ahead of the voice's last word.
    static let VOICE_TAIL = 0.3
    // Seconds a finished line waits before the card nudges, and again every so often after.
    static let NUDGE_AFTER = 3.0
    static let NUDGE_HOPS: [Double] = [0, -12, 0, -5, 0]      // translateY px, over NUDGE_MS, ease-in-out
    static let NUDGE_MS = 650.0
    // The line (by index) and the word in it that gets punched once the line has finished typing.
    static let PUNCH: [Int: String] = [3: "rocket-powered"]
    static let PUNCH_MS = 700.0
    // [scaleX, scaleY, rotate deg] keyframes, ease-out: a quick squash-and-shake.
    static let PUNCH_KEYS: [[Double]] = [
        [1, 1, 0], [1.03, 1.4, -3], [1.025, 1.32, 2.5], [1.03, 1.35, -2], [1.02, 1.25, 1.5], [1.01, 1.1, -1], [1, 1, 0],
    ]
    // The card's bottom edge as a share of the viewport height, plus speech.js's DOCK_LIFT (24).
    static let STORY_CARD_BOTTOM = 0.76
    static func storyDockFloor(_ vh: Double) -> Double { vh * STORY_CARD_BOTTOM + 24 }

    static let SEEN_KEY = "simTaxi.backstorySeen"
    private static var seenFlag: SeenFlag? = nil
    private static func seen() -> SeenFlag {
        if seenFlag == nil { seenFlag = SeenFlag(key: SEEN_KEY) }
        return seenFlag!
    }
    /// For a trace that swaps the page store.
    static func forgetSeen() { seenFlag = nil }
    /// The dispatch call has been told (the app's title screen tells it with its own view).
    static func markSeen() { seen().set() }

    /// `?introvo=classic` is not ported: the lines are voiced.
    static func backstoryVoiced() -> Bool { true }

    /// 'once' or 'always' (`?intro=classic|always` is not ported; `always` is the Settings switch).
    static func backstoryMode(always: Bool = false) -> String { always ? "always" : "once" }

    static func wantsBackstory(_ mode: String = backstoryMode()) -> Bool {
        if mode == "classic" { return false }
        if mode == "always" { return true }
        return !seen().get()
    }

    enum Event: Equatable {
        /// Shake this word of the line on screen (PUNCH_KEYS over PUNCH_MS).
        case punch(String)
        /// Hop the card (NUDGE_HOPS over NUDGE_MS): the line is done and waiting for a tap.
        case nudge
    }

    private let lines: [String]
    private let speak: (Int) -> BackstoryVoice?
    private let bubble: SpeechBubble
    private let done: () -> Void
    private let still: Bool
    private(set) var at = 0
    private(set) var over = false
    private var idle = 0.0
    private var punched = false
    private var voice: BackstoryVoice? = nil
    private var asked = 0.0
    private var last: Double

    /// `tellBackstory`. The bubble's `onDismiss` must call `next()`; a tap anywhere on the layer
    /// calls `bubble.tap()`. `now` is `performance.now()`, ms. `still` is reduced motion.
    init(bubble: SpeechBubble, done: @escaping () -> Void, lines: [String] = Backstory.BACKSTORY_LINES,
         speak: @escaping (Int) -> BackstoryVoice? = { _ in nil }, now: Double, still: Bool = false) {
        self.bubble = bubble
        self.done = done
        self.lines = lines
        self.speak = speak
        self.still = still
        last = now
        Backstory.seen().set()
        say()
    }

    private func hush() { voice?.stop(); voice = nil }
    private func listen() {
        voice = speak(at)
        // The typing lands with the voice's last word, less a beat, never faster than the bubble's own pace.
        if let voice { bubble.pace(max(voice.seconds - Backstory.VOICE_TAIL, 0)) }
    }
    private func say() {
        hush()
        idle = 0
        punched = false
        asked = 0
        bubble.show("Dispatch", lines[at], tag: true)
        listen()
    }

    /// Escape on the web: the whole story over, now.
    func finish() {
        if over { return }
        over = true
        hush()
        bubble.hide()
        done()
    }

    /// The bubble's `onDismiss`: a tap on a finished line.
    func next() {
        at += 1
        if at >= lines.count { finish() } else { say() }
    }

    /// One frame (the web's own rAF loop). Answers what the view should play this frame.
    @discardableResult
    func tick(now: Double) -> [Event] {
        if over { return [] }
        var events: [Event] = []
        let dt = min((now - last) / 1000, 0.1)
        bubble.update(dt)
        last = now
        if voice == nil && bubble.isTyping() && asked < Backstory.VOICE_WAIT {
            asked += dt
            listen()
        }
        if bubble.isOpen() && !bubble.isTyping() && !punched {
            punched = true
            if let word = Backstory.PUNCH[at], !still { events.append(.punch(word)) }
        }
        // A line still being read out is not waiting on the player yet.
        if bubble.isOpen() && !bubble.isTyping() && !still && !(voice != nil && !voice!.ended()) {
            idle += dt
            if idle >= Backstory.NUDGE_AFTER { idle = 0; events.append(.nudge) }
        }
        return events
    }
}
