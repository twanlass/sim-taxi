import Foundation

// Data/ambient.json (tools/ambientstate.mjs): what the ambient effects read off the built city and
// cannot regenerate in Swift (cloud lanes, manholes, tree crowns, the crane's pivot, sign pivots,
// the palette's colours in three's linear space). One section per module, keyed by its name; each
// module's loader pulls what it needs through `AmbientSection`.

struct AmbientSection {
    let value: Any?
    init(_ value: Any?) { self.value = value }
    private var object: [String: Any] { value as? [String: Any] ?? [:] }
    var exists: Bool { value != nil && !(value is NSNull) }
    subscript(key: String) -> AmbientSection { AmbientSection(object[key]) }
    subscript(index: Int) -> AmbientSection { AmbientSection((value as? [Any])?[index]) }
    var keys: [String] { object.keys.sorted() }
    var list: [AmbientSection] { (value as? [Any] ?? []).map(AmbientSection.init) }
    var num: Double { (value as? NSNumber)?.doubleValue ?? 0 }
    var optNum: Double? { exists ? (value as? NSNumber)?.doubleValue : nil }
    var int: Int { Int(num) }
    var bool: Bool { (value as? Bool) ?? false }
    var string: String { value as? String ?? "" }
    var nums: [Double] { (value as? [Any] ?? []).map { ($0 as? NSNumber)?.doubleValue ?? 0 } }
    var vec3: SIMD3<Double> { let a = nums; return SIMD3(a[0], a[1], a[2]) }
    var quat: SIMD4<Double> { let a = nums; return SIMD4(a[0], a[1], a[2], a[3]) }
}

final class AmbientData {
    let root: AmbientSection
    init(_ url: URL) throws {
        root = AmbientSection(try JSONSerialization.jsonObject(with: Data(contentsOf: url)))
    }
    func section(_ name: String) -> AmbientSection { root[name] }
    /// `color(name)` (palette.js): a palette entry as three holds it, linear rgb.
    func color(_ name: String) -> SIMD3<Double> {
        let c = root["palette"][name]
        precondition(c.exists, "ambient.json has no palette colour \(name)")
        return c.vec3
    }
    /// A palette entry that is a list of colours.
    func colors(_ name: String) -> [SIMD3<Double>] { root["palette"][name].list.map { $0.vec3 } }
}
