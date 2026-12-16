import Foundation

// Not a web file: the bits of JavaScript the saved-progress modules lean on. localStorage holds JSON
// text, and the web's readers are written against JS's own types (`typeof x === 'boolean'`,
// `Number.isInteger`, `Number(raw)`), so the Swift ports parse into a value that keeps those
// distinctions and write back with `JSON.stringify`'s spelling, key order included. Pure Foundation.

/// A parsed JSON value. Objects keep their keys in source order, as a JS object does.
indirect enum JSValue: Equatable {
    case undefined
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSValue])
    case object([JSMember])

    /// `raw?.key`: undefined off anything but an object.
    subscript(_ key: String) -> JSValue {
        if case .object(let members) = self { return members.last(where: { $0.key == key })?.value ?? .undefined }
        return .undefined
    }
    /// `typeof x === 'object' && x` (an array counts, as in JS).
    var isObject: Bool { if case .object = self { return true }; if case .array = self { return true }; return false }
    var boolValue: Bool? { if case .bool(let b) = self { return b }; return nil }
    var stringValue: String? { if case .string(let s) = self { return s }; return nil }
    /// `Number.isFinite(x)`: a number, and finite. No coercion.
    var finiteNumber: Double? { if case .number(let n) = self, n.isFinite { return n }; return nil }
    /// `Number.isInteger(x)`.
    var integer: Double? { if let n = finiteNumber, n.rounded(.down) == n { return n }; return nil }
    var arrayValue: [JSValue]? { if case .array(let a) = self { return a }; return nil }

    /// `Number(x)`, for the cases a stored tuning can hold. APPROX: arrays and objects answer NaN
    /// (JS coerces `[5]` to 5), and a string is read as a decimal literal only (no `0x`, no `Infinity`).
    var toNumber: Double {
        switch self {
        case .number(let n): return n
        case .bool(let b): return b ? 1 : 0
        case .null: return 0
        case .string(let s):
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty ? 0 : (Double(t) ?? .nan)
        default: return .nan
        }
    }
}

struct JSMember: Equatable { var key: String; var value: JSValue }

enum JS {
    /// `JSON.parse(text)`, or nil where it throws.
    static func parse(_ text: String) -> JSValue? {
        var p = JSParser(Array(text.unicodeScalars))
        p.skipSpace()
        guard let v = p.value() else { return nil }
        p.skipSpace()
        return p.i == p.s.count ? v : nil
    }

    /// `JSON.stringify(value)`.
    static func stringify(_ v: JSValue) -> String {
        switch v {
        case .undefined, .null: return "null"
        case .bool(let b): return b ? "true" : "false"
        case .number(let n): return n.isFinite ? numberString(n) : "null"
        case .string(let s): return quote(s)
        case .array(let a): return "[" + a.map(stringify).joined(separator: ",") + "]"
        case .object(let m):
            return "{" + m.filter { $0.value != .undefined }.map { quote($0.key) + ":" + stringify($0.value) }.joined(separator: ",") + "}"
        }
    }

    static func quote(_ s: String) -> String {
        var out = "\""
        for u in s.unicodeScalars {
            switch u {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            default:
                if u.value < 0x20 { out += String(format: "\\u%04x", u.value) } else { out.unicodeScalars.append(u) }
            }
        }
        return out + "\""
    }

    /// `String(n)`: ECMAScript's Number::toString, from Swift's shortest round-trip digits.
    static func numberString(_ x: Double) -> String {
        if x.isNaN { return "NaN" }
        if x == 0 { return "0" }
        if x.isInfinite { return x < 0 ? "-Infinity" : "Infinity" }
        if x < 0 { return "-" + numberString(-x) }
        // Swift's description is the shortest digits that round-trip, as JS's is; only the layout differs.
        var digits = ""
        var exp10 = 0
        let d = "\(x)".lowercased()
        let parts = d.split(separator: "e")
        let mant = String(parts[0])
        if parts.count > 1 { exp10 = Int(parts[1])! }
        let mp = mant.split(separator: ".", omittingEmptySubsequences: false)
        let whole = String(mp[0]), frac = mp.count > 1 ? String(mp[1]) : ""
        digits = whole + frac
        var n = whole.count + exp10                      // the decimal point sits after `n` digits
        while digits.hasPrefix("0") && digits.count > 1 { digits.removeFirst(); n -= 1 }
        while digits.hasSuffix("0") && digits.count > 1 { digits.removeLast() }
        let k = digits.count
        if k <= n && n <= 21 { return digits + String(repeating: "0", count: n - k) }
        if 0 < n && n <= 21 { return String(digits.prefix(n)) + "." + String(digits.dropFirst(n)) }
        if -6 < n && n <= 0 { return "0." + String(repeating: "0", count: -n) + digits }
        let e = n - 1
        let sign = e < 0 ? "-" : "+"
        return (k == 1 ? digits : String(digits.prefix(1)) + "." + String(digits.dropFirst(1))) + "e" + sign + String(abs(e))
    }

