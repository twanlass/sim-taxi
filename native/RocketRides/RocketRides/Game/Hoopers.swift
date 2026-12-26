import Foundation

// game/hoopers.js: one or two people shooting around on the basketball court, a ball each. Each
// dribbles to a spot, shoots, watches it, chases the rebound and does it again; and gets out of the
// taxi's way (game/scatter.js). Same names, numbers and order of operations as the web; the kit's
// `hoopers` node holds the meshes (`hooper-N` > `person`, and `hooper-ball-N`).

private let TWO_PLAYERS = 0.6
private let BALL_R = 0.3
private let G = 16.0
private let BOUNCE = 0.62
private let SKID = 0.85
private let ROLL_DRAG = 1.6
private let DRIBBLE_PERIOD = 0.5
private let JOG = 1.7
private let RUN = 3.4
private let SHOT_TIME = 1.0
private let WATCH = 0.9
private let RANGE = [1.5, 3.2]
private let ANGLE = 1.25
private let EDGE_ROOM = 0.9
private let SETTLE = [0.5, 1.6]
private let MAKE_NEAR = 0.75
private let MAKE_FAR = 0.4
private let TAU = Double.pi * 2

struct HooperFlight {
    var make = false
    var T = 0.0, aimU = 0.0, aimV = 0.0, u0 = 0.0, v0 = 0.0, y0 = 0.0, vu = 0.0, vv = 0.0, vy = 0.0
}

struct HooperBall {
    /// "held", "flight" or "loose".
    var mode = "held"
    var u = 0.0, v = 0.0, y = 0.0, vu = 0.0, vv = 0.0, vy = 0.0, t = 0.0
    var flight: HooperFlight? = nil
}

final class Hooper {
    let s: Double
    let person: Person
    let holder: T3Object
    let ballMesh: T3Object
    // Where they are on the court, and which way they face (a world yaw, +Z forward).
    var u: Double, v: Double
    var yaw = 0.0
    /// "dribble", "shoot", "watch" or "chase".
    var state = "dribble"
    var t = 0.0        // seconds in the current state
    var bounce: Double // the dribble's phase
    var cadence = 0.0
    var target: (u: Double, v: Double)? = nil
    var settle = 0.0
    var moving = false
    var ball = HooperBall()
    var dodge: Dodger? = nil
    var dodging = false

    init(s: Double, person: Person, holder: T3Object, ballMesh: T3Object, u: Double, v: Double, bounce: Double) {
        self.s = s; self.person = person; self.holder = holder; self.ballMesh = ballMesh
        self.u = u; self.v = v; self.bounce = bounce
    }
}

/// `createHoopers(scene, rng, court, { watch })`. main.js: `makeRng(runSeed + 313)`.
final class Hoopers {
    let group = T3Object("hoopers")
    private(set) var players: [Hooper] = []
    let court: Court?
    private let rng: Rng
    private let watch: TaxiWatch?
    private let count: Int
    /// Whether the taxi's disco ball reaches a spot (game/disco.js `dancingAt`), set by the game.
    var dancing: (Double, Double) -> Bool = { _, _ in false }
    /// What the city's entrance wave grows: each holder and each ball, about the court's centre.
    private(set) var entryObjects: [(object: T3Object, x: Double, z: Double, rand: Double)] = []

