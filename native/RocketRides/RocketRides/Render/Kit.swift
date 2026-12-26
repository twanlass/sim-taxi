import Foundation
import simd

/// The kit's tree (tools/kit.mjs): every object of the web scene that is not the standing city, as
/// a node with its local transform. The game poses nodes by name; the renderer reads each mesh's
/// world matrix and whether its whole chain is visible. Nodes are in three's traversal order, a
/// parent before its children, so one pass in order resolves the tree.
/// A node as tools/kit.mjs writes it: its local transform under `parent` (-1: the scene).
struct KitNodeData: Decodable {
    let name: String; let type: String; let parent: Int
    let position: [Float]; let quaternion: [Float]; let scale: [Float]
    let visible: Bool; let renderOrder: Float?; let draw: Int?; let baked: Bool?; let shape: [Float]?
    let bodyCount: Int?
}

/// A three.js `PointLight` as the frame sees it: no shadow, three's distance falloff
/// (`getDistanceAttenuation`: `1 / max(d^decay, 0.01)`, faded to 0 at `distance`).
///
/// The web has six in the scene: the two cop-car pairs (game/coplights.js) and the cruiser's two
/// lamps (sim/police.js). It keeps them counted at intensity 0 when dark, because three keys every
/// lit program on the light count and a light that comes and goes relinks the city
/// (`countInEveryPass`). Metal has no such key: the count is a uniform and the loop runs over the
/// live ones only, so a frame with no siren in it pays one uniform branch a lit fragment.
struct PointLight {
    static let MAX = 6
    var position: SIMD3<Float>
    /// colour x intensity, linear (three's `light.color` times `light.intensity`).
    var color: SIMD3<Float>
    var distance: Float
    var decay: Float
}

final class KitNode {
    let index: Int
    let name: String
    let type: String
    fileprivate(set) var parent: Int
    var position: SIMD3<Float>
    var quaternion: simd_quatf
    var scale: SIMD3<Float>
    var visible: Bool
    /// A lamp pod's own shape, which its level scales (geometry/lights.js `userData.shape`).
    let shape: SIMD3<Float>?
    let draw: Int?
    /// The taxi's shell: how many of its vertices are body, before its stock rear wheels (geometry/taxi.js `bodyCount`).
    let bodyVertices: Int?
    fileprivate(set) var children: [Int] = []
    fileprivate(set) var world = matrix_identity_float4x4
    /// Visible, and so is every node above it.
    fileprivate(set) var shown = true
    /// The pose it was baked with.
    let rest: (position: SIMD3<Float>, quaternion: simd_quatf, scale: SIMD3<Float>, visible: Bool)

    /// A copy under another parent (a pooled thing's next member).
    fileprivate init(_ i: Int, copying n: KitNode, parent p: Int) {
        index = i; name = n.name; type = n.type; parent = p
        position = n.position; quaternion = n.quaternion; scale = n.scale; visible = n.visible
        shape = n.shape; draw = n.draw; bodyVertices = n.bodyVertices; rest = n.rest; renderOrder = n.renderOrder
        dissolve = n.dissolve; opaque = n.opaque; tintsEmissive = n.tintsEmissive
        castShadow = n.castShadow; materialOpacity = n.materialOpacity; bloomScale = n.bloomScale
        materialColor = n.materialColor
    }

