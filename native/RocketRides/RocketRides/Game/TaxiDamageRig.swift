import Foundation
import simd

// geometry/damage.js (the parts' dimensions, shared by the taxi and the ambient cars) and
// geometry/taxi.js `buildDamage`: the handle game/taxidamage.js drives (`traffic.taxiDamage` on
// the web). The parts are nodes of the kit's `taxi` group, by the names the web source gives
// them; this keeps their transforms and visibility as `CrNode`s for the game's kit bridge (not
// written yet) to copy across.

// geometry/damage.js
let DMG_BOOT_HINGE_X = -0.2 - CAR_LEN * 0.25
let DMG_HOOD_HINGE_X = -0.2 + CAR_LEN * 0.25
let DMG_HOOD_LEN = CAR_LEN / 2 - DMG_HOOD_HINGE_X - 0.02
let DMG_BODY_TOP = 1.18 + CHASSIS_LIFT
/// The taxi's own lids hang on the street body's lines (geometry/streettaxi.js `hingeX`: the foot of
/// each window), not on the box cars' `DMG_*_HINGE_X`.
let TAXI_HOOD_HINGE_X = 0.86
let TAXI_BOOT_HINGE_X = -1.1
let DMG_BOOT_LEN = CAR_LEN / 2 + DMG_BOOT_HINGE_X - 0.02
let DMG_LAMP_SIZE = CV3(0.24, 0.46, 0.46)
/// Where a loose lamp's wire is fixed: the top of its housing, a touch proud of the body.
func lampSocket(_ home: CV3, _ sx: Double) -> CV3 {
    CV3(home.x + sx * LAMP_OUT, home.y + DMG_LAMP_SIZE.y / 2, home.z)
}
/// Where the housing hangs, `angle` off vertical on LAMP_WIRE of wire.
func lampHang(_ socket: CV3, _ angle: Double) -> CV3 {
    CV3(socket.x + sin(angle) * LAMP_WIRE, socket.y - cos(angle) * LAMP_WIRE, socket.z)
}
/// A bumper hanging by one corner: the hinge's position and its Euler (order 'YXZ').
func bumperHinge(_ len: Double, _ width: Double, _ side: Double, _ end: Double, _ lift: Double) -> (position: CV3, rotation: CV3) {
    let bar = bumperLength(width)
    let droopToRoad = asin(min(1, (BUMPER_Y - BUMPER_H / 2) / bar))
    return (CV3(end * (len / 2 + BUMPER_D / 2), BUMPER_Y, side * (width / 2 - 0.05)),
            CV3(-(droopToRoad - lift), side > 0 ? 0 : Double.pi, 0))
}
// geometry/lights.js
private let LIGHT_D = 0.272
private let LIGHT_W = 0.544
private let LIGHT_Y = 0.55 + CHASSIS_LIFT
private let LIGHT_PROUD = 0.03
func crashLightPodAnchor(_ sx: Double, _ sz: Double, _ len: Double, _ width: Double) -> CV3 {
    CV3(sx * (len / 2 + LIGHT_PROUD - LIGHT_D / 2), LIGHT_Y, sz * (width / 2 + LIGHT_PROUD - LIGHT_W / 2))
}

