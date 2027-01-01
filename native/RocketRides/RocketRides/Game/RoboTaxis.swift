import Foundation
import simd

// game/robotaxi.js: the robo-taxis, the driverless cabs that take the taxi's riders. Each is a guest
// in the traffic with `car.robo` set, drawn here through `wearSkin`. While its seat is empty it
// drives at the waiting rider it can reach soonest by road; if it stands at their corner first the
// rider gets in (`fares.steal`) and is driven to their drop-off. Ramming one stands it down for
// DOWN_SECONDS and throws whoever is aboard out onto the pavement ahead, the way the taxi was driving (`fares.robotSpill`).
//
// Three bodies (geometry/robofleet.js), each driving its own way (`FleetLook.style`): Blade first to the
// rider, Arrow with a seat for a second, Prism slow and the only one that takes a group.
//
//   off / hunt / board / ride / drop / down / leaving, as the web's file describes them.
//
// The default path only: Arcade's shifts bring them (`shiftFleet`), nothing in Story does. Not
// ported: the marks on the rider one is after (`?roboclaim=classic`) and the spawn beside a rider for the
// first lock's follow-cam (`?lockbeat=`, off by default), whose draws from the stream are only ever made under it.

enum RoboK {
    /// ROBO_COUNT: how many are about outside the race.
    static let COUNT = 2
    /// RACE: the rider race's fleet, the drop-offs each comes on after, and how they drive.
    static let RACE_COUNT = 3
    static let RACE_RAMP = [1, 4, 8]
    static let RACE_PACE = 0.78 / 0.55
    static let RACE_DWELL = STOP_DWELL
    /// DOWN_SECONDS: how long a ram stands one down.
    static let DOWN_SECONDS = 10.0
    /// FLEET_SCALE and FLEET_LEN (geometry/robofleet.js).
    static let SCALE = CAR_SCALE
    static let LEN = 5.6
    /// PALETTE.roboDown (palette.js); `roboGlow` is UrgencyPalette's.
    static let DOWN_HEX = "#FF8A1F"
    static let ARC_HEX = "#BFE9FF"
}

/// SHIFT_ROBOS: they roll out at shift `from`, as many as `ShiftPlan` says, and every shift after makes them
/// all quicker and shorter at the all-way stops.
enum SHIFT_ROBOS {
    static let from = ShiftPlan.firstShift(.robos), max = 4
    static let paceStep = 0.12, paceMax = 1.8, dwellStep = 0.15, dwellMin = 0.4
}
struct ShiftFleet { var count: Int; var pace: Double; var dwell: Double }
/// How many robo-taxis shift `n` has out, and how they drive.
func shiftRobos(_ n: Int) -> ShiftFleet {
    let past = n - SHIFT_ROBOS.from
    if past < 0 { return ShiftFleet(count: 0, pace: RoboK.RACE_PACE, dwell: RoboK.RACE_DWELL) }
    return ShiftFleet(count: ShiftPlan.planned(.robos, n),
                      pace: min(SHIFT_ROBOS.paceMax, RoboK.RACE_PACE + SHIFT_ROBOS.paceStep * Double(past)),
                      dwell: RoboK.RACE_DWELL * max(SHIFT_ROBOS.dwellMin, 1 - SHIFT_ROBOS.dwellStep * Double(past)))
}

/// `STYLES`: what each body is for. `pace`, `zip` and `dwell` multiply the shift's own.
struct RoboStyle {
    var pace: Double, zip: Double, dwell: Double, seats: Int, groups: Bool
}
/// geometry/robofleet.js: the three bodies, and what of their shape the game reads.
enum FleetLook: String, CaseIterable {
    case arrow, blade, prism       // FLEET_LOOKS' order
    var style: RoboStyle {
        switch self {
        case .blade: return RoboStyle(pace: 1.3, zip: 2, dwell: 0.6, seats: 1, groups: false)
        case .arrow: return RoboStyle(pace: 1, zip: 1, dwell: 1, seats: 2, groups: false)
        case .prism: return RoboStyle(pace: 0.85, zip: 0.8, dwell: 1.1, seats: 1, groups: true)
        }
    }
    /// `spec.fin`: where the sign stands on the roof, and half its height.
    var foot: SIMD3<Double> {
        switch self {
        case .blade: return SIMD3(-0.74 - 0.09, 1.69, 0)
        case .arrow: return SIMD3(-0.78 - 0.09, 2.67, 0)
        case .prism: return SIMD3(-0.05 - 0.09, 2.72, 0)
        }
    }
    var signHalf: Double { 1.4 * (self == .blade ? 0.4 : 0.44) / 2 }
    /// `rig.signX`, `rig.signY`: its middle, ahead of the car's own and over the road, for the sparks.
    var signX: Double { foot.x * RoboK.SCALE }
    var signY: Double { (foot.y + signHalf) * RoboK.SCALE }
    /// `spec.door.half`, and whether it is one leaf that lifts.
    var doorHalf: Double { self == .blade ? 0.74 : self == .arrow ? 0.68 : 0.8 }
    var lifts: Bool { self == .blade }
    /// `spec.wheels`' radii, the front pair then the rear.
    var wheelR: (front: Double, rear: Double) { self == .blade ? (0.42, 0.5) : (0.52, 0.52) }
    /// main.js `roboLooks`: shuffled a run, so the first to turn up is not always the same car.
    static func shuffled(_ rng: Rng) -> [FleetLook] {
        allCases.map { ($0, rng.next()) }.sorted { $0.1 < $1.1 }.map { $0.0 }
    }
}
/// An Arrow with a rider aboard only goes for another this many blocks of road away or nearer, and looks
/// round for one this often on the way to the first one's drop-off.
private let SECOND_LEGS = 5
private let SECOND_EVERY = 1.0
/// The neon pulses between full orange and black over this many seconds.
private let DOWN_PULSE = 0.8
private let STATIC_FPS = 16.0
private let ARC_WAYS = 5
private let SPARK_EVERY = 0.45
private let LURCH_ROLL = 0.16
private let LURCH_TWITCH = 0.06
private let LURCH_STIFF = 260.0
/// Seconds between one car's float and the next one's, so the heads over them do not nod together.
private let HEADS_APART = 0.7
private let LURCH_DAMP = 9.0
private let DROP_HOLD = 1.6
private let ENTER_GAP = 8.0
private let ROBO_RESPAWN_WAIT = 25.0
private let BOARD_HOLD = BOARD_SECONDS + 0.4
private let ROBO_FADE_TIME = 0.8
private let DOOR_OPEN = 1.25
private let DOOR_BOARD_FROM = 0.3 * BOARD_SECONDS
private let DOOR_BOARD_TO = 0.6 * BOARD_SECONDS
private let DOOR_SHUT = 0.25
private let DOOR_DROP_OPEN = 0.25
private let DOOR_DROP_SHUT_AT = 1.1