    init(_ rng: Rng, _ court: Court?, watch: TaxiWatch? = nil) {
        self.rng = rng
        self.court = court
        self.watch = watch
        guard let court = court else { count = 0; return }

        count = rng.chance(TWO_PLAYERS) ? 2 : 1
        let ends: [Double] = Array([-1, 1].prefix(count))
        // PALETTE.hooperA, hooperB, hooperShorts. The classic figures have them baked into the kit's meshes,
        // in this order.
        let looks = [
            standardLook(body: "#E4E0D6", legs: "#33363F", hair: "#2E2520", shorts: true, tone: 1),
            standardLook(body: "#A84A3E", legs: "#33363F", hair: "#5A4334", shorts: true, tone: 5),
        ]
        for (i, s) in ends.enumerated() {
            let person = Person(look: looks[i])
            let holder = T3Object("hooper-\(i)")
            holder.add(person.group)
            group.add(holder)
            let ball = T3Object("hooper-ball-\(i)")
            group.add(ball)
            // The JS object literal's order: `v` draws before `bounce`.
            let v = rng.jitter(1.5)
            let bounce = rng.next()
            let player = Hooper(s: s, person: person, holder: holder, ballMesh: ball, u: s * court.rimU * 0.4, v: v, bounce: bounce)
            pickSpot(player)
            if watch != nil {
                player.dodge = Dodger(
                    person: person,
                    // The ball goes wherever it was going; a held one is dropped where the hand had it.
                    onBegin: { [unowned self, unowned player] in
                        if player.ball.mode == "held" {
                            player.ball.mode = "loose"
                            player.ball.vu = self.rng.jitter(0.8)
                            player.ball.vv = self.rng.jitter(0.8)
                            player.ball.vy = 1.2
                            player.ball.t = 0
                        }
                    },
                    // Back on the court at the spot they walked to, and off after the ball.
                    onEnd: { [unowned self, unowned player] p in
                        let c = self.toCourt(p.x, p.z)
                        player.u = c.u
                        player.v = c.v
                        player.yaw = p.yaw
                        player.state = player.ball.mode == "held" ? "dribble" : "chase"
                        player.t = 0
                        player.cadence = 0
                        self.pickSpot(player)
                    })
            }
            players.append(player)
        }
        for player in players { pose(player) }
        let rand = hooperHash01(court.x, court.z)
        entryObjects = players.flatMap { [$0.holder, $0.ballMesh] }.map { (object: $0, x: court.x, z: court.z, rand: rand) }
    }

    private func toCourt(_ x: Double, _ z: Double) -> (u: Double, v: Double) {
        let court = self.court!
        return court.axis == "x" ? (x - court.x, z - court.z) : (z - court.z, x - court.x)
    }

    /// The lawn round the slab: a figure off the court stands this much lower.
    private let LAWN_Y = COURT_TOP_Y - 0.05

    /// Where a player who has run off walks back to: the nearest point of the playing surface.
    private func homeOf(_ player: Hooper) -> (x: Double, z: Double) {
        let court = self.court!
        let p = player.dodge!.position()
        let c = toCourt(p.x, p.z)
        let eu = court.len / 2 - EDGE_ROOM
        let ev = court.wid / 2 - EDGE_ROOM
        return court.toWorld(min(eu, max(-eu, c.u)), min(ev, max(-ev, c.v)))
    }

    private func rimOf(_ player: Hooper) -> (u: Double, v: Double) { (player.s * court!.rimU, 0) }

    /// A spot to shoot from: in front of the rim, inside the arc, on the player's own half.
    private func pickSpot(_ player: Hooper) {
        let court = self.court!
        let rim = rimOf(player)
        for _ in 0..<8 {
            let d = rng.range(RANGE[0], RANGE[1])
            let a = rng.jitter(ANGLE)
            let u = rim.u - player.s * cos(a) * d
            let v = sin(a) * d
            if abs(v) > court.halfV - 0.6 { continue }
            if player.s * u < 0.8 { continue }
            player.target = (u, v)
            player.settle = rng.range(SETTLE[0], SETTLE[1])
            return
        }
        player.target = (rim.u - player.s * RANGE[0], 0)
        player.settle = SETTLE[0]
    }

    private func yawToward(_ du: Double, _ dv: Double) -> Double {
        let a = court!.toWorld(du, dv)
        let o = court!.toWorld(0, 0)
        return atan2(a.x - o.x, a.z - o.z)
    }

