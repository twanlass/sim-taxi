import Foundation
import simd

// game/parcels.js: the courier layer. One package at a time appears on a kerb corner (a box, or a
// food order outside the burger joint or the donut shop); driving through its corner collects it
// (it lifts off the pad toward the HUD's cargo chip), driving through the drop-off pad delivers it
// (it flies from the taxi's deck to the pad). No clock: a package cannot be late.
//
// Also here: geometry/parcelpad.js (the rounded-square pad's grow / shrink / sweep), and the moving
// half of geometry/cargo.js (the load's idle spin and bob, its kind, its fade).

let MAX_PARCELS = 1
let PARCEL_MIN_DELIVERED = 1
let PARCEL_GAP_MIN = 18.0
let PARCEL_GAP_MAX = 45.0
let PARCEL_AFTER_DELIVERY = 20.0
let PARCEL_PAY_FACTOR = 1.0
let FOOD_CHANCE = 0.5
let TAP_MAX_DETOUR = Double.infinity
private let MIN_TRIP_BLOCKS = 3
let FLIGHT_TIME = 0.55
let LIFT_TIME = 0.45
private let DEFAULT_TOWARD_HUD = SIMD2<Double>(0.5.squareRoot(), 0.5.squareRoot())
private let LIFT_RISE = 3.6
private let LIFT_DRIFT = 5.5
private let LIFT_SWELL = 1.35
private let LIFT_FADE_LEAD = 1.6
private let LIFT_HANDOFF = 0.78
private let FLIGHT_ARC = 2.6
let FLIGHT_MIN_ALPHA = 0.25
let PARCEL_PAD_LIFT = KERB_H + 0.12
let ACK_SWELL = 0.22
let ACK_FLINCH = -0.12
let FOOD_KINDS = ["food", "donut"]
let CARGO_KINDS = ["parcel", "food", "donut"]
private let PAD_SWEEP_SPEED = Double.pi * 2 / 3.2   // geometry/targetring.js SWEEP_SPEED

/// geometry/cargo.js `createCargo`: whichever load, turning and bobbing in place.
final class Cargo {
    private(set) var kind = CARGO_KINDS[0]
    private(set) var rotationY = 0.0
    private(set) var positionY = 0.0
    private(set) var opacity = 1.0
    func setKind(_ next: String) { if CARGO_KINDS.contains(next) { kind = next } }
    func idle(_ t: Double) {
        rotationY = t * 0.55
        positionY = sin(t * 1.6) * 0.07
    }
    func setOpacity(_ a: Double) { opacity = a }
    func rest() {
        positionY = 0
        rotationY = 0
        opacity = 1
    }
    /// `cargo` under `root`: its turn and bob, which rig shows, and the fade on every mesh in it.
    func pose(kit: Kit, under root: KitNode) {
        guard let g = kit.node("cargo", under: root) else { return }
        g.setPosition(0, positionY, 0)
        g.setEuler(0, rotationY, 0)
        for (name, rig) in [("parcel", "parcel"), ("food", "food-order"), ("donut", "donut-order")] {
            kit.node(rig, under: g)?.visible = name == kind
        }
        // The web fades each rig's materials (`setOpacity`: transparent, depthWrite off below 1): every
        // mesh's node, which the renderer blends below 1 the same way.
        for n in kit.descendants(of: g) { n.opacity = Float(opacity) }
    }
}

/// geometry/parcelpad.js `createParcelPad`: the rounded-square mark on the kerb.
final class ParcelPad {
    private(set) var visible = true
    private(set) var scale = 1.0
    /// The sweep's `uHead` (its `uTail` is SWEEP_TAIL): the beam circling the rim, additive.
    private(set) var sweepHead = 0.0
    private var grewAt: Double? = nil
    private var goneAt: Double? = nil
    private var pending: String? = nil

