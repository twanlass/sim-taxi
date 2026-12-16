import Foundation
import simd

// game/clouds.js: weather ringing the island. A pool of low-poly clouds that never crosses the
// city: each rides a band just outside the island's silhouette *on screen* (above it on one side,
// below it on the other), sliding along the screen's x axis and wrapping at ±LIMIT with a fade.
// The placement is in screen space (`screenOf`/`worldAt`), with the third coordinate chosen so the
// cloud sits at its altitude (`standoffFor`).
//
// What the web draws from its rng and measures off each cloud's built geometry is baked
// (tools/ambientstate/clouds.mjs: yaw, reach, drop, rise, depth, speed, altitude, the drift's sign
// and the keep-out polygon). Everything after that is ported here.
//
// LOOK: each cloud is a MeshBasicMaterial (unlit, fog off), vertexColors, transparent, depthWrite
// off. `material.opacity = fade` per cloud (the wrap fade, `opacity[i]`), and `material.color = tint`
// on every cloud (`tint`, set by `setLight(top, bottom)` from game/daylight.js `apply()`; at boot it
// is `cloudTint(skyTop, skyBottom)`). geometry/cloud.js's rim fade is in the baked material.

private let cloudRIGHT = v3Normalize(V3(1, 0, -1))                       // camera.js RIGHT
private let cloudVIEW_DIR = v3Normalize(V3(1, 0.92, 1))                  // camera.js VIEW_DIR
private let cloudVIEW_UP = v3Normalize(v3Cross(cloudVIEW_DIR, cloudRIGHT))   // camera.js VIEW_UP

struct ScreenPoint { var sx = 0.0, sy = 0.0 }
/// A world point's place on screen, in world units from the origin's.
func screenOf(_ x: Double, _ y: Double, _ z: Double) -> ScreenPoint {
    ScreenPoint(sx: x * cloudRIGHT.x + y * cloudRIGHT.y + z * cloudRIGHT.z,
                sy: x * cloudVIEW_UP.x + y * cloudVIEW_UP.y + z * cloudVIEW_UP.z)
}
/// The world point at a screen position, `standoff` units towards the camera from the screen plane
/// through the origin. Three `addScaledVector`s onto zero, in the web's order.
func worldAt(_ sx: Double, _ sy: Double, _ standoff: Double) -> V3 {
    var out = V3(0, 0, 0)
    out = V3(out.x + cloudRIGHT.x * sx, out.y + cloudRIGHT.y * sx, out.z + cloudRIGHT.z * sx)
    out = V3(out.x + cloudVIEW_UP.x * sy, out.y + cloudVIEW_UP.y * sy, out.z + cloudVIEW_UP.z * sy)
    out = V3(out.x + cloudVIEW_DIR.x * standoff, out.y + cloudVIEW_DIR.y * standoff, out.z + cloudVIEW_DIR.z * standoff)
    return out
}
// A cloud below the island has to stand a long way towards the camera to be up in the air at all;
// the cap keeps it in front of the camera wherever the target has panned to (CLAUDE.md, "view-space
// depth is measured from the camera's target").
private let STANDOFF_MIN = 0.0
private let STANDOFF_MAX = 275.0
/// The standoff that puts screen height `sy` at world altitude `alt`.
func standoffFor(_ sy: Double, _ alt: Double) -> Double {
    let q = (alt - cloudVIEW_UP.y * sy) / cloudVIEW_DIR.y
    return max(STANDOFF_MIN, min(STANDOFF_MAX, q))
}

let CLOUD_ROUND = 14.0          // clouds.js ROUND: the corner radius of the silhouette's smooth min
private func smin(_ a: Double, _ b: Double, _ k: Double) -> Double {
    let h = max(0, k - abs(a - b)) / k
    return min(a, b) - h * h * k * 0.25
}
private func smax(_ a: Double, _ b: Double, _ k: Double) -> Double { -smin(-a, -b, k) }

private let OVERLAP = 20.0
private let BAND = 12.0
private let LIMIT = 200.0
private let FADE_BAND = 40.0
private let DRIFT_SPEED = 1.0
private let COUNT = 5
private let OVER_CITY = 0
// The tint: the sky's own colour, a little towards the zenith, drained and lifted.
private let CLOUD_SKY_H = 0.45
private let CLOUD_CHROMA = 0.3
private let CLOUD_GAMMA = 0.45