    /// A point in the player's own frame, on the court.
    private func bodyToCourt(_ player: Hooper, _ local: PersonHand, _ lift: Double = 0) -> (u: Double, v: Double, y: Double) {
        let sn = sin(player.yaw)
        let cs = cos(player.yaw)
        let wx = local.x * cs + local.z * sn
        let wz = -local.x * sn + local.z * cs
        let d: (u: Double, v: Double) = court!.axis == "x" ? (wx, wz) : (wz, wx)
        return (player.u + d.u, player.v + d.v, local.y + lift)
    }

    /// Where the ball is in the two hands of a shot at `k`.
    private func ballInShot(_ player: Hooper, _ k: Double) -> (u: Double, v: Double, y: Double) {
        let pose2 = shotPose(k)
        let HAND_R = handAt(pose2.rx, pose2.rz, 1, pose2.elbow)
        let HAND_L = handAt(pose2.rx, pose2.rz, -1, pose2.elbow)
        var LOCAL = PersonHand()
        LOCAL.x = (HAND_R.x + HAND_L.x) / 2
        LOCAL.y = (HAND_R.y + HAND_L.y) / 2 + BALL_R * 0.6
        LOCAL.z = (HAND_R.z + HAND_L.z) / 2 + BALL_R * 0.5
        return bodyToCourt(player, LOCAL, pose2.lift)
    }

    private func release(_ player: Hooper, _ from: (u: Double, v: Double, y: Double)) {
        let rim = rimOf(player)
        let dist = t3Hypot(rim.u - from.u, rim.v - from.v)
        let near = (dist - RANGE[0]) / (RANGE[1] - RANGE[0])
        let make = rng.chance(MAKE_NEAR + (MAKE_FAR - MAKE_NEAR) * min(1, max(0, near)))
        var aimU = rim.u
        var aimV = rim.v
        if !make {
            // Off the iron: aimed at the rim itself rather than through it.
            let a = rng.range(0, TAU)
            aimU += cos(a) * RIM_R
            aimV += sin(a) * RIM_R
        }
        let aimY = RIM_Y + 0.12 - COURT_TOP_Y
        let T = 0.85 + 0.06 * dist
        player.ball.mode = "flight"
        player.ball.t = 0
        player.ball.flight = HooperFlight(
            make: make, T: T, aimU: aimU, aimV: aimV, u0: from.u, v0: from.v, y0: from.y,
            vu: (aimU - from.u) / T,
            vv: (aimV - from.v) / T,
            vy: (aimY - from.y + 0.5 * G * T * T) / T)
    }

    private func stepBall(_ player: Hooper, _ dt: Double) {
        let court = self.court!
        if player.ball.mode == "flight" {
            let f = player.ball.flight!
            player.ball.t = min(player.ball.t + dt, f.T)
            let bt = player.ball.t
            player.ball.u = f.u0 + f.vu * bt
            player.ball.v = f.v0 + f.vv * bt
            player.ball.y = f.y0 + f.vy * bt - 0.5 * G * bt * bt
            if bt < f.T { return }
            player.ball.mode = "loose"
            if f.make {
                // Through the net: it drops almost straight down.
                player.ball.vu = f.vu * 0.12
                player.ball.vv = f.vv * 0.12
                player.ball.vy = -1.5
            } else {
                let rim = rimOf(player)
                var du = player.ball.u - rim.u
                var dv = player.ball.v - rim.v
                let h = t3Hypot(du, dv)
                let l = h != 0 ? h : 1
                du /= l
                dv /= l
                if du * player.s > 0 { du = -du }
                let speed = rng.range(2, 3.6)
                player.ball.vu = du * speed + rng.jitter(0.6)
                player.ball.vv = dv * speed + rng.jitter(0.6)
                player.ball.vy = rng.range(2.5, 4.2)
            }
            return
        }
        if player.ball.mode != "loose" { return }
        var b = player.ball
        b.t += dt
        b.vy -= G * dt
        b.u += b.vu * dt
        b.v += b.vv * dt
        b.y += b.vy * dt
        if b.y <= BALL_R {
            b.y = BALL_R
            if b.vy < -1 {
                b.vy = -b.vy * BOUNCE
                b.vu *= SKID
                b.vv *= SKID
            } else {
                b.vy = 0
                let speed = t3Hypot(b.vu, b.vv)
                let slowed = max(0, speed - ROLL_DRAG * dt)
                let k = speed > 1e-6 ? slowed / speed : 0
                b.vu *= k
                b.vv *= k
            }
        }
        // Kept on the slab, and on its own player's half when there are two.
        let maxU = court.len / 2 - BALL_R - 0.1
        let maxV = court.wid / 2 - BALL_R - 0.1
        let minU = count > 1 ? 0.6 : -maxU
        let su = b.u * player.s
        if su > maxU || su < minU {
            b.u = player.s * min(maxU, max(minU, su))
            b.vu = -b.vu * 0.5
        }
        if abs(b.v) > maxV {
            b.v = jsSign(b.v) * maxV
            b.vv = -b.vv * 0.5
        }
        player.ball = b
    }

