import Foundation
import simd

// game/garageroom.js: a visit to the garage. The taxi up on the lift inside, what each part does as it goes
// on, the money, and the way out. The room itself is the kit's `garage-room` (geometry/garageroom.js), which
// hangs over the island at `UP`, and a frame in here is a frame of the game through another camera under
// another light (`shot`, which Render/Renderer.swift reads).
//
// It is the player's own taxi: its pose is written where the traffic's goes, so everything that hangs off
// the car follows, and a part is tried on through the same rig the street uses. The menu is a `GarageMenu`,
// which this calls and is called by, as the web's room and its cards.
//
// Every animation is a function of the seconds since it began (`TRY`), as on the web, so one can be cut
// short anywhere. The menu is the web's deck of cards (GarageDeck.swift); its paper invoice
// (`?garageui=bill`) is not here.

/// A card of the menu: `billRows` in game/garagebill.js.
struct GarageRow: Equatable {
    var id: String, name: String, does: [String]
    /// Nil once there is nothing to pay: bought, or a repair with nothing wrong.
    var price: Double?
    var sold = false
    /// What buying it takes off the car, in red.
    var warn: String?
}
/// What the menu shows. `roll` is what the pack costs, nil with none to open.
struct GarageSheet: Equatable {
    var rows: [GarageRow] = []
    var cash = 0.0
    var roll: Double?
    var paid = false
}
/// The hand of cards. It calls the room back: `wear`, `pay`, `reroll`, `leave`, `drag`.
protocol GarageMenu: AnyObject {
    /// What has to fit in the space it leaves, in world units across and up, and the height of its middle.
    var frame: (wide: Double, tall: Double, y: Double) { get }
    func open(_ isOpen: Bool)
    func away(_ gone: Bool)
    /// The part of a `w` x `h` screen it leaves the taxi.
    func place(_ w: Double, _ h: Double) -> (x: Double, y: Double, w: Double, h: Double)
    func draw(_ sheet: GarageSheet)
    func spend(_ from: Double, _ to: Double)
    /// There is a finger on it.
    var held: Bool { get }
    /// The page about what was just bought is over the hand, and `tapped` once it is read. Nil takes it down.
    func cover(_ part: String?, _ tapped: @escaping () -> Void)
    /// Every frame of the room.
    func tick(_ dt: Double)
}

/// The room's camera and light, for the renderer.
struct GarageShot {
    var view = matrix_identity_float4x4
    var halfHeight: Float = 1
    /// How deep it sees: the city is never inside it.
    var near: Float = 1, far: Float = 125
    /// The way to the lamp and its light, and the fill from over and under in place of the day's.
    var sun = SIMD3<Float>(0, 1, 0), sunColor = SIMD3<Float>(repeating: 1), sky = SIMD3<Float>(repeating: 1), ground = SIMD3<Float>(repeating: 1)
    /// How far off the taxi stands, how far either side of it is sharp, where the blur is whole, and its size
    /// as a share of the screen's short side (`FOCUS`).
    var focus: (at: Float, sharp: Float, soft: Float, size: Float) = (60, 2.1, 6.2, 0.013)
    /// The middle of what the shadows are drawn for, and how far out from it (`SHADOW_HALF`).
    var middle = SIMD3<Float>(0, 0, 0), reach: Float = 8.5
    /// The bloom in here, in place of the street's (`BLOOM`): how much of it reaches the frame, and how far it spreads.
    var bloom: (strength: Float, reach: Float) = (0.15, 0.85)
}

func garageRows(_ visit: ShopVisit, sold: [String]) -> [GarageRow] {
    ([REPAIR_ID] + visit.offer.ids).map { id in
        let part = id == REPAIR_ID ? nil : partOf(id)
        let list = part != nil ? partPrice(id) : repairPrice(visit.health)
        let has = part != nil && (visit.parts[id] ?? 0) > 0
        let price: Double? = has || list == 0 ? nil : visit.flat ?? list
        // One that wears out only covers what is there, which comes back (`TaxiParts.wearOut`).
        let old = price == nil || part == nil || wearsOut(id) ? nil : replaces(visit.parts, id)
        return GarageRow(id: id, name: part?.name ?? "Repairs", does: part?.does ?? [visit.health < 1 ? "Good as new" : "Not a scratch on it"], price: price,
                         sold: sold.contains(id), warn: old.map { "Replaces \(partOf($0)?.short ?? $0)" })
    }
}

/// `createPuffs`: the chameleon's paint mist (smoke in here is the street's own). Round puffs that swell and shrink away to nothing, solid the whole time.
struct GaragePuffs {
    static let poolName = "garage-room-puffs"
    private struct Puff { var t = 0.0, life = 0.0, size = 0.0, p = V3(0, 0, 0), v = V3(0, 0, 0) }
    private var live: [Puff]
    private(set) var set = InstanceSet()
    private var next = 0
    init(_ count: Int) {
        live = Array(repeating: Puff(), count: count)
        set.count = count
        update(0)
    }
    /// At (x, y, z) in the room.
    mutating func add(_ x: Double, _ y: Double, _ z: Double, _ size: Double, _ tint: V3, _ life: Double, _ rand: () -> Double) {
        guard !live.isEmpty else { return }
        let far = jsHypot(x, z) == 0 ? 1 : jsHypot(x, z), out = 0.5
        var o = Puff()
        o.life = life * (0.8 + 0.4 * rand())
        o.size = size * (0.75 + 0.5 * rand())
        o.p = V3(x, y, z)
        // Outward from the lift, and up.
        let vx = (x / far) * out + (rand() - 0.5) * 0.5
        let vy = 0.5 + rand() * 0.6
        o.v = V3(vx, vy, (z / far) * out + (rand() - 0.5) * 0.5)
        live[next] = o
        set.paint(next, tint)
        next = (next + 1) % live.count
    }
    mutating func update(_ dt: Double) {
        for i in live.indices {
            if live[i].t >= live[i].life && live[i].life > 0 { live[i].life = 0 }
            live[i].t += dt
            let o = live[i]
            let u = o.life > 0 ? min(1, o.t / o.life) : 1
            live[i].p += o.v * dt
            live[i].v *= exp(-1.6 * dt)
            // Up fast, then away.
            let s = u >= 1 ? 0 : o.size * min(1, u / 0.18) * (1 - pow(max(0, (u - 0.3) / 0.7), 1.7))
            set.put(i, compose(live[i].p, identityQ, V3(repeating: s)))
        }
    }
}

