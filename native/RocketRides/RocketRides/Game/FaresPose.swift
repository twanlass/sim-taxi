import Foundation
import simd

// The fare board's meshes: each slot's state (Fares.swift `FareSlot`, FareMarker.swift,
// TargetRing.swift, Person.swift) written to the kit's nodes. Nothing here decides anything; it
// copies. The nodes are found by the names the web gives them (see `FareSlotNodes`), all seven
// slots are in the scene from load, so nothing is cloned.
//
// What the web does through a material is written to the node's paint (`tint`, `opacity`, `glow`)
// where that can say it, and marked `// LOOK:` either way. Two things are shader uniforms with no
// node to carry them, and the renderer has to be handed them: the pie's fill (`marker.uFill`, on
// the crystal) and the beam's head (`ring.sweepHead`, on each disc's sweep).

/// The multiplier that turns the colour a node was baked with into `hex`.
private func tint(_ hex: String, from baked: String, scale: Double = 1) -> SIMD3<Float> {
    let a = hexLinear(baked)
    let b = hexLinear(hex)
    return SIMD3(b.x / max(a.x, 1e-3), b.y / max(a.y, 1e-3), b.z / max(a.z, 1e-3)) * Float(scale)
}
private func f3(_ p: SIMD3<Double>) -> SIMD3<Float> { SIMD3(Float(p.x), Float(p.y), Float(p.z)) }
// palette.js `santaRed`, `santaBelt`; geometry/person.js `LEGS`, the rider's trousers.
private let SANTA_RED_HEX = "#C8202A"
private let SANTA_BELT_HEX = "#1C1A1A"
private let RIDER_LEGS_HEX = "#3C3A45"

/// A disc's nodes: geometry/targetring.js `group` ('targetRing') and its four layers.
struct RingNodes {
    let group: KitNode
    let rim: KitNode?, fill: KitNode?, sweep: KitNode?, dot: KitNode?
    init(_ kit: Kit, _ group: KitNode) {
        self.group = group
        rim = kit.node("ringRim", under: group)
        fill = kit.node("ringFill", under: group)
        sweep = kit.node("ringSweep", under: group)
        dot = kit.node("ringDot", under: group)
    }
    /// `baked` is the colour the kit baked this disc at.
    func pose(_ ring: TargetRing, baked: String, glow: Double = 1) {
        group.visible = ring.visible
        group.position = f3(ring.position)
        group.setScale(ring.scale)
        // LOOK: every layer wears the base colour. A checkpoint is white.
        let base = ring.isWaypoint() ? "#FFFFFF" : ring.color
        rim?.tint = tint(base, from: baked)
        fill?.tint = tint(base, from: baked)
        sweep?.tint = tint(base, from: baked)
        dot?.tint = tint(base, from: baked)
        // Put away while the seat is full: no layer draws.
        for n in [rim, fill, sweep] { n?.visible = ring.layersVisible }
        // The beam's `uHead` and `uTail` (radians): the renderer's ring-sweep shader (DrawU flag
        // 134217728, `Renderer.SWEEP`) fades each fragment by how far it trails the head.
        sweep?.shade = 134217728
        sweep?.params[0] = SIMD4(Float(ring.sweepHead), Float(SWEEP_TAIL), 0, 0)
        dot?.visible = ring.dotVisible
        dot?.setScale(ring.dotScale)
        dot?.opacity = Float(ring.dotOpacity / 0.85)                // LOOK: baked at WAYPOINT_DOT_ALPHA
        for n in [rim, fill, sweep, dot] { n?.bloom = Float(glow) }  // `setEmissiveScale`: the bloom's share
    }
}

/// A rider's figure: 'person' and its joints (geometry/person.js).
final class FigureNodes {
    let kit: Kit
    let person: KitNode
    let personRig: KitNode?
    let chest: KitNode?, legL: KitNode?, legR: KitNode?, armL: KitNode?, armR: KitNode?
    let shinL: KitNode?, shinR: KitNode?, foreL: KitNode?, foreR: KitNode?, bagPivot: KitNode?
    /// Every mesh of the figure, for the fade and the select pop's lift.
    let meshes: [KitNode]
    let robberKit: [KitNode], santaKit: [KitNode]
    let luggage: [String: KitNode]
    let sleeves: [KitNode], thighs: [KitNode], shins: [KitNode]

