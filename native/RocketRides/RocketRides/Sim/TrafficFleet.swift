import Foundation
import simd

// sim/traffic.js `createTraffic`: the fleet. Spawning, the car count the difficulty moves, police
// and guests coming and going, skins, wrecks, sealing, and the queries `update` asks of the frame.
// The taxi's mesh (geometry/taxi.js) is the game layer's: what the JS tells it is kept as data.

/// What traffic.js tells the taxi's mesh each frame (the group's transform, setSteer, setLights,
/// updateSign).
struct TaxiPose {
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    var steer = 0.0
    var brake = 0.0, turnLeft = 0.0, turnRight = 0.0
    var signV = 0.0, signDt = 0.0
}
struct LandEvent { var x: Double, z: Double, yaw: Double, v: Double, deck: Double; var big: Bool; var kind: String? }
/// What `wreckShell` leaves behind: where the wreck's shell stands and what it is made of.
struct WreckShell { var position: SIMD3<Double>; var quaternion: SIMD4<Double>; var car: Car; var guest: AnyObject? = nil }

final class Traffic {
    let net: RoadNet
    let rng: Rng
    var cars: [Car] = []
    let taxi: Car
    var ambient: [Car] = []
    var trucks: [Car] = []
    var policeCars: [Car] = []
    var stats = TrafficStats()
    var sealed = Set<String>()
    /// geometry/taxi.js `updateSign(dt, speed)` as the render pass calls it (L8828), once per taxi
    /// write: the roof sign's bob and the Santa hat's spring (Game/SantaHat.swift) hang off it.
    var updateSign: ((Double, Double) -> Void)? = nil
    let MAX_CARS: Int
    let MAX_AMBIENT: Int
    let classicChance: Double
    private(set) var startAmbient = 0
    private(set) var startTrucks = 0
    let ENTRY_SPREAD = PITCH
    var landListeners: [(LandEvent) -> Void] = []
    var drawnRoots: [ObjectIdentifier] = []
    var unrootedSkinCount = 0

    // The taxi's mesh, as data.
    var taxiPose = TaxiPose()
    var taxiOccupied = false
    var taxiHighlight = false
    /// `setTaxiDoor(side, angle)` (geometry/taxi.js `buildDoors().set`): which flank's rear door is
    /// open (+1 the car's +z, the right; -1 the left; 0 neither) and by how many radians.
    var taxiDoorSide = 0.0
    var taxiDoor = 0.0
    var taxiSignDoused = false
    var taxiSignSettled = 0
    /// The roof sign (Game/RoofSign.swift), as geometry/taxi.js hands these on to it: a rider aboard
    /// or not (`instant` snaps it, a run reset), the wreck's douse, shot mode's settle.
    var onTaxiOccupied: ((Bool, Bool) -> Void)? = nil
    var onSignDouse: (() -> Void)? = nil
    var onSignSettle: (() -> Void)? = nil
    func setTaxiOccupied(_ on: Bool, instant: Bool = false) { taxiOccupied = on; onTaxiOccupied?(on, instant) }
    func setTaxiHighlight(_ on: Bool) { taxiHighlight = on }
    func setTaxiDoor(_ side: Double, _ angle: Double) { taxiDoorSide = side; taxiDoor = angle }
    func settleTaxiSign() { taxiSignSettled += 1; taxiSignDoused = false; onSignSettle?() }

    // The frame's lane membership (`lanes`, `approaching`, `heldAt` inside the JS update).
    struct Member { let car: Car; let laneS: Double }
    var lanes: [String: [Member]] = [:]
    var laneOrder: [String] = []
    var approaching: [String: [Car]] = [:]
    var heldAt = Set<String>()

    // The instanced meshes (Vehicles.swift).
    var rig: Rig?
    var buffers: [InstanceSet] = []
    var bars: [(lane: Lane, x: Double, z: Double, yaw: Double)] = []

