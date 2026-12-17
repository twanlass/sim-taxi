import Foundation
import simd

// game/speech.js: the speech bubble. On the web this is a DOM element; here it is the model of
// what shows, where and when: the title, the line and how much of it has been typed, the docked
// card's place, the tag pinned to the talker (or to the screen edge when the talker is off it),
// and the open / closing clock. Text rendering is the UI's: it reads this and reports the card's
// measured size back through `cardSize`.
//
// The default path: `?bubbles` unset -> mode "tag" (a caption card docked over the HUD plus a small
// tag on the talker), `?bubblestyle` unset -> the white glass caption. `pinned` bubbles (the classic
// card with a pointer, placed by `placeSpeech`) are kept because the placement function is shared.

private let TYPE_PER_CHAR = 0.026
private let TYPE_PAUSE = 0.14
private let PAUSE_AFTER: Set<Character> = [",", ".", "!", "?"]
private let CLOSE_MS = 200.0
private let POINTER_H = 9.2
let SPEECH_POINTER_SINK = 4.0
private let POINTER_GAP = POINTER_H - SPEECH_POINTER_SINK + 2
private let LEAN = 40 * Double.pi / 180
private let EDGE = 10.0
private let HUD_TOP = 60.0
private let TAG_TOP = EDGE
private let DOCK_LIFT = 24.0
private let GROW_RATE = 14.0
private let DOCK_GAP = 8.0
private let REPLY_GAP = 8.0
private let REPLY_STAGGER = 260.0
let SPEECH_REPLY_POP_MS = 460.0
private let REPLY_LIFT_K = 320.0
private let REPLY_LIFT_ZETA = 0.55
let SPEECH_TAG = 24.0
/// The inline icons a line may name as `{:name}` (assets/hud/inline-*.png).
let INLINE_ICONS: Set<String> = ["robotaxi"]
let ICON_CHAR: Character = "\u{FFFC}"

struct SpeechInsets { var top = 0.0, right = 0.0, bottom = 0.0, left = 0.0 }
/// A stretch of the line: plain, highlighted (`{like this}`) or an inline icon (`{:name}`).
struct SpeechRun: Equatable { var s: Int; var e: Int; var hl: Bool; var icon: String? = nil }

/// A line as the bubble sets it: its text with the braces gone and the runs they marked.
func parseLine(_ line: String, icons: Bool = true) -> (text: [Character], runs: [SpeechRun]) {
    var runs: [SpeechRun] = []
    var text: [Character] = []
    // String.split(/\{([^{}]*)\}/): the odd parts are the captures.
    var parts: [String] = []
    let chars = Array(line)
    var cur = ""
    var k = 0
    while k < chars.count {
        if chars[k] == "{" {
            var m = k + 1
            while m < chars.count && chars[m] != "{" && chars[m] != "}" { m += 1 }
            if m < chars.count && chars[m] == "}" {
                parts.append(cur)
                parts.append(String(chars[(k + 1)..<m]))
                cur = ""
                k = m + 1
                continue
            }
        }
        cur.append(chars[k])
        k += 1
    }
    parts.append(cur)
    for (i, part) in parts.enumerated() {
        if part.isEmpty { continue }
        let icon: String? = i % 2 == 1 && part.hasPrefix(":") ? String(part.dropFirst()) : nil
        if let icon {
            if !icons || !INLINE_ICONS.contains(icon) {
                // An icon that cannot be drawn takes the space before it with it.
                if text.last == " " {
                    text.removeLast()
                    runs[runs.count - 1].e -= 1
                    if runs[runs.count - 1].e == runs[runs.count - 1].s { runs.removeLast() }
                }
                continue
            }
            runs.append(SpeechRun(s: text.count, e: text.count + 1, hl: false, icon: icon))
            text.append(ICON_CHAR)
            continue
        }
        runs.append(SpeechRun(s: text.count, e: text.count + part.count, hl: i % 2 == 1))
        text.append(contentsOf: part)
    }
    if runs.isEmpty { runs.append(SpeechRun(s: 0, e: 0, hl: false)) }
    return (text, runs)
}

private func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(max(v, lo), hi) }

/// Where a docked caption sits: centred, its bottom DOCK_LIFT over `floor`, `offset` further up for
/// the cards docked before it.
func placeDocked(_ w: Double, _ h: Double, _ vw: Double, _ floor: Double, _ insets: SpeechInsets, _ offset: Double = 0) -> (left: Double, top: Double) {
    let minX = insets.left + EDGE
    let maxX = vw - insets.right - EDGE
    let left = maxX - minX >= w ? clamp(vw / 2 - w / 2, minX, maxX - w) : minX
    return (left, floor - DOCK_LIFT - h - offset)
}

