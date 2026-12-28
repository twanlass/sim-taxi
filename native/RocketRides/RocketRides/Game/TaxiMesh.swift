import Foundation
import simd

// geometry/taxi.js `createTaxiMesh`, the part that moves: the kit holds the taxi's group and its
// named parts, and this poses them the way the web's handle does (setSteer, setLights, setDoor)
// from the pose the traffic write leaves (`Traffic.taxiPose`).

final class TaxiMesh {
    let group: KitNode
    /// The garage's parts on this car (Game/TaxiParts.swift).
    let parts: TaxiPartsRig
    /// The shop's other parts (Game/PartsMesh.swift), on the player's own taxi; a stand-in's stay hidden.
    let street: PartsMesh?
    private let frontBumper: KitNode?, hood: KitNode?, hoodCut: KitNode?, hoodRocket: KitNode?
    private let steered: [KitNode]
    private let brakeLights: [KitNode]
    private let turnLeftLight: [KitNode]
    private let turnRightLight: [KitNode]
    /// The rear doors, by flank (+1 right, -1 left): the hinge group (the panel under it) and the
    /// dark opening it leaves in the flank. Both are baked shut (`setShown(false)`: scale 0, hidden).
    private var doors: [(side: Double, hinge: KitNode, gap: KitNode)] = []
    /// The seen-through outline's parts (geometry/ghostoutline.js): every `ghostMask` and `ghostRim`
    /// under the taxi, which `setGhostOutlines` shows and hides together.
    private let ghosts: [KitNode]
    /// What `setHighlight` lights: every mesh on the shell's material (the shell, both bumpers, both
    /// mirrors, the shut hood and trunk, the loose bumper bar, both open doors, the garage's parts), both steered wheels
    /// (their own material) and the holiday hat. The web lifts *materials*, so this is the list of
    /// meshes wearing the three it lifts (geometry/taxi.js `litParts`).
    private let lit: [KitNode]

    /// geometry/santahat.js `setSantaHat(on)`: whether the city is dressed for the holidays (a Snow
    /// Day, or `-snow`), which every taxi wears, the clips' stand-ins too, as every `createTaxiMesh`
    /// on the web reads the module's flag. Game sets it with the weather (`makeWeather`).
    static var holiday = false
    /// geometry/santahat.js `SIGN_FORWARD`: how far up the roof the sign moves to make room for the hat.
    static let SIGN_FORWARD: Float = 0.32
    /// The hat's parts (the kit's `taxi-santa-hat`, cloned onto the taxi) and the sign it shares the
    /// roof with; nil where the kit has no hat.
    private var hat: (anchor: KitNode, body: KitNode, pivot: KitNode)?
    private let roofSign: KitNode?
    /// The sign's pop group and its two parts (roofsign.js `pop` > base, lens), posed off
    /// `roofSignState` every frame; the lens's baked emissiveIntensity, which `glow` scales from.
    private var signPop: KitNode?
    private var signParts: [KitNode] = []
    private var signLens: KitNode?
    /// The lens's emissive as baked, over `taxiSign`'s own colour: the intensity the bake caught.
    static let SIGN_BAKED_GLOW: Float = 0.1485
    /// The sign's state (Game/RoofSign.swift). A stand-in (a clip's clone) is never stepped, so it
    /// wears a fresh sign's pose, lit, as the web's fresh `createTaxiMesh` does.
    let roofSignState = RoofSign()
    /// The hat's spring: the game's taxi steps it (`traffic.updateSign`); a stand-in never does, so
    /// it wears a fresh hat's pose, as the web's fresh `createTaxiMesh` in a clip does.
    let santaHat = SantaHat()
    /// No holiday hat on this one, whatever the date (Fare Thieves: a rider stands where its cone does).
    var bare = false