    let renderOrder: Float
    /// Per-node paint, for what the web does through a material: a colour multiplier, an opacity and
    /// an emissive scale (1 leaves the baked material alone).
    var tint = SIMD3<Float>(1, 1, 1)
    /// Below 1 on a mesh the bake drew opaque, the renderer fades it the way the web's material does:
    /// by default a blend (three's `transparent: true, depthWrite: false`, what the people, the boats
    /// and the planes switch to), or a dissolve when `dissolve` is set (an `alphaHash` material: the
    /// fire engine, the garbage truck, the rival's car). Not inherited: a fade is per mesh, as the
    /// web's is per material, so a caller fading a group writes every mesh under it.
    var opacity: Float = 1
    var dissolve = false
    /// three's `mesh.castShadow` set at run time, in place of the bake's (nil keeps it). True puts the
    /// mesh in the shadow pass even where its material is transparent, as three's shadow map does (it
    /// draws any caster, whatever its opacity): the birds while they stand on the deck. False takes
    /// it out: the cruiser's shell under half its fade.
    var castShadow: Bool? = nil
    /// The material's own `opacity` as the web sets it at run time, in place of the baked one, for a
    /// transparent material the bake caught at 0 (the depot's weld glow, `opacity` = the arc's level),
    /// which no multiplier (`opacity` above) can lift. `opacity` still multiplies it.
    var materialOpacity: Float? = nil
    /// The material's own `color` (linear) as the web sets it at run time, in place of the baked
    /// one, for a material the bake caught mid-change (the race rival's underglow, caught on a
    /// kick at 1.9x its colour). `tint` still multiplies it.
    var materialColor: SIMD3<Float>? = nil
    /// True draws a mesh the bake caught `transparent` as an opaque one (depth written, in the shadow
    /// pass, below 1 faded like any opaque mesh): three's `transparent = false` at run time, which a
    /// kit cannot carry. The roadworks zone's pools and placed meshes, baked mid-warm-up.
    var opaque = false
    var glow: Float = 1
    /// `tint` scales the emissive too, for a material whose emissive is its colour at another
    /// strength (the fare crystal: `emissive` = `color` x 0.35, both set from one hex), where the web
    /// recolours both and a tint of the colour alone left the glow on the baked hue.
    var tintsEmissive = false
    /// Added to the material's emissive after `glow` scales it (`material.emissive.setScalar(lift)`,
    /// the select pop on a rider: an emissive that starts black, which no scale can lift).
    var lift = SIMD3<Float>(0, 0, 0)
    /// Scales what the mesh sends the bloom (game/bloom.js `setEmissiveScale`, `userData.bloomScale`:
    /// a fare marker stepped back behind the rider in the car).
    var bloom: Float = 1
    /// `setEmissiveScale(mesh, s)` as the web writes it, over the level the mesh is marked at, for a
    /// mesh the bake caught at another scale (a gate lamp or the bank's alarm, baked dark at 0, which
    /// `bloom` cannot lift). nil keeps the baked level; `bloom` still multiplies it.
    var bloomScale: Float? = nil
    /// The colour mixed `toward.w` of the way to `toward.rgb` after `tint` (game/wreckage.js's
    /// scorch: `lerp(base * keep, wreckChar, mix)` on every material of the shell).
    var toward = SIMD4<Float>(0, 0, 0, 0)
    /// The fare crystal's `uFill` (radians eaten), for a draw the bake marked `pie`.
    var fill: Float = 0
    /// A shader of the game's own on this node's draw (a DrawU flag, e.g. 131072 the route band) and
    /// its uniforms, written over the draw's tuneA, tuneB, lobes and pond.
    var shade: UInt32 = 0
    var params = [SIMD4<Float>](repeating: .zero, count: 4)
    /// The key the game's rewritten geometry for this node goes under (`Game.geometries()`), where
    /// two nodes share a name: a clone of a mesh the web builds twice (the race rival's route band,
    /// a second `route-line`). nil: the node's name.
    var geometryKey: String? = nil
    /// The taxi's yellow swapped for this colour (linear) in the mesh's own vertex colours: a cab of
    /// Fare Thieves. A tint would colour the tyres too. The renderer keeps one set of colours a paint
    /// (`thievesRepaint`).
    var repaint: SIMD3<Float>? = nil

    init(_ i: Int, _ n: KitNodeData) {
        renderOrder = n.renderOrder ?? 0
        index = i; name = n.name; type = n.type; parent = n.parent
        position = SIMD3(n.position[0], n.position[1], n.position[2])
        quaternion = simd_quatf(ix: n.quaternion[0], iy: n.quaternion[1], iz: n.quaternion[2], r: n.quaternion[3])
        scale = SIMD3(n.scale[0], n.scale[1], n.scale[2])
        visible = n.visible
        shape = n.shape.map { SIMD3($0[0], $0[1], $0[2]) }
        draw = n.draw
        bodyVertices = n.bodyCount
        rest = (position, quaternion, scale, visible)
    }

    /// Shown, at its parent's origin, unturned and unscaled.
    func stand() {
        position = SIMD3(0, 0, 0); quaternion = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1); scale = SIMD3(1, 1, 1); visible = true
    }
    func setPosition(_ x: Double, _ y: Double, _ z: Double) { position = SIMD3(Float(x), Float(y), Float(z)) }
    func setScale(_ s: Double) { scale = SIMD3(repeating: Float(s)) }
    /// three's `rotation.set(x, y, z)` with an Euler order ('XYZ', 'YXZ', ...).
    func setEuler(_ x: Double, _ y: Double, _ z: Double, order: String = "XYZ") {
        quaternion = kitQuaternion(euler: SIMD3(x, y, z), order: order)
    }
}

