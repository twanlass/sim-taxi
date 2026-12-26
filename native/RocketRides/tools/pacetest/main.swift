// The 2017 Apple TV's frame pacing without the TV: a 60 Hz screen, a 30 Hz link, a GPU that does one frame at a
// time and three drawables, against FramePacer.swift. `free` is what the TV was seen to do with
// present(afterMinimumDuration:): a frame goes up at the first refresh after the GPU finishes it.
// tools/pacetest/run.sh prints how many refreshes each frame was held; exit 1 if the pacer lets one go early.
import Foundation
let R = 1.0 / 60
struct Rng { var s: UInt64; mutating func unit() -> Double { s = s &* 6364136223846793005 &+ 1442695040888963407; return Double(s >> 33) / Double(1 << 31) } }

func run(_ paced: Bool, cpu: Double, gpu: Double, jitter: Double, spikeEvery: Int = 0, deadline: Double = 0, frames: Int = 1800) -> (held: [Int: Int], lag: Double, drops: Int) {
    var rng = Rng(s: 7), held: [Int: Int] = [:], lags: [Double] = []
    let p = FramePacer()
    var gpuFree = 0.0, mainFree = 0.0, lastShown = -1.0, drops = 0
    var out: [(f: FramePacer.Frame, done: Double, up: Double)] = []   // GPU ends in order, so these do too
    var finished = 0, reported = 0
    func settle(until t: Double) {
        while finished < out.count && out[finished].done <= t || reported < finished && out[reported].up <= t {
            if reported < finished && (finished >= out.count || out[reported].up <= out[finished].done) { p.shown(out[reported].f, at: out[reported].up); reported += 1; continue }
            var at = out[finished].done
            if paced { let g = p.finish(out[finished].f, now: at); out[finished].f = g.frame; at = max(at, g.at) }
            // The first refresh `deadline` after it was handed over, and after the one before it.
            var up = ((at + (paced && at > out[finished].done ? 0 : deadline)) / R).rounded(.up) * R
            if paced { up = max(up, ((out[finished].done + deadline) / R).rounded(.up) * R) }
            if lastShown >= 0 { up = max(up, lastShown + R); if finished > 60 { held[Int(((up - lastShown) / R).rounded()), default: 0] += 1 } }
            lastShown = up; out[finished].up = up; lags.append(up - out[finished].f.link); finished += 1
        }
    }
    for k in 1...frames {
        let link = Double(k) * 2 * R
        if mainFree > link { drops += 1; continue }         // the main thread still busy: the link drops it
        settle(until: link)
        if paced && p.skip() { drops += 1; continue }
        var t = link + cpu
        // Three drawables: the third-last frame's comes back when the one after it goes up.
        if out.count >= 3 {
            while finished < out.count - 1 { settle(until: out[finished].done) }
            t = max(t, out[out.count - 2].up)
        }
        mainFree = t
        let ms = gpu + (rng.unit() - 0.5) * 2 * jitter + (spikeEvery > 0 && k % spikeEvery == 0 ? 0.012 : 0)
        let done = max(gpuFree, t) + ms
        gpuFree = done
        out.append((p.plan(link: link, every: R, now: t), done, 0))
    }
    settle(until: .infinity)
    return (held, lags.reduce(0, +) / Double(lags.count) * 1000, drops)
}
var bad = false
func row(_ name: String, cpu: Double, gpu: Double, jitter: Double, spike: Int = 0, deadline: Double = 0) {
    for paced in [false, true] {
        let r = run(paced, cpu: cpu / 1000, gpu: gpu / 1000, jitter: jitter / 1000, spikeEvery: spike, deadline: deadline / 1000)
        let h = r.held.sorted { $0.key < $1.key }.map { "\($0.key)x\($0.value)" }.joined(separator: " ")
        print("\(name.padding(toLength: 34, withPad: " ", startingAt: 0)) \(paced ? "pacer" : "free ")  held \(h.padding(toLength: 30, withPad: " ", startingAt: 0)) lag \(String(format: "%.0f", r.lag)) ms  callbacks not drawn \(r.drops)")
        if paced && (r.held[1] ?? 0) > 0 { bad = true }
    }
}
row("sun: 10 + 23 ms", cpu: 10, gpu: 23, jitter: 1)
row("storm's end: 14 + 26 ms", cpu: 14, gpu: 26, jitter: 3)
row("14 + 19 ms, on a refresh", cpu: 14, gpu: 19.3, jitter: 2)
row("14 + 26, every 60th 12 ms more", cpu: 14, gpu: 26, jitter: 2, spike: 60)
row("rain: 14 + 31 ms", cpu: 14, gpu: 31, jitter: 2)
row("rain: 14 + 34 ms", cpu: 14, gpu: 34, jitter: 2)
row("rain before the cuts: 14 + 40", cpu: 14, gpu: 40, jitter: 3)
row("14 + 26, handed over 6 ms ahead", cpu: 14, gpu: 26, jitter: 3, deadline: 6)
exit(bad ? 1 : 0)
