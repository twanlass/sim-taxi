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
