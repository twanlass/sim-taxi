import Foundation
import simd

// game/fencesmash.js: the wooden fences the taxi drives through. Every board is itself: a run of fence is
// one pool of a unit box (posts, rails, boards, the stubs a snapped board leaves, a pocket of splinters), so
// the board that flies is the one that was standing there. What stood beside it is wrenched over and stays
// up. It costs the taxi nothing. Where they stand (city/fences.js) needs the built city, so the plan is
// baked: Data/world.json `fences`. The pools and their colours are the kit's `fence-<name>`, each under a
// holder at the run's middle, which is what the matrices here are measured from.

private let BOARD_W = 0.5
private let BOARD_PITCH = 0.6
private let BOARD_H = 1.5
private let BOARD_T = 0.09
private let FENCE_RAIL_H = 0.15
private let RAIL_T = 0.09
private let RAIL_Y = [0.42, 1.14]
private let POST_W = 0.2
private let POST_H = 1.62
/// Boards between posts, about: the run is divided evenly.
private let BAY = 4.0
private let SPLINTERS = 36
private let SPLINTERS_PER_BOARD = 6

/// The drawn taxi's half-length and half-width, and a touch over.
private let TAXI_HALF_LEN = 2.0
private let HALF_W = 1.0
private let REACH = 0.18
/// Below this, u/s, the car is nosing up to it and it stands.
private let SMASH_V = 1.0
/// Higher off the ground than this it goes over the top.
private let CLEAR_Y = 1.5
/// How far along the run past the hole a board is wrenched rather than thrown.
private let WRENCH = 1.35

private let GRAVITY = 24.0
private let BOUNCE = 0.3
private let BOUNCE_KEEP = 0.55
private let REST_VY = 2.2
private let SLIDE_FRICTION = 14.0
private let SNAP_CHANCE = 0.45
private let ROAD_LIFE = 5.0
private let SPLINTER_LIFE = 2.6
private let FADE = 0.7
private let LEAN_K = 160.0
private let LEAN_C = 9.0

/// One straight run along an axis (city/fences.js `planFences`).
struct FencePlan: Decodable { let name: String, x0: Double, z0: Double, x1: Double, z1: Double, y: Double }

struct FenceHit { var name: String, first: Bool, boards: Int, x: Double, z: Double, v: Double, dx: Double, dz: Double }

