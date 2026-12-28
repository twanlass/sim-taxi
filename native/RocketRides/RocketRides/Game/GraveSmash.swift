import Foundation

// main.js "The graveyard wall comes down": `smashGraveWall`, `knockGraveMarkers`, the rubble's step
// and ground, and the wall's part of `resetRun`. Free driving finds the hit (`breakables` in
// FreeDrive.swift: `smashV` straight in, and the car goes on with `smashKeep` of its speed); this
// knocks the lengths out (GraveWall.swift), throws the rubble (WallBreak.swift), takes down any
// graffiti that was on them, and charges the taxi.
//
// Priced as a car hit is, off the speed straight into it (`impactDamage`, Sim/Collisions.swift), at
// `WALL_HIT_SHARE` of it, and it stacks like any other hit: a smoking taxi can wreck on it
// (`CrashWire.wreckOnWall`). The headstones and the statue go over under the car like a post box:
// dust, stone, a thump, and nothing off its speed or its HP; so do the two gates, their lanterns'
// glass (`graveyard-glow`) folded under the lawn with them. `?bot`'s immortality is not ported.

private let WALL_HIT_SHARE = 0.2
private let MARKER_SMASH_V = 1.0
// TaxiFx.swift's, main.js `BUMP_SHAKE`, `BUMP_SHAKE_PER_UNIT`.
private let BUMP_SHAKE = 0.35
private let BUMP_SHAKE_PER_UNIT = 0.03

final class GraveSmash {
    let wall: GraveWall
    let markers: GraveMarkers
    let graffiti: GraveGraffiti
    let rubble: WallBreak
    private let statueStone: V3, graveStone: V3, gateStone: V3

    init(_ data: GraveWallData, rng: Rng) {
        wall = GraveWall(data)
        markers = GraveMarkers(data)
        graffiti = GraveGraffiti(data)
        let c = { (k: String) -> V3 in colorHex(data.colors[k] ?? 0xFFFFFF) }
        rubble = WallBreak(rng: rng, stone: c("graveWall"), cap: c("graveWallCap"))
        statueStone = c("statueStone")
        graveStone = c("graveStone")
        gateStone = c("graveWall")
    }

    /// Free driving's `breakables`: the wall's lengths, sharing their `alive` with it.
    var breakables: FreeBreakables { FreeBreakables(wall.breakables) }

    /// `smashGraveWall`: free driving's `onSmash`. True when the hit wrecked the taxi.
    func smash(_ hit: FreeSmash, game: Game) -> Bool {
        let taxi = game.traffic.taxi
        if taxi.crashed { return false }
        let pieces = wall.smash(hit.chunk, x: hit.x, z: hit.z, dx: hit.dx, dz: hit.dz, r: hit.r)
        let v = abs(taxi.v)
        rubble.smash(pieces, dx: hit.dx, dz: hit.dz, v: v, wall.dims)
        // A piece painted over a length that went comes down with it.
        for site in graffiti.sites where !site.gone {
            let down = pieces.contains { c in
                abs((c.cx - site.x) * site.nx + (c.cz - site.z) * site.nz) < 0.6
                    && abs((c.cx - site.x) * site.tx + (c.cz - site.z) * site.tz) < site.w / 2 + c.len / 2
            }
            if down { graffiti.hide(site) }
        }
        // The point of contact, on the wall's face: the body's edge toward it.
        let cx = hit.x + hit.dx * hit.r * 0.8
        let cz = hit.z + hit.dz * hit.r * 0.8
        let damage = taxi.ball || taxi.ballGrace > 0 ? 0 : taxi.untouchable ? 0 : wallArmored(jsRound(impactDamage(hit.into) * WALL_HIT_SHARE), taxi.armor)
        taxi.hp = max(0, (taxi.hp ?? TAXI_HP) - damage)
        if (taxi.hp ?? 0) <= 0 {
            if taxi.airbag, let crash = game.crash {
                taxi.hp = AIRBAG_HP
                crash.airbagSave(x: cx, z: cz, nx: hit.dx, nz: hit.dz, closing: hit.into)
                return false
            }
            game.crash?.wreckOnWall(x: cx, z: cz, speed: v, closing: hit.into)
            return true
        }
        if let crash = game.crash {
            crash.hitCue.hit(damage: damage, hp: taxi.hp ?? 0, taxiX: taxi.x, taxiZ: taxi.z)
            crash.taxiDamage.hit(cx, cz)
        }
        game.camera.kickShake(BUMP_SHAKE + hit.into * BUMP_SHAKE_PER_UNIT * 1.4)
        game.onSound?(.graveSmash(into: hit.into))
        // Not the bump's comic starburst (`impact.fire`): that is a car-on-car hit, and on stone it
        // read as cartoon (Tyler, 2026-12-22). The rubble and the dust are the hit.
        // Stone dust: a puff thrown on through the hole, and one hanging where the wall was.
        let yaw = atan2(-hit.dz, hit.dx)
        game.fx?.dust.burst(cx, cz, yaw, 14, 0.9, linger: 1.2)
        game.fx?.dust.burst(cx, cz, yaw + Double.pi, 6, 0.5, linger: 1.6)
        return false
    }