final class TaxiDamageRig {
    /// The taxi's own group (`taxi` in the kit): the caller writes the sim's pose into it each
    /// frame before `TaxiDamage.update`, which leans and rattles it.
    let group: CrNode
    let bootHinge = CrNode("taxi-boot-hinge"), hole = CrNode("taxi-boot-hole")
    let hoodHinge = CrNode("taxi-hood-hinge"), bay = CrNode("taxi-hood-bay")
    /// The shut lids, checks and all (the box body's were the checks alone, hence the names).
    let bonnetChequer = CrNode("taxi-bonnet-chequer"), bootChequer = CrNode("taxi-boot-chequer")
    /// The shut hood with a motor through it, in the plain one's place (the kit's own copy, tools/kit.mjs).
    let bonnetCut = CrNode("taxi-bonnet-cut")
    let brokenScreen = CrNode("taxi-broken-screen")
    let bumperHingeNode = CrNode("taxi-bumper-hinge")
    private let bar = CrNode("taxi-bumper-bar")
    /// The two fixed bumpers and the wing mirrors: only `visible` is written.
    let bumpers: [(end: Double, node: CrNode)] = [(1, CrNode("taxi-bumper-front")), (-1, CrNode("taxi-bumper-rear"))]
    let mirrors: [(side: Double, node: CrNode)] = [(1, CrNode("taxi-mirror-right")), (-1, CrNode("taxi-mirror-left"))]
    final class Lamp {
        let key: String
        let pods: [String]
        let home: CV3, socket: CV3
        let housing: CrNode, wire: CrNode
        /// What every pod at this corner is posed to: its position and rotation.z.
        var podPosition: CV3
        var podRotZ = 0.0
        init(key: String, pods: [String], home: CV3, sx: Double, sz: Double) {
            self.key = key; self.pods = pods; self.home = home
            socket = lampSocket(home, sx)
            let corner = "\(sx > 0 ? "front" : "rear")-\(sz > 0 ? "right" : "left")"
            housing = CrNode("taxi-lamp-housing-\(corner)")
            wire = CrNode("taxi-lamp-wire-\(corner)")
            wire.position = socket
            housing.setShown(false)
            wire.setShown(false)
            podPosition = home
        }
    }
    /// In the web's insertion order: (1,1), (1,-1), (-1,1), (-1,-1).
    private(set) var lamps: [Lamp] = []
    private let tipLocal = CV3(0, -BUMPER_H / 2, -bumperLength(CAR_W))

    // The paint's three material-level effects, kept as numbers.
    /// `setWear`: chipped paint by corner ("end,side" -> 0...1), geometry/taxiscratches.js. NOT DRAWN:
    /// the chips are decided per fragment and Shaders.metal has no such line yet (docs/native.md).
    private(set) var wear: [String: Double] = [:]
    /// `setFlash`: an emissive `taxiHitFlash` at this level on the shell and both lids. CrashWire's `pose`
    /// draws it.
    private(set) var flash = 0.0
    /// `setGrime`: a multiply toward `taxiGrime`. Only driven under ?taxidamage=classic.
    private(set) var grime = 0.0
    /// The garage's parts that change how the car comes apart (geometry/taxi.js `fitted`): a bull bar
    /// does not come off, and a hood with a motor through it has no lid to spring.
    private(set) var barFitted = false, engine = false
    /// A boxing glove is bolted to the hood, and its spring through the ram bar ties it down; the rider
    /// magnet and the ejector seat are bolted to the trunk's lid, and hold it shut.
    private var glove = false, trunk = false
    func hold(glove: Bool, trunk: Bool) { self.glove = glove; self.trunk = trunk }
    /// How far the sprung hood is open, 0 shut (`damage.onHood`): the glove's plate goes up with it.
    private(set) var hoodAngle = 0.0
    /// geometry/taxi.js `setParts`' half of it, right after a buy: the front bumper gives way to the bar,
    /// and a hood standing open is gone with the motor's arrival.
    func fit(bar: Bool, engine: Bool) {
        barFitted = bar
        self.engine = engine
        if let front = bumpers.first(where: { $0.end > 0 }) { front.node.visible = !bar }
        if engine {
            hoodHinge.setShown(false)
            bay.setShown(false)
        }
        showBonnet()
    }
    private func showBonnet() {
        bonnetChequer.visible = !hoodHinge.visible && !engine
        bonnetCut.setShown(!hoodHinge.visible && engine)
    }

    /// `pods`: the taxi's six light pods in the web's order (taxi-brake-0/1, taxi-turn-left-0/1,
    /// taxi-turn-right-0/1) with their rest positions (the kit's `rest.position`).
    init(group: CrNode, pods: [(name: String, position: CV3)]) {
        self.group = group
        bootHinge.position = CV3(TAXI_BOOT_HINGE_X, DMG_BODY_TOP, 0)
        hoodHinge.position = CV3(TAXI_HOOD_HINGE_X, DMG_BODY_TOP, 0)
        bumperHingeNode.add(bar)
        for n in [bootHinge, hole, hoodHinge, bay, brokenScreen, bumperHingeNode] { n.setShown(false); group.add(n) }
        group.add(bonnetChequer); group.add(bootChequer); group.add(bonnetCut)
        bonnetCut.setShown(false)
        for sx in [1.0, -1.0] {
            for sz in [1.0, -1.0] {
                let mine = pods.filter { CM.sign($0.position.x) == sx && CM.sign($0.position.z) == sz }
                guard let first = mine.first else { continue }
                let lamp = Lamp(key: "\(Int(sx)),\(Int(sz))", pods: mine.map { $0.name }, home: first.position, sx: sx, sz: sz)
                group.add(lamp.housing); group.add(lamp.wire)
                lamps.append(lamp)
            }
        }
        for b in bumpers { group.add(b.node) }
        for m in mirrors { group.add(m.node) }
    }
    /// Every node this writes, for the kit.
    var nodes: [CrNode] {
        [bootHinge, hole, hoodHinge, bay, bonnetChequer, bonnetCut, bootChequer, brokenScreen, bumperHingeNode]
            + lamps.flatMap { [$0.housing, $0.wire] }
    }