    func appear() {
        pending = "grow"
        goneAt = nil
        scale = 0
        visible = true
    }
    func vanish() {
        if !visible { return }
        pending = "shrink"
        grewAt = nil
    }
    func settle() {
        pending = nil
        grewAt = nil
        goneAt = nil
        scale = 1
    }
    func hideNow() {
        visible = false
        scale = 1
        grewAt = nil
        goneAt = nil
        pending = nil
    }
    func isLeaving() -> Bool { pending == "shrink" || goneAt != nil }
    func update(_ elapsed: Double) {
        sweepHead = jsMod(elapsed * PAD_SWEEP_SPEED, Double.pi * 2)
        if pending == "grow" {
            grewAt = elapsed
            pending = nil
        } else if pending == "shrink" {
            goneAt = elapsed
            pending = nil
        }
        if let gone = goneAt {
            let t = (elapsed - gone) / RING_SHRINK_TIME
            scale = ringShrinkScale(t)
            if t >= 1 {
                visible = false
                goneAt = nil
                scale = 1
            }
        } else if let grew = grewAt {
            let t = (elapsed - grew) / RING_GROW_TIME
            scale = ringGrowScale(t)
            if t >= 1 { grewAt = nil }
        }
    }
}

/// geometry/marker.js `marker('parcel' | 'parcel-dropoff')`: the pin's group at the junction, its
/// post on the kerb corner, the pad on it and (the pickup only) the load standing on the pad.
final class ParcelPin {
    let name: String
    var visible = false
    var position = SIMD3<Double>(0, 0, 0)
    var postPosition = SIMD3<Double>(0, 0, 0)
    var postScale = 1.0
    let ring = ParcelPad()
    let standing: Cargo?
    init(_ name: String, standing: Cargo?) { self.name = name; self.standing = standing }

    /// Up on junction (i, j)'s kerb corner, its pad growing in.
    func stand(_ i: Int, _ j: Int) {
        let centre = intersectionCentre(i, j)
        let corner = cornerFor(i, j)
        position = SIMD3(centre.x, 0.12, centre.z)
        postPosition = SIMD3(corner.x - centre.x, KERB_H, corner.z - centre.z)
        postScale = 1
        visible = true
        ring.appear()
    }
    func hideNow() {
        ring.hideNow()
        visible = false
    }
    /// The pad's clock, for a pin that goes once its pad has shrunk away.
    func step(_ elapsed: Double) {
        ring.update(elapsed)
        if !ring.visible && !ring.isLeaving() { visible = false }
    }

    /// Writes the pin's group `g`: `post` > `parcel-pad`, and the load standing on it.
    func pose(kit: Kit, _ g: KitNode) {
        g.visible = visible
        g.setPosition(position.x, position.y, position.z)
        guard let post = kit.node("post", under: g) else { return }
        post.setPosition(postPosition.x, postPosition.y, postPosition.z)
        post.setScale(postScale)
        if let pad = kit.node("parcel-pad", under: post) {
            pad.visible = ring.visible
            pad.setScale(ring.scale)
            // The beam round the rim: the ring's own sweep shader (DrawU 134217728,
            // `Renderer.SWEEP`), uHead and uTail in radians. The pad's band carries its
            // `aAngle` (arc length round the square) as uv.x a turn, which tools/rrsc.mjs
            // bakes for it as it does the torus's own uv.
            if let sweep = kit.node("pad-sweep", under: pad) {
                sweep.shade = 134217728          // Renderer.SWEEP (the trace tools build without Render/)
                sweep.params[0] = SIMD4(Float(ring.sweepHead), Float(SWEEP_TAIL), 0, 0)
            }
        }
        standing?.pose(kit: kit, under: post)
    }
}