    init(_ kit: Kit, _ person: KitNode) {
        self.kit = kit
        self.person = person
        personRig = kit.node("person-rig", under: person)
        let part = { (name: String) in kit.node(name, under: person) }
        chest = part("chest"); legL = part("legL"); legR = part("legR"); armL = part("armL"); armR = part("armR")
        shinL = part("shinL"); shinR = part("shinR"); foreL = part("foreL"); foreR = part("foreR"); bagPivot = part("bagPivot")
        let under = kit.descendants(of: person)
        meshes = under.filter { $0.draw != nil && $0.name != "person-shadow" }
        // geometry/person.js names the kits' parts plainly ('mask', 'coat'...), as Person.swift does.
        let robberParts: Set<String> = ["mask", "cap", "jacket", "sackBag", "sackNeck"]
        let santaParts: Set<String> = ["coat", "belt", "coatTrim", "beard", "hatBrim", "hatCrown", "hatTip", "bobble", "toySack", "toyNeck"]
        robberKit = under.filter { $0.name.hasPrefix("robber-") || robberParts.contains($0.name) }
        santaKit = under.filter { $0.name.hasPrefix("santa-") || santaParts.contains($0.name) }
        var bags: [String: KitNode] = [:]
        for n in under where n.name.hasPrefix("luggage-") { bags[String(n.name.dropFirst(8))] = n }
        luggage = bags
        sleeves = [armL, armR, foreL, foreR].compactMap { $0 }
        thighs = [legL, legR].compactMap { $0 }
        shins = [shinL, shinR].compactMap { $0 }
    }

    /// `offset` is a group's friend's own spot along the kerb; `kerb` only names the place in a print.
    func pose(_ st: FarePerson, offset: SIMD3<Double> = .zero, at kerb: SIMD3<Float> = .zero) {
        if let block = st.block {
            // A block person carries its own dress, paint and bag (PeopleSkins.swift).
            if block.skin == nil, let personRig { block.skin = BlockSkin(block, kit: kit, rig: personRig) }
            if FaresPose.santaAid && !st.robber { block.setSanta(true) }
            let g = block.group
            person.position = f3(SIMD3(g.position.x, g.position.y, g.position.z) + offset)
            person.quaternion = simd_quatf(ix: Float(g.quaternion.x), iy: Float(g.quaternion.y), iz: Float(g.quaternion.z), r: Float(g.quaternion.w))
            person.scale = f3(g.scale)
            person.visible = g.visible
            return
        }
        person.position = f3(st.position + offset)
        person.setEuler(st.rotation.x, st.rotation.y, st.rotation.z)
        person.scale = SIMD3(Float(st.scale), Float(st.height), Float(st.depth))
        person.visible = st.visible
        chest?.setEuler(st.chest.x, st.chest.y, st.chest.z)
        legL?.setEuler(st.legL.x, st.legL.y, st.legL.z)
        legR?.setEuler(st.legR.x, st.legR.y, st.legR.z)
        armL?.setEuler(st.armL.x, st.armL.y, st.armL.z)
        armR?.setEuler(st.armR.x, st.armR.y, st.armR.z)
        shinL?.setEuler(st.shinL.x, st.shinL.y, st.shinL.z)
        shinR?.setEuler(st.shinR.x, st.shinR.y, st.shinR.z)
        foreL?.setEuler(st.foreL.x, st.foreL.y, st.foreL.z)
        foreR?.setEuler(st.foreR.x, st.foreR.y, st.foreR.z)
        bagPivot?.setEuler(st.bagPivot.x, st.bagPivot.y, st.bagPivot.z)
        // `-santa 1` (a stills aid, docs/native.md): every ordinary rider dressed as Santa, the
        // web's `slot.passenger.standing.setSanta(true)` from the console.
        let santa = st.santa || (FaresPose.santaAid && !st.robber)
        if santa && FaresPose.santaAid && !FaresPose.santaSaid {
            FaresPose.santaSaid = true
            print("[native] santa: rider at \(kerb.x), \(kerb.z)")
        }
        for n in robberKit { n.visible = st.robber }
        for n in santaKit { n.visible = santa }
        for (kind, n) in luggage {
            n.visible = kind == st.carrying
            // `material.color.set(color)` on a bag baked white: the tint is the colour itself.
            if kind == st.carrying { n.tint = hexLinear(st.luggageColor); n.setScale(st.bagScale) }
        }
        // The robber's sleeves go dark (SLEEVE_TINT 0.28 on the vertex colours). Santa's sleeves,
        // trousers and boots are person.js's `tintTo`: the ratio of his colour to the one the
        // limb was built in. Every rider is `createPerson` with the defaults (game/fares.js
        // `createPassengerPin`), so the figure's palette is PALETTE.passenger (#FFFFFF) on the
        // arms and LEGS (#3C3A45) below. The two kits never meet: a robber's spawn clears Santa
        // first (fares.js `spawnRobber`), which is why the robber's 0.28 wins here.
        let one = SIMD3<Float>(repeating: 1)
        for n in sleeves { n.tint = st.robber ? SIMD3(repeating: 0.28) : santa ? tint(SANTA_RED_HEX, from: "#FFFFFF") : one }
        for n in thighs { n.tint = santa ? tint(SANTA_RED_HEX, from: RIDER_LEGS_HEX) : one }
        for n in shins { n.tint = santa ? tint(SANTA_BELT_HEX, from: RIDER_LEGS_HEX) : one }
        // The exit's and the bail's fade: below 1 the renderer blends the figure without
        // writing depth, as the web's `setOpacity` switches its materials to.
        for n in meshes { n.opacity = Float(st.opacity) }
        // The select pop lifts every mesh's emissive from black to `st.emissive` (0...0.3).
        for n in meshes { n.lift = SIMD3(repeating: Float(st.emissive)) }
    }
}

