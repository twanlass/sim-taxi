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