final class GarageRoom {
    /// How far over the city the floor is.
    static let UP = 220.0
    private static let STANDOFF = 60.0
    /// geometry/garageroom.js `ROOM_VIEW`.
    private static let VIEW = v3Normalize(V3(0.483, 0.2588, 0.8365))
    private static let SUN_FROM = v3Normalize(V3(0.42, 1.25, 0.4))
    private static let SUN_POWER = 4.4, FILL_POWER = 1.3
    /// How bright the sign's light on the walls and the daylight at the door are (`GLOW`).
    private static let SIGN = 0.8, DOOR = 0.6
    private static let REST = -0.42, LOW = 0.3, HIGH = 1.5
    /// Which way to turn the car to see each part.
    private static let ANGLE = ["bar": -0.55, "engine": -0.45, "tyres": 0.12, "monster": -0.5, "glove": -0.8, "magnet": 2.5,
                                "oil": 2.4, "eject": 2.5, "spoiler": 2.5, "jet": 2.5, "goose": -0.4, "disco": 2.5, "skis": 2.5, "siren": -0.6, "paint": 2.4, "sombrero": -0.4, "beanie": -0.4, "cowboy": -0.6, "dog": -0.6, "mohawk": 0.35, "fez": 2.2, "burger": -0.4, "life": -0.4]
    /// Seconds each part takes to go on.
    private static let TRY = ["bar": 0.95, "engine": 1.7, "tyres": 1.15, "monster": 1.15, "cham": 1.5, REPAIR_ID: RepairStorm.TIME]
    private static let DROP = 0.95, FALL = 0.32, PAID_FOR = 1.2, IDLE_AFTER = 2.6
    /// palette.js `GARAGE_ROOM`.
    private static let FILL = CM.color(0xF3B67C), BOUNCE = CM.color(0xB5BBA5)
    /// How long after the stamp a page about what was bought comes up: a look at it on the taxi first.
    private static let LESSON_AFTER = 1.0
    /// Seconds after paying that the first card lands on the car, and between one and the next (`LANDS`).
    static let LANDS = (first: 0.2, each: 0.23)
    private static let LAMP = CM.color(0xFFE3B3)
    /// The taxi's own yellow, and what a chameleon smears into (palette.js `whirlCham`).
    private static let YELLOW = CM.color(0xF5C130), CHAM = CM.color(0x8A3DF0)
    private static let MIST = [0x7D5CFF, 0x38C6FF, 0x5BE3A1, 0xFF6FC2].map { CM.color($0) }

    /// What the room does to the rest of the game.
    struct Hooks {
        /// Try these parts on: on the drawn taxi, and into nothing it drives by.
        var wear: ([String: Int]) -> Void
        /// How the dog's ears and tongue hang, while it is on.
        var dog: (DogPose) -> Void
        /// How the mohawk's hair stands, while it is on.
        var mohawk: ([SpikeBend]) -> Void
        /// How the fez's tassel hangs, while it is on.
        var fez: (TasselPose) -> Void
        /// How the sombrero's balls swing, while it is on.
        var bobbles: ([Double]) -> Void
        /// `damage.preview`: show the car mended, or as it really is again.
        var mended: (Bool) -> Void
        /// Put the taxi here (its foot and its turn), or nil: back where it was.
        var place: ((position: V3, quaternion: Q4)?) -> Void
        /// `sparks.burst`, at a world point.
        var sparks: (V3, _ yaw: Double, _ count: Int, _ speed: Double, _ tint: V3?) -> Void
        /// `dust.add`: one puff of the street's dust, at a world point.
        var puff: (V3, _ yaw: Double, _ scale: Double) -> Void
        /// `dust.burst`, a small ring of it round a world point.
        var ring: (V3) -> Void
        /// `damage.smoke`: what comes off the hood of a car with this much health standing here.
        var smoke: (_ dt: Double, _ health: Double, _ foot: V3, _ yaw: Double) -> Void
        /// `damage.flash`, every frame: the red pulse of a car near its end, which the stopped sim would freeze.
        var flash: (_ dt: Double) -> Void
        /// Every frame: the sparks and the dust, and the side pipes' flame while `on`.
        var flames: (_ dt: Double, LocoFlameCar, _ on: Bool) -> Void
        /// `testJet` and `testMagnet`: the rocket's fire while `lit`, and the arc `zapped` seconds after it was switched on, -1 for none.
        var test: (_ dt: Double, _ lit: Bool, _ zapped: Double) -> Void
        /// The star off the fender, seen from this way (`glint.fire`), and every frame of it with the taxi's matrix.
        var shine: (_ towards: V3, _ facing: Q4) -> Void
        var glint: (_ dt: Double, _ taxi: M4) -> Void
        /// Fade to black, then this.
        var cut: (@escaping () -> Void) -> Void
        var viewport: () -> SIMD2<Double>
        var calm: () -> Bool = { false }
        var rand: () -> Double = { mathRandom() }
    }
    private let hooks: Hooks
    private let room: KitNode, lift: KitNode, ram: KitNode
    private let neon: KitNode?, wash: KitNode?, door: [KitNode]
    /// The node each part hangs by, and the wheels with their sides, the front pair first.
    private let parts: [String: KitNode]
    private let chromes: [(node: KitNode, side: Double)], monsters: [(node: KitNode, side: Double)]
    /// The set going on.
    private var wheels: [(node: KitNode, side: Double)] { act?.id == "monster" ? monsters : chromes }
    /// How far up on its wheels the car is drawn, on its way to `TaxiFit.ride`.
    private var ride = 0.0
    weak var menu: GarageMenu?