/// What `guestWreck` hands the crash: the shell where it stood. A wreck's lamps are dark.
final class RoboWreck: GuestWreck {}

/// The sign on the roof (geometry/robofleet.js `tickSign`): up while the car is free and gone while
/// somebody is aboard, on the player's own roof sign's pop and flip.
private struct SignPop {
    static let IN = 0.5, RISE = 1.1, STRETCH = 0.55, LAND_SQUASH = 0.4     // geometry/roofsign.js
    var up = true, u = 1.0, size = 1.0, landed = 1.0
    /// Have it up (or away), `dt` seconds on. Infinity lands it there at once.
    mutating func tick(_ want: Bool, _ dt: Double) {
        if want != up {
            up = want
            if u == 1 { u = 0; size = up ? 0 : 1 }
        } else if u == 1 && landed > 1 { return }
        if u < 1 {
            u = min(1, u + dt / SignPop.IN)
            size = min(1, size + 3 * dt / SignPop.IN)
            if !up { size = min(size, 3 * (1 - u)) }
            landed = dt == .infinity ? 9 : 0
            if u == 1 { size = up ? 1 : 0 }
        } else { landed = min(landed + dt, 9) }
    }
    /// `poseSign`: how big it is across and up, how far off the roof and how far round.
    var pose: (shown: Bool, wide: Double, tall: Double, rise: Double, flip: Double) {
        let flying = u < 1
        let grown = max(0.001, size * (2 - size))
        let stretch = flying ? 1 + SignPop.STRETCH * abs(1 - 2 * u)
            : up ? 1 - SignPop.LAND_SQUASH * exp(-5.5 * landed) * cos(15 * landed) : 1
        return (flying || up, grown / stretch.squareRoot(), grown * stretch,
                flying ? SignPop.RISE * 4 * u * (1 - u) : 0, flying ? -Double.pi * 2 * u * u * (3 - 2 * u) : 0)
    }
}

/// One robo-taxi: its state, its rig, and its place on the crash replay's tape.
final class RoboTaxi: TapedGuest {
    let k: Int
    let look: FleetLook
    let style: RoboStyle
    fileprivate(set) var car: Car? = nil
    fileprivate(set) var phase = "off"
    /// Seconds in the current phase.
    fileprivate(set) var t = 0.0
    /// The rider it is after.
    fileprivate(set) var target: Fare? = nil
    /// Who is aboard, and which of them it is driving home.
    fileprivate(set) var rides: [FareRide] = []
    fileprivate var trip: FareRide? = nil
    /// Once it has filled up it takes everybody home first.
    fileprivate var filled = false
    fileprivate var lookAt = 0.0
    var ride: FareRide? { rides.first }
    fileprivate var arrived = false
    fileprivate(set) var goal: XZ? = nil
    fileprivate(set) var claimedAt = 0.0
    fileprivate(set) var fade = 0.0
    fileprivate var fading = 0.0
    fileprivate(set) var wait: Double
    fileprivate var resume = "hunt"
    fileprivate(set) var down = 0.0
    fileprivate var sparkIn = 0.0
    fileprivate(set) var lurch = 0.0
    fileprivate var lurchV = 0.0, lurchSide = 1.0, twitch = 0.0
    fileprivate var door = (side: 0, angle: 0.0)
    fileprivate var roll = 0.0
    fileprivate var lastPos: SIMD3<Double>? = nil

