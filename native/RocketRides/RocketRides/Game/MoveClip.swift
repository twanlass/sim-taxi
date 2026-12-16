import Foundation
import simd

// The New Move card's clip: the move acted out on a real street of the player's city, at the game's
// own 3/4 view (game/moveclip.js, driftclip.js, uturnclip.js, overtakeclip.js). A stand-in taxi plays
// back a recording of the shipped sim doing the move (the reels, Data/reels.json from
// `node tools/cliptrace.mjs --reels`), and the city is drawn through a second camera that is the city
// camera moved over that street: same view direction, same 400-unit standoff, so the haze, the
// shadows, the AO and the bloom are the game's.
//
// The pieces, in the web's order:
//   ReelPlayer        moveclip.js `reelPlayer`: the car (and the car being passed) at time t
//   pickCorner        driftclip.js: a left turn the recorded shape, clear, in view
//   pickStreet        uturnclip.js (the overtake asks it for its own run and road classes)
//   frameRun          moveclip.js: what the car sweeps over a loop, in the clip camera's view
//   MoveClipRun       createMoveClip's clock, pose, rubber, bursts, camera track and seam; no meshes,
//                     so tools/cliptrace runs it as it is
//   MoveClipFilm      the same with the meshes: the stand-in (a kit clone of the taxi), its flame,
//                     its bursts and its rubber, and the camera the renderer draws the card with
//
// How it is drawn differs from the web, deliberately. The web renders the whole screen through the
// clip camera into the game's canvas, copies the middle of it into the card's canvas, and keeps the
// city on screen with a still (`#freeze-frame`) laid over the canvas. Here the main layer simply is
// not presented while a clip films, so it keeps showing the last frame (the still, for free), and
// the city is drawn through the clip camera straight into the card's own CAMetalLayer at the card's
// size: the same pixels per world unit as the web's middle crop, at a seventh of the pixels
// (284 x 159.75 points against the whole screen). App.swift chooses the layer.

/// One recording (game/<move>reel-<width>.js): rows of [along, lateral, y, roll, yaw, pitch, wheel,
/// brake, flame] at `step`; `rubber` [frame, along, lateral, yaw, kind, strength?]; `bursts` [frame,
/// along, lateral, yaw]; `lead` the car being passed, [along, lateral, yaw, brake].
struct Reel {
    let step: Double
    let hand: String
    let turn: [Double]
    let frames: [[Double]]
    let lead: [[Double]]?
    let rubber: [[Double]]
    let bursts: [[Double]]
}

/// Data/reels.json: the three reels for this street width, and the constants moveclip.js takes from
/// geometry/taxi.js and overtakeclip.js.
struct ReelBook {
    let streets: String
    let drift: Reel, uturn: Reel, overtake: Reel
    /// overtakeclip.js `OVERTAKE_KLASSES`: side streets only while the edge fog is up.
    let overtakeKlasses: [String]
    let tailBack: Double, tailHeight: Double
    let frontFwd: Double, frontTrack: Double

    static func load(_ url: URL) throws -> ReelBook {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let rows = { (v: Any?) -> [[Double]] in (v as? [[Any]] ?? []).map { $0.map(d) } }
        func reel(_ key: String) -> Reel {
            let r = root[key] as! [String: Any]
            return Reel(step: d(r["step"]), hand: r["hand"] as? String ?? "", turn: (r["turn"] as? [Any] ?? []).map(d),
                        frames: rows(r["frames"]), lead: r["lead"] == nil ? nil : rows(r["lead"]),
                        rubber: rows(r["rubber"]), bursts: rows(r["bursts"]))
        }
        let tail = root["tailpipe"] as! [String: Any], front = root["frontAxle"] as! [String: Any]
        return ReelBook(streets: root["streets"] as? String ?? "", drift: reel("drift"), uturn: reel("uturn"), overtake: reel("overtake"),
                        overtakeKlasses: root["overtakeKlasses"] as? [String] ?? ["side"],
                        tailBack: d(tail["back"]), tailHeight: d(tail["height"]), frontFwd: d(front["fwd"]), frontTrack: d(front["track"]))
    }

