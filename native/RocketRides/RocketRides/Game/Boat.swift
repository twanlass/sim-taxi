import Foundation

// geometry/boat.js, the part a simulation can see: the hulls' sizes, and the draws each mesh takes
// from the boats' own rng. The web builds every boat that launches as a fresh mesh off game/boats.js's
// stream (a jittered hull colour, the crates or the trash heap piece by piece), so the stream only
// stays in step with the web's if each launch takes the same draws here, in the same order, down the
// same branches. The geometry itself is the kit's (`boat-specimens`), cloned per launch.

enum BoatK {
    static let BARGE_SCALE = 1.25
    static let BARGE_LEN = 11 * BARGE_SCALE
    static let BARGE_BEAM = 4.2 * BARGE_SCALE
    static let TUG_LEN = 6.0
    static let TUG_BEAM = 2.4
    static let BARGE_FREEBOARD = 0.32
    static let BARGE_STATIONS = 21
    static let BOW_ROUND = 2.4 * BARGE_SCALE
    /// The hull's half-beam at each station, as a share of the beam: a square stern, a round bow.
    static let BARGE_PLAN: [Double] = (0..<BARGE_STATIONS).map { k in
        let z = (Double(k) / Double(BARGE_STATIONS - 1) - 0.5) * BARGE_LEN
        let toBow = BARGE_LEN / 2 - z
        let u = max(0, 1 - toBow / BOW_ROUND)
        return k == 0 ? 0.95 : 0.38 + 0.62 * (1 - u * u).squareRoot()
    }
    static func halfBeamAt(_ z: Double) -> Double {
        let k = Int(jsRound((z / BARGE_LEN + 0.5) * Double(BARGE_STATIONS - 1)))
        return BARGE_BEAM / 2 * BARGE_PLAN[max(0, min(BARGE_STATIONS - 1, k))]
    }
    static let BARGE_DECK_Y = BARGE_FREEBOARD + 0.05
    static let GULL_STAND = 0.34
    static let PERCH_CEIL = 1.62 - GULL_STAND
    static let HOUSE_Z = -BARGE_LEN / 2 + 1.05
    static let HOUSE_D = 1.25
    /// geometry/crate.js `CRATE`: a crate's side.
    static let CRATE = 0.86
    static let CARGO_CRATE = 1.1
    static let CARGO_SMALL = 0.62
    static let CARGO_PITCH = 1.04
    static let CARGO_YAW = 0.06
    static let CARGO_EMPTY = 0.1
    static let CARGO_PAIR = 0.18
    static let CARGO_WALL_CLEAR = 0.3
}
private typealias K = BoatK

/// palette.js `jitterColor`: three draws (hue, saturation, lightness), whatever the amounts.
private func jitterColorDraws(_ rng: Rng) { _ = rng.next(); _ = rng.next(); _ = rng.next() }

/// geometry/crate.js `crateLook` (a tint, how much to dim it, a quarter turn), then `cargoCrate`'s own yaw.
private func cargoCrateDraws(_ rng: Rng) { _ = rng.next(); _ = rng.next(); _ = rng.next(); _ = rng.next() }

/// `crateLoad`: a grid of crates over the deck, each cell empty, a stacked pair of small ones or one big one.
private func crateLoadDraws(_ rng: Rng, _ z0: Double, _ z1: Double) {
    let big = K.CRATE * K.CARGO_CRATE
    let across = Int(((K.BARGE_BEAM - 2 * K.CARGO_WALL_CLEAR) / K.CARGO_PITCH).rounded(.down))
    let rows = Int(((z1 - z0) / K.CARGO_PITCH).rounded(.down))
    let zStart = (z0 + z1) / 2 - Double(rows - 1) * K.CARGO_PITCH / 2
    let halfFoot = (big / 2 + 0.02) * (cos(K.CARGO_YAW) + sin(K.CARGO_YAW))
    for r in 0..<rows {
        let z = zStart + Double(r) * K.CARGO_PITCH
        let room = min(K.halfBeamAt(z - big / 2), K.halfBeamAt(z + big / 2)) - K.CARGO_WALL_CLEAR
        for c in 0..<across {
            let x = (Double(c) - Double(across - 1) / 2) * K.CARGO_PITCH
            if abs(x) + halfFoot > room { continue }
            let roll = rng.next()
            if roll < K.CARGO_EMPTY { continue }
            if roll < K.CARGO_EMPTY + K.CARGO_PAIR {
                // Two small crates, each: its x and z jitter (the arguments, drawn first), then the crate.
                for _ in 0..<2 { _ = rng.next(); _ = rng.next(); cargoCrateDraws(rng) }
            } else {
                cargoCrateDraws(rng)
            }
        }
    }
}

