import Foundation
import Metal
import simd

/// An RRSC file (tools/rrsc.mjs: the city bake, a station, or the spike's whole-frame export): "RRSC", u32 version, u32 jsonBytes, the JSON header
/// (padded to 4), then the blob the header's byte offsets point into. The blob goes into one
/// MTLBuffer whole and every draw binds into it at its offsets — positions, normals and colours
/// are packed float3, indices u32, instance matrices 16 floats column-major, instance colours float3.
struct SceneFile {
    struct Camera: Decodable { let view: [Float]; let projection: [Float]; let near: Float?; let far: Float? }
    struct Sun: Decodable {
        let direction: [Float]; let color: [Float]
        let shadowView: [Float]; let shadowProjection: [Float]; let mapSize: Int
    }
    struct Geometry: Decodable {
        let vertices: Int; let indices: Int
        let position: Int; let normal: Int; let color: Int; let index: Int
        let mat: Int?          // v2: aMat, 4 floats a vertex
        let uv: Int?           // 2 floats a vertex
        let wall: Int?         // the fare crystal's pieWall, 1 float a vertex
        let alpha: Int?        // a colour attribute's fourth component (itemSize 4), 1 float a vertex
        let finish: Int?       // aFinish (util/geo.js `setFinish`), 1 float a vertex
        let pane: Int?         // aPane (city/buildings.js `stampPanes`), 4 floats a vertex
    }
    /// The tree sway's anchors (tools/kit.mjs): a mesh's vertex count, and its runs of vertices that
    /// share one `aEntry.xy`, as [start, count, x, z].
    struct SwayRuns: Decodable { let vertices: Int; let runs: [[Double]] }
    /// One of the kit's other cities (tools/kit.mjs `cityVariants`): the bake's draws it replaces, by
    /// key, and the tree sway's anchors for its own props and canopy fuzz.
    struct CityVariant: Decodable { let hides: [String]; let treeSway: [String: SwayRuns]? }
    struct LitRuns: Decodable { let vertices: Int; let runs: [[Double]] }
    struct Draw: Decodable {
        let name: String; let geometry: Int; let world: [Float]
        let color: [Float]; let emissive: [Float]; let opacity: Float
        // `transparent` and `depthWrite` are vars for the renderer's per-node override (KitNode.opaque).
        var transparent: Bool; let lit: Bool; let cast: Bool; let receive: Bool; let doubleSided: Bool
        let instances: Int; let instanceMatrix: Int?; let instanceColor: Int?
        // v2
        let proc: Bool?; let procIds: [Int]?; let ao: Bool?; let hidden: Bool?
        // v3
        let top: String?; let key: String?; var depthWrite: Bool?; let renderOrder: Float?
        let material: String?; let side: Int?; let shadowSide: Int?; let fog: Bool?; let brush: Int?
        let map: Int?; let alphaMap: Int?; let alphaTest: Float?; let vertexColors: Bool?
        let water: WaterDraw?
        let bloom: Float?
        /// Kit: the bloom's level at a `setEmissiveScale` of 1, where the bake caught the mesh scaled
        /// (tools/rrsc.mjs `bloomBaseOf`); `KitNode.bloomScale` scales it.
        let bloomBase: Float?
        /// The fare crystal's pie (geometry/gpumarker.js): uvs are its fillXY, `wall` its pieWall.
        let pie: Bool?
        // kit (tools/kit.mjs): the node that carries it, and what three would need to know to draw it
        let node: Int?; let instanced: Bool?; let capacity: Int?; let matVisible: Bool?; let depthTest: Bool?
        /// three's blending (2 additive). A var: the kit's `cityBlending` writes it over a bake draw's.
        var blending: Int?
        /// Kit: 1 stamps the stencil, 2 draws only where it is clear (geometry/ghostoutline.js).
        let stencil: Int?; let colorWrite: Bool?; let depthGreater: Bool?
        /// Kit: false where the material stays out of the snow's cover (`userData.snow === false`).
        let snow: Bool?
        /// The paint (`propMaterial({ gloss })`, util/geo.js `glossShape`), on a PaintNodeMaterial.
        let gloss: GlossDraw?
    }
    struct GlossDraw: Decodable { let amount: Float; let mirror: Float; let room: Bool; let centre: [Float]; let invHalf: [Float] }
    /// GLOSS_UNIFORMS at the frame (tools/rrsc.mjs `lookState`): the finishes' rows and the rest.
    struct GlossLook: Decodable {
        let finishA: [[Float]]; let finishB: [[Float]]; let finishC: [[Float]]; let finishD: [[Float]]
        let global: [Float]; let flip: [Float]; let streak: [Float]; let rim: [Float]; let rimShape: [Float]
        let top: [Float]; let horizon: [Float]; let cityOn: Float; let cityBox: [Float]; let ceiling: Float
        let rimOn: Bool; let rimMaxWorld: Float
    }
    /// A number or a list of them (the fog bank's constants are both).
    struct Nums: Decodable {
        let v: [Float]
        /// An array of arrays (the river's bridges), row by row; `v` is then empty.
        var rows: [[Float]] = []
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let x = try? c.decode(Float.self) { v = [x] }
            else if let a = try? c.decode([Float].self) { v = a }
            else { v = []; rows = try c.decode([[Float]].self) }
        }
    }
    /// The look at the station's frame (tools/rrsc.mjs `lookState`).
    struct Look: Decodable {
        struct Shadow: Decodable { let color: [Float]; let tint: Float; let knee: Float; let bias: Float; let normalBias: Float }
        struct Haze: Decodable { let color: [Float]; let near: Float; let far: Float }
        struct Sky: Decodable { let top: [Float]; let bottom: [Float]; let exponent: Float }
        struct EdgeFog: Decodable { let uniform: [Float]; let sun: [Float]; let shade: Bool; let cost: Bool; let consts: [String: Nums] }
        struct Grade: Decodable { let uniform: [Float]; let size: Int; let lut: Int? }
        struct Passes: Decodable { let ao: Bool; let bloom: Bool; let crt: Bool; let rim: String? }
        let shadow: Shadow?; let haze: Haze?; let sky: Sky?; let edgeFog: EdgeFog?; let grade: Grade?
        struct Crt: Decodable {
            let enabled: Bool?; let strength: Float; let curvature: Float; let scanline: Float; let vignette: Float
            let aberration: Float; let aperture: Float; let flicker: Float; let time: Float?
        }
        let passes: Passes?; let rung: String?; let crt: Crt?
        let paint: [String: [Float]]?; let painterly: Bool?; let water: WaterLook?
        struct Glow: Decodable { let enabled: Bool; let strength: Float; let intensity: Float; let reach: Float }
        let glow: Glow?
        /// The road's wear map (game/roadpaint.js), RGBA8 in the blob.
        struct RoadPaint: Decodable { let width: Int; let height: Int; let offset: Int }
        let roadPaint: RoadPaint?
        let gloss: GlossLook?
    }
    struct Proc: Decodable {
        let lite: Bool; let uniforms: [String: [Float]]; let tint: [[Float]]; let blooms: [[Float]]; let bloomMean: [Float]
    }
    struct AO: Decodable {
        let ringTight: Float; let ringBroad: Float; let falloff: Float; let maxDepthDiff: Float; let strength: Float
        let minTexels: Float; let maxTexels: Float
    }
    /// RGBA8, rows top first; `flipY` is how three put it on the GPU (rrsc.mjs `textureOf`).
    struct Texture: Decodable {
        let name: String?; let width: Int; let height: Int; let offset: Int
        let srgb: Bool; let flipY: Bool; let wrapS: Int; let wrapT: Int; let nearest: Bool; let matrix: [Float]
    }
    /// A body of water's own part (city/riverwater.js `userData.water`).
    struct WaterDraw: Decodable { let kind: String; let pond: [Float]?; let lobes: [Float]?; let tune: [String: Float]? }
    /// The river's uniforms and constants (`waterState`).
    struct WaterLook: Decodable { let uniforms: [String: Nums]; let constants: [String: Nums]; let style: String? }
    struct Hemi: Decodable { let sky: [Float]; let ground: [Float] }
    struct Header: Decodable {
        // A city bake has no camera, sun or viewport: those belong to a station.
        let viewport: [Double]?; let pixelRatio: Double?; let camera: Camera?; let sun: Sun?; let hemi: Hemi?
        let geometries: [Geometry]; let draws: [Draw]; let textures: [Texture]?
        let proc: Proc?; let ao: AO?; let renderer: String?
        let kind: String?; let name: String?; let look: Look?
        /// A station's list of bake draws its frame does not have: left out.
        let cityMissing: [String]?
        let nodes: [KitNodeData]?
        /// Kit: the other cities (tools/kit.mjs `cityVariants`: `snowday`, `holiday`, `snowonly`),
        /// each a hidden top-level group of the same name.
        let cityVariants: [String: CityVariant]?
        /// The kit's: aEntry for the meshes the tree sway moves, by draw name.
        let treeSway: [String: SwayRuns]?
        /// The kit's: the switched lights' `aLitAt`, `aLitXZ` by draw name, as runs of [start, count,
        /// at, x, z] (per vertex; per instance for the pools).
        let litRuns: [String: LitRuns]?
        /// The kit's: the bake's draws whose blending is not normal (the billboard's additive beams),
        /// by key, since the city bake records none.
        let cityBlending: [String: Int]?
        /// The kit's: the bake's draws whose emissive is mapped by their colour map, by key.
        let cityEmissiveMap: [String]?
        /// The kit's: what the rooftop billboards' draws send the bloom, by key. The bake says 0 for all of them.
        let cityBloom: [String: Float]?
    }

    let header: Header
    let blob: MTLBuffer

    init(url: URL, device: MTLDevice) throws {
        let data = try Data(contentsOf: url, options: .alwaysMapped)
        guard data.count > 12, data.prefix(4) == Data("RRSC".utf8) else { throw NSError(domain: "RRSC", code: 1) }
        let jsonBytes = Int(data.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 8, as: UInt32.self) })
        header = try JSONDecoder().decode(Header.self, from: data.subdata(in: 12..<(12 + jsonBytes)))
        let start = 12 + jsonBytes
        blob = data.withUnsafeBytes { raw in
            device.makeBuffer(bytes: raw.baseAddress! + start, length: data.count - start, options: .storageModeShared)!
        }
        blob.label = url.lastPathComponent
    }

    var triangles: Int {
        header.draws.reduce(0) { $0 + header.geometries[$1.geometry].indices / 3 * max(1, $1.instances) }
    }
}

func mat4(_ a: [Float]) -> simd_float4x4 {
    simd_float4x4(columns: (SIMD4(a[0], a[1], a[2], a[3]), SIMD4(a[4], a[5], a[6], a[7]),
                            SIMD4(a[8], a[9], a[10], a[11]), SIMD4(a[12], a[13], a[14], a[15])))
}

/// three's WebGL projections put z in [-1, 1]; Metal's clip space wants [0, 1].
let glToMetal = simd_float4x4(columns: (SIMD4(1, 0, 0, 0), SIMD4(0, 1, 0, 0), SIMD4(0, 0, 0.5, 0), SIMD4(0, 0, 0.5, 1)))

/// An orthographic projection in Metal's depth range, whichever convention three wrote it in. Under
/// WebGPU the main camera is already [0, 1] while the shadow camera is still [-1, 1] (an RRSC v2
/// export holds both), and they differ in the z translation: -(f+n)/(f-n), about -1, against
/// -n/(f-n), about 0.
func metalProjection(_ a: [Float]) -> simd_float4x4 {
    let p = mat4(a)
    return p.columns.3.z < -0.5 ? glToMetal * p : p
}