    // The rig: the group the skin poses, and what moves inside it.
    fileprivate(set) var rigPosition = SIMD3<Double>(0, 0, 0)
    fileprivate(set) var rigQuaternion = identityQ
    fileprivate(set) var shellVisible = false
    /// The front pair of wheels then the rear, each `rotation` (0, steer, roll) in 'YZX'.
    fileprivate(set) var wheelQ = [SIMD4<Double>](repeating: identityQ, count: 4)
    /// The doors' opening, the -z flank's then the +z's; 0 is shut, and hidden.
    fileprivate(set) var doorAngle = [0.0, 0.0]
    /// The fin and the strips: the hue, and how lit each is.
    fileprivate(set) var glowHex = UrgencyPalette.roboGlow, bandHex = UrgencyPalette.roboGlow
    fileprivate(set) var glowLevel = 1.0, bandLevel = 1.0
    /// People lit on the glass.
    fileprivate(set) var heads = 0
    fileprivate var sign = SignPop()
    fileprivate var signShown = true
    /// Its picture gone: the noise on the sign (which of `robo-static`'s frames), and the electricity off
    /// it (which way it jumps, nil between flickers). `zapAt` is the phase clock at the last jump.
    fileprivate(set) var dark = false
    fileprivate var zapAt = -1.0
    fileprivate(set) var arcWay: Int? = nil
    fileprivate var noiseTick = -1, noiseFrame = 0
    fileprivate(set) var pieVisible = false
    fileprivate(set) var piePosition = SIMD3<Double>(0, 0, 0)
    /// The mark is this many heads (`group1`...`group3`, Game/RiderGlyph.swift), or 0 for the pie; and the
    /// time they float and turn by.
    fileprivate(set) var markHeads = 0
    fileprivate var markTime = 0.0
    /// The heads slid to the edge of the frame while the car is out of it (robotaxi.js `marks`), as a waiting
    /// rider's icon is (`FareMarker.setShift`).
    private var markShift = SIMD3<Double>(0, 0, 0), markScale = 1.0, markFade = 0.0
    func setShift(_ offset: SIMD3<Double>, scale: Double = 1, fade: Double = 0) { markShift = offset; markScale = scale; markFade = fade }
    /// The heads: a copy of a rider's question mark and its outline, wearing the glyph's vertices, as the
    /// fare markers' own are (Game/FaresPose.swift).
    fileprivate var headsFill: KitNode?, headsRim: KitNode?
    /// The glyph up now, for `Game.geometries()`.
    var glyph: String? { pieVisible && markHeads > 0 && headsFill != nil ? "group\(markHeads)" : nil }
    fileprivate(set) var lastWreck: RoboWreck? = nil

    fileprivate let group: KitNode?, shell: KitNode?, body: KitNode?, pie: KitNode?
    private let glow: KitNode?, band: KitNode?, word: KitNode?, signNode: KitNode?
    private let ends: KitNode?, plainEnds: KitNode?
    /// One a head count, a way to jump, a frame of noise. The web swaps one mesh's geometry; the kit
    /// (tools/rrsc.mjs `standRoboFleet`) holds a mesh for each, `robo-arcs`, `robo-arcs-1` and so on.
    private let people: [KitNode], arcs: [KitNode], noise: [KitNode]
    private let wheels: [KitNode], cabins: [KitNode], pivots: [[KitNode]], faders: [KitNode]
    private let painter: GuestWreckPainter?
    var kitGroup: KitNode? { group }

    fileprivate init(k: Int, look: FleetLook, wait: Double, kit: Kit?, rig: (group: KitNode, pie: KitNode?)?) {
        self.k = k; self.look = look; self.wait = wait
        style = look.style
        let g = rig?.group
        let sh = g.flatMap { kit?.children(of: $0).first }
        let under = g.flatMap { kit?.descendants(of: $0) } ?? []
        func one(_ name: String) -> KitNode? { under.first { $0.name == name } }
        func frames(_ name: String) -> [KitNode] {
            guard let first = one(name) else { return [] }
            return [first] + (1..<16).compactMap { one("\(name)-\($0)") }
        }
        group = g; shell = sh; pie = rig?.pie
        body = one("robo-body"); glow = one("robo-fin"); band = one("robo-strips"); word = one("robo-word")
        signNode = one("robo-sign"); ends = one("robo-ends"); plainEnds = one("robo-ends-plain")
        people = frames("robo-passenger"); arcs = frames("robo-arcs"); noise = frames("robo-static")
        wheels = under.filter { $0.name == "robo-wheel" }
        cabins = under.filter { $0.name == "robo-cabin" }
        let leaves = under.filter { $0.name == "robo-leaf" }
        let hung = leaves.compactMap { l in kit.map { $0.nodes[l.parent] } }
        let each = look.lifts ? 1 : 2
        pivots = hung.count == 2 * each ? [Array(hung[..<each]), Array(hung[each...])] : []
        let lamps = [glow, band, word, ends, plainEnds].compactMap { $0 } + people + arcs + noise
        faders = [body].compactMap { $0 } + wheels + leaves + cabins + lamps
        painter = GuestWreckPainter(kit: kit, group: g, shell: sh, hidden: lamps)
    }
    var bound: Bool { body != nil && wheels.count == 4 && signNode != nil && !people.isEmpty && !pivots.isEmpty && pie != nil }