final class FenceSmash {
    enum Kind: String { case post, rail, board, stub, splinter }
    enum State: String { case up, off, stub, air, down }
    struct Piece {
        let kind: Kind, s: Double, w: Double, h: Double, d: Double
        let home: V3, rest: Q4
        var state = State.up
        var pos = V3(0, 0, 0), q = identityQ, vel = V3(0, 0, 0), axis = V3(1, 0, 0), size = V3(0, 0, 0)
        var spin = 0.0, age = 0.0, life = Double.infinity, lean = 0.0, leanV = 0.0, leanTo = 0.0
        var flat = identityQ
        init(kind: Kind, s: Double, w: Double, h: Double, d: Double, home: V3, rest: Q4) {
            self.kind = kind; self.s = s; self.w = w; self.h = h; self.d = d; self.home = home; self.rest = rest
        }
    }
    final class Run {
        let plan: FencePlan
        let cx: Double, cz: Double, len: Double, tx: Double, tz: Double, solid: Int
        fileprivate(set) var pieces: [Piece]
        fileprivate(set) var hit = false
        fileprivate(set) var moving = Set<Int>()
        fileprivate var nextSplinter = 0
        fileprivate(set) var set = InstanceSet()
        fileprivate init(_ f: FencePlan) {
            plan = f
            let len = jsHypot(f.x1 - f.x0, f.z1 - f.z0)
            let tx = (f.x1 - f.x0) / len, tz = (f.z1 - f.z0) / len
            let yaw = atan2(-tz, tx)
            // The boards hang on the side the camera sees (+X+Z); the posts and rails are behind them.
            let nx = abs(tz) > 0.5 ? 1.0 : 0, nz = nx != 0 ? 0.0 : 1
            var pieces: [Piece] = []
            func add(_ kind: Kind, _ s: Double, _ y: Double, _ w: Double, _ h: Double, _ d: Double, _ out: Double, _ tilt: Double = 0) {
                pieces.append(Piece(kind: kind, s: s, w: w, h: h, d: d, home: V3(tx * s + nx * out, y, tz * s + nz * out),
                                    rest: quatEuler(0, yaw, tilt, "YXZ")))
            }
            let h01 = { (s: Double, k: Double) in hash01(f.x0 + tx * s + k * 3.7, f.z0 + tz * s - k * 1.9) }
            let n = max(3, jsRound(len / BOARD_PITCH))
            let pitch = len / n
            let bays = max(1, jsRound(n / BAY))
            let bay = len / bays
            for k in 0...Int(bays) {
                let s = -len / 2 + min(len - POST_W / 2, max(POST_W / 2, bay * Double(k)))
                add(.post, s, POST_H / 2, POST_W, POST_H, POST_W, -(POST_W + BOARD_T) / 2 - 0.01)
            }
            // Two lengths of rail to a bay, so one taxi does not take a whole bay's with it.
            for k in 0..<(Int(bays) * 2) {
                let s = -len / 2 + (bay / 2) * (Double(k) + 0.5)
                for y in RAIL_Y { add(.rail, s, y, bay / 2, FENCE_RAIL_H, RAIL_T, -(RAIL_T + BOARD_T) / 2) }
            }
            for k in 0..<Int(n) {
                let s = -len / 2 + pitch * (Double(k) + 0.5)
                let h = BOARD_H + (h01(s, 2) - 0.5) * 0.14
                add(.board, s, h / 2, min(BOARD_W, pitch - 0.08), h, BOARD_T, 0, (h01(s, 4) - 0.5) * 0.05)
            }
            solid = pieces.count
            for p in pieces where p.kind == .board { add(.stub, p.s, 0, p.w, 0, p.d, 0) }
            for _ in 0..<SPLINTERS { add(.splinter, 0, 0, 0.1, 0.1, 0.1, 0) }
            self.len = len; self.tx = tx; self.tz = tz
            cx = (f.x0 + f.x1) / 2
            cz = (f.z0 + f.z1) / 2
            self.pieces = pieces
            rebuild()
        }
        /// Every piece back where it was put up, and the spare ones out of sight.
        fileprivate func rebuild() {
            set.count = pieces.count
            for i in pieces.indices {
                pieces[i].state = i < solid ? .up : .off
                pieces[i].pos = pieces[i].home
                pieces[i].q = pieces[i].rest
                pieces[i].size = V3(pieces[i].w, pieces[i].h, pieces[i].d)
                pieces[i].lean = 0; pieces[i].leanV = 0; pieces[i].leanTo = 0
                write(i)
            }
            moving.removeAll()
            hit = false
        }
        private static let zero: M4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
        fileprivate func write(_ i: Int, _ k: Double = 1) {
            let p = pieces[i]
            set.put(i, p.state == .off ? Run.zero : compose(p.pos, p.q, p.size * k))
        }
    }

    let runs: [Run]
    var onSmash: (FenceHit) -> Void = { _ in }
    private let rng: Rng
    init(plan: [FencePlan], rng: Rng) {
        self.rng = rng
        runs = plan.map { Run($0) }
    }

    private func between(_ a: Double, _ b: Double) -> Double { a + rng.next() * (b - a) }
    private struct Travel { var dx: Double, dz: Double, v: Double }

    private func throwPiece(_ run: Run, _ i: Int, _ t: Travel, carry: (Double, Double), up: (Double, Double), side: (Double, Double),
                            spin: (Double, Double), life: Double = .infinity) {
        var p = run.pieces[i]
        p.state = .air
        p.age = 0
        p.life = life
        let ahead = t.v * between(carry.0, carry.1)
        let out = between(side.0, side.1)
        p.vel = V3(t.dx * ahead - t.dz * out, between(up.0, up.1), t.dz * ahead + t.dx * out)
        // End over end the way the car is going, with some twist in it: up x travel is the axis a board
        // hit low goes over about.
        let ax = t.dz + between(-0.4, 0.4), ay = between(-0.5, 0.5), az = -t.dx + between(-0.4, 0.4)
        p.axis = v3Normalize(V3(ax, ay, az))
        p.spin = between(spin.0, spin.1)
        run.pieces[i] = p
        run.moving.insert(i)
    }

    /// Snap a board: its top goes, and a ragged stub stays in the ground.
    private func snap(_ run: Run, _ i: Int) {
        let nth = run.pieces[..<i].reduce(0) { $0 + ($1.kind == .board ? 1 : 0) }
        let p = run.pieces[i]
        let left = p.h * between(0.16, 0.42)
        let k = run.solid + nth
        run.pieces[k].state = .stub
        run.pieces[k].size = V3(p.w, left, p.d)
        run.pieces[k].pos = V3(p.home.x, left / 2, p.home.z)
        run.pieces[k].q = p.rest
        run.write(k)
        run.pieces[i].size.y = p.h - left
        run.pieces[i].pos.y = left + run.pieces[i].size.y / 2
    }