    init(net: RoadNet, rng: Rng, count: Int = 24, maxCars: Int? = nil, truckChance: Double = 0, minTrucks: Int = 0,
         classicChance: Double = 0, rig: Rig? = nil) {
        self.net = net; self.rng = rng; self.classicChance = classicChance; self.rig = rig
        var cars: [Car] = []
        Traffic.spawnCars(net: net, rng: rng, count: count, into: &cars, accept: nil, truckChance: truckChance, classicChance: classicChance)
        MAX_CARS = max(count, maxCars ?? count)
        var taxiIndex = 0
        var centreDist = Double.infinity
        for k in cars.indices {
            let dist = abs(Double(cars[k].i) - Double(GRID_I) / 2) + abs(Double(cars[k].j) - Double(GRID_J) / 2)
            if dist < centreDist { centreDist = dist; taxiIndex = k }
        }
        if taxiIndex != 0 { cars.swapAt(0, taxiIndex) }
        taxi = cars[0]
        taxi.isTaxi = true
        taxi.isTruck = false
        if truckChance > 0 {
            var short = minTrucks - cars.filter { $0.isTruck }.count
            var k = cars.count - 1
            while k > 0 && short > 0 {
                if !cars[k].isTruck {
                    cars[k].isTruck = true
                    cars[k].colorIndex = truckPaint(cars[k].colorIndex)
                    short -= 1
                }
                k -= 1
            }
        }
        ambient = cars.filter { !$0.isTaxi && !$0.isTruck }
        trucks = cars.filter { !$0.isTaxi && $0.isTruck }
        startAmbient = ambient.count
        startTrucks = trucks.count
        for (index, car) in ambient.enumerated() { car.instanceIndex = index }
        for (index, car) in trucks.enumerated() { car.instanceIndex = index }
        MAX_AMBIENT = max(0, MAX_CARS - 1) + POLICE_FLEET + POLICE_REINFORCEMENTS + 1
        self.cars = cars
        buildBuffers()
    }

    typealias Spot = (d: Int, i: Int, j: Int, s: Double, lane: Lane)

    /// spawnCars: up to `count` more cars onto free stretches of lane, drawn off the traffic's rng.
    static func spawnCars(net: RoadNet, rng: Rng, count: Int, into cars: inout [Car], accept: ((Spot) -> Bool)?,
                          truckChance: Double = 0, classicChance: Double = 0) {
        let want = cars.count + count
        let attempts = count * 12
        var n = 0
        while n < attempts && cars.count < want {
            defer { n += 1 }
            let d = rng.int(0, 3)
            let alongX = isXAxis(d)
            let line = rng.int(alongX ? northRow() : 0, alongX ? GRID_J : GRID_I)
            let seg = rng.int(alongX ? 0 : northRow(), (alongX ? GRID_I : GRID_J) - 1)
            let targetIndex = dirSign(d) > 0 ? seg + 1 : seg
            let i = alongX ? targetIndex : line
            let j = alongX ? line : targetIndex
            guard let lane = net.laneByGrid(d, i, j), !lane.degenerate else { continue }
            let t = rng.range(0.5, lane.length - 0.5)
            let s = dirSign(d) > 0 ? t : lane.length - t
            let clash = cars.contains { $0.lane === lane && abs($0.s - s) < followGapFor(isTruck: truckChance > 0, $0) + 1 }
            if clash { continue }
            if let accept, !accept((d, i, j, s, lane)) { continue }
            let isTruck = rng.range(0, 1) < truckChance
            let rolled = rng.int(0, CAR_BODY_COUNT - 1)
            let colorIndex = isTruck ? truckPaint(rolled) : rolled
            let phase = rng.range(0, Double.pi * 2)
            cars.append(Car(d: d, i: i, j: j, s: s, lane: lane, isTruck: isTruck, colorIndex: colorIndex,
                            model: isTruck ? nil : classicModel(phase, classicChance), phase: phase))
        }
    }
    private func spawnOne(_ accept: @escaping (Spot) -> Bool, truckChance: Double = 0, classicChance: Double = 0) {
        Traffic.spawnCars(net: net, rng: rng, count: 1, into: &cars, accept: accept, truckChance: truckChance, classicChance: classicChance)
    }

    // --- The car count (the difficulty's) ----------------------------------------------------------