/// One slot's nodes, by the names game/fares.js `createSlot` and the builders under it give them.
final class FareSlotNodes {
    let root: KitNode
    // The rider's pin: 'passenger' > 'post' > 'person' (geometry/marker.js, geometry/person.js).
    let passenger: KitNode, passPost: KitNode
    let figure: FigureNodes
    /// A group's friends: copies of the figure, made the first time this slot holds one.
    private(set) var friends: [FigureNodes] = []
    private let kit: Kit
    let curse: KitNode?
    let curseLayers: [KitNode]
    // The drop-off's pin: 'destination' > 'post' > 'targetRing'.
    let destination: KitNode, destPost: KitNode
    let destRing: RingNodes?
    // The crystal ('fareMarker' > 'crystal' / 'mystery') and the kerb disc under it.
    let marker: KitNode, crystal: KitNode?, mystery: KitNode?
    /// Each with its black outline hull, which fades with it.
    let crystalLayers: [KitNode], mysteryLayers: [KitNode]
    let kerbRing: RingNodes?
    /// A special rider's glyph: a copy of the question mark and its outline, whose vertices are
    /// swapped for the kind's (Game/RiderGlyph.swift, through `Game.geometries()`).
    private var glyph: (fill: KitNode, rim: KitNode?)?
    /// What a group pays, over the glyph: another copy, under it.
    private var tag: (fill: KitNode, rim: KitNode?)?

