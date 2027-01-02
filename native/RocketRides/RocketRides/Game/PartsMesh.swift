import Foundation
import simd

// The shop's parts on the kit's taxi: geometry/taxi.js `buildUpgrades`, the half that hangs meshes. The
// numbers are PartsRig.swift's; this copies them onto the nodes. The ram bar, the motor, the wheels and
// the paint are TaxiParts.swift's.
//
// The kit holds every mesh with its fitted geometry (tools/kit.mjs fits them once before the dump). The
// glove's coil, the seat's, the goose's neck, the dog's ears and tongue, the mohawk's hair, the fez's tassel and the sombrero's balls are bent every frame, so the kit holds them
// straight, and `patches` hands the renderer the bent ones. The web's two arcs hold eight bolts each in one
// geometry and draw one of them; the kit holds a node a bolt. A hat goes on a head, and a node here
// cannot change parents, so each of the shop's hats is four: on the roof, on the goose, on the ball and on the ejector seat.

private func f3(_ v: V3) -> SIMD3<Float> { SIMD3(Float(v.x), Float(v.y), Float(v.z)) }
private func fq(_ q: Q4) -> simd_quatf { simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)) }

final class PartsMesh {
    let rig: PartsRig
    private let glove: (spring: KitNode, fist: KitNode, plate: KitNode, seat: KitNode)?
    private let magnet: (rig: KitNode, horseshoe: KitNode, mount: KitNode, zap: [KitNode])?
    private let seat: (base: KitNode, spring: KitNode, seat: KitNode, frame: KitNode)?
    private let jet: (rig: KitNode, engine: KitNode, mount: KitNode, flames: [KitNode])?
    private let oil: (rack: KitNode, can: KitNode, stream: KitNode)?
    private let goose: (bird: KitNode, meshes: [KitNode], head: KitNode, jaw: KitNode)?
    private let disco: (post: KitNode, plate: KitNode?, ball: KitNode, rig: KitNode)?
    private let siren: (root: KitNode, body: KitNode, lead: KitNode, lamp: KitNode, beams: KitNode?, cones: [KitNode])?
    private let hats: [(id: String, roof: KitNode, goose: KitNode, disco: KitNode, seat: KitNode)]
    private let tongue: KitNode?
    /// The paint exhaust: one node, with the paint in it a run of its own colors (`patches`).
    private let pipes: KitNode?
    /// The rear spoiler: one node, bolted through the trunk lid.
    private let spoiler: KitNode?
    /// The ski rack: one node on the roof, either side of the taxi sign. `skiRattle` is the startup screen's.
    private let skis: KitNode?
    var skiRattle = (y: 0.0, roll: 0.0) {
        didSet {
            skis?.position = f3(V3(0, TAXI_ROOF_Y + skiRattle.y, 0))
            skis?.setEuler(0, 0, skiRattle.roll)
        }
    }
    /// What the hats on the roof were last stood on.
    private var hatFloor = 0.02
    private let beam: [KitNode]
    /// The extra life's halo. `haloOut` is whether it is worn: on the garage's lift and the
    /// startup screen, never on the street, where it hung over the road ahead. `holiday` is whether the Santa hat is there to clear.
    private let halo: KitNode?
    /// `haloSwing` is the startup screen's: how far it is left behind, and its extra tilt.
    var haloOut = true, holiday = false, haloSwing = (x: 0.0, y: 0.0, roll: 0.0)
    private(set) var missing: [String] = []