    /// The three clips' players, as their modules build them (not exported on the web).
    func player(_ move: String) -> ReelPlayer? {
        switch move {
        case "drift": return ReelPlayer(drift)
        case "uturn":
            let alongs = uturn.frames.map { $0[0] }
            return ReelPlayer(uturn, alongShift: (alongs.min()! + alongs.max()!) / 2)
        case "overtake":
            let r = overtake
            guard let lead = r.lead else { return nil }
            let alongs = r.frames.map { $0[0] } + lead.map { $0[0] }
            // overtakeclip.js `leadAlong`: the camera follows the car being passed.
            let leadAlong = { (t: Double) -> Double in
                let u = min(Double(lead.count - 1), max(0, t / r.step))
                let i = min(lead.count - 2, Int(u.rounded(.down)))
                return lead[i][0] + (lead[i + 1][0] - lead[i][0]) * (u - Double(i))
            }
            return ReelPlayer(r, alongShift: (alongs.min()! + alongs.max()!) / 2, track: leadAlong)
        default: return nil
        }
    }

    /// The run the street picker keeps clear for a move filmed on a straight (uturnclip.js `RUN_FROM`
    /// and `RUN_TO`, overtakeclip.js's own): the whole extent along the street, a car's length spare.
    func straightRun(_ move: String) -> (from: Double, to: Double) {
        let alongs = move == "overtake" ? overtake.frames.map { $0[0] } + (overtake.lead ?? []).map { $0[0] } : uturn.frames.map { $0[0] }
        let lo = alongs.min()!, hi = alongs.max()!, mid = (lo + hi) / 2
        return (lo - mid - 3, hi - mid + 3)
    }
}

/// The car at time t into the loop, in the reel's frame.
struct ReelPose { var along, lateral, y, roll, yaw, pitch, wheel, brake, flame: Double }
struct ReelLead { var along, lateral, yaw, brake: Double }

/// moveclip.js `reelPlayer`.
final class ReelPlayer {
    let reel: Reel
    let alongShift: Double
    let loop: Double
    private let trackFn: ((Double) -> Double)?

    init(_ reel: Reel, alongShift: Double = 0, track: ((Double) -> Double)? = nil) {
        self.reel = reel; self.alongShift = alongShift; trackFn = track
        loop = Double(reel.frames.count) * reel.step
    }

    private func index(_ t: Double, _ n: Int) -> (Int, Double) {
        let u = min(Double(n - 1), max(0, t / reel.step))
        let i = min(n - 2, Int(u.rounded(.down)))
        return (i, u - Double(i))
    }

    /// Where along the street the camera is at time t, from where it starts (0 unless it tracks).
    func track(_ t: Double) -> Double { trackFn.map { $0(t) - $0(0) } ?? 0 }

    func lead(_ t: Double) -> ReelLead? {
        guard let rows = reel.lead else { return nil }
        let (i, k) = index(t, rows.count)
        let a = rows[i], b = rows[i + 1]
        func at(_ n: Int) -> Double { a[n] + (b[n] - a[n]) * k }
        return ReelLead(along: at(0) - alongShift, lateral: at(1), yaw: at(2), brake: at(3))
    }

    func at(_ t: Double) -> ReelPose {
        let (i, k) = index(t, reel.frames.count)
        let a = reel.frames[i], b = reel.frames[i + 1]
        func at(_ n: Int) -> Double { a[n] + (b[n] - a[n]) * k }
        return ReelPose(along: at(0) - alongShift, lateral: at(1), y: at(2), roll: at(3), yaw: at(4), pitch: at(5),
                        wheel: at(6), brake: at(7), flame: a[8])
    }
}

/// Where a clip is filmed: the reel's frame laid in the city. `offset` is the lane's distance off the
/// centreline (the straight pickers').
struct ClipPlace {
    var centre: XZ, forward: XZ, right: XZ
    var offset: Double? = nil
    var score: Double
}

/// moveclip.js `onStreet`.
func onStreet(_ p: ClipPlace, _ along: Double, _ lateral: Double) -> XZ {
    XZ(x: p.centre.x + p.forward.x * along + p.right.x * lateral, z: p.centre.z + p.forward.z * along + p.right.z * lateral)
}

// MARK: - The pickers

/// driftclip.js.
private let TURN_FIT = 0.05
private let CORNER_CLEAR = 5.0
private let RING_COST = 0.3
private let SAMPLE_DT = 0.1
/// uturnclip.js.
private let CLEAR_LATERAL = 5.0

/// What every picker asks of the city (main.js `clipSite`).
struct ClipSite {
    var network: RoadNet
    /// Every car on the map, the taxi included.
    var cars: [XZ]
    /// The city camera's screen-right, in world space.
    var camRight = XZ(x: 0.5.squareRoot(), z: -(0.5.squareRoot()))
    var visible: (Double, Double) -> Bool = { _, _ in true }
    var closed: (String) -> Bool = { _ in false }
}

