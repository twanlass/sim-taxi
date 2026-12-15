import Foundation
import simd

// The Swift half of tools/storytrace.mjs: the same scenarios, printing the same lines.

/// A JSON value with its keys in the order they were written.
indirect enum J {
    case n(Double), s(String), b(Bool), null, a([J]), o([(String, J)])

    /// tools/storytrace/_common.mjs `num`: non-finite numbers as strings.
    static func num(_ x: Double?) -> J {
        guard let x = x else { return .null }
        return x.isFinite ? .n(x) : x.isNaN ? .s("nan") : x > 0 ? .s("inf") : .s("-inf")
    }
    static func num(_ x: Int) -> J { .n(Double(x)) }
    static func nums(_ xs: [Double]) -> J { .a(xs.map { J.num($0) }) }
    static func ints(_ xs: [Int]) -> J { .a(xs.map { J.n(Double($0)) }) }
    static func str(_ s: String?) -> J { s == nil ? .null : .s(s!) }
    /// `f32(arr, n)`: a float32 buffer, diffed at 1e-5.
    static func f32(_ xs: [Float], _ n: Int? = nil) -> J {
        .o([("f32", .a(xs.prefix(n ?? xs.count).map { J.num(Double($0)) }))])
    }
    static func f32(_ xs: [Double]) -> J { .o([("f32", .a(xs.map { J.num($0) }))]) }
    static func v3(_ v: SIMD3<Double>) -> J { .a([num(v.x), num(v.y), num(v.z)]) }
    static func v4(_ v: SIMD4<Double>) -> J { .a([num(v.x), num(v.y), num(v.z), num(v.w)]) }
    /// `instances(mesh)`.
    static func instances(_ set: InstanceSet?) -> J {
        guard let set = set else { return .null }
        return .o([("count", num(set.count)), ("m", f32(set.matrices, set.count * 16)),
                   ("c", set.colors.isEmpty ? .null : f32(set.colors, set.count * 3)),
                   ("a", set.alphas.isEmpty ? .null : f32(set.alphas, set.count))])
    }

    func write(_ out: inout String) {
        switch self {
        case .n(let x):
            if x == x.rounded() && abs(x) < 1e15 { out += String(Int64(x)) } else { out += "\(x)" }
        case .s(let s):
            out += "\""
            for ch in s.unicodeScalars {
                switch ch {
                case "\"": out += "\\\""
                case "\\": out += "\\\\"
                case "\n": out += "\\n"
                default: out.unicodeScalars.append(ch)
                }
            }
            out += "\""
        case .b(let b): out += b ? "true" : "false"
        case .null: out += "null"
        case .a(let xs):
            out += "["
            for (k, x) in xs.enumerated() { if k > 0 { out += "," }; x.write(&out) }
            out += "]"
        case .o(let kv):
            out += "{"
            for (k, (key, x)) in kv.enumerated() { if k > 0 { out += "," }; J.s(key).write(&out); out += ":"; x.write(&out) }
            out += "}"
        }
    }
}

/// What a scenario is handed: tools/storytrace.mjs's `ctx`.
final class TraceCtx {
    let seed: Double, run: Double, every: Int
    let args: [String: String]
    let data: URL          // native/RocketRides/Data
    private var lines: [String] = []
    init(seed: Double, run: Double, every: Int, args: [String: String], data: URL) {
        self.seed = seed; self.run = run; self.every = every; self.args = args; self.data = data
    }
    func emit(_ j: J) { var s = ""; j.write(&s); lines.append(s) }
    func emit(_ kv: [(String, J)]) { emit(.o(kv)) }
    func flush(_ path: String) { try! (lines.joined(separator: "\n") + "\n").write(toFile: path, atomically: true, encoding: .utf8) }
    var count: Int { lines.count }
}

typealias Scenario = (TraceCtx) -> Void
