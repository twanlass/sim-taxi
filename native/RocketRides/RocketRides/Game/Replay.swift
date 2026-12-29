import Foundation
import simd

// game/replay.js: the tape (a ring buffer of the last 3.8 s of everything that moves, sampled at
// 30 Hz of sim time) and the crash replay that plays it back from three camera angles.
//
// What the tape records each sample:
//   - every dynamic instanced pool in the scene (the web: every `InstancedMesh` whose
//     instanceMatrix is DynamicDrawUsage, less `boat-wake`): its `count`, its matrices, its
//     instance colours and every other instanced attribute (the particle pools' aAlpha, aFire);
//   - every node under each of the traffic's drawn roots (the taxi's group and any skinned car's):
//     position, quaternion, scale and visibility, as float32.
// Playback (`apply(t)`) brackets `t` between two samples and blends: matrices, colours and
// attributes linearly per instance (snapping instead when an instance appears, disappears or
// jumps more than SNAP_DIST, i.e. a pool slot was reused), node transforms by lerp and slerp.
// `capture()` stops recording and keeps the live frame; `restore()` puts it back.
//
// The highlight reel (Game/Highlights.swift) plays off the same tape, minutes after the ring has gone
// round: `lift` copies a stretch out of it into a clip of its own while it is still there.

private let TAPE_HZ = 30.0
/// The reel's clips set it: CLIP_MAX (Game/Highlights.swift) and the time `lift` takes to copy one.
let TAPE_SECONDS = 3.8
private let SNAP_DIST = 3.0
private let SNAP_SQ = SNAP_DIST * SNAP_DIST
private let NODE_STRIDE = 11

/// An instanced pool the tape can read and write back: `CrashPool` is one, and
/// `TapeSetTrack` wraps an `InstanceSet` owned elsewhere (the traffic's meshes, dust, sparks).
protocol TapeTrack: AnyObject {
    var tapeCount: Int { get set }
    var tapeMatrices: [Float] { get set }
    var tapeColors: [Float]? { get set }
    /// The item size of each further instanced attribute, in the web's attribute order.
    var tapeExtraSizes: [Int] { get }
    func tapeExtra(_ k: Int) -> [Float]
    func setTapeExtra(_ k: Int, _ a: [Float])
}
extension CrashPool: TapeTrack {
    var tapeCount: Int { get { count } set { count = newValue } }
    var tapeMatrices: [Float] { get { matrices } set { matrices = newValue } }
    var tapeColors: [Float]? { get { colors } set { colors = newValue } }
    var tapeExtraSizes: [Int] { extras.map { $0.itemSize } }
    func tapeExtra(_ k: Int) -> [Float] { extras[k].array }
    func setTapeExtra(_ k: Int, _ a: [Float]) { extras[k].array = a }
}
/// An `InstanceSet` somebody else owns, read and written through closures. Its one extra
/// attribute is the per-instance alpha, where the set has one.
final class TapeSetTrack: TapeTrack {
    private let read: () -> InstanceSet
    private let put: (InstanceSet) -> Void
    init(get: @escaping () -> InstanceSet, put: @escaping (InstanceSet) -> Void) { self.read = get; self.put = put }
    var tapeCount: Int { get { read().count } set { var s = read(); s.count = newValue; put(s) } }
    var tapeMatrices: [Float] { get { read().matrices } set { var s = read(); s.matrices = newValue; put(s) } }
    var tapeColors: [Float]? {
        get { let c = read().colors; return c.isEmpty ? nil : c }
        set { var s = read(); s.colors = newValue ?? []; put(s) }
    }
    var tapeExtraSizes: [Int] { read().alphas.isEmpty ? [] : [1] }
    func tapeExtra(_ k: Int) -> [Float] { read().alphas }
    func setTapeExtra(_ k: Int, _ a: [Float]) { var s = read(); s.alphas = a; put(s) }
}
/// A node the tape can read and pose. `CrNode` is one, and the game's crash wiring
/// (Game/CrashWire.swift) tapes the taxi as a tree of them that it copies onto the kit.
protocol TapeNode: AnyObject {
    var tapePosition: CV3 { get set }
    var tapeQuaternion: CQ { get set }
    var tapeScale: CV3 { get set }
    var tapeVisible: Bool { get set }
    /// The top of something dressed mid-run: a clip taken before it was there draws it hidden
    /// (`data.root` on the web).
    var tapeIsRoot: Bool { get }
}
extension TapeNode { var tapeIsRoot: Bool { false } }
extension CrNode: TapeNode {
    var tapePosition: CV3 { get { position } set { position = newValue } }
    var tapeQuaternion: CQ { get { quaternion } set { quaternion = newValue } }
    var tapeScale: CV3 { get { scale } set { scale = newValue } }
    var tapeVisible: Bool { get { visible } set { visible = newValue } }
}

private func isZeroScale(_ m: [Float], _ o: Int) -> Bool {
    let a = Double(m[o]), b = Double(m[o + 1]), c = Double(m[o + 2])
    return a * a + b * b + c * c < 1e-10
}

