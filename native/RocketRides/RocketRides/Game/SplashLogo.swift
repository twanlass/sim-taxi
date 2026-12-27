import Foundation
import simd

// game/splashlogo.js: the startup screen's logo, ROCKET RIDES in the game's Space Grotesk Bold,
// extruded into white slabs and cut into the pieces it breaks into, and the debris it leaves.
//
// **The letters are baked, not re-derived** (tools/splashbake.mjs -> Data/splash.json): the web cuts
// each glyph's outline with two straight lines and triangulates it with three's earcut
// (`buildLogo`), and porting earcut to get the same triangles back would be a second copy of a
// thing that never moves. The bake is `buildLogo(0)`: every piece's slab (float32), its hull
// corners, home and turn (doubles, for the sim), and the letters. `SplashLogo.lifted(base)` is
// `buildLogo(base)`: the base only ever adds to y.
//
// **The debris is a pure simulation** (`Debris`, splashlogo.js `createDebris`), stepped by the
// splash (Game/Splash.swift) and traced against the web's (tools/splashtrace.mjs): a piece is a
// rigid slab whose floor contact is its lowest hull corner, and one that has stopped bouncing is
// laid flat over a few frames (left to tumble to rest on its own, a slab spun to a stop on a corner
// stood balanced on it, which read as a bug).

/// splashlogo.js's constants. CAP, DEPTH, LOGO_HEIGHT and LOGO_YAW come from the bake (`consts`),
/// so the word's size is the web's by construction; these are the debris's.
let SPLASH_LOGO_LINES = ["ROCKET", "RIDES"]
/// splashlogo.js CAP, LEADING, LOGO_HEIGHT and DEPTH, for what places itself off the word before the
/// bake is read (the load bar). The bake's `consts` carry the same numbers; SplashData checks them.
let SPLASH_LOGO_CAP = 1.45
let SPLASH_LOGO_LEADING = 0.22
let SPLASH_LOGO_HEIGHT = (Double(SPLASH_LOGO_LINES.count) + SPLASH_LOGO_LEADING * Double(SPLASH_LOGO_LINES.count - 1)) * SPLASH_LOGO_CAP
let SPLASH_LOGO_DEPTH = 0.7
private let GRAVITY = 34.0
/// Floor bounce: what is kept of the downward speed, and of the speed along the floor.
private let RESTITUTION = 0.3
private let SCUFF = 0.7
/// Below this rebound a piece stops bouncing and slides; friction and the lay-flat take it from there.
private let SETTLE_SPEED = 1.4
/// The car's reach, from its origin: half its drawn length along x, half its width and then some in z.
private let CAR_REACH_X = 2.3
private let CAR_REACH_Z = 1.3
/// How far below its origin the car's nose reaches on the way down: it falls nose first.
private let NOSE_DROP = 0.45