/// A lane's edge is one-way when it carries one lane: city/roadnet.js builds only the lane that
/// runs with a one-way edge (`edge.oneway`, the parkway's option).
private func edgeLanes(_ net: RoadNet) -> [String: [Lane]] {
    var out: [String: [Lane]] = [:]
    for lane in net.lanes { out[lane.edge, default: []].append(lane) }
    return out
}

/// driftclip.js `feeders`: lanes that lead straight into a lane, by id.
private func feeders(_ net: RoadNet) -> [String: String] {
    var into: [String: String] = [:]
    for turn in net.turns where turn.hand == "straight" && turn.legal { into[turn.outLane] = turn.inLane }
    return into
}

/// driftclip.js `reach`.
private func reach(_ lane: Lane, _ step: (Lane) -> Lane?, _ closed: (String) -> Bool) -> Double {
    var total = 0.0
    var at = lane
    for _ in 0..<6 {
        guard let next = step(at), !next.degenerate, next.klass == lane.klass, !closed(next.id) else { break }
        total += next.length + 8
        at = next
    }
    return total
}

/// driftclip.js `pickCorner`: a left turn the shape of the recorded one, with straight road enough
/// either side, off the river, nothing parked on the path, as much of it in view as there is. Only
/// corners whose approach and exit both run left to right on screen.
func pickCorner(_ s: ClipSite, _ player: ReelPlayer) -> ClipPlace? {
    let net = s.network, reel = player.reel
    let banks = riverBanks()
    let into = feeders(net)
    let lanesOf = edgeLanes(net)
    let (ea, el, ma, ml, xa, xl) = (reel.turn[0], reel.turn[1], reel.turn[2], reel.turn[3], reel.turn[4], reel.turn[5])
    let needBack = -(reel.frames.map { $0[0] }.min()!)
    let needOut = -(reel.frames.map { $0[1] }.min()!)
    var path: [ReelPose] = []
    var t = 0.0
    while t <= player.loop { path.append(player.at(t)); t += SAMPLE_DT }
    var best: ClipPlace? = nil
    for lane in net.lanes {
        if lane.degenerate || (lanesOf[lane.edge]?.count ?? 0) < 2 || s.closed(lane.id) { continue }
        guard let node = net.nodeById[lane.to] else { continue }
        let t1 = lane.path.tangentAt(lane.length)
        let forward = XZ(x: t1.x, z: t1.z)
        let right = XZ(x: -forward.z, z: forward.x)
        if forward.x * s.camRight.x + forward.z * s.camRight.z <= 0 { continue }
        let place = ClipPlace(centre: XZ(x: node.x, z: node.z), forward: forward, right: right, score: 0)
        func local(_ p: XZ) -> (Double, Double) {
            let dx = p.x - node.x, dz = p.z - node.z
            return (dx * forward.x + dz * forward.z, dx * right.x + dz * right.z)
        }
        for id in lane.exits {
            guard let turn = net.turnById[id], turn.hand == reel.hand else { continue }
            guard let out = net.laneById[turn.outLane], !out.degenerate, (lanesOf[out.edge]?.count ?? 0) >= 2, !s.closed(out.id) else { continue }
            let o = out.path.tangentAt(0)
            if o.x * s.camRight.x + o.z * s.camRight.z <= 0 { continue }
            let fit = [(0.0, ea, el), (0.5, ma, ml), (1.0, xa, xl)].allSatisfy { u, a, l in
                let (pa, pl) = local(turn.path.at(u * turn.length))
                return jsHypot(pa - a, pl - l) < TURN_FIT
            }
            if !fit { continue }
            let back = lane.length + reach(lane, { l in into[l.id].flatMap { net.laneById[$0] } }, s.closed)
            let ahead = out.length + reach(out, { l in
                let tr = l.exits.compactMap { net.turnById[$0] }.first { $0.hand == "straight" }
                return tr.flatMap { net.laneById[$0.outLane] }
            }, s.closed)
            if back < needBack || ahead < needOut { continue }
            let points = path.map { onStreet(place, $0.along, $0.lateral) }
            if let banks, points.contains(where: { $0.z > banks.z0 - 6 && $0.z < banks.z1 + 6 }) { continue }
            if s.cars.contains(where: { car in points.contains { jsHypot(car.x - $0.x, car.z - $0.z) < CORNER_CLEAR } }) { continue }
            let seen = Double(points.filter { s.visible($0.x, $0.z) }.count) / Double(points.count)
            let ring = lane.klass == "ring" || out.klass == "ring" ? RING_COST : 0
            let score = seen - ring - jsHypot(node.x, node.z) * 1e-4
            if best == nil || score > best!.score { var p = place; p.score = score; best = p }
        }
    }
    return best
}