/// three's Quaternion.setFromEuler.
func kitQuaternion(euler e: SIMD3<Double>, order: String) -> simd_quatf {
    let c1 = cos(e.x / 2), c2 = cos(e.y / 2), c3 = cos(e.z / 2)
    let s1 = sin(e.x / 2), s2 = sin(e.y / 2), s3 = sin(e.z / 2)
    var x = 0.0, y = 0.0, z = 0.0, w = 1.0
    switch order {
    case "YXZ":
        x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3
        z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3
    case "ZXY":
        x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3
        z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3
    case "ZYX":
        x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3
        z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3
    case "YZX":
        x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 + s1 * c2 * s3
        z = c1 * c2 * s3 - s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3
    case "XZY":
        x = s1 * c2 * c3 - c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3
        z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 + s1 * s2 * s3
    default: // XYZ
        x = s1 * c2 * c3 + c1 * s2 * s3; y = c1 * s2 * c3 - s1 * c2 * s3
        z = c1 * c2 * s3 + s1 * s2 * c3; w = c1 * c2 * c3 - s1 * s2 * s3
    }
    return simd_quatf(ix: Float(x), iy: Float(y), iz: Float(z), r: Float(w))
}

final class Kit {
    private(set) var nodes: [KitNode]
    private var byName: [String: [Int]] = [:]
    private(set) var roots: [Int] = []

    /// The kit's header alone (a command-line tool: no Metal), from an RRSC file.
    static func load(_ url: URL) throws -> Kit {
        struct Header: Decodable { let nodes: [KitNodeData] }
        let data = try Data(contentsOf: url, options: .alwaysMapped)
        let jsonBytes = Int(data.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 8, as: UInt32.self) })
        return Kit(try JSONDecoder().decode(Header.self, from: data.subdata(in: 12..<(12 + jsonBytes))).nodes)
    }

    /// A copy of a node and everything under it, under `parent` (default: the same parent), for a
    /// pool the web grows at run time. The copies share the original's meshes.
    @discardableResult
    func clone(_ root: KitNode, under parent: KitNode? = nil) -> KitNode {
        func copy(_ n: KitNode, _ p: Int) -> KitNode {
            let c = KitNode(nodes.count, copying: n, parent: p)
            nodes.append(c)
            if p >= 0 { nodes[p].children.append(c.index) } else { roots.append(c.index) }
            if !c.name.isEmpty { byName[c.name, default: []].append(c.index) }
            for k in n.children { _ = copy(nodes[k], c.index) }
            return c
        }
        return copy(root, parent?.index ?? root.parent)
    }
    /// The same at the top of the tree, for a copy placed in the world by hand (Game/ThievesMode.swift).
    func cloneTreeToTop(_ root: KitNode) -> KitNode {
        let at = roots.count
        let c = clone(root)
        if c.parent < 0 { return c }
        nodes[c.parent].children.removeAll { $0 == c.index }
        c.parent = -1
        roots.insert(c.index, at: at)
        return c
    }

    /// A copy of one node's mesh as a node of its own at the top of the tree, standing at the origin:
    /// what a mesh the game writes in world space hangs on (the neighbors, Game/PeopleSkins.swift).
    func cloneToTop(_ n: KitNode) -> KitNode {
        let c = KitNode(nodes.count, copying: n, parent: -1)
        c.stand()
        nodes.append(c)
        roots.append(c.index)
        if !c.name.isEmpty { byName[c.name, default: []].append(c.index) }
        return c
    }

    init(_ list: [KitNodeData]) {
        nodes = list.enumerated().map { KitNode($0.offset, $0.element) }
        for n in nodes {
            if n.parent >= 0 { nodes[n.parent].children.append(n.index) } else { roots.append(n.index) }
            if !n.name.isEmpty { byName[n.name, default: []].append(n.index) }
        }
        update()
    }

    /// The first node of that name, in the scene's order.
    func node(_ name: String) -> KitNode? { byName[name]?.first.map { nodes[$0] } }
    func all(_ name: String) -> [KitNode] { (byName[name] ?? []).map { nodes[$0] } }
    func children(of n: KitNode) -> [KitNode] { n.children.map { nodes[$0] } }

    /// The first node of that name under `root`, at any depth.
    func node(_ name: String, under root: KitNode) -> KitNode? {
        for i in byName[name] ?? [] {
            var p = nodes[i].parent
            while p >= 0 { if p == root.index { return nodes[i] }; p = nodes[p].parent }
        }
        return nil
    }

    func descendants(of root: KitNode) -> [KitNode] {
        var out: [KitNode] = []
        func walk(_ n: KitNode) { for c in n.children { out.append(nodes[c]); walk(nodes[c]) } }
        walk(root)
        return out
    }

    /// World matrices and visibility, top down.
    func update() {
        for n in nodes {
            let r = simd_float4x4(n.quaternion)
            var m = r
            m.columns.0 *= n.scale.x; m.columns.1 *= n.scale.y; m.columns.2 *= n.scale.z
            m.columns.3 = SIMD4(n.position, 1)
            if n.parent >= 0 {
                let p = nodes[n.parent]
                n.world = p.world * m
                n.shown = n.visible && p.shown
            } else {
                n.world = m
                n.shown = n.visible
            }
        }
    }
}

