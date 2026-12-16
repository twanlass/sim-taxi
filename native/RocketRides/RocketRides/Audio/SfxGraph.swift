import Foundation

// The slice of Web Audio that game/sfx.js is written against, as plain Swift objects.
//
// Sfx.swift is sfx.js line for line, and sfx.js is a program that builds a graph of gain nodes and
// schedules AudioParams on an audio clock. So the port keeps that shape: the same nodes, made in
// the same order, with the same calls on the same params. This file is those nodes and nothing
// that makes a sound. A *backend* (SfxBackend) owns the clock and plays the sources:
//
//  - `SfxClock` (below) is a clock that moves when it is told to and ends each source when its
//    time is up. It is what the trace runs on (tools/audiotrace) and what a Mac test or a phone
//    with no audio hardware falls back to.
//  - `SfxEngine` (SfxEngine.swift, AVFoundation) plays the sources on AVAudioEngine and reads each
//    voice's gain, pan and rate off these params on a timer.
//
// **A param here is a real timeline**, not a recorder: setValueAtTime, the two ramps, setTargetAtTime
// and cancelScheduledValues, evaluated the way the Web Audio spec says. That is what lets `.value`
// be read back (sfx.js does, in `openDash`, `fadeOutMusic` and `repick`), and it is where the
// AVAudioEngine backend gets its numbers: AVAudioEngine has no sample-accurate automation, so the
// curves live here and the engine samples them (see SfxEngine.swift). tools/audiotrace.mjs's stub
// is the same evaluator in JS, and the two are diffed.

/// One line of the trace: `[time, kind, ...]`. Nil outside the trace tool.
protocol SfxTracer: AnyObject {
    func line(_ time: Double, _ items: [Any?])
}

/// Owns the audio clock and plays the sources. See the two backends named at the top.
protocol SfxBackend: AnyObject {
    /// Seconds on the audio clock. Stands still while suspended (a pause), as `ctx.currentTime` does.
    var currentTime: Double { get }
    var sampleRate: Double { get }
    func start(_ src: SfxSource, when: Double, offset: Double, duration: Double?)
    func stop(_ src: SfxSource, when: Double)
    func suspend()
    func resume()
}

/// `AudioContext`: makes nodes, numbers them, and reads the backend's clock.
final class SfxContext {
    let backend: SfxBackend
    weak var tracer: SfxTracer?
    let destination: SfxNode
    private(set) var nextId = 1
    /// Every param made, for the trace's samples. Only kept while tracing: a session makes thousands.
    private(set) var params: [SfxParam] = []
    private(set) var suspended = false

    init(backend: SfxBackend, tracer: SfxTracer? = nil) {
        self.backend = backend
        self.tracer = tracer
        destination = SfxNode(destination: ())
        log(["context"])
    }

    var currentTime: Double { backend.currentTime }
    var sampleRate: Double { backend.sampleRate }

    func log(_ items: [Any?]) { tracer?.line(currentTime, items) }
    fileprivate func takeId() -> Int { defer { nextId += 1 }; return nextId }
    fileprivate func register(_ p: SfxParam) { if tracer != nil { params.append(p) } }

    func createGain() -> SfxGain { SfxGain(self) }
    func createStereoPanner() -> SfxPanner { SfxPanner(self) }
    func createBiquadFilter() -> SfxBiquad { SfxBiquad(self) }
    func createWaveShaper() -> SfxShaper { SfxShaper(self) }
    func createOscillator() -> SfxOscillator { SfxOscillator(self) }
    func createBufferSource() -> SfxSource { SfxSource(self) }
    /// `createBuffer(1, length, rate)`: a buffer the page fills itself (the rotor's noise, the dash
    /// radio's static). Named by its length; the engine synthesises both rather than playing a buffer.
    func createBuffer(length: Int) -> SfxBuffer {
        SfxBuffer(name: "synth:\(length)", duration: Double(length) / sampleRate)
    }

    func suspend() {
        if suspended { return }
        suspended = true
        log(["suspend"])
        backend.suspend()
    }
    func resume() {
        if !suspended { return }
        suspended = false
        log(["resume"])
        backend.resume()
    }
}

/// A decoded file, as far as the logic cares: its name and how long it is.
final class SfxBuffer {
    let name: String
    let duration: Double
    init(name: String, duration: Double) { self.name = name; self.duration = duration }
}

// MARK: - AudioParam

private enum SfxMode {
    case hold(Double)
    case target(v0: Double, t0: Double, target: Double, tau: Double)

    func at(_ t: Double) -> Double {
        switch self {
        case .hold(let v): return v
        case .target(let v0, let t0, let target, let tau):
            return tau > 0 ? target + (v0 - target) * exp(-(t - t0) / tau) : target
        }
    }
}

private struct SfxEvent {
    enum Kind { case set, lin, exp, target }
    var kind: Kind
    var v: Double
    var time: Double
    var tau: Double = 0
}