// Color.getHSL / Color.setHSL (three r180, working space in and out).
private func getHSL(_ c: V3) -> (h: Double, s: Double, l: Double) {
    let r = c.x, g = c.y, b = c.z
    let mx = max(r, g, b), mn = min(r, g, b)
    var hue = 0.0, saturation = 0.0
    let lightness = (mn + mx) / 2.0
    if mn != mx {
        let delta = mx - mn
        saturation = lightness <= 0.5 ? delta / (mx + mn) : delta / (2 - mx - mn)
        if mx == r { hue = (g - b) / delta + (g < b ? 6 : 0) }
        else if mx == g { hue = (b - r) / delta + 2 }
        else { hue = (r - g) / delta + 4 }
        hue /= 6
    }
    return (hue, saturation, lightness)
}
private func hue2rgb(_ p: Double, _ q: Double, _ t0: Double) -> Double {
    var t = t0
    if t < 0 { t += 1 }
    if t > 1 { t -= 1 }
    if t < 1.0 / 6 { return p + (q - p) * 6 * t }
    if t < 1.0 / 2 { return q }
    if t < 2.0 / 3 { return p + (q - p) * 6 * (2.0 / 3 - t) }
    return p
}
private func setHSL(_ h0: Double, _ s0: Double, _ l0: Double) -> V3 {
    let h = threeEuclideanModulo(h0, 1), s = threeClamp(s0, 0, 1), l = threeClamp(l0, 0, 1)
    if s == 0 { return V3(l, l, l) }
    let p = l <= 0.5 ? l * (1 + s) : l + s - (l * s)
    let q = (2 * l) - p
    return V3(hue2rgb(q, p, h + 1.0 / 3), hue2rgb(q, p, h), hue2rgb(q, p, h - 1.0 / 3))
}
/// The colour a cloud wears under a sky of `top` over `bottom` (linear rgb, as three holds them).
func cloudTint(_ top: V3, _ bottom: V3) -> V3 {
    let out = colorLerp(bottom, top, CLOUD_SKY_H)
    let hsl = getHSL(out)
    return setHSL(hsl.h, hsl.s * CLOUD_CHROMA, pow(hsl.l, CLOUD_GAMMA))
}

final class Clouds {
    struct Cloud {
        let yaw: Double                 // mesh.rotation.y, fixed at build
        let reach: Double, drop: Double, rise: Double   // screenBox
        let side: Double, depth: Double, speed: Double, altitude: Double
        var sx: Double
        // The mesh, as `place()` leaves it.
        var visible = false
        var position = V3(0, 0, 0)
        var opacity = 1.0               // LOOK: material.opacity
    }
    struct State { var drift: Double; var count: Int; var overlap: Double; var band: Double; var speed: Double; var over: Int }

    private(set) var clouds: [Cloud] = []
    private(set) var state: State
    /// LOOK: every cloud's `material.color`.
    private(set) var tint: V3
    /// The tint the meshes were built (and the kit baked) with: `cloudTint(skyTop, skyBottom)`.
    let builtTint: V3
    static let POOL = 28

    private var upperLines: [(m: Double, c: Double)] = []
    private var lowerLines: [(m: Double, c: Double)] = []
    private var wedgeTop = 0.0, wedgeBottom = 0.0

    /// `section` is ambient.json's `clouds`.
    init(_ section: AmbientSection, count: Int = COUNT) {
        tint = cloudTint(section["skyTop"].vec3, section["skyBottom"].vec3)
        builtTint = tint
        state = State(drift: section["drift"].num, count: count, overlap: OVERLAP, band: BAND, speed: DRIFT_SPEED, over: OVER_CITY)
        // KEEP_OUT's hull: the island's footprint and its skyline's, on screen.
        let points = section["keepOut"].list.map { p -> ScreenPoint in let a = p.nums; return ScreenPoint(sx: a[0], sy: a[1]) }
        let chains = Clouds.hullChains(points)
        upperLines = Clouds.linesOf(chains.upper)
        lowerLines = Clouds.linesOf(chains.lower)
        wedgeTop = max(chains.upper[0].sy, chains.upper[chains.upper.count - 1].sy)
        wedgeBottom = min(chains.lower[0].sy, chains.lower[chains.lower.count - 1].sy)
        for (i, c) in section["clouds"].list.enumerated() {
            clouds.append(Cloud(yaw: c["yaw"].num, reach: c["reach"].num, drop: c["drop"].num, rise: c["rise"].num,
                                // Which side of the island this one rides, and where in the band beyond it.
                                side: i % 2 != 0 ? 1 : -1, depth: c["depth"].num, speed: c["speed"].num, altitude: c["altitude"].num,
                                // Spread by the golden ratio, so any prefix of the pool is still spread out.
                                sx: (jsFmod(Double(i) * 0.6180339887, 1) * 2 - 1) * LIMIT))
        }
        place()
    }