struct SpeechPlace { var left: Double; var top: Double; var px: Double; var py: Double; var angle: Double; var onScreen: Bool }
/// Where a `w` x `h` box pointing at `target` goes: above it (or below, under the HUD) when the
/// target is on screen, else against the screen edge on the ray from the middle to the target.
/// `px, py` is where the pointer leaves the box (box-local), `angle` its direction.
func placeSpeech(_ target: SIMD2<Double>, _ w: Double, _ h: Double, _ vw: Double, _ vh: Double, _ insets: SpeechInsets, tag: Bool = false) -> SpeechPlace {
    let minX = insets.left + EDGE
    let maxX = vw - insets.right - EDGE
    let minY = insets.top + HUD_TOP
    let maxY = vh - insets.bottom - EDGE
    func span(_ lo: Double, _ hi: Double, _ half: Double) -> (Double, Double) {
        hi - lo >= 2 * half ? (lo + half, hi - half) : ((lo + hi) / 2, (lo + hi) / 2)
    }
    let (cx0, cx1) = span(minX, maxX, w / 2)
    let onScreen = target.x >= insets.left && target.x <= vw - insets.right && target.y >= insets.top && target.y <= vh - insets.bottom
    var cx: Double
    var cy: Double
    var side: String
    if onScreen {
        cx = clamp(target.x, cx0, cx1)
        let roof = tag ? insets.top + TAG_TOP : minY
        var top = target.y - POINTER_GAP - h
        side = "bottom"
        if top < roof && !tag {
            top = target.y + POINTER_GAP
            side = "top"
        }
        top = clamp(top, roof, max(roof, maxY - h))
        cy = top + h / 2
    } else {
        let (cy0, cy1) = span(minY, maxY, h / 2 + POINTER_GAP)
        let mx = (cx0 + cx1) / 2
        let my = (cy0 + cy1) / 2
        let dx = target.x - mx
        let dy = target.y - my
        let sx = abs(dx) > 1e-3 ? (dx > 0 ? cx1 - mx : mx - cx0) / abs(dx) : Double.infinity
        let sy = abs(dy) > 1e-3 ? (dy > 0 ? cy1 - my : my - cy0) / abs(dy) : Double.infinity
        let s = min(sx, sy)
        cx = mx + dx * s
        cy = my + dy * s
        side = sx <= sy ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top")
    }
    let hw = w / 2
    let hh = h / 2
    let ox = side == "right" ? hw : side == "left" ? -hw : 0
    let oy = side == "bottom" ? hh : side == "top" ? -hh : 0
    let normal = side == "right" ? 0 : side == "bottom" ? Double.pi / 2 : side == "left" ? Double.pi : -Double.pi / 2
    var angle = normal
    if onScreen {
        var off = atan2(target.y - (cy + oy), target.x - (cx + ox)) - normal
        off = atan2(sin(off), cos(off))
        angle += clamp(off, -LEAN, LEAN)
    }
    return SpeechPlace(left: cx - hw, top: cy - hh, px: hw + ox, py: hh + oy, angle: angle, onScreen: onScreen)
}

// The classic card's fill, for a pinned bubble's pointer (it takes the gradient's colour where it leaves).
private let CARD_ANGLE = 114.9
private let CARD_FROM = [255.0, 255.0, 255.0]
private let CARD_TO = [186.0, 214.0, 255.0]
private let CARD_STOP0 = 0.604
private let CARD_STOP1 = 0.999
func cardColourAt(_ x: Double, _ y: Double, _ w: Double, _ h: Double) -> [Int] {
    let a = CARD_ANGLE * Double.pi / 180
    let dx = sin(a)
    let dy = -cos(a)
    let len = abs(w * dx) + abs(h * dy)
    let t = len > 0 ? ((x - w / 2) * dx + (y - h / 2) * dy) / len + 0.5 : 0
    let k = clamp((t - CARD_STOP0) / (CARD_STOP1 - CARD_STOP0), 0, 1)
    return (0..<3).map { Int(jsRound(CARD_FROM[$0] + (CARD_TO[$0] - CARD_FROM[$0]) * k)) }
}

/// The captions docked right now, oldest first: a second one stacks above the first.
private final class DockSlot { var h = 0.0 }
private var dockStack: [DockSlot] = []