    init?(_ kit: Kit, index: Int) {
        guard let root = kit.node("fareSlot\(index)"),
              let passenger = kit.node("passenger", under: root), let passPost = kit.node("post", under: passenger),
              let person = kit.node("person", under: passPost),
              // `fareDestination` in a kit baked since #1006, which gave the web's group a name of its own.
              let destination = kit.node("fareDestination", under: root) ?? kit.node("destination", under: root), let destPost = kit.node("post", under: destination),
              let marker = kit.node("fareMarker", under: root) else { return nil }
        self.root = root; self.passenger = passenger; self.passPost = passPost
        self.destination = destination; self.destPost = destPost; self.marker = marker
        self.kit = kit
        figure = FigureNodes(kit, person)
        curse = kit.node("curseBubble", under: passPost)
        curseLayers = curse.map { kit.descendants(of: $0) } ?? []
        destRing = kit.node("targetRing", under: destination).map { RingNodes(kit, $0) }
        crystal = kit.node("crystal", under: marker)
        mystery = kit.node("mystery", under: marker)
        crystalLayers = crystal.map { [$0] + kit.descendants(of: $0) } ?? []
        mysteryLayers = mystery.map { [$0] + kit.descendants(of: $0) } ?? []
        // Baked opaque: a blend would not write depth and the black hull would show through it, so the
        // question mark dissolves (three blends it).
        for n in mysteryLayers { n.dissolve = true }
        // A bake whose first rider was already up in a timed shift caught the web's own head over them
        // (`glyph-group1`, slot 0). The app draws its own (`glyph` below), and nothing poses the baked one: left
        // showing, it hung as a second, frozen green head over whoever used the slot.
        for n in kit.children(of: marker) where n.name.hasPrefix("glyph-") { n.visible = false }
        // The marker's own disc sits on the slot's root, beside the pins.
        kerbRing = kit.children(of: root).first { $0.name == "targetRing" }.map { RingNodes(kit, $0) }
    }

