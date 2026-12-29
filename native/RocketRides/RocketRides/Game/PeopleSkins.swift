import Foundation
import simd

// The block people as drawn. The web skins each one on the GPU (geometry/blockperson.js); here the
// pose is laid on the vertices each frame and the mesh goes to the renderer as one the game rewrites
// (`Game.geometries()`), which it already knows how to shade, fade, light up and shadow. Half a dozen
// figures in view at some 900 vertices each is nothing to a phone's CPU, and no shader learns of it.
//
// The kit keeps the figure it was baked with (tools/kit.mjs pins `people=classic`), for `-people
// classic`. A skin takes that figure's place under the same node: its parts are put away, and a copy
// of its suitcase stands in for the body, because luggage wears the material a block person does
// (`propMaterial({ smooth: true })`) over a white the vertex colours paint.

/// One block person on one kit figure.
final class BlockSkin {
    private unowned let person: Person
    let kit: Kit
    private var node: KitNode?
    private var bags: [(kind: String, node: KitNode)] = []
    private let grip = T3Object()
    let key: String

    /// `rig` is the kit's `person-rig`.
    init(_ person: Person, kit: Kit, rig: KitNode) {
        self.person = person
        self.kit = kit
        key = "block-person-\(rig.index)"
        // Another person may have stood on this node before (a road worker of the last closure).
        let copies = kit.children(of: rig).filter { $0.geometryKey?.hasPrefix(key) == true }
        for n in kit.children(of: rig) { n.visible = false }
        // Under the figure, or (a kit's light figure without bags) anybody's.
        func bag(_ kind: String) -> KitNode? { kit.node("luggage-\(kind)", under: rig) ?? kit.node("luggage-\(kind)") }
        for kind in LUGGAGE_KINDS {
            let name = "\(key)-\(kind)"
            if let n = copies.first(where: { $0.geometryKey == name }) { bags.append((kind, n)); continue }
            guard let from = bag(kind) else { continue }
            let n = kit.clone(from, under: rig)
            n.stand()
            n.geometryKey = name   // its own mesh all the same: nothing is ever filed under this
            bags.append((kind, n))
        }
        node = copies.first { $0.geometryKey == key }
        if node == nil, let from = bag(LUGGAGE_KINDS[0]) {
            node = kit.clone(from, under: rig)
            node!.geometryKey = key
        }
        node?.stand()
        PeopleSkins.add(self)
    }

    /// The paint and the bag, before the kit's matrices are worked out.
    func pose() {
        node?.opacity = Float(person.opacity)
        node?.lift = SIMD3(repeating: Float(person.emissive))
        for (kind, n) in bags {
            n.visible = kind == person.carrying
            if !n.visible { continue }
            person.body!.bag(grip)
            n.position = SIMD3(Float(grip.position.x), Float(grip.position.y), Float(grip.position.z))
            let q = grip.quaternion
            n.quaternion = simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w))
            n.setScale(grip.scale.x * person.bagScale)
            // `material.color.set(color)` on a bag baked white: the tint is the colour itself.
            n.tint = hexLinear(person.luggageColor)
            n.opacity = Float(person.opacity)
            n.lift = SIMD3(repeating: Float(person.emissive))
        }
    }
    /// The body in this frame's pose, if it is going to be drawn.
    func geometry() -> DynamicGeometry? {
        guard let node, node.shown, node.opacity > 0 else { return nil }
        var g = DynamicGeometry()
        person.body!.skin(matrix_identity_float4x4, into: &g)
        return g
    }
}

/// Everybody a kit is drawing.
enum PeopleSkins {
    private struct Entry { weak var skin: BlockSkin? }
    nonisolated(unsafe) private static var all: [Entry] = []
    static func add(_ skin: BlockSkin) {
        all.removeAll { $0.skin == nil || ($0.skin!.kit === skin.kit && $0.skin!.key == skin.key) }
        all.append(Entry(skin: skin))
    }
    /// Once the poses are in, before `kit.update()`.
    static func pose(_ kit: Kit) { for e in all { if let s = e.skin, s.kit === kit { s.pose() } } }
    /// After it, for the renderer.
    static func geometries(_ kit: Kit, into out: inout [String: DynamicGeometry]) {
        for e in all { if let s = e.skin, s.kit === kit, let g = s.geometry() { out[s.key] = g } }
    }
}
