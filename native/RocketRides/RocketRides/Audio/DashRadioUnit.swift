import AVFoundation
import AudioToolbox

// The dash radio's signal path (`DASH` in SfxTables.swift, `buildDash` in SfxRadio.swift) as one
// audio unit, and the two synthesised sources sfx.js builds out of Web Audio nodes: the AM static
// that plays into the dash speaker, and the police helicopter's rotor.
//
// **Why a unit of our own.** AVAudioEngine has an EQ and a distortion, and neither can be the
// web's graph: the crush is a tanh quantised to 32 levels a side (a WaveShaper curve), the two pass
// filters are Web Audio's biquads with their Q in dB, and the whole point of the effect is how far
// the crushed end sits from the open one. So the chain is computed here, sample for sample, with
// the web's coefficient formulas and the web's curve:
//
//     radio ──┐                  ┌─ mono ─ drive ─ crush ─ crushOut ─┐
//     static ─┴─ highpass ─ bump ┤                                   ├─ lowpass ─ level ─ out
//                                └─ clean ───────────────────────────┘
//
// It also carries the two gains either side of the chain that a mixer cannot: AVAudioMixerNode's
// volume stops at 1 and the mix's faders do not (Music is 1.26 as shipped), and the gain *before*
// the crush changes what the crush does, so it cannot be folded into the gain after it.
//
// The params are plain values written from the main thread by `SfxEngine.update` and read on the
// render thread; each is eased across the block it lands in, so a 100 Hz update is not a zipper.

/// Web Audio's biquad (the three types the game uses), with the spec's coefficient formulas.
struct SfxBiquadFilter {
    enum Kind { case lowpass, highpass, peaking }
    private var b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0
    private var x1 = [0.0, 0.0], x2 = [0.0, 0.0], y1 = [0.0, 0.0], y2 = [0.0, 0.0]

    /// `q` is in dB for the two pass filters, as Web Audio has it, and a plain Q for peaking;
    /// `gainDb` is the peaking filter's.
    mutating func set(_ kind: Kind, frequency: Double, q: Double, gainDb: Double = 0, sampleRate: Double) {
        let f = frequency / (sampleRate / 2)
        // The spec's edges: a low-pass at Nyquist and a high-pass at 0 pass everything. (The plain
        // formulas put a pole on the unit circle there.)
        if (kind == .lowpass && f >= 0.9999) || (kind == .highpass && f <= 0) {
            b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0
            return
        }
        let w0 = Double.pi * min(max(f, 0), 1)
        let cosw = cos(w0), sinw = sin(w0)
        var a0 = 1.0
        switch kind {
        case .lowpass:
            let alpha = sinw / (2 * pow(10, q / 20))
            b0 = (1 - cosw) / 2; b1 = 1 - cosw; b2 = (1 - cosw) / 2
            a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha
        case .highpass:
            let alpha = sinw / (2 * pow(10, q / 20))
            b0 = (1 + cosw) / 2; b1 = -(1 + cosw); b2 = (1 + cosw) / 2
            a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha
        case .peaking:
            let A = pow(10, gainDb / 40)
            let alpha = sinw / (2 * max(q, 1e-4))
            b0 = 1 + alpha * A; b1 = -2 * cosw; b2 = 1 - alpha * A
            a0 = 1 + alpha / A; a1 = -2 * cosw; a2 = 1 - alpha / A
        }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    }

    @inline(__always)
    mutating func run(_ x: Double, _ ch: Int) -> Double {
        var y = b0 * x + b1 * x1[ch] + b2 * x2[ch] - a1 * y1[ch] - a2 * y2[ch]
        // Denormals: a filter left ringing down into silence would otherwise slow the render thread.
        if abs(y) < 1e-30 { y = 0 }
        x2[ch] = x1[ch]; x1[ch] = x
        y2[ch] = y1[ch]; y1[ch] = y
        return y
    }
}