    func setCarCount(_ n: Double) {
        let want = max(cars.count, min(MAX_CARS, Int(jsRound(n))))
        if cars.count < want { addCar() }
    }
    /// `fitCarCount`: the ordinary traffic toward `n`, police and guests left out, one car a call. Up
    /// the way `setCarCount` goes, down by retiring the car furthest from the taxi (`retireCar`).
    func fitCarCount(_ n: Double) {
        let have = cars.reduce(0) { $0 + ($1.police || $1.guest ? 0 : 1) }
        let want = max(1, min(MAX_CARS, Int(jsRound(n))))
        if have < want { addCar() } else if have > want { retireCar() }
    }
    /// One ordinary car off the road, SPAWN_CLEARANCE from the taxi, plainly driving and in nobody's
    /// hands. The last ordinary car fills its slot and the last cop that one's, so the police stay a
    /// block at the tail. A wreck lying in the road is drawn in its slot, so its whole slot moves.
    @discardableResult private func retireCar() -> Bool {
        var car: Car? = nil
        var far = SPAWN_CLEARANCE
        let end = ambient.count - policeCars.count
        for k in 0..<max(0, end) {
            let c = ambient[k]
            if c.state != "drive" || c.crashed || c.staged || c.flat || c.skin != nil || c.passing || c.knock != nil || !c.route.isEmpty { continue }
            let d = hypot(c.x - taxi.x, c.z - taxi.z)
            if d > far { far = d; car = c }
        }
        guard let car else { return false }
        func fill(_ from: Int, _ to: Int) {
            if from == to { return }
            let moved = ambient[from]
            ambient[to] = moved
            moved.instanceIndex = to
            if moved.crashed { copySlot(from, to) } else { paint(moved, to) }
        }
        fill(end - 1, car.instanceIndex)
        if !policeCars.isEmpty {
            fill(ambient.count - 1, end - 1)
            policeCars.insert(policeCars.removeLast(), at: 0)
        }
        ambient.removeLast()
        car.instanceIndex = -1
        if let at = cars.firstIndex(where: { $0 === car }) { cars.remove(at: at) }
        countPolice()
        return true
    }
    private func addCar() {
        let before = cars.count
        let taxi = self.taxi
        spawnOne({ spot in
            if closedLanes.contains(spot.lane.id) { return false }
            let at = spot.lane.path.at(spot.s)
            return hypot(at.x - taxi.x, at.z - taxi.z) >= SPAWN_CLEARANCE
        }, truckChance: 0, classicChance: classicChance)
        if cars.count == before { return }
        let car = cars[cars.count - 1]
        let truckFronts = truckFrontCount
        if car.isTruck {
            car.instanceIndex = trucks.count
            trucks.append(car)
            paintTruck(car, car.instanceIndex)
            setCount(.trucks, trucks.count)
            setCount(.truckWheels, trucks.count * truckFronts)
            setCount(.truckBoxes, trucks.count)
            setCount(.truckBumpers, trucks.count * 2)
            setCount(.truckBrakeLights, trucks.count * LIGHT_PODS)
            setCount(.truckTurnSignalsLeft, trucks.count * LIGHT_PODS)
            setCount(.truckTurnSignalsRight, trucks.count * LIGHT_PODS)
        } else {
            let first = ambient.count - policeCars.count
            if !policeCars.isEmpty {
                let cop = policeCars.removeFirst()
                policeCars.append(cop)
                cop.instanceIndex = ambient.count
                ambient.append(cop)
                paint(cop, cop.instanceIndex)
                car.instanceIndex = first
                ambient[first] = car
            } else {
                car.instanceIndex = ambient.count
                ambient.append(car)
            }
            paint(car, car.instanceIndex)
            countPolice()
        }
    }

    // --- Police ------------------------------------------------------------------------------------