final class Tape {
    final class Rec {
        var count = 0
        var matrix: [Float]
        var color: [Float]?
        var extras: [[Float]]
        var valid = false
        init(matrix: Int, color: Int?, extras: [Int]) {
            self.matrix = [Float](repeating: 0, count: matrix)
            self.color = color.map { [Float](repeating: 0, count: $0) }
            self.extras = extras.map { [Float](repeating: 0, count: $0) }
        }
    }
    final class Track {
        let mesh: TapeTrack
        var slots: [Rec?]
        init(_ mesh: TapeTrack, _ size: Int) { self.mesh = mesh; slots = [Rec?](repeating: nil, count: size + 1) }
    }
    final class NodeData {
        let node: TapeNode
        var values: [Float]
        var has: [Bool]
        init(_ node: TapeNode, _ size: Int) {
            self.node = node
            values = [Float](repeating: 0, count: (size + 1) * NODE_STRIDE)
            has = [Bool](repeating: false, count: size + 1)
        }
    }
    let size: Int
    private var times: [Double]
    private var head = 0
    private var filled = 0
    private var lastT = -Double.infinity
    private var recording = true
    private var rescanIn = 0
    private var tracks: [Track] = []
    private var trackOf: [ObjectIdentifier: Int] = [:]
    private var nodes: [NodeData] = []
    private var nodeOf: [ObjectIdentifier: Int] = [:]
    private var LIVE: Int { size }
    private let scanPools: () -> [TapeTrack]
    private let rootNodes: () -> [TapeNode]