/// What the dash unit is set to. Written whole from the main thread.
struct DashRadioParams {
    /// The make-up for the headroom the radio's players are turned down by (see `SfxEngine.HEADROOM`).
    var inGain: Float = 1
    var lowHz: Float = Float(DASH_OPEN_LOW)
    var bumpDb: Float = 0
    var highHz: Float = 24000
    var crushOut: Float = 0
    var clean: Float = 1
    /// `dash.level`, and every fader after it on the way to the speakers (Music, Master).
    var outGain: Float = 1
    /// The static's level into the speaker; 0 while it is not playing.
    var staticGain: Float = 0
}

/// The DSP, apart from the AUAudioUnit plumbing so a test can run it on plain arrays.
final class DashRadioKernel {
    var target = DashRadioParams()
    private var now = DashRadioParams()
    private var sampleRate = 48000.0
    private var low = SfxBiquadFilter(), bump = SfxBiquadFilter(), high = SfxBiquadFilter()
    private var lastLow: Float = -1, lastBump: Float = -1000, lastHigh: Float = -1
    private let curve: [Float] = sfxCrushCurve()
    private let staticNoise: [Float]
    private var staticAt = 0
    /// The low end of what is going out, as a mean square: `SfxEngine.bass()` reads it.
    private(set) var bassPower: Float = 0
    private var bassLp = 0.0

    init() {
        staticNoise = DashRadioKernel.staticBuffer(rate: 48000)
    }

    func prepare(sampleRate: Double) { self.sampleRate = sampleRate }

    /// Six seconds of AM static, made once: hiss (white noise through a one-pole low-pass, so it is
    /// a wash rather than a fizz once the speaker band has had it), crackles at about 14 a second,
    /// and a louder pop about one second in two. Six seconds so the loop is not heard as a pattern;
    /// it never plays longer than the vignette anyway. (`staticBuffer` in sfx.js, number for number.)
    static func staticBuffer(rate: Double) -> [Float] {
        var d = [Float](repeating: 0, count: Int((rate * 6).rounded()))
        var lp = 0.0
        for i in 0..<d.count {
            lp += 0.35 * (Double.random(in: 0..<1) * 2 - 1 - lp)
            d[i] = Float(lp * 0.06)
        }
        func click(_ amp: Double, _ len: Int) {
            let at = Int(Double.random(in: 0..<1) * Double(d.count - len))
            let sign: Double = Double.random(in: 0..<1) < 0.5 ? -1 : 1
            for k in 0..<len { d[at + k] += Float(sign * amp * exp(-Double(k) / (Double(len) / 4)) * (k % 2 != 0 ? -0.6 : 1)) }
        }
        for _ in 0..<(6 * 14) { click(0.05 + Double.random(in: 0..<1) * 0.2, 6 + Int(Double.random(in: 0..<1) * 30)) }
        for _ in 0..<3 { click(0.5 + Double.random(in: 0..<1) * 0.3, 60 + Int(Double.random(in: 0..<1) * 120)) }
        return d
    }

    /// A WaveShaper's lookup: the curve spans -1...1, linearly interpolated, clamped outside.
    @inline(__always)
    private func shape(_ x: Double) -> Double {
        let n = curve.count
        let v = Double(n - 1) / 2 * (min(1, max(-1, x)) + 1)
        let k = min(n - 2, Int(v))
        let f = v - Double(k)
        return (1 - f) * Double(curve[k]) + f * Double(curve[k + 1])
    }