final class ParcelSystem {
    final class Slot {
        let index: Int
        let pickup = ParcelPin("parcel", standing: Cargo())
        let dropoff = ParcelPin("parcel-dropoff", standing: nil)
        var flightVisible = false
        var flightPosition = SIMD3<Double>(0, 0, 0)
        var flightScale = 1.0
        let flightBox = Cargo()
        init(_ index: Int) { self.index = index }
    }
    final class Parcel {
        let slot: Slot
        var stage = "waiting"               // "waiting" on a corner | "carried" aboard the taxi
        let pickup: Spot
        let dropoff: Spot
        /// The two ends as routed targets, with identity (main.js compares `taxi.pendingTarget` to them).
        let pickupTarget: RouteTarget
        let dropoffTarget: RouteTarget
        let kind: String
        var target: Spot
        let blocks: Int
        var value = 0.0
        var ackAt: Double? = nil
        var ackAmp = 0.0
        var ackPending = false
        init(slot: Slot, pickup: Spot, dropoff: Spot, kind: String) {
            self.slot = slot; self.pickup = pickup; self.dropoff = dropoff; self.kind = kind
            pickupTarget = RouteTarget(i: pickup.i, j: pickup.j)
            dropoffTarget = RouteTarget(i: dropoff.i, j: dropoff.j)
            target = pickup
            blocks = blockDistance(pickup, dropoff)
        }
    }
    /// Where a lifted load had got to when it was handed to the HUD's chip (`loaded`).
    struct Landed { var cargo: String; var x: Double; var y: Double; var z: Double; var yaw: Double }
    enum Event {
        case spawned(Parcel)
        case pickup(Parcel)
        case delivered(Parcel)
        case loaded(Landed)
    }
    struct State {
        var parcels: [Parcel] = []
        var elapsed = 0.0
        var delivered = 0
        var earned = 0.0
        var nextSpawnAt = -Double.infinity
        var over = false
        var concealed = false
    }
    private final class Flight {
        let slot: Slot
        let kind: String                    // "drop" | "lift"
        let cargo: String
        let from: XZ
        var to = XZ(x: 0, z: 0)
        let fromY: Double
        var toY = 0.0
        var at: Double? = nil
        var handed = false
        var toward = SIMD3<Double>(0, 0, 0)
        init(slot: Slot, kind: String, cargo: String, from: XZ, fromY: Double) {
            self.slot = slot; self.kind = kind; self.cargo = cargo; self.from = from; self.fromY = fromY
        }
    }

    let rng: Rng
    let foodPickups: [String: Spot]
    /// main.js `towardCargoDock(x, y, z)`: the screen direction from a world point to the HUD's
    /// cargo chip (x right, y down), or nil to use the default (down and right).
    let towardHud: ((Double, Double, Double) -> SIMD2<Double>?)?
    private(set) var state = State()
    /// `board.visible`: everything on the kerb is hidden while the board is concealed.
    private(set) var boardVisible = true
    let slots: [Slot]
    private var kindPin: String? = nil
    private var flights: [Flight] = []
    private var landed: [Landed] = []
    private let SCREEN_RIGHT: SIMD3<Double>
    private let SCREEN_UP: SIMD3<Double>
    private let UP_FORESHORTEN: Double
    private let CARGO_DECK_SCALE: Double
    private let CARGO_CENTRE_Y: Double
    private var FLIGHT_MIN_SCALE: Double { CARGO_DECK_SCALE }

    /// main.js L1669: `rng` = `makeRng(runSeed + 255)`; `foodPickups` from Data/opening.json.
    init(rng: Rng, foodPickups: [String: Spot] = OpeningData.shared.foodPickups,
         towardHud: ((Double, Double, Double) -> SIMD2<Double>?)? = nil, data: OpeningData = .shared) {
        self.rng = rng; self.foodPickups = foodPickups; self.towardHud = towardHud
        slots = (0..<MAX_PARCELS).map { Slot($0) }
        SCREEN_RIGHT = data.RIGHT; SCREEN_UP = data.UP; UP_FORESHORTEN = data.VIEW_DIR.y
        CARGO_DECK_SCALE = data.CARGO_DECK_SCALE; CARGO_CENTRE_Y = data.CARGO_CENTRE_Y
    }

