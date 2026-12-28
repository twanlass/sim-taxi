import Foundation
import simd

// The crash's side of Game/GuestWreck.swift: a guest's state parts as the tape's nodes, and the
// clone's draw off the wreckage's stand-in. Apart from GuestWreck.swift because these need the
// crash modules (Game/Replay.swift, Game/CrashMath.swift), which the owners' own traces do not build.

/// A `GuestTapePart` as a node on the tape (game/replay.js records position, quaternion, scale and
/// visibility of every node under a drawn root). Scale is 1 and stays it.
final class GuestTapeNode: TapeNode {
    let part: GuestTapePart
    init(_ part: GuestTapePart) { self.part = part }
    var tapePosition: CV3 { get { part.position() } set { part.setPosition(newValue) } }
    var tapeQuaternion: CQ { get { part.quaternion() } set { part.setQuaternion(newValue) } }
    var tapeScale: CV3 { get { CV3(1, 1, 1) } set {} }
    var tapeVisible: Bool { get { part.visible() } set { part.setVisible(newValue) } }
    /// A guest that drove on since a highlight was taken is not in it.
    var tapeIsRoot: Bool { true }
}

/// A piece of the Loco plume on the tape (game/locoflame.js `tapeRoots`). The web tapes the flame's own tree
/// and its paint; here that tree is `LocoFlame`'s state, so each piece is a node with what it has to say in its
/// place, its scale and whether it is there.
final class PlumeTapeNode: TapeNode {
    enum Piece { case group, barrel(Int), frame(Int), twin(Int), ink(Int) }
    private let flame: LocoFlame, piece: Piece
    init(_ flame: LocoFlame, _ piece: Piece) { self.flame = flame; self.piece = piece }
    static func all(_ flame: LocoFlame) -> [TapeNode] {
        ([.group] + (0..<2).map { .barrel($0) } + (0..<FLAME_FRAMES).flatMap { [.frame($0), .twin($0)] }
            + flame.layerColors.indices.map { .ink($0) }).map { (p: Piece) in PlumeTapeNode(flame, p) }
    }
    var tapePosition: CV3 {
        get {
            switch piece {
            case .group: return flame.groupPosition
            case .barrel(let n): return CV3(flame.barrelYaw[n], flame.barrelWide, flame.barrelZ[n])
            case .ink(let k): return flame.layerColors[k]
            case .frame, .twin: return CV3(0, 0, 0)
            }
        }
        set {
            switch piece {
            case .group: flame.drawn.position = newValue
            case .barrel(let n): flame.drawn.barrelYaw[n] = newValue.x; flame.drawn.barrelWide = newValue.y; flame.drawn.barrelZ[n] = newValue.z
            case .ink(let k): flame.drawn.layerColors[k] = newValue
            case .frame, .twin: break
            }
        }
    }
    var tapeQuaternion: CQ {
        get { if case .group = piece { return flame.groupQuaternion }; return CQ(0, 0, 0, 1) }
        set { if case .group = piece { flame.drawn.quaternion = newValue } }
    }
    var tapeScale: CV3 {
        get {
            switch piece {
            case .group: return flame.groupScale
            case .ink: return CV3(repeating: flame.opacity)
            default: return CV3(1, 1, 1)
            }
        }
        set {
            switch piece {
            case .group: flame.drawn.scale = newValue
            case .ink: flame.drawn.opacity = newValue.x
            default: break
            }
        }
    }
    var tapeVisible: Bool {
        get {
            switch piece {
            case .group: return flame.groupVisible
            case .barrel(let n): return flame.barrelVisible[n]
            case .frame(let f): return flame.frameVisible[f]
            case .twin(let f): return flame.twinFrameVisible[f]
            case .ink: return true
            }
        }
        set {
            switch piece {
            case .group: flame.drawn.visible = newValue
            case .barrel(let n): flame.drawn.barrelVisible[n] = newValue
            case .frame(let f): flame.drawn.frameVisible[f] = newValue
            case .twin(let f): flame.drawn.twinFrameVisible[f] = newValue
            case .ink: break
            }
        }
    }
}

/// The rider in the ejector seat (Ejector.swift) as a node on the tape: their figure's place in the world
/// and whether they are there to be seen. Their limbs stay as they were at the bang.
final class SeatedRiderNode: TapeNode {
    private let ejector: () -> Ejector?
    init(_ ejector: @escaping () -> Ejector?) { self.ejector = ejector }
    var tapePosition: CV3 {
        get { ejector()?.seated.map { CV3($0.person.position.x + $0.home.x, $0.person.position.y + $0.home.y, $0.person.position.z + $0.home.z) } ?? CV3(0, 0, 0) }
        set { if let s = ejector()?.seated { s.person.position = V3(newValue.x, newValue.y, newValue.z) - s.home } }
    }
    var tapeQuaternion: CQ {
        get { ejector()?.seated.map { let q = $0.person.quaternion; return CQ(q.x, q.y, q.z, q.w) } ?? CQ(0, 0, 0, 1) }
        set { ejector()?.seated?.person.quaternion = Q4(newValue.x, newValue.y, newValue.z, newValue.w) }
    }
    var tapeScale: CV3 { get { CV3(1, 1, 1) } set {} }
    /// Riding: `letGo` leaves whoever is in a wreck seated, and out of sight.
    var tapeVisible: Bool {
        get { ejector()?.riding ?? false }
        set { ejector()?.seated?.show(newValue) }
    }
}

/// The rocket engine's shake and its fire (Jet.swift) on the tape: its lean, its lift and which flame is up in
/// the place, the flame's size in the scale.
final class JetTapeNode: TapeNode {
    private let rig: PartsRig
    init(_ rig: PartsRig) { self.rig = rig }
    var tapePosition: CV3 {
        get { CV3(rig.jet.lean, rig.jet.lift, Double(max(0, rig.jet.flame.n))) }
        set { rig.jet.lean = newValue.x; rig.jet.lift = newValue.y; if rig.jet.flame.n >= 0 { rig.jet.flame.n = Int(newValue.z.rounded()) } }
    }
    var tapeQuaternion: CQ { get { CQ(0, 0, 0, 1) } set {} }
    var tapeScale: CV3 {
        get { CV3(rig.jet.flame.long, rig.jet.flame.wide, 1) }
        set { rig.jet.flame.long = newValue.x; rig.jet.flame.wide = newValue.y }
    }
    var tapeVisible: Bool {
        get { rig.jet.flame.n >= 0 }
        set { rig.jet.flame.n = newValue ? max(0, rig.jet.flame.n) : -1 }
    }
}

/// The clone as the wreckage leaves its stand-in `node`: pose, visibility, the scorch (a node tint
/// carries the `keep` share and `toward` the `mix` of the way to `wreckChar`, game/wreckage.js) and
/// the vanish's fade.
func guestWreckDraw(_ n: CrNode, mix: Double) -> GuestWreck.Draw {
    let c = CrashPalette.wreckChar
    return GuestWreck.Draw(
        position: SIMD3(Float(n.position.x), Float(n.position.y), Float(n.position.z)),
        quaternion: simd_quatf(ix: Float(n.quaternion.x), iy: Float(n.quaternion.y), iz: Float(n.quaternion.z), r: Float(n.quaternion.w)),
        scale: SIMD3(Float(n.scale.x), Float(n.scale.y), Float(n.scale.z)), visible: n.visible,
        tint: SIMD3(Float(n.tint.x), Float(n.tint.y), Float(n.tint.z)),
        toward: SIMD4(Float(c.x), Float(c.y), Float(c.z), Float(mix)),
        opacity: Float(n.opacity))
}