    private(set) var visit: ShopVisit?
    private var till: ShopTill?
    private var sold: [String] = []
    /// `haptic(name)`.
    var onFeel: (String) -> Void = { _ in }
    /// What is being tried on, in the order it went on, and when each part that was paid for lands on the car.
    private(set) var on: [String] = []
    private var lands: [Double] = []
    /// `wait`: the car is still turning to show where it goes, and it is not on yet.
    private struct Act { let id: String; var t = 0.0; let from: Double; var turn = 0.0, wait = false }
    /// A part only comes once the car has turned to within this many radians of the side it goes on.
    private static let FACING = 0.45
    private var act: Act?
    private var paid = 0.0, owed: (() -> Void)?
    private var clock = 0.0, idle = 0.0, revs = 0.0
    /// Seconds of the rocket's fire left, and since the magnet was switched on.
    private var burn = 0.0, zapped = -1.0
    /// Once it has landed, the rocket lights and the magnet is switched on: how long after, and how long the fire lasts.
    private static let LIT = (jet: 0.3, magnet: 0.26, burn: 0.6)
    private static let ZAP = colorHex(0x8FE3FF)
    private var leaving = false, dragging = false
    /// The parts just bought that have a page to show, once the cards have landed; and one is up.
    private var lessons: [String] = [], paging = false
    /// Seconds before it comes up.
    private var wait = 0.0
    /// How far a finger has turned it since the last frame, how fast a swipe runs down, and the most radians a second.
    private var pushed = 0.0
    private static let SPIN = (drag: 0.7, max: 24.0)
    private(set) var plate = (h: 0.0, v: 0.0, to: 0.0, spin: 0.0, spinV: 0.0, aim: nil as Double?)
    private(set) var body = (sus: 0.0, susV: 0.0, pitch: 0.0, pitchV: 0.0, air: 0.0, airV: 0.0)
    private(set) var puffs: GaragePuffs
    /// The repair's cloud. Nil from a kit baked before it: the taxi then whirls by itself.
    let storm: RepairStorm?
    /// Parts that wore out over the shift, coming off.
    let fall: PartFall
    private static let RUST = [0xA34F22, 0x4E2716].map { CM.color($0) }
    private var moved: [(node: KitNode, home: SIMD3<Float>)] = []
    private var power = 1.0
    private(set) var shot = GarageShot()

    /// Nil from a kit baked before the room: a visit is then the flat repair.
    init?(kit: Kit, taxi: KitNode, puffCount: Int = 90, hooks: Hooks) {
        guard let room = kit.node("garage-room"), let lift = kit.node("garage-room-lift"), let ram = kit.node("garage-room-ram") else { return nil }
        self.room = room; self.lift = lift; self.ram = ram
        self.hooks = hooks
        neon = kit.node("garage-room-neon")
        wash = kit.node("garage-room-neon-wash")
        door = ["garage-room-street", "garage-room-daylight"].compactMap { kit.node($0) }
        var hung: [String: KitNode] = [:]
        for (id, name) in [("bar", "taxi-part-bar"), ("engine", "taxi-part-motor"), ("glove", "taxi-part-glove"), ("magnet", "taxi-part-magnet"),
                           ("oil", "taxi-oil"), ("eject", "taxi-eject"), ("spoiler", "taxi-part-spoiler"), ("jet", "taxi-part-jet"), ("goose", "taxi-goose"), ("disco", "taxi-disco"), ("skis", "taxi-part-skis"), ("siren", "taxi-siren"), ("paint", "taxi-part-paint"), ("sombrero", "taxi-part-sombrero"),
                           ("beanie", "taxi-part-beanie"), ("cowboy", "taxi-part-cowboy"), ("dog", "taxi-part-dog"), ("mohawk", "taxi-part-mohawk"), ("fez", "taxi-part-fez"), ("burger", "taxi-part-burger"), ("life", "taxi-part-life")] {
            hung[id] = kit.node(name, under: taxi)
        }
        parts = hung
        func set(_ kind: String) -> [(node: KitNode, side: Double)] {
            [("front-right", 1.0), ("front-left", -1.0), ("rear-right", 1.0), ("rear-left", -1.0)].compactMap { name, side in
                kit.node("taxi-part-\(kind)-\(name)", under: taxi).map { ($0, side) }
            }
        }
        chromes = set("wheel")
        monsters = set("monster")
        puffs = GaragePuffs(puffCount)
        storm = RepairStorm(kit: kit, view: GarageRoom.VIEW, rand: hooks.rand)
        fall = PartFall(kit: kit, taxi: taxi, room: room)
        room.visible = false
        fall.rand = hooks.rand
        fall.onHit = { [unowned self] p, speed in
            for _ in 0..<Int(min(5, speed).rounded(.up)) {
                let x = p.x + (rand() - 0.5), z = p.z + (rand() - 0.5)
                self.hooks.puff(V3(x, GarageRoom.UP + 0.15, z), rand() * 7, 0.5)
            }
        }
        fall.onCrumb = { [unowned self] p in
            puffs.add(p.x, p.y, p.z, 0.11, GarageRoom.RUST[rand() < 0.5 ? 0 : 1], 0.6, self.hooks.rand)
        }
    }

    var isOpen: Bool { visit != nil }

    // MARK: The visit

