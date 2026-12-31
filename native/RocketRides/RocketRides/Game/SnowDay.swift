import Foundation
import simd

// What the snow (Story's Sunday, days.js `snow: true`) and the holidays (December and January,
// Game/Holiday.swift) draw over the weather WeatherGlue already runs: the city the run stands in,
// the skaters on the frozen pond, the snowplow and the holiday lights.
//
// The city: the kit holds three besides the bake's, each a hidden top-level group (tools/kit.mjs
// `cityVariants`) of the meshes it builds differently. `snowday` (snow and the holidays): the props
// (the fir where the statue stood, the crowns green rather than autumn's, the rink's boards), the
// canopy fuzz over those crowns, the buildings (their colours) and the rink's ice in place of the
// pond's water. `holiday` (a dry holiday): the fir, the rink and its ice, autumn's crowns.
// `snowonly` (a Snow Day outside the season): green crowns and the buildings' colours, the statue
// and the pond as they are. The holiday lights are the same in both holiday cities and sit once
// under `holiday-dressing`. Showing the group is half the swap; the other half is the renderer
// leaving out the bake's draws it replaces (`cityVariants[name].hides`, `WeatherInputs.cityVariant`).
//
// The skaters are Game/Rink.swift (traced); the plow is Game/Plow.swift (traced), driven here as a
// traffic guest the way Game/Garbage.swift drives the garbage truck; the twinkle and the star are
// Game/HolidayLights.swift, whose numbers WeatherGlue's look carries.
//
// No `Game` in here, so the story trace builds it with the rest of Game/.

final class SnowDay: TapedGuest {
    /// main.js L1286: at the holidays only (`frozenPond`), whatever the weather.
    let rink: Rink?
    private let rinkRig: T3Rig?
    /// main.js L2827 `createPlow`: wherever there is snow to clear (a Snow Day, or an Arcade run's
    /// weather), nil without.
    let plow: Plow?
    /// The plow's own `createDust` (seeded `runSeed + 361`), drawn as the kit's `plow-spray`.
    let spray: Dust?
    private let sprayTint: V3
    private var truck: Car?
    /// main.js `holiday` (Game/Holiday.swift), and the kit's city this run stands in.
    private let holiday: Bool
    private let variant: String?

    // The kit's nodes: each of the other cities' groups, and the holiday lights' own.
    private let cities: [(name: String, node: KitNode)]
    private let dressing: KitNode?
    private let plowGroup: KitNode?, plowShell: KitNode?, plowBeacon: KitNode?
    private let plowWheels: [KitNode], plowFaders: [KitNode]
    private let sprayNode: KitNode?
    private let bulbs: [KitNode]
    private let star: KitNode?
    /// The star's pose at rest: it stands on the fir's trunk line, so its (x, z) is the sway's anchor
    /// (holidaylights.js `star.userData.rest`, `.anchor`).
    private let starRest: SIMD3<Float>?
    private var rigPosition = SIMD3<Double>(0, 0, 0)
    private var rigQuaternion = SIMD4<Double>(0, 0, 0, 1)
    private var wheelAngle = 0.0
    /// `rig.shell.visible`: the plow's own flag, except that `wreck()` hides it on the spot and the
    /// plow's flag only follows a frame on (kept here so the replay's tape can write it).
    private var shellShown = false
    private let kit: Kit?