    private func splinter(_ run: Run, _ from: Int, _ t: Travel) {
        let first = run.pieces.count - SPLINTERS
        let home = run.pieces[from].home
        for _ in 0..<SPLINTERS_PER_BOARD {
            let i = first + run.nextSplinter
            run.nextSplinter = (run.nextSplinter + 1) % SPLINTERS
            let w = between(0.07, 0.13), h = between(0.25, 0.55)
            run.pieces[i].size = V3(w, h, 0.06)
            run.pieces[i].pos = V3(home.x, between(0.3, 1.1), home.z)
            let a = between(0, 6), b = between(0, 6), c = between(0, 6)
            run.pieces[i].q = quatEuler(a, b, c)
            throwPiece(run, i, t, carry: (0.15, 0.8), up: (3, 10), side: (-5, 5), spin: (10, 22), life: SPLINTER_LIFE + rng.next())
        }
    }

    private func check(_ run: Run, _ taxi: HydrantTaxi) {
        let v = abs(taxi.v)
        let dx = taxi.x - run.cx, dz = taxi.z - run.cz
        if v < SMASH_V || jsHypot(dx, dz) > run.len / 2 + 3 { return }
        let fx = cos(taxi.yaw), fz = -sin(taxi.yaw)
        // The way it is moving: backwards out through a fence throws the boards backwards.
        let way = taxi.v < 0 ? -1.0 : 1.0
        let travel = Travel(dx: fx * way, dz: fz * way, v: min(v, 22))
        var struck: [Int] = []
        for i in 0..<run.solid where run.pieces[i].state == .up {
            let p = run.pieces[i]
            let px = p.home.x - dx, pz = p.home.z - dz
            // A rail is as long as half a bay: taken by its nearest point rather than its middle.
            let half = p.kind == .rail ? p.w / 2 : 0
            if [-half, 0, half].contains(where: { o in
                abs((px + run.tx * o) * fx + (pz + run.tz * o) * fz) < TAXI_HALF_LEN + REACH
                    && abs((px + run.tx * o) * fz - (pz + run.tz * o) * fx) < HALF_W + REACH
            }) { struck.append(i) }
        }
        if struck.isEmpty { return }
        for i in struck {
            let p = run.pieces[i]
            if p.kind == .board {
                if rng.next() < SNAP_CHANCE { snap(run, i) }
                splinter(run, i, travel)
                // Off the bumper and faster than it, or out to whichever side it was struck on: thrown at the
                // car's own speed they hung about its doors, passing through the body all the way across.
                let off = (p.home.x - dx) * -travel.dz + (p.home.z - dz) * travel.dx
                let out = jsSign(off) != 0 ? jsSign(off) : 1
                if rng.next() < 0.5 { throwPiece(run, i, travel, carry: (1.1, 1.4), up: (6, 11), side: (out * 0.5, out * 3), spin: (6, 15)) }
                else { throwPiece(run, i, travel, carry: (0.3, 0.8), up: (4, 9), side: (out * 4, out * 8), spin: (6, 15)) }
            } else {
                // The frame is heavier and stays lower, so the boards are what you see go up.
                throwPiece(run, i, travel, carry: (0.4, 0.8), up: (2, 5), side: (-1.8, 1.8), spin: (3, 8))
            }
        }
        // And what is left standing either side of it is pulled over after the car.
        let facing = jsSign(travel.dx * run.tz - travel.dz * run.tx)
        let face = facing != 0 ? facing : 1
        let lo = struck.map { run.pieces[$0].s }.min()!, hi = struck.map { run.pieces[$0].s }.max()!
        for i in run.pieces.indices where run.pieces[i].kind == .board && run.pieces[i].state == .up {
            let s = run.pieces[i].s
            let gap = s < lo ? lo - s : s > hi ? s - hi : 0
            if gap > WRENCH { continue }
            run.pieces[i].leanTo = face * between(0.2, 0.75) * (1 - (gap / WRENCH) * 0.6)
            run.moving.insert(i)
        }
        let first = !run.hit
        run.hit = true
        let boards = struck.reduce(0) { $0 + (run.pieces[$1].kind == .board ? 1 : 0) }
        // The web's event spreads `travel` over the taxi's own speed, so `v` is the capped one.
        onSmash(FenceHit(name: run.plan.name, first: first, boards: boards, x: taxi.x, z: taxi.z, v: travel.v, dx: travel.dx, dz: travel.dz))
    }