    @discardableResult func enterPolice(_ n: Int, near: XZ? = nil, behind: Bool = false) -> Int {
        var added = 0
        let taxi = self.taxi
        let fx = cos(taxi.yaw)
        let fz = -sin(taxi.yaw)
        for _ in 0..<max(0, n) {
            if ambient.count >= MAX_AMBIENT { break }
            let before = cars.count
            var ring = 0
            while ring < 12 && cars.count == before {
                let reach = PITCH + Double(ring) * PITCH * 0.5
                let ringNow = ring
                let cops = policeCars
                let nearNow = near ?? XZ(x: taxi.x, z: taxi.z)
                spawnOne({ spot in
                    if closedLanes.contains(spot.lane.id) { return false }
                    let at = spot.lane.path.at(spot.s)
                    if hypot(at.x - taxi.x, at.z - taxi.z) < SPAWN_CLEARANCE { return false }
                    if behind && ringNow < 4 && (at.x - taxi.x) * fx + (at.z - taxi.z) * fz > 0 { return false }
                    if hypot(at.x - nearNow.x, at.z - nearNow.z) > reach { return false }
                    return ringNow >= 6 || cops.allSatisfy { hypot($0.x - at.x, $0.z - at.z) >= self.ENTRY_SPREAD }
                })
                ring += 1
            }
            if cars.count == before { break }
            enlist(cars[cars.count - 1])
            added += 1
        }
        if added > 0 { countPolice() }
        return added
    }
    func enlist(_ car: Car) {
        car.isTruck = false
        car.police = true
        car.siren = true
        car.chase = 1
        let at = car.lane.path.at(car.s)
        car.x = at.x
        car.z = at.z
        car.yaw = dirYaw(car.d)
        car.prevSteerYaw = car.yaw
        car.instanceIndex = ambient.count
        ambient.append(car)
        policeCars.append(car)
        paint(car, car.instanceIndex)
    }
    func countPolice() {
        setCount(.cars, ambient.count)
        setCount(.carWheels, ambient.count * frontCount)
        setCount(.carBrakeLights, ambient.count * LIGHT_PODS)
        setCount(.carTurnSignalsLeft, ambient.count * LIGHT_PODS)
        setCount(.carTurnSignalsRight, ambient.count * LIGHT_PODS)
        setCount(.carSirenRed, ambient.count * LIGHT_PODS)
        setCount(.carSirenBlue, ambient.count * LIGHT_PODS)
        setCount(.carSirenHousing, ambient.count)
        setCount(.carPoliceCab, ambient.count)
        countCops()
        setCount(.carConvertible, ambient.count)
        setCount(.carWestfalia, ambient.count)
        setCount(.carConvertibleInterior, ambient.count)
        setCount(.carBumpers, ambient.count * 2)
    }
    /// Repaint a cop as frightened, or back in its livery (Game/Spook.swift).
    func scareCop(_ car: Car, _ on: Bool) {
        guard car.scared != on, car.instanceIndex >= 0, car.instanceIndex < ambient.count, ambient[car.instanceIndex] === car else { return }
        car.scared = on
        paint(car, car.instanceIndex)
    }
    @discardableResult func leavePolice(_ car: Car?) -> Bool {
        guard let car, let tail = ambient.last, car === tail, car.police else { return false }
        ambient.removeLast()
        if let at = cars.firstIndex(where: { $0 === car }) { cars.remove(at: at) }
        if let cop = policeCars.firstIndex(where: { $0 === car }) { policeCars.remove(at: cop) }
        car.police = false
        car.siren = false
        car.chase = 0
        car.pursuit = 0
        car.ram = false
        car.skin = nil
        car.patrol = false
        car.spooked = false
        car.scared = false
        car.beaten = false
        if !car.route.isEmpty { car.route.removeAll() }
        countPolice()
        return true
    }
    @discardableResult func swapAmbient(_ a: Car?, _ b: Car?) -> Bool {
        guard let a, let b, a !== b, a.police, b.police else { return false }
        let ia = a.instanceIndex
        let ib = b.instanceIndex
        guard ia >= 0, ib >= 0, ia < ambient.count, ib < ambient.count, ambient[ia] === a, ambient[ib] === b else { return false }
        ambient[ia] = b
        ambient[ib] = a
        a.instanceIndex = ib
        b.instanceIndex = ia
        paint(a, ib)
        paint(b, ia)
        return true
    }
    @discardableResult func retirePolice(_ car: Car) -> Bool {
        guard let at = policeCars.firstIndex(where: { $0 === car }) else { return false }
        let last = policeCars.count - 1
        if at != last {
            let tail = policeCars[last]
            policeCars[last] = car
            policeCars[at] = tail
            swapAmbient(car, tail)
        }
        return leavePolice(car)
    }
    func clearPolice() {
        var k = policeCars.count - 1
        while k >= 0 {
            if k < policeCars.count { leavePolice(policeCars[k]) }
            k -= 1
        }
        policeCars.removeAll()
    }