    /// `plowSpray` and `wreckSmoke` are ambient.json's palette (`PALETTE.plowSpray`; the dust pool's
    /// own smoke tint). `pond` and `waterY` are Data/people.json's pond and `POND_WATER_Y`.
    init(kit: Kit?, weather: WeatherGlue, runSeed: Int, traffic: Traffic, watch: TaxiWatch?,
         pond: PondPlan?, waterY: Double, plowSpray: V3, wreckSmoke: V3, blocked: @escaping () -> Bool) {
        holiday = weather.holiday
        variant = Holiday.cityVariant(holiday: weather.holiday, snowDay: weather.snowDay)
        sprayTint = plowSpray
        self.kit = kit
        cities = ["snowday", "holiday", "snowonly"].compactMap { name in kit?.node(name).map { (name, $0) } }
        dressing = kit?.node("holiday-dressing")
        let group = kit?.node("snowplow")
        plowGroup = group
        func part(_ name: String) -> KitNode? { group.flatMap { kit?.node(name, under: $0) } }
        plowShell = part("snowplow-shell")
        plowBeacon = part("snowplow-beacon")
        plowWheels = (0..<2).compactMap { part("snowplow-wheel-\($0)") }
        // geometry/plow.js `faders`: the alphaHash materials the dissolve writes (body, blade, wheels).
        plowFaders = ["snowplow-body", "snowplow-blade", "snowplow-wheel-0", "snowplow-wheel-1"].compactMap(part)
        sprayNode = kit?.node("plow-spray")
        let lights = kit?.node("holiday-lights")
        bulbs = (0..<2).compactMap { k in lights.flatMap { kit?.node("holiday-bulbs-\(k)", under: $0) } }
        star = lights.flatMap { kit?.node("holiday-star", under: $0) }
        starRest = star?.position

        if holiday, let pond, pond.shape == "rink", let hx = pond.hx, let hz = pond.hz, let rc = pond.rc, let bank = pond.bank {
            let r = Rink(rng: Rng(runSeed + 353), pondX: pond.x, pondZ: pond.z,
                         ice: rinkSurface(hx: hx, hz: hz, rc: rc, bank: bank), waterY: waterY, watch: watch)
            rink = r
            if let kit {
                let rig = T3Rig(kit: kit)
                let missing = r.bind(rig)
                if !missing.isEmpty { print("[native] rink: the kit lacks \(missing.prefix(6)): re-bake it") }
                rinkRig = rig
            } else {
                rinkRig = nil
            }
        } else {
            rink = nil; rinkRig = nil
            // Skaters cloned while the pond was ice (the Xmas mode row, `Game.turnHoliday`).
            kit?.node("rink-skaters")?.visible = false
        }

        if let snow = weather.snow {
            let p = Plow(rng: Rng(runSeed + 359), snow: snow, blocked: { blocked() || weather.plowCoverTooThin() })
            let d = Dust(rng: Rng(runSeed + 361), wreckSmoke: wreckSmoke)
            spray = d
            plow = p
            // `cityNetwork().nodes.filter((n) => n.gi != null)`: RoadNet loads a null as -1.
            let nodes = traffic.net.nodes.filter { $0.gi >= 0 }
            p.nodes = nodes.map { XZ(x: $0.x, z: $0.z) }
            // game/plow.js `cost`: the service lanes, a side street at twice the price.
            let cost = RouteCost.custom { lane in serviceLaneCost(lane) * (lane.klass == "side" ? PLOW_SIDE_COST : 1) }
            p.routeTo = { [unowned self] _, k in
                guard let car = self.truck else { return false }
                guard let route = findRoute(planOrigin(car), (nodes[k].gi, nodes[k].gj), cost), !route.isEmpty else { return false }
                car.route = route
                car.routeConsumed = false
                return true
            }
            p.enterGuest = { [unowned self] in
                let taxi = traffic.taxi
                guard let car = traffic.enterGuest(near: XZ(x: taxi.x, z: taxi.z)) else { return nil }
                traffic.wearSkin(car, { [unowned self] pos, quat, c in
                    self.rigPosition = pos; self.rigQuaternion = quat; self.wheelAngle = c.wheelAngle
                }, self.tapeRoot)
                car.guestWreck = { [unowned self] in self.wreck() }
                self.lastWreck = nil     // one group: a new truck takes it back from a wreck still lying (a crush)
                car.route = []
                self.truck = car
                self.rigPosition = SIMD3(car.x, 0, car.z)
                return car
            }
            p.retireGuest = { [unowned self] _ in
                traffic.retireGuest(self.truck)
                self.truck = nil
            }
            p.addSpray = { [unowned d] puff in
                d.add(puff.x, puff.z, puff.yaw, puff.scale, 0.25, tint: plowSpray, y: PLOW_SPRAY_Y, drift: puff.drift,
                      opacity: 1, startSize: PLOW_SPRAY_START)
            }
        } else {
            plow = nil; spray = nil
        }
    }

    /// `guestWreck`: the web clones the shell for the crash to keep and hides the live one; the app
    /// draws the clone with the live group (Game/GuestWreck.swift), the beacon dark.
    private func wreck() -> GarbageWreck {
        let shell = GarbageWreck(rigPosition, rigQuaternion)
        plowShell?.visible = false
        shellShown = false
        lastWreck = shell
        return shell
    }
    private(set) var lastWreck: GarbageWreck? = nil
    private lazy var painter = GuestWreckPainter(kit: kit, group: plowGroup, shell: plowShell, hidden: plowBeacon.map { [$0] } ?? [])