final class SpeechModel {
    /// What the UI must provide. Defaults stand in for a card nobody has measured.
    struct Host {
        /// The frame, in points (main.js `viewport`).
        var viewport: () -> (w: Double, h: Double) = { (874, 402) }
        /// `--safe-*`: the notch and home-indicator insets.
        var safe: () -> SpeechInsets = { SpeechInsets() }
        /// The card's laid-out size with the first `typed` characters of the line showing (the web's
        /// `card.offsetWidth/Height`; a docked card is as wide as its full line and grows in height).
        var cardSize: (_ typed: Int) -> (w: Double, h: Double) = { _ in (240, 56) }
        /// A reply bubble's laid-out height (`offsetHeight`).
        var replyHeight: (_ index: Int) -> Double = { _ in 36 }
        /// The top of the boost arc's track, in points, or nil if it has not been laid out
        /// (`#boost-meter .boost-track`): docked captions sit over it.
        var arcTop: (_ vh: Double) -> Double? = { _ in nil }
        var prefersReducedMotion: () -> Bool = { SpeechModel.reducedMotion() }
    }
    /// `prefers-reduced-motion`, for every card: `Game` points it at the system's Reduce Motion
    /// (left at false it never was, and the cards typed and grew under Reduce Motion).
    static var reducedMotion: () -> Bool = { false }
    struct Reply { let label: String; let onTap: () -> Void; var shown = false; var popAge: Double? = nil }
    struct Tag { var left = 0.0, top = 0.0, px = 0.0, py = 0.0, angle = 0.0 }

    var host: Host
    let typing: Bool
    let onDismiss: () -> Void
    let pinned: Bool
    let onEdgeTap: (() -> Bool)?
    let edgeTappable: () -> Bool
    let dockFloor: ((_ vh: Double, _ safe: SpeechInsets) -> Double)?
    /// Docked over the HUD (default) rather than a card with a pointer beside the talker.
    let docked: Bool
    /// Docked with a tag on the talker (default).
    let tagged: Bool

    // --- What the UI draws -------------------------------------------------------------------------
    /// `root.hidden`: nothing to draw.
    private(set) var hidden = true
    /// Fading out (the web's `is-closing`, CLOSE_MS).
    private(set) var closing = false
    private(set) var title = ""
    private(set) var text: [Character] = []
    private(set) var runs: [SpeechRun] = []
    /// How many characters of `text` have been typed.
    private(set) var shown = 0
    /// `tag-only`: just the tag, no card. `tag-quest`: the tag is a yellow "!" instead of the dots.
    private(set) var tagOnly = false
    private(set) var tagQuest = false
    /// `no-tag`: a tip about a HUD control has no talker to tag.
    private(set) var noTag = false
    /// The card's translate and drawn height, in points.
    private(set) var cardLeft = 0.0, cardTop = 0.0
    private(set) var drawnH = 0.0
    /// The tag's box (SPEECH_TAG square) and its pointer; `tagAtEdge` when the talker is off-screen.
    private(set) var tag: Tag? = nil
    private(set) var tagAtEdge = false
    /// The tag at the edge answers a tap (`can-edge-tap`).
    private(set) var edgeLive = false
    /// A pinned bubble's pointer (box-local) and its colour.
    private(set) var pointer: (px: Double, py: Double, angle: Double, colour: [Int])? = nil
    private(set) var replies: [Reply] = []
    /// Where the bubble points, in viewport points (the talker projected), or nil.
    private(set) var target: () -> SIMD2<Double>? = { nil }

    private let slot = DockSlot()
    private var repliesH = 0.0
    private var liftH = 0.0
    private var liftV = 0.0
    private var popped = true
    private var charT = 0.0
    private var perChar = TYPE_PER_CHAR
    private var hold = 0.0
    private var closingLeft: Double? = nil
    private(set) var open = false
    private var size = (w: 0.0, h: 0.0)
    private var floor = 0.0
    private var live = (w: 0.0, h: 0.0)
    private var arcTopSeen: Double? = nil
    private var popClock = 0.0
    private var popStarted = false

    init(host: Host = Host(), typing: Bool = false, onDismiss: @escaping () -> Void = {}, pinned: Bool = false,
         onEdgeTap: (() -> Bool)? = nil, edgeTappable: @escaping () -> Bool = { true },
         dockFloor: ((Double, SpeechInsets) -> Double)? = nil) {
        self.host = host; self.typing = typing; self.onDismiss = onDismiss; self.pinned = pinned
        self.onEdgeTap = onEdgeTap; self.edgeTappable = edgeTappable; self.dockFloor = dockFloor
        docked = !pinned          // `mode !== 'classic'`: the default mode is "tag"
        tagged = docked
    }