    /// The two monotone chains of the convex hull (Andrew's), sorted by sx then sy; JS's sort is stable.
    private static func hullChains(_ points: [ScreenPoint]) -> (upper: [ScreenPoint], lower: [ScreenPoint]) {
        let pts = points.enumerated().sorted { a, b in
            if a.element.sx != b.element.sx { return a.element.sx < b.element.sx }
            if a.element.sy != b.element.sy { return a.element.sy < b.element.sy }
            return a.offset < b.offset
        }.map { $0.element }
        func chain(_ turn: Double) -> [ScreenPoint] {
            var out: [ScreenPoint] = []
            for p in pts {
                while out.count > 1 {
                    let a = out[out.count - 2], b = out[out.count - 1]
                    let cross = (b.sx - a.sx) * (p.sy - a.sy) - (b.sy - a.sy) * (p.sx - a.sx)
                    if turn * cross >= 0 { out.removeLast() } else { break }
                }
                out.append(p)
            }
            return out
        }
        return (chain(1), chain(-1))
    }
    private static func linesOf(_ chain: [ScreenPoint]) -> [(m: Double, c: Double)] {
        var out: [(m: Double, c: Double)] = []
        for i in 1..<chain.count {
            let a = chain[i - 1], b = chain[i]
            if b.sx == a.sx { continue }
            let m = (b.sy - a.sy) / (b.sx - a.sx)
            out.append((m, a.sy - m * a.sx))
        }
        return out
    }
    /// The island's rounded silhouette on screen: its top edge and its bottom edge at screen x.
    func silhouetteTop(_ sx: Double) -> Double {
        var sy = Double.infinity
        for line in upperLines { sy = smin(sy, line.m * sx + line.c, CLOUD_ROUND) }
        return smax(sy, wedgeTop, CLOUD_ROUND)
    }
    func silhouetteBottom(_ sx: Double) -> Double {
        var sy = -Double.infinity
        for line in lowerLines { sy = smax(sy, line.m * sx + line.c, CLOUD_ROUND) }
        return smin(sy, wedgeBottom, CLOUD_ROUND)
    }

    /// Screen height that clears the silhouette across the cloud's whole width.
    private func height(_ cloud: Cloud) -> Double {
        let gap = CLOUD_ROUND * 0.25 - state.overlap + cloud.depth * state.band
        if cloud.side > 0 {
            var top = -Double.infinity
            var t = -1.0
            while t <= 1 { top = max(top, silhouetteTop(cloud.sx + t * cloud.reach)); t += 0.5 }
            return top + gap + cloud.drop
        }
        var bottom = Double.infinity
        var t = -1.0
        while t <= 1 { bottom = min(bottom, silhouetteBottom(cloud.sx + t * cloud.reach)); t += 0.5 }
        return bottom - gap - cloud.rise
    }
    /// A cloud let across the map (`setOver`; 0 by default).
    private func inside(_ cloud: Cloud) -> Double {
        let top = silhouetteTop(cloud.sx)
        let bottom = silhouetteBottom(cloud.sx)
        return bottom + (0.15 + 0.7 * cloud.depth) * (top - bottom)
    }
    private func edgeFade(_ sx: Double) -> Double { max(0, min(1, (LIMIT - abs(sx)) / FADE_BAND)) }

    private func place() {
        for i in 0..<clouds.count {
            let fade = edgeFade(clouds[i].sx)
            clouds[i].visible = i < state.count && fade > 0
            if !clouds[i].visible { continue }
            let sy = i < state.over ? inside(clouds[i]) : height(clouds[i])
            clouds[i].position = worldAt(clouds[i].sx, sy, standoffFor(sy, clouds[i].altitude))
            clouds[i].opacity = fade
        }
    }

    func update(_ dt: Double) {
        for i in 0..<state.count {
            clouds[i].sx += clouds[i].speed * state.speed * state.drift * dt
            if clouds[i].sx > LIMIT { clouds[i].sx -= 2 * LIMIT }
            else if clouds[i].sx < -LIMIT { clouds[i].sx += 2 * LIMIT }
        }
        place()
    }
    func setCount(_ n: Double) { state.count = Int(max(0, min(Double(Clouds.POOL), jsRound(n)))); place() }
    func setBand(_ overlap: Double, _ band: Double) { state.overlap = overlap; state.band = band; place() }
    func setSpeed(_ scale: Double) { state.speed = scale }
    /// game/daylight.js `apply()`: the sky's two colours, linear.
    func setLight(_ top: V3, _ bottom: V3) { tint = cloudTint(top, bottom) }
    /// The tint as Game/Daylight.swift already worked it out (`LookState.cloudTint`).
    func setTint(_ t: V3) { tint = t }
    func setOver(_ n: Double) { state.over = Int(max(0, min(Double(Clouds.POOL), jsRound(n)))); place() }

    /// The web's meshes are `cloud-<i>` under the `clouds` group; each keeps its built `rotation.y`.
    /// `clouds.group.visible`: the crash replay hides the whole group while it plays (main.js L3083),
    /// as its cuts frame the wreck from low angles the clouds would otherwise cross.
    var groupVisible = true

    func pose(kit: Kit) {
        guard let group = kit.node("clouds") else { return }
        group.visible = groupVisible
        for (i, cloud) in clouds.enumerated() {
            guard let node = kit.node("cloud-\(i)", under: group) else { continue }
            node.visible = cloud.visible
            if !cloud.visible { continue }
            node.setPosition(cloud.position.x, cloud.position.y, cloud.position.z)
            node.opacity = Float(cloud.opacity)
            // The kit bakes the material's colour as built; the multiplier carries any later `setLight`.
            node.tint = SIMD3(Float(tint.x / builtTint.x), Float(tint.y / builtTint.y), Float(tint.z / builtTint.z))
        }
    }
}