/// `AudioParam`.
final class SfxParam {
    let ctx: SfxContext
    let pid: String
    private var mode: SfxMode
    private var tPrev = 0.0
    private var events: [SfxEvent] = []
    private var touched = -Double.infinity

    fileprivate init(_ ctx: SfxContext, _ nodeId: Int, _ name: String, _ v: Double) {
        self.ctx = ctx
        pid = "\(nodeId).\(name)"
        mode = .hold(v)
        ctx.register(self)
    }

    private func apply(_ e: SfxEvent) {
        if e.kind == .target {
            mode = .target(v0: mode.at(e.time), t0: e.time, target: e.v, tau: e.tau)
        } else {
            mode = .hold(e.v)
        }
        tPrev = e.time
    }

    func valueAt(_ t: Double) -> Double {
        var mode = self.mode
        var tPrev = self.tPrev
        for e in events {
            if e.kind == .lin || e.kind == .exp {
                if t < e.time {
                    let v0 = mode.at(tPrev)
                    let f = (t - tPrev) / (e.time - tPrev)
                    if e.kind == .lin { return v0 + (e.v - v0) * f }
                    return v0 * e.v > 0 ? v0 * pow(e.v / v0, f) : v0
                }
                mode = .hold(e.v)
                tPrev = e.time
            } else {
                if t < e.time { return mode.at(t) }
                if e.kind == .target {
                    mode = .target(v0: mode.at(e.time), t0: e.time, target: e.v, tau: e.tau)
                } else {
                    mode = .hold(e.v)
                }
                tPrev = e.time
            }
        }
        return mode.at(t)
    }

    private func insert(_ e: SfxEvent) {
        let now = ctx.currentTime
        touched = now
        // Fold what is behind the clock into the base, so a bed steered every frame stays two events long.
        while events.count >= 2 && events[1].time <= now { apply(events.removeFirst()) }
        var i = events.count
        while i > 0 && events[i - 1].time > e.time { i -= 1 }
        events.insert(e, at: i)
    }

    var value: Double {
        get { valueAt(ctx.currentTime) }
        set {
            ctx.log(["set", pid, newValue])
            insert(SfxEvent(kind: .set, v: newValue, time: ctx.currentTime))
        }
    }
    func setValueAtTime(_ v: Double, _ time: Double) {
        ctx.log(["sv", pid, v, time])
        insert(SfxEvent(kind: .set, v: v, time: time))
    }
    func linearRampToValueAtTime(_ v: Double, _ time: Double) {
        ctx.log(["lin", pid, v, time])
        insert(SfxEvent(kind: .lin, v: v, time: time))
    }
    func exponentialRampToValueAtTime(_ v: Double, _ time: Double) {
        ctx.log(["exp", pid, v, time])
        insert(SfxEvent(kind: .exp, v: v, time: time))
    }
    func setTargetAtTime(_ v: Double, _ time: Double, _ tau: Double) {
        ctx.log(["st", pid, v, time, tau])
        insert(SfxEvent(kind: .target, v: v, time: time, tau: tau))
    }
    func cancelScheduledValues(_ time: Double) {
        ctx.log(["cancel", pid, time])
        let now = ctx.currentTime
        let cur = valueAt(now)
        touched = now
        events.removeAll { $0.time >= time }
        if case .target(_, let t0, _, _) = mode, t0 >= time { mode = .hold(cur) }
    }
    /// Whether a trace sample should print it: touched lately, or with something still scheduled.
    func lively(_ now: Double) -> Bool {
        let last = events.last?.time ?? -Double.infinity
        return touched > now - 3 || last > now - 3
    }
}

// MARK: - Nodes

/// `AudioNode`. `outs` is who it plays into, which is how the engine finds a voice's path to the speakers.
class SfxNode {
    let id: Int
    let type: String
    let ctx: SfxContext!
    private(set) var outs: [SfxNode] = []

    fileprivate init(_ ctx: SfxContext, _ type: String) {
        self.ctx = ctx
        self.type = type
        id = ctx.takeId()
        ctx.log(["node", id, type])
    }
    fileprivate init(destination: Void) {
        ctx = nil
        type = "destination"
        id = 0
    }

    @discardableResult
    func connect<N: SfxNode>(_ to: N) -> N {
        ctx.log(["connect", id, to.id])
        outs.append(to)
        return to
    }
    /// Into a param: the rotor's tremolo. Nothing here evaluates it; the engine's rotor is one synth.
    func connect(_ to: SfxParam) {
        ctx.log(["connect", id, to.pid])
    }
}

final class SfxGain: SfxNode {
    let gain: SfxParam
    var channelCount = 2 { didSet { ctx.log(["prop", id, "channelCount", channelCount]) } }
    var channelCountMode = "max" { didSet { ctx.log(["prop", id, "channelCountMode", channelCountMode]) } }
    fileprivate init(_ ctx: SfxContext) {
        let id = ctx.nextId
        gain = SfxParam(ctx, id, "gain", 1)
        super.init(ctx, "gain")
    }
}

