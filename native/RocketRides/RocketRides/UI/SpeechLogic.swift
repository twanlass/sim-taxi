// src/game/speech.js, the parts that are numbers: parsing a line's {highlights} and {:icons}, where
// a bubble sits (docked in the caption slot, or pinned beside its talker), and the typewriter.
// Foundation only. The default look is `?bubbles` unset → "tag" (a card docked in one slot plus a
// small tag over the talker) in the white liquid-glass style.
import Foundation

enum Speech {
    static let TYPE_PER_CHAR = 0.026
    static let TYPE_PAUSE = 0.14
    static let PAUSE_AFTER: Set<Character> = [",", ".", "!", "?"]
    static let CLOSE_MS = 200.0
    static let POINTER_H = 9.2
    static let POINTER_SINK = 4.0
    static let POINTER_GAP = POINTER_H - POINTER_SINK + 2
    static let LEAN = 40 * Double.pi / 180
    static let EDGE = 10.0
    static let HUD_TOP = 60.0
    static let TAG_TOP = EDGE
    static let DOCK_LIFT = 24.0
    static let GROW_RATE = 14.0
    static let DOCK_GAP = 8.0
    static let REPLY_GAP = 8.0
    static let REPLY_STAGGER = 260.0
    static let REPLY_POP_MS = 460.0
    static let TAG = 24.0
    /// The inline icon stands in the text as one object-replacement character.
    static let ICON_CHAR: Character = "\u{FFFC}"
    static let INLINE_ICONS: Set<String> = ["robotaxi"]

    struct Insets: Equatable {
        var top = 0.0
        var right = 0.0
        var bottom = 0.0
        var left = 0.0
    }

    struct Run: Equatable {
        /// Character offsets into the parsed text, `s ..< e`.
        var s: Int
        var e: Int
        var hl: Bool
        var icon: String?
    }

    /// `parseLine`: "{word}" is a highlight, "{:name}" an inline icon.
    static func parseLine(_ line: String, icons: Bool = true) -> (text: String, runs: [Run]) {
        var runs: [Run] = []
        var text = ""
        var parts: [String] = []
        var current = ""
        var inside = false
        for ch in line {
            if ch == "{" && !inside { parts.append(current); current = ""; inside = true }
            else if ch == "}" && inside { parts.append(current); current = ""; inside = false }
            else { current.append(ch) }
        }
        parts.append(inside ? "{" + current : current)
        for (i, part) in parts.enumerated() {
            if part.isEmpty { continue }
            let braced = i % 2 == 1
            if braced && part.hasPrefix(":") {
                let icon = String(part.dropFirst())
                if !icons || !INLINE_ICONS.contains(icon) {
                    if text.hasSuffix(" ") {
                        text.removeLast()
                        runs[runs.count - 1].e -= 1
                        if runs[runs.count - 1].e == runs[runs.count - 1].s { runs.removeLast() }
                    }
                    continue
                }
                runs.append(Run(s: text.count, e: text.count + 1, hl: false, icon: icon))
                text.append(ICON_CHAR)
                continue
            }
            runs.append(Run(s: text.count, e: text.count + part.count, hl: braced, icon: nil))
            text += part
        }
        if runs.isEmpty { runs.append(Run(s: 0, e: 0, hl: false, icon: nil)) }
        return (text, runs)
    }