    /// Open on a black screen.
    func open(_ who: ShopVisit, _ till: ShopTill) {
        guard visit == nil else { return }
        visit = who
        self.till = till
        sold = []
        on = []; lands = []; act = nil; owed = nil
        paid = 0; clock = 0; idle = 0; revs = 0; burn = 0; zapped = -1
        leaving = false; dragging = false
        lessons = []; paging = false
        plate = (GarageRoom.LOW, 0, GarageRoom.LOW, GarageRoom.REST, 0, nil)
        body = (0, 0, 0, 0, 0, 0)
        room.visible = true
        storm?.open(true)
        menu?.open(true)
        menu?.away(true)
        draw()
        aim()
        if !who.worn.isEmpty { hooks.wear(who.worn.reduce(who.parts, withPart)) }
        fall.load(who.worn)
        ride = who.worn.contains("monster") ? MONSTER.lift * TAXI_SCALE : 0
        pose()
    }
    /// The worn parts let go, and the car drops onto what they were covering.
    private func shed() {
        guard let visit else { return }
        let at = standing, high = ride
        fall.release(foot: at.position - V3(0, GarageRoom.UP, 0), turn: at.quaternion)
        hooks.wear(visit.parts)
        body.air += high
        ride = 0
        body.airV = min(body.airV, 0)
        bump(1.2)
        onFeel("fit")
    }
    /// The pages about what was just bought, one after another, and then `after`.
    private func teach(_ after: @escaping () -> Void = {}) {
        let part = lessons.removeFirst()
        paging = true
        dragging = false
        menu?.cover(part) { [weak self] in
            guard let self, paging else { return }
            paging = false
            idle = 0
            if lessons.isEmpty { after() } else { teach(after) }
        }
    }
    func leave() {
        guard visit != nil, !leaving, !paging else { return }
        // Out of the door before the cards had landed: it is read on the way.
        if !lessons.isEmpty { teach { [weak self] in self?.leave() }; return }
        leaving = true
        finish()
        menu?.away(true)
        plate.to = GarageRoom.LOW
        hooks.cut { [weak self] in self?.close() }
    }
    private func close() {
        guard let visit, let till else { return }
        if on.contains(REPAIR_ID) { hooks.mended(false) }
        if !on.isEmpty || !visit.worn.isEmpty { hooks.wear(visit.parts) }
        fall.clear()
        on = []
        lands = []
        lessons = []; paging = false
        menu?.cover(nil) {}
        menu?.open(false)
        room.visible = false
        storm?.open(false)
        lift.visible = true
        hooks.glint(10, compose(V3(0, 0, 0), identityQ, V3(1, 1, 1)))
        var gone = LocoFlameCar()
        gone.crashed = true
        hooks.flames(10, gone, false)
        hooks.test(10, false, -1)
        puffs.update(10)
        hooks.place(nil)
        self.visit = nil
        self.till = nil
        till.onLeave()
    }

    // MARK: What the menu asks for

    private func price(_ id: String) -> Double? { visit.flatMap { garageRows($0, sold: sold).first { $0.id == id }?.price } }
    private func draw() {
        guard let visit else { return }
        menu?.draw(GarageSheet(rows: garageRows(visit, sold: sold), cash: visit.cash, roll: visit.offer.reroll, paid: paid > 0))
    }
    /// Try on exactly these, whatever was on before.
    func wear(_ ids: [String]) {
        guard visit != nil, !leaving else { return }
        let want = ids.filter { price($0) != nil }
        let added = want.filter { !on.contains($0) }
        if added.isEmpty && on.allSatisfy(want.contains) { return }
        finish()
        let fixed = on.contains(REPAIR_ID)
        on = want
        idle = 0
        // The dents go inside the cloud, unless something else is going on over the top of it.
        if added.last != REPAIR_ID && fixed != on.contains(REPAIR_ID) { hooks.mended(!fixed) }
        // The same mesh as the one on the floor, which is rusty while it lies there.
        if want.contains(where: fall.ids.contains) { fall.clear() }
        guard let id = added.last else { hooks.wear(wearing()); offPuff(); return }
        begin(id)
        if hooks.calm() {
            // With motion turned down it is there at once; a repair is one puff of dust and the star.
            finish()
            if id == REPAIR_ID { storm?.cut(puff: true); shine() }
        }
    }
    func pay() {
        guard let now = visit, !leaving, !paging, paid <= 0, !on.isEmpty else { return }
        let sum = on.reduce(0) { $0 + (price($1) ?? 0) }
        if sum > now.cash { return }
        // Buying is no reason to stop a repair that is still going, or most of them would never be seen.
        let fighting = act?.id == REPAIR_ID
        if !fighting { finish() }
        let till = self.till, ids = on, parts = ids.filter { $0 != REPAIR_ID }
        if !fighting || act!.t >= RepairStorm.MEND { till?.onPay(ids) }
        else {
            // Paid for first, and mended inside the cloud.
            if !parts.isEmpty { till?.onPay(parts) }
            owed = { till?.onPay([REPAIR_ID]) }
        }
        if parts.count < ids.count { visit!.health = 1 }
        lessons += till?.onLesson(parts) ?? []
        for id in parts {
            if let old = replaces(visit!.parts, id) { sold.removeAll { $0 == old } }
            visit!.parts = withPart(visit!.parts, id)
        }
        sold += ids
        on = []
        lands = ids.indices.map { clock + GarageRoom.LANDS.first + Double($0) * GarageRoom.LANDS.each }
        paid = GarageRoom.PAID_FOR
        wait = GarageRoom.LESSON_AFTER
        visit!.cash -= sum
        draw()
        menu?.spend(now.cash, now.cash - sum)
        onFeel("buy")
    }
    /// Pay for the pack, with what is being tried on left where it is.
    func reroll() {
        guard let now = visit, !leaving, paid <= 0, let cost = now.offer.reroll, cost <= now.cash else { return }
        finish()
        if let next = till?.onReroll(cost) { visit!.offer = next }
        visit!.cash -= cost
        idle = 0
        bump(-1.2)
        draw()
        menu?.spend(now.cash, now.cash - cost)
    }
    /// A finger on the car: `px` further round, still `held` or let go.
    func drag(_ px: Double, held: Bool) {
        dragging = held
        idle = 0
        if !held || (act?.turn ?? 0) != 0 { return }
        plate.aim = nil
        plate.spin += px * 0.009
        pushed += px * 0.009
    }