    private func readArcTop(_ vh: Double) -> Double {
        if let top = host.arcTop(vh) { arcTopSeen = top }
        return arcTopSeen ?? vh - 230
    }
    private func shownRepliesH() -> Double {
        var sum = 0.0
        for (i, r) in replies.enumerated() where r.shown { sum += host.replyHeight(i) + REPLY_GAP }
        return sum
    }
    private func readLive() { live = host.cardSize(shown) }
    private func measure() {
        size = host.cardSize(shown)
        repliesH = replies.isEmpty ? 0 : shownRepliesH()
        slot.h = size.h + liftH
        let vh = host.viewport().h
        if docked { floor = dockFloor != nil ? dockFloor!(vh, host.safe()) : readArcTop(vh) }
    }
    /// A resize: the UI calls this when the frame changes.
    func resized() { if open && !(docked && isTyping()) { measure() } }

    func isOpen() -> Bool { open }
    func isTyping() -> Bool { shown < text.count }
    /// Is the tag up and waiting at the screen edge, its talker off the frame?
    func atEdge() -> Bool { open && tagAtEdge }
    /// The run the caret sits in (the last one with anything typed).
    var caretRun: Int {
        var caret = 0
        for (i, r) in runs.enumerated() where r.s < shown { caret = i }
        return caret
    }

    private func placeTag(_ at: SIMD2<Double>?, _ w: Double, _ h: Double) {
        guard tagged, let at else { return }
        let p = placeSpeech(at, SPEECH_TAG, SPEECH_TAG, w, h, host.safe(), tag: true)
        tagAtEdge = !p.onScreen
        let taps = onEdgeTap != nil && tagAtEdge && edgeTappable()
        if taps != edgeLive { edgeLive = taps }
        // The pointer is drawn rotated by `angle + π/2` about (px, py), sunk SPEECH_POINTER_SINK.
        tag = Tag(left: p.left, top: p.top, px: p.px, py: p.py, angle: p.angle)
    }
    private func place() {
        let (w, h) = host.viewport()
        if docked {
            var offset = 0.0
            for other in dockStack {
                if other === slot { break }
                offset += other.h + DOCK_GAP
            }
            let p2 = placeDocked(size.w, (drawnH != 0 ? drawnH : live.h) + liftH, w, floor, host.safe(), offset)
            cardLeft = p2.left
            cardTop = p2.top
            placeTag(target(), w, h)
            return
        }
        guard let at = target() else { return }
        let p = placeSpeech(at, size.w, size.h, w, h, host.safe())
        cardLeft = p.left
        cardTop = p.top
        pointer = (p.px, p.py, p.angle, cardColourAt(p.px, p.py, size.w, size.h))
    }
    private func leaveDock() {
        if let i = dockStack.firstIndex(where: { $0 === slot }) { dockStack.remove(at: i) }
    }
    private func popReplies() {
        popped = true
        if host.prefersReducedMotion() {
            for i in replies.indices { replies[i].shown = true }
            repliesH = shownRepliesH()
            return
        }
        // Each lands REPLY_STAGGER after the one before it (the web's setTimeout), then pops for
        // SPEECH_REPLY_POP_MS: opacity 0 -> 1 and scale 0.6 -> 1.06 (45%) -> 0.98 (72%) -> 1, ease-out.
        popStarted = true
        popClock = 0
    }
    private func landDue() {
        for i in replies.indices where !replies[i].shown && popClock >= Double(i) * REPLY_STAGGER {
            replies[i].shown = true
            replies[i].popAge = 0
            repliesH = shownRepliesH()
        }
        if replies.allSatisfy({ $0.shown }) { popStarted = false }
    }