    /// Hang the lamp at corner (sx, sz) out of its socket at `angle` radians off vertical, or nil
    /// to put it back where it belongs.
    func setLamp(_ sx: Double, _ sz: Double, _ angle: Double?) {
        guard let lamp = lamps.first(where: { $0.key == "\(Int(sx)),\(Int(sz))" }) else { return }
        let loose = angle != nil
        lamp.housing.setShown(loose)
        lamp.wire.setShown(loose)
        if loose { lamp.wire.scale.y = LAMP_WIRE }
        guard let angle else {
            lamp.podPosition = lamp.home
            lamp.podRotZ = 0
            return
        }
        let at = lampHang(lamp.socket, angle)
        lamp.housing.position = at
        lamp.housing.setEuler(0, 0, angle)
        lamp.wire.setEuler(0, 0, angle)
        lamp.podPosition = at
        lamp.podRotZ = angle
    }
    /// Snap the wing mirror on `side` (+1 right, -1 left) off, or put it back.
    func setMirror(_ side: Double, _ on: Bool) {
        mirrors.first(where: { $0.side == side })?.node.visible = on
    }
    /// The boot lid's opening angle in radians, or nil to put it away altogether.
    func setBoot(_ angle: Double?) {
        let shown = angle != nil && !trunk
        bootHinge.setShown(shown)
        hole.setShown(shown)
        bootChequer.visible = !shown
        if let angle { bootHinge.setEuler(0, 0, -angle) }
    }
    /// The bonnet's opening angle in radians (free edge up), or nil to put it away.
    func setHood(_ angle: Double?) {
        let shown = angle != nil && !engine && !(glove && barFitted)
        hoodHinge.setShown(shown)
        bay.setShown(shown)
        showBonnet()
        if shown, let angle { hoodHinge.setEuler(0, 0, angle) }
        hoodAngle = shown ? angle ?? 0 : 0
    }
    /// Hang a bumper by its corner on `side` at `end`, `lift` radians short of resting on the
    /// road; side 0 puts it away.
    func setBumper(_ side: Double, _ at: Double = -1, _ lift: Double = 0) {
        // A bull bar does not come off, so a car wearing one drags its back bumper instead.
        let end = barFitted ? -1 : at
        bumperHingeNode.setShown(side != 0)
        for b in bumpers { b.node.visible = (side == 0 || b.end != end) && !(b.end > 0 && barFitted) }
        if side == 0 { return }
        let h = bumperHinge(CAR_LEN, CAR_W, side, end, lift)
        bumperHingeNode.position = h.position
        bumperHingeNode.setEuler(h.rotation.x, h.rotation.y, h.rotation.z, "YXZ")
    }
    /// World position of the bumper's dragging end, for the sparks.
    func bumperTip() -> CV3 { bar.localToWorld(tipLocal) }
    func setGrime(_ t: Double) { grime = t }
    func setWear(_ levels: [String: Double]) { wear = levels }
    func setFlash(_ amount: Double) { flash = amount }
    /// Put everything back: a new run, or a repair.
    func reset() {
        setGrime(0)
        setFlash(0)
        setWear([:])
        for lamp in lamps {
            let p = lamp.key.split(separator: ",").map { Double($0)! }
            setLamp(p[0], p[1], nil)
        }
        bootHinge.setShown(false)
        hole.setShown(false)
        hoodHinge.setShown(false)
        bay.setShown(false)
        showBonnet()
        bootChequer.visible = true
        bumperHingeNode.setShown(false)
        for b in bumpers { b.node.visible = !(b.end > 0 && barFitted) }
        for m in mirrors { m.node.visible = true }
        brokenScreen.setShown(false)
    }
    /// The windscreen the driver went out through.
    func breakScreen() { brokenScreen.setShown(true) }
}