    /// Before anything walks the taxi (`TaxiMesh`): it adds each hat's other places to it.
    init(kit: Kit, taxi: KitNode, rig: PartsRig) {
        self.rig = rig
        var lost: [String] = []
        func node(_ name: String) -> KitNode? {
            let n = kit.node(name, under: taxi)
            if n == nil { lost.append(name) }
            return n
        }
        func over(_ n: KitNode) -> KitNode { kit.nodes[n.parent] }
        if let s = node("taxi-part-glove-spring"), let f = node("taxi-part-glove-fist"), let p = node("taxi-part-glove-plate") {
            glove = (s, f, p, over(p))
        } else { glove = nil }
        let bolts = (0..<MAGNET.zapShapes).compactMap { node("taxi-magnet-zap-\($0)") }
        if let r = node("taxi-magnet-rig"), let h = node("taxi-part-magnet"), let m = node("taxi-part-magnet-mount") {
            // The startup screen's kit has the magnet and no arcs (Render/SplashRenderer.swift).
            magnet = (r, h, m, bolts)
        } else { magnet = nil }
        beam = (0..<MAGNET.zapShapes).compactMap { kit.node("taxi-magnet-beam-\($0)") }
        if beam.count != MAGNET.zapShapes { lost.append("taxi-magnet-beam-*") }
        if let b = node("taxi-part-seat-base"), let s = node("taxi-part-seat-spring"), let c = node("taxi-part-seat") {
            seat = (b, s, c, over(c))
        } else { seat = nil }
        // Grafted into the kit by themselves (tools/kitgraft.mjs), these are not on the taxi yet.
        func grafted(_ name: String) -> KitNode? {
            let n = kit.node(name, under: taxi) ?? kit.node(name).map { kit.clone($0, under: taxi) }
            if n == nil { lost.append(name) }
            return n
        }
        if let r = grafted("taxi-jet"), let m = grafted("taxi-part-jet-mount") {
            let fire = (0..<JET_FLAMES).compactMap { kit.node("taxi-jet-flame-\($0)", under: r) }
            if let e = kit.node("taxi-part-jet", under: r), fire.count == JET_FLAMES { jet = (r, e, m, fire) } else { jet = nil; lost.append("taxi-jet's parts") }
            r.visible = true
        } else { jet = nil }
        // The red hood that comes with it is a hood: it is the damage rig's to show and swing (TaxiDamageRig.swift).
        _ = grafted("taxi-part-hood-rocket")
        // Grafted into the kit by itself (tools/kitgraft.mjs), it is not on the taxi yet.
        if kit.node("taxi-oil", under: taxi) == nil, let rig = kit.node("taxi-oil") { kit.clone(rig, under: taxi).visible = true }
        if let r = node("taxi-part-oil-rack"), let c = node("taxi-part-oil-can"), let s = node("taxi-part-oil-stream") {
            oil = (r, c, s)
        } else { oil = nil }
        if let g = node("taxi-goose"), let b = node("taxi-part-goose"), let n = node("taxi-part-goose-neck"),
           let h = node("taxi-part-goose-head"), let j = node("taxi-part-goose-jaw") {
            goose = (g, [b, n, h, j], over(h), j)
        } else { goose = nil }
        if let p = node("taxi-part-disco"), let b = node("taxi-part-disco-ball") { disco = (p, node("taxi-part-disco-plate"), b, over(b)) } else { disco = nil }
        // Grafted into the kit by itself (tools/kitgraft.mjs) it is not on the taxi yet.
        if let s = kit.node("taxi-siren", under: taxi) ?? kit.node("taxi-siren").map({ kit.clone($0, under: taxi) }),
           let b = kit.node("taxi-part-siren", under: s), let l = kit.node("taxi-part-siren-lead", under: s),
           let p = kit.node("taxi-siren-lamp", under: s) {
            // No beams on the startup screen's taxi: it only wears the light, unlit.
            let r = kit.node("fake-siren-beams", under: s)
            siren = (s, b, l, p, r, r.map { kit.children(of: $0) } ?? [])
        } else {
            siren = nil
            lost.append("taxi-siren")
        }
        var worn: [(id: String, roof: KitNode, goose: KitNode, disco: KitNode, seat: KitNode)] = []
        if let goose, let disco, let seat {
            for id in HAT_IDS {
                let name = "taxi-part-\(id)"
                // One grafted into the kit by itself (tools/kitgraft.mjs) is not on the taxi yet.
                guard let hat = kit.node(name, under: taxi) ?? kit.node(name).map({ kit.clone($0, under: taxi) }) else { lost.append(name); continue }
                let set = (id: id, roof: hat, goose: kit.clone(hat, under: goose.head), disco: kit.clone(hat, under: over(disco.ball)), seat: kit.clone(hat, under: seat.frame))
                set.roof.position = f3(V3((ROOF_FRONT + ROOF_BACK) / 2, TAXI_ROOF_Y + 0.02, 0))
                set.goose.position = f3(V3(-0.02, GOOSE.head * 0.65, 0))
                set.disco.position = f3(V3(0, DISCO.up + DISCO_R - 0.42, 0))
                worn.append(set)
            }
        }
        hats = worn
        // The ears hang under the hat, so they are in every copy of it and hidden with it. A full bake has them put away.
        for ear in ["taxi-part-dog-ear-left", "taxi-part-dog-ear-right"].flatMap({ kit.all($0) }) {
            ear.visible = true
            ear.scale = SIMD3(repeating: 1)
        }
        // Grafted by itself too, as a hat can be.
        let dogTongue = "taxi-part-dog-tongue"
        tongue = kit.node(dogTongue, under: taxi) ?? kit.node(dogTongue).map { kit.clone($0, under: taxi) }
        if tongue == nil { lost.append(dogTongue) }
        // The hair (and the tassel, and the sombrero's balls) hangs under the hat, so it is in every copy of it and hidden with it. A full bake has it put away.
        for hair in ["taxi-part-mohawk-crest", "taxi-part-fez-tassel", "taxi-part-sombrero-balls"].flatMap({ kit.all($0) }) {
            hair.visible = true
            hair.scale = SIMD3(repeating: 1)
        }
        // Grafted in by itself, as the last two hats were.
        pipes = kit.node("taxi-part-paint", under: taxi) ?? kit.node("taxi-part-paint").map { kit.clone($0, under: taxi) }
        if pipes == nil { lost.append("taxi-part-paint") }
        spoiler = kit.node("taxi-part-spoiler", under: taxi) ?? kit.node("taxi-part-spoiler").map { kit.clone($0, under: taxi) }
        if spoiler == nil { lost.append("taxi-part-spoiler") }
        skis = kit.node("taxi-part-skis", under: taxi) ?? kit.node("taxi-part-skis").map { kit.clone($0, under: taxi) }
        if skis == nil { lost.append("taxi-part-skis") }
        halo = kit.node("taxi-part-life", under: taxi) ?? kit.node("taxi-part-life").map { kit.clone($0, under: taxi) }
        if halo == nil { lost.append("taxi-part-life") }
        missing = lost
    }