struct BoatPerch { let x: Double, y: Double, z: Double }

/// `createTugMesh(rng)`: four jittered colours (hull, trim, deck, cabin).
func createTugMeshDraws(_ rng: Rng) {
    for _ in 0..<4 { jitterColorDraws(rng) }
}

/// `createBargeMesh(rng, { load })`: the draws, and for a trash barge where a gull can stand on the
/// heap (`geo.userData.perches`, which game/gulls.js reads).
@discardableResult
func createBargeMeshDraws(_ rng: Rng, load: String) -> [BoatPerch] {
    let crates = load == "crates"
    jitterColorDraws(rng)   // hull
    jitterColorDraws(rng)   // deck
    let ceil = min(BARGE_AIR - 0.02, K.PERCH_CEIL)
    var perches: [BoatPerch] = []
    jitterColorDraws(rng)   // the bulwark
    let wallZ1 = K.BARGE_LEN / 2 - K.BOW_ROUND
    let stem = wallZ1 + 8.0 / 8 * (K.BOW_ROUND - 0.25)
    // Five tyre fenders a side, each hung a little off its mark.
    for _ in 0..<10 { _ = rng.next() }
    let z0 = K.HOUSE_Z + K.HOUSE_D / 2 + 0.25
    let z1 = K.BARGE_LEN / 2 - 1.3
    if crates {
        crateLoadDraws(rng, z0, z1)
    } else {
        let zc = (z0 + z1) / 2
        let az = (z1 - z0) / 2
        let ax = K.BARGE_BEAM / 2 - 0.4
        let peak = ceil - K.BARGE_DECK_Y
        func heightAt(_ x: Double, _ z: Double) -> Double {
            let u = 1 - (x / ax) * (x / ax)
            let v = 1 - ((z - zc) / az) * ((z - zc) / az)
            return u > 0 && v > 0 ? peak * (u * v).squareRoot() : 0
        }
        // (width, shape): three black bags, a green one, a white one, boxes, junk, a tyre, a barrel.
        let kinds: [(w: Double, shape: String)] = [
            (0.7, "bag"), (0.7, "bag"), (0.7, "bag"), (0.65, "bag"), (0.6, "bag"), (0.6, "box"), (0.6, "box"),
            (0.45, "box"), (0.5, "tyre"), (0.42, "barrel"), (0.5, "box"),
        ]
        let pieces = Int(jsRound(85 * K.BARGE_SCALE * K.BARGE_SCALE))
        let CAP_STEP = 8e-3
        var capped = 0
        for _ in 0..<pieces {
            let x = rng.range(-ax, ax) * 0.9
            let z = zc + rng.range(-az, az) * 0.92
            let kind = rng.pick(kinds)
            let sz = kind.w * rng.range(0.7, 1.15)
            jitterColorDraws(rng)
            var h: Double
            if kind.shape == "bag" {
                h = sz * 0.8
                _ = rng.range(0.9, 1.3)
            } else if kind.shape == "tyre" {
                h = sz * 0.32
            } else if kind.shape == "barrel" {
                h = sz
            } else {
                h = sz * rng.range(0.6, 1)
                _ = rng.range(0.8, 1.4)
            }
            _ = rng.range(0, .pi)
            let base = K.BARGE_DECK_Y + heightAt(x, z) * 0.85 - h * 0.35
            var y = base
            if base > ceil - h { y = ceil - h - CAP_STEP * Double(capped); capped += 1 }
            if abs(x) < ax * 0.6 && heightAt(x, z) > peak * 0.5 {
                perches.append(BoatPerch(x: x, y: max(K.BARGE_DECK_Y, y) + h, z: z))
            }
        }
    }
    jitterColorDraws(rng)   // the wheelhouse's steel
    if !crates { perches.append(BoatPerch(x: 0, y: K.BARGE_DECK_Y + 0.22, z: stem)) }
    return perches
}