    /// `skinFor(robo)`: the traffic's render pass hands the pose here in place of an instance.
    fileprivate func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        rigPosition = pos
        rigQuaternion = lurch == 0 ? quat : multiplyQuaternions(quat, streetAxisAngle(SIMD3(1, 0, 0), lurch))
        let moved = lastPos.map { min(simd_length(pos - $0), 1) } ?? 0
        lastPos = pos
        roll -= (car.v < 0 ? -1 : 1) * moved / RoboK.SCALE
        let r = look.wheelR
        for n in wheelQ.indices {
            wheelQ[n] = streetQuat(0, n < 2 ? car.wheelAngle : 0, roll / (n < 2 ? r.front : r.rear), order: "YZX")
        }
    }

    /// `wreckFor(robo)`: the shell where it stands, for the crash to keep; the live one hides.
    fileprivate func wreck() -> RoboWreck {
        let w = RoboWreck(position: rigPosition, quaternion: rigQuaternion)
        shellVisible = false
        lastWreck = w
        return w
    }

    /// Which flank of the car faces world point `p`: +1 its +z flank, -1 the other.
    fileprivate func sideToward(_ p: XZ) -> Int {
        let q = rigQuaternion
        return applyQuaternion(SIMD3(p.x, 0, p.z) - rigPosition, SIMD4(-q.x, -q.y, -q.z, q.w)).z < 0 ? -1 : 1
    }

    /// geometry/robofleet.js `setDoor`.
    fileprivate func setDoor(_ side: Int, _ angle: Double) {
        for (n, s) in [-1, 1].enumerated() { doorAngle[n] = s == side && angle > 0 ? angle : 0 }
    }

    fileprivate func zap(_ t: Double) { zapAt = t }
    /// `setDown`: the word gives way to noise, and three flickers of electricity after each jump.
    fileprivate func setDown(_ down: Bool, _ t: Double = 0) {
        dark = down
        arcWay = nil
        if !down { return }
        let since = t - zapAt
        let beat = Int((since / 0.055).rounded(.down))
        if since >= 0 && beat < 6 && beat % 2 == 0 { arcWay = (Int((zapAt * 37).rounded(.down)) + beat / 2) % ARC_WAYS }
        let tick = Int((t * STATIC_FPS).rounded(.down))
        // The web repaints every square at random; here it is any baked frame but the last.
        if tick != noiseTick {
            noiseTick = tick
            if noise.count > 1 { noiseFrame = (noiseFrame + Int.random(in: 1..<noise.count)) % noise.count }
        }
    }
    fileprivate func tickSign(_ up: Bool, _ dt: Double) {
        sign.tick(up, dt)
        signShown = sign.pose.shown
    }

    /// What the web writes to its objects each frame.
    fileprivate func pose() {
        group?.streetSet(position: rigPosition)
        group?.streetSet(quaternion: rigQuaternion)
        group?.streetSet(scale: SIMD3(repeating: RoboK.SCALE))
        shell?.visible = shellVisible
        for (n, w) in wheels.enumerated() { w.streetSet(quaternion: wheelQ[n]) }
        for (n, flank) in pivots.enumerated() {
            let angle = doorAngle[n]
            if n < cabins.count { cabins[n].visible = angle > 0 }
            for (l, pivot) in flank.enumerated() {
                pivot.visible = angle > 0
                if angle <= 0 { continue }
                if look.lifts { pivot.setEuler(n == 0 ? angle : -angle, 0, 0) }
                else { pivot.position.x = Float((l == 0 ? -1 : 1) * (angle / DOOR_OPEN) * look.doorHalf * 0.86) }
            }
        }
        let strips = hexLinear(bandHex) * Float(bandLevel)
        glow?.visible = true
        glow?.materialColor = hexLinear(glowHex) * Float(glowLevel)
        band?.visible = true
        band?.materialColor = strips
        // The tail and headlamps are painted per vertex: down, a white copy of them takes the strips' colour.
        ends?.visible = !dark || plainEnds == nil
        ends?.materialColor = dark ? strips : SIMD3(1, 1, 1)
        plainEnds?.visible = dark
        plainEnds?.materialColor = strips
        for (n, p) in people.enumerated() { p.visible = heads > 0 && n == min(heads, people.count) - 1 }
        for (n, a) in arcs.enumerated() { a.visible = arcWay.map { n == $0 % arcs.count } ?? false }
        word?.visible = !dark
        for (n, f) in noise.enumerated() { f.visible = dark && n == noiseFrame }
        if let signNode {
            let p = sign.pose
            signNode.visible = signShown
            signNode.streetSet(scale: SIMD3(p.wide, p.tall, p.wide))
            signNode.streetSet(position: look.foot + SIMD3(0, look.signHalf * p.tall + p.rise, 0))
            signNode.setEuler(0, 0, p.flip)
        }
        for part in faders { part.dissolve = true; part.opacity = Float(fade) }
        if let pie {
            pie.visible = pieVisible && glyph == nil
            pie.streetSet(position: piePosition)
            pie.fill = 0                       // `setFill(1)`: always full
        }
        headsFill?.visible = glyph != nil
        if let kind = glyph, let fill = headsFill {
            fill.geometryKey = RiderGlyph.key(kind, rim: false)
            headsRim?.geometryKey = RiderGlyph.key(kind, rim: true)
            let turn = RiderGlyph.turn(markTime)
            fill.streetSet(position: piePosition + SIMD3(0, RiderGlyph.float(markTime), 0) + turn.slide + markShift)
            fill.streetSet(scale: SIMD3(repeating: markScale))
            for n in [fill, headsRim].compactMap({ $0 }) { n.opacity = Float(1 - markFade) }
            let q = turn.quaternion
            fill.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            // One hue at two strengths, in place of the question mark's own emissive.
            let hue = hexLinear(UrgencyPalette.roboGlow)
            fill.materialColor = hue
            fill.glow = 0
            fill.lift = hue * Float(Diamond.EMISSIVE)
        }
        // The wreck's clone is the live group posed as it, scale and all.
        painter?.pose(lastWreck)
    }

    var tapeRoot: AnyObject { group ?? self }
    private(set) lazy var tapeParts: [GuestTapePart] = {
        var out: [GuestTapePart] = [
            .pose({ [unowned self] in rigPosition }, { [unowned self] in rigPosition = $0 },
                  { [unowned self] in rigQuaternion }, { [unowned self] in rigQuaternion = $0 }),
            .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
            .shown({ [unowned self] in signShown }, { [unowned self] in signShown = $0 }),
            .shown({ [unowned self] in dark }, { [unowned self] in dark = $0 }),
            .shown({ [unowned self] in heads > 0 }, { [unowned self] in heads = $0 ? max(1, heads) : 0 }),
        ]
        for n in wheelQ.indices {
            out.append(GuestTapePart(quaternion: { [unowned self] in wheelQ[n] }, setQuaternion: { [unowned self] in wheelQ[n] = $0 }))
        }
        for n in doorAngle.indices {
            out.append(.turn(0, { [unowned self] in -doorAngle[n] }, { [unowned self] in doorAngle[n] = max(0, -$0) }))
        }
        return out
    }()
}