    /// `knockGraveMarkers`: off the drawn taxi's box, and only moving.
    func knock(game: Game) {
        let taxi = game.traffic.taxi
        guard game.freeDrive?.active() ?? false, !taxi.crashed, !taxi.staged else { return }
        let v = abs(taxi.v)
        if v < MARKER_SMASH_V { return }
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        for s in markers.knock(x: taxi.x, z: taxi.z, fx: fx, fz: fz, halfLen: 2.0, halfW: 1.0) {
            // The statue and the gates are the big ones: more stone, more dust, a heavier thump.
            let statue = s.kind == "statue" || s.kind == "gate"
            let colour = s.kind == "statue" ? statueStone : s.kind == "gate" ? gateStone : graveStone
            rubble.shatter(s.x, s.z, dx: fx, dz: fz, v: v, foot: s.floor, h: s.height, w: min(s.r * 2, 1.6),
                           colour: colour, count: statue ? 6 : 3)
            game.fx?.dust.burst(s.x, s.z, taxi.yaw, statue ? 16 : 9, statue ? 0.8 : 0.55)
            game.camera.kickShake(statue ? 0.9 : 0.5)
            game.onSound?(.graveKnock(statue: statue))
        }
    }

    /// The rubble's step. It comes to rest on the road, or at the kerb's height anywhere off it.
    func update(_ dt: Double, onRoad: (Double, Double) -> Bool) {
        rubble.update(dt) { x, z in onRoad(x, z) ? ROAD_Y : KERB_H + 0.01 }
    }

    /// `resetRun`: the wall whole again, and whatever was painted on it.
    func restore() {
        wall.restore()
        markers.restore()
        rubble.clear()
        graffiti.restore()
    }

    /// The three baked meshes this writes into.
    var meshes: [PatchedMesh] { [wall.mesh, markers.mesh, markers.glow, graffiti.mesh] }
}

// `-gravesmash <s>`, a test aid with no web equivalent (the web's nearest is `__taxi.graveWall` and a
// run at the wall on the gas): `s` seconds into free driving, the taxi is set down on the ring road
// west of the graveyard, facing its west wall at 16 u/s (the gas's top), so the whole smash runs on
// the next frames — the hole, the rubble, the dust, the shake, the crash, the buzz and the damage —
// and the car carries on across the lot through the stones. Prints `[gravesmash]` lines as it goes.
private var graveAidAt: Double? = {
    let d = UserDefaults.standard
    return d.object(forKey: "gravesmash") != nil ? max(0, d.double(forKey: "gravesmash")) : nil
}()
private var graveAidClock = 0.0
private var graveAidDone = false
private var graveAidGateSaid = false

extension Game {
    func graveSmashAid(_ dt: Double) {
        guard let at = graveAidAt, let gs = graveSmash, flow?.runBegun ?? false, !openingBusy,
              freeDrive?.active() ?? false else { return }
        let taxi = traffic.taxi
        if graveAidDone {
            let gates = gs.markers.list.filter { $0.kind == "gate" }
            if gates.contains(where: { $0.down }) && !graveAidGateSaid {
                graveAidGateSaid = true
                print("[gravesmash] gate down: \(gates.filter { $0.down }.count) of \(gates.count), lanterns folded \(gs.markers.glow.version), hp \(taxi.hp ?? 0)")
            }
            if taxi.freeSmash > 0 {
                let standing = gs.wall.chunks.filter { $0.alive }.count
                print("[gravesmash] through at \(String(format: "%.1f", taxi.freeSmash)) u/s: \(standing) of \(gs.wall.chunks.count) lengths standing, hp \(taxi.hp ?? 0), rubble \(gs.rubble.live.count)")
            }
            return
        }
        graveAidClock += dt
        if graveAidClock < at { return }
        graveAidDone = true
        // `-gravegate 1`: in through the north gate (the larger z) instead, heading -z at 16 u/s.
        if UserDefaults.standard.bool(forKey: "gravegate"),
           let gate = gs.markers.list.filter({ $0.kind == "gate" }).max(by: { $0.z < $1.z }) {
            freeDrive?.place(x: gate.x, z: gate.z + 6, yaw: Double.pi / 2, v: 16)
            print("[gravesmash] -gravegate: taxi at \(String(format: "%.2f,%.2f", gate.x, gate.z + 6)) heading through the gate at 16 u/s")
            return
        }
        // The west wall's run: its lengths face -x.
        guard let wall = gs.wall.chunks.filter({ $0.nx < 0 && !$0.pier }).min(by: { abs($0.cz + 58) < abs($1.cz + 58) }) else { return }
        freeDrive?.place(x: wall.cx - 6, z: wall.cz, yaw: 0, v: 16)
        print("[gravesmash] -gravesmash: taxi at \(String(format: "%.2f,%.2f", wall.cx - 6, wall.cz)) facing the wall at 16 u/s")
    }
}