    /// `pools`: the scene's dynamic instanced pools as they stand now, in scene order, already
    /// without `boat-wake` (main.js L3063's `exclude`). It is asked once a second of tape, as the
    /// web rescans. `roots`: every node under each of `traffic.drawnRoots`, each root first and
    /// then its subtree in traverse order; asked every sample.
    init(pools: @escaping () -> [TapeTrack], roots: @escaping () -> [TapeNode]) {
        size = Int((TAPE_SECONDS * TAPE_HZ).rounded(.up)) + 4
        times = [Double](repeating: .nan, count: size)
        scanPools = pools
        rootNodes = roots
    }
    private func scan() {
        for mesh in scanPools() where trackOf[ObjectIdentifier(mesh)] == nil {
            trackOf[ObjectIdentifier(mesh)] = tracks.count
            tracks.append(Track(mesh, size))
        }
    }
    private func writeSlot(_ slot: Int) {
        for track in tracks {
            let mesh = track.mesh
            let matrices = mesh.tapeMatrices
            let colors = mesh.tapeColors
            let sizes = mesh.tapeExtraSizes
            var rec = track.slots[slot]
            // A pool's fade comes and goes (`InstanceSet.alphas` is empty until something in it
            // dissolves), so a slot recorded without one is made again once there is one to hold.
            if rec == nil || rec!.matrix.count < matrices.count || (rec!.color?.count ?? 0) < (colors?.count ?? 0)
                || rec!.extras.count != sizes.count || sizes.indices.contains(where: { rec!.extras[$0].count < mesh.tapeExtra($0).count }) {
                rec = Rec(matrix: matrices.count, color: colors?.count, extras: sizes.indices.map { mesh.tapeExtra($0).count })
                track.slots[slot] = rec
            }
            let r = rec!
            let n = mesh.tapeCount
            r.count = n
            for e in 0..<min(n * 16, matrices.count) { r.matrix[e] = matrices[e] }
            if r.color != nil, let colors {
                for e in 0..<min(n * 3, colors.count, r.color!.count) { r.color![e] = colors[e] }
            }
            for k in sizes.indices where k < r.extras.count {
                let a = mesh.tapeExtra(k)
                for e in 0..<min(n * sizes[k], a.count, r.extras[k].count) { r.extras[k][e] = a[e] }
            }
            r.valid = true
        }
        for node in rootNodes() {
            let id = ObjectIdentifier(node)
            var data: NodeData
            if let k = nodeOf[id] { data = nodes[k] } else {
                data = NodeData(node, size)
                nodeOf[id] = nodes.count
                nodes.append(data)
            }
            let o = slot * NODE_STRIDE
            let p = node.tapePosition, q = node.tapeQuaternion, s = node.tapeScale
            data.values[o] = Float(p.x); data.values[o + 1] = Float(p.y); data.values[o + 2] = Float(p.z)
            data.values[o + 3] = Float(q.x); data.values[o + 4] = Float(q.y); data.values[o + 5] = Float(q.z); data.values[o + 6] = Float(q.w)
            data.values[o + 7] = Float(s.x); data.values[o + 8] = Float(s.y); data.values[o + 9] = Float(s.z)
            data.values[o + 10] = node.tapeVisible ? 1 : 0
            data.has[slot] = true
        }
    }
    /// Sample the scene at sim time `t`, at most TAPE_HZ times a second of sim time. `force`
    /// takes the sample regardless: the impact frame (main.js L10351, `tapeImpact`).
    func record(_ t: Double, _ force: Bool = false) {
        if !recording { return }
        if !force && t - lastT < 1 / TAPE_HZ - 1e-6 { return }
        if rescanIn <= 0 {
            scan()
            rescanIn = Int(TAPE_HZ)
        }
        rescanIn -= 1
        lastT = t
        times[head] = t
        for track in tracks { track.slots[head]?.valid = false }
        for data in nodes { data.has[head] = false }
        writeSlot(head)
        head = (head + 1) % size
        filled = min(filled + 1, size)
    }
    /// Whether `record(t, force)` would take a sample: the caller's cue to gather what it reads.
    func due(_ t: Double, _ force: Bool = false) -> Bool {
        recording && (force || t - lastT >= 1 / TAPE_HZ - 1e-6)
    }
    func span() -> (start: Double, end: Double)? {
        if filled == 0 { return nil }
        let newest = (head - 1 + size) % size
        let oldest = filled < size ? 0 : head
        return (times[oldest], times[newest])
    }
    private func bracket(_ t: Double) -> (a: Int, b: Int, alpha: Double) {
        var a = -1
        var b = -1
        for k in 0..<filled {
            let slot = (head - filled + k + size) % size
            let st = times[slot]
            if st <= t { a = slot }
            if st >= t {
                b = slot
                break
            }
        }
        if a < 0 { a = b }
        if b < 0 { b = a }
        if a < 0 { return (a, b, 0) }
        let ta = times[a]
        let tb = times[b]
        return (a, b, tb > ta ? (t - ta) / (tb - ta) : 0)
    }
    private func applyTrack(_ track: Track, _ A0: Rec?, _ B0: Rec?, _ alpha: Double) {
        let mesh = track.mesh
        var A = A0, B = B0
        if !(A?.valid ?? false) { A = B }
        if !(B?.valid ?? false) { B = A }
        guard let A, let B, A.valid else { return }
        let near = alpha < 0.5 ? A : B
        let n = near.count
        mesh.tapeCount = n
        var out = mesh.tapeMatrices
        var c = mesh.tapeColors
        let sizes = mesh.tapeExtraSizes
        var dst = sizes.indices.map { mesh.tapeExtra($0) }
        // The pool now may hold less than it did when this was taped.
        func fit(_ a: inout [Float], _ need: Int, _ fill: Float) { if a.count < need { a += [Float](repeating: fill, count: need - a.count) } }
        fit(&out, n * 16, 0)
        if c != nil { fit(&c!, n * 3, 1) }
        for k in sizes.indices { fit(&dst[k], n * sizes[k], 1) }
        let ma = A.matrix
        let mb = B.matrix
        let blend = A !== B && alpha > 0 && alpha < 1
        for i in 0..<n {
            let o = i * 16
            let both = blend && i < A.count && i < B.count
            let zeroA = both && isZeroScale(ma, o)
            let zeroB = both && isZeroScale(mb, o)
            var lerp = both && !zeroA && !zeroB
            let step = zeroA != zeroB
            if lerp {
                let dx = Double(mb[o + 12]) - Double(ma[o + 12])
                let dy = Double(mb[o + 13]) - Double(ma[o + 13])
                let dz = Double(mb[o + 14]) - Double(ma[o + 14])
                lerp = dx * dx + dy * dy + dz * dz < SNAP_SQ
            }
            if lerp {
                for e in 0..<16 { out[o + e] = Float(Double(ma[o + e]) + (Double(mb[o + e]) - Double(ma[o + e])) * alpha) }
            } else {
                let src = (step ? A : near).matrix
                for e in 0..<16 { out[o + e] = src[o + e] }
            }
            let held = step ? A : near
            // A clip's samples are cut to what they hold, so an instance only one of the two has is read
            // off that one alone.
            let from = lerp ? [A, B] : [held]
            if c != nil, from.allSatisfy({ ($0.color?.count ?? 0) >= i * 3 + 3 }) {
                for e in (i * 3)..<(i * 3 + 3) {
                    c![e] = lerp ? Float(Double(A.color![e]) + (Double(B.color![e]) - Double(A.color![e])) * alpha) : held.color![e]
                }
            }
            for k in sizes.indices {
                let size_ = sizes[k]
                // Taped before the pool had this one: whole. (It read past the end and stopped the
                // app on a wreck with a car dissolving; seen on the Apple TV, 2026-12-22.)
                guard from.allSatisfy({ k < $0.extras.count && $0.extras[k].count >= (i + 1) * size_ }) else {
                    for e in (i * size_)..<((i + 1) * size_) { dst[k][e] = 1 }
                    continue
                }
                if !lerp {
                    for e in (i * size_)..<((i + 1) * size_) { dst[k][e] = held.extras[k][e] }
                    continue
                }
                let xa = A.extras[k]
                let xb = B.extras[k]
                for e in (i * size_)..<((i + 1) * size_) { dst[k][e] = Float(Double(xa[e]) + (Double(xb[e]) - Double(xa[e])) * alpha) }
            }
        }
        mesh.tapeMatrices = out
        if c != nil { mesh.tapeColors = c }
        for k in sizes.indices { mesh.setTapeExtra(k, dst[k]) }
    }
    private func applyNode(_ data: NodeData, _ a0: Int, _ b0: Int, _ alpha: Double) {
        var a = a0, b = b0
        if !data.has[a] { a = b }
        if !data.has[b] { b = a }
        if !data.has[a] { return }
        let v = data.values
        let oa = a * NODE_STRIDE
        let ob = b * NODE_STRIDE
        func lerp(_ k: Int) -> Double { Double(v[oa + k]) + (Double(v[ob + k]) - Double(v[oa + k])) * alpha }
        let node = data.node
        node.tapePosition = CV3(lerp(0), lerp(1), lerp(2))
        let qa = CQ(Double(v[oa + 3]), Double(v[oa + 4]), Double(v[oa + 5]), Double(v[oa + 6]))
        let qb = CQ(Double(v[ob + 3]), Double(v[ob + 4]), Double(v[ob + 5]), Double(v[ob + 6]))
        node.tapeQuaternion = CM.slerp(qa, qb, alpha)
        node.tapeScale = CV3(lerp(7), lerp(8), lerp(9))
        node.tapeVisible = v[oa + 10] > 0.5
    }
    /// Pose everything taped as it stood at sim time `t`.
    func apply(_ t: Double) {
        let (a, b, alpha) = bracket(t)
        if a < 0 { return }
        for track in tracks { applyTrack(track, track.slots[a], track.slots[b], alpha) }
        for data in nodes { applyNode(data, a, b, alpha) }
    }
    /// Where `node` was at `t`, or nil if the tape does not have it there.
    func positionAt(_ node: TapeNode, _ t: Double) -> CV3? {
        guard let k = nodeOf[ObjectIdentifier(node)] else { return nil }
        let data = nodes[k]
        let (a, b, alpha) = bracket(t)
        if a < 0 || !data.has[a] || !data.has[b] { return nil }
        let v = data.values
        let oa = a * NODE_STRIDE
        let ob = b * NODE_STRIDE
        func lerp(_ k: Int) -> Double { Double(v[oa + k]) + (Double(v[ob + k]) - Double(v[oa + k])) * alpha }
        return CV3(lerp(0), lerp(1), lerp(2))
    }
    /// Stop recording and keep the live frame, to hand back with `restore()`.
    func capture() {
        recording = false
        scan()
        for track in tracks { track.slots[LIVE]?.valid = false }
        for data in nodes { data.has[LIVE] = false }
        writeSlot(LIVE)
    }
    /// Go on sampling after `capture()`: the reel's wreck runs on past where the replay cut in.
    func resume() { recording = true }
    func restore() {
        for track in tracks { applyTrack(track, track.slots[LIVE], track.slots[LIVE], 0) }
        for data in nodes { applyNode(data, LIVE, LIVE, 0) }
    }
    /// Start copying the stretch `from`...`to` out of the ring: `step(n)` copies that many samples and
    /// answers whether it is over, and `clip` is then the copy, or nil if the ring got there first.
    func lift(_ from: Double, _ to: Double) -> TapeLift { TapeLift(self, from, to) }

