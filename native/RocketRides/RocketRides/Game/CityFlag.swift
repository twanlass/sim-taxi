import Foundation

// city/cityflag.js: the flag of Cloud City over the police station. The cloth is flat shapes in layers, and every
// frame each corner is put where the wave has it. The kit has it lying flat (tools/rrsc.mjs `layFlagFlat`), in the
// flag's own plane: x from the fly end at 0 to the hoist, y up from its foot, z the layer.

final class CityFlag {
    static let nodeName = "city-flag"
    private static let W = 3.7, H = 2.3
    /// Swung about its pole from the wall's line toward the camera.
    private static let TURN = Double.pi / 6
    /// Its top corner at the pole, in the mesh's own space (city/policestation.js `POLE`, `ROOF_Y`).
    private static let TOP = (x: 2.92, y: 14.05, z: 0.0)

    private var flat: [Float]?
    private var clock = 0.0
    private var version = 0

    /// How far the cloth stands off its own plane, `u` from the hoist and `v` up: held at the pole, freer toward the fly.
    private static func wave(_ u: Double, _ v: Double, _ t: Double) -> Double {
        (u / (u + 0.7)) * (0.16 * sin(2.3 * u - 4.6 * t + 0.5 * v) + 0.045 * sin(4.4 * u - 7.9 * t - 0.7 * v))
    }

    func update(_ dt: Double) {
        clock += dt
        version += 1
    }

    func patch(bake: (String) -> BakedMesh?) -> TaxiPatch? {
        if flat == nil { flat = bake(CityFlag.nodeName)?.positions }
        guard let flat, !flat.isEmpty else { return nil }
        let (p, n) = CityFlag.flown(flat, clock)
        return TaxiPatch(name: CityFlag.nodeName, positions: p, normals: n, version: version)
    }

    static func flown(_ flat: [Float], _ t: Double) -> (positions: [Float], normals: [Float]) {
        let c = cos(TURN), s = sin(TURN)
        // The wind comes and goes, and the fly end sinks as it drops.
        let sag = 0.03 + 0.014 * sin(t * 0.8) + 0.006 * sin(t * 2.1)
        var pos = [Float](repeating: 0, count: flat.count), nor = pos
        for k in stride(from: 0, to: flat.count - 2, by: 3) {
            let u = W - Double(flat[k]), v = Double(flat[k + 1]), layer = Double(flat[k + 2])
            let w = wave(u, v, t)
            let du = (wave(u + 0.02, v, t) - w) / 0.02, dv = (wave(u, v + 0.02, t) - w) / 0.02
            // The way out of the cloth here. `u` runs toward -X.
            let m = 1 / (du * du + dv * dv + 1).squareRoot()
            let nx = du * m, ny = -dv * m, nz = m
            let along = -u * 0.95 + nx * layer, out = w + nz * layer
            pos[k] = Float(TOP.x + along * c + out * s)
            pos[k + 1] = Float(TOP.y - H + v - sag * u * u + ny * layer)
            pos[k + 2] = Float(TOP.z - along * s + out * c)
            // Lit as it hung before the turn, facing the sun.
            let side: Double = layer < 0 ? -1 : 1
            nor[k] = Float(nx * side); nor[k + 1] = Float(ny * side); nor[k + 2] = Float(nz * side)
        }
        return (pos, nor)
    }
}
