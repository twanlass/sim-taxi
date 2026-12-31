import Foundation
import simd

// game/manholesteam.js: steam out of three of the manhole covers. Each vent is one camera-facing
// quad whose plume is drawn entirely in the fragment shader; `update` advances the shader's clock,
// dims the glow at night and lets the taxi tear the low puffs away (the `aKick` attribute). Which
// covers vent is the city's (ambient.json `manholesteam.vents`); the wind and the clock's start are
// `makeRng(seed + 194)`, drawn here in the web's order.
//
// Drawn by the renderer's steam shader (`pose`). `manhole-steam` is ONE mesh (not an instanced pool): 6 vertices a vent, built by
// `steamGeometry(vents, wind)` with attributes `aPlume` (u, v across the quad), `aSeed`
// (n * 1.618 + x * 0.013 + z * 0.007) and `aKick` (amount, dir), MeshLambertMaterial with
// color = steam * 0.5 (LIT), emissive = steam * `glow`, transparent, depthWrite off, renderOrder 5.
// The shader (`steamNodes`) with t = uSteamTime + aSeed * 37 and
// p = ((u - 0.35) * 7.0, v * 8.5) (BASE_U, PLUME_W, PLUME_H):
//   breath = 0.8 + 0.12 sin(0.55 t) + 0.08 sin(1.7 t + 1.3)
//   12 puffs (PUFFS), k = 0..11: cyc = t / 3.6 + k / 12 + 0.13 hash(k, seed); f = fract(cyc);
//   gen = floor(cyc); gust = hash(k + 13 gen, seed + 1); drift = hash(k + 7 gen, seed + 2) - 0.5;
//   rise = 1 - (1 - f)^1.4; y = 0.25 + 3.4 rise (WISP_RISE); h = y / 8.5;
//   x = 2.4 rise^1.2 (LEAN) + 1.6 drift rise + 0.5 rise sin(2.4 k + 0.9 t) + kick.x kick.y 1.8 sqrt(rise);
//   r = mix(0.55, 1.7, f^0.7) (1 + 0.3 kick.x);
//   d = (p - (x, y)) / (r mix(1, 1.5, f), r mix(0.8, 0.45, f));
//   rim = (noise(1.9 p + (7.3 k, 3.1 k - 0.8 t)) - 0.5) 0.7;
//   a = (1 - smoothstep(0, 1, |d| + rim)) smoothstep(0, 0.08, f) (1 - smoothstep(0.1, 0.85, f))
//       mix(0.35, 0.8, gust) (1 - 0.9 kick.x (1 - smoothstep(0.15, 0.55, h)));
//   lit = clamp(0.55 + 0.45 d.y, 0, 1); shade += lit a (1 - cover); cover += a (1 - cover)
//   foot: dl = (p - (0, 0.45)) / (0.85, 0.55); foot = (1 - smoothstep(0.2, 1, |dl|)) 0.45 (1 - 0.9 kick.x);
//   shade += 0.8 foot (1 - cover); cover += foot (1 - cover)
//   alpha *= cover breath 0.7 (OPACITY); colour and emissive *= mix(0.78, 1, shade / max(cover, 1e-3))
// with hash(q) = fract(sin(dot(q, (127.1, 311.7))) 43758.5453) and noise its bilinear value noise
// under a smoothstep. Uniforms over time: `time` (+dt a frame from rng.next() * 100) and the
// material's emissive (`emissive` below); `kickAttr` is the vertex attribute to re-upload.

let PLUME_H = 8.5
let PLUME_W = 7.0
private let GLOW = 0.8
private let GLOW_NIGHT = 0.5

/// `createVentSmoke` (game/manholesteam.js): the same plume on a smaller quad stood on the burger joint's kitchen
/// vent, in `burgerSmoke`. One vent, never kicked, and its `aSeed` is 0 (the mesh is built about its own mouth).
/// The mesh, its colour and where it stands are the kit's `burger-smoke`.
final class VentSmoke {
    /// `uniforms.uSteamTime.value`, from `burger.entrySite.rand * 100` (ambient.json `signs.burger.smokeClock`).
    var time: Double
    /// The manholes' wind.
    let wind: Double
    /// `material.emissive` over the day's.
    private(set) var glow = 1.0
    init?(_ site: AmbientSection, wind: Double) {
        guard site.exists else { return nil }
        time = site["smokeClock"].num
        self.wind = wind
    }
    func update(_ dt: Double, _ dark: Double) {
        time += dt
        glow = (GLOW + (GLOW_NIGHT - GLOW) * dark) / GLOW
    }
    func pose(kit: Kit) {
        guard let n = kit.node("burger-smoke") else { return }
        n.shade = ShaderFX.EFFECT
        n.params[0] = SIMD4(ShaderFX.Kind.steam.rawValue, Float(time), Float(wind), 1)
        n.params[1] = .zero
        n.glow = Float(glow)
    }
}