    /// The slots holding `from`...`to`, oldest first.
    fileprivate func slots(_ from: Double, _ to: Double) -> [(slot: Int, t: Double)] {
        (0..<filled).compactMap { k in
            let slot = (head - filled + k + size) % size
            return times[slot] >= from && times[slot] <= to ? (slot, times[slot]) : nil
        }
    }
    /// Sample `k` of a lift, copied off its slot. False if the slot has been reused under us.
    fileprivate func copy(_ slot: Int, _ t: Double, into clip: TapeClip, _ k: Int) -> Bool {
        if times[slot] != t { return false }
        clip.stamps[k] = t
        for track in tracks {
            guard let rec = track.slots[slot], rec.valid else { continue }
            var count = min(rec.count, rec.matrix.count / 16)
            while count > 0 && isZeroScale(rec.matrix, (count - 1) * 16) { count -= 1 }
            let id = ObjectIdentifier(track.mesh)
            if count == 0 && clip.tracks[id] == nil { continue }
            let sizes = track.mesh.tapeExtraSizes
            let mine = Rec(matrix: 0, color: nil, extras: [])
            mine.valid = true
            mine.count = count
            mine.matrix = Array(rec.matrix.prefix(count * 16))
            mine.color = rec.color.map { Array($0.prefix(count * 3)) }
            mine.extras = rec.extras.enumerated().map { e, a in Array(a.prefix(count * (e < sizes.count ? sizes[e] : 1))) }
            clip.tracks[id, default: [Rec?](repeating: nil, count: clip.stamps.count)][k] = mine
            clip.bytes += (mine.matrix.count + (mine.color?.count ?? 0) + mine.extras.reduce(0) { $0 + $1.count }) * 4
        }
        for data in nodes where data.has[slot] {
            let id = ObjectIdentifier(data.node)
            if clip.nodes[id] == nil {
                clip.nodes[id] = NodeData(data.node, clip.stamps.count)
                clip.bytes += clip.stamps.count * NODE_STRIDE * 4
            }
            let copy = clip.nodes[id]!
            let o = slot * NODE_STRIDE
            for e in 0..<NODE_STRIDE { copy.values[k * NODE_STRIDE + e] = data.values[o + e] }
            copy.has[k] = true
        }
        return true
    }
    /// Draw `clip` as it stood between its samples `a` and `b`. Between `capture()` and `restore()` only.
    fileprivate func apply(_ clip: TapeClip, _ a: Int, _ b: Int, _ alpha: Double) {
        let empty = Rec(matrix: 0, color: nil, extras: [])
        empty.valid = true
        for track in tracks {
            // Nothing of it was drawn then, so nothing of it is now: whatever the pool holds is from the
            // end of the run.
            let slots = clip.tracks[ObjectIdentifier(track.mesh)]
            applyTrack(track, slots?[a] ?? empty, slots?[b] ?? empty, alpha)
        }
        for data in nodes {
            if let copy = clip.nodes[ObjectIdentifier(data.node)] { applyNode(copy, a, b, alpha) }
            // A vehicle dressed since the clip was taken was not on the road in it.
            else if data.node.tapeIsRoot { data.node.tapeVisible = false }
        }
    }
    func reset() {
        for k in times.indices { times[k] = .nan }
        head = 0
        filled = 0
        lastT = -.infinity
        recording = true
        rescanIn = 0
    }
    func stats() -> (tracks: Int, nodes: Int, samples: Int) { (tracks.count, nodes.count, filled) }
}