    func pose(_ slot: FareSlot) {
        root.visible = slot.rootVisible
        // --- the rider ---
        let p = slot.passenger
        passenger.visible = p.groupVisible
        passenger.position = f3(p.groupPosition)
        passPost.position = f3(p.postPosition)
        passPost.setScale(p.postScale)
        if let st = p.standing {
            figure.pose(st, at: passenger.position + passPost.position)
        }
        // A group's friends, on copies of this slot's figure beside it.
        for (n, f) in slot.party.friends.enumerated() {
            while friends.count <= n { friends.append(FigureNodes(kit, kit.clone(figure.person, under: passPost))) }
            friends[n].pose(f.figure, offset: SIMD3(f.dx, 0, f.dz))
            if !f.visible { friends[n].person.visible = false }
        }
        if let curse {
            let c = slot.curse
            curse.visible = c.visible
            curse.position = f3(c.position)
            curse.setScale(c.scale)
            // `group.quaternion.copy(BILLBOARD); group.rotateZ(roll)`: BILLBOARD * rotZ(roll).
            let q = FareMarkerConsts.BILLBOARD
            let b = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            curse.quaternion = b * simd_quatf(angle: Float(c.roll), axis: SIMD3(0, 0, 1))
            for n in curseLayers { n.opacity = Float(c.opacity) }   // LOOK: all three layers' opacity
        }
        // --- the drop-off ---
        let d = slot.destination
        destination.visible = d.groupVisible
        destination.position = f3(d.groupPosition)
        destPost.position = f3(d.postPosition)
        destPost.setScale(d.postScale)
        if let ring = d.ring { destRing?.pose(ring, baked: fareColor(URGENCY_SEGMENTS)) }
        // --- the crystal and its disc ---
        let m = slot.marker
        marker.visible = m.groupVisible
        marker.position = f3(m.groupPosition)
        marker.setScale(m.groupScale)
        // The edge mark's fade for distance (faremarker.js `setFade`), and its halo with it.
        for n in crystalLayers + mysteryLayers { n.opacity = Float(1 - m.fade) }
        if let crystal {
            crystal.visible = m.meshVisible
            crystal.position = f3(m.meshPosition)
            crystal.setScale(m.meshScale)
            // The highlight lerps emissiveIntensity EMISSIVE...HIGHLIGHT_EMISSIVE (`glow`), and
            // `emissiveScale` is the bloom's share (`bloom`). Colour and emissive are one hue at two
            // strengths (gpumarker.js sets both from `color`), so the tint recolours both
            // (`tintsEmissive`); the baked emissive is the baked colour x 0.35, so the ratio is exact.
            // The pie's fill is `m.uFill`, a uniform: flag 65536 in the renderer reads it off the node.
            crystal.tint = tint(m.color, from: fareColor(URGENCY_SEGMENTS))
            crystal.tintsEmissive = true
            crystal.fill = Float(m.uFill)
            crystal.glow = Float((Diamond.EMISSIVE + (Diamond.HIGHLIGHT_EMISSIVE - Diamond.EMISSIVE) * m.highlight) / Diamond.EMISSIVE)
            crystal.bloom = Float(m.emissiveScale * (1 - m.fade))
        }
        if let mystery {
            mystery.visible = m.mysteryVisible
            mystery.position = f3(m.mysteryPosition)
            mystery.setScale(m.mysteryScale)
            let q = m.mysteryQuaternion
            mystery.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            mystery.glow = Float((Diamond.EMISSIVE + (Diamond.HIGHLIGHT_EMISSIVE - Diamond.EMISSIVE) * m.highlight) / Diamond.EMISSIVE)
            mystery.bloom = Float(m.emissiveScale * (1 - m.fade))
        }
        if let kind = m.glyph, let mystery {
            if glyph == nil {
                let copy = kit.clone(mystery)
                glyph = (copy, kit.children(of: copy).first)
            }
            let fill = glyph!.fill
            fill.geometryKey = RiderGlyph.key(kind, rim: false)
            glyph!.rim?.geometryKey = RiderGlyph.key(kind, rim: true)
            fill.position = f3(m.mysteryPosition)
            fill.setScale(m.mysteryScale)
            let q = m.mysteryQuaternion
            fill.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            // One hue at two strengths, as the crystal: the baked emissive is the question mark's
            // purple, so it goes (`glow`) and the glyph's own comes in its place (`lift`).
            let hue = hexLinear(m.color)
            fill.materialColor = hue
            fill.glow = 0
            fill.lift = hue * Float(Diamond.EMISSIVE + (Diamond.HIGHLIGHT_EMISSIVE - Diamond.EMISSIVE) * m.highlight)
            // Faded with distance as the question mark is; the copy carries its `dissolve`.
            for n in [fill, glyph!.rim].compactMap({ $0 }) {
                n.opacity = Float(1 - m.fade)
                n.bloom = Float(m.emissiveScale * (1 - m.fade))
            }
        }
        // What a group pays, over their heads and riding with them: a child of the glyph, white, with no glow.
        if let kind = m.tag, let glyph, let mystery {
            if tag == nil {
                let copy = kit.clone(mystery, under: glyph.fill)
                tag = (copy, kit.children(of: copy).first)
                copy.position = SIMD3(0, Float(RiderGlyph.PAY_LIFT), 0)
                copy.setScale(RiderGlyph.PAY_SCALE)
                copy.quaternion = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
                let white = hexLinear(SpecialPalette.pay)
                copy.materialColor = white
                copy.glow = 0
                copy.lift = white * Float(Diamond.EMISSIVE)
            }
            tag!.fill.geometryKey = RiderGlyph.key(kind, rim: false)
            tag!.rim?.geometryKey = RiderGlyph.key(kind, rim: true)
            for n in [tag!.fill, tag!.rim].compactMap({ $0 }) {
                n.opacity = Float(1 - m.fade)
                n.bloom = 0
            }
        }
        tag?.fill.visible = m.tag != nil
        glyph?.fill.visible = m.glyph != nil
        kerbRing?.pose(m.ring, baked: fareColor(URGENCY_SEGMENTS), glow: m.emissiveScale)
    }
}

/// The board's meshes. Build once the kit is loaded; call `pose` after each `fares.update`.
final class FaresPose {
    static let santaAid = UserDefaults.standard.bool(forKey: "santa")
    fileprivate static var santaSaid = false
    let nodes: [FareSlotNodes?]
    init(kit: Kit, slots: Int = MAX_FARES + RACE_SPARE_SLOTS) { nodes = (0..<slots).map { FareSlotNodes(kit, index: $0) } }
    /// Slots whose nodes the kit did not hold (a kit baked before the web names existed).
    var missing: [Int] { nodes.enumerated().filter { $0.element == nil }.map { $0.offset } }
    func pose(_ fares: FareSystem) {
        for slot in fares.slots { nodes[slot.index]?.pose(slot) }
    }
}