final class RoboTaxis {
    struct State { var stolen = 0, delivered = 0, spilled = 0; var clock = 0.0 }
    struct Options {
        /// True while nothing should come on.
        var blocked: () -> Bool = { false }
        /// `-robotaxi soon`: on the map from the start, the whole race fleet, no ramp.
        var soon = false
        var race: () -> Bool = { false }
        /// The ride share's fleet and gap (Game/RideShare.swift), for a race with no shift.
        var fleetSize: (() -> Int)? = nil
        var spawnGap: (() -> Double)? = nil
        var onDelivered: (RoboTaxi) -> Void = { _ in }
        /// A shower as one goes down (`true`), then a pop every half second or so.
        var onSpark: (Car, RoboTaxi, Bool) -> Void = { _, _, _ in }
        /// The bodies the fleet wears, dealt round in order.
        var looks = FleetLook.allCases
        /// The shift's own count and drive, or nil when no shift is running.
        var shiftFleet: () -> ShiftFleet? = { nil }
        /// Off duty between shifts: nobody is theirs to take, so they cruise.
        var offDuty: () -> Bool = { false }
    }
    let robos: [RoboTaxi]
    private(set) var state = State()
    private let rng: Rng
    private let traffic: Traffic
    private let fares: FareSystem
    private let o: Options

    /// `createRoboTaxis`. The kit holds the bodies as `robofleet-<look>` (tools/rrsc.mjs `standRoboFleet`), and
    /// each of the bake's own rigs as a top-level `robotaxi` group followed by its claim ring and its pie, both
    /// unnamed. Those give the pies, and the bodies too where there is no `robofleet` (tools/streettrace).
    init(kit: Kit?, rng: Rng, traffic: Traffic, fares: FareSystem, options: Options) {
        self.rng = rng; self.traffic = traffic; self.fares = fares; o = options
        let built = max(RoboK.COUNT, RoboK.RACE_COUNT, SHIFT_ROBOS.max)
        let looks = (0..<built).map { options.looks[$0 % options.looks.count] }
        var rigs: [(group: KitNode, pie: KitNode?)] = []
        if let kit {
            for (at, i) in kit.roots.enumerated() where kit.nodes[i].name == "robotaxi" && rigs.count < built {
                let after = kit.roots[(at + 1)...].prefix(2).map { kit.nodes[$0] }
                let pie = after.count == 2 && after.allSatisfy({ $0.name.isEmpty && $0.type == "Mesh" }) ? after[1] : nil
                rigs.append((kit.nodes[i], pie))
            }
            if let first = rigs.first {
                while rigs.count < built { rigs.append((kit.clone(first.group), first.pie.map { kit.clone($0) })) }
            }
            // The clones first, off bodies nothing has posed yet.
            var worn: Set<FleetLook> = []
            for k in rigs.indices.reversed() {
                guard let fleet = kit.node("robofleet-\(looks[k].rawValue)") else { continue }
                rigs[k].group.visible = false
                let last = !looks[..<k].contains(looks[k])
                rigs[k].group = last ? fleet : kit.clone(fleet)
                worn.insert(looks[k])
            }
            for look in FleetLook.allCases where !worn.contains(look) { kit.node("robofleet-\(look.rawValue)")?.visible = false }
        }
        let soon = options.soon
        let mystery = kit?.node("mystery")
        robos = (0..<built).map { k in
            RoboTaxi(k: k, look: looks[k], wait: soon ? 1 + Double(k) * 3 : Double(k) * ENTER_GAP, kit: kit, rig: k < rigs.count ? rigs[k] : nil)
        }
        if let kit, let mystery {
            // At the top of the tree: the fare marker it is copied from moves and hides with its rider.
            let rim = kit.children(of: mystery).first
            for robo in robos {
                let fill = kit.cloneToTop(mystery)
                robo.headsFill = fill
                robo.headsRim = rim.map { kit.clone($0, under: fill) }
                for n in [fill, robo.headsRim].compactMap({ $0 }) { n.dissolve = true }
            }
        }
        pose()
    }
    /// The rigs the kit could not dress, for the app's log.
    var missing: Int { robos.filter { !$0.bound }.count }

    private func shiftNow() -> ShiftFleet? { o.race() ? o.shiftFleet() : nil }
    private func fleet() -> Int {
        if !o.race() { return RoboK.COUNT }
        if o.soon { return RoboK.RACE_COUNT }
        if let s = shiftNow() { return min(robos.count, s.count) }
        if let f = o.fleetSize { return min(robos.count, f()) }
        return RoboK.RACE_RAMP.filter { fares.state.delivered >= $0 }.count
    }
    private func respawnWait() -> Double { o.race() ? o.spawnGap?() ?? ROBO_RESPAWN_WAIT : ROBO_RESPAWN_WAIT }
    private func surplus(_ robo: RoboTaxi) -> Bool {
        o.race() && (o.fleetSize != nil || shiftNow() != nil) && !o.soon && robo.k >= fleet()
    }

    /// The shift's (or the race's) drive, in this body's own style.
    private func drive(_ robo: RoboTaxi, _ car: Car, _ pace: Double, _ dwell: Double) {
        car.roboPace = pace * robo.style.pace
        car.roboDwell = dwell * robo.style.dwell
    }
    /// Who this one may take: only a Prism has the seats for a group.
    private func wanted(_ robo: RoboTaxi) -> [Fare] { fares.stealable(groups: robo.style.groups) }