    /// `x.toFixed(f)`. printf rounds an exact tie to even where JS takes the larger, so a tie is
    /// nudged up. (2.25).toFixed(1) is "2.3" in JS.
    static func toFixed(_ x: Double, _ f: Int) -> String {
        if x < 0 { let s = toFixed(-x, f); return Double(s) == 0 ? s : "-" + s }
        let scale = pow(10, Double(f))
        let scaled = x * scale
        let twice = scaled * 2
        let tie = abs(x) < 1e12 && twice.rounded(.down) == twice && fmod(twice, 2) == 1 && scaled / scale == x
        return String(format: "%.\(f)f", tie ? (scaled.rounded(.up)) / scale : x)
    }

    /// `(n).toString(36)` for a non-negative integer.
    static func base36(_ n: Double) -> String { String(Int(n), radix: 36) }
}

private struct JSParser {
    let s: [Unicode.Scalar]
    var i = 0
    init(_ s: [Unicode.Scalar]) { self.s = s }

    mutating func skipSpace() { while i < s.count, s[i] == " " || s[i] == "\n" || s[i] == "\t" || s[i] == "\r" { i += 1 } }
    mutating func eat(_ word: String) -> Bool {
        let w = Array(word.unicodeScalars)
        guard i + w.count <= s.count, Array(s[i..<i + w.count]) == w else { return false }
        i += w.count
        return true
    }

    mutating func value() -> JSValue? {
        guard i < s.count else { return nil }
        switch s[i] {
        case "{":
            i += 1
            var members: [JSMember] = []
            skipSpace()
            if i < s.count, s[i] == "}" { i += 1; return .object(members) }
            while true {
                skipSpace()
                guard let key = string() else { return nil }
                skipSpace()
                guard i < s.count, s[i] == ":" else { return nil }
                i += 1
                skipSpace()
                guard let v = value() else { return nil }
                // A repeated key keeps its first position and takes the last value, as a JS object does.
                if let at = members.firstIndex(where: { $0.key == key }) { members[at].value = v } else { members.append(JSMember(key: key, value: v)) }
                skipSpace()
                guard i < s.count else { return nil }
                if s[i] == "," { i += 1; continue }
                if s[i] == "}" { i += 1; return .object(members) }
                return nil
            }
        case "[":
            i += 1
            var items: [JSValue] = []
            skipSpace()
            if i < s.count, s[i] == "]" { i += 1; return .array(items) }
            while true {
                skipSpace()
                guard let v = value() else { return nil }
                items.append(v)
                skipSpace()
                guard i < s.count else { return nil }
                if s[i] == "," { i += 1; continue }
                if s[i] == "]" { i += 1; return .array(items) }
                return nil
            }
        case "\"":
            guard let str = string() else { return nil }
            return .string(str)
        case "t": return eat("true") ? .bool(true) : nil
        case "f": return eat("false") ? .bool(false) : nil
        case "n": return eat("null") ? .null : nil
        default: return number()
        }
    }

    mutating func string() -> String? {
        guard i < s.count, s[i] == "\"" else { return nil }
        i += 1
        var out = String.UnicodeScalarView()
        var units: [UInt16] = []
        func flush(_ out: inout String.UnicodeScalarView, _ units: inout [UInt16]) {
            if !units.isEmpty { out.append(contentsOf: String(decoding: units, as: UTF16.self).unicodeScalars); units = [] }
        }
        while i < s.count {
            let c = s[i]
            i += 1
            if c == "\"" { flush(&out, &units); return String(out) }
            if c.value < 0x20 { return nil }
            if c != "\\" { flush(&out, &units); out.append(c); continue }
            guard i < s.count else { return nil }
            let e = s[i]
            i += 1
            if e == "u" {
                guard i + 4 <= s.count, let code = UInt16(String(String.UnicodeScalarView(s[i..<i + 4])), radix: 16) else { return nil }
                i += 4
                units.append(code)
                continue
            }
            flush(&out, &units)
            switch e {
            case "\"": out.append("\"")
            case "\\": out.append("\\")
            case "/": out.append("/")
            case "b": out.append("\u{08}")
            case "f": out.append("\u{0C}")
            case "n": out.append("\n")
            case "r": out.append("\r")
            case "t": out.append("\t")
            default: return nil
            }
        }
        return nil
    }

    mutating func number() -> JSValue? {
        let start = i
        if i < s.count, s[i] == "-" { i += 1 }
        guard i < s.count, ("0"..."9").contains(s[i]) else { return nil }
        if s[i] == "0" { i += 1 } else { while i < s.count, ("0"..."9").contains(s[i]) { i += 1 } }
        if i < s.count, s[i] == "." {
            i += 1
            guard i < s.count, ("0"..."9").contains(s[i]) else { return nil }
            while i < s.count, ("0"..."9").contains(s[i]) { i += 1 }
        }
        if i < s.count, s[i] == "e" || s[i] == "E" {
            i += 1
            if i < s.count, s[i] == "+" || s[i] == "-" { i += 1 }
            guard i < s.count, ("0"..."9").contains(s[i]) else { return nil }
            while i < s.count, ("0"..."9").contains(s[i]) { i += 1 }
        }
        guard let n = Double(String(String.UnicodeScalarView(s[start..<i]))) else { return nil }
        return .number(n)
    }
}
