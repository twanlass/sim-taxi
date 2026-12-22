import Foundation

/// A JSON value, written by hand so doubles print as their shortest round-trip form (what
/// `JSON.stringify` prints too) and a big trace stays fast.
indirect enum J {
    case n(Double), s(String), b(Bool), a([J]), o([(String, J)]), null
    static func i(_ v: Int) -> J { .n(Double(v)) }
    static func nums(_ v: [Double]) -> J { .a(v.map { .n($0) }) }
    static func f32(_ v: [Float]) -> J { .a(v.map { .n(Double($0)) }) }
    static func f32<S: Sequence>(_ v: S) -> J where S.Element == Float { .a(v.map { .n(Double($0)) }) }
    static func v3(_ v: SIMD3<Double>) -> J { .a([.n(v.x), .n(v.y), .n(v.z)]) }
    static func q4(_ v: SIMD4<Double>) -> J { .a([.n(v.x), .n(v.y), .n(v.z), .n(v.w)]) }
    static func opt(_ v: Double?) -> J { v.map { .n($0) } ?? .null }

    func write(_ out: inout String) {
        switch self {
        case .n(let v):
            if v.isNaN || v.isInfinite { out += "null" }   // JSON.stringify's answer
            else if v == v.rounded() && abs(v) < 1e15 { out += String(Int64(v)) }
            else { out += "\(v)" }
        case .s(let v): out += "\"\(v)\""
        case .b(let v): out += v ? "true" : "false"
        case .null: out += "null"
        case .a(let list):
            out += "["
            for (k, v) in list.enumerated() { if k > 0 { out += "," }; v.write(&out) }
            out += "]"
        case .o(let pairs):
            out += "{"
            for (k, p) in pairs.enumerated() { if k > 0 { out += "," }; out += "\"\(p.0)\":"; p.1.write(&out) }
            out += "}"
        }
    }
}

/// One instanced pool as the trace compares it: the live prefix of each buffer.
func tracePool(_ set: InstanceSet, colors: Bool = true, alphas: Bool = true) -> J {
    var pairs: [(String, J)] = [("count", .i(set.count)), ("matrices", .f32(set.matrices.prefix(set.count * 16)))]
    if colors && !set.colors.isEmpty { pairs.append(("colors", .f32(set.colors.prefix(set.count * 3)))) }
    if alphas && !set.alphas.isEmpty { pairs.append(("alphas", .f32(set.alphas.prefix(set.count)))) }
    return .o(pairs)
}
/// A posed node, as tools/ambienttrace.mjs's `node(object)` writes one.
func traceNode(p: SIMD3<Double>, q: SIMD4<Double>, s: SIMD3<Double> = SIMD3(1, 1, 1), visible: Bool = true) -> J {
    .o([("p", .v3(p)), ("q", .q4(q)), ("s", .v3(s)), ("v", .b(visible))])
}

final class TraceOut {
    let module: String
    let dir: String
    private var text = ""
    private(set) var samples = 0
    init(module: String, dir: String) { self.module = module; self.dir = dir }

    /// One sample: `state` is compared to 1e-9, `buf` (what three holds in Float32Arrays) to 1e-5.
    func emit(_ frame: Int, state: J = .null, buf: J = .null) {
        J.o([("frame", .i(frame)), ("state", state), ("buf", buf)]).write(&text)
        text += "\n"
        samples += 1
    }
    /// What the web scenario wrote for this side to read (`<module>.in.json`).
    func input() -> AmbientSection {
        let url = URL(fileURLWithPath: "\(dir)/\(module).in.json")
        return AmbientSection(try! JSONSerialization.jsonObject(with: Data(contentsOf: url)))
    }
    /// Data/ambient.json (or the file `AMBIENT_JSON` names).
    lazy var ambient: AmbientData = try! AmbientData(URL(fileURLWithPath: ProcessInfo.processInfo.environment["AMBIENT_JSON"] ?? "Data/ambient.json"))
    func close() { try! text.write(toFile: "\(dir)/\(module).native.jsonl", atomically: true, encoding: .utf8) }
}

/// The trace's seeds: the bake's city (tools/nativecity.mjs) and a pinned run.
let TRACE_SEED = 296
let TRACE_RUN = 4242