    private func step(_ run: Run, _ i: Int, _ dt: Double, _ groundAt: (Double, Double) -> Double) {
        var p = run.pieces[i]
        if p.state == .up {
            // Wrenched: hinged at its foot about the line of the fence.
            p.leanV += ((p.leanTo - p.lean) * LEAN_K - p.leanV * LEAN_C) * dt
            p.lean += p.leanV * dt
            let turn = axisAngle(V3(run.tx, 0, run.tz), p.lean)
            p.q = multiplyQuaternions(turn, p.rest)
            p.pos = applyQuaternion(V3(0, p.h / 2, 0), turn)
            p.pos.x += p.home.x
            p.pos.z += p.home.z
            if abs(p.leanTo - p.lean) < 0.002 && abs(p.leanV) < 0.02 { run.moving.remove(i) }
            run.pieces[i] = p
            run.write(i)
            return
        }
        p.age += dt
        if p.age > p.life + FADE {
            p.state = .off
            run.moving.remove(i)
            run.pieces[i] = p
            run.write(i)
            return
        }
        let surface = groundAt(run.cx + p.pos.x, run.cz + p.pos.z)
        let ground = surface - run.plan.y + p.size.z / 2 + 0.01 + Double(i) * 0.0008
        if p.state == .air {
            p.vel.y -= GRAVITY * dt
            p.pos += p.vel * dt
            p.q = multiplyQuaternions(axisAngle(p.axis, p.spin * dt), p.q)
            // Its lowest corner, not its middle: a board coming down on end lands on its end.
            let low = lowest(p)
            if p.pos.y - low <= ground - p.size.z / 2 && p.vel.y < 0 {
                p.pos.y = ground - p.size.z / 2 + low
                if -p.vel.y > REST_VY {
                    p.vel.y *= -BOUNCE
                    p.vel.x *= BOUNCE_KEEP
                    p.vel.z *= BOUNCE_KEEP
                    p.spin *= 0.6
                } else {
                    p.vel.y = 0
                    p.state = .down
                    // The pose it will settle into: whichever broad face is nearer down, its length kept in heading.
                    let face = applyQuaternion(V3(0, 0, 1), p.q)
                    p.flat = multiplyQuaternions(quatFromUnitVectors(face, V3(0, face.y >= 0 ? 1 : -1, 0)), p.q)
                }
            }
        } else {
            // Down: slide to a stop and lie flat on its face.
            let sp = jsHypot(p.vel.x, p.vel.z)
            let next = max(0, sp - SLIDE_FRICTION * dt)
            if sp > 0 { p.vel.x *= next / sp; p.vel.z *= next / sp }
            p.pos.x += p.vel.x * dt
            p.pos.z += p.vel.z * dt
            p.q = quatSlerp(p.q, p.flat, min(1, 11 * dt))
            p.pos.y += (ground - p.pos.y) * min(1, 14 * dt)
            if next == 0 && p.life == .infinity {
                if surface <= ROAD_Y + 0.05 { p.life = p.age + ROAD_LIFE }
                else {
                    let q = p.q, f = p.flat
                    let angle = 2 * acos(min(1, abs(q.x * f.x + q.y * f.y + q.z * f.z + q.w * f.w)))
                    if angle < 0.01 && abs(p.pos.y - ground) < 0.005 { run.moving.remove(i) }
                }
            }
        }
        run.pieces[i] = p
        run.write(i, p.age <= p.life ? 1 : 1 - (p.age - p.life) / FADE)
    }

    /// How far the piece's lowest corner is under its middle.
    private func lowest(_ p: Piece) -> Double {
        var y = abs(applyQuaternion(V3(1, 0, 0), p.q).y) * p.size.x
        y += abs(applyQuaternion(V3(0, 1, 0), p.q).y) * p.size.y
        y += abs(applyQuaternion(V3(0, 0, 1), p.q).y) * p.size.z
        return y / 2
    }

    /// `taxi` is nil off free driving. `groundAt` is the surface a board comes to rest on.
    func update(_ dt: Double, _ taxi: HydrantTaxi?, _ groundAt: (Double, Double) -> Double) {
        let live = taxi.map { !$0.crashed && !$0.staged && $0.air < CLEAR_Y } ?? false
        for run in runs {
            if live { check(run, taxi!) }
            for i in run.moving.sorted() { step(run, i, dt, groundAt) }
        }
    }

    /// Play again puts it all back.
    func restore() { for run in runs { run.rebuild() } }

    func instances() -> [String: InstanceSet] {
        Dictionary(runs.map { ("fence-\($0.plan.name)", $0.set) }, uniquingKeysWith: { a, _ in a })
    }
}