    /// `group`: another taxi in the kit (the New Move clip's stand-in, a clone of `taxi`).
    init?(kit: Kit, group other: KitNode? = nil, rig: PartsRig? = nil) {
        guard let g = other ?? kit.node("taxi") else { return nil }
        group = g
        // The hat goes onto the kit's own taxi once, before anything walks it (the ghost outlines and
        // the highlight below, the wreck's scorch in CrashWire, the clips' clones of the taxi), and
        // stays there hidden on a dry day. A clone of the taxi carries its own.
        if kit.node("santaHat", under: g) == nil, other == nil, let spec = kit.node("santaHat", under: kit.node("taxi-santa-hat") ?? g) {
            kit.clone(spec, under: g).visible = false
        }
        // As the hat does: it adds the shop hats' other places to the taxi.
        street = rig.map { PartsMesh(kit: kit, taxi: g, rig: $0) }
        if let a = kit.node("santaHat", under: g), let band = kit.node("santaHatBand", under: a),
           let cone = kit.node("santaHatCone", under: a) {
            // santahat.js: anchor > body (the squash) > band, pivot (the lean) > cone. Both groups are
            // unnamed on the web, so they are found as the meshes' parents.
            hat = (a, kit.nodes[band.parent], kit.nodes[cone.parent])
        }
        roofSign = kit.node("roofSign", under: g)
        if let s = roofSign, let pop = kit.children(of: s).first {
            signPop = pop
            // roofsign.js `parts = [base, lamp]`, the pop's two meshes in that order (both unnamed).
            signParts = kit.children(of: pop).filter { $0.draw != nil }
            if signParts.count == 2 { signLens = signParts[1] } else { print("[native] taxi: the roof sign has \(signParts.count) parts: re-bake it") }
        }
        parts = TaxiPartsRig(kit: kit, taxi: g)
        frontBumper = kit.node("taxi-bumper-front", under: g)
        hood = kit.node("taxi-bonnet-chequer", under: g)
        hoodCut = kit.node("taxi-bonnet-cut", under: g)
        hoodRocket = kit.node("taxi-part-hood-rocket", under: g)
        steered = ["taxi-wheel-right", "taxi-wheel-left"].compactMap { kit.node($0, under: g) }
        brakeLights = (0..<2).compactMap { kit.node("taxi-brake-\($0)", under: g) }
        turnLeftLight = (0..<2).compactMap { kit.node("taxi-turn-left-\($0)", under: g) }
        turnRightLight = (0..<2).compactMap { kit.node("taxi-turn-right-\($0)", under: g) }
        ghosts = kit.descendants(of: g).filter { $0.name == "ghostMask" || $0.name == "ghostRim" }
        lit = ["taxi-shell", "taxi-bumper-front", "taxi-bumper-rear", "taxi-mirror-right", "taxi-mirror-left",
               "taxi-bonnet-chequer", "taxi-boot-chequer", "taxi-bumper-bar", "taxi-door-left", "taxi-door-right", "taxi-wheel-right", "taxi-wheel-left",
               "santaHatBand", "santaHatCone"].compactMap { kit.node($0, under: g) }
            + kit.descendants(of: g).filter { $0.name == "taxi-bonnet-cut" || $0.name.hasPrefix("taxi-part-") }
        if let l = kit.node("taxi-door-hinge-left", under: g), let lg = kit.node("taxi-door-gap-left", under: g),
           let r = kit.node("taxi-door-hinge-right", under: g), let rg = kit.node("taxi-door-gap-right", under: g) {
            doors = [(-1, l, lg), (1, r, rg)]
        } else {
            // A kit baked before the doors were named: `buildDoors` adds hinge, gap for side -1, then
            // for +1, and they are the taxi group's only unnamed children (the bumper's hinge is named).
            let loose = kit.children(of: g).filter { $0.name.isEmpty }
            if loose.count == 4 { doors = [(-1, loose[0], loose[1]), (1, loose[2], loose[3])] }
            else { print("[native] taxi: the kit has no rear doors (\(loose.count) unnamed parts): re-bake it") }
        }
    }

    /// `door.set(side, angle)`: the door on `side` open by `angle` (its free edge swinging out),
    /// the other shut away; side 0 or angle 0 shuts both.
    func setDoor(_ side: Double, _ angle: Double) {
        for d in doors {
            let open = d.side == side && angle > 0
            for n in [d.hinge, d.gap] { n.visible = open; n.scale = SIMD3(repeating: open ? 1 : 0) }
            if open { d.hinge.setEuler(0, d.side * angle, 0) }
        }
    }

    /// geometry/ghostoutline.js `setGhostOutlines(taxi.group, on)`. The opening turns the outline off
    /// while the taxi is in the garage and on the kerb (game/opening.js): the garage stands in front
    /// of it the whole time, so left on it traces the cab through the door in the taxi's yellow.
    func setGhostOutlines(_ on: Bool) {
        for n in ghosts { n.visible = on }
    }