    /// One block, in place or not: `inL/inR` to `outL/outR`.
    func process(_ inL: UnsafePointer<Float>, _ inR: UnsafePointer<Float>,
                 _ outL: UnsafeMutablePointer<Float>, _ outR: UnsafeMutablePointer<Float>, _ n: Int) {
        if n == 0 { return }
        let t = target
        // The filters move once a block: a sweep in ~10 ms steps, well under what a 3 s open needs.
        if t.lowHz != lastLow { low.set(.highpass, frequency: Double(t.lowHz), q: DASH.Q, sampleRate: sampleRate); lastLow = t.lowHz }
        if t.bumpDb != lastBump { bump.set(.peaking, frequency: DASH.peakHz, q: 1, gainDb: Double(t.bumpDb), sampleRate: sampleRate); lastBump = t.bumpDb }
        if t.highHz != lastHigh { high.set(.lowpass, frequency: Double(t.highHz), q: DASH.Q, sampleRate: sampleRate); lastHigh = t.highHz }
        // The gains ease across the block.
        let step = 1 / Float(n)
        let dIn = (t.inGain - now.inGain) * step, dCrush = (t.crushOut - now.crushOut) * step
        let dClean = (t.clean - now.clean) * step, dOut = (t.outGain - now.outGain) * step
        let dStatic = (t.staticGain - now.staticGain) * step
        var gIn = now.inGain, gCrush = now.crushOut, gClean = now.clean, gOut = now.outGain, gStatic = now.staticGain
        let crushed = t.crushOut != 0 || now.crushOut != 0
        let hissing = t.staticGain != 0 || now.staticGain != 0
        // Where "bass" stops for the street racer's underglow: the kick and the bass line (BASS_HZ, 150).
        let bassK = 1 - exp(-2 * Double.pi * 150 / sampleRate)
        var power = Double(bassPower)
        for i in 0..<n {
            gIn += dIn; gCrush += dCrush; gClean += dClean; gOut += dOut; gStatic += dStatic
            var l = Double(inL[i] * gIn), r = Double(inR[i] * gIn)
            if hissing {
                let s = Double(staticNoise[staticAt] * gStatic)
                staticAt += 1
                if staticAt == staticNoise.count { staticAt = 0 }
                l += s; r += s
            }
            l = bump.run(low.run(l, 0), 0)
            r = bump.run(low.run(r, 1), 1)
            var cl = l * Double(gClean), cr = r * Double(gClean)
            if crushed {
                // One speaker: both sides down to one, driven into the curve, back out to both.
                let c = shape((l + r) * 0.5 * DASH.drive) * Double(gCrush)
                cl += c; cr += c
            }
            cl = high.run(cl, 0) * Double(gOut)
            cr = high.run(cr, 1) * Double(gOut)
            outL[i] = Float(cl)
            outR[i] = Float(cr)
            bassLp += bassK * ((cl + cr) * 0.5 - bassLp)
            power += 0.002 * (bassLp * bassLp - power)
        }
        bassPower = Float(power)
        now = t
    }
}

/// The kernel as an in-process audio unit, so AVAudioEngine can put it in the music's path.
final class DashRadioUnit: AUAudioUnit {
    static let description = AudioComponentDescription(
        componentType: kAudioUnitType_Effect,
        componentSubType: 0x72726473,         // 'rrds'
        componentManufacturer: 0x526b5264,    // 'RkRd'
        componentFlags: 0, componentFlagsMask: 0)

    private static var registered = false
    /// An `AVAudioUnitEffect` wrapping a new unit, and its kernel. Nil if the system will not make one.
    static func make() -> (node: AVAudioUnitEffect, kernel: DashRadioKernel)? {
        if !registered {
            AUAudioUnit.registerSubclass(DashRadioUnit.self, as: description, name: "RocketRides: Dash radio", version: 1)
            registered = true
        }
        let node = AVAudioUnitEffect(audioComponentDescription: description)
        guard let unit = node.auAudioUnit as? DashRadioUnit else { return nil }
        return (node, unit.kernel)
    }

    let kernel = DashRadioKernel()
    private var inBus: AUAudioUnitBus!
    private var outBus: AUAudioUnitBus!
    private var ins: AUAudioUnitBusArray!
    private var outs: AUAudioUnitBusArray!
    private var inList: UnsafeMutableAudioBufferListPointer?
    private var store: [UnsafeMutablePointer<Float>] = []

    override init(componentDescription: AudioComponentDescription, options: AudioComponentInstantiationOptions = []) throws {
        try super.init(componentDescription: componentDescription, options: options)
        let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
        inBus = try AUAudioUnitBus(format: format)
        outBus = try AUAudioUnitBus(format: format)
        ins = AUAudioUnitBusArray(audioUnit: self, busType: .input, busses: [inBus])
        outs = AUAudioUnitBusArray(audioUnit: self, busType: .output, busses: [outBus])
        maximumFramesToRender = 4096
    }

    deinit { letGo() }
    private func letGo() {
        for p in store { p.deallocate() }
        store = []
        if let inList { Darwin.free(inList.unsafeMutablePointer) }
        inList = nil
    }