    // MARK: Putting a part on

    /// One frame of an animation: what falls between the last frame and this one.
    private struct Beat {
        let before: Double, t: Double
        func at(_ when: Double) -> Bool { before < when && t >= when }
        func every(_ step: Double) -> Bool { (max(0, before) / step).rounded(.down) != (t / step).rounded(.down) }
    }
    /// Without the part that is waiting for the car to come round to it.
    private func wearing() -> [String: Int] {
        let late = act?.wait == true ? act?.id : nil
        return on.filter { $0 != REPAIR_ID && $0 != late }.reduce(visit!.parts, withPart)
    }
    private func begin(_ id: String) {
        var a = Act(id: id, from: plate.spin)
        dragging = false
        if id == "cham" || id == REPAIR_ID {
            // Whole turns, forward, ending on the angle it rests at.
            plate.aim = nil
            let lap = Double.pi * 2
            let over = (GarageRoom.REST - plate.spin).truncatingRemainder(dividingBy: lap) + lap
            a.turn = over.truncatingRemainder(dividingBy: lap) + (id == "cham" ? 1 : RepairStorm.LAPS - 1) * lap
        } else {
            plate.aim = GarageRoom.ANGLE[id] ?? GarageRoom.REST
            a.wait = abs(toGo()) > GarageRoom.FACING
        }
        act = a
        // What came off is off; what goes on is on the car once it has come round (`arrive`).
        hooks.wear(wearing())
    }
    private let balls = BobbleSwing()
    private var ballsAt = GarageRoom.REST, ballSpin = 0.0, ballSus = 0.0
    /// The sombrero's balls, off how the lift turns and what the car lands (Bobbles.swift).
    private func swingBalls(_ dt: Double) {
        let on = act?.id == "sombrero" ? act!.t - GarageRoom.FALL : .infinity
        let was = ballSpin
        let step = max(dt, 0.001)
        let rate = atan2(sin(plate.spin - ballsAt), cos(plate.spin - ballsAt)) / step
        ballSpin += (CM.clamp(rate, -9, 9) - ballSpin) * (1 - exp(-dt * 12))
        ballsAt = plate.spin
        let kick = abs(body.susV - ballSus) * 0.6 + (on >= 0 && on - dt < 0 ? 5 : 0)
        ballSus = body.susV
        if hooks.calm() { return }
        // Flung up while the hat falls.
        hooks.bobbles(balls.step(dt, x: 0.03 * sin(clock * 1.7), z: 0.03 * sin(clock * 1.3), spin: on < 0 ? 6 : ballSpin,
                                 twist: on < 0 ? 0 : (ballSpin - was) / step, kick: min(kick, 5)))
    }
    /// How far round there is to go to `plate.aim`, the short way.
    private func toGo() -> Double { plate.aim.map { atan2(sin($0 - plate.spin), cos($0 - plate.spin)) } ?? 0 }
    /// The car has come round: on it goes.
    private func arrive() {
        guard act?.wait == true else { return }
        act!.wait = false
        hooks.wear(wearing())
    }
    private func perform(_ dt: Double) {
        if act?.wait == true && abs(toGo()) > GarageRoom.FACING { return }
        arrive()
        guard var a = act else { return }
        let length = GarageRoom.TRY[a.id] ?? GarageRoom.DROP
        let before = a.t == 0 ? -1 : a.t
        a.t = min(length, a.t + dt)
        act = a
        let hit = Beat(before: before, t: a.t)
        switch a.id {
        case "bar": bar(a.t, hit)
        case "jet": jet(a.t, hit)
        case "magnet": magnet(a.t, hit)
        case "engine": engine(a.t, hit)
        case "tyres", "monster": tyres(a.t, hit)
        case "cham": cham(a, hit)
        case REPAIR_ID: repair(a, hit)
        default: drop(a.id, a.t, hit)
        }
        if a.t >= length { finish() }
    }
    /// The part in its place, however far it had got.
    private func finish() {
        arrive()
        guard let a = act else { return }
        letGo()
        if a.id == "tyres" || a.id == "monster" { for w in wheels { w.node.setEuler(0, 0, 0) } }
        if a.id == REPAIR_ID {
            // Not once it is paid in: the car really is mended then, and a `preview` put on top was never taken
            // off, so no hit flash and no red pulse for the rest of the run (garageroom.js `finish`).
            if owed != nil || on.contains(REPAIR_ID) { hooks.mended(true) }
            settle()
            if a.t < RepairStorm.TIME { storm?.cut() }
        }
        if a.turn != 0 { plate.spin = GarageRoom.REST }
        act = nil
        revs = min(revs, 0.3)
    }
    /// A repair that was paid for before the car had been seen to.
    private func settle() {
        let pay = owed
        owed = nil
        pay?()
    }
    private func offPuff() {
        bump(-1.6)
        for _ in 0..<5 {
            let x = (rand() - 0.5) * 3, y = 0.9 + rand() * 0.6
            puff(x, y, (rand() - 0.5) * 1.8, 0.65)
        }
    }