    /// The ground direction that reads on screen as `dir` (x right, y down).
    private func groundToward(_ dir: SIMD2<Double>) -> SIMD3<Double> {
        let h = hypot(dir.x, dir.y)
        let len = h != 0 ? h : 1
        let sx = dir.x / len
        let sy = -dir.y / len
        let k = sy / UP_FORESHORTEN
        return SIMD3(0 + SCREEN_RIGHT.x * sx + SCREEN_UP.x * k, 0 + SCREEN_RIGHT.y * sx + SCREEN_UP.y * k, 0 + SCREEN_RIGHT.z * sx + SCREEN_UP.z * k)
    }

    func carrying() -> Parcel? { state.parcels.first { $0.stage == "carried" } }
    func occupiedSpots() -> [Spot] { state.parcels.flatMap { [$0.pickup, $0.dropoff] } }
    private func place(_ pin: ParcelPin, _ i: Int, _ j: Int) {
        let centre = intersectionCentre(i, j)
        let corner = cornerFor(i, j)
        pin.position = SIMD3(centre.x, 0.12, centre.z)
        pin.postPosition = SIMD3(corner.x - centre.x, KERB_H, corner.z - centre.z)
        pin.postScale = 1
        pin.visible = true
    }
    private func distanceTo(_ spot: Spot, _ taxiCar: Car) -> Double {
        let centre = intersectionCentre(spot.i, spot.j)
        return hypot(taxiCar.x - centre.x, taxiCar.z - centre.z)
    }
    private func routeJunctions(_ taxiCar: Car) -> [Spot] {
        var out = [Spot(i: taxiCar.i, j: taxiCar.j)]
        var i = taxiCar.i, j = taxiCar.j
        for d in taxiCar.route {
            guard let next = nextIntersection(d, i, j) else { break }
            i = next.i; j = next.j
            out.append(Spot(i: i, j: j))
        }
        return out
    }
    private func spotLegal(_ spot: Spot, _ taxiCar: Car, _ taken: [Spot], _ minBlocksFrom: Spot? = nil) -> Bool {
        if spot.i == taxiCar.i && spot.j == taxiCar.j { return false }
        if onParkBlock(spot) { return false }
        if onWaterBlock(spot) { return false }
        // Its pad stands on `cornerFor`'s corner, which at the Y and the V is out in the road or in the green.
        if isCornerBent(spot.i, spot.j) || FareCity.isParkwayMid(spot.i, spot.j) { return false }
        if !cornerSeen(spot.i, spot.j) { return false }
        if taken.contains(where: { spot.i == $0.i && spot.j == $0.j }) { return false }
        if taken.contains(where: { onSameBlock(spot, $0) }) { return false }
        if let from = minBlocksFrom, blockDistance(spot, from) < MIN_TRIP_BLOCKS { return false }
        return true
    }
    private func pickIntersection(_ taxiCar: Car, _ taken: [Spot], avoid: [Spot] = [], minBlocksFrom: Spot? = nil) -> Spot? {
        let legal = allIntersections().map { Spot(i: $0.i, j: $0.j) }.filter { spotLegal($0, taxiCar, taken, minBlocksFrom) }
        if legal.isEmpty { return nil }
        let offRoute = legal.filter { spot in !avoid.contains { spot.i == $0.i && spot.j == $0.j } }
        return rng.pick(offRoute.isEmpty ? legal : offRoute)
    }
    private func spawn(_ taxiCar: Car, _ fareSpots: [Spot]) -> Parcel? {
        guard let slot = slots.first(where: { s in !state.parcels.contains { $0.slot === s } && !flights.contains { $0.slot === s } }) else { return nil }
        let taken = fareSpots + occupiedSpots()
        let avoid = routeJunctions(taxiCar)
        let asked = kindPin ?? (rng.chance(FOOD_CHANCE) ? "meal" : "parcel")
        var kind = "parcel"
        var pickup: Spot? = nil
        let menu = asked == "parcel" ? [] : FOOD_KINDS.filter { k in
            (asked == "meal" || asked == k) && foodPickups[k] != nil && spotLegal(foodPickups[k]!, taxiCar, taken)
        }
        if !menu.isEmpty {
            kind = menu.count > 1 ? rng.pick(menu) : menu[0]
            pickup = foodPickups[kind]
        }
        if pickup == nil { pickup = pickIntersection(taxiCar, taken, avoid: avoid) }
        guard let pickup else { return nil }
        guard let dropoff = pickIntersection(taxiCar, taken + [pickup], avoid: avoid, minBlocksFrom: pickup) else { return nil }
        if findRoute(RouteFrom(i: pickup.i, j: pickup.j, d: taxiCar.d), (dropoff.i, dropoff.j)) == nil { return nil }
        let parcel = Parcel(slot: slot, pickup: pickup, dropoff: dropoff, kind: kind)
        parcel.value = jsRound(priceFor(pickup, dropoff) * PARCEL_PAY_FACTOR)
        state.parcels.append(parcel)
        place(slot.pickup, pickup.i, pickup.j)
        slot.pickup.standing?.rest()
        slot.pickup.standing?.setKind(parcel.kind)
        slot.pickup.ring.appear()
        slot.dropoff.ring.hideNow()
        slot.dropoff.visible = false
        return parcel
    }
    private func clear(_ parcel: Parcel) {
        parcel.slot.pickup.ring.hideNow()
        parcel.slot.dropoff.ring.hideNow()
        parcel.slot.pickup.visible = false
        parcel.slot.dropoff.visible = false
        if let at = state.parcels.firstIndex(where: { $0 === parcel }) { state.parcels.remove(at: at) }
    }
    private func liveEnd(_ parcel: Parcel) -> ParcelPin { parcel.stage == "waiting" ? parcel.slot.pickup : parcel.slot.dropoff }
    /// The package whose pin sits in slot `index` (the web's `parcelFor(object)`, off a picked mesh).
    func parcelFor(slot index: Int) -> Parcel? { state.parcels.first { $0.slot.index == index } }
    /// A tap on a package: its corner swells (accepted) or flinches (refused).
    func acknowledge(_ parcel: Parcel?, _ accepted: Bool) {
        guard let parcel, state.parcels.contains(where: { $0 === parcel }) else { return }
        parcel.ackPending = true
        parcel.ackAmp = accepted ? ACK_SWELL : ACK_FLINCH
    }
    private func launch(_ slot: Slot, _ from: XZ, _ to: XZ, _ kind: String) {
        slot.flightBox.rest()
        slot.flightBox.setKind(kind)
        slot.flightVisible = true
        slot.flightPosition = SIMD3(from.x, TAXI_DECK_Y, from.z)
        slot.flightScale = FLIGHT_MIN_SCALE
        let f = Flight(slot: slot, kind: "drop", cargo: kind, from: from, fromY: TAXI_DECK_Y)
        f.to = to
        f.toY = PARCEL_PAD_LIFT
        flights.append(f)
    }
    private func launchLift(_ slot: Slot, _ from: XZ, _ kind: String) {
        slot.flightBox.rest()
        slot.flightBox.setKind(kind)
        slot.flightVisible = true
        slot.flightPosition = SIMD3(from.x, PARCEL_PAD_LIFT, from.z)
        slot.flightScale = 1
        let f = Flight(slot: slot, kind: "lift", cargo: kind, from: from, fromY: PARCEL_PAD_LIFT)
        // Measured once, at the pickup, and held.
        f.toward = groundToward(towardHud?(from.x, PARCEL_PAD_LIFT, from.z) ?? DEFAULT_TOWARD_HUD)
        flights.append(f)
    }
    private func beginCarry(_ parcel: Parcel) {
        parcel.stage = "carried"
        parcel.target = parcel.dropoff
        parcel.ackAt = nil
        parcel.slot.pickup.standing?.rest()
        parcel.slot.pickup.visible = false
        parcel.slot.pickup.ring.hideNow()
        launchLift(parcel.slot, cornerFor(parcel.pickup.i, parcel.pickup.j), parcel.kind)
        place(parcel.slot.dropoff, parcel.dropoff.i, parcel.dropoff.j)
        parcel.slot.dropoff.ring.appear()
    }
    private func beginDrop(_ parcel: Parcel, _ taxiCar: Car) {
        let pad = cornerFor(parcel.dropoff.i, parcel.dropoff.j)
        launch(parcel.slot, XZ(x: taxiCar.x, z: taxiCar.z), pad, parcel.kind)
        if let at = state.parcels.firstIndex(where: { $0 === parcel }) { state.parcels.remove(at: at) }
    }
    private func updateFlights(_ elapsed: Double) {
        var n = flights.count - 1
        while n >= 0 {
            defer { n -= 1 }
            let f = flights[n]
            if f.at == nil { f.at = elapsed }
            if f.kind == "lift" {
                let t2 = min(1, (elapsed - f.at!) / LIFT_TIME)
                let rise = 1 - pow(1 - t2, 2)
                let away = t2 * t2
                f.slot.flightPosition = SIMD3(f.from.x + f.toward.x * LIFT_DRIFT * away, f.fromY + LIFT_RISE * rise, f.from.z + f.toward.z * LIFT_DRIFT * away)
                f.slot.flightScale = 1 + (LIFT_SWELL - 1) * rise
                f.slot.flightBox.setOpacity(min(1, (1 - t2) * LIFT_FADE_LEAD))
                f.slot.flightBox.idle(elapsed)
                if !f.handed && t2 >= LIFT_HANDOFF {
                    f.handed = true
                    let ry = f.slot.flightBox.rotationY
                    landed.append(Landed(cargo: f.cargo, x: f.slot.flightPosition.x,
                                         // The box's middle rather than its base (game/cargochip.js).
                                         y: f.slot.flightPosition.y + CARGO_CENTRE_Y * f.slot.flightScale,
                                         z: f.slot.flightPosition.z,
                                         // Which way it is facing, wrapped to (-π, π].
                                         yaw: atan2(sin(ry), cos(ry))))
                }
                if t2 < 1 { continue }
                f.slot.flightVisible = false
                f.slot.flightBox.rest()
                flights.remove(at: n)
                continue
            }
            let t = min(1, (elapsed - f.at!) / FLIGHT_TIME)
            let eased = 1 - pow(1 - t, 3)
            f.slot.flightPosition = SIMD3(f.from.x + (f.to.x - f.from.x) * eased,
                                          f.fromY + (f.toY - f.fromY) * eased + sin(eased * Double.pi) * FLIGHT_ARC,
                                          f.from.z + (f.to.z - f.from.z) * eased)
            f.slot.flightScale = FLIGHT_MIN_SCALE + (1 - FLIGHT_MIN_SCALE) * eased
            f.slot.flightBox.setOpacity(FLIGHT_MIN_ALPHA + (1 - FLIGHT_MIN_ALPHA) * eased)
            f.slot.flightBox.idle(elapsed)
            if t < 1 { continue }
            f.slot.flightVisible = false
            f.slot.flightBox.rest()
            flights.remove(at: n)
            f.slot.dropoff.ring.vanish()
        }
    }