    override var inputBusses: AUAudioUnitBusArray { ins }
    override var outputBusses: AUAudioUnitBusArray { outs }

    override func allocateRenderResources() throws {
        try super.allocateRenderResources()
        letGo()
        let cap = Int(maximumFramesToRender)
        inList = AudioBufferList.allocate(maximumBuffers: 2)
        store = (0..<2).map { _ in UnsafeMutablePointer<Float>.allocate(capacity: cap) }
        kernel.prepare(sampleRate: outBus.format.sampleRate)
    }

    override func deallocateRenderResources() {
        super.deallocateRenderResources()
        letGo()
    }

    override var internalRenderBlock: AUInternalRenderBlock {
        return { [unowned self] _, timestamp, frames, _, outData, _, pull in
            guard let pull, let inList = self.inList, self.store.count == 2 else { return kAudioUnitErr_NoConnection }
            let n = Int(frames)
            for c in 0..<2 {
                inList[c] = AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(n * 4), mData: UnsafeMutableRawPointer(self.store[c]))
            }
            var flags = AudioUnitRenderActionFlags()
            let err = pull(&flags, timestamp, frames, 0, inList.unsafeMutablePointer)
            if err != noErr { return err }
            let out = UnsafeMutableAudioBufferListPointer(outData)
            guard out.count >= 2, let inL = inList[0].mData, let inR = inList[1].mData else { return kAudioUnitErr_FormatNotSupported }
            // The host may hand over an output list with no memory behind it: lend it ours.
            for c in 0..<2 where out[c].mData == nil { out[c].mData = UnsafeMutableRawPointer(self.store[c]) }
            self.kernel.process(inL.assumingMemoryBound(to: Float.self), inR.assumingMemoryBound(to: Float.self),
                                out[0].mData!.assumingMemoryBound(to: Float.self),
                                out[1].mData!.assumingMemoryBound(to: Float.self), n)
            return noErr
        }
    }
}

/// The police helicopter's rotor (`makeRotor` in Sfx.swift, whose numbers these are): low-passed
/// noise for the wash, chopped by a ROTOR_CHOP Hz tremolo for the blade slap, with a low sine under
/// it for the thump. **A stand-in**: there is no recording of one in the designer's set.
final class RotorSynth {
    /// Set from the main thread: whether there is anything to hear. Silent blocks cost nothing.
    var on = false
    private var seed: UInt32 = 0x9e3779b9
    private var filter = SfxBiquadFilter()
    private var phase = 0.0
    private var lfo = 0.0
    private let sampleRate: Double

    init(sampleRate: Double) {
        self.sampleRate = sampleRate
        filter.set(.lowpass, frequency: 520, q: 0.9, sampleRate: sampleRate)
    }

    func node(format: AVAudioFormat) -> AVAudioSourceNode {
        AVAudioSourceNode(format: format) { [unowned self] silence, _, frames, abl in
            let out = UnsafeMutableAudioBufferListPointer(abl)
            let n = Int(frames)
            if !self.on {
                for b in out { memset(b.mData, 0, Int(b.mDataByteSize)) }
                silence.pointee = true
                return noErr
            }
            let dThump = 2 * Double.pi * 58 / self.sampleRate
            let dLfo = 2 * Double.pi * ROTOR_CHOP / self.sampleRate
            for i in 0..<n {
                // xorshift32: white noise is white noise, and the system's generator takes a lock.
                self.seed ^= self.seed << 13; self.seed ^= self.seed >> 17; self.seed ^= self.seed << 5
                let white = Double(self.seed) / 2147483648.0 - 1
                // The chop: a gain swung between 0.08 and 1 by a sine at the blade-pass rate.
                let chop = 0.54 + 0.46 * sin(self.lfo)
                let s = Float((self.filter.run(white, 0) + 0.55 * sin(self.phase)) * chop)
                self.phase += dThump
                self.lfo += dLfo
                for b in out { b.mData!.assumingMemoryBound(to: Float.self)[i] = s }
            }
            if self.phase > 2 * Double.pi * 1000 { self.phase -= 2 * Double.pi * 1000 }
            if self.lfo > 2 * Double.pi * 1000 { self.lfo -= 2 * Double.pi * 1000 }
            return noErr
        }
    }
}
