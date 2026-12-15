import Foundation

// Not a web file: the browser's `setTimeout` and `performance.now()`, for the ported screens whose
// web source is written against them (the day card, the run-end card, the New Move card's tap
// guard). The app owns one `Timers`, and advances it to the wall clock once a frame, before the HUD
// reads anything; a trace advances it by hand. Callbacks fire in due order, ties in the order set.

final class Timers {
    private(set) var now = 0.0          // ms, as `performance.now()`
    private var nextId = 1
    private var queue: [(id: Int, at: Double, fn: () -> Void)] = []

    init(now: Double = 0) { self.now = now }

    @discardableResult
    func setTimeout(_ fn: @escaping () -> Void, _ ms: Double = 0) -> Int {
        let id = nextId
        nextId += 1
        queue.append((id, now + max(0, ms), fn))
        return id
    }

    func clearTimeout(_ id: Int?) {
        guard let id else { return }
        queue.removeAll { $0.id == id }
    }

    /// Run the clock forward to `to` (ms), firing what falls due on the way, each at its own time.
    func advance(to: Double) {
        while true {
            var pick: Int? = nil
            for (k, item) in queue.enumerated() where item.at <= to {
                if pick == nil || item.at < queue[pick!].at { pick = k }
            }
            guard let k = pick else { break }
            let item = queue.remove(at: k)
            now = max(now, item.at)
            item.fn()
        }
        now = max(now, to)
    }

    func advance(by ms: Double) { advance(to: now + ms) }
}