    /// main.js L10147 (skipped while `fareLoopHeld()`): `fareSpots` = `fares.occupiedSpots()`,
    /// `delivered` = `fares.state.delivered`, `over` = `fares.state.gameOver`, `concealed` =
    /// `fares.concealed()`. Returns this tick's events, in order.
    @discardableResult
    func update(_ dt: Double, _ taxiCar: Car?, fareSpots: [Spot] = [], delivered: Int = 0, over: Bool = false, concealed: Bool = false, rate: Double = 1) -> [Event] {
        state.concealed = concealed
        boardVisible = !concealed
        if over {
            if !state.over {
                state.over = true
                for parcel in state.parcels { clear(parcel) }
                for f in flights {
                    f.slot.flightVisible = false
                    f.slot.flightBox.rest()
                }
                flights.removeAll()
                landed.removeAll()
                for slot in slots {
                    slot.pickup.ring.hideNow()
                    slot.dropoff.ring.hideNow()
                    slot.pickup.visible = false
                    slot.dropoff.visible = false
                }
            }
            return []
        }
        guard let taxiCar else { return [] }
        var events: [Event] = []
        let live = state.parcels
        if rate > 0 && !concealed && delivered >= PARCEL_MIN_DELIVERED && state.parcels.count < MAX_PARCELS && state.elapsed >= state.nextSpawnAt {
            if let spawned = spawn(taxiCar, fareSpots) {
                state.nextSpawnAt = state.elapsed + rng.range(PARCEL_GAP_MIN, PARCEL_GAP_MAX) / rate
                events.append(.spawned(spawned))
            }
        }
        state.elapsed += dt
        for parcel in live {
            if parcel.stage == "waiting" { parcel.slot.pickup.standing?.idle(state.elapsed) }
            if concealed || distanceTo(parcel.target, taxiCar) >= ARRIVE_RADIUS { continue }
            if parcel.stage == "waiting" {
                if carrying() != nil { continue }
                beginCarry(parcel)
                events.append(.pickup(parcel))
            } else {
                state.delivered += 1
                state.earned += parcel.value
                state.nextSpawnAt = max(state.nextSpawnAt, state.elapsed + PARCEL_AFTER_DELIVERY / max(1, rate))
                beginDrop(parcel, taxiCar)
                events.append(.delivered(parcel))
            }
        }
        updateFlights(state.elapsed)
        for at in landed { events.append(.loaded(at)) }
        landed.removeAll()
        for slot in slots {
            let owner = state.parcels.first { $0.slot === slot }
            if let owner, owner.ackPending {
                owner.ackPending = false
                owner.ackAt = state.elapsed
            }
            let acked: ParcelPin? = owner != nil && owner!.ackAt != nil ? liveEnd(owner!) : nil
            for pin in [slot.pickup, slot.dropoff] {
                if !pin.visible { continue }
                pin.postScale = pin === acked ? 1 + owner!.ackAmp * popEnvelope(state.elapsed - owner!.ackAt!) : 1
                pin.ring.update(state.elapsed)
                if !pin.ring.visible && !pin.ring.isLeaving() { pin.visible = false }
            }
        }
        return events
    }