/// A copy under way (`tape.lift`): a few samples a frame, so no one frame pays for it.
final class TapeLift {
    private let tape: Tape
    private let want: [(slot: Int, t: Double)]
    private let made: TapeClip
    private var done = 0
    private var torn: Bool
    fileprivate init(_ tape: Tape, _ from: Double, _ to: Double) {
        self.tape = tape
        want = tape.slots(from, to)
        made = TapeClip(tape, want.count)
        torn = want.count < 2
    }
    /// Copy `count` more samples. True when there is nothing left to do.
    func step(_ count: Int = 4) -> Bool {
        var k = 0
        while k < count && done < want.count && !torn {
            if !tape.copy(want[done].slot, want[done].t, into: made, done) { torn = true }
            done += 1
            k += 1
        }
        return torn || done >= want.count
    }
    var clip: TapeClip? { !torn && done >= want.count ? made : nil }
}
/// A stretch of the tape that outlives the ring.
final class TapeClip {
    private unowned let tape: Tape
    fileprivate var stamps: [Double]
    fileprivate var tracks: [ObjectIdentifier: [Tape.Rec?]] = [:]
    fileprivate var nodes: [ObjectIdentifier: Tape.NodeData] = [:]
    fileprivate(set) var bytes = 0
    fileprivate init(_ tape: Tape, _ n: Int) { self.tape = tape; stamps = [Double](repeating: 0, count: n) }
    /// The two samples either side of `t`.
    private func between(_ t: Double) -> (a: Int, b: Int, alpha: Double) {
        var b = 0
        while b < stamps.count - 1 && stamps[b] < t { b += 1 }
        let a = b > 0 && stamps[b] > t ? b - 1 : b
        return (a, b, b > a ? max(0, (t - stamps[a]) / (stamps[b] - stamps[a])) : 0)
    }
    /// Draw the clip as it stood at sim time `t`. Between `capture()` and `restore()` only.
    func apply(_ t: Double) {
        let (a, b, alpha) = between(t)
        tape.apply(self, a, b, alpha)
    }
    func positionAt(_ node: TapeNode, _ t: Double) -> CV3? {
        guard let v = nodes[ObjectIdentifier(node)]?.values else { return nil }
        let (a, b, alpha) = between(t)
        let at = { (e: Int) in Double(v[a * NODE_STRIDE + e]) + (Double(v[b * NODE_STRIDE + e]) - Double(v[a * NODE_STRIDE + e])) * alpha }
        return CV3(at(0), at(1), at(2))
    }
}

// --- The crash replay ------------------------------------------------------------------------