/// How close the taxi has to pass, how fast, and how long the plume takes to close again.
private let KICK_REACH = 2.6
private let KICK_SPEED = 2.0
private let KICK_HEAL = 1.5

final class ManholeSteam {
    struct Kick { var amount = 0.0, dir = 0.0 }
    let vents: [XZ]
    /// +1 or -1: which way across the screen the wind leans the plumes (and winds the quads).
    let wind: Double
    /// `uniforms.uSteamTime.value` (settable for a still: tools/macstill `-steamtime`).
    var time: Double
    /// `material.emissive`.
    private(set) var emissive: V3
    private(set) var kick: [Kick]
    /// The `aKick` attribute: (amount eased, dir) for each of a vent's six vertices.
    private(set) var kickAttr: [Float]
    /// True on a frame `kickAttr` changed (`kickAttr.needsUpdate`).
    private(set) var kickDirty = false
    private let steamColor: V3
    private var lastX: Double? = nil, lastZ: Double? = nil

    /// `createManholeSteam(scene, manholes.userData.spots, makeRng(seed + 194))`; `steam` is
    /// `color('steam')`. Nil when no cover vents (the web's stub).
    init?(site: AmbientSection, rng: Rng, steam: V3) {
        vents = site["vents"].list.map { XZ(x: $0["x"].num, z: $0["z"].num) }
        if vents.isEmpty { return nil }
        wind = rng.chance(0.5) ? 1 : -1
        time = rng.next() * 100
        steamColor = steam
        emissive = steam * GLOW
        kick = [Kick](repeating: Kick(), count: vents.count)
        kickAttr = [Float](repeating: 0, count: vents.count * 12)
    }

    /// Advance the billows, and let the taxi through. `dark` is 0 in daylight and 1 at full night.
    func update(_ dt: Double, _ taxi: XZ?, _ dark: Double = 0) {
        time += dt
        emissive = steamColor * (GLOW + (GLOW_NIGHT - GLOW) * dark)
        kickDirty = false
        var vx = 0.0, vz = 0.0
        if let taxi, let lastX, let lastZ, dt > 0 {
            vx = (taxi.x - lastX) / dt
            vz = (taxi.z - lastZ) / dt
        }
        if let taxi {
            lastX = taxi.x
            lastZ = taxi.z
        }
        let speed = jsHypot(vx, vz)
        var dirty = false
        for (n, s) in vents.enumerated() {
            let near = taxi.map { jsHypot($0.x - s.x, $0.z - s.z) < KICK_REACH } ?? false
            if near && speed > KICK_SPEED {
                kick[n].amount = 1
                // Which way across the plume the taxi is going, in the quad's own downwind sense.
                let sign = jsSign((vx * CAM_RIGHT.x + vz * CAM_RIGHT.z) * wind)
                kick[n].dir = sign != 0 && !sign.isNaN ? sign : 1
                dirty = true
            } else if kick[n].amount > 0 {
                kick[n].amount = max(0, kick[n].amount - dt / KICK_HEAL)
                dirty = true
            }
        }
        if !dirty { return }
        for n in 0..<vents.count {
            let a = kick[n].amount * kick[n].amount * (3 - 2 * kick[n].amount)
            for c in 0..<6 {
                kickAttr[(n * 6 + c) * 2] = Float(a)
                kickAttr[(n * 6 + c) * 2 + 1] = Float(kick[n].dir)
            }
        }
        kickDirty = true
    }

    /// The mesh stands still; its shader (the renderer's `Effect.steam`, `steamPuffs` in
    /// Shaders.metal) is handed the clock, the wind, and per vent `aSeed` and `aKick`, which on the
    /// web are vertex attributes and here go in the node's params, three vents to a draw (the city
    /// has three: `spot.steam`). The vertex shader finds a vertex's vent as its index over six.
    func pose(kit: Kit) {
        guard let n = kit.node("manhole-steam") else { return }
        if vents.count > 3 && !warned { print("[native] manhole steam: \(vents.count) vents, the shader takes 3"); warned = true }
        n.shade = ShaderFX.EFFECT
        n.params[0] = SIMD4(ShaderFX.Kind.steam.rawValue, Float(time), Float(wind), Float(vents.count))
        for (k, v) in vents.prefix(3).enumerated() {
            let seed = Double(k) * 1.618 + v.x * 0.013 + v.z * 0.007
            n.params[1 + k] = SIMD4(Float(seed), kickAttr[k * 12], kickAttr[k * 12 + 1], 0)
        }
        // `material.emissive` over the colour the kit caught it at (steam x GLOW, the day's).
        n.glow = Float(emissive.x / max(steamColor.x * GLOW, 1e-6))
    }
    private var warned = false
}