    /// The replay's tape over the plow's group: the group, the shell, the wheels' steer and the
    /// beacon (Game/GuestWreck.swift).
    var tapeRoot: AnyObject { plowGroup ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = [
        .pose({ [unowned self] in rigPosition }, { [unowned self] in rigPosition = $0 },
              { [unowned self] in rigQuaternion }, { [unowned self] in rigQuaternion = $0 }),
        .shown({ [unowned self] in shellShown }, { [unowned self] in shellShown = $0 }),
        .turn(1, { [unowned self] in wheelAngle }, { [unowned self] in wheelAngle = $0 }),
        .shown({ [unowned self] in plow?.beaconVisible ?? false }, { [unowned self] in plow?.beaconVisible = $0 }),
    ]

    /// The rink after the hoopers (main.js L9422); the plow after the garbage truck (L9716).
    func updatePeople(_ dt: Double) { rink?.update(dt) }

    /// `-plow 1` (a stills aid, docs/native.md): the plow brought on at the first chance, as the
    /// web's `__taxi.plow.spawn()` from the console, its place printed for `-close`.
    static var spawnAid: Bool { UserDefaults.standard.bool(forKey: "plow") }
    private var aidSaid = false

    func updatePlow(_ dt: Double) {
        if SnowDay.spawnAid, let plow, plow.truck == nil, !aidSaid, plow.spawn(), let t = truck {
            print("[native] plow: truck at \(String(format: "%.1f, %.1f", t.x, t.z))")
            aidSaid = true
        }
        spray?.update(dt)            // `spray?.update(dt)`, the first thing `plow.update` does
        plow?.update(dt)
        if plow?.truck == nil { truck = nil }   // wrecked: the plow has let go of it
        if let plow, truck != nil || !plow.shellVisible { shellShown = plow.shellVisible }
    }

    /// The plow back to waiting (RunFlow `.plowReset`, main.js L8850).
    func reset() { plow?.reset() }

    /// The kit's nodes for this frame. `look` carries the twinkle and the star; `sway` shakes the star
    /// with the fir (holidaylights.js `update`: the bulbs ride it in the shader, Render/Renderer.swift).
    func pose(look: LookState, sway: TreeSway?) {
        for c in cities { c.node.visible = c.name == variant }
        dressing?.visible = holiday
        rinkRig?.write()
        for (k, node) in bulbs.enumerated() {
            let s = Float(k == 0 ? look.holidayTint.x : look.holidayTint.y)
            node.tint = SIMD3(s, s, s)
        }
        star?.setEuler(0, look.holidayStarYaw, 0)
        if let star, let rest = starRest {
            let off = sway?.offsetAt(Double(rest.x), Double(rest.z), Double(rest.y)) ?? .zero
            star.position = rest + SIMD3<Float>(Float(off.x), Float(off.y), Float(off.z))
        }
        if let plow {
            plowGroup?.streetSet(position: rigPosition)
            plowGroup?.streetSet(quaternion: rigQuaternion)
            plowShell?.visible = shellShown
            for wheel in plowWheels { wheel.setEuler(0, wheelAngle, 0) }
            plowBeacon?.visible = plow.beaconVisible
            // alphaHash on the web (a dissolve, not a blend): the node's opacity, dissolved.
            for part in plowFaders { part.dissolve = true; part.opacity = Float(plow.state.fade) }
            sprayNode?.visible = true
            painter?.pose(lastWreck)
        }
    }

    /// The spray's pool under its own name: the taxi's `dust` is the other `createDust` (GameFx).
    func instances() -> [String: InstanceSet] {
        guard let spray, let set = spray.instances()[Dust.poolName] else { return [:] }
        return ["plow-spray": set]
    }
}

/// The plow's truck is a traffic guest (`traffic.enterGuest`).
extension Car: PlowTruck {
    var hasRoute: Bool { !route.isEmpty }
}

/// game/plow.js `SPRAY_Y`, `SPRAY_START` (Game/Plow.swift keeps its own private copies, traced).
private let PLOW_SPRAY_Y = 0.45
private let PLOW_SPRAY_START = 0.9