    /// - `title`: who is talking ("TIP", "POLICE DISPATCH"); set in caps by the stylesheet.
    /// - `at`: the point the tag touches, viewport points, per frame.
    /// - `tag`: false for a tip about a HUD control (no talker in the city).
    /// - `replies`: answers as bubbles of their own under the card; they wait for the line to finish
    ///   typing, then pop in.
    func show(_ title: String, _ line: String, _ at: @escaping () -> SIMD2<Double>?, tag: Bool = true,
              replies: [(label: String, onTap: () -> Void)]? = nil) {
        closingLeft = nil
        closing = false
        tagOnly = false
        tagQuest = false
        noTag = !tag
        self.title = title
        self.replies = (replies ?? []).map { Reply(label: $0.label, onTap: $0.onTap) }
        popped = self.replies.isEmpty
        popStarted = false
        repliesH = 0; liftH = 0; liftV = 0
        (text, runs) = parseLine(line)
        target = at
        charT = 0
        hold = 0
        perChar = TYPE_PER_CHAR
        open = true
        hidden = false
        drawnH = 0
        shown = text.count          // finishTyping(): measured with the whole line in
        measure()
        if (typing || docked) && !host.prefersReducedMotion() { shown = 0 }
        live = host.cardSize(shown)
        if docked {
            drawnH = live.h
            slot.h = size.h + liftH
            if !dockStack.contains(where: { $0 === slot }) { dockStack.append(slot) }
        }
        place()
    }
    func hide() {
        if !open { return }
        open = false
        leaveDock()
        closing = true
        closingLeft = CLOSE_MS
    }
    /// Just the tag on the talker, with no card. `quest`: a yellow "!" (a side quest on offer).
    @discardableResult func showTag(_ at: @escaping () -> SIMD2<Double>?, quest: Bool = false) -> Bool {
        if !tagged { return false }
        show("", "", at)
        tagOnly = true
        if quest { tagQuest = true }
        leaveDock()
        return true
    }
    /// Finish the line, or dismiss a finished one. False if there was nothing up to answer.
    @discardableResult func tap() -> Bool {
        if !typing || !open { return false }
        if isTyping() {
            shown = text.count
            if docked { readLive() }
            return true
        }
        onDismiss()
        return true
    }
    /// A tap on the tag at the screen edge (the web's pointerup on `.speech-tag-pin`).
    @discardableResult func tapEdge() -> Bool {
        if !edgeLive || !open { return false }
        return onEdgeTap?() ?? false
    }
    /// A tap on reply `index`; ignored until the line has finished typing.
    func tapReply(_ index: Int) {
        if !open || isTyping() || index >= replies.count || !replies[index].shown { return }
        replies[index].onTap()
    }
    /// Type the rest of the line over `seconds`, the length of a voice reading it out. Never faster
    /// than the usual pace; the pause after punctuation is kept.
    func pace(_ seconds: Double) {
        let rest = text[shown...]
        if rest.isEmpty { return }
        let breaths = rest.filter { PAUSE_AFTER.contains($0) }.count
        perChar = max(TYPE_PER_CHAR, (seconds - Double(breaths) * TYPE_PAUSE) / Double(rest.count))
    }
    /// Advance the typewriter and re-pin to the target. Call every frame the bubble might be up.
    /// The close fade and the replies' stagger are wall-clock timers on the web (setTimeout); here
    /// they run on `dt`.
    func update(_ dt: Double) {
        if let left = closingLeft {
            closingLeft = left - dt * 1000
            if closingLeft! <= 0 {
                hidden = true
                closing = false
                closingLeft = nil
            }
        }
        if popStarted && open {
            popClock += dt * 1000
            landDue()
        }
        for i in replies.indices where replies[i].popAge != nil { replies[i].popAge! += dt * 1000 }
        if hidden { return }
        if docked && open && drawnH != live.h {
            let k = host.prefersReducedMotion() ? 1 : 1 - exp(-dt * GROW_RATE)
            drawnH += (live.h - drawnH) * k
            if abs(live.h - drawnH) < 0.5 { drawnH = live.h }
        }
        if liftH != repliesH || liftV != 0 {
            if host.prefersReducedMotion() {
                liftH = repliesH
                liftV = 0
            } else {
                // A damped spring, stepped at 120 Hz so a long frame cannot overshoot it.
                var left = min(dt, 0.1)
                let c = 2 * REPLY_LIFT_ZETA * REPLY_LIFT_K.squareRoot()
                while left > 0 {
                    let h = min(left, 1.0 / 120)
                    liftV += (REPLY_LIFT_K * (repliesH - liftH) - c * liftV) * h
                    liftH += liftV * h
                    left -= h
                }
                if abs(repliesH - liftH) < 0.3 && abs(liftV) < 2 {
                    liftH = repliesH
                    liftV = 0
                }
            }
            slot.h = size.h + liftH
        }
        place()
        if open && !popped && !isTyping() { popReplies() }
        if !open || !isTyping() { return }
        if hold > 0 {
            hold -= dt
            return
        }
        charT += dt
        while charT >= perChar && isTyping() {
            charT -= perChar
            shown += 1
            if PAUSE_AFTER.contains(text[shown - 1]) {
                hold = TYPE_PAUSE
                break
            }
        }
        if docked { readLive() }
    }
    /// The card's lift for the replies under it (the docked card rides up by this).
    var replyLift: Double { liftH }
}