    /// geometry/taxi.js `setHighlight(amount)`: the whole car lit, 0...1, as a white emissive lift of
    /// `HIGHLIGHT` (0.32) x amount (`material.emissive.setScalar`). The flourish: `TaxiFlash`.
    static let HIGHLIGHT = 0.32
    func setHighlight(_ amount: Double) {
        let lift = SIMD3<Float>(repeating: Float(TaxiMesh.HIGHLIGHT * amount))
        for part in lit where part.lift != lift { part.lift = lift }
    }

    /// A clip's stand-in in what the player's taxi wears: they share the geometry the parts rewrite
    /// (Game/TaxiParts.swift), so it cannot be stock beside a fitted one. The hood and the front bumper
    /// are written here because nothing else poses a stand-in's.
    func wear(_ fit: TaxiFit) {
        parts.set(fit)
        frontBumper?.visible = !fit.bar
        hood?.visible = !fit.engine && !fit.jet
        hoodCut?.visible = fit.motor
        hoodRocket?.visible = fit.jet
        hoodRocket?.scale = SIMD3(repeating: fit.jet ? 1 : 0)
    }

    func setSteer(_ angle: Double) {
        for wheel in steered { wheel.setEuler(0, angle, 0) }
    }

    func setLights(_ brakeLevel: Double, _ turnLeftLevel: Double, _ turnRightLevel: Double) {
        func level(_ pod: KitNode, _ amount: Double) {
            pod.scale = (pod.shape ?? SIMD3(1, 1, 1)) * Float(amount)
            pod.visible = amount > 0
        }
        for pod in brakeLights { level(pod, brakeLevel) }
        for pod in turnLeftLight { level(pod, turnLeftLevel) }
        for pod in turnRightLight { level(pod, turnRightLevel) }
    }

    /// The hat on (a holiday) or off, and the roof sign forward of it or back in its place
    /// (geometry/taxi.js: the sign at `x + SIGN_FORWARD` while the hat is out, and home under a shop hat,
    /// whose crown only holds it there), posed off the spring:
    /// the cone's lean and sway about its pivot, the body's squash. Every frame the taxi is drawn,
    /// since a clip's stand-in is put back to its baked pose between takes (`kitRestore`).
    func poseHat() {
        poseSign()
        let on = TaxiMesh.holiday && !bare && hat != nil && street?.hidesHoliday != true
        if let sign = roofSign { sign.position.x = street?.signX ?? sign.rest.position.x + (on ? TaxiMesh.SIGN_FORWARD : 0) }
        guard let hat else { return }
        hat.anchor.visible = on
        guard on else { return }
        hat.pivot.setEuler(0, 0, santaHat.coneTilt)
        let s = santaHat.bodyScale
        hat.body.scale = SIMD3(Float(s.xz), Float(s.y), Float(s.xz))
    }

    /// roofsign.js `pose()`'s writes: the pop's scale, height and turn, the parts' opacity and
    /// visibility, the lens's pulse (`emissiveIntensity`, which the bloom reads too).
    func poseSign() {
        guard let pop = signPop else { return }
        let p = roofSignState.out
        pop.visible = p.shown
        for part in signParts { part.visible = p.shown; part.opacity = Float(p.opacity) }
        pop.scale = SIMD3(Float(p.sxz), Float(p.sy), Float(p.sxz))
        pop.position.y = Float(p.y)
        pop.setEuler(0, 0, p.rotZ)
        if let lens = signLens {
            let k = Float(p.glow) / TaxiMesh.SIGN_BAKED_GLOW
            lens.glow = k
            lens.bloom = k
        }
    }

    /// The traffic write's last step for the taxi (sim/traffic.js, the render pass).
    func pose(_ p: TaxiPose, doorSide: Double = 0, door: Double = 0) {
        poseHat()
        group.position = SIMD3(Float(p.position.x), Float(p.position.y), Float(p.position.z))
        group.quaternion = simd_quatf(ix: Float(p.quaternion.x), iy: Float(p.quaternion.y), iz: Float(p.quaternion.z), r: Float(p.quaternion.w))
        setSteer(p.steer)
        setLights(p.brake, p.turnLeft, p.turnRight)
        setDoor(doorSide, door)
    }
}