    private func stepPlayer(_ player: Hooper, _ dt: Double) {
        let court = self.court!
        player.t += dt
        if player.state == "dribble" {
            player.bounce = fmod(player.bounce + dt / DRIBBLE_PERIOD, 1)
            let du = player.target!.u - player.u
            let dv = player.target!.v - player.v
            let d = t3Hypot(du, dv)
            if d > 0.05 {
                let step = min(d, JOG * dt)
                player.u += du / d * step
                player.v += dv / d * step
                player.yaw = yawToward(du, dv)
                player.cadence += dt * 11
                player.moving = true
            } else {
                let rim = rimOf(player)
                player.yaw = yawToward(rim.u - player.u, rim.v - player.v)
                player.moving = false
                player.settle -= dt
                // Shoots at the top of a bounce, the ball in the hand.
                if player.settle <= 0 && player.bounce < 0.08 {
                    player.state = "shoot"
                    player.t = 0
                }
            }
            return
        }
        if player.state == "shoot" {
            let k = min(1, player.t / SHOT_TIME)
            if player.ball.mode == "held" && k >= SHOT_RELEASE { release(player, ballInShot(player, SHOT_RELEASE)) }
            if k >= 1 {
                player.state = "watch"
                player.t = 0
            }
            return
        }
        if player.state == "watch" {
            if player.t > WATCH - SHOT_TIME * (1 - SHOT_RELEASE) && player.ball.mode == "loose" {
                player.state = "chase"
                player.t = 0
            }
            return
        }
        if player.state == "chase" {
            let b = player.ball
            let du = b.u - player.u
            let dv = b.v - player.v
            let d = t3Hypot(du, dv)
            if d < 0.8 && b.y < 1.4 {
                player.ball.mode = "held"
                player.state = "dribble"
                player.t = 0
                player.bounce = 0.5
                pickSpot(player)
                player.yaw = yawToward(player.target!.u - player.u, player.target!.v - player.v)
                return
            }
            let lead = min(0.5, d / RUN)
            let tu = b.u + b.vu * lead - player.u
            let tv = b.v + b.vv * lead - player.v
            let td = t3Hypot(tu, tv)
            if td > 0.3 {
                let step = min(td - 0.3, RUN * dt)
                player.u += tu / td * step
                player.v += tv / td * step
                player.yaw = yawToward(tu, tv)
            }
            let edgeU = court.len / 2 - EDGE_ROOM
            let edgeV = court.wid / 2 - EDGE_ROOM
            player.u = min(edgeU, max(-edgeU, player.u))
            player.v = min(edgeV, max(-edgeV, player.v))
            player.cadence += dt * 20
        }
    }