/// src/thieves/cab.js `repaint`: every vertex that is a shade of the taxi's yellow, the same shade of `to`.
func thievesRepaint(_ colors: [Float], to: SIMD3<Float>) -> [Float] {
    /// three's `Color.getHSL`, the hue and the saturation.
    func hs(_ r: Float, _ g: Float, _ b: Float) -> (h: Float, s: Float) {
        let hi = max(r, g, b), lo = min(r, g, b), d = hi - lo
        if d == 0 { return (0, 0) }
        let l = (hi + lo) / 2
        let h = hi == r ? (g - b) / d + (g < b ? 6 : 0) : hi == g ? (b - r) / d + 2 : (r - g) / d + 4
        return (h / 6, l <= 0.5 ? d / (hi + lo) : d / (2 - hi - lo))
    }
    let from = hexLinear("#F5C130")                                 // palette.js taxiBody
    let want = hs(from.x, from.y, from.z).h, peak = max(from.x, from.y, from.z)
    var out = colors
    for k in stride(from: 0, to: colors.count - 2, by: 3) {
        let (r, g, b) = (colors[k], colors[k + 1], colors[k + 2])
        let c = hs(r, g, b)
        if c.s < 0.6 || abs(c.h - want) > 0.035 { continue }
        let shade = max(r, g, b) / peak
        out[k] = to.x * shade; out[k + 1] = to.y * shade; out[k + 2] = to.z * shade
    }
    return out
}

// The uber shader's own effects (Render/Shaders.metal), here rather than in Renderer.swift so the
// game modules that set them build into the Mac traces, which take Kit.swift and leave Metal out.

/// '#RRGGBB' as linear RGB, the space three keeps a material's colour in.
func hexLinear(_ hex: String) -> SIMD3<Float> {
    let v = UInt32(hex.dropFirst(), radix: 16) ?? 0xFFFFFF
    func ch(_ shift: UInt32) -> Float {
        let c = Double((v >> shift) & 0xFF) / 255
        return Float(c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4))
    }
    return SIMD3(ch(16), ch(8), ch(0))
}

/// DrawU flag bits 29-31 (a node's `shade`).
enum ShaderFX {
    /// An effect of the game's own, a shader per kind (`Kind`), its uniforms in the node's params:
    /// tuneA.x the kind. Like the glint, it draws its look where the bake marked the mesh cost only.
    static let EFFECT: UInt32 = 536870912
    /// The L train's dither (game/gpultrain.js `fadeNodesOn`): set at load on the draws that wear it,
    /// read off `ShaderState.ltrainFade`. The sun's map has no discard, as on the web.
    static let LFADE: UInt32 = 1073741824
    /// The tree sway's vertex offset (game/treesway.js), per frame on the two meshes with anchors,
    /// only while a slot rings: an idle frame runs their vertices exactly as before.
    static let SWAY: UInt32 = 2147483648
    /// The effects' kinds (Shaders.metal `EFFECT_*`).
    enum Kind: Float {
        case cone = 1, heliBeam = 2, heliPool = 3, heliShade = 4, steam = 5, glow = 6, roboBand = 7
    }
}

/// The game's shader uniforms that are not a node's: the L train's fade (game/ltrain.js
/// FADE_UNIFORMS) and the tree sway's slots (game/treesway.js). Handed over each frame
/// (`Game.shaderState()`); the defaults fade nothing and sway nothing.
struct ShaderState {
    /// `uLFade`: (x, z, strength) for each of the eight slots, 0 strength empty.
    var ltrainFade = [SIMD3<Float>](repeating: .zero, count: 8)
    /// `uLCoast`, and (FADE_IN, FADE_OUT, FADE_FLOOR, COAST_BAND). Far coasts fade nothing.
    var ltrainCoast = SIMD4<Float>(repeating: 1e6)
    var ltrainRadius = SIMD4<Float>(1, 2, 1, 1)
    /// True while a slot is ringing (`TreeSway.live() > 0`): the two meshes take the vertex code only then.
    var swayLive = false
    /// `uSway` (x, z, t0, strength) and `uSwayDir`, four each; (time, KERB_H, MATCH2, LIFE);
    /// (DECAY, K, FREQ, CROSS_FREQ); CROSS_AMP.
    var sway = [SIMD4<Float>](repeating: SIMD4(0, 0, -99, 0), count: 4)
    var swayDir = [SIMD2<Float>](repeating: SIMD2(1, 0), count: 4)
    var swayT = SIMD4<Float>(), swayK = SIMD4<Float>(), swayC = SIMD4<Float>()
}