    private func hold(_ n: KitNode) { if !moved.contains(where: { $0.node === n }) { moved.append((n, n.position)) } }
    private func home(_ n: KitNode) -> V3 {
        let p = moved.first { $0.node === n }?.home ?? n.position
        return V3(Double(p.x), Double(p.y), Double(p.z))
    }
    private func letGo() {
        for m in moved { m.node.position = m.home }
        moved = []
    }

    private func drop(_ id: String, _ t: Double, _ hit: Beat) {
        guard let part = parts[id] else { return }
        if hit.at(0) { hold(part) }
        let u = min(1, t / GarageRoom.FALL), after = max(0, t - GarageRoom.FALL), at = home(part)
        let hop = after < 0.26 ? 0.16 * sin((after / 0.26) * Double.pi) : 0
        part.position.y = Float(at.y + 2.9 * (1 - u * u) + hop)
        if hit.at(GarageRoom.FALL) {
            bump(-2.4)
            spark(at.x, at.y + 0.1, 0, 26, 4)
        }
        if hit.at(GarageRoom.FALL + 0.26) { bump(-0.7) }
    }
    /// The rocket lights, for fun.
    private func jet(_ t: Double, _ hit: Beat) {
        drop("jet", t, hit)
        guard hit.at(GarageRoom.FALL + GarageRoom.LIT.jet) else { return }
        burn = GarageRoom.LIT.burn
        bump(1.5)
        body.pitchV -= 1.1
        let x = -TAXI_ROCKET_PIPE.back / TAXI_SCALE, y = TAXI_ROCKET_PIPE.height / TAXI_SCALE
        spark(x - 0.3, y, 0, 18, 5)
        for _ in 0..<8 {
            let back = x - 0.4 - rand() * 1.6, up = y + (rand() - 0.5) * 0.6
            puff(back, up, (rand() - 0.5) * 0.9, 0.7)
        }
    }
    /// An arc between its tips, and the street's blue sparks off them.
    private func magnet(_ t: Double, _ hit: Beat) {
        drop("magnet", t, hit)
        let on = GarageRoom.FALL + GarageRoom.LIT.magnet
        if hit.at(on) { zapped = 0 }
        for when in [0, 0.2] where hit.at(on + when) {
            for s in [-1.0, 1.0] { spark(MAGNET.tip.x, MAGNET.tip.y, s * 0.4, when > 0 ? 6 : 12, 4, GarageRoom.ZAP) }
        }
    }
    private func bar(_ t: Double, _ hit: Beat) {
        guard let part = parts["bar"] else { return }
        if hit.at(0) { hold(part) }
        let u = min(1, t / GarageRoom.FALL), after = max(0, t - GarageRoom.FALL)
        let kick = after < 0.22 ? 0.12 * sin((after / 0.22) * Double.pi) : 0
        part.position.x = Float(home(part).x + 3.2 * (1 - u * u) + kick)
        if hit.at(GarageRoom.FALL) {
            bump(-1.6)
            body.pitchV += 0.9
            for s in [-1.0, 1.0] { spark(1.8, 0.8, s * 0.5, 16, 5) }
        }
    }
    private func engine(_ t: Double, _ hit: Beat) {
        guard let part = parts["engine"] else { return }
        if hit.at(0) { hold(part) }
        // Up past its place and back, once.
        let u = CM.clamp((t - 0.1) / 0.55, 0, 1)
        let up = u >= 1 ? 1 : 1 - exp(-6 * u) * cos(u * 11)
        part.position.y = Float(home(part).y - 0.85 * (1 - up))
        if hit.at(0.12) {
            bump(-1.8)
            spark(0.95, 1.25, 0, 30, 3)
            for _ in 0..<7 {
                let x = 0.9 + (rand() - 0.5) * 0.6
                puff(x, 1.3, (rand() - 0.5) * 0.9, 0.7)
            }
        }
        // And it clears its throat: two barks out of the side pipes.
        for when in [0.78, 1.12] where hit.at(when) {
            revs = when > 1 ? 0.5 : 0.2
            bump(-0.9)
            body.pitchV -= 0.55
        }
    }
    private func tyres(_ t: Double, _ hit: Beat) {
        if hit.at(0) { wheels.forEach { hold($0.node) }; bump(1.4) }
        for (i, w) in wheels.enumerated() {
            let late = 0.06 * Double(i)
            let u = CM.clamp((t - late) / 0.42, 0, 1)
            w.node.position.z = Float(home(w.node).z + w.side * 2.1 * (1 - u * u))
            w.node.setEuler(0, 0, -w.side * 9 * (1 - u) * (1 - u))
            if hit.at(late + 0.42) {
                bump(-0.8)
                spark((i < 2 ? 1 : -1) * 1.05, 0.6, w.side, 9, 4)
            }
        }
    }
    /// The car goes round in its own spray, and comes out of it another color.
    private func cham(_ a: Act, _ hit: Beat) {
        let T = GarageRoom.TRY["cham"]!, u = min(1, a.t / T)
        plate.spin = a.from + a.turn * u * u * (3 - 2 * u)
        plate.spinV = 0
        if u < 0.72 && hit.every(0.035) {
            let hue = GarageRoom.MIST[min(GarageRoom.MIST.count - 1, Int(rand() * Double(GarageRoom.MIST.count)))]
            for s in [-1.0, 1.0] {
                let x = (rand() - 0.5) * 3.6
                let p = world(x, 0.5 + rand() * 1.1, s * 1.05)
                puffs.add(p.x, p.y - GarageRoom.UP, p.z, 0.6, hue, 0.55, hooks.rand)
            }
        }
        if hit.at(T * 0.9) { bump(-1.2); spark(0, 1.9, 0, 18, 2) }
    }
    /// A cartoon fight in a dust cloud: wind up, whirl, and a long ease out that stops on the resting angle.
    private func repair(_ a: Act, _ hit: Beat) {
        let whirl = RepairStorm.whirl(a.t)
        plate.spin = a.from + a.turn * whirl.turn
        plate.spinV = 0
        storm?.show(a.t, whirl.speed * (a.turn / (RepairStorm.UP / 2 + RepairStorm.HOLD + RepairStorm.DOWN / 3)))
        if hit.at(0) { bump(2.6) }
        if a.t < RepairStorm.UP + RepairStorm.HOLD && hit.every(0.2) { onFeel("rattle") }
        if a.t < RepairStorm.UP + RepairStorm.HOLD && hit.every(0.05) { body.susV += (rand() - 0.5) * 2.2; body.pitchV += rand() - 0.5 }
        if hit.at(RepairStorm.MEND) { hooks.mended(true); settle() }
        if hit.at(RepairStorm.TIME) { bump(-2.4); shine() }
    }
    /// The star off its fender, as on the way out of the garage.
    private func shine() {
        let z = GarageRoom.VIEW, x = v3Normalize(v3Cross(V3(0, 1, 0), z))
        hooks.shine(z, quatFromRotationMatrix(makeBasis(x, v3Cross(z, x), z)))
    }
    /// The taxi is a smear inside the cloud, and not drawn itself.
    var hidesTaxi: Bool { visit != nil && storm?.hidesTaxi == true }