/// uturnclip.js `straightReach`.
private func straightReach(_ net: RoadNet, _ lane: Lane, _ closed: (String) -> Bool) -> Double {
    var total = 0.0
    var at = lane
    for _ in 0..<4 {
        guard let turn = at.exits.compactMap({ net.turnById[$0] }).first(where: { $0.hand == "straight" }),
              let next = net.laneById[turn.outLane], !next.degenerate, next.klass == lane.klass, !closed(next.id) else { break }
        total += turn.length + next.length
        at = next
    }
    return total
}

/// uturnclip.js `pickStreet`: a straight two-way street of `klasses`, off the river, nothing in the
/// way along `run`, as much of it in view as there is; of its two lanes, the one running left to
/// right on screen. The overtake asks it for its own run and the ring too (`pickOvertakeStreet`).
func pickStreet(_ s: ClipSite, run: (from: Double, to: Double), klasses: [String] = ["side"]) -> ClipPlace? {
    let net = s.network
    let banks = riverBanks()
    let lanesOf = edgeLanes(net)
    let (from, to) = run
    var best: ClipPlace? = nil
    for lane in net.lanes {
        guard let pair = lanesOf[lane.edge], !lane.degenerate, klasses.contains(lane.klass), pair.count >= 2 else { continue }
        let t0 = lane.path.tangentAt(0)
        let t1 = lane.path.tangentAt(lane.length)
        if t0.x * t1.x + t0.z * t1.z < 0.9999 { continue }
        if t0.x * s.camRight.x + t0.z * s.camRight.z <= 0 { continue }
        guard let other = pair.first(where: { $0 !== lane }), !other.degenerate, !s.closed(lane.id), !s.closed(other.id) else { continue }
        if straightReach(net, lane, s.closed) < to - lane.length / 2 || straightReach(net, other, s.closed) < -from - other.length / 2 { continue }

        let mid = lane.path.at(lane.length / 2)
        let otherMid = other.path.at(other.length / 2)
        let centre = XZ(x: (mid.x + otherMid.x) / 2, z: (mid.z + otherMid.z) / 2)
        let forward = XZ(x: t0.x, z: t0.z)
        let right = XZ(x: -forward.z, z: forward.x)
        let offset = jsHypot(mid.x - centre.x, mid.z - centre.z)
        func at(_ along: Double, _ side: Double) -> XZ {
            XZ(x: centre.x + forward.x * along + right.x * side, z: centre.z + forward.z * along + right.z * side)
        }
        let ends = [at(from, 0), at(to, 0)]
        if let banks {
            if ends.contains(where: { $0.z > banks.z0 - 6 && $0.z < banks.z1 + 6 }) { continue }
            if (ends[0].z - banks.z0) * (ends[1].z - banks.z0) < 0 { continue }
        }
        let blocked = s.cars.contains { car in
            let dx = car.x - centre.x, dz = car.z - centre.z
            let along = dx * forward.x + dz * forward.z
            let side = dx * right.x + dz * right.z
            return along > from && along < to && abs(side) < CLEAR_LATERAL
        }
        if blocked { continue }
        var seen = 0, samples = 0
        var along = from + 3
        while along <= to - 3 {
            for side in [offset, -offset] {
                let p = at(along, side)
                samples += 1
                if s.visible(p.x, p.z) { seen += 1 }
            }
            along += 2
        }
        let score = Double(seen) / Double(samples) - jsHypot(centre.x, centre.z) * 1e-4
        if best == nil || score > best!.score { best = ClipPlace(centre: centre, forward: forward, right: right, offset: offset, score: score) }
    }
    return best
}

/// The picker each move films with (main.js `moves`).
func pickClipPlace(_ move: String, _ s: ClipSite, _ book: ReelBook, _ player: ReelPlayer) -> ClipPlace? {
    switch move {
    case "drift": return pickCorner(s, player)
    case "uturn": return pickStreet(s, run: book.straightRun("uturn"))
    case "overtake": return pickStreet(s, run: book.straightRun("overtake"), klasses: book.overtakeKlasses)
    default: return nil
    }
}

