// The 2017 Apple TV's frame pacing without the TV: a 60 Hz screen, a 30 Hz link, a GPU that does one frame at a
// time and three drawables, against FramePacer.swift. recorded.txt is what frames cost on the TV (2026-12-29);
// the made-up rows after it are the cases it does not hold. `aside` is `-pace min`, the timing before the pacer.
// tools/pacetest/run.sh prints how many refreshes each frame was held. Exit 1 if the pacer shows fewer frames than
// `aside`, or more that were not up for two refreshes, or lags more; or if light scenes are not even.
//
// What the screen does with a frame, as the TV's own logs have it: one presented with its commands goes up at
// the first refresh 6 ms after the GPU ends, and one handed over afterwards only 17 ms after that.
// With those two numbers it gives the TV's own runs back (docs/native.md, "Even frames").
import Foundation
let R = 1.0 / 60, SOON = 0.006, HANDED = 0.017
struct Rng { var s: UInt64; mutating func unit() -> Double { s = s &* 6364136223846793005 &+ 1442695040888963407; return Double(s >> 33) / Double(1 << 31) } }
struct Result { var held: [Int: Int] = [:], lag = 0.0, fps = 0.0, uneven = 0, paced = 0.0 }

/// `cpu` the main thread's own ms a frame, `gpu` the GPU's.
/// `wet` the frames drawn in the rain.
func run(_ p: FramePacer, cpu: [Double], gpu: [Double], wet: [Bool]) -> Result {
    var res = Result(), lags: [Double] = [], ups: [Double] = []
    var gpuFree = 0.0, mainFree = 0.0, paced = 0
    var out: [(f: FramePacer.Frame, done: Double, up: Double)] = []   // GPU ends in order, so these do too
    var finished = 0, reported = 0
    // Everything the GPU and the screen have done by `t`, in the order it happened.
    func settle(_ t: Double) {
        while true {
            let end = finished < out.count ? out[finished].done : .infinity, up = reported < finished ? out[reported].up : .infinity
            guard min(end, up) <= t, min(end, up) < .infinity else { return }
            if up <= end { p.shown(out[reported].f, at: up); reported += 1; continue }
            let g = p.finish(out[finished].f, now: end)
            var at = end + SOON
            if g.frame.paced { at = max(g.at, end + HANDED) } else if let l = ups.last { at = max(at, l + 2 * R - 0.004) }
            if let l = ups.last { at = max(at, l + R / 2) }
            let u = (at / R - 1e-6).rounded(.up) * R
            out[finished].f = g.frame; out[finished].up = u
            ups.append(u); lags.append(u - g.frame.link); finished += 1
        }
    }
    var tick = 1.0
    for k in 0..<gpu.count {
        // The callback at the link's next time, or as soon as the main thread is free if that has gone by.
        var link = tick * 2 * R
        if mainFree > link { link = mainFree; tick = (mainFree / (2 * R)).rounded(.up) } else { tick += 1 }
        settle(link)
        if p.skip() { mainFree = link; link = tick * 2 * R; tick += 1; settle(link) }
        var t = link + cpu[k % cpu.count] / 1000
        // Three drawables: the third-last frame's comes back when the one after it goes up.
        if out.count >= 3 {
            while finished < out.count - 1 { settle(out[finished].done) }
            t = max(t, out[out.count - 2].up)
        }
        settle(t); mainFree = t
        let f = p.plan(link: link, every: R, now: t, spare: !wet[k]); paced += f.paced ? 1 : 0
        gpuFree = max(gpuFree, t) + gpu[k] / 1000
        out.append((f, gpuFree, 0))
    }
    settle(.greatestFiniteMagnitude)
    for (a, b) in zip(ups, ups.dropFirst()) { let h = Int(((b - a) / R).rounded()); res.held[h, default: 0] += 1; if h != 2 { res.uneven += 1 } }
    res.lag = lags.sorted()[lags.count / 2] * 1000; res.fps = Double(ups.count - 1) / (ups.last! - ups[0]); res.paced = Double(paced) / Double(gpu.count)
    return res
}
var bad = false
func row(_ name: String, cpu: [Double], gpu: [Double], wet: [Bool]? = nil, even: Bool = false) {
    var rs: [Result] = []
    for never in [true, false] {
        let r = run(FramePacer(never: never), cpu: cpu, gpu: gpu, wet: wet ?? gpu.map { _ in false }); rs.append(r)
        let h = r.held.sorted { $0.key < $1.key }.map { "\($0.key)x\($0.value)" }.joined(separator: " ")
        print("\(name.padding(toLength: 40, withPad: " ", startingAt: 0)) \(never ? "aside" : "pacer")  \(String(format: "%4.1f", r.fps)) fps  held \(h.padding(toLength: 32, withPad: " ", startingAt: 0)) lag \(String(format: "%.0f ms, paced %.0f%%", r.lag, r.paced * 100))")
    }
    let (a, b) = (rs[0], rs[1]), slack = max(2, gpu.count / 200)
    if b.fps < a.fps - 0.1 || b.uneven > a.uneven + slack || b.lag > a.lag + 17 || even && b.uneven > 45 { bad = true; print("  ^ WORSE than without it") }
}
/// Made up: `n` frames round a middle, each a step from the last, and every `spike`th 12 ms more.
func made(_ mid: Double, _ jitter: Double, _ n: Int, spike: Int = 0, seed: UInt64 = 7) -> [Double] {
    var rng = Rng(s: seed); return (1...n).map { mid + (rng.unit() - 0.5) * 2 * jitter + (spike > 0 && $0 % spike == 0 ? 12 : 0) }
}
typealias Frames = (cpu: [Double], gpu: [Double], wet: [Bool])
var rec: [String: Frames] = [:]
for l in try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n") where !l.hasPrefix("#") {
    let p = l.split(separator: ":"), h = p[0].split(separator: " "), c = h.dropFirst().compactMap { Double($0) }
    var rng = Rng(s: 3)
    let g = p[1].split(separator: " ").compactMap { Double($0) }
    rec[String(h[0])] = (g.map { _ in let u = rng.unit(); return u < 0.5 ? c[0] + (c[1] - c[0]) * u * 2 : c[1] + (c[2] - c[1]) * (u * 2 - 1) }, g, g.map { _ in h[0] != "sun" })
}
func recorded(_ names: String..., less: Double = 0) -> Frames {
    (names.flatMap { rec[$0]!.cpu }, names.flatMap { rec[$0]!.gpu }.map { $0 - less }, names.flatMap { rec[$0]!.wet })
}
func row(_ name: String, _ r: Frames, even: Bool = false) { row(name, cpu: r.cpu, gpu: r.gpu, wet: r.wet, even: even) }
row("TV: sun", recorded("sun"), even: true)
row("TV: storm", recorded("storm"))
row("TV: storm, second run", recorded("storm2"))
row("TV: rain, driving", recorded("drive", "drive"))
row("TV: sun, storm, sun, storm, sun", recorded("sun", "storm", "sun", "storm2", "sun"))
for less in [2.0, 4, 5, 6, 8, 12] { let r = recorded("storm", "storm2", less: less); row("as heavy and dry, \(Int(less)) ms cheaper", cpu: r.cpu, gpu: r.gpu) }
for g in stride(from: 20.0, through: 40, by: 2) { row("made up: 14 + \(Int(g)) ms", cpu: made(14, 2, 1800, seed: 9), gpu: made(g, 2, 1800)) }
row("made up: 14 + 26, every 60th 12 more", cpu: made(14, 2, 1800, seed: 9), gpu: made(26, 2, 1800, spike: 60))
row("made up: 14 + 29, every 20th 12 more", cpu: made(14, 2, 1800, seed: 9), gpu: made(29, 2, 1800, spike: 20))
exit(bad ? 1 : 0)