// three r180's math, exactly as the debris calls it (Vector3.applyQuaternion, Quaternion.multiply,
// setFromAxisAngle, divideScalar as a multiply by the reciprocal).
@inline(__always) func threeApplyQuat(_ v: V3, _ q: Q4) -> V3 {
    let tx = 2 * (q.y * v.z - q.z * v.y)
    let ty = 2 * (q.z * v.x - q.x * v.z)
    let tz = 2 * (q.x * v.y - q.y * v.x)
    return V3(v.x + q.w * tx + q.y * tz - q.z * ty,
              v.y + q.w * ty + q.z * tx - q.x * tz,
              v.z + q.w * tz + q.x * ty - q.y * tx)
}
@inline(__always) func threeQuatMultiply(_ a: Q4, _ b: Q4) -> Q4 {
    Q4(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
       a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
       a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
       a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
}
@inline(__always) func threeAxisAngle(_ axis: V3, _ angle: Double) -> Q4 {
    let half = angle / 2, s = jsSin(half)
    return Q4(axis.x * s, axis.y * s, axis.z * s, jsCos(half))
}
@inline(__always) func threeLength(_ v: V3) -> Double { (v.x * v.x + v.y * v.y + v.z * v.z).squareRoot() }
/// Quaternion.setFromUnitVectors with the dot product summed left to right as V8 does
/// (`simd_dot` is free to reassociate, which is an ulp in the lay-flat's target).
private func splashFromUnitVectors(_ vFrom: V3, _ vTo: V3) -> Q4 {
    var r = (vFrom.x * vTo.x + vFrom.y * vTo.y + vFrom.z * vTo.z) + 1
    var q: Q4
    if r < 1e-8 {
        r = 0
        if abs(vFrom.x) > abs(vFrom.z) { q = Q4(-vFrom.y, vFrom.x, 0, r) } else { q = Q4(0, -vFrom.z, vFrom.y, r) }
    } else {
        q = Q4(vFrom.y * vTo.z - vFrom.z * vTo.y, vFrom.z * vTo.x - vFrom.x * vTo.z, vFrom.x * vTo.y - vFrom.y * vTo.x, r)
    }
    return quatNormalize(q)
}
/// Quaternion.slerp on V8's sin and atan2 (Game/JSMath.swift): near flat, `1 - cos²` cancels, and
/// libm's last bit there came out as 3e-9 in where a piece lies.
private func splashSlerp(_ qa: Q4, _ qb: Q4, _ t: Double) -> Q4 {
    if t == 0 { return qa }
    if t == 1 { return qb }
    let x = qa.x, y = qa.y, z = qa.z, w = qa.w
    var cosHalfTheta = w * qb.w + x * qb.x + y * qb.y + z * qb.z
    var b = qb
    if cosHalfTheta < 0 { b = Q4(-qb.x, -qb.y, -qb.z, -qb.w); cosHalfTheta = -cosHalfTheta }
    if cosHalfTheta >= 1.0 { return qa }
    let sqrSinHalfTheta = 1.0 - cosHalfTheta * cosHalfTheta
    if sqrSinHalfTheta <= Double.ulpOfOne {
        let s = 1 - t
        return quatNormalize(Q4(s * x + t * b.x, s * y + t * b.y, s * z + t * b.z, s * w + t * b.w))
    }
    let sinHalfTheta = sqrSinHalfTheta.squareRoot()
    let halfTheta = jsAtan2(sinHalfTheta, cosHalfTheta)
    let ratioA = jsSin((1 - t) * halfTheta) / sinHalfTheta, ratioB = jsSin(t * halfTheta) / sinHalfTheta
    return Q4(x * ratioA + b.x * ratioB, y * ratioA + b.y * ratioB, z * ratioA + b.z * ratioB, w * ratioA + b.w * ratioB)
}

/// Data/splash.json: the word and the numbers the splash reads off other web modules.
struct SplashData: Decodable {
    struct Consts: Decodable {
        let TAXI_SCALE: Double, TAXI_TAILPIPE_BACK: Double, TAXI_TAILPIPE_HEIGHT: Double
        let TAXI_FRONT_AXLE_FWD: Double, TAXI_FRONT_TRACK: Double, TAXI_REAR_AXLE_BACK: Double, TAXI_REAR_TRACK: Double
        let DISTANCE: Double
        struct Sun: Decodable { let elevation: Double; let azimuth: Double; let intensity: Double; let fill: Double }
        let SUN: Sun
        let CAP: Double, DEPTH: Double, LOGO_HEIGHT: Double, LOGO_YAW: Double
    }
    struct Colour: Decodable { let hex: String; let linear: [Double] }
    /// Triangles, float32 (tools/splashbake.mjs `packed`).
    struct Slab: Decodable {
        let positions: String; let normals: String; let index: String
        func floats(_ stream: String) -> [Float] { splashCorners(stream, index) }
    }
    struct Piece: Decodable {
        let letter: Int; let home: [Double]; let homeQuat: [Double]; let area: Double; let hull: [[Double]]
        let slab: Slab
    }
    struct Letter: Decodable {
        let index: Int; let char: String; let centre: [Double]; let quat: [Double]; let pieces: [Int]
        /// The letter uncut, about `centre`: what is drawn until something hits it.
        let slab: Slab
    }
    struct Logo: Decodable { let letters: [Letter]; let pieces: [Piece] }
    struct Finish: Decodable { let name: String; let diffuse: Double; let glint: Double; let glintSharp: Double; let sheen: Double; let sheenSharp: Double }
    let consts: Consts
    let palette: [String: Colour]
    let proc: [String: Double]
    let finishes: [Finish]
    let logo: Logo

    static func load(_ url: URL) throws -> SplashData {
        let d = try JSONDecoder().decode(SplashData.self, from: Data(contentsOf: url))
        if abs(d.consts.LOGO_HEIGHT - SPLASH_LOGO_HEIGHT) > 1e-12 || d.consts.DEPTH != SPLASH_LOGO_DEPTH {
            print("[splash] splash.json's word is \(d.consts.LOGO_HEIGHT) x \(d.consts.DEPTH), SplashLogo.swift's \(SPLASH_LOGO_HEIGHT) x \(SPLASH_LOGO_DEPTH): re-bake")
        }
        return d
    }
    func linear(_ name: String) -> V3 {
        guard let c = palette[name]?.linear, c.count == 3 else { preconditionFailure("splash.json has no colour \(name)") }
        return V3(c[0], c[1], c[2])
    }
}

/// float32 little-endian, base64 (tools/splashbake.mjs `b64`).
func splashFloats(_ b64: String) -> [Float] {
    guard let d = Data(base64Encoded: b64) else { return [] }
    return d.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
}

/// One stream of a packed geometry with every corner back in its place: the bake writes a repeated one
/// once, under a 16-bit index.
func splashCorners(_ stream: String, _ index: String) -> [Float] {
    let once = splashFloats(stream)
    guard let d = Data(base64Encoded: index), !d.isEmpty else { return [] }
    let at = d.withUnsafeBytes { Array($0.bindMemory(to: UInt16.self)) }
    let wide = once.count / (Int(at.max() ?? 0) + 1)
    var out = [Float](); out.reserveCapacity(at.count * wide)
    for i in at { for k in 0..<wide { out.append(once[Int(i) * wide + k]) } }
    return out
}

/// What `buildLogo(base)` returns, in the sim's doubles: pieces with their hulls and homes, letters
/// with their centres. The slabs' triangles stay in the bake (`SplashData.Slab`).
struct SplashLogo {
    struct Piece { let letter: Int; var home: V3; let homeQuat: Q4; let hull: [V3]; let area: Double }
    struct Letter { let index: Int; var centre: V3; let quat: Q4; let pieces: [Int] }
    var pieces: [Piece]
    var letters: [Letter]

    /// `buildLogo(base)`: the bake's word lifted so its bottom line's baseline stands `base` off the floor.
    init(_ data: SplashData, base: Double) {
        pieces = data.logo.pieces.map { p in
            Piece(letter: p.letter, home: V3(p.home[0], p.home[1] + base, p.home[2]),
                  homeQuat: Q4(p.homeQuat[0], p.homeQuat[1], p.homeQuat[2], p.homeQuat[3]),
                  hull: p.hull.map { V3($0[0], $0[1], $0[2]) }, area: p.area)
        }
        letters = data.logo.letters.map { l in
            Letter(index: l.index, centre: V3(l.centre[0], l.centre[1] + base, l.centre[2]),
                   quat: Q4(l.quat[0], l.quat[1], l.quat[2], l.quat[3]), pieces: l.pieces)
        }
    }
}

/// splashlogo.js `createDebris`: `state[i]` is piece i's position and orientation; `update` returns
/// what happened this step for the effects to answer.
final class Debris {
    struct PieceState {
        var pos: V3, quat: Q4
        var vel = V3(0, 0, 0), spin = V3(0, 0, 0)
        var loose = false, grounded = false, kicked = false
    }
    /// What `update` reads off the car: its pose as the splash has it, `landed` (it has touched the
    /// road) and `speed` (how fast it is driving off).
    struct Car { var x: Double, y: Double, z: Double; var landed: Bool; var speed: Double }
    struct Thud { let x: Double, z: Double, strength: Double }
    struct Events { var contact: V3? = nil; var blast = false; var thuds: [Thud] = [] }

    let logo: SplashLogo
    let rng: Rng
    private(set) var state: [PieceState]
    private var touched = false
    private var blasted = false
    private static let UP = V3(0, 1, 0), DOWN = V3(0, -1, 0)

    init(_ logo: SplashLogo, seed: Int = 0x10605) {
        self.logo = logo
        rng = Rng(seed)
        state = logo.pieces.map { PieceState(pos: $0.home, quat: $0.homeQuat) }
    }

    /// Nothing has hit this letter yet, so it is drawn as its one uncut slab.
    func isWhole(_ letter: SplashLogo.Letter) -> Bool { letter.pieces.allSatisfy { !state[$0].loose } }

    /// The resize's move of a word that is still whole (splash.js `viewport.onChange`).
    func lift(_ i: Int, _ dy: Double) { state[i].pos.y += dy }

    func lowest(_ i: Int) -> Double {
        var m = Double.infinity
        for h in logo.pieces[i].hull {
            let c = threeApplyQuat(h, state[i].quat)
            if c.y < m { m = c.y }
        }
        return state[i].pos.y + m
    }
    func highest(_ i: Int) -> Double {
        var m = -Double.infinity
        for h in logo.pieces[i].hull {
            let c = threeApplyQuat(h, state[i].quat)
            if c.y > m { m = c.y }
        }
        return state[i].pos.y + m
    }
    /// `spin.set(jitter, jitter, jitter).normalize().multiplyScalar(rate)`, the jitters drawn in order.
    private func tumble(_ i: Int, _ rate: Double) {
        let a = rng.jitter(1), b = rng.jitter(1), c = rng.jitter(1)
        let v = V3(a, b, c)
        let l = threeLength(v)
        let k = 1 / (l == 0 ? 1 : l)
        state[i].spin = V3(v.x * k * rate, v.y * k * rate, v.z * k * rate)
    }

    func update(_ dt: Double, _ car: Car?) -> Events {
        var events = Events()

        // Struck: the car's nose has come down to a piece's top inside its own reach. Driven down and
        // thrown out sideways, away from the middle of the car, and some of it at the camera.
        if let car, !car.landed {
            for i in 0..<state.count {
                if state[i].loose { continue }
                let dx = state[i].pos.x - car.x
                if abs(dx) > CAR_REACH_X || car.y - NOSE_DROP > highest(i) { continue }
                state[i].loose = true
                let s = jsSign(dx)
                let side = s != 0 ? s : (rng.chance(0.5) ? 1.0 : -1.0)
                let vx = side * rng.range(3, 8) + dx * 1.5
                let vy = -rng.range(4, 10)
                let vz = rng.range(-1, 5)
                state[i].vel = V3(vx, vy, vz)
                tumble(i, rng.range(6, 14))
                if !touched {
                    touched = true
                    events.contact = V3(car.x, min(highest(i), car.y), state[i].pos.z)
                }
            }
        }

        // The landing: the Big Air's shockwave takes everything the car itself did not reach, hardest
        // close in. The top line is still hanging in the air when it goes, so it goes up and over.
        if let car, car.landed, !blasted {
            blasted = true
            events.blast = true
            for i in 0..<state.count {
                if state[i].loose { continue }
                state[i].loose = true
                let dx = state[i].pos.x - car.x
                let near = threeClamp(1.5 - abs(dx) / 6, 0.45, 1.3)
                let s = jsSign(dx)
                let side = s != 0 ? s : 1
                let vx = side * rng.range(3, 7) * near
                let vy = rng.range(4, 9) * near
                let vz = rng.range(0, 4) * near
                state[i].vel = V3(vx, vy, vz)
                tumble(i, rng.range(3, 9) * near)
            }
        }

        // Driving off through the wreckage: anything low in the car's path is bowled ahead of it.
        if let car, car.speed > 0 {
            for i in 0..<state.count {
                let s = state[i]
                if !s.loose || s.kicked || s.pos.y > 2 { continue }
                if abs(s.pos.x - car.x) > CAR_REACH_X || abs(s.pos.z - car.z) > CAR_REACH_Z { continue }
                state[i].kicked = true
                state[i].grounded = false
                let vx = car.speed * rng.range(0.9, 1.3) + 2
                let vy = rng.range(3, 7)
                let vz = rng.jitter(3) + jsSign(s.pos.z - car.z) * 2
                state[i].vel = V3(vx, vy, vz)
                tumble(i, rng.range(8, 16))
            }
        }

        for i in 0..<state.count {
            if !state[i].loose { continue }
            if !state[i].grounded { state[i].vel.y -= GRAVITY * dt }
            let v = state[i].vel
            state[i].pos = V3(state[i].pos.x + v.x * dt, state[i].pos.y + v.y * dt, state[i].pos.z + v.z * dt)
            let w = threeLength(state[i].spin)
            if w > 1e-6 {
                let inv = 1 / w
                let axis = V3(state[i].spin.x * inv, state[i].spin.y * inv, state[i].spin.z * inv)
                let dq = threeAxisAngle(axis, w * dt)
                state[i].quat = quatNormalize(threeQuatMultiply(dq, state[i].quat))
            }
            let under = lowest(i)
            if under < 0 {
                state[i].pos.y -= under
                if !state[i].grounded && state[i].vel.y < 0 {
                    let hit = -state[i].vel.y
                    if hit > 5 { events.thuds.append(Thud(x: state[i].pos.x, z: state[i].pos.z, strength: min(1, hit / 14))) }
                    state[i].vel.y = hit * RESTITUTION
                    state[i].vel.x *= SCUFF
                    state[i].vel.z *= SCUFF
                    state[i].spin = V3(state[i].spin.x * 0.6, state[i].spin.y * 0.6, state[i].spin.z * 0.6)
                    if state[i].vel.y < SETTLE_SPEED {
                        state[i].grounded = true
                        state[i].vel.y = 0
                    }
                }
            }
            if state[i].grounded {
                // Sliding to a stop and lying down on whichever face is nearer the floor.
                let drag = exp(-dt * 5)
                state[i].vel.x *= drag
                state[i].vel.z *= drag
                let k = exp(-dt * 7)
                state[i].spin = V3(state[i].spin.x * k, state[i].spin.y * k, state[i].spin.z * k)
                let face = threeApplyQuat(V3(0, 0, 1), state[i].quat)
                let flat = threeQuatMultiply(splashFromUnitVectors(face, face.y >= 0 ? Debris.UP : Debris.DOWN), state[i].quat)
                state[i].quat = splashSlerp(state[i].quat, flat, 1 - exp(-dt * 9))
                state[i].pos.y -= lowest(i)
            }
        }
        return events
    }

    /// Every piece is loose and lying still on the floor.
    func settled() -> Bool { state.allSatisfy { $0.loose && $0.grounded && threeLength($0.vel) < 0.5 } }
}