// MARK: - The framing

/// moveclip.js's measured frame. The drawn taxi is a lot more car than CAR_LEN: 4.1 long, 2.4 across
/// the mirrors and 3.1 to the top of the roof sign, and framing that by hand cut the roof off on the
/// spin, so the frame is the box swept over the whole loop, projected.
let BODY_HALF_W = 1.2
let BODY_TOP = 3.1
let CLIP_FRAME_MARGIN = 1.15
let CLIP_SEAM = 0.25

/// The clip camera's axes: three's `lookAt` from VIEW_DIR (the city camera never turns in play).
let CLIP_Z = simd_normalize(VIEW_DIR)
let CLIP_X = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), CLIP_Z))
let CLIP_Y = simd_cross(CLIP_Z, CLIP_X)

/// moveclip.js `frameRun`: the box the car (and the car being passed) sweeps over one loop, in the
/// clip camera's view space from `eye`, measured relative to the camera's track.
func frameRun(eye: SIMD3<Double>, _ place: ClipPlace, _ baseYaw: Double, _ player: ReelPlayer, halfLen: Double)
    -> (cx: Double, cy: Double, w: Double, h: Double) {
    var x0 = Double.infinity, x1 = -Double.infinity, y0 = Double.infinity, y1 = -Double.infinity
    func sweep(_ along: Double, _ lateral: Double, _ yaw: Double) {
        let c = onStreet(place, along, lateral)
        let fx = jsCos(yaw), fz = -jsSin(yaw)
        for a in [-halfLen, halfLen] {
            for b in [-BODY_HALF_W, BODY_HALF_W] {
                for y in [0, BODY_TOP] {
                    let d = SIMD3(c.x + fx * a - fz * b, y, c.z + fz * a + fx * b) - eye
                    let vx = simd_dot(d, CLIP_X), vy = simd_dot(d, CLIP_Y)
                    x0 = min(x0, vx); x1 = max(x1, vx); y0 = min(y0, vy); y1 = max(y1, vy)
                }
            }
        }
    }
    var t = 0.0
    while t <= player.loop {
        let p = player.at(t)
        let track = player.track(t)
        sweep(p.along - track, p.lateral, baseYaw + p.yaw)
        if let lead = player.lead(t) { sweep(lead.along - track, lead.lateral, baseYaw + lead.yaw) }
        t += 0.05
    }
    return ((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0)
}

// MARK: - The clip's clock

/// createMoveClip without its meshes: the loop's clock, the pose it lays on the road, the rubber and
/// the bursts it stamps (`layRubber`), the camera's track and the seam's fade.
final class MoveClipRun {
    let player: ReelPlayer
    let place: ClipPlace
    let baseYaw: Double
    let run: (cx: Double, cy: Double, w: Double, h: Double)
    /// The camera once centred on the run, before any track.
    let camBase: SIMD3<Double>
    private let book: ReelBook
    private(set) var t = 0.0
    private var stamped = -1
    /// The car where `pose` last laid it.
    private(set) var car = (x: 0.0, z: 0.0, yaw: 0.0)

    struct Stamps {
        var wrapped = false
        /// skids.add(x, z, yaw, strength)
        var skids: [(x: Double, z: Double, yaw: Double, strength: Double)] = []
        /// flames.burst(x, y, z, yaw)
        var bursts: [(x: Double, y: Double, z: Double, yaw: Double)] = []
    }

    init(player: ReelPlayer, place: ClipPlace, book: ReelBook) {
        self.player = player; self.place = place; self.book = book
        baseYaw = jsAtan2(-place.forward.z, place.forward.x)
        let aim = SIMD3(place.centre.x, 0, place.centre.z) + VIEW_DIR * CAMERA_DISTANCE
        run = frameRun(eye: aim, place, baseYaw, player, halfLen: book.tailBack)
        camBase = aim + CLIP_X * run.cx + CLIP_Y * run.cy
    }

    func restart() { t = 0; stamped = -1 }

    /// The reel's transform at the clock, laid on the road.
    func pose() -> ReelPose {
        let p = player.at(t)
        let at = onStreet(place, p.along, p.lateral)
        car = (at.x, at.z, baseYaw + p.yaw)
        return p
    }

    /// The car being passed, laid on the road: (x, z, yaw, brake).
    func lead() -> (x: Double, z: Double, yaw: Double, brake: Double)? {
        guard let l = player.lead(t) else { return nil }
        let at = onStreet(place, l.along, l.lateral)
        return (at.x, at.z, baseYaw + l.yaw, l.brake)
    }

    /// `update`'s clock: on a step, wrapping at the loop's end.
    func advance(_ dt: Double) -> Bool {
        t += dt
        if t >= player.loop { t -= player.loop; stamped = -1; return true }
        return false
    }

    /// `layRubber(upTo)`: the rubber the game laid on the take, stamped as main.js stamps it (the rear
    /// pair at its own hand-typed 1.2 back and 1.04 out, or all four), and the bursts out of the pipe.
    func layRubber() -> Stamps {
        let upTo = Int((t / player.reel.step).rounded(.down))
        var out = Stamps()
        for r in player.reel.rubber {
            let n = Int(r[0])
            if n <= stamped || n > upTo { continue }
            let at = onStreet(place, r[1] - player.alongShift, r[2])
            let y = baseYaw + r[3]
            let kind = Int(r[4])
            if kind == 3 { out.skids.append((at.x, at.z, y, r.count > 5 ? r[5] : 1)); continue }
            let fx = jsCos(y), fz = -jsSin(y)
            let rx = jsSin(y), rz = jsCos(y)
            for side in [-1.0, 1.0] {
                out.skids.append((at.x - fx * 1.2 + rx * side * 1.04, at.z - fz * 1.2 + rz * side * 1.04, y, 1))
                if kind == 2 {
                    out.skids.append((at.x + fx * book.frontFwd + rx * side * book.frontTrack,
                                      at.z + fz * book.frontFwd + rz * side * book.frontTrack, y, 1))
                }
            }
        }
        for b in player.reel.bursts {
            let n = Int(b[0])
            if n <= stamped || n > upTo { continue }
            let at = onStreet(place, b[1] - player.alongShift, b[2])
            let y = baseYaw + b[3]
            out.bursts.append((at.x - jsCos(y) * book.tailBack, book.tailHeight, at.z + jsSin(y) * book.tailBack, y))
        }
        stamped = upTo
        return out
    }

    /// The camera now: centred on the run, slid along the street by the track.
    var eye: SIMD3<Double> {
        let track = player.track(t)
        return SIMD3(camBase.x + place.forward.x * track, camBase.y, camBase.z + place.forward.z * track)
    }

    /// The loop's seam is a fade, not a car popping in.
    var alpha: Double { min(1, t / CLIP_SEAM, (player.loop - t) / CLIP_SEAM) }

    /// Pixels per world unit that fit the run in a card this size, with the margin to spare.
    func ppu(cardW: Double, cardH: Double) -> Double {
        min(cardW / (run.w * CLIP_FRAME_MARGIN), cardH / (run.h * CLIP_FRAME_MARGIN))
    }

    /// Where the taxi's roof is in the card (`taxiAt`): the point main.js pops combo words off in play,
    /// 1.4 up, as fractions of the card's width and height.
    func roof(cardW: Double, cardH: Double) -> (x: Double, y: Double) {
        let ppu = ppu(cardW: cardW, cardH: cardH)
        let d = SIMD3(car.x, 1.4, car.z) - eye
        let nx = simd_dot(d, CLIP_X) / (cardW / 2 / ppu), ny = simd_dot(d, CLIP_Y) / (cardH / 2 / ppu)
        return ((nx + 1) / 2, (1 - ny) / 2)
    }

    /// The view matrix of the camera now (three's `lookAt`, as Camera.swift builds it).
    var viewMatrix: simd_float4x4 { clipViewMatrix(eye) }
}

/// The clip camera's view matrix from `p` (three's `lookAt` down VIEW_DIR, as Camera.swift builds it).
func clipViewMatrix(_ p: SIMD3<Double>) -> simd_float4x4 {
        let x = CLIP_X, y = CLIP_Y, z = CLIP_Z
        return simd_float4x4(columns: (
            SIMD4(Float(x.x), Float(y.x), Float(z.x), 0),
            SIMD4(Float(x.y), Float(y.y), Float(z.y), 0),
            SIMD4(Float(x.z), Float(y.z), Float(z.z), 0),
            SIMD4(Float(-simd_dot(x, p)), Float(-simd_dot(y, p)), Float(-simd_dot(z, p)), 1)))
}
