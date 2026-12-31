import Foundation
import simd

// main.js's New Move clip glue (L8618-8686): `clipSite`, `filmMove` and the three `moves[].makeClip`,
// over Game. The clip itself is Game/MoveClip.swift and Game/MoveClipFilm.swift; App.swift draws it
// into the card's layer (UI/NewMoveView.swift `ClipLayerView`) while `clips.film` is set.

/// What the clips keep between cards: the reels, the stand-in, and the clip filming now.
final class MoveClips {
    /// Data/reels.json (`node tools/cliptrace.mjs --reels`). Nil without one: the cards go up without
    /// their clips, as the web's do when nowhere can be filmed.
    lazy var book: ReelBook? = {
        guard let url = Bundle.main.url(forResource: "reels", withExtension: "json") else {
            print("[native] clips: no Data/reels.json (node tools/cliptrace.mjs --reels): the New Move cards show keys only")
            return nil
        }
        do { return try ReelBook.load(url) } catch { print("[native] clips: \(error)"); return nil }
    }()
    /// The stand-in: a clone of the kit's taxi, made on the first card.
    var standin: TaxiMesh?
    /// The clip on the card now.
    private(set) var film: ClipFilm?
    fileprivate func set(_ f: ClipFilm?) { film = f }
}

/// UI/NewMoveView.swift's print: `.nm-clip` at 284 wide, 16:9 (index.html).
let CLIP_CARD = (w: 284.0, h: 159.75)

extension Game {
    /// main.js `moves[key].makeClip`: `filmMove(pick, make)`. A street with a car parked on it is
    /// passed over; when nothing is clear it picks again with the cars ignored and films with the
    /// traffic out of shot, put back when the card closes.
    func makeMoveClip(_ key: String) -> () -> MoveClip? {
        { [unowned self] in self.filmMove(key) }
    }

    /// main.js `repairCard.makeClip`: the depot's visit filmed on the player's own depot
    /// (Game/RepairClip.swift), the player's taxi and the traffic out of shot.
    func makeRepairClip() -> MoveClip? {
        guard let kit, let site = garageSite, let fx, let garage = fx.garage, let lane = net.lanes.first,
              let run = RepairClipRun(site: site) else { return nil }
        if clips.standin == nil, let taxi = kit.node("taxi") {
            clips.standin = TaxiMesh(kit: kit, group: kit.clone(taxi))
        }
        guard let standin = clips.standin else { return nil }
        kitRestore(kit, standin.group)
        standin.wear(taxiFit)
        let crashFx = CrashFx(
            dustAdd: { x, z, yaw, scale, spread, tint, y, drift in fx.dust.add(x, z, yaw, scale, spread, tint: tint, y: y, drift: drift ?? 1) },
            sparksBurst: { x, y, z, yaw, count, speed, reach, lift in
                fx.sparks.burst(x, y, z, yaw, count, speed, reach: reach ?? 1, lift: lift ?? 1) })
        let film = RepairClipFilm(clip: run, card: CLIP_CARD, standin: standin, kit: kit, lane: lane,
                                  setDoor: { garage.setDoor($0) }, workshop: fx.repairFx, fx: crashFx,
                                  tick: { dt in fx.dust.update(dt); fx.sparks.update(dt) })
        film.onDispose = { [unowned self] in self.clips.set(nil) }
        clips.set(film)
        print("[clips] repair at the depot (\(site.frontX), \(site.doorZ)), loop \(run.script.loop) s")
        return film
    }

    /// main.js `repairCard`: the depot's tip card, keys none, the clip the visit.
    func repairCard() -> MoveCard {
        MoveCard(key: "repair", def: NewMove.REPAIR, seen: SeenFlag(key: NewMove.REPAIR.seenKey), clipKeys: { _ in [:] },
                 makeClip: { [unowned self] in self.makeRepairClip() })
    }

    private func filmMove(_ key: String) -> MoveClip? {
        guard let kit, let palette = fx?.ambient, let book = clips.book, let player = book.player(key) else { return nil }
        // `clipSite`: the cars where they stand (the world is frozen under the card), the sightline
        // past the buildings, the roadworks' closed lanes.
        var site = ClipSite(network: net, cars: traffic.cars.map { XZ(x: $0.x, z: $0.z) },
                            visible: { Sightline.sightlineClear($0, 0.4, $1) }, closed: { isLaneClosed($0) })
        var hides = false
        var at = pickClipPlace(key, site, book, player)
        if at == nil {
            site.cars = []
            at = pickClipPlace(key, site, book, player)
            hides = at != nil
        }
        guard let at else { return nil }
        if clips.standin == nil, let taxi = kit.node("taxi") {
            clips.standin = TaxiMesh(kit: kit, group: kit.clone(taxi))
        }
        guard let standin = clips.standin else { return nil }
        kitRestore(kit, standin.group)
        standin.wear(taxiFit)
        let film = MoveClipFilm(clip: MoveClipRun(player: player, place: at, book: book), card: CLIP_CARD,
                                hidesTraffic: hides, standin: standin, palette: palette)
        film.onDispose = { [unowned self] in self.clips.set(nil) }
        clips.set(film)
        print("[clips] \(key) at (\(at.centre.x), \(at.centre.z)) facing (\(at.forward.x), \(at.forward.z))\(hides ? ", traffic out of shot" : "")")
        return film
    }