    @discardableResult private func spawn(_ robo: RoboTaxi) -> Bool {
        let riders = wanted(robo)
        let near: XZ
        if riders.isEmpty { near = randomJunction().at } else { near = kerbFor(rng.pick(riders)) }
        guard let car = traffic.enterGuest(near: near, isTruck: false) else { return false }
        car.robo = true
        car.roboZip = robo.style.zip
        // Longer than the car the traffic model takes it for, so it queues and is hit at its own length.
        car.len = RoboK.LEN
        if o.race() {
            let shift = shiftNow()
            drive(robo, car, shift?.pace ?? RoboK.RACE_PACE, shift?.dwell ?? RoboK.RACE_DWELL)
        } else { drive(robo, car, 1, ROBO_STOP_DWELL) }
        car.v = ROBO_SPEED * (car.roboPace ?? 1)
        car.prevV = car.v
        car.route = []
        traffic.wearSkin(car, { [unowned robo] p, q, c in robo.skin(p, q, c) }, robo.tapeRoot)
        car.guestWreck = { [unowned robo] in robo.wreck() }
        car.guestMend = { [unowned robo] in robo.lastWreck = nil; robo.shellVisible = true }
        robo.lastWreck = nil      // one group: a new car takes it back from a wreck still lying
        robo.car = car
        robo.rigPosition = SIMD3(car.x, 0, car.z)
        robo.shellVisible = true
        robo.tickSign(true, .infinity)
        robo.fade = 0
        robo.fading = 1
        setPhase(robo, "hunt")
        return true
    }

    private func randomJunction() -> (at: XZ, i: Int, j: Int) {
        let n = rng.pick(traffic.net.nodes.filter { $0.gi >= 0 })     // `n.gi != null`: RoadNet loads a null as -1
        return (XZ(x: lineX(n.gi), z: lineZ(n.gj)), n.gi, n.gj)
    }

    private func dropRoute(_ car: Car) { car.route = []; car.routeConsumed = false }
    private func setPhase(_ robo: RoboTaxi, _ phase: String) {
        robo.phase = phase
        robo.t = 0
        robo.lookAt = SECOND_EVERY
        if robo.rides.isEmpty { robo.filled = false }
        robo.target = nil
        robo.arrived = false
        robo.goal = nil
        if let car = robo.car { dropRoute(car) }
    }

    /// Legs of road to junction (i, j) from the junction ahead. They never turn round.
    private func legsTo(_ car: Car, _ i: Int, _ j: Int) -> Int { findRoute(planOrigin(car), (i, j), .service)?.count ?? Int.max }
    /// Seats taken, a group counting once: it is one booking.
    private func full(_ robo: RoboTaxi) -> Bool { robo.rides.count >= robo.style.seats }
    /// Whether to go for somebody else before the ones aboard get home.
    private func roomFor(_ robo: RoboTaxi) -> Bool { !robo.rides.isEmpty && !full(robo) && !robo.filled && !o.offDuty() }
    /// Boarded, dropped somebody off, or lost the rider it was after: a second rider if there is a seat and
    /// one close by, then everybody aboard to where they are going, then hunting again.
    private func next(_ robo: RoboTaxi, _ car: Car) {
        let second = roomFor(robo) ? choose(robo, car, SECOND_LEGS) : nil
        setPhase(robo, !robo.rides.isEmpty && second == nil ? "ride" : "hunt")
        if let second { robo.target = second; robo.claimedAt = state.clock }
    }

    /// The rider this one can reach soonest, by road, that no other has claimed, no more than `most` legs
    /// away. A Prism puts any group ahead of anybody on their own.
    private func choose(_ robo: RoboTaxi, _ car: Car, _ most: Int = .max) -> Fare? {
        let taken = robos.filter { $0 !== robo }.compactMap { $0.target }
        var best: Fare? = nil
        var bestLegs = Int.max
        var bestD = Double.infinity
        let open = wanted(robo).filter { fare in !taken.contains { $0 === fare } }
        let groups = open.filter { $0.party > 1 }
        for fare in groups.isEmpty ? open : groups {
            let legs = legsTo(car, fare.pickup.i, fare.pickup.j)
            if legs > most { continue }
            let kerb = kerbFor(fare)
            let d = hypot(kerb.x - car.x, kerb.z - car.z)
            if legs < bestLegs || (legs == bestLegs && d < bestD) { bestLegs = legs; bestD = d; best = fare }
        }
        return best
    }

    /// The junction ahead of a robo-taxi with an empty seat and nobody to go for, or nil.
    func hailer() -> Spot? {
        if o.offDuty() { return nil }
        for r in robos {
            if let car = r.car, r.phase == "hunt", r.target == nil, r.rides.isEmpty, !car.flat, !surplus(r) { return Spot(i: car.i, j: car.j) }
        }
        return nil
    }

    /// Re-plan only once it has run out of route, never per frame.
    private func steer(_ car: Car, _ i: Int, _ j: Int) {
        if !car.route.isEmpty { return }
        if let route = findRoute(planOrigin(car), (i, j), .service), !route.isEmpty {
            car.route = route
            car.routeConsumed = false
        }
    }
    private func wander(_ robo: RoboTaxi, _ car: Car) {
        if !car.route.isEmpty { return }
        let to = randomJunction()
        robo.goal = to.at
        steer(car, to.i, to.j)
    }
    private func letGo(_ robo: RoboTaxi, _ car: Car) {
        robo.target = nil
        dropRoute(car)
        car.roadblock = 0
        robo.arrived = false
    }

    private func hunt(_ robo: RoboTaxi, _ car: Car, _ dt: Double) {
        // A claim lapses when the rider leaves the board any way at all.
        if let t = robo.target, !wanted(robo).contains(where: { $0 === t }) {
            letGo(robo, car)
            // Beaten to a second rider: the first is still waiting to get where they are going.
            if !robo.rides.isEmpty { next(robo, car); return }
        }
        if o.offDuty() {
            if robo.target != nil { letGo(robo, car) }
            if !robo.rides.isEmpty { next(robo, car); return }
            wander(robo, car)
            return
        }
        if robo.target == nil {
            robo.target = choose(robo, car)
            if robo.target != nil { robo.claimedAt = state.clock }
        }
        guard let fare = robo.target else { wander(robo, car); return }
        robo.goal = kerbFor(fare)
        if stoppedAt(robo, car, fare.pickup.i, fare.pickup.j) {
            if let ride = fares.steal(fare, car) {
                robo.door.side = robo.sideToward(kerbFor(fare))
                robo.target = nil
                robo.arrived = false
                robo.rides.append(ride)
                if full(robo) { robo.filled = true }
                state.stolen += 1
                robo.phase = "board"
                robo.t = 0
            }
            return
        }
        robo.t += dt
    }