    private static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(max(v, lo), hi) }

    /// `placeDocked`: the caption slot, centred between the safe edges, its bottom `DOCK_LIFT`
    /// above `floor`.
    static func placeDocked(_ w: Double, _ h: Double, _ vw: Double, _ floor: Double, _ insets: Insets, offset: Double = 0) -> (left: Double, top: Double) {
        let minX = insets.left + EDGE
        let maxX = vw - insets.right - EDGE
        let left = maxX - minX >= w ? clamp(vw / 2 - w / 2, minX, maxX - w) : minX
        return (left, floor - DOCK_LIFT - h - offset)
    }

    /// The docked slot's floor when nobody names one: the top of the fuel arc, or `vh - 230` when
    /// the arc is not laid out, which is always on the default path (`readArcTop`).
    static func defaultDockFloor(_ vh: Double) -> Double { vh - 230 }
    /// backstory.js `storyDockFloor`, also the radio cue's.
    static func storyDockFloor(_ vh: Double) -> Double { vh * 0.76 + 24 }

    struct Placement: Equatable {
        var left: Double
        var top: Double
        /// Where the pointer touches the box, in the box's own space.
        var px: Double
        var py: Double
        var angle: Double
        var onScreen: Bool
        /// The edge of the box the pointer is on.
        var side = "bottom"
    }

    /// `placeSpeech`: a `w` × `h` box beside `target`, kept on screen; off-screen talkers pin it to
    /// the edge on the line to them.
    /// `beside`: with no room above an on-screen target, stand beside it rather than below it (a
    /// perched card, the rider's "Hey! Taxi!": hung below, it covers the rider it points at).
    /// `gap`: how far it stands off the target. `tail`: where along its top or bottom edge the pointer is
    /// rooted, as a fraction of the width.
    static func placeSpeech(tx: Double, ty: Double, _ w: Double, _ h: Double, _ vw: Double, _ vh: Double, _ insets: Insets, tag: Bool = false, beside: Bool = false,
                            gap: Double = POINTER_GAP, tail: Double = 0.5) -> Placement {
        let minX = insets.left + EDGE
        let maxX = vw - insets.right - EDGE
        let minY = insets.top + HUD_TOP
        let maxY = vh - insets.bottom - EDGE
        func span(_ lo: Double, _ hi: Double, _ half: Double) -> (Double, Double) {
            hi - lo >= 2 * half ? (lo + half, hi - half) : ((lo + hi) / 2, (lo + hi) / 2)
        }
        let (cx0, cx1) = span(minX, maxX, w / 2)
        let onScreen = tx >= insets.left && tx <= vw - insets.right && ty >= insets.top && ty <= vh - insets.bottom
        var cx = 0.0, cy = 0.0
        var side = "bottom"
        if onScreen {
            cx = clamp(tx - (tail - 0.5) * w, cx0, cx1)
            let roof = tag ? insets.top + TAG_TOP : minY
            var top = ty - gap - h
            side = "bottom"
            if top < roof && beside {
                // Beside the target at its height: to the right while that fits, else the left.
                let right = tx + gap + w <= maxX
                cx = right ? tx + gap + w / 2 : max(minX + w / 2, tx - gap - w / 2)
                side = right ? "left" : "right"
                cy = clamp(ty, minY + h / 2, max(minY + h / 2, maxY - h / 2))
            } else {
                if top < roof && !tag {
                    top = ty + gap
                    side = "top"
                }
                top = clamp(top, roof, max(roof, maxY - h))
                cy = top + h / 2
            }
        } else {
            let (cy0, cy1) = span(minY, maxY, h / 2 + gap)
            // The 9px pointer fits in the EDGE beside the card; a longer tail needs the rest of its length too.
            let (ex0, ex1) = span(minX, maxX, w / 2 + gap - POINTER_GAP)
            let mx = (ex0 + ex1) / 2
            let my = (cy0 + cy1) / 2
            let dx = tx - mx
            let dy = ty - my
            let sx = abs(dx) > 1e-3 ? (dx > 0 ? ex1 - mx : mx - ex0) / abs(dx) : Double.infinity
            let sy = abs(dy) > 1e-3 ? (dy > 0 ? cy1 - my : my - cy0) / abs(dy) : Double.infinity
            let s = min(sx, sy)
            cx = mx + dx * s
            cy = my + dy * s
            side = sx <= sy ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top")
        }
        let hw = w / 2
        let hh = h / 2
        let ox = side == "right" ? hw : side == "left" ? -hw : (tail - 0.5) * w
        let oy = side == "bottom" ? hh : side == "top" ? -hh : 0
        let normal = ["right": 0, "bottom": Double.pi / 2, "left": Double.pi, "top": -Double.pi / 2][side]!
        var angle = normal
        if onScreen {
            var off = atan2(ty - (cy + oy), tx - (cx + ox)) - normal
            off = atan2(sin(off), cos(off))
            angle += clamp(off, -LEAN, LEAN)
        }
        return Placement(left: cx - hw, top: cy - hh, px: hw + ox, py: hh + oy, angle: angle, onScreen: onScreen, side: side)
    }

    /// When each character appears, in seconds from the line's start: the typewriter in speech.js
    /// `update(dt)` laid out ahead of time (one `perChar` each, `TYPE_PAUSE` more after punctuation).
    static func revealTimes(_ text: String, perChar: Double = TYPE_PER_CHAR) -> [Double] {
        var out: [Double] = []
        var t = 0.0
        var prev: Character? = nil
        for ch in text {
            t += perChar
            if let prev, PAUSE_AFTER.contains(prev) { t += TYPE_PAUSE }
            out.append(t)
            prev = ch
        }
        return out
    }

    /// `pace(seconds)` as a per-character time for a whole line.
    static func pacedPerChar(_ text: String, seconds: Double) -> Double {
        if text.isEmpty { return TYPE_PER_CHAR }
        let breaths = text.filter { PAUSE_AFTER.contains($0) }.count
        return max(TYPE_PER_CHAR, (seconds - Double(breaths) * TYPE_PAUSE) / Double(text.count))
    }

    /// The typewriter: `update(dt)` in speech.js, without the DOM.
    struct Typist: Equatable {
        var text = ""
        var shown = 0
        var charT = 0.0
        var perChar = TYPE_PER_CHAR
        var hold = 0.0

        init(_ text: String = "", typed: Bool = false) {
            self.text = text
            shown = typed ? text.count : 0
        }

        var isTyping: Bool { shown < text.count }
        mutating func finish() { shown = text.count }

        /// `pace(seconds)`: spread the rest of the line over a voice reading it, never faster than
        /// the usual pace; the pause after punctuation is kept.
        mutating func pace(_ seconds: Double) {
            let rest = text.dropFirst(shown)
            if rest.isEmpty { return }
            let breaths = rest.filter { PAUSE_AFTER.contains($0) }.count
            perChar = max(TYPE_PER_CHAR, (seconds - Double(breaths) * TYPE_PAUSE) / Double(rest.count))
        }

        mutating func update(_ dt: Double) {
            if !isTyping { return }
            if hold > 0 {
                hold -= dt
                return
            }
            charT += dt
            let chars = Array(text)
            while charT >= perChar && isTyping {
                charT -= perChar
                shown += 1
                if PAUSE_AFTER.contains(chars[shown - 1]) {
                    hold = TYPE_PAUSE
                    break
                }
            }
        }
    }
}

// src/game/backstory.js's script and beats are Game/Backstory.swift's (one `Backstory`).

/// src/game/radiocue.js.
enum RadioCue {
    static let TITLE = "Car 9"
    static let LINE = "{\u{266A}} {\u{266B}} (turns up the radio)"
    static let SECONDS = 3.6
}