    private func pose(_ player: Hooper) {
        let court = self.court!
        let at = court.toWorld(player.u, player.v)
        player.holder.position = T3Vec(at.x, COURT_TOP_Y, at.z)
        player.holder.rotation.y = player.yaw
        if dancing(at.x, at.z) {
            player.person.dance(player.t)
        } else if player.state == "dribble" {
            player.person.dribble(player.bounce, player.moving ? player.cadence : nil)
        } else if player.state == "shoot" {
            player.person.shoot(min(1, player.t / SHOT_TIME))
        } else if player.state == "watch" {
            player.person.watch(player.t)
        } else {
            player.person.chase(player.cadence)
        }
        if player.ball.mode == "held" {
            let p = player.state == "shoot"
                ? ballInShot(player, min(1, player.t / SHOT_TIME))
                : bodyToCourt(player, dribbleBall(player.bounce, BALL_R))
            player.ball.u = p.u
            player.ball.v = p.v
            player.ball.y = p.y
        }
        let w = court.toWorld(player.ball.u, player.ball.v)
        player.ballMesh.position = T3Vec(w.x, COURT_TOP_Y + player.ball.y, w.z)
    }

    private func groundY(_ x: Double, _ z: Double) -> Double { onCourt(court!, x, z) ? COURT_TOP_Y : LAWN_Y }

    /// main.js L9420: after `scatterWatch.update`.
    func update(_ dt: Double) {
        guard let court = court else { return }
        for player in players {
            guard let dodge = player.dodge, let watch = watch else { player.dodging = false; continue }
            let at = court.toWorld(player.u, player.v)
            player.dodging = dodge.update(dt, at.x, at.z, player.yaw, watch, DodgeEnv(
                free: { [court] x, z in onCourt(court, x, z, 3) },
                home: { [unowned self, unowned player] in self.homeOf(player) }))
        }
        let steps = min(8, Int((dt / 0.05).rounded(.up)))
        let h = dt / Double(max(1, steps))
        for _ in 0..<max(0, steps) {
            for player in players {
                if !player.dodging { stepPlayer(player, h) }
                stepBall(player, h)
            }
        }
        for player in players {
            if !player.dodging { pose(player); continue }
            let p = player.dodge!.position()
            player.dodge!.apply(player.holder, groundY(p.x, p.z))
            let w = court.toWorld(player.ball.u, player.ball.v)
            player.ballMesh.position = T3Vec(w.x, COURT_TOP_Y + player.ball.y, w.z)
        }
    }

    /// Binds the rig to the kit's `hoopers` node. The kit was baked with one run's players: a
    /// second one it lacks is cloned from the first (LOOK: it wears the first one's colours).
    @discardableResult
    func bind(_ rig: T3Rig) -> [String] {
        guard let root = rig.kit.node("hoopers") else { return ["hoopers"] }
        if players.count > 1, rig.kit.node("hooper-1", under: root) == nil,
           let h0 = rig.kit.node("hooper-0", under: root), let b0 = rig.kit.node("hooper-ball-0", under: root) {
            var missing: [String] = []
            rig.register(group, to: root)
            missing += rig.bind(players[0].holder, to: h0)
            missing += rig.bind(players[0].ballMesh, to: b0)
            missing += rig.bind(players[1].holder, to: rig.kit.clone(h0))
            missing += rig.bind(players[1].ballMesh, to: rig.kit.clone(b0))
            return missing
        }
        // One player this run and two in the kit: the other stays out of sight.
        for i in players.count..<2 {
            rig.kit.node("hooper-\(i)", under: root)?.visible = false
            rig.kit.node("hooper-ball-\(i)", under: root)?.visible = false
        }
        return rig.bind(group, to: root)
    }
}

/// util/geo.js `hash01`.
private func hooperHash01(_ x: Double, _ z: Double) -> Double {
    let s = sin(x * 12.9898 + z * 78.233) * 43758.5453
    return s - s.rounded(.down)
}