    /// Drive at junction (i, j) and stop at its hold line; true once standing there.
    private func stoppedAt(_ robo: RoboTaxi, _ car: Car, _ i: Int, _ j: Int) -> Bool {
        let left = car.lane.length - car.s
        if !robo.arrived {
            robo.arrived = car.state == "drive" && car.i == i && car.j == j && left - stopDistance(car.v) < STOP_SETBACK + 1
        }
        if !robo.arrived { steer(car, i, j); return false }
        car.roadblock = .infinity
        return car.v < 0.1
    }

    private func rideOn(_ robo: RoboTaxi, _ car: Car) {
        if !robo.arrived && roomFor(robo) && robo.t >= robo.lookAt {
            robo.lookAt = robo.t + SECOND_EVERY
            if let second = choose(robo, car, SECOND_LEGS) {
                setPhase(robo, "hunt")
                robo.trip = nil
                robo.target = second
                robo.claimedAt = state.clock
                return
            }
        }
        // With two aboard, whoever is nearer to home, settled once and kept to.
        if robo.trip == nil {
            var nearest = Int.max
            for ride in robo.rides {
                let legs = robo.rides.count < 2 ? 0 : legsTo(car, ride.dropoff.i, ride.dropoff.j)
                if robo.trip == nil || legs < nearest { nearest = legs; robo.trip = ride }
            }
        }
        guard let ride = robo.trip else { return }
        let (i, j) = (ride.dropoff.i, ride.dropoff.j)
        let kerb = cornerFor(i, j)
        robo.goal = kerb
        if !stoppedAt(robo, car, i, j) { return }
        fares.robotDropoff(ride, car)
        robo.door.side = robo.sideToward(kerb)
        robo.rides.removeAll { $0 === ride }
        robo.trip = nil
        robo.phase = "drop"
        robo.t = 0
        state.delivered += 1
        o.onDelivered(robo)
    }

    /// The door's angle for this frame, off the phase clock.
    private func doorAngle(_ robo: RoboTaxi) -> Double {
        let t = robo.t
        func ease(_ u: Double) -> Double { 1 - (1 - u) * (1 - u) }
        func shut(_ since: Double) -> Double { let u = max(0, 1 - since / DOOR_SHUT); return DOOR_OPEN * (u * u) }
        if robo.phase == "board" {
            if t < DOOR_BOARD_FROM { return 0 }
            if t < BOARD_SECONDS { return DOOR_OPEN * ease(min(1, (t - DOOR_BOARD_FROM) / (DOOR_BOARD_TO - DOOR_BOARD_FROM))) }
            return shut(t - BOARD_SECONDS)
        }
        if robo.phase == "drop" {
            if t < DOOR_DROP_SHUT_AT { return DOOR_OPEN * ease(min(1, t / DOOR_DROP_OPEN)) }
            return shut(t - DOOR_DROP_SHUT_AT)
        }
        return 0
    }

    /// Out they come, each onto a corner of their own; whoever there is no corner for stays aboard.
    private func spillAll(_ robo: RoboTaxi, _ car: Car) {
        robo.trip = nil
        robo.rides = robo.rides.filter { ride in
            let out = fares.robotSpill(ride, car, traffic.taxi.yaw) != nil
            if out { state.spilled += 1 }
            return !out
        }
    }

    /// Rammed: stand still for DOWN_SECONDS, letting go of any claim and any rider.
    @discardableResult func disable(_ car: Car, seconds: Double = RoboK.DOWN_SECONDS) -> Bool {
        guard let robo = robos.first(where: { $0.car === car }), !car.crashed || car.flat, robo.phase != "off", robo.phase != "leaving" else { return false }
        // Hit again while down: the clock starts over.
        spillAll(robo, car)
        robo.resume = robo.rides.isEmpty ? "hunt" : "ride"
        robo.phase = "down"
        robo.t = 0
        robo.down = seconds
        robo.target = nil
        robo.arrived = false
        robo.sparkIn = SPARK_EVERY
        robo.lurchSide = rng.chance(0.5) ? 1 : -1
        robo.lurchV += robo.lurchSide * 2.5
        robo.zap(0)
        o.onSpark(car, robo, true)
        dropRoute(car)
        car.roadblock = .infinity
        return true
    }

    private func downTick(_ robo: RoboTaxi, _ car: Car, _ dt: Double) {
        // Under the monster wheels it is down for as long as it is flat, and off as it pops up.
        if !car.flat { robo.down -= dt }
        robo.sparkIn -= dt
        if robo.sparkIn <= 0 {
            robo.sparkIn = SPARK_EVERY * (0.5 + rng.next())
            robo.twitch = LURCH_TWITCH * (0.5 + rng.next())
            robo.zap(robo.t)
            o.onSpark(car, robo, false)
        }
        if robo.down > 0 { return }
        robo.down = 0
        car.roadblock = 0
        setPhase(robo, robo.resume)
    }

    /// One too many: fade out where it is, then off the road.
    private func leave(_ robo: RoboTaxi, _ car: Car) {
        robo.target = nil
        dropRoute(car)
        robo.phase = "leaving"
        robo.fading = -1
    }
    private func retire(_ robo: RoboTaxi) {
        traffic.retireGuest(robo.car)
        robo.car = nil
        robo.phase = "off"
        robo.fading = 0
        robo.shellVisible = false
        robo.wait = respawnWait()
    }