    // --- Guests and skins --------------------------------------------------------------------------

    func enterGuest(near: XZ, isTruck: Bool = true, accept: ((Lane, Double) -> Bool)? = nil, rings: Int = 12,
                    minReach: Double = 0, tries: Int = 1, clearance: Double = SPAWN_CLEARANCE) -> Car? {
        let before = cars.count
        let taxi = self.taxi
        var n = 0
        while n < rings * tries && cars.count == before {
            let ring = n / tries
            let reach = PITCH + Double(ring) * PITCH * 0.5
            spawnOne({ spot in
                if closedLanes.contains(spot.lane.id) { return false }
                if let accept, !accept(spot.lane, spot.s) { return false }
                let at2 = spot.lane.path.at(spot.s)
                if hypot(at2.x - taxi.x, at2.z - taxi.z) < clearance { return false }
                let d = hypot(at2.x - near.x, at2.z - near.z)
                return d <= reach && d >= minReach
            })
            n += 1
        }
        if cars.count == before { return nil }
        let car = cars[cars.count - 1]
        car.guest = true
        car.isTruck = isTruck
        if isTruck { car.colorIndex = truckPaint(car.colorIndex) }
        let at = car.lane.path.at(car.s)
        car.x = at.x
        car.z = at.z
        car.yaw = dirYaw(car.d)
        car.prevSteerYaw = car.yaw
        return car
    }
    func wearSkin(_ car: Car, _ draw: @escaping (SIMD3<Double>, SIMD4<Double>, Car) -> Void, _ root: AnyObject) {
        car.skin = draw
        car.skinRoot = root
        car.skinLamps = 0
        if !drawnRoots.contains(ObjectIdentifier(root)) { drawnRoots.append(ObjectIdentifier(root)) }
    }
    func unrootedSkins() -> Int { unrootedSkinCount }
    @discardableResult func retireGuest(_ car: Car?) -> Bool {
        guard let car, car.guest, let at = cars.firstIndex(where: { $0 === car }) else { return false }
        cars.remove(at: at)
        car.skin = nil
        car.skinRoot = nil
        car.guestWreck = nil
        car.guestMend = nil
        car.roadblock = 0
        if !car.route.isEmpty { car.route.removeAll() }
        return true
    }

    // --- Wrecks ------------------------------------------------------------------------------------