    // MARK: The car's own space, for sparks and smoke

    private func rand() -> Double { hooks.rand() }
    private var standing: (position: V3, quaternion: Q4) {
        // On its wheels, whose foot is the group's origin; lower by however far the springs are in.
        (V3(0, GarageRoom.UP + plate.h + body.air + body.sus + ride, 0), quatEuler(0, plate.spin, body.pitch, "YXZ"))
    }
    private func world(_ x: Double, _ y: Double, _ z: Double) -> V3 {
        let s = standing
        return s.position + applyQuaternion(V3(x, y, z) * TAXI_SCALE, s.quaternion)
    }
    private func spark(_ x: Double, _ y: Double, _ z: Double, _ count: Int, _ speed: Double, _ tint: V3? = nil) { hooks.sparks(world(x, y, z), rand() * 7, count, speed, tint) }
    private func puff(_ x: Double, _ y: Double, _ z: Double, _ scale: Double) { hooks.puff(world(x, y, z), rand() * 7, scale) }
    /// The car taking a weight: down on its springs, and in the hand by how hard.
    private func bump(_ v: Double) {
        plate.v += v
        body.susV += v * 0.5
        if v <= -1.6 { onFeel("fit") } else if v <= -0.8 { onFeel("fit-light") }
    }

    // MARK: The frame