    /// PALETTE.lightRed, linear.
    private static let SIREN = hexLinear("#E24B3C")
    /// `setShown(object, on)`, at the scale it is worn at.
    private func show(_ n: KitNode, _ on: Bool, _ scale: Float = 1) {
        n.visible = on
        n.scale = SIMD3(repeating: on ? scale : 0)
    }

    /// `dressRoof`: whether the holiday hat gives way, and where the sign stands for what is behind it
    /// (nil: its own place).
    var hidesHoliday: Bool { rig.has("goose") || rig.has("disco") || rig.has("skis") || rig.has("siren") || HAT_IDS.contains { rig.has($0) } }
    /// A shop hat on the roof itself, not on the goose, the ball or whoever is in the seat: the sign comes off for it.
    var hatOnRoof: Bool { HAT_IDS.contains { rig.has($0) } && !rig.has("goose") && !rig.has("disco") && !rig.has("eject") }
    var signX: Float? { rig.has("goose") || (rig.has("disco") && rig.has("eject")) || (rig.has("siren") && rig.beaconHat == nil && !rig.beaconBeside) ? Float(ROOF_FRONT) : nil }

    /// Every frame, off the rig: `zap` and `far` are the magnet's two arcs, `sun` (the way to it) and `dark` the ball's light.
    func pose(zap: Magnet.Bolt?, beam far: Magnet.Bolt?, sun: V3, dark: Double) {
        if let g = glove {
            show(g.plate, rig.has("glove"))
            g.seat.setEuler(0, 0, rig.hood)
            show(g.spring, rig.gloveShown)
            show(g.fist, rig.gloveShown)
            if rig.gloveShown {
                let at = rig.placeGlove()
                g.fist.position = f3(at.fist)
                g.fist.quaternion = fq(at.turn)
            }
        }
        if let m = magnet {
            let on = rig.drawn("magnet"), lid = rig.load(), at = rig.placeMagnet()
            show(m.horseshoe, on)
            show(m.mount, on, Float(lid.scale))
            m.mount.position = f3(lid.position)
            m.mount.quaternion = fq(lid.quaternion)
            m.rig.position = f3(at.position)
            m.rig.quaternion = fq(at.turn)
            m.rig.scale = f3(at.scale)
            strike(m.zap, zap)
        }
        strike(beam, far)
        if let s = spoiler {
            let lid = rig.load()
            show(s, rig.drawn("spoiler"), Float(lid.scale))
            s.position = f3(lid.position)
            s.quaternion = fq(lid.quaternion)
        }
        if let s = seat {
            let on = rig.drawn("eject"), size = Float(rig.load().scale)
            let root = rig.onSeatRoot(V3(0, 0, 0))
            for n in [s.base, s.spring] {
                show(n, on, size)
                n.position = f3(root.position)
                n.quaternion = fq(root.turn)
            }
            show(s.seat, on)
            let up = rig.placeSeat(), at = rig.onSeatRoot(up.position, up.turn)
            s.frame.position = f3(at.position)
            s.frame.quaternion = fq(at.turn)
            s.frame.scale = SIMD3(repeating: size)
        }
        if let j = jet {
            let at = rig.placeJet(), fire = rig.jet.flame, lid = rig.load()
            show(j.mount, rig.drawn("jet"), Float(lid.scale))
            j.mount.position = f3(lid.position)
            j.mount.quaternion = fq(lid.quaternion)
            show(j.engine, rig.drawn("jet"))
            j.rig.position = f3(at.position)
            j.rig.quaternion = fq(at.turn)
            j.rig.scale = SIMD3(repeating: Float(at.scale))
            for (n, flame) in j.flames.enumerated() {
                flame.visible = n == fire.n
                flame.scale = f3(V3(fire.long, fire.wide, fire.wide))
            }
        }
        if let o = oil {
            let on = rig.has("oil"), at = rig.placeOil()
            for n in [o.rack, o.can] { show(n, on) }
            o.can.position = f3(OIL.hinge)
            o.can.setEuler(0, 0, at.can)
            show(o.stream, at.stream != nil)
            if let size = at.stream {
                o.stream.position = f3(OIL.tip)
                o.stream.scale = f3(size)
            }
        }
        if let g = goose {
            for n in g.meshes { show(n, rig.has("goose")) }
            g.bird.position = f3(rig.gooseRoot)
            g.bird.setEuler(0, rig.goose.yaw, 0)
            let head = rig.gooseHead()
            g.head.position = f3(head.position)
            g.head.setEuler(0, 0, head.look)
            g.head.setScale(head.scale)
            g.jaw.setEuler(0, 0, -rig.goose.jaw)
        }
        if let d = disco {
            show(d.post, rig.has("disco"))
            if let plate = d.plate {
                // Turned back by as much as the rig leans, so it lies flat on the roof.
                show(plate, rig.has("disco"))
                plate.setEuler(0, 0, rig.has("eject") ? -BY_SEAT.tilt : -DISCO.tilt)
            }
            show(d.ball, rig.has("disco"))
            d.rig.position = f3(rig.discoRoot)
            d.rig.quaternion = fq(rig.discoTurn)
            d.ball.setEuler(0, rig.discoSpin, 0)
        }
        if let s = siren {
            let on = rig.has("siren")
            s.root.visible = on
            s.root.position = f3(rig.beaconRoot)
            s.root.setScale(rig.beaconSize)
            show(s.body, on)
            show(s.lead, on && rig.beaconHat == nil && !rig.beaconBeside)
            show(s.lamp, on && rig.beacon.lamp > 0)
            if let beams = s.beams {
                show(beams, on && rig.beacon.level > 0, Float(rig.beacon.level))
                beams.setEuler(0, rig.beacon.turn, 0)
            }
            for c in s.cones {
                c.shade = ShaderFX.EFFECT
                c.params[0] = SIMD4(ShaderFX.Kind.cone.rawValue, 0, 0, 0)
                c.params[1] = SIMD4(PartsMesh.SIREN, 0.9)
            }
        }
        if let skis { show(skis, rig.has("skis")) }
        if let pipes { show(pipes, rig.has("paint")) }
        if let halo {
            // Over whatever is highest up there (geometry/taxi.js `dressRoof`).
            // Posed either way, for the ghost to take (Game/ExtraLife.swift).
            show(halo, rig.has("life"))
            halo.visible = halo.visible && haloOut
            let back = rig.has("goose") || (rig.has("disco") && rig.has("eject"))
            let hat = HAT_IDS.contains { rig.has($0) } || (holiday && !hidesHoliday)
            let under = rig.has("goose") ? HALO.goose : rig.has("disco") ? HALO.disco : HALO.bare
            halo.position = f3(V3((back || rig.has("disco") ? (rig.has("eject") ? BY_SEAT.goose : ROOF_BACK) : 0) + haloSwing.x,
                                  TAXI_ROOF_Y + under + (hat ? HALO.hat : 0) + haloSwing.y, 0))
            halo.setEuler(0, 0, HALO.tilt + haloSwing.roll)
        }
        self.dark = dark
        self.sun = sun
        // Only when it changes: the garage drops a hat on from above by the same number.
        let raised = rig.hatFloor != hatFloor
        hatFloor = rig.hatFloor
        for h in hats {
            let on = rig.has(h.id), bird = rig.has("goose"), ball = rig.has("disco") && !bird, chair = rig.has("eject") && !bird && !ball
            show(h.goose, on && bird, 0.5)
            show(h.disco, on && ball)
            show(h.seat, on && chair, 0.68)
            h.seat.position = f3(rig.seatHat)
            if raised { h.roof.position.y = Float(TAXI_ROOF_Y + hatFloor) }
            // Falling onto the roof as the taxi leaves the drive-through (BurgerHat.swift).
            if h.id == "burger", on, hatOnRoof, hatUp != droppedFrom { h.roof.position.y = Float(TAXI_ROOF_Y + hatFloor + hatUp) }
            show(h.roof, on && hatOnRoof)
        }
        droppedFrom = hatUp
        if let tongue { show(tongue, rig.dogTongue() != nil) }
    }
    /// How far over the roof the burger hat is, and was last frame.
    var hatUp = 0.0
    private var droppedFrom = 0.0
    private func strike(_ bolts: [KitNode], _ now: Magnet.Bolt?) {
        for (n, bolt) in bolts.enumerated() {
            bolt.visible = now?.shape == n
            guard bolt.visible, let now else { continue }
            bolt.position = f3(now.position)
            bolt.quaternion = fq(now.quaternion)
            bolt.scale = f3(now.scale)
        }
    }