    @discardableResult func reviveWrecks() -> Int {
        var revived = 0
        var k = 0
        while k < cars.count {
            let car = cars[k]
            k += 1
            if !car.crashed || car.isTaxi || car.police || car.guest { continue }
            if reviveCar(car) { revived += 1 }
        }
        return revived
    }
    /// One of them, mid-run: a car the monster wheels flattened (Game/Rollover.swift). False if there was no room for it.
    func reviveCar(_ car: Car) -> Bool {
        let before = cars.count
        let taxi = self.taxi
        spawnOne({ spot in
            if closedLanes.contains(spot.lane.id) { return false }
            let at = spot.lane.path.at(spot.s)
            return hypot(at.x - taxi.x, at.z - taxi.z) >= SPAWN_CLEARANCE
        })
        if cars.count == before { return false }
        let fresh = cars.removeLast()
        car.revive(from: fresh)
        car.flat = false
        let at = car.lane.path.at(car.s)
        car.x = at.x
        car.z = at.z
        car.yaw = dirYaw(car.d)
        car.prevSteerYaw = car.yaw
        return true
    }
    /// Whether a flat car can drive on from where it lies: true, false for not yet, nil for one taken off the road (Game/Rollover.swift).
    func flatHasRoom(_ car: Car) -> Bool? {
        if !cars.contains(where: { $0 === car }) { return nil }
        return !cars.contains { o in o !== car && !o.crashed && !o.staged && !o.isTaxi && hypot(o.x - car.x, o.z - car.z) < CAR_LEN * 0.9 }
    }
    /// ...and off it goes, from a standstill.
    func unflatten(_ car: Car) {
        car.flat = false; car.crashed = false
        car.v = 0; car.stun = 0.25; car.knock = nil
        car.prevSteerYaw = car.yaw
        // A guest's body is somebody else's, which `guestWreck` hid.
        car.guestMend?()
    }
    func trimToStart() {
        if !policeCars.isEmpty { clearPolice() }
        func drop(_ car: Car) { if let at = cars.firstIndex(where: { $0 === car }) { cars.remove(at: at) } }
        while ambient.count > startAmbient { drop(ambient.removeLast()) }
        while trucks.count > startTrucks { drop(trucks.removeLast()) }
        countPolice()
        setCount(.trucks, trucks.count)
        setCount(.truckWheels, trucks.count * truckFrontCount)
        setCount(.truckBoxes, trucks.count)
        setCount(.truckBumpers, trucks.count * 2)
        setCount(.truckBrakeLights, trucks.count * LIGHT_PODS)
        setCount(.truckTurnSignalsLeft, trucks.count * LIGHT_PODS)
        setCount(.truckTurnSignalsRight, trucks.count * LIGHT_PODS)
    }
    /// wreckShell: the car is a wreck from here. Its instances collapse; the game draws the shell.
    @discardableResult func wreckShell(_ car: Car) -> WreckShell {
        car.crashed = true
        if car.guest {
            return WreckShell(position: car.posePosition, quaternion: car.poseQuaternion, car: car, guest: car.guestWreck?())
        }
        if car.isTaxi {
            taxiPose.brake = 0; taxiPose.turnLeft = 0; taxiPose.turnRight = 0
            taxiSignDoused = true
            onSignDouse?()
            return WreckShell(position: taxiPose.position, quaternion: taxiPose.quaternion, car: car)
        }
        let shell = car.skin != nil && car.skinPose != nil
            ? WreckShell(position: car.skinPose!.position, quaternion: car.skinPose!.quaternion, car: car)
            : WreckShell(position: car.posePosition, quaternion: car.poseQuaternion, car: car)
        collapseWreck(car)
        return shell
    }

    // --- Sealing, listeners ------------------------------------------------------------------------

    func sealJunction(_ i: Int, _ j: Int, _ on: Bool = true) {
        if on { sealed.insert("\(i),\(j)") } else { sealed.remove("\(i),\(j)") }
    }
    func isSealed(_ i: Int, _ j: Int) -> Bool { sealed.contains("\(i),\(j)") }
    func onTaxiLand(_ cb: @escaping (LandEvent) -> Void) { landListeners.append(cb) }
    func chaseSpeed() -> Double { CHASE_SPEED }
    func scatterSpeed() -> Double { SCATTER_SPEED }
    func chaseCornerSpeed() -> Double { CHASE_CORNER_SPEED }
    func chaseAccel() -> Double { CHASE_ACCEL }
    func ambientAccel() -> Double { ACCEL }
    func boostAccelTop() -> Double { BOOST_ACCEL }
    func modelOf(_ car: Car) -> String? { car.isTruck ? nil : car.police ? "police" : car.model }

    // --- What `update` asks of the frame -----------------------------------------------------------