    /// `Game.pose`'s part: the stand-in and its flame, after everything else that poses the kit; and
    /// the player's taxi out of shot with the traffic (`trafficMeshes`).
    func poseClip(_ kit: Kit) {
        guard let film = clips.film else { return }
        film.pose(kit: kit)
        if film.hidesTraffic { kit.node("taxi")?.visible = false }
    }

    /// `Game.vehicles`'s part: the clip's bursts after the game's own, in the one `flames` mesh; the
    /// traffic emptied when it films without it.
    func clipVehicles(_ out: inout [String: InstanceSet]) {
        guard let film = clips.film else { return }
        if film.hidesTraffic {
            for name in traffic.vehicleInstances(rig: rig).keys { out[name]?.count = 0 }
        }
        // The car being passed (the overtake's): moveclip.js builds it the way the fleet's wreck shells
        // are, the body (rear wheels baked in) and the front pair in one paint, `carBody[1]`. Here it
        // is one more instance on the end of the traffic's own body and wheel pools.
        if let lead = film.leadCar(), rig.carBody.count > 1 {
            let paint = rig.carBody[1]
            let m = compose(SIMD3(lead.x, ROAD_Y, lead.z), axisAngle(SIMD3(0, 1, 0), lead.yaw), SIMD3(repeating: CAR_SCALE))
            func append(_ name: String, _ m: M4) {
                var set = out[name] ?? InstanceSet()
                set.matrices = Array(set.matrices.prefix(set.count * 16))
                if set.colors.count < set.count * 3 { set.colors += [Float](repeating: 1, count: set.count * 3 - set.colors.count) }
                set.colors = Array(set.colors.prefix(set.count * 3))
                if !set.alphas.isEmpty { set.alphas = Array(set.alphas.prefix(set.count)) + [1] }
                set.put(set.count, m)
                set.paint(set.count, paint)
                set.count += 1
                out[name] = set
            }
            append(Mesh.cars.name, m)
            for anchor in rig.front { append(Mesh.carWheels.name, multiply(m, compose(anchor, identityQ, SIMD3(1, 1, 1)))) }
        }
        for (name, set) in film.instances() {
            guard var mine = out[name] else { out[name] = set; continue }
            mine.matrices = Array(mine.matrices.prefix(mine.count * 16)) + set.matrices
            if !mine.alphas.isEmpty || !set.alphas.isEmpty {
                mine.alphas = (mine.alphas.isEmpty ? [Float](repeating: 1, count: mine.count) : Array(mine.alphas.prefix(mine.count)))
                    + (set.alphas.isEmpty ? [Float](repeating: 1, count: set.count) : set.alphas)
            }
            mine.colors = []
            mine.count += set.count
            out[name] = mine
        }
    }

    /// `Game.geometries`'s part: the clip's rubber appended to the city's, in the one `skid-marks` mesh.
    func clipGeometries(_ out: inout [String: DynamicGeometry]) {
        guard let film = clips.film else { return }
        for (name, g) in film.rubber() {
            guard var mine = out[name] else { out[name] = g; continue }
            let base = UInt32(mine.positions.count / 3)
            mine.positions += g.positions
            mine.colors += g.colors
            mine.alphas += g.alphas
            mine.normals = []
            mine.indices += g.indices.map { $0 + base }
            out[name] = mine
        }
    }
}

/// `-newmove <drift|uturn|overtake|repair>[,t]`: a stills aid, the web's `__taxi.newMove.open(name)` (and
/// `seek(t)`): that move's card opened three seconds into the app, whatever the gates say, its clip
/// held at `t` seconds when one is given. A frame counter rather than the run's clock, so it works
/// under the title as well as in a run.
enum ClipStillsAid {
    private static var frames = 0
    private static var done = false
    static func step(_ game: Game) {
        guard !done, let arg = UserDefaults.standard.string(forKey: "newmove") else { return }
        frames += 1
        if frames < 180 { return }
        done = true
        let parts = arg.split(separator: ",")
        let key = String(parts[0])
        guard let nm = game.newMove,
              let card = key == "repair" ? game.repairCard() : MoveKeys.cards(makeClip: game.makeMoveClip).first(where: { $0.key == key })
        else { return }
        nm.open(card)
        if parts.count > 1, let t = Double(parts[1]), let film = game.clips.film {
            film.update(t)
            film.held = true
        }
    }
}
