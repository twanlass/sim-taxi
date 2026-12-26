import Foundation
import simd

// The game's half of the shader uniforms that belong to no one node (Kit.swift `ShaderState`):
// the L train's fade slots (main.js `ltrainFadePoints`, L7820, handed to `ltrain.setFadePoints` each
// frame at L9431) and the tree sway's slots (game/treesway.js, which three reads off the uniform
// objects by reference). Kept out of Game.swift, which only calls these.

extension Game {
    /// main.js `ltrainFadePoints()`: every visible pin on the board (the rider's and the drop-off's),
    /// where the L's deck must not hide it. (The title reel's own subjects are not ported: the title
    /// here holds no reel; `?trainfade=classic`'s taxi point is not carried.)
    func ltrainFadePoints() -> [(x: Double, z: Double, strength: Double?)?] {
        guard let fares else { return [] }
        var out: [(x: Double, z: Double, strength: Double?)?] = []
        for slot in fares.slots where slot.rootVisible {
            // `pin.getWorldPosition`: the pin's group under the slot's root, which stands at the origin.
            for pin in [slot.passenger, slot.destination] where pin.groupVisible {
                // The post, out on the kerb: the pin's own group stands on the middle of the junction.
                out.append((pin.groupPosition.x + pin.postPosition.x, pin.groupPosition.z + pin.postPosition.z, nil))
            }
        }
        return out
    }

    /// This frame's `ShaderState`.
    func shaderState() -> ShaderState {
        var s = ShaderState()
        if let ltrain {
            let f = ltrain.shaderFade()
            s.ltrainFade = f.slots
            s.ltrainCoast = f.coast
            s.ltrainRadius = f.radius
        }
        if let sway = fx?.treeSway {
            let u = sway.uniforms()
            let k = TreeSway.shader
            s.swayLive = sway.live() > 0
            s.sway = (0..<4).map { SIMD4(u.sway[$0 * 4], u.sway[$0 * 4 + 1], u.sway[$0 * 4 + 2], u.sway[$0 * 4 + 3]) }
            s.swayDir = (0..<4).map { SIMD2(u.swayDir[$0 * 2], u.swayDir[$0 * 2 + 1]) }
            s.swayT = SIMD4(u.time, Float(k.kerbH), Float(k.match2), Float(k.life))
            s.swayK = SIMD4(Float(k.decay), Float(k.k), Float(k.freq), Float(k.crossFreq))
            s.swayC = SIMD4(Float(k.crossAmp), 0, 0, 0)
        }
        return s
    }
}
