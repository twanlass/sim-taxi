// CSS and Web Animations keyframes as functions of time, so an animation the web writes as a list
// of stops plays the same here inside a TimelineView. Foundation only.
import Foundation

enum Keyframes {
    typealias Stop = (at: Double, v: Double)

    /// `el.animate(stops, { easing })`: the curve bends the whole run, the stops are linear in it.
    static func whole(_ t: Double, _ easing: CubicBezier?, _ stops: [Stop]) -> Double {
        let p = min(1, max(0, t))
        return linear(easing.map { $0(p) } ?? p, stops)
    }

    /// A CSS `@keyframes` rule: `animation-timing-function` bends each stop-to-stop span by itself.
    static func perSpan(_ t: Double, _ easing: CubicBezier?, _ stops: [Stop]) -> Double {
        let p = min(1, max(0, t))
        guard let first = stops.first, let last = stops.last else { return 0 }
        if p <= first.at { return first.v }
        if p >= last.at { return last.v }
        for i in 1..<stops.count where p <= stops[i].at {
            let a = stops[i - 1], b = stops[i]
            let u = (p - a.at) / max(1e-9, b.at - a.at)
            return a.v + (b.v - a.v) * (easing.map { $0(u) } ?? u)
        }
        return last.v
    }

    static func linear(_ p: Double, _ stops: [Stop]) -> Double {
        guard let first = stops.first, let last = stops.last else { return 0 }
        if p <= first.at { return first.v }
        if p >= last.at { return last.v }
        for i in 1..<stops.count where p <= stops[i].at {
            let a = stops[i - 1], b = stops[i]
            return a.v + (b.v - a.v) * (p - a.at) / max(1e-9, b.at - a.at)
        }
        return last.v
    }
}

/// A cubic bezier easing evaluated by hand, for the animations driven off a clock instead of
/// SwiftUI's own (the run-end count, the earning's flight).
struct CubicBezier {
    let x1, y1, x2, y2: Double
    static let rise = CubicBezier(x1: 0.22, y1: 1, x2: 0.36, y2: 1)
    static let easeInOut = CubicBezier(x1: 0.42, y1: 0, x2: 0.58, y2: 1)
    static let easeOut = CubicBezier(x1: 0, y1: 0, x2: 0.58, y2: 1)
    static let easeIn = CubicBezier(x1: 0.42, y1: 0, x2: 1, y2: 1)
    static let ease = CubicBezier(x1: 0.25, y1: 0.1, x2: 0.25, y2: 1)
    static let pop = CubicBezier(x1: 0.34, y1: 1.56, x2: 0.64, y2: 1)
    func callAsFunction(_ x: Double) -> Double {
        if x <= 0 { return 0 }
        if x >= 1 { return 1 }
        func bez(_ t: Double, _ a: Double, _ b: Double) -> Double {
            let u = 1 - t
            return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t
        }
        var lo = 0.0, hi = 1.0, t = x
        for _ in 0..<24 {
            let v = bez(t, x1, x2)
            if abs(v - x) < 1e-6 { break }
            if v < x { lo = t } else { hi = t }
            t = (lo + hi) / 2
        }
        return bez(t, y1, y2)
    }
}