struct ReplayShot { var pre: Double, post: Double, zoomFrom: Double, zoomTo: Double, side: Double; var slow: Double? = nil, ramp: Double? = nil, hold: Double? = nil }
private let SHOTS = [
    ReplayShot(pre: 0.3, post: 0.3, zoomFrom: 17, zoomTo: 14, side: 1),
    ReplayShot(pre: 0.3, post: 0.3, zoomFrom: 14, zoomTo: 11.5, side: -1),
    ReplayShot(pre: 0.3, post: 0.7, zoomFrom: 11, zoomTo: 9, side: 0, slow: 0.25, ramp: 0.22, hold: 0.4),
]
let REPLAY_POST = SHOTS.map { $0.post }.max()!
let REPLAY_SHOTS = SHOTS.count
private let RP_FAST = 0.8
private let RP_SLOW = 0.5
private let RP_RAMP = 0.12
private let YAW_STEP = 15
private let MIN_OFF_GRID = 30.0
private let MIN_SEPARATION = 60.0
private let FRAME_ALONG = [-28.0, -14, 14, 28]
private let FRAME_ACROSS = [-10.0, 0, 10]
private let RP_COAST = 8.0
private let SKY_COST = 2.0
private let LAST_WEIGHT = 1.5
private let RP_JITTER = 0.4
private let RP_BODY = 1.6
private let BODY_SAMPLES: [(Double, Double)] = [(0, 0), (RP_BODY, 0), (-RP_BODY, 0), (0, RP_BODY), (0, -RP_BODY)]
private let ORBIT_DEG = 7.0
private let REPLAY_SHAKE = 1.4
private let MIN_HALF_WIDTH = 0.75
let REPLAY_FLASH_MS = 260.0
/// city/buildings.js.
let REPLAY_SKYLINE_CEILING = 20.5

private func replayEaseInOut(_ t: Double) -> Double { t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2 }
/// Tape seconds per wall second, `u` seconds from the hit: fast in, eased down to slow at it.
private func replayRate(_ u: Double, _ shot: ReplayShot) -> Double {
    let slow = shot.slow ?? RP_SLOW
    let ramp = shot.ramp ?? RP_RAMP
    if u >= 0 { return slow }
    if u <= -ramp { return RP_FAST }
    let s = 1 + u / ramp
    return RP_FAST + (slow - RP_FAST) * s * s * (3 - 2 * s)
}
private let RP_Y_AXIS = CV3(0, 1, 0)
/// The view direction of a camera turned `yaw` about the vertical (camera.js VIEW_DIR is
/// normalize(1, 0.92, 1)).
private func replayViewDir(_ yaw: Double) -> CV3 { CM.applyAxisAngle(VIEW_DIR, RP_Y_AXIS, yaw) }

struct ReplayPoint { var x: Double, y: Double, z: Double, weight: Double }

/// The yaw picker: `heightAt` is game/sightline.js's height field, `random` Math.random.
struct ReplayYaws {
    var heightAt: (Double, Double) -> Double
    var random: () -> Double

    /// Whether the camera turned `yaw` sees (x, y, z) past the buildings.
    func clearAlong(_ x: Double, _ y: Double, _ z: Double, _ yaw: Double) -> Bool { clearToward(x, y, z, replayViewDir(yaw)) }
    /// The same march along any unit direction towards the camera: the reel's low angles.
    func clearToward(_ x: Double, _ y: Double, _ z: Double, _ viewDir: CV3) -> Bool {
        let step = 0.5
        var d = 0.75
        while d < 200 {
            let py = y + viewDir.y * d
            if py > REPLAY_SKYLINE_CEILING { return true }
            if heightAt(x + viewDir.x * d, z + viewDir.z * d) > py { return false }
            d += step
        }
        return true
    }
    func scoreYaw(_ points: [ReplayPoint], _ yaw: Double) -> Double {
        var score = 0.0
        for p in points {
            var seen = 0
            for (ox, oz) in BODY_SAMPLES where clearAlong(p.x + ox, p.y, p.z + oz, yaw) { seen += 1 }
            score += p.weight * (Double(seen) / Double(BODY_SAMPLES.count))
        }
        return score - SKY_COST * skyInFrame(points[0].x, points[0].z, yaw)
    }
    /// Three yaws (radians), each off the street grid's diagonals by no more than 15 degrees
    /// (so a street runs across the frame), at least 60 degrees apart, scored by how much of
    /// the crash each can see and how little empty sky it frames; the last shot weighs most.
    func pickYaws(_ points: [ReplayPoint]) -> [Double] {
        var degs: [Int] = []
        var scores: [Double] = []
        var deg = 0
        while deg < 360 {
            let offDiagonal = abs(Double((deg + 45) % 90 - 45))
            if 45 - offDiagonal < MIN_OFF_GRID { deg += YAW_STEP; continue }
            degs.append(deg)
            scores.append(scoreYaw(points, CM.degToRad(Double(deg))) + random() * RP_JITTER)
            deg += YAW_STEP
        }
        let n = degs.count
        var best: [Int] = []
        var bestValue = -Double.infinity
        for a in 0..<n {
            for b in 0..<n {
                if angleApart(degs[a], degs[b]) < MIN_SEPARATION { continue }
                for c in 0..<n {
                    if angleApart(degs[a], degs[c]) < MIN_SEPARATION { continue }
                    if angleApart(degs[b], degs[c]) < MIN_SEPARATION { continue }
                    let value = scores[a] + scores[b] + LAST_WEIGHT * scores[c]
                    if value > bestValue {
                        bestValue = value
                        best = [a, b, c]
                    }
                }
            }
        }
        return best.map { CM.degToRad(Double(degs[$0])) }
    }
    private func angleApart(_ a: Int, _ b: Int) -> Double {
        let d = abs(a - b) % 360
        return Double(min(d, 360 - d))
    }
}
/// The share of the frame that is past the coast when a camera turned `yaw` looks at (x, z).
func skyInFrame(_ x: Double, _ z: Double, _ yaw: Double) -> Double {
    let viewDir = replayViewDir(yaw)
    let len = hypot(viewDir.x, viewDir.z)
    let ux = -viewDir.x / len
    let uz = -viewDir.z / len
    var sky = 0
    for a in FRAME_ALONG {
        for c in FRAME_ACROSS {
            let px = x + ux * a - uz * c
            let pz = z + uz * a + ux * c
            if abs(px) > HALF_SPAN_X + RP_COAST || abs(pz) > HALF_SPAN_Z + RP_COAST { sky += 1 }
        }
    }
    return Double(sky) / Double(FRAME_ALONG.count * FRAME_ACROSS.count)
}