final class SfxPanner: SfxNode {
    let pan: SfxParam
    fileprivate init(_ ctx: SfxContext) {
        pan = SfxParam(ctx, ctx.nextId, "pan", 0)
        super.init(ctx, "panner")
    }
}

final class SfxBiquad: SfxNode {
    let frequency: SfxParam
    let Q: SfxParam
    let gain: SfxParam
    var filterType = "lowpass" { didSet { ctx.log(["prop", id, "type", filterType]) } }
    fileprivate init(_ ctx: SfxContext) {
        let id = ctx.nextId
        frequency = SfxParam(ctx, id, "frequency", 350)
        Q = SfxParam(ctx, id, "Q", 1)
        gain = SfxParam(ctx, id, "gain", 0)
        super.init(ctx, "biquad")
    }
}

final class SfxShaper: SfxNode {
    var curve: [Float] = [] {
        didSet {
            var sum = 0.0
            for x in curve { sum += Double(x) }
            ctx.log(["prop", id, "curve", curve.count, sum])
        }
    }
    fileprivate init(_ ctx: SfxContext) { super.init(ctx, "shaper") }
}

final class SfxOscillator: SfxNode {
    let frequency: SfxParam
    fileprivate init(_ ctx: SfxContext) {
        frequency = SfxParam(ctx, ctx.nextId, "frequency", 440)
        super.init(ctx, "osc")
    }
    func start() { ctx.log(["oscstart", id]) }
}

/// `AudioBufferSourceNode`.
final class SfxSource: SfxNode {
    let playbackRate: SfxParam
    var buffer: SfxBuffer!
    var loop = false
    var loopStart = 0.0
    var loopEnd = 0.0
    /// Called once, by the backend, when the source has played out or been stopped. Cleared after.
    var onended: (() -> Void)?
    /// A hint for the engine and nothing sfx.js has: this source's rate is steered while it plays
    /// (the two engine beds), so it needs a voice that can change pitch.
    var steersRate = false
    /// When it ends on the clock, as far as that is known at `start` (a loop: never, until `stop`).
    fileprivate(set) var endAt = Double.infinity
    /// When it starts on the clock.
    fileprivate(set) var startAt = 0.0
    private(set) var started = false
    /// Set by the backend when it ends.
    var done = false

    fileprivate init(_ ctx: SfxContext) {
        playbackRate = SfxParam(ctx, ctx.nextId, "playbackRate", 1)
        super.init(ctx, "source")
    }

    func start(_ when: Double = 0, _ offset: Double = 0, _ duration: Double? = nil) {
        let now = ctx.currentTime
        started = true
        let at = max(when, now)
        startAt = at
        let rate = playbackRate.value
        ctx.log(["start", id, buffer.name, when, offset, duration, loop, loopStart, loopEnd, rate])
        // A one-shot's rate never moves after it starts, so its end is known now. A loop only ends on a stop.
        if !loop { endAt = min(endAt, at + (duration ?? (buffer.duration - offset)) / rate) }
        ctx.backend.start(self, when: when, offset: offset, duration: duration)
    }

    func stop(_ when: Double = 0) {
        let now = ctx.currentTime
        ctx.log(["stop", id, when])
        endAt = min(endAt, max(when, now))
        started = true
        ctx.backend.stop(self, when: when)
    }
}

// MARK: - The clock with no speakers

/// A backend that keeps time and plays nothing: the clock moves when `advance` says, and each
/// source ends when its time is up, oldest end first. The trace runs on it, and so does a build
/// with no audio (`Sfx` wants a clock whatever happens, the way sfx.js wants a context).
final class SfxClock: SfxBackend {
    private(set) var currentTime = 0.0
    let sampleRate = 48000.0
    private var running = true
    private var sources: [SfxSource] = []
    weak var ctx: SfxContext?

    func start(_ src: SfxSource, when: Double, offset: Double, duration: Double?) { track(src) }
    func stop(_ src: SfxSource, when: Double) { track(src) }
    func suspend() { running = false }
    func resume() { running = true }

    private func track(_ src: SfxSource) {
        if !sources.contains(where: { $0 === src }) { sources.append(src) }
    }

    func advance(_ dt: Double) {
        if !running { return }
        currentTime += dt
        let due = sources.enumerated().filter { !$0.element.done && $0.element.endAt <= currentTime }
            .sorted { a, b in
                a.element.endAt != b.element.endAt ? a.element.endAt < b.element.endAt : a.element.id < b.element.id
            }
        for (_, s) in due {
            s.done = true
            ctx?.log(["ended", s.id])
            let ended = s.onended
            s.onended = nil
            ended?()
        }
        if !due.isEmpty { sources.removeAll { $0.done } }
    }
}