    /// Play again: everything off the board the way a run's end takes it, then fresh.
    func reset() {
        update(0, nil, over: true)
        state = State()
    }
    /// The slots whose pin can be tapped: the one end of each live errand that is on the board.
    func pickables() -> [(slot: Int, pin: ParcelPin)] { state.concealed ? [] : state.parcels.map { ($0.slot.index, liveEnd($0)) } }
    /// Land every pad's arrival animation at once (shot mode).
    func settleMarkers() {
        for slot in slots {
            slot.pickup.ring.settle()
            slot.dropoff.ring.settle()
        }
    }
    /// The one colour a courier job speaks in.
    func colorOf() -> String { OpeningData.shared.parcelColor }
    /// Shot mode only: force every future package to one kind of load.
    func forceKind(_ kind: String?) { kindPin = kind != nil && CARGO_KINDS.contains(kind!) ? kind : nil }

    /// Writes the kit: `parcel-board` > `parcel` / `parcel-dropoff` > `post` > `parcel-pad` (and the
    /// pickup's `cargo`), and `parcel-flight` > `cargo`. One slot (MAX_PARCELS = 1).
    func pose(kit: Kit) {
        guard let board = kit.node("parcel-board") else { return }
        board.visible = boardVisible
        let slot = slots[0]
        for pin in [slot.pickup, slot.dropoff] {
            if let g = kit.node(pin.name, under: board) { pin.pose(kit: kit, g) }
        }
        if let flight = kit.node("parcel-flight") {
            flight.visible = slot.flightVisible
            flight.setPosition(slot.flightPosition.x, slot.flightPosition.y, slot.flightPosition.z)
            flight.setScale(slot.flightScale)
            slot.flightBox.pose(kit: kit, under: flight)
        }
    }
}