/// What the replay asks of game/camera.js's controller.
protocol ReplayCamera: AnyObject {
    var replayTarget: XZ { get }       // controller.state.target
    var replayZoom: Double { get }     // controller.state.zoom
    func replaySetShake(_ amount: Double)   // controller.state.shake = amount
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ aspectRatio: Double)
    func kickShake(_ amplitude: Double)
    func updateShake(_ dt: Double, _ aspectRatio: Double)
}
protocol ReplayScrub: AnyObject { func seek(_ at: Double?) }
extension Ejection: ReplayScrub {}
extension Windshield: ReplayScrub {}

/// What the web does to the page while it plays.
enum ReplayOverlay {
    /// `#replay` shown and `body.replaying` set (the HUD hides; a tap anywhere skips).
    case show
    case hide
    // `.replay-flash`, a full-screen white layer: opacity 0.85 to 0 over REPLAY_FLASH_MS (260 ms),
    // ease-out, restarted on every cut and on the hand-back. Drawn by UI/ShellBridge.swift's
    // `ReplayFlashView` (CrashWire counts the cuts into `cutFlashes`).
    case cutFlash
}

final class CrashReplay {
    struct Crash { var t0: Double, x: Double, z: Double, yaw: Double }
    final class Run {
        var live: (x: Double, z: Double, zoom: Double)
        var tapeStart: Double
        var recorded: Double
        var yaws: [Double]
        var shown: [Bool] = []
        var index = 0
        var shot = SHOTS[0]
        var from = 0.0, to = 0.0, t = 0.0
        var hit = false
        var held = 0.0
        var yaw = 0.0
        init(live: (x: Double, z: Double, zoom: Double), tapeStart: Double, recorded: Double, yaws: [Double]) {
            self.live = live; self.tapeStart = tapeStart; self.recorded = recorded; self.yaws = yaws
        }
    }
    private let tape: Tape
    private let controller: ReplayCamera
    private let aspect: () -> Double
    private let wreckage: Wreckage
    private let taxiGroup: TapeNode
    private let overlay: (ReplayOverlay) -> Void
    private let onImpact: (Int) -> Void
    private let hide: [TapeNode]
    private let scrub: [ReplayScrub]
    private let lastHold: Double?
    private let yaws: ReplayYaws
    private var crash: Crash? = nil
    private var run: Run? = nil
    private var taxiAt = CV3(0, 0, 0)

    /// main.js L3076: `hide: [clouds.group]`, `scrub: [ejection, windshield, struckGlass]`,
    /// `onImpact: () => sfx.play('crash', {gain: 0.75})`, `lastHold: (IRIS_HOLD_MS + IRIS_SHUT_MS
    /// + IRIS_BLACK_MS) / 1000`: the wall seconds the last cut holds on its final frame, the iris
    /// pinching shut over it, so the replay hands over on black.
    init(tape: Tape, controller: ReplayCamera, aspect: @escaping () -> Double, wreckage: Wreckage, taxiGroup: TapeNode,
         overlay: @escaping (ReplayOverlay) -> Void = { _ in }, onImpact: @escaping (Int) -> Void = { _ in },
         hide: [TapeNode] = [], scrub: [ReplayScrub] = [], lastHold: Double? = nil,
         heightAt: @escaping (Double, Double) -> Double = { _, _ in 0 }, random: @escaping () -> Double = { mathRandom() }) {
        self.tape = tape; self.controller = controller; self.aspect = aspect; self.wreckage = wreckage
        self.taxiGroup = taxiGroup; self.overlay = overlay; self.onImpact = onImpact
        self.hide = hide; self.scrub = scrub; self.lastHold = lastHold
        yaws = ReplayYaws(heightAt: heightAt, random: random)
    }
    private func cutFlash() { overlay(.cutFlash) }
    /// The wreck happened at sim time `t0`, at (x, z), the taxi heading `yaw`.
    func arm(t0: Double, x: Double, z: Double, yaw: Double) { crash = Crash(t0: t0, x: x, z: z, yaw: yaw) }