    /// `seconds` of wall time.
    func frame(_ seconds: Double) {
        guard visit != nil else { return }
        aim()
        step(min(0.04, max(0, seconds)))
    }
    private func aim() {
        let size = hooks.viewport()
        let w = max(1, size.x), h = max(1, size.y)
        let clear = menu?.place(w, h) ?? (x: 0, y: 0, w: w, h: h)
        let fit = menu?.frame ?? (wide: 6.73, tall: 5.96, y: 3.05)
        // Units to a point, so the taxi and the ring fit the space the menu leaves.
        let unit = max(fit.wide / max(1, clear.w), fit.tall / max(1, clear.h))
        let z = GarageRoom.VIEW, x = v3Normalize(v3Cross(V3(0, 1, 0), z)), y = v3Cross(z, x)
        // Slid sideways and up in its own plane until the lift stands in the middle of that space.
        let dx = (clear.x + clear.w / 2 - w / 2) * unit, dy = (h / 2 - clear.y - clear.h / 2) * unit
        let p = z * GarageRoom.STANDOFF - x * dx - y * dy + V3(0, GarageRoom.UP + fit.y, 0)
        func f(_ a: Double, _ b: Double, _ c: Double, _ d: Double) -> SIMD4<Float> { SIMD4(Float(a), Float(b), Float(c), Float(d)) }
        shot.view = simd_float4x4(columns: (f(x.x, y.x, z.x, 0), f(x.y, y.y, z.y, 0), f(x.z, y.z, z.z, 0),
                                            f(-simd_dot(x, p), -simd_dot(y, p), -simd_dot(z, p), 1)))
        shot.halfHeight = Float(h / 2 * unit)
        let s = GarageRoom.SUN_FROM, c = GarageRoom.LAMP * GarageRoom.SUN_POWER
        shot.sun = SIMD3(Float(s.x), Float(s.y), Float(s.z))
        shot.sunColor = SIMD3(Float(c.x), Float(c.y), Float(c.z))
        func fill(_ c: V3) -> SIMD3<Float> { SIMD3(Float(c.x), Float(c.y), Float(c.z)) * Float(GarageRoom.FILL_POWER) }
        shot.sky = fill(GarageRoom.FILL)
        shot.ground = fill(GarageRoom.BOUNCE)
        shot.middle = SIMD3(0, Float(GarageRoom.UP), 0)
    }
    /// The lift, the ram, the sign, and the car on the plate as the springs have it.
    private func pose() {
        lift.position.y = Float(plate.h)
        lift.setEuler(0, plate.spin, 0)
        lift.visible = !hidesTaxi
        ram.scale.y = Float(max(0.02, plate.h - 0.3))
        neon?.tint = SIMD3(repeating: Float(power))
        wash?.tint = SIMD3(repeating: Float(power * GarageRoom.SIGN))
        for n in door { n.tint = SIMD3(repeating: Float(GarageRoom.DOOR)) }
        hooks.place(standing)
    }
    private func step(_ dt: Double) {
        guard dt > 0 else { return }
        clock += dt
        // Down on the floor as the black lifts; then a dip, and up it goes with the car leaving the plate at the top.
        func beat(_ when: Double) -> Bool { clock - dt < when && clock >= when }
        if beat(0.55) { plate.to = 0.2 }
        if beat(0.71) {
            plate.to = GarageRoom.HIGH
            hooks.ring(V3(0, GarageRoom.UP + 0.12, 0))
        }
        if beat(0.88) && !hooks.calm() { body.airV = 3; body.pitchV += 0.5 }
        // With something to watch fall off first, the cards wait until it is lying there.
        let worn = !visit!.worn.isEmpty
        if beat(worn ? PART_FALL.crumble - 0.35 : 1.35) { menu?.away(false) }
        if worn && beat(PART_FALL.at) { shed() }
        // The sign finds its feet: a flicker, and it holds.
        power = clock < 0.25 ? 0.12 : clock < 0.32 ? 0.7 : clock < 0.48 ? 0.16 : 1

        let up = (wearing()["monster"] ?? 0) > 0 || (fall.ids.contains("monster") && !fall.falling) ? MONSTER.lift * TAXI_SCALE : 0
        ride += (up - ride) * (1 - exp(-dt * 14))

        perform(dt)
        // The tongue comes out once the ears have landed.
        if (wearing()["dog"] ?? 0) > 0 {
            let u = act?.id == "dog" ? CM.clamp((act!.t - GarageRoom.FALL - 0.05) / 0.22, 0, 1) : 1
            hooks.dog(dogIdle(clock, out: u * u * (3 - 2 * u)))
        }
        if (wearing()["mohawk"] ?? 0) > 0 { hooks.mohawk(crestIdle(clock, since: act?.id == "mohawk" ? act!.t - GarageRoom.FALL : .infinity)) }
        if (wearing()["fez"] ?? 0) > 0 { hooks.fez(fezIdle(clock, since: act?.id == "fez" ? act!.t - GarageRoom.FALL : .infinity)) }
        for when in lands where beat(when) { bump(-1.8); spark(0, 1.9, 0, 30, 4) }

        let hv = plate.v
        plate.v += ((plate.to - plate.h) * 80 - plate.v * 5.2) * dt
        plate.h += plate.v * dt
        if body.air > 0 || body.airV != 0 {
            body.airV -= 15 * dt
            body.air += body.airV * dt
            if body.air <= 0 {
                let v = body.airV
                body.air = 0
                body.susV += v * 0.8
                body.pitchV += v * 0.16
                plate.v += v * 0.35
                body.airV = v < -1.6 ? -v * 0.34 : 0
            }
        }
        body.susV += (-body.sus * 150 - body.susV * 5.5 - ((plate.v - hv) / max(dt, 0.001)) * 0.22) * dt
        body.sus = CM.clamp(body.sus + body.susV * dt, -0.1, 0.24)
        body.pitchV += (-body.pitch * 120 - body.pitchV * 5) * dt
        body.pitch = CM.clamp(body.pitch + body.pitchV * dt, -0.09, 0.09)

        if (act?.turn ?? 0) != 0 { /* the animation has the lift */ }
        else if plate.aim != nil {
            plate.spin += toGo() * min(1, dt * 6)
            plate.spinV = 0
        } else if dragging || pushed != 0 {
            // Measured by the frame and not by the event: touches come 60 to 120 times a second.
            plate.spinV += (CM.clamp(pushed / max(dt, 0.001), -GarageRoom.SPIN.max, GarageRoom.SPIN.max) - plate.spinV) * (1 - exp(-dt * 25))
        } else {
            plate.spin += plate.spinV * dt
            plate.spinV *= exp(-dt * GarageRoom.SPIN.drag)
        }
        pushed = 0
        if (wearing()["sombrero"] ?? 0) > 0 { swingBalls(dt) }
        // Left alone, it keeps turning, about a minute a lap. Any tap, drag or animation stops it.
        if act != nil || dragging || leaving || clock < 1.4 || hooks.calm() { idle = 0 } else { idle += dt }
        if idle > GarageRoom.IDLE_AFTER {
            plate.aim = nil
            plate.spin += dt * 0.1 * min(1, (idle - GarageRoom.IDLE_AFTER) / 1.5)
        }
        fall.update(dt)
        storm?.update(dt, h: plate.h, coat: (wearing()["cham"] ?? 0) > 0 ? GarageRoom.CHAM : GarageRoom.YELLOW)
        pose()
        let at = standing
        hooks.glint(dt, compose(at.position, at.quaternion, V3(repeating: TAXI_SCALE)))

        hooks.flash(dt)
        // Hurt enough to smoke, unless something is being tried on: the plume stands right where the motor goes.
        // Twice as thick as on the street, where a car this size is 30 px long and the wisps are close together.
        if visit!.health < 1 && on.isEmpty { hooks.smoke(dt * 2, visit!.health, standing.position, plate.spin) }
        revs = max(0, revs - dt)
        var car = LocoFlameCar()
        car.yaw = plate.spin
        car.shownLift = standing.position.y - ROAD_Y
        car.shownPitch = body.pitch
        car.sidePipes = TAXI_SIDE_PIPES
        hooks.flames(dt, car, revs > 0)
        let has = wearing()
        burn = (has["jet"] ?? 0) > 0 ? max(0, burn - dt) : 0
        zapped = (has["magnet"] ?? 0) > 0 && zapped >= 0 ? zapped + dt : -1
        hooks.test(dt, burn > 0, zapped)
        puffs.update(dt)

        if paid > 0 {
            paid -= dt
            if paid <= 0 { paid = 0; draw() }
        }
        // Read once the cards are on the car, the fight over a repair is out of the way and no card is in hand.
        if !lessons.isEmpty && !paging && paid <= 0 && act == nil && !leaving && menu?.held != true {
            wait -= dt
            if wait <= 0 { teach() }
        }
        menu?.tick(dt)
    }
}
