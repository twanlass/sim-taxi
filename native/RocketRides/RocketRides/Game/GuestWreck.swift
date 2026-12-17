import Foundation
import simd

// A guest car's wreck and its place on the crash replay's tape: what the street racer, the garbage
// truck, the fire engine and the snowplow share.
//
// **The wreck.** On the web a guest's owner answers `car.guestWreck()` with a *clone* of its shell
// (game/race.js, garbage.js, fire.js, plow.js `wreck()`): ghost outlines stripped, materials cloned
// with `alphaHash = false` and `opacity = 1`, the beacon or the siren pods hidden, placed at the
// group's world transform, and the live shell hidden. The wreckage (game/wreckage.js) then slides
// and scorches the clone. The app has no clone: the kit holds one group per guest, and nothing
// else needs that group until the run resets or the owner brings a new car on, so the wreck is
// drawn *by the live group*. `GuestWreck.draw` is the clone's state this frame, written by
// Game/CrashWire.swift from the wreckage's stand-in; `GuestWreckPainter` poses the group as the
// clone after the owner's own pose. A `draw` that is not visible (before the impact, while the
// replay scrubs: wreckage.js `seek` hides a `hideBefore` shell) leaves the group to the owner,
// so the replay's approach shows the guest as the tape recorded it.
//
// **The tape.** The web's tape records every node under each of `traffic.drawnRoots`: the taxi's
// group and every group a car has worn (`wearSkin`). The app's guests keep their pose as plain
// state that their `pose()` writes to the kit, so each owner hands over `GuestTapePart`s that read
// and write that state as nodes (CrashWire wraps them as `TapeNode`s). The replay writes them,
// the owner's `pose()` draws them, and `Tape.restore` puts the live frame back.

/// What a guest's owner hands the crash (`guestWreck`): where its shell stood when it was hit.
class GuestWreck {
    let position: SIMD3<Double>, quaternion: SIMD4<Double>
    /// The clone as the crash's wreckage leaves it this frame (Game/CrashWire.swift writes it from
    /// its stand-in): the pose, the scorch's `tint` and `toward` (game/wreckage.js), and the
    /// opacity Crushin' It's vanish fades it by (game/vanish.js). Nil once the run's reset has
    /// taken the shell off the scene.
    struct Draw {
        var position: SIMD3<Float>, quaternion: simd_quatf, scale: SIMD3<Float>, visible: Bool
        var tint: SIMD3<Float>, toward: SIMD4<Float>
        var opacity: Float = 1
    }
    var draw: Draw? = nil
    init(position: SIMD3<Double>, quaternion: SIMD4<Double>) { self.position = position; self.quaternion = quaternion }
}

/// Poses a guest's kit group as its wreck's clone, over whatever the owner's pose left. `hidden`
/// are the parts the web's `wreck()` hides on the clone (the beacon, the siren pods).
final class GuestWreckPainter {
    private let kit: Kit
    private let group: KitNode
    private let shell: KitNode?
    private let hidden: [KitNode]
    private let draws: [KitNode]
    private var posed = false
    init?(kit: Kit?, group: KitNode?, shell: KitNode?, hidden: [KitNode]) {
        guard let kit, let group else { return nil }
        self.kit = kit; self.group = group; self.shell = shell; self.hidden = hidden
        draws = kit.descendants(of: group).filter { $0.draw != nil }
    }
    /// Answers whether the group was drawn as the wreck. Call after the owner's own pose.
    @discardableResult func pose(_ wreck: GuestWreck?) -> Bool {
        guard let w = wreck?.draw, w.visible else {
            if posed {
                // Back to the owner: the paint, and the outlines the clone had stripped.
                for n in draws {
                    n.tint = SIMD3(1, 1, 1); n.toward = .zero
                    if n.name.hasPrefix("ghost") { n.visible = true }
                }
                posed = false
            }
            return false
        }
        posed = true
        group.position = w.position
        group.quaternion = w.quaternion
        group.scale = w.scale
        group.visible = true
        shell?.visible = true
        for n in hidden { n.visible = false }
        for n in draws {
            if n.name.hasPrefix("ghost") { n.visible = false; continue }
            // `alphaHash = false`, `opacity = 1` on the clone; vanish.js fades it by opacity.
            n.dissolve = w.opacity < 1
            n.opacity = w.opacity
            n.tint = w.tint
            n.toward = w.toward
        }
        return true
    }
}

/// One node under a guest's drawn root, as the tape reads and writes it: the owner's state behind
/// a position, a quaternion and a visibility (scale is 1 throughout, as every guest group's is).
struct GuestTapePart {
    var position: () -> SIMD3<Double> = { .zero }
    var setPosition: (SIMD3<Double>) -> Void = { _ in }
    var quaternion: () -> SIMD4<Double> = { SIMD4(0, 0, 0, 1) }
    var setQuaternion: (SIMD4<Double>) -> Void = { _ in }
    var visible: () -> Bool = { true }
    var setVisible: (Bool) -> Void = { _ in }

    /// The group: `position` and `quaternion`.
    static func pose(_ p: @escaping () -> SIMD3<Double>, _ setP: @escaping (SIMD3<Double>) -> Void,
                     _ q: @escaping () -> SIMD4<Double>, _ setQ: @escaping (SIMD4<Double>) -> Void) -> GuestTapePart {
        GuestTapePart(position: p, setPosition: setP, quaternion: q, setQuaternion: setQ)
    }
    /// A node whose visibility alone moves (the shell, a beacon).
    static func shown(_ v: @escaping () -> Bool, _ setV: @escaping (Bool) -> Void) -> GuestTapePart {
        GuestTapePart(visible: v, setVisible: setV)
    }
    /// A node turned about one axis alone (`rotation.y = a` on a wheel, `rotation.z` on a hinge):
    /// three's quaternion for it, and the angle back off the tape's blend.
    static func turn(_ axis: Int, _ a: @escaping () -> Double, _ setA: @escaping (Double) -> Void,
                     at offset: SIMD3<Double> = .zero) -> GuestTapePart {
        GuestTapePart(position: { offset },
                      quaternion: { guestAxisQuat(axis, a()) },
                      setQuaternion: { q in setA(2 * atan2(axis == 0 ? q.x : axis == 1 ? q.y : q.z, q.w)) })
    }
}

/// three's `Quaternion.setFromEuler` for a rotation about one axis (0 x, 1 y, 2 z).
func guestAxisQuat(_ axis: Int, _ a: Double) -> SIMD4<Double> {
    let s = sin(a / 2), c = cos(a / 2)
    return axis == 0 ? SIMD4(s, 0, 0, c) : axis == 1 ? SIMD4(0, s, 0, c) : SIMD4(0, 0, s, c)
}

/// A guest that draws into a group of its own: the root it handed `wearSkin`, and its nodes for
/// the tape, root first.
protocol TapedGuest: AnyObject {
    var tapeRoot: AnyObject { get }
    var tapeParts: [GuestTapePart] { get }
}