    func streetIsClear(_ car: Car, _ street: Int, _ clearance: Double) -> Bool {
        let node = net.nodeById[car.lane.to]!
        for laneId in node.inbound {
            guard let lane = net.laneById[laneId], lane.phase == street else { continue }
            for other in approaching[lane.id] ?? [] {
                let gap = other.lane.length - other.s
                if gap >= 0 && gap < clearance { return false }
            }
        }
        return true
    }
    func rightOnRedClear(_ car: Car, _ sig: Approach) -> Bool { streetIsClear(car, sig.street, RIGHT_ON_RED_YIELD) }
    func stopSignClear(_ car: Car, _ t: Double) -> Bool {
        let node = net.nodeById[car.lane.to]!
        if let at = car.stopAt, at.node != node.id { car.stopAt = nil }
        if car.v > 0.05 { return false }
        if car.stopAt == nil { car.stopAt = (node.id, t) }
        let dwell = car.police || car.racer ? 0 : car.robo ? (car.roboDwell ?? ROBO_STOP_DWELL) : STOP_DWELL
        if t - car.stopAt!.t < dwell { return false }
        let street = car.lane.phase
        for other in cars {
            if other === car || other.crashed || other.staged { continue }
            if other.state != "turn" || other.turn?.node != node.id { continue }
            if net.laneById[other.turn!.inLane]?.phase != street { return false }
        }
        for laneId in node.inbound {
            guard let lane = net.laneById[laneId], lane.phase != street else { continue }
            var front: Car? = nil
            for other in approaching[lane.id] ?? [] where front == nil || other.s > front!.s { front = other }
            let since = (front?.stopAt?.node == node.id) ? front!.stopAt!.t : .infinity
            if t - since > STOP_DWELL + STOP_PATIENCE { continue }
            if since < car.stopAt!.t { return false }
            if since == car.stopAt!.t && front!.index < car.index { return false }
        }
        return true
    }
    func ringGapClear(_ car: Car) -> Bool {
        let node = net.nodeById[car.lane.to]!
        // A car part way round the junction is past its lane's end, so `streetIsClear` cannot see it. Where a street
        // crosses the ring instead of ending at it (the north row, `boxFirst`) the box itself is looked into as well.
        if node.boxFirst, cars.contains(where: { other in
            other !== car && !other.crashed && other.state == "turn" && other.turn?.node == node.id
                && net.laneById[other.turn!.inLane]?.phase != car.lane.phase
        }) { return false }
        return streetIsClear(car, node.priorityStreet, RING_YIELD)
    }
    func rollExit(_ car: Car, _ options: [Turn]) -> Turn? {
        let weighted: [(turn: Turn, w: Double)] = options.map { turn in
            let kind = turn.hand == "straight" ? 0 : turn.hand == "left" ? 2 : 1
            let w = kind == 0 && car.scatter > 0.5 ? SCATTER_STRAIGHT_W : TURN_WEIGHTS[kind]
            return (turn, closedLanes.contains(turn.outLane) ? 0 : w)
        }
        let total = weighted.reduce(0) { $0 + $1.w }
        var roll = rng.next() * total
        for option in weighted {
            roll -= option.w
            if roll <= 0 { return option.turn }
        }
        return options.first
    }
    struct StuntVerdict { var turn: Turn; var ahead: Turn?; var verdict: String }
    func stuntVerdict(_ car: Car) -> StuntVerdict? {
        guard let stunt = bridgeStunt, car === taxi, !car.route.isEmpty else { return nil }
        guard let onto = exitToward(net, car.lane, car.route[0]), stunt.laneIds.contains(onto.outLane), hardClosed(onto.outLane) else { return nil }
        let deck = net.laneById[onto.outLane]
        guard let ahead = deck.flatMap({ straightExit(net, $0) }) else { return StuntVerdict(turn: onto, ahead: nil, verdict: "refuse") }
        return StuntVerdict(turn: onto, ahead: ahead, verdict: stunt.gate(car))
    }
    func intentFor(_ car: Car) -> Turn? {
        if !car.route.isEmpty { return exitToward(net, car.lane, car.route[0]) }
        if car.intentLane != car.lane.id {
            car.intentLane = car.lane.id
            let turn = rollExit(car, car.lane.exits.map { net.turnById[$0]! })
            car.intentTurn = turn?.id
        }
        return car.intentTurn.flatMap { net.turnById[$0] }
    }
    func emitLand(_ car: Car, _ big: Bool = false, _ kind: String? = nil) {
        if landListeners.isEmpty { return }
        let event = LandEvent(x: car.x, z: car.z, yaw: car.yaw, v: car.v, deck: deckHeightAt(car.x, car.z).y, big: big, kind: kind)
        for cb in landListeners { cb(event) }
    }

    func warmup(_ seconds: Double, step: Double = 1.0 / 60) {
        var elapsed = 0.0
        while elapsed < seconds { update(step); elapsed += step }
    }
}