    /// After `traffic.update` (main.js L10427): the skins are posed by it.
    func update(_ dt: Double) {
        state.clock += dt
        let shift = shiftNow()
        for robo in robos {
            if let shift, let car = robo.car, !car.crashed {
                drive(robo, car, shift.pace, shift.dwell)
            }
            // The taxi wrote it off: the wreck path has the body, another one comes along later.
            if let car = robo.car, car.crashed, !car.flat {
                spillAll(robo, car)
                for ride in robo.rides { fares.robotLose(ride) }
                robo.rides = []
                robo.car = nil
                robo.target = nil
                robo.phase = "off"
                robo.wait = respawnWait()
                robo.down = 0
            }
            if robo.phase == "off" {
                let ready = (o.soon || fares.state.delivered >= 1) && robo.k < fleet()
                if ready && !o.blocked() && !fares.state.gameOver {
                    robo.wait -= dt
                    if robo.wait <= 0 && !spawn(robo) { robo.wait = 1 }
                }
            } else if let car = robo.car {
                robo.t += robo.phase == "hunt" ? 0 : dt
                switch robo.phase {
                case "down": downTick(robo, car, dt)
                case _ where car.flat: break     // not going anywhere until it is up again
                case "leaving":
                    wander(robo, car)
                    if robo.fade == 0 { retire(robo) }
                case "hunt": if robo.rides.isEmpty && surplus(robo) { leave(robo, car) } else { hunt(robo, car, dt) }
                case "board": if robo.t >= BOARD_HOLD { car.roadblock = 0; next(robo, car) }
                case "ride": rideOn(robo, car)
                case "drop": if robo.t >= DROP_HOLD { car.roadblock = 0; next(robo, car) }
                default: break
                }
            }

            if robo.fading != 0 {
                robo.fade = min(1, max(0, robo.fade + robo.fading * dt / ROBO_FADE_TIME))
                if robo.fade == 1 { robo.fading = 0 }
            }
            robo.car?.skinLamps = robo.fade
            if robo.car == nil && robo.phase == "off" { robo.shellVisible = false }

            let angle = robo.car != nil ? doorAngle(robo) : 0
            if angle != robo.door.angle {
                robo.door.angle = angle
                robo.setDoor(robo.door.side, angle)
            }
            // The mark over a car with a rider aboard, from boarding to the drop-off: a teal head each, or the
            // cyan pie where riders wear the pie.
            if let car = robo.car, !fares.state.gameOver, !robo.rides.isEmpty || robo.phase == "board" {
                robo.pieVisible = true
                robo.markHeads = fares.headsWorn ? min(3, max(1, robo.rides.reduce(0) { $0 + $1.fare.party })) : 0
                robo.markTime = state.clock + Double(robo.k) * HEADS_APART
                robo.piePosition = SIMD3(car.x, FareMarkerConsts.MARKER_BASE + Diamond.DIAMOND_HALF_H, car.z)
            } else { robo.pieVisible = false }
            // Lit on the glass once the door has shut behind them, until it opens again at the far end. One
            // head a rider, so how many are in it is what a ram would tip out.
            let seated = robo.phase == "board" ? robo.rides.dropLast() : robo.rides[...]
            robo.heads = robo.car != nil ? seated.reduce(0) { $0 + $1.fare.party } : 0
            // Up while it is free, away with somebody aboard. A ram brings it back up, for the static.
            robo.tickSign(robo.heads == 0 || robo.phase == "down", dt)

            // The lurch's spring: toward its side (plus the latest twitch) while down, upright otherwise.
            robo.twitch *= exp(-8 * dt)
            let lean = robo.phase == "down" ? robo.lurchSide * (LURCH_ROLL + robo.twitch) : 0
            robo.lurchV += (lean - robo.lurch) * LURCH_STIFF * dt
            robo.lurchV *= exp(-LURCH_DAMP * dt)
            robo.lurch += robo.lurchV * dt
            if robo.car == nil || (lean == 0 && abs(robo.lurch) < 1e-4 && abs(robo.lurchV) < 1e-3) {
                robo.lurch = 0
                robo.lurchV = 0
            }

            // The lamps: a slow breathe while it hunts, steady with someone aboard, pulsing orange down.
            if robo.phase == "down" {
                // Held at each end and quick between them, so it is on, then out, and never long at brown.
                let wave = 0.5 + 0.9 * cos(robo.t * 2 * Double.pi / DOWN_PULSE)
                robo.bandHex = RoboK.DOWN_HEX
                robo.bandLevel = pow(min(1, max(0, wave)), 1.5)
                robo.glowLevel = 0
                robo.setDown(true, robo.t)
            } else {
                if robo.dark { robo.setDown(false) }
                robo.bandHex = UrgencyPalette.roboGlow
                robo.bandLevel = 1
                robo.glowLevel = robo.phase == "hunt" ? 0.55 + 0.45 * sin(state.clock * 3 + Double(robo.k) * 1.7) : 0.85
            }
        }
        pose()
    }

    /// The kit's nodes, after each step and after the replay has written the tape's frame back.
    func pose() { for robo in robos { robo.pose() } }

    /// Whether this traffic car is a robo-taxi standing down after a ram.
    func isDown(_ car: Car) -> Bool { robos.contains { $0.car === car && $0.phase == "down" } }
    /// The robo-taxi hunting `fare`, or nil.
    func claimOf(_ fare: Fare) -> RoboTaxi? { robos.first { $0.phase == "hunt" && $0.target === fare && $0.car != nil } }
}