    private func beginShot(_ index: Int) {
        guard let run, let crash else { return }
        let shot = SHOTS[index]
        run.index = index
        run.shot = shot
        run.from = max(crash.t0 - shot.pre, run.tapeStart)
        run.to = crash.t0 + max(0, min(shot.post, run.recorded))
        run.t = run.from
        run.hit = false
        run.held = 0
        run.yaw = run.yaws[index]
        controller.replaySetShake(0)
        cutFlash()
        frame(0)
    }
    /// Start playing. False when there is nothing armed or not enough tape before the hit.
    @discardableResult func start() -> Bool {
        guard let crash, run == nil else { return false }
        guard let span = tape.span(), !(span.start > crash.t0 - 0.2) else { return false }
        tape.capture()
        let fx = cos(crash.yaw)
        let fz = -sin(crash.yaw)
        let points = [
            ReplayPoint(x: crash.x, y: 0.8, z: crash.z, weight: 3),
            ReplayPoint(x: crash.x - fx * 6, y: 0.8, z: crash.z - fz * 6, weight: 1),
            ReplayPoint(x: crash.x - fx * 12, y: 0.8, z: crash.z - fz * 12, weight: 1),
        ]
        let target = controller.replayTarget
        // Where the live beat had the camera, to hand it back to on the way out.
        let run = Run(live: (target.x, target.z, controller.replayZoom), tapeStart: span.start,
                      recorded: span.end - crash.t0, yaws: yaws.pickYaws(points))
        self.run = run
        run.shown = hide.map { $0.tapeVisible }
        for o in hide { o.tapeVisible = false }
        overlay(.show)
        beginShot(0)
        return true
    }
    private func frame(_ wallDt: Double) {
        guard let run, let crash else { return }
        let u = run.t - crash.t0
        tape.apply(run.t)
        wreckage.seek(u)
        for s in scrub { s.seek(u) }
        taxiAt = tape.positionAt(taxiGroup, run.t) ?? CV3(crash.x, 0, crash.z)
        let p = taxiAt
        let tx = (crash.x + p.x) / 2
        let tz = (crash.z + p.z) / 2
        let span = run.to - run.from
        let k = span > 0 ? CM.clamp((run.t - run.from) / span, 0, 1) : 1
        let wallSpan = span / (run.shot.slow ?? RP_SLOW)
        let orbitK = k + (wallSpan > 0 ? run.held / wallSpan : 0)
        let ratio = aspect()
        let zoom = (run.shot.zoomFrom + (run.shot.zoomTo - run.shot.zoomFrom) * replayEaseInOut(k)) * max(1, MIN_HALF_WIDTH / ratio)
        let yaw = run.yaw + run.shot.side * CM.degToRad(ORBIT_DEG) * orbitK
        controller.cutTo(tx, tz, zoom, yaw, ratio)
        if wallDt > 0 { controller.updateShake(wallDt, aspect()) }
    }
    /// Advance on the wall clock (main.js L9257). False once it has handed back.
    @discardableResult func update(_ wallDt: Double) -> Bool {
        guard let run, let crash else { return false }
        let before = run.t - crash.t0
        run.t = min(run.to, run.t + wallDt * replayRate(before, run.shot))
        if !run.hit && run.t >= crash.t0 {
            run.hit = true
            controller.kickShake(REPLAY_SHAKE)
            onImpact(run.index)
        }
        if run.t >= run.to && run.hit { run.held += wallDt }
        frame(wallDt)
        let last = run.index == SHOTS.count - 1
        if run.t >= run.to && run.held >= ((last && lastHold != nil ? lastHold : run.shot.hold) ?? 0) {
            if run.index + 1 < SHOTS.count { beginShot(run.index + 1) } else { finish() }
        }
        return self.run != nil
    }
    private func finish() {
        guard let run else { return }
        tape.restore()
        tape.resume()
        wreckage.seek()
        for s in scrub { s.seek(nil) }
        controller.replaySetShake(0)
        controller.cutTo(run.live.x, run.live.z, run.live.zoom, 0, aspect())
        for (k, o) in hide.enumerated() { o.tapeVisible = run.shown[k] }
        overlay(.hide)
        self.run = nil
        crash = nil
        cutFlash()
    }
    /// A tap on the overlay (main.js L3087 then sets `crashBannerAt = now + REPLAY_TAIL`).
    func skip() { finish() }
    /// Play again on the same page: anything playing handed back, and nothing armed.
    func reset() {
        finish()
        crash = nil
    }
    func armed() -> Bool { crash != nil }
    func active() -> Bool { run != nil }
    /// Which shot, and where the playhead is against the hit. `from`/`to` are the shot's own span
    /// against the hit, which the tape can cut short of `post`.
    func progress() -> (shot: Int, u: Double, yaw: Double, from: Double, to: Double)? {
        guard let run, let crash else { return nil }
        return (run.index, run.t - crash.t0, run.yaw, run.from - crash.t0, run.to - crash.t0)
    }
}