    // MARK: What bends, and the mirror ball

    private var coil: Flexible? = nil, chair: Flexible? = nil, neck: Flexible? = nil
    private var dog: [String: Flexible] = [:]
    private var crest: Crest? = nil
    private var tassel: Flexible? = nil
    private var bobbles: Bobbles? = nil
    private var mirrors: MirrorBall? = nil
    /// The paint in the pipes, and a number that moves with it (Game/PaintTrail.swift).
    var ink: (color: V3, version: Int) = (TRAIL_INKS[0], 0)
    /// The rocket's flames, by silhouette: which color each corner is, and what they were last painted in.
    private var fires: [Int: (layer: [Int], ink: [V3], colors: [Float], version: Int)] = [:]
    private var pipesBaked: (colors: [Float], ink: [Int])? = nil
    private var sun = V3(0, 1, 0), dark = 0.0
    /// Towards the camera the ball is seen from: the game's, or the startup screen's.
    var view = VIEW_DIR
    private var version = 0
    /// The coils, the neck, the ears and the tongue, laid along this frame's curves, and what the ball's tiles show. Nothing
    /// while none of them is on the car.
    func patches(bake: (String) -> BakedMesh?) -> [TaxiPatch] {
        var out: [TaxiPatch] = []
        version += 1
        if glove != nil, rig.gloveShown {
            let name = "taxi-part-glove-spring"
            if coil == nil { coil = bake(name).map { gloveCoil($0.positions, $0.normals) } }
            if let coil {
                let at = rig.placeGlove()
                let bent = coil.laid(at.coil, deep: at.deep)
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if seat != nil, rig.drawn("eject") {
            let name = "taxi-part-seat-spring"
            if chair == nil { chair = bake(name).map { seatCoil($0.positions, $0.normals) } }
            if let chair {
                let at = rig.placeSeat()
                let bent = chair.laid(at.coil, deep: at.deep)
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if goose != nil, rig.has("goose") {
            let name = "taxi-part-goose-neck"
            if neck == nil { neck = bake(name).map { gooseNeckTube($0.positions, $0.normals) } }
            if let neck {
                let at = rig.gooseNeck()
                let bent = neck.laid(at.curve, wide: at.wide)
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if rig.has("dog") {
            let ears = rig.dogEars()
            for (name, curve) in [("taxi-part-dog-ear-left", ears[0]), ("taxi-part-dog-ear-right", ears[1]), ("taxi-part-dog-tongue", rig.dogTongue())] {
                guard let curve else { continue }
                if dog[name] == nil {
                    dog[name] = bake(name).map { name.hasSuffix("tongue") ? dogTongueStrap($0.positions, $0.normals) : dogEarStrap($0.positions, $0.normals) }
                }
                guard let bent = dog[name]?.laid(curve) else { continue }
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if pipes != nil, rig.has("paint") {
            let name = "taxi-part-paint"
            if pipesBaked == nil, let m = bake(name) {
                // The kit has them full of whichever color its run opened on.
                let inks: [SIMD3<Float>] = TRAIL_INKS.map(f3)
                var wet: [Int] = []
                for i in 0..<(m.colors.count / 3) {
                    let c = SIMD3<Float>(m.colors[i * 3], m.colors[i * 3 + 1], m.colors[i * 3 + 2])
                    if inks.contains(where: { simd_length($0 - c) < 0.02 }) { wet.append(i) }
                }
                pipesBaked = (m.colors, wet)
            }
            if let p = pipesBaked {
                var colors = p.colors
                for i in p.ink { colors[i * 3] = Float(ink.color.x); colors[i * 3 + 1] = Float(ink.color.y); colors[i * 3 + 2] = Float(ink.color.z) }
                out.append(TaxiPatch(name: name, colors: colors, version: ink.version))
            }
        }
        if jet != nil, rig.jet.flame.n >= 0, let now = rig.fireInk() {
            let n = rig.jet.flame.n, name = "taxi-jet-flame-\(n)"
            if fires[n] == nil, let m = bake(name) {
                // The kit has it in the plume's plain colors: which of the three each corner is.
                let plain = [0xFF5D18, 0xFF9E12, 0xFFF6D8].map { f3(colorHex($0)) }
                let layer = (0..<(m.colors.count / 3)).map { i -> Int in
                    let c = SIMD3<Float>(m.colors[i * 3], m.colors[i * 3 + 1], m.colors[i * 3 + 2])
                    return plain.indices.min { simd_length(plain[$0] - c) < simd_length(plain[$1] - c) } ?? 0
                }
                fires[n] = (layer, [], m.colors, 0)
            }
            if var fire = fires[n] {
                if fire.ink != now {
                    for (i, k) in fire.layer.enumerated() {
                        fire.colors[i * 3] = Float(now[k].x); fire.colors[i * 3 + 1] = Float(now[k].y); fire.colors[i * 3 + 2] = Float(now[k].z)
                    }
                    fire.ink = now
                    fire.version = version
                    fires[n] = fire
                }
                out.append(TaxiPatch(name: name, colors: fire.colors, version: fire.version))
            }
        }
        if rig.has("mohawk") {
            let name = "taxi-part-mohawk-crest"
            if crest == nil { crest = bake(name).map { Crest(positions: $0.positions, normals: $0.normals) } }
            if let bent = crest?.bent(rig.crest, way: rig.crestWay) {
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if rig.has("fez") {
            let name = "taxi-part-fez-tassel"
            if tassel == nil { tassel = bake(name).map { tasselStrap($0.positions, $0.normals) } }
            if let bent = tassel?.laid(tasselCurve(rig.tassel, way: rig.crestWay)) {
                out.append(TaxiPatch(name: name, positions: bent.positions, normals: bent.normals, version: version))
            }
        }
        if rig.has("sombrero") {
            let name = "taxi-part-sombrero-balls"
            if bobbles == nil { bobbles = bake(name).map { Bobbles(positions: $0.positions, normals: $0.normals) } }
            if let swung = bobbles?.swung(rig.bobbles) {
                out.append(TaxiPatch(name: name, positions: swung.positions, normals: swung.normals, version: version))
            }
        }
        if disco != nil, rig.has("disco") {
            let name = "taxi-part-disco-ball"
            if mirrors == nil { mirrors = bake(name).map { MirrorBall($0) } }
            if let mirrors {
                let turn = multiplyQuaternions(rig.discoTurn, quatEuler(0, rig.discoSpin, 0))
                out.append(TaxiPatch(name: name, colors: mirrors.colors(multiplyQuaternions(rig.pose().quaternion, turn), sun: sun, dark: dark, view: view),
                                     version: version))
            }
        }
        return out
    }
}

/// geometry/mirrorball.js `mirrorNodes`: each tile shows the street it is turned to, a house, the sky or
/// the road, with four colored lamps and the sun in it.
///
/// **A color rewrite and not a shader**, as the chameleon paint is. A tile is flat and the camera never
/// turns, so the whole tile is one color and the sum a tile is the shader's own answer. A new case in
/// Shaders.metal would also turn away the 2017 Apple TV's stored pipelines (docs/native.md).
struct MirrorBall {
    private static let SKY = hex(0x8CC4E8), HAZE = hex(0xF4EFE4), ROAD = hex(0x59606C)
    private static let WALLS = [hex(0xC98A5E), hex(0x5E6E8C), hex(0xE3CFA8)]
    private static let LAMPS = [(hex(0xFF5FC4), V3(0.28, 0.95, 0.14)), (hex(0x4FC3FF), V3(-0.42, 0.78, 0.46)),
                                (hex(0xFFC94A), V3(0.9, 0.36, -0.25)), (hex(0x5CF08B), V3(0.1, 0.2, 0.975))]
    /// The palette's own numbers: the web's shader writes the canvas's, not light.
    private static func hex(_ h: Int) -> V3 { V3(Double(h >> 16 & 255), Double(h >> 8 & 255), Double(h & 255)) / 255 }
    private static func ease(_ x: Double, _ a: Double, _ b: Double) -> Double {
        let t = max(0, min(1, (x - a) / (b - a)))
        return t * t * (3 - 2 * t)
    }

    private struct Tile { let from: Int, count: Int, normal: V3, tint: V3 }
    /// Runs of vertices that face one way in one tint: a tile's six, or one of the dark core's corners.
    private let tiles: [Tile]
    private let size: Int
    init(_ m: BakedMesh) {
        func at(_ a: [Float], _ i: Int) -> V3 { V3(Double(a[i * 3]), Double(a[i * 3 + 1]), Double(a[i * 3 + 2])) }
        size = m.colors.count
        var out: [Tile] = []
        var i = 0
        while i < size / 3 {
            let n = at(m.normals, i), c = at(m.colors, i)
            var k = i + 1
            while k < size / 3, at(m.normals, k) == n, at(m.colors, k) == c { k += 1 }
            out.append(Tile(from: i, count: k - i, normal: n, tint: c))
            i = k
        }
        tiles = out
    }

    /// What a tile facing `n` in the world shows, in the canvas's own numbers.
    static func shows(_ n: V3, _ tint: V3, sun: V3, dark: Double, view: V3 = VIEW_DIR) -> V3 {
        let r = n * (2 * simd_dot(view, n)) - view
        let noise = sin((atan2(r.z, r.x) * 2.8648).rounded(.down) * 12.9898) * 43758.5453
        let house = noise - noise.rounded(.down)
        let up = simd_dot(r, sun)
        var seen: V3
        if r.y < -0.12 { seen = ROAD }
        else if r.y < 0.1 + 0.35 * house { seen = WALLS[house < 0.34 ? 0 : house < 0.67 ? 1 : 2] * (0.72 + 0.4 * max(0, up)) }
        else { seen = HAZE + (SKY - HAZE) * ease(r.y, 0.1, 0.8) }
        seen *= 1 - 0.4 * dark
        for (color, way) in LAMPS { seen += color * (ease(simd_dot(r, way), 0.93, 0.975) * (0.55 + 0.75 * dark)) }
        let hot = tint.z >= 0.3 ? ease(up, 0.955, 0.985) * (1 - 0.45 * dark) : 0
        return seen * tint + V3(repeating: 1.15 * hot)
    }

    /// Every vertex's color with the ball turned to `turn`, in light, as a mesh's colors are kept.
    func colors(_ turn: Q4, sun: V3, dark: Double, view: V3 = VIEW_DIR) -> [Float] {
        var out = [Float](repeating: 0, count: size)
        for t in tiles {
            let c = MirrorBall.shows(applyQuaternion(t.normal, turn), t.tint, sun: sun, dark: dark, view: view)
            let light = SIMD3(Float(srgbToLinear(min(1, c.x))), Float(srgbToLinear(min(1, c.y))), Float(srgbToLinear(min(1, c.z))))
            for i in t.from..<(t.from + t.count) { out[i * 3] = light.x; out[i * 3 + 1] = light.y; out[i * 3 + 2] = light.z }
        }
        return out
    }
}

/// What the parts leave in the street: the ejected rider's flame, the bang and the air behind them, the squawk, the ball's stars and the
/// flares at the wheels. All in the kit, at the scene's top, but the flares, which are the taxi's.
final class PartsFx {
    private let flame: KitNode?, blast: KitNode?, stream: KitNode?, puddles: KitNode?
    private let spent: KitNode?
    private let notes: [KitNode], rings: [KitNode], stars: [KitNode], flares: [KitNode]
    private(set) var missing: [String] = []

    init(kit: Kit, taxi: KitNode) {
        flame = kit.node("eject-flame")
        blast = kit.node("eject-blast", under: taxi)
        stream = kit.node("eject-stream")
        spent = kit.node("taxi-part-siren").map { kit.cloneToTop($0) }
        spent?.visible = false
        puddles = kit.node(OilPuddles.name)
        notes = (0..<16).compactMap { kit.node("squawk-note-\($0)") }
        rings = (0..<5).compactMap { kit.node("squawk-ring-\($0)") }
        flares = ["left", "right"].compactMap { kit.node("taxi-slide-flare-\($0)", under: taxi) }
        // The web's are one instanced mesh; the fender's glint is the same star on a quad of its own.
        let star = kit.node("taxi-glint-0")
        stars = (0..<4).compactMap { _ in star.map { kit.clone($0) } }
        for s in stars { s.visible = false }
        if flame == nil { missing.append("eject-flame") }
        if blast == nil { missing.append("eject-blast") }
        if stream == nil { missing.append("eject-stream") }
        if puddles == nil { missing.append(OilPuddles.name) }
        if notes.count != 16 || rings.count != 5 { missing.append("squawk-*") }
        if flares.count != 2 { missing.append("taxi-slide-flare-*") }
        if stars.count != 4 { missing.append("taxi-glint-0") }
    }

    func pose(ejector: Ejector, squawk: Squawk, disco: Disco, slides: SlideSparks, oil: (shown: Bool, light: Double), light: SirenDrop) {
        // Dimmed with the day: it is unlit, and a rainbow at midnight is a lamp.
        puddles?.visible = oil.shown
        puddles?.materialColor = SIMD3(repeating: Float(oil.light))
        spent?.visible = light.shown
        if light.shown {
            spent?.position = f3(light.at)
            spent?.quaternion = fq(light.quaternion)
            spent?.setScale(light.scale)
        }
        // It hangs off the figure, under the seat of their trousers, so the pose that turns them turns it.
        flame?.visible = ejector.flame?.scale != nil
        if let flame, let (person, home, size) = ejector.flame, let size {
            let q = person.quaternion
            flame.position = f3(home + person.position + applyQuaternion(Ejector.flameAt * person.scale, q))
            flame.quaternion = fq(q)
            flame.scale = f3(size * person.scale)
        }
        blast?.visible = ejector.blast.wide > 0
        blast?.scale = f3(V3(ejector.blast.wide, ejector.blast.tall, ejector.blast.wide))
        stream?.visible = ejector.stream != nil
        for (pool, slots) in [(notes, squawk.notes), (rings, squawk.rings)] {
            for (n, s) in zip(pool, slots) {
                n.visible = s.visible
                if !s.visible { continue }
                n.position = f3(s.p)
                n.quaternion = fq(s.quaternion)
                n.scale = f3(s.scale)
            }
        }
        for (n, s) in zip(stars, disco.stars.stars) {
            n.visible = disco.shown && s.scale > 0
            if !n.visible { continue }
            n.position = f3(s.position)
            n.quaternion = fq(s.quaternion)
            n.setScale(s.scale)
            n.shade = 268435456           // Renderer.GLINT, as Glint.swift
            n.params[0] = SIMD4(1, 0.9046611743890203, 0.6724431569510133, 1)
        }
        for (n, f) in zip(flares, slides.flares) {
            n.visible = f.visible
            if !f.visible { continue }
            n.scale = f3(f.scale)
            n.materialColor = SLIDE_TINTS[f.level].map(f3)
        }
    }
}
