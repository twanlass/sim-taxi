import CryptoKit
import Metal
#if canImport(MetalFX) && !os(tvOS)  // tvOS has MetalFX only from 27.1 (the TV target is 17); the TV draws 1080p native (TV_SCALE)
import MetalFX
#endif
import QuartzCore
#if canImport(UIKit)
import UIKit
#else
import AppKit   // tools/macstill: the renderer drawn by a Mac command-line tool
#endif
import simd

/// Launch arguments (read through UserDefaults, so `-scale 1.7` works):
///   -scale <float>   pins the render scale's cap in pixels per point, as `?dpr=` does (default: the
///                    Quality row's: Ultra the screen's native scale, Regular 1.7; RenderQuality.swift)
///   -msaa 0|1        4x MSAA on or off, beating the Antialiasing row, as `?msaa=` does
///   -occlusion 0     the ambient occlusion off, its post pass kept (the rim line and bloom ride it)
///   -bloom 0         the bloom off
///   -rim 0|1         the paint's rim line on or off, as `?rim=off` does (it needs the post pass: none under MSAA)
///   -metalfx 0|1     render at -scale and MetalFX-spatial-upscale to the native scale
///   -shadows 0|1     the sun's 4096² shadow map and the 3x3 PCF on receivers
///   -proc 0|1        the game's uber surface layer (lite tier) on the draws that wear it (scene v2)
///   -ao 0|1          the game's WebGPU ambient occlusion: frame target, half-res estimator, composite
///                    (default: whatever the station's web frame had)
///   -look <rung>     draw the station's `station-<rung>.bin` (tools/stations.mjs LOOKS)
///   -fps 30|60|120   CADisplayLink preferredFrameRateRange
///   -duration <s>    run this long, print a SUMMARY line, write Documents/summary-<tag>.json, quit
///   -tag <name>      names the log and summary files
///   -station <dir>   the station to draw: <dir>/station.bin (camera, sun, the frozen movers), from
///                    tools/stations.mjs. A bare name is looked up in Documents/stations/.
///   -still <path>    draw one frame offscreen and write it as a PNG, then quit
///   -stillw/-stillh  that frame's size (default: the station's own, viewport x pixel ratio)
struct Settings {
    let scale: CGFloat
    /// `-scale` was given: it pins the cap, and the Quality row's resolution half stands aside.
    let scalePinned: Bool
    /// `-fps` was given: it pins the frame rate, and the Quality row's frame-rate half stands aside.
    let fpsPinned: Bool
    /// The main pass's sample count: 4 with the Antialiasing row on (or `-msaa 1`), else 1. Read at
    /// launch, as the web's MSAA is a context attribute. Takes the occlusion target, the bloom and
    /// the CRT screen with it, as `gpuAo` needs `!budget.msaa` on the web (main.js L449).
    let msaa: Int
    let metalFX: Bool
    let shadows: Bool
    let proc: Bool
    var ao: Bool
    let aoForced: Bool
    let look: String?
    let fps: Int
    let duration: Double
    let tag: String
    let still: String?
    let stillSize: (Int, Int)?
    let station: String?
    /// Traffic from the Swift sim (Sim/), drawn over the station's frozen frame; `-live 0` draws
    /// the frozen frame alone, which is what the parity stills compare.
    let live: Bool

    static func fromArguments(nativeScale: CGFloat) -> Settings {
        let d = UserDefaults.standard
        func flag(_ k: String, _ def: Bool) -> Bool { d.object(forKey: k) != nil ? d.integer(forKey: k) != 0 : def }
        let scale = d.object(forKey: "scale") != nil ? CGFloat(d.double(forKey: "scale")) : nativeScale
        #if os(tvOS)
        let metalFX = false  // no MetalFX below tvOS 27.1, and the code behind it is compiled out
        #else
        let metalFX = flag("metalfx", false)
        #endif
        let shadows = flag("shadows", true)
        // The game's look by default: the uber layer and occlusion on.
        let proc = flag("proc", true)
        let ao = flag("ao", true) && !metalFX
        let fps = d.object(forKey: "fps") != nil ? d.integer(forKey: "fps") : 60
        let duration = d.double(forKey: "duration")
        let tag = d.string(forKey: "tag") ?? String(format: "s%.2g%@-sh%d%@%@-%d", Double(scale), metalFX ? "fx" : "", shadows ? 1 : 0,
                                                    proc ? "-proc" : "", ao ? "-ao" : "", fps)
        let size = d.object(forKey: "stillw") != nil ? (d.integer(forKey: "stillw"), d.integer(forKey: "stillh")) : nil
        // The Antialiasing row as it stood at launch (`settings.atLaunch().antialias`); `-msaa` beats it.
        // A still keeps it off, as shot mode keeps a fixed budget rather than a saved setting.
        let msaa = d.object(forKey: "msaa") != nil ? d.integer(forKey: "msaa") != 0
            : d.string(forKey: "still") == nil && GameSettings.shared.atLaunch().antialias
        return Settings(scale: scale, scalePinned: d.object(forKey: "scale") != nil, fpsPinned: d.object(forKey: "fps") != nil,
                        msaa: msaa && !metalFX ? 4 : 1, metalFX: metalFX, shadows: shadows, proc: proc, ao: ao, aoForced: d.object(forKey: "ao") != nil,
                        look: d.string(forKey: "look"), fps: fps, duration: duration,
                        tag: tag, still: d.string(forKey: "still"), stillSize: size, station: d.string(forKey: "station"),
                        live: flag("live", d.string(forKey: "still") == nil))
    }
}

/// Mirrors `Frame` in Shaders.metal.
struct FrameU {
    var viewProj = matrix_identity_float4x4
    var shadowVP = matrix_identity_float4x4
    var view = matrix_identity_float4x4
    var sunDir = SIMD4<Float>(), sunColor = SIMD4<Float>(), hemiSky = SIMD4<Float>(), hemiGround = SIMD4<Float>()
    var shadowColor = SIMD4<Float>(), shadowParams = SIMD4<Float>()
    var haze = SIMD4<Float>(), haze2 = SIMD4<Float>(), skyTop = SIMD4<Float>(), skyBottom = SIMD4<Float>()
    var grade = SIMD4<Float>(), edgeFog = SIMD4<Float>(), edgeFogSun = SIMD4<Float>(), edgeFlags = SIMD4<Float>()
    var cameraBack = SIMD4<Float>()
    var fogA = SIMD4<Float>(), fogB = SIMD4<Float>(), fogC = SIMD4<Float>(), fogD = SIMD4<Float>(), fogDrift = SIMD4<Float>()
    var fogShadeLit = SIMD4<Float>(), fogShadeDark = SIMD4<Float>(), fogCool = SIMD4<Float>(), fogWarm = SIMD4<Float>()
    var debug = SIMD4<Float>()
    var camPos = SIMD4<Float>()
    /// x: how many of the slots below are live (the game packs them first).
    var lights = SIMD4<Float>()
    /// Point lights (`PointLight.MAX` slots): xyz the position, w the cutoff distance; rgb colour x
    /// intensity (linear), w the decay exponent.
    var lightPos = (SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>())
    var lightCol = (SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>())
    /// The L train's dither (`ShaderState`): eight slots, the coasts, the radii and the band.
    var lfade = (SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>(), SIMD4<Float>())
    var lcoast = SIMD4<Float>(repeating: 1e6), lradius = SIMD4<Float>(1, 2, 1, 1)
    /// The tree sway's four slots, their headings, and its clock and constants.
    var sway = (SIMD4<Float>(0, 0, -99, 0), SIMD4<Float>(0, 0, -99, 0), SIMD4<Float>(0, 0, -99, 0), SIMD4<Float>(0, 0, -99, 0))
    var swayDir = (SIMD4<Float>(1, 0, 0, 0), SIMD4<Float>(1, 0, 0, 0), SIMD4<Float>(1, 0, 0, 0), SIMD4<Float>(1, 0, 0, 0))
    var swayT = SIMD4<Float>(), swayK = SIMD4<Float>(), swayC = SIMD4<Float>()
    /// `lite`: where the movers' shadow map lies in the city's (`splitShadows`); by default nowhere.
    var movers = SIMD4<Float>(0, 0, 2, 2)
}



func v4(_ a: [Float]?, _ w: Float = 0) -> SIMD4<Float> {
    guard let a, a.count >= 3 else { return SIMD4(0, 0, 0, w) }
    return SIMD4(a[0], a[1], a[2], a.count > 3 ? a[3] : w)
}

struct DrawU {
    var world: simd_float4x4
    var color: SIMD4<Float>
    var emissive: SIMD4<Float>
    var flags: UInt32
    var alphaTest: Float = 0
    var water: UInt32 = 0
    var bloom: Float = 0
    var mapU = SIMD4<Float>(1, 0, 0, 0), mapV = SIMD4<Float>(0, 1, 0, 0)
    var alphaU = SIMD4<Float>(1, 0, 0, 0), alphaV = SIMD4<Float>(0, 1, 0, 0)
    var pond = SIMD4<Float>(), lobes = SIMD4<Float>(), tuneA = SIMD4<Float>(), tuneB = SIMD4<Float>()
    /// The paint (Shaders.metal `DrawU`): centre + amount, 1/half-size + mirror, (carSized, has
    /// aFinish, has aPane, 0).
    var glossCentre = SIMD4<Float>(), glossInvHalf = SIMD4<Float>(), glossK = SIMD4<Float>()
}

/// Mirrors `Gloss` in Paint.h: GLOSS_UNIFORMS (util/geo.js) as the header's `look.gloss` carries them.
struct GlossBytes {
    var rows = [SIMD4<Float>](repeating: SIMD4<Float>(), count: 32)   // finA[8], finB[8], finC[8], finD[8]
    var global = SIMD4<Float>(), flip = SIMD4<Float>(), top = SIMD4<Float>(), horizon = SIMD4<Float>()
    var cityBox = SIMD4<Float>(), rim = SIMD4<Float>(1, 0, 0, 0)
    init(_ g: SceneFile.GlossLook) {
        for (k, table) in [g.finishA, g.finishB, g.finishC, g.finishD].enumerated() {
            for (i, row) in table.prefix(8).enumerated() { rows[k * 8 + i] = v4(row, row.count > 3 ? row[3] : 0) }
        }
        global = v4(g.global)
        flip = SIMD4(g.flip[0], g.flip[1], g.streak[0], g.cityOn)
        top = v4(g.top, g.ceiling)
        horizon = v4(g.horizon, g.rimOn ? 1 : 0)
        cityBox = v4(g.cityBox)
    }
    var bytes: [SIMD4<Float>] { rows + [global, flip, top, horizon, cityBox, rim] }
}

/// A texture of a scene file, on the GPU, with the sampler its wrap and filter ask for and the uv
/// transform three would apply (`texture.matrix`, then the flip three did on upload).
struct GPUTexture {
    let texture: MTLTexture
    let sampler: MTLSamplerState
    let u: SIMD4<Float>
    let v: SIMD4<Float>

    static func make(_ t: SceneFile.Texture, blob: MTLBuffer, device: MTLDevice) -> GPUTexture {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: t.srgb ? .rgba8Unorm_srgb : .rgba8Unorm,
                                                         width: t.width, height: t.height, mipmapped: true)
        d.usage = .shaderRead
        let tex = device.makeTexture(descriptor: d)!
        tex.replace(region: MTLRegionMake2D(0, 0, t.width, t.height), mipmapLevel: 0,
                    withBytes: blob.contents().advanced(by: t.offset), bytesPerRow: t.width * 4)
        let sd = MTLSamplerDescriptor()
        func mode(_ w: Int) -> MTLSamplerAddressMode { w == 1000 ? .repeat : w == 1002 ? .mirrorRepeat : .clampToEdge }
        sd.sAddressMode = mode(t.wrapS)
        sd.tAddressMode = mode(t.wrapT)
        sd.magFilter = t.nearest ? .nearest : .linear
        sd.minFilter = t.nearest ? .nearest : .linear
        sd.mipFilter = t.nearest ? .notMipmapped : .linear
        let m = t.matrix   // a Matrix3, column-major: u' = m0 u + m3 v + m6
        let u = SIMD4<Float>(m[0], m[3], m[6], 0)
        var v = SIMD4<Float>(m[1], m[4], m[7], 0)
        // Rows are top first here; three flipped a flipY texture on upload, so v counts from the bottom.
        if t.flipY { v = SIMD4(-v.x, -v.y, 1 - v.z, 0) }
        return GPUTexture(texture: tex, sampler: device.makeSamplerState(descriptor: sd)!, u: u, v: v)
    }
}

struct AOU {
    var tight: SIMD2<Float>
    var broad: SIMD2<Float>
    var tightWorld: Float
    var broadWorld: Float
    var depthScale: Float
    var strength: Float
    var falloff: Float
    var maxDepthDiff: Float
    var glowStrength: Float = 0
    /// The render scale's sharpen (`Renderer.sharpen`), 0 off.
    var sharpen: Float = 0
    var crtA = SIMD4<Float>(), crtB = SIMD4<Float>(), crtC = SIMD4<Float>()
    /// The rim line (Shaders.metal `AOU`, game/gpuframe.js `end`).
    var rimSteps = SIMD4<Float>(), rimSun = SIMD4<Float>(), rimTint = SIMD4<Float>(), rimShape = SIMD4<Float>(), rimSky = SIMD4<Float>()
}

/// Mirrors ProcU.h: 24 levers, 16 tints, 8 blooms, the bloom mean, the bloom count.
struct ProcUBytes {
    static let keys = ["brick", "brick2", "concrete", "concrete2", "cast", "cast2", "detail", "mapping", "stone", "stone2", "panel", "roof",
                       "paving", "lawn", "lawn2", "asphalt", "asphalt2", "asphalt3", "tile", "seam", "leaf", "leaf2", "flower", "flower2"]
    static func make(_ p: SceneFile.Proc?) -> [Float] {
        var out = [Float]()
        for k in keys { out += (p?.uniforms[k] ?? [0, 0, 0, 0]) }
        for i in 0..<16 { out += (p.map { i < $0.tint.count ? $0.tint[i] : [1, 1, 1, 0] } ?? [1, 1, 1, 0]) }
        for i in 0..<8 { out += (p.map { i < $0.blooms.count ? $0.blooms[i] : [1, 1, 1, 1] } ?? [1, 1, 1, 1]) }
        out += (p?.bloomMean ?? [1, 1, 1]) + [0]
        // The count is an int in the struct: its bits, not its value as a float. (Was
        // `withUnsafeBytes(of: &tail)`, which is the bytes of the Array's own reference, not its
        // elements: every flower drew black.)
        let tail: [Int32] = [Int32(min(8, p?.blooms.count ?? 1)), 0, 0, 0]
        out += tail.map { Float(bitPattern: UInt32(bitPattern: $0)) }
        return out
    }
}

final class Renderer {
    /// DrawU flags the renderer adds per frame (Shaders.metal lists the baked ones).
    /// An `alphaHash` dissolve: alpha below a per-pixel threshold is discarded, the rest is opaque.
    static let DISSOLVE: UInt32 = 33554432
    /// CPU only: an opaque-baked mesh fading this frame, drawn blended with the transparent ones.
    static let FADED: UInt32 = 67108864
    /// The target ring's beam (geometry/targetring.js `createSweepFor`): tuneA.x uHead, tuneA.y uTail.
    static let SWEEP: UInt32 = 134217728
    /// The fender's glint (game/glint.js): tuneA rgb uColor, a uStrength. The web hides each star by
    /// `material.visible`, which the bake caught false, so a node carrying this draws whatever the
    /// baked material said: the game's node visibility is the switch.
    static let GLINT: UInt32 = 268435456
    /// Bits 29-31 and the effects' kinds live in Kit.swift (`ShaderFX`), where the game modules
    /// that set them can reach them from the Mac traces, which build without Metal.
    static let EFFECT = ShaderFX.EFFECT, LFADE = ShaderFX.LFADE, SWAY = ShaderFX.SWAY
    typealias Effect = ShaderFX.Kind
    /// The L's own draws that wear `fadeMaterial` (game/ltrain.js): the deck and bents in the
    /// standing city, and the cars and their lamp pods in the kit. (The truss wears only the intro,
    /// and the beams are cones.)
    static let lfadeStanding: Set<String> = ["ltrain"]
    static let lfadeKit: Set<String> = ["ltrain-car", "ltrainHeadlights", "ltrainTaillights"]
    /// The frame's uniforms for the L's fade and the tree sway, from the game.
    var shared = ShaderState()
    /// Per vertex `aEntry.xy` for the swaying meshes (the kit's `treeSway`), by item order.
    private var swayAnchors: [Int: MTLBuffer] = [:]
    /// Display values throughout, as the game: every material ends in display space and blends there
    /// (`installNodeGrade`, game/gpufog.js), so the targets are plain unorm, not sRGB.
    static let colorFormat = MTLPixelFormat.bgra8Unorm
    /// r the fill share the occlusion takes down, g the rim line's share (`rimShare`, the paint).
    #if os(tvOS)
    static let shareFormat = MTLPixelFormat.rg8Unorm   // no ink on the TV (`ComicInk.look`), so no wider target
    #else
    // b is whose the pixel is, for the ink (Render/Ink.swift); there is no three-channel 8-bit target.
    static let shareFormat = MTLPixelFormat.rgba8Unorm
    #endif
    let device: MTLDevice
    private var queue: MTLCommandQueue
    let city: SceneFile
    /// What is drawn over the bake: the kit (the bundle's kit.bin, posed by the game) or, with
    /// `-station`, a station's frozen frame (the parity stills).
    let station: SceneFile
    /// The kit's tree, when that is what `station` is.
    let kit: Kit?
    /// The game's camera (Game/Camera.swift). Nil draws from the file's own (a station's).
    var camera: (view: simd_float4x4, halfHeight: Float, near: Float, far: Float)?
    /// The garage's room, while the frame is of it (Game/GarageRoom.swift): its own light in place of the day's.
    var garage: GarageShot?
    /// Its blur, for as long as the visit lasts.
    private var focus: GarageFocus?
    /// Kept once made. On the 2017 Apple TV made with the rest, so the shipped archive holds them.
    private lazy var focusPipes = GarageFocus.pipes(lib: lib, format: Renderer.colorFormat) { [unowned self] in try built($0) }
    /// Clocks the game advances (main.js `tickRiverWater`, `tickEdgeFog`, the CRT's flicker). Nil
    /// leaves the file's frozen value.
    var waterTime: Float?
    var edgeFogTime: Float?
    /// The frame's point lights, from the game (`Game.pointLights()`); dark ones are left out.
    var pointLights: [PointLight] = []
    /// The camera, sun, look and viewport: the city bake has none.
    private var view: SceneFile.Header { station.header }
    /// The weather (docs/native.md slice 8): on when the game is drawn (the kit), off for a station
    /// and for `-frozen` (the parity stills), which keeps their pipelines free of it.
    let weatherOn: Bool
    /// The frame's weather, from the game (`Game.weatherInputs()`); nil draws the bake's own look.
    /// Taken once per frame: the maps are uploaded and the arrays let go before the game steps again.
    var weather: WeatherInputs?
    /// The frame's height in points, for the splashes' pixel size (`uPixelRatio`).
    var pointsHigh: Float?
    /// The web's render scale on a phone (main.js L410-426, Regular's 1.7x cap): the frame its
    /// pixel-measured looks (the rim line's pen) were tuned in.
    static let WEB_PHONE_RATIO: Float = 1.7
    /// A look A/B launch flag (`-rim 0`, `-occlusion 0`, `-bloom 0`) set to off.
    /// The whole CRT screen: the bend, the colour split, the scanlines, the grille, the vignette and
    /// the flicker. The TV's Scanlines row (UI/MenuPages.swift) turns it off; a uniform, so no new
    /// pipeline. `-crt 0` for a test.
    static var crtOn = !flagOff("crt")

    static func flagOff(_ key: String) -> Bool { UserDefaults.standard.object(forKey: key) != nil && !UserDefaults.standard.bool(forKey: key) }
    /// The app's rim line against the web's, on screen, in live play (stations draw the web's).
    static let LIVE_RIM_BOLD: Float = 3
    private var layers: WeatherLayers?
    private(set) var settings: Settings
    private let lib: MTLLibrary
    private var lut: MTLTexture!
    private var roadPaint: MTLTexture!
    /// The painterly ground's uniforms, as `Pave` in Shaders.metal lays them out.
    static let paveKeys = ["uRoadTex", "uRoadTexGrid", "uRoadTexFine", "uRoadTexPixel", "uRoadTexTune", "uRoadTexDetail",
                           "uRoadPaintBox", "uRoadPaintAmt", "uRoadPaintC0", "uRoadPaintC1", "uRoadPaintC2", "uRoadPaintC3",
                           "uAsphaltRef", "uAsphaltTint", "uRoadGrid", "uRiverZ", "uRoadArt", "uJunctionTint", "uJunctionEdge",
                           "uJunctionBand", "uJunctionStyle", "uJunctionMortar", "uJunctionAt", "uJunctionBrick", "uAlbedoView"]
    private var paveBytes: [SIMD4<Float>] = []
    /// The water's uniforms, as `Water` in Shaders.metal lays them out (city/riverwater.js `waterState`).
    private var waterBytes: [SIMD4<Float>] = Array(repeating: SIMD4<Float>(), count: 34)
    /// -shadowside 0|1|2: every caster drawn with that side, to test the rule (a parity aid).
    private let shadowCullTest: Int? = UserDefaults.standard.object(forKey: "shadowside") != nil ? UserDefaults.standard.integer(forKey: "shadowside") : nil

    private var pipes: [String: MTLRenderPipelineState] = [:]
    private var shadowPipe: MTLRenderPipelineState!
    private var aoPipe: MTLRenderPipelineState!
    private var compositePipe: MTLRenderPipelineState!
    private var inkPipe: MTLRenderPipelineState!
    /// The bloom (game/gpubloom.js): on when the station's look has it, and only through the frame target.
    private var glow = false
    private var glowFirstPipe: MTLRenderPipelineState!, glowDownPipe: MTLRenderPipelineState!, glowUpPipe: MTLRenderPipelineState!
    private var glowTex: MTLTexture?, glowHalf: MTLTexture?, glowChain: [MTLTexture] = []
    private var depthWrite: MTLDepthStencilState!
    private var depthRead: MTLDepthStencilState!
    private var ghostMask: MTLDepthStencilState!
    private var ghostRim: MTLDepthStencilState!
    private var ghostStamp: MTLDepthStencilState!
    private var depthOff: MTLDepthStencilState!
    /// The frame's depth carries a stencil for the seen-through outlines.
    static let depthFormat = MTLPixelFormat.depth32Float_stencil8
    private var shadowMap: MTLTexture!
    private struct Item {
        var d: SceneFile.Draw; let g: SceneFile.Geometry; let u: DrawU; let mask: UInt32; let blob: MTLBuffer
        var map: GPUTexture? = nil; var alphaMap: GPUTexture? = nil
        /// A vehicle mesh the sim drives: its instances come from `instances` each frame.
        var dynamic: String? = nil
        /// A mesh the game rewrites: its node's name, looked up in `geometries` each frame.
        var geo: String? = nil
        /// The kit node that carries it: its world matrix and visibility are read each frame.
        var order = 0
        /// A switched light's `aLitAt`/`aLitXZ` (vertex buffer 11): per vertex, or per instance for the pools.
        var lit: MTLBuffer? = nil
        /// Its node's `castShadow` (KitNode), where the game sets it.
        var castOverride: Bool? = nil
        /// The kit's cities that replace this bake draw (`cityVariants`, one bit each in
        /// `variantBits`): left out while one of them stands.
        var hiddenIn: UInt8 = 0
        /// The paint's pipeline (function constants 4 and 5): 0 none, 1 the paint, 2 with the room.
        var gloss: UInt8 = 0
        /// Under `lite`, what this draw compiles in (function constants 7-9, Shaders.metal `isLite`):
        /// 1 the paving, 2 the L train's fade, 4 the water, 16 the wet ground. All static draw state.
        var feats: UInt8 {
            (u.flags & 512 != 0 ? 1 : 0) | (u.flags & Renderer.LFADE != 0 ? 2 : 0) | (u.water != 0 ? 4 : 0) | (Item.kills(u) ? 8 : 0) | (u.flags & 1048576 != 0 ? 16 : 0)
        }
        /// Whether a draw can discard a fragment (8, function constant 10): an alpha test, a
        /// dissolve, the pie, a switched light, the L's dither.
        static func kills(_ u: DrawU) -> Bool {
            u.alphaTest > 0 || u.flags & (65536 | 262144 | Renderer.DISSOLVE | Renderer.LFADE) != 0
        }
    }
    /// Apple GPU family 3 (the 2017 Apple TV 4K's A10X): the shaders' lite build, where each draw
    /// compiles only the features it uses and the fog's hash drops its precise sine, because that
    /// generation's compiler could not build the full city shader at all (docs/native.md, "tvOS").
    /// `-lite 1` forces it on any GPU, to look at it or time it; `-lite 0` forces it off.
    let lite: Bool
    static func isLite(_ device: MTLDevice) -> Bool { device.supportsFamily(.apple3) && !device.supportsFamily(.apple4) }
    /// With `lite`: opaque draws that never discard get a pipeline without one (`-hsr 0` off), and
    /// only the tiles of the city in view are drawn (`-cull 0` off). Neither changes the picture.
    private let hsr = UserDefaults.standard.object(forKey: "hsr") == nil || UserDefaults.standard.bool(forKey: "hsr")
    private let cull = UserDefaults.standard.object(forKey: "cull") == nil || UserDefaults.standard.bool(forKey: "cull")
    /// A mesh's triangles sorted into tiles of `TILE` units, each with its bounds, by `Item.order`.
    private struct Tiles {
        struct Run { var start: Int; var count: Int; var lo: SIMD3<Float>; var hi: SIMD3<Float> }
        var index: MTLBuffer; var offset: Int; var runs: [Run]
    }
    private static let TILE: Float = 10
    private var noise: MTLTexture!
    private var tiles: [Int: Tiles] = [:]
    /// A tiled draw's index list for one pass, without the triangles that pass can never show (`faced`).
    private struct Faced { var world: simd_float4x4; var back: SIMD3<Float>; var side: Int; var tiles: Tiles }
    private enum Pass: Int { case main, mirror, shadow }
    private var facedLists: [Int: Faced] = [:]
    /// Draws whose node has moved since their list was made: whole tiles from then on.
    private var facedMoved = Set<Int>()
    /// The lists are made on a queue of their own, all of a view's at once, and used from the frame after.
    /// Made one a frame they were not all in until a run was half a minute old at the rain's frame rate.
    private let facedQueue = DispatchQueue(label: "trimmed lists", qos: .userInitiated)
    private let facedLock = NSLock()
    private var facedDone: [(Int, Faced)] = []
    private var facedAsked = Set<Int>(), facedCount = 0
    private var facedNow = false
    /// `-faces 0`: every triangle of a tile again.
    private let faces = UserDefaults.standard.object(forKey: "faces") == nil || UserDefaults.standard.bool(forKey: "faces")
    /// `-fewrain 0`: every streak and splash sent again, seen or not.
    private let fewRain = UserDefaults.standard.object(forKey: "fewrain") == nil || UserDefaults.standard.bool(forKey: "fewrain")
    /// `-mirrorevery 2` (a trial, `lite`): the mirror drawn every second frame and shown twice.
    private let mirrorEvery = max(1, UserDefaults.standard.integer(forKey: "mirrorevery"))
    private var mirrorAge = Int.max
    /// A switch that is on unless `-name 0`.
    static func on(_ name: String) -> Bool { UserDefaults.standard.object(forKey: name) == nil || UserDefaults.standard.bool(forKey: name) }
    /// The parts of the wet ground's shader under `lite` (WeatherWetLite.h, function constant 11), added
    /// up in `-rain <n>`, so each can be timed alone: 0 is the shader as it was. The two that leave the
    /// picture as it is are on; the other two change it slightly and wait to be looked at.
    enum RainCut {
        static let ground = 1   // set per draw, not by the flag
        static let few = 2, blurred = 4, tile = 8          // 4 mirror reads; or 1 of a blurred copy; the ripples' tile
        static let skip = 16, lattice = 32                 // no work where nothing shows; the noises off the map
        static let none = 64, noMirror = 128               // to time only: no wet ground at all; no mirror drawn or read
        static let shipped = blurred | tile | skip | lattice   // Tyler chose the look of the first two, 2026-12-26
    }
    private let rainCut = UserDefaults.standard.object(forKey: "rain") == nil ? RainCut.shipped : UserDefaults.standard.integer(forKey: "rain")
    /// `-lens 0`: no drops on the lens. `-raindry 1`: every pixel of the ground told at run time that it
    /// is dry: against `-rain 112`, which has no wet ground compiled in, it says whether this GPU skips
    /// a branch's work or does it and throws it away.
    private let lensShown = Renderer.on("lens"), rainDry = UserDefaults.standard.bool(forKey: "raindry")
    /// `-tricount 1`: triangles by pass and draw name, printed with a still.
    private let tricount = UserDefaults.standard.bool(forKey: "tricount")
    private var bodyBounds: [Int: (lo: SIMD3<Float>, hi: SIMD3<Float>)] = [:]
    private var tally: [String: [String: (tris: Int, draws: Int)]] = [:]
    private var mirrorSent = 0
    /// Triangles sent to the main pass this frame, and all it would have sent (`-passtime`).
    private var sent = 0, whole = 0
    /// The paint's frame uniforms (`look.gloss`), nil where the header has none (an older bake): the
    /// paint is then off and those draws light as plain props, as they did before it was ported.
    private var glossLook: GlossBytes?
    /// The kit's other cities (`cityVariants`), a bit each, for `Item.hiddenIn`.
    private var variantBits: [String: UInt8] = [:]
    /// The city's roofs for the paint's reflection to march (`setGlossCity`): Data/fares.json's
    /// height field packed a byte a cell against the skyline ceiling, nz wide, linear.
    private var glossCity: MTLTexture!
    /// The kit's meshes by draw index: drawn once for every shown node that carries one.
    private var kitItems: [Int: Item] = [:]
    private var opaque: [Item] = []
    private var transparent: [Item] = []
    /// Kit meshes by top-level name that nothing drives yet: left out until their slice ports them.
    var hiddenTops: Set<String> = []
    /// The vehicle meshes' instances, set by the game before each frame (Sim/Vehicles.swift).
    var instances: [String: InstanceSet] = [:]
    /// Three of each, one per frame in flight.
    private var dynBuffers: [String: [(matrices: MTLBuffer, colors: MTLBuffer, alphas: MTLBuffer)]] = [:]
    private var dynCapacity: [String: Int] = [:]
    private var dynAlpha: [String: Bool] = [:]
    /// `-tightalphas 1`: every pool's alphas end where their page does, with nothing mapped after, so
    /// a draw left holding a shorter pool's faults every time and not once in many launches.
    private static let tightAlphas = UserDefaults.standard.bool(forKey: "tightalphas")
    private var dynAlphaAt: [String: Int] = [:]
    private var dynCounts: [String: Int] = [:]
    private var frameSlot = 0
    private var draws: [Item] = []
    /// The standing city's map in the game (game/splitshadow.js); the app draws everything into it.
    private let mapSize = 4096
    // The sun's shadow in two maps on `lite`, as the web's (game/splitshadow.js): the sun never moves in a
    // run, so what stands still is drawn into the city's map once and kept, and what moves is drawn every
    // frame into a small one fitted to the view. The one map was cleared, drawn and stored whole, 64 MB, every
    // frame. `-shadowkeep 0` is that again. Every other device draws the one map, as before.
    private let shadowKeep = UserDefaults.standard.object(forKey: "shadowkeep") == nil || UserDefaults.standard.bool(forKey: "shadowkeep")
    private var moversMap: MTLTexture?
    private static let MOVERS_SIZE = 2048
    /// A still caster as the kept map has it. Anything else about it (its paint, its fade) casts the same.
    private struct Still: Equatable { var world: simd_float4x4; var side: Int }
    private var kept: [Int: Still] = [:]
    private var keptVP: simd_float4x4?          // nil: the city's map holds something else
    private var moves = Set<Int>()              // draws that moved, swayed or came and went: movers for good
    private var comings: [Int: Int] = [:]
    private var shadowFrames = 0
    private(set) var keptDraws = 0
    private var procBytes: [Float]

    // Per-size targets.
    private var depthTex: MTLTexture?
    private var frameTex: MTLTexture?     // AO: the frame, then composited to the screen
    private var shareTex: MTLTexture?     // AO: the fill share
    private var aoTex: MTLTexture?        // AO: half-res occlusion
    private var lowColor: MTLTexture?      // MetalFX input
    private var msaaColor: MTLTexture?     // MSAA: the main pass's samples, resolved into its target
    private var sharpenSource: MTLTexture? // the sharpen's input where there is no occlusion target
    private var sharpenPipe: MTLRenderPipelineState!
    /// The render scale's sharpen (game/gpusharpen.js, RCAS), 0 off. Regular's 1.7x sets it to 0.5
    /// (RenderQuality.swift): inside the composite where the occlusion target is on, a pass of its own
    /// on the way to the screen where it is not. Live, unlike the web's, which is decided at launch.
    var sharpen: Float = 0
    private var upscaled: MTLTexture?      // MetalFX output, blitted to the drawable
    #if canImport(MetalFX) && !os(tvOS)  // tvOS has MetalFX only from 27.1 (the TV target is 17); the TV draws 1080p native (TV_SCALE)
    private var scaler: MTLFXSpatialScaler?
    #else
    private var scaler: AnyObject?
    #endif
    private var targetSize = (w: 0, h: 0)

    private let inFlight = DispatchSemaphore(value: 3)
    private lazy var blankSampler: MTLSamplerState = device.makeSamplerState(descriptor: MTLSamplerDescriptor())!

    /// `progress` hears how far the load has got, for the load bar (App.swift maps it onto
    /// `LoadBar`'s shares): ("city", 1) once the bake is read, then ("compile", fraction) as the
    /// pipelines build. Called on the thread building the renderer.
    init(device: MTLDevice, settings: Settings, progress: ((String, Double) -> Void)? = nil) throws {
        self.device = device
        self.settings = settings
        queue = device.makeCommandQueue()!
        guard let cityURL = Bundle.main.url(forResource: "city", withExtension: "bin") else {
            throw NSError(domain: "RocketRides", code: 1, userInfo: [NSLocalizedDescriptionKey: "city.bin is not in the bundle: run tools/bake.mjs"])
        }
        city = try SceneFile(url: cityURL, device: device)
        guard let stationURL = settings.station != nil ? Renderer.stationURL(settings.station, look: settings.look)
                : Bundle.main.url(forResource: "kit", withExtension: "bin") else {
            throw NSError(domain: "RocketRides", code: 2, userInfo: [NSLocalizedDescriptionKey: "kit.bin is not in the bundle (tools/kit.mjs), or -station has no station.bin"])
        }
        station = try SceneFile(url: stationURL, device: device)
        progress?("city", 1)
        kit = station.header.nodes.map { Kit($0) }
        weatherOn = kit != nil && !UserDefaults.standard.bool(forKey: "frozen") && UserDefaults.standard.string(forKey: "weather") != "off"
        // The frame's last pass carries the occlusion and the CRT screen, so it runs if either is on.
        // The frame target carries the AO, the CRT and the bloom, so any of them needs it.
        if !settings.aoForced, let p = station.header.look?.passes { self.settings.ao = (p.ao || p.crt || p.bloom) && !settings.metalFX }
        // MSAA draws straight to the screen, as on the web, where the occlusion target (and the bloom
        // and the CRT screen riding it) is `GPU && budget.ao && !budget.msaa` (main.js L449). `-ao 1`
        // does not beat it there either.
        if settings.msaa > 1 { self.settings.ao = false }
        lite = UserDefaults.standard.object(forKey: "lite") != nil ? UserDefaults.standard.bool(forKey: "lite")
            : Renderer.isLite(device)
        if lite { print("[native] lite shaders (Apple GPU family 3)") }
        glow = settings.ao && !Renderer.flagOff("bloom") && station.header.look?.passes?.bloom == true && (station.header.look?.glow?.enabled ?? false)
        lib = device.makeDefaultLibrary()!
        procBytes = ProcUBytes.make(city.header.proc ?? station.header.proc)
        // -gloss 0: the paint off (its draws lit as plain props), for a cost A/B.
        if let g = station.header.look?.gloss, UserDefaults.standard.object(forKey: "gloss") == nil || UserDefaults.standard.bool(forKey: "gloss") {
            glossLook = GlossBytes(g)
        } else if station.header.look?.gloss == nil {
            print("[native] this file's look has no gloss (an older bake): the paint is off")
        }
        openArchive()
        try buildFixedPipelines()
        // -hide lo-hi: draw those export indices at alpha 0 (a bisecting aid).
        let hideArg = (UserDefaults.standard.string(forKey: "hide") ?? "").split(separator: "-").compactMap { Int($0) }
        let hide = hideArg.count == 2 && hideArg[0] <= hideArg[1] ? hideArg[0]...hideArg[1] : -1 ... -1
        let parts = [city, station]
        let all = parts.enumerated().flatMap { pi, part in part.header.draws.map { (pi, part, $0) } }
        let missing = Set(station.header.cityMissing ?? [])
        // The kit's other cities, a bit each (at most eight), and which bake draws each replaces.
        let variants = (station.header.cityVariants ?? [:]).sorted { $0.key < $1.key }.prefix(8)
        variantBits = Dictionary(uniqueKeysWithValues: variants.enumerated().map { ($1.key, UInt8(1) << UInt8($0)) })
        var hidesBits: [String: UInt8] = [:]
        for (name, v) in variants { for k in v.hides { hidesBits[k, default: 0] |= variantBits[name]! } }
        let gpuTextures: [[GPUTexture?]] = parts.map { part in
            (part.header.textures ?? []).map { GPUTexture.make($0, blob: part.blob, device: device) }
        }
        if let cb = queue.makeCommandBuffer(), let b = cb.makeBlitCommandEncoder() {
            for t in gpuTextures.joined().compactMap({ $0 }) { b.generateMipmaps(for: t.texture) }
            b.endEncoding(); cb.commit(); cb.waitUntilCompleted()
        }
        let cityBlending = station.header.cityBlending ?? [:]
        let cityEmissiveMap = Set(station.header.cityEmissiveMap ?? [])
        for (di, (pi, part, dBaked)) in all.enumerated() {
            var d = dBaked
            if pi == 0, let k = d.key, missing.contains(k) { continue }
            if pi == 0, let k = d.key, let b = cityBlending[k] { d.blending = b }
            // Live: the frozen frame's vehicles give way to the sim's. The taxi is slice 3's; the
            // wreck parts follow crashes, which nothing ambient has yet.
            let isVehicle = d.name.hasPrefix("car") || d.name.hasPrefix("truck")
            if settings.live && kit == nil && (d.top == "taxi" || d.name.hasPrefix("carDamage")) { continue }
            // A kit pool is the game's to fill (`instances[name]`); a station's vehicles give way to the sim's.
            let dynamic = kit != nil ? (pi == 1 && d.instanced == true && !d.name.isEmpty ? d.name : nil)
                : (settings.live && isVehicle && pi == 1 ? d.name : nil)
            let g = part.header.geometries[d.geometry]
            var flags: UInt32 = 0
            if d.lit { flags |= 1 }
            if d.receive { flags |= 2 }
            if d.instances > 0 || dynamic != nil { flags |= 4 }
            if (d.instances > 0 && d.instanceColor != nil) || dynamic != nil { flags |= 8 }
            if d.ao == true { flags |= 16 }
            let m = d.material ?? ""
            if m.hasPrefix("Prop") || m == "PaintNodeMaterial" { flags |= 64 }
            if d.name == "sky" { flags |= 128 }
            if d.brush == 2 { flags |= 512 }
            if d.fog == true && !m.contains("Basic") || (d.fog == true && m == "MeshBasicMaterial") { flags |= 256 }
            if d.hidden == true || hide.contains(di) { flags |= 32 }
            var mask: UInt32 = 0
            if settings.proc, d.proc == true, g.mat != nil { for id in d.procIds ?? [] where id > 0 && id < 32 { mask |= 1 << UInt32(id) } }
            let map = d.map.flatMap { gpuTextures[pi][$0] }
            let alphaMap = d.alphaMap.flatMap { gpuTextures[pi][$0] }
            if map != nil { flags |= 1024 }
            if alphaMap != nil { flags |= 2048 }
            if g.uv != nil { flags |= 4096 }
            if d.vertexColors == false { flags |= 8192 }
            if d.pie == true, g.wall != nil { flags |= 65536 }
            // The Snow Day's city (the kit's `snowday` group) stands in for bake draws: standing too.
            // A colour with an alpha (itemSize 4: the race rival's underglow, the clouds' rims):
            // three multiplies the material's opacity by it under `vertexColors`, as a vertex alpha.
            if g.alpha != nil && d.vertexColors == true { flags |= 32768 }
            if (pi == 0 && Renderer.lfadeStanding.contains(d.name)) || (pi == 1 && kit != nil && Renderer.lfadeKit.contains(d.name)) {
                flags |= Renderer.LFADE
            }
            if weatherOn { flags |= Renderer.weatherFlags(d, standing: pi == 0 || Holiday.variantGroups.contains(d.top ?? "")) }
            // The kit marked these shader effects (cost only); the weather draws them.
            if flags & (524288 | 16777216) != 0 { flags &= ~UInt32(32) }
            var u = DrawU(world: mat4(d.world), color: SIMD4(d.color[0], d.color[1], d.color[2], d.opacity),
                          emissive: SIMD4(d.emissive[0], d.emissive[1], d.emissive[2], 0), flags: flags)
            u.alphaTest = d.alphaTest ?? 0
            if pi == 0, let k = d.key, cityEmissiveMap.contains(k) { u.emissive.w = 1 }   // emissive x map (Shaders.metal `emap`)
            u.bloom = d.bloom ?? 0
            if let w = d.water {
                u.water = ["river": 1, "pond": 2, "rinkpond": 3, "lake": 4][w.kind] ?? 0
                if let p = w.pond { u.pond = v4(p) }
                if let l = w.lobes { u.lobes = v4(l) }
                if let t = w.tune {
                    u.tuneA = SIMD4(t["bedEdge"] ?? 0, t["bedMid"] ?? 0, t["shelf"] ?? 1, t["reflect"] ?? 1)
                    u.tuneB = SIMD4(t["rim"] ?? 1, t["rimReflect"] ?? 0, t["glow"] ?? 0, t["glowW"] ?? 1)
                }
            }
            if let map { u.mapU = map.u; u.mapV = map.v }
            if let alphaMap { u.alphaU = alphaMap.u; u.alphaV = alphaMap.v }
            // The paint (util/gpupaint.js): the shape `glossShape` gave the material, and `gCarSized`
            // (1 up to a body 3 units across its narrower side, easing to 0 by 4: the streaks and
            // the rim line are a car's, not a ship's or a skyline's).
            var gloss: UInt8 = 0
            if glossLook != nil, let gd = d.gloss, gd.centre.count == 3, gd.invHalf.count == 3 {
                let room = gd.room && g.pane != nil
                gloss = room ? 2 : 1
                u.glossCentre = SIMD4(gd.centre[0], gd.centre[1], gd.centre[2], gd.amount)
                u.glossInvHalf = SIMD4(gd.invHalf[0], gd.invHalf[1], gd.invHalf[2], gd.mirror)
                let t = min(max(1 / min(gd.invHalf[0], gd.invHalf[2]) - 3, 0), 1)
                u.glossK = SIMD4(1 - t * t * (3 - 2 * t), g.finish != nil ? 1 : 0, room ? 1 : 0, 0)
            }
            u.glossK.w = InkClass.of(name: d.name, top: d.top, transparent: d.transparent, depthWrite: d.depthWrite,
                                    cutout: d.alphaMap != nil && (d.alphaTest ?? 0) > 0)
            var item = Item(d: d, g: g, u: u, mask: mask, blob: part.blob, map: map, alphaMap: alphaMap, dynamic: dynamic, order: di)
            item.gloss = gloss
            if pi == 0, let k = d.key, let bits = hidesBits[k] { item.hiddenIn = bits }
            if pi == 1, kit != nil, d.node != nil { kitItems[di - city.header.draws.count] = item } else { draws.append(item) }
            if let dynamic, dynBuffers[dynamic] == nil {
                let cap = max(d.capacity ?? 0, d.instances, kit == nil ? 256 : 1)
                dynCapacity[dynamic] = cap
                let at = Renderer.tightAlphas ? (cap * 4 + 16383) / 16384 * 16384 - cap * 4 : 0
                dynAlphaAt[dynamic] = at
                dynBuffers[dynamic] = (0..<3).map { _ in
                    (device.makeBuffer(length: cap * 64, options: .storageModeShared)!,
                     device.makeBuffer(length: cap * 12, options: .storageModeShared)!,
                     device.makeBuffer(length: at + cap * 4, options: .storageModeShared)!)
                }
            }
        }
        // The tree sway's anchors: the kit carries aEntry.xy for the two meshes as runs of vertices
        // (tools/kit.mjs), checked against the bake's own vertex count.
        // The other cities' props and fuzz are the kit's copies under each, with anchors of their own.
        let snowSway = kitItems.values.compactMap { it in
            it.d.top.flatMap { station.header.cityVariants?[$0]?.treeSway?[it.d.name] }.map { (it, $0) } }
        let citySway = draws.filter { $0.order < city.header.draws.count }.compactMap { it in station.header.treeSway?[it.d.name].map { (it, $0) } }
        for (it, runs) in citySway + snowSway {
            if runs.vertices != it.g.vertices { print("[native] tree sway: \(it.d.name) has \(it.g.vertices) vertices, the kit \(runs.vertices): re-bake"); continue }
            var a = [Float](repeating: 1e6, count: it.g.vertices * 2)
            for r in runs.runs where r.count == 4 {
                let start = Int(r[0]), n = Int(r[1])
                for v in start..<min(start + n, it.g.vertices) { a[v * 2] = Float(r[2]); a[v * 2 + 1] = Float(r[3]) }
            }
            swayAnchors[it.order] = device.makeBuffer(bytes: a, length: a.count * 4, options: .storageModeShared)
        }
        // The holiday bulbs in the crowns and on the fir go with their tree (game/holidaylights.js
        // `aSway`): per instance, not per vertex, so the shader reads them by instance (the SWAY flag
        // on an instanced draw). The kit has the matrices and not the anchors, so they come from
        // Data/ambient.json `holidaysway` (tools/ambientstate/holidaysway.mjs), whose `check` is the
        // set's first bulb: a kit off another city leaves its bulbs still rather than shaking the wrong ones.
        let holidaySets = Bundle.main.url(forResource: "ambient", withExtension: "json")
            .flatMap { try? AmbientData($0) }?.section("holidaysway")["sets"].list ?? []
        for it in kitItems.values where it.d.instanced == true && it.d.name.hasPrefix("holiday-bulbs-") {
            guard let k = Int(it.d.name.dropFirst("holiday-bulbs-".count)), k < holidaySets.count else { continue }
            let hs = holidaySets[k]
            let n = it.d.instances
            let at = it.d.instanceMatrix ?? 0
            let first = it.blob.contents().advanced(by: at).assumingMemoryBound(to: Float.self)
            let check = hs["check"].nums
            let same = hs["count"].int == n && n > 0 && check.count == 3
                && (0..<3).allSatisfy { abs(Double(first[12 + $0]) - check[$0]) < 1e-3 }
            if !same { print("[native] holiday bulbs: \(it.d.name) is not ambient.json's set \(k): re-bake the kit or ambient.json"); continue }
            var a = [Float](repeating: 1e6, count: n * 2)
            for r in hs["runs"].list {
                let v = r.nums
                guard v.count == 4, v[1] > 0, Int(v[0]) < n else { continue }
                for j in Int(v[0])..<min(Int(v[0]) + Int(v[1]), n) { a[j * 2] = Float(v[2]); a[j * 2 + 1] = Float(v[3]) }
            }
            // Read by instance, and maybe by vertex as well before the flag says which.
            a += [Float](repeating: 1e6, count: max(0, it.g.vertices - n) * 2)
            swayAnchors[it.order] = device.makeBuffer(bytes: a, length: a.count * 4, options: .storageModeShared)
        }
        if weatherOn {
            for (k, it) in kitItems where it.u.flags & (262144 | 524288) != 0 {
                kitItems[k]!.lit = litAnchors(it)
            }
            let extra: [MTLPixelFormat] = settings.ao ? (glow ? [Renderer.shareFormat, .rgba8Unorm] : [Renderer.shareFormat]) : []
            layers = try WeatherLayers(device: device, lib: lib, colorFormat: Renderer.colorFormat, depthFormat: Renderer.depthFormat, extra: extra,
                                       samples: settings.msaa, build: built)
        }
        // three's order: opaque, then transparent; within each by renderOrder, and the transparent
        // back to front by the object's own position (WebGLRenderList / RenderList `reversePainterSortStable`).
        let vp = frameUniforms(aspect: 1).viewProj
        func depth(_ it: Item) -> Float {
            let p = vp * SIMD4(it.u.world.columns.3.x, it.u.world.columns.3.y, it.u.world.columns.3.z, 1)
            return p.z / p.w
        }
        let indexed = draws.enumerated().map { ($0.offset, $0.element, depth($0.element)) }
        draws = indexed.sorted { a, b in
            let (ia, x, za) = a, (ib, y, zb) = b
            if x.d.transparent != y.d.transparent { return !x.d.transparent }
            let ra = x.d.renderOrder ?? 0, rb = y.d.renderOrder ?? 0
            if ra != rb { return ra < rb }
            if x.d.transparent && za != zb { return za > zb }
            return ia < ib
        }.map(\.1)
        opaque = draws.filter { !$0.d.transparent }
        transparent = draws.filter { $0.d.transparent }
        lut = makeLut()
        noise = makeNoise()
        glossCity = makeGlossCity()
        if let w = station.header.look?.water {
            let u = w.uniforms, k = w.constants
            func a(_ key: String) -> [Float] { u[key]?.v ?? [] }
            func c(_ key: String) -> Float { k[key]?.v.first ?? 0 }
            let br = u["uWaterBridges"]?.rows ?? []
            func row(_ i: Int) -> SIMD4<Float> { i < br.count ? v4(br[i]) : SIMD4<Float>() }
            // The banks' swells; one nothing is in where a dump has none.
            let rs = u["uWaterReach"]?.rows ?? []
            func reach(_ i: Int) -> SIMD4<Float> { i < rs.count ? v4(rs[i]) : SIMD4(-1e5, 1 - 1e5, 0, 0) }
            let edges = a("uWaterEdges"), banks = a("uWaterBanks"), sea = a("uWaterSea")
            let absorb = k["ABSORB"]?.v ?? [0, 0, 0]
            waterBytes = [
                v4(a("uWaterSky")), v4(a("uWaterWall")), v4(a("uWaterGrime")), v4(a("uWaterTrim")),
                v4(a("uWaterSoffit")), v4(a("uWaterBed")), v4(a("uWaterQuay")),
                SIMD4(edges[0], edges[1], banks[0], banks[1]),
                SIMD4(sea[0], sea[1], a("uWaterShore").first ?? 1e6, a("uWaterTime").first ?? 0),
                v4(a("uWaterBasin")),
                row(0), row(1), row(2),
                SIMD4(c("KERB_H"), c("WATER_Y"), c("GRIME_RISE"), c("GRIME_DEPTH")),
                SIMD4(c("RAIL_H"), c("RAIL_W"), c("DECK_THICK"), c("BED_EDGE")),
                SIMD4(c("BED_MID"), c("RIM_W"), c("RIM_REFLECT"), c("RIM_GLOW")),
                SIMD4(c("RIM_GLOW_W"), c("SMOOTH_AMP"), c("SMOOTH_DETAIL"), c("EDGE_SOFT")),
                SIMD4(c("SEA_BED"), c("SEA_RUN_IN"), c("F0"), c("REFLECT_FLOOR")),
                SIMD4(absorb[0], absorb[1], absorb[2], c("SHINE")),
                SIMD4(c("GLINT"), c("CAUSTIC"), c("CAUSTIC_DEEP"), c("CAUSTIC_REACH")),
                reach(0), reach(1), reach(2),
                v4(a("uWaterIsle")), v4(a("uWaterIsleLobes")),
                v4(a("uWaterSand")), v4(a("uWaterShelf")), v4(a("uWaterFoam")),
                v4(k["TINT_SHALLOW"]?.v ?? [1, 1, 1]), v4(k["TINT_DEEP"]?.v ?? [1, 1, 1]), v4(k["REFLECT_TINT"]?.v ?? [1, 1, 1]),
                SIMD4(c("REACH_SHOULDER"), c("ISLE_SHELF"), c("BED_LEDGE"), c("BED_SLOPE")),
                SIMD4(c("CAUSTIC_SCALE"), c("CAUSTIC_STRETCH"), c("FLOW_SPEED"), c("FLOW_SHADE")),
                SIMD4(c("FLOW_SHEEN"), c("FOAM"), c("FOAM_W"), c("ISLE_ROLL")),
            ]
            if w.style != "smooth" { print("[native] water style \(w.style ?? "?") is not ported; drawing smooth") }
        }
        let paint = station.header.look?.paint ?? [:]
        paveBytes = Renderer.paveKeys.map { k in
            let v = paint[k] ?? []
            return SIMD4(v.count > 0 ? v[0] : 0, v.count > 1 ? v[1] : 0, v.count > 2 ? v[2] : 0, v.count > 3 ? v[3] : 0)
        } + [SIMD4(station.header.look?.painterly == true ? 1 : 0, 0, 0, 0)]
        // The wear map, or one clear texel so the binding always exists.
        let rp = station.header.look?.roadPaint
        let pd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: rp?.width ?? 1, height: rp?.height ?? 1, mipmapped: false)
        pd.usage = .shaderRead
        roadPaint = device.makeTexture(descriptor: pd)
        if let rp {
            roadPaint.replace(region: MTLRegionMake2D(0, 0, rp.width, rp.height), mipmapLevel: 0,
                              withBytes: station.blob.contents().advanced(by: rp.offset), bytesPerRow: rp.width * 4)
        } else {
            var zero: UInt32 = 0
            roadPaint.replace(region: MTLRegionMake2D(0, 0, 1, 1), mipmapLevel: 0, withBytes: &zero, bytesPerRow: 4)
            if let amt = paint["uRoadPaintAmt"], amt.contains(where: { $0 != 0 }) { print("[native] the road paint is on and this file has no map") }
        }
        if lite { try layers?.buildWetTiles(lib, ripples: rainCut & RainCut.tile != 0, blurred: rainCut & RainCut.blurred != 0, color: Renderer.colorFormat) }
        // Every pipeline up front, as the game's warm-up does: none compiles mid-run.
        let every = draws + Array(kitItems.values)
        var wants: [Want] = [], asked = Set<String>()
        func want(_ w: Want) { if asked.insert(key(w)).inserted { wants.append(w) } }
        for (k, it) in every.enumerated() {
            want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: it.d.transparent, additive: it.d.blending == 2, stamp: stamps(it)))
            // A kit mesh can be told to dissolve (`KitNode.dissolve`): its discarding twin too.
            if lite && hsr && k >= draws.count && !it.d.transparent {
                want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats | 8, blend: false, additive: it.d.blending == 2))
            }
        }
        // ...and the mirror's (one attachment), so the first wet frame compiles nothing either.
        if weatherOn { for it in every { want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: it.d.transparent, additive: it.d.blending == 2, mrt: false, mirror: true)) } }
        // ...and the blended twin of every opaque kit mesh, which a fade draws with (`FADED`).
        for it in kitItems.values where !it.d.transparent {
            want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: true, additive: it.d.blending == 2, colorWrite: it.d.colorWrite != false))
            if weatherOn { want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: true, additive: it.d.blending == 2, mrt: false, mirror: true)) }
        }
        // ...and the route band's `normal` twin, which it wears as the painted line and as a candy cane (`additive`).
        for it in kitItems.values where it.d.name == "route-line" && it.d.blending == 2 {
            want(Want(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: true, additive: false, colorWrite: it.d.colorWrite != false))
        }
        try compile(wants) { progress?("compile", $0) }
        if lite { _ = focusPipes }
        closeArchive()
        if lite && cull { for it in every { tile(it) } }
        let sd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: mapSize, height: mapSize, mipmapped: false)
        sd.usage = [.renderTarget, .shaderRead]
        sd.storageMode = .private
        shadowMap = device.makeTexture(descriptor: sd)
        let masks = Set(draws.map(\.mask)).filter { $0 != 0 }
        print("[native] city \(city.header.draws.count) draws + station \(station.header.name ?? "?") \(station.header.draws.count), " +
              "\((city.triangles + station.triangles) / 1000)k triangles, \((city.blob.length + station.blob.length) / 1_000_000) MB; " +
              "casters \(draws.filter { $0.d.cast }.count); " +
              "uber \(settings.proc ? "on" : "off") (\(draws.filter { $0.mask != 0 }.count) patterned draws, \(masks.count) shaders, " +
              "\(city.header.proc?.lite == true ? "lite" : "full")); AO \(settings.ao ? "on" : "off"); \(pipes.count) pipelines")
    }

    /// Sorts a standing mesh's triangles into tiles (stable, so a tile keeps the bake's order). A
    /// small, blended or instanced one keeps its order and gets one set of bounds; a pool the sim
    /// fills gets none and is always drawn.
    private func tile(_ it: Item) {
        guard it.dynamic == nil, it.d.instanced != true, it.d.instances <= 1, it.u.flags & 4 == 0,
              it.u.flags & Renderer.EFFECT == 0, it.g.indices >= 3, tiles[it.order] == nil else { return }
        let pos = it.blob.contents().advanced(by: it.g.position).assumingMemoryBound(to: Float.self)
        let ix = it.blob.contents().advanced(by: it.g.index).assumingMemoryBound(to: UInt32.self)
        func at(_ k: Int) -> SIMD3<Float> { let v = Int(ix[k]) * 3; return SIMD3(pos[v], pos[v + 1], pos[v + 2]) }
        let n = it.g.indices / 3
        let split = n >= 1000 && !it.d.transparent
        var cells: [SIMD2<Int32>: [Int]] = [:]
        if split {
            for t in 0..<n {
                let c = (at(t * 3) + at(t * 3 + 1) + at(t * 3 + 2)) / 3 / Renderer.TILE
                cells[SIMD2(Int32(c.x.rounded(.down)), Int32(c.z.rounded(.down))), default: []].append(t)
            }
        } else { cells[SIMD2(0, 0)] = Array(0..<n) }
        var out: [UInt32] = [], runs: [Tiles.Run] = []
        if split { out.reserveCapacity(n * 3) }
        for key in cells.keys.sorted(by: { $0.y != $1.y ? $0.y < $1.y : $0.x < $1.x }) {
            let list = cells[key]!
            var lo = SIMD3<Float>(repeating: .infinity), hi = -lo
            for t in list { for k in 0..<3 { let p = at(t * 3 + k); lo = simd_min(lo, p); hi = simd_max(hi, p) } }
            runs.append(.init(start: split ? out.count : 0, count: list.count * 3, lo: lo, hi: hi))
            if split { for t in list { for k in 0..<3 { out.append(ix[t * 3 + k]) } } }
        }
        let b = split ? device.makeBuffer(bytes: out, length: out.count * 4, options: .storageModeShared)! : it.blob
        tiles[it.order] = Tiles(index: b, offset: split ? 0 : it.g.index, runs: runs)
    }

    /// The parts of a draw `vp` can see, as index runs, neighbours joined; nil where it is not tiled
    /// (draw it whole). `sun`: keep what could cast into view too, its bounds swept down the light.
    /// `back`: the way to the pass's eye, and `side` the faces it draws, for `faced`.
    private func visible(_ it: Item, _ u: DrawU, _ vp: simd_float4x4, sun: SIMD3<Float>? = nil,
                         _ pass: Pass, back: SIMD3<Float>, side: Int) -> Tiles? {
        guard it.geo == nil, let whole = tiles[it.order], patched[it.d.name] == nil else { return nil }
        let t = faced(it, u, whole, pass, back, side)
        let w = u.world
        // The tree sway leans a crown out of its bounds by less than this.
        let pad: Float = u.flags & Renderer.SWAY != 0 ? 1.5 : 0.05
        func size(_ m: simd_float4x4, _ e: SIMD3<Float>) -> SIMD3<Float> {
            let a = simd_abs(m.columns.0) * e.x + simd_abs(m.columns.1) * e.y + simd_abs(m.columns.2) * e.z
            return SIMD3(a.x, a.y, a.z)
        }
        var out: [Tiles.Run] = []
        for r in t.runs {
            let c = w * SIMD4((r.lo + r.hi) * 0.5, 1)
            let e = size(w, (r.hi - r.lo) * 0.5) + SIMD3(repeating: pad)
            var lo = SIMD3(c.x, c.y, c.z) - e, hi = SIMD3(c.x, c.y, c.z) + e
            if let sun {
                let drop = sun * (max(0, hi.y + 4) / max(sun.y, 0.05))   // down to 4 under the street: the river bed
                lo = simd_min(lo, lo - drop); hi = simd_max(hi, hi - drop)
            }
            let p = vp * SIMD4((lo + hi) * 0.5, 1), s = size(vp, (hi - lo) * 0.5)
            if abs(p.x) - s.x > 1 || abs(p.y) - s.y > 1 { continue }   // orthographic: w is 1
            if let last = out.last, last.start + last.count == r.start { out[out.count - 1].count += r.count }
            else { out.append(r) }
        }
        return Tiles(index: t.index, offset: t.offset, runs: out)
    }

    /// The tiles without what the pass can never show: the triangles turned away from its eye, which
    /// the GPU would throw out after running their vertices, and in the mirror those wholly under its
    /// clip plane. The projections are orthographic and neither the play camera nor the sun turns, so
    /// one list serves a run; a camera that does turn (the replay), a node that moves and a tree mid
    /// sway get the whole tiles. The order is kept, so not a pixel changes.
    private func faced(_ it: Item, _ u: DrawU, _ t: Tiles, _ pass: Pass, _ back: SIMD3<Float>, _ side: Int) -> Tiles {
        let key = it.order * 3 + pass.rawValue
        guard lite && faces, u.flags & Renderer.SWAY == 0, !facedMoved.contains(it.order) else { return t }
        if let f = facedLists[key] {
            if f.world != u.world { facedMoved.insert(it.order); for k in 0..<3 { facedLists[it.order * 3 + k] = nil }; return t }
            return f.side == side && simd_distance(f.back, back) < 0.01 ? f.tiles : t
        }
        let all = t.runs.reduce(0) { $0 + $1.count }
        if all < 36 { return t }
        if facedNow {   // a still is one frame: every list now, or it would show nothing of them
            let f = Faced(world: u.world, back: back, side: side, tiles: trimmed(it, u.world, t, pass, back, side))
            facedLists[key] = f
            return f.tiles
        }
        if facedAsked.insert(key).inserted {
            let world = u.world
            facedQueue.async { [weak self] in
                guard let self else { return }
                let f = Faced(world: world, back: back, side: side, tiles: self.trimmed(it, world, t, pass, back, side))
                self.facedLock.lock(); self.facedDone.append((key, f)); self.facedLock.unlock()
            }
        }
        return t
    }

    /// The lists the queue has finished, taken in between frames.
    private func takeFaced() {
        facedLock.lock(); let done = facedDone; facedDone = []; facedLock.unlock()
        for (key, f) in done where !facedMoved.contains(key / 3) { facedLists[key] = f }
        facedCount += done.count
        // Said once a batch is all in, so a time per second can be read against it (tools/tvfps.py).
        if !done.isEmpty && facedCount == facedAsked.count { print("[native] trimmed lists ready: \(facedCount)") }
    }

    /// `faced`'s work, on `facedQueue`: it reads only a mesh's own numbers, which nothing rewrites (a
    /// patched mesh never gets here).
    private func trimmed(_ it: Item, _ world: simd_float4x4, _ t: Tiles, _ pass: Pass, _ back: SIMD3<Float>, _ side: Int) -> Tiles {
        let all = t.runs.reduce(0) { $0 + $1.count }
        let pos = it.blob.contents().advanced(by: it.g.position).assumingMemoryBound(to: Float.self)
        let ix = t.index.contents().advanced(by: t.offset).assumingMemoryBound(to: UInt32.self)
        let m = simd_float3x3(columns: (SIMD3(world.columns.0.x, world.columns.0.y, world.columns.0.z),
                                        SIMD3(world.columns.1.x, world.columns.1.y, world.columns.1.z),
                                        SIMD3(world.columns.2.x, world.columns.2.y, world.columns.2.z)))
        let lift = world.columns.3.y
        func at(_ k: Int) -> SIMD3<Float> { let v = Int(ix[k]) * 3; return m * SIMD3(pos[v], pos[v + 1], pos[v + 2]) }
        // Kept: within 2% of edge on, for a list used up to 0.01 off its own view and for rounding.
        let turned: Float = side == 0 ? 1 : side == 1 ? -1 : 0
        let floor = pass == .mirror ? Float(RAIN_CLIP_Y) - 0.002 : -.infinity
        var out: [UInt32] = [], runs: [Tiles.Run] = []
        out.reserveCapacity(all)
        for r in t.runs {
            let start = out.count
            var i = r.start
            while i < r.start + r.count {
                let a = at(i), b = at(i + 1), c = at(i + 2)
                let n = simd_cross(b - a, c - a), l = simd_length(n)
                let away = turned != 0 && l > 1e-9 && simd_dot(n, back) * turned < -0.02 * l
                if !away && max(a.y, max(b.y, c.y)) + lift >= floor { out.append(ix[i]); out.append(ix[i + 1]); out.append(ix[i + 2]) }
                i += 3
            }
            if out.count > start { runs.append(.init(start: start, count: out.count - start, lo: r.lo, hi: r.hi)) }
        }
        let b = out.isEmpty ? t.index : device.makeBuffer(bytes: out, length: out.count * 4, options: .storageModeShared)!
        return Tiles(index: b, offset: out.isEmpty ? t.offset : 0, runs: runs)
    }

    /// The instances of a pool the pass can show, as ranges of its own buffers (the shaders index them by
    /// `instance_id`, which counts from the base); nil to draw them all. `visible` for the cars and the
    /// tyre marks: a pool is the whole city's, and most of it is off the screen. `lite` only.
    private func bodies(_ it: Item, _ u: DrawU, _ vp: simd_float4x4, sun: SIMD3<Float>? = nil, mirror: Bool = false) -> [Range<Int>]? {
        guard lite && faces, it.geo == nil, u.flags & 4 != 0, patched[it.d.name] == nil else { return nil }
        let from: UnsafePointer<simd_float4x4>, n: Int
        var alphas: UnsafePointer<Float>?
        if let name = it.dynamic, let c = dynCounts[name] {
            let b = dynBuffers[name]![frameSlot]
            from = UnsafePointer(b.matrices.contents().assumingMemoryBound(to: simd_float4x4.self)); n = c
            // A mark faded right out still stands in its pool: blended with nothing, writing nothing.
            if u.flags & 16384 != 0, it.d.transparent, it.d.stencil == nil, !(it.d.depthWrite ?? false) {
                alphas = UnsafePointer(b.alphas.contents().advanced(by: dynAlphaAt[name] ?? 0).assumingMemoryBound(to: Float.self))
            }
        } else {
            guard it.dynamic == nil, let at = it.d.instanceMatrix, at % 16 == 0, it.d.instances > 1 else { return nil }
            from = UnsafePointer(it.blob.contents().advanced(by: at).assumingMemoryBound(to: simd_float4x4.self)); n = it.d.instances
        }
        if n == 0 { return nil }
        let own: (lo: SIMD3<Float>, hi: SIMD3<Float>)
        if let b = bodyBounds[it.order] { own = b } else {
            let pos = it.blob.contents().advanced(by: it.g.position).assumingMemoryBound(to: Float.self)
            var lo = SIMD3<Float>(repeating: .infinity), hi = -lo
            for v in 0..<it.g.vertices { let p = SIMD3(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); lo = simd_min(lo, p); hi = simd_max(hi, p) }
            own = (lo, hi); bodyBounds[it.order] = own
        }
        let mid = SIMD4((own.lo + own.hi) * 0.5, 1), half = (own.hi - own.lo) * 0.5
        let pad: Float = u.flags & Renderer.SWAY != 0 ? 1.5 : 0.05
        let ax = simd_abs(SIMD3(vp.columns.0.x, vp.columns.1.x, vp.columns.2.x)), ay = simd_abs(SIMD3(vp.columns.0.y, vp.columns.1.y, vp.columns.2.y))
        // A few unseen ones between two seen cost less than another draw.
        let gap = max(0, 200 / max(1, it.g.indices / 3))
        var out: [Range<Int>] = []
        for i in 0..<n {
            if let alphas, alphas[i] == 0 { continue }
            let m = u.world * from[i], c4 = m * mid
            let a = simd_abs(m.columns.0) * half.x + simd_abs(m.columns.1) * half.y + simd_abs(m.columns.2) * half.z
            var c = SIMD3(c4.x, c4.y, c4.z), e = SIMD3(a.x, a.y, a.z) + SIMD3(repeating: pad)
            if mirror && c.y + e.y < Float(RAIN_CLIP_Y) { continue }
            if let sun {
                let drop = sun * (max(0, c.y + e.y + 4) / max(sun.y, 0.05))
                let lo = simd_min(c - e, c - e - drop), hi = simd_max(c + e, c + e - drop)
                c = (lo + hi) * 0.5; e = (hi - lo) * 0.5
            }
            let p = vp * SIMD4(c, 1)
            if abs(p.x) - simd_dot(ax, e) > 1 || abs(p.y) - simd_dot(ay, e) > 1 { continue }
            if let last = out.last, i - last.upperBound <= gap { out[out.count - 1] = last.lowerBound..<(i + 1) } else { out.append(i..<(i + 1)) }
        }
        return out
    }

    private func count(_ pass: String, _ it: Item, _ seen: Tiles?, _ some: [Range<Int>]?) -> Int {
        let n = some.map { $0.reduce(0) { $0 + $1.count } * it.g.indices / 3 } ?? seen.map { $0.runs.reduce(0) { $0 + $1.count } / 3 }
            ?? (it.geo.flatMap { geoNow[$0]?.indices } ?? it.g.indices) / 3 * (it.dynamic.flatMap { dynCounts[$0] } ?? max(1, it.d.instances))
        if tricount {
            let k = (it.d.top.map { $0 + "/" } ?? "") + it.d.name
            let was = tally[pass]?[k] ?? (0, 0)
            tally[pass, default: [:]][k] = (was.tris + n, was.draws + 1)
        }
        return n
    }
    private func printTally() {
        for n in layers?.sentNote ?? [] { print("[tri] weather \(n.name): \(n.tris) of \(n.whole)") }
        for (pass, names) in tally.sorted(by: { $0.key < $1.key }) {
            print("[tri] \(pass): \(names.values.reduce(0) { $0 + $1.tris }) triangles, \(names.values.reduce(0) { $0 + $1.draws }) draws")
            for (k, v) in names.sorted(by: { ($0.value.tris, $1.key) > ($1.value.tris, $0.key) }) { print("[tri]   \(pass) \(k) \(v.tris) in \(v.draws)") }
        }
    }

    private func vertexDescriptor(proc: Bool) -> MTLVertexDescriptor {
        let vd = MTLVertexDescriptor()
        for i in 0..<3 {
            vd.attributes[i].format = .float3
            vd.attributes[i].bufferIndex = i
            vd.attributes[i].offset = 0
            vd.layouts[i].stride = 12
        }
        if proc {
            vd.attributes[3].format = .float4
            vd.attributes[3].bufferIndex = 7
            vd.attributes[3].offset = 0
            vd.layouts[7].stride = 16
        }
        return vd
    }

    private func constants(mask: UInt32, mrt: Bool, gloss: UInt8 = 0, feats: UInt8 = 15) -> MTLFunctionConstantValues {
        let c = MTLFunctionConstantValues()
        var m = mask, r = mrt, g = mrt && glow, w = weatherOn, paint = gloss > 0, room = gloss > 1
        c.setConstantValue(&m, type: .uint, index: 0)
        c.setConstantValue(&r, type: .bool, index: 1)
        c.setConstantValue(&g, type: .bool, index: 2)
        c.setConstantValue(&w, type: .bool, index: 3)
        c.setConstantValue(&paint, type: .bool, index: 4)
        c.setConstantValue(&room, type: .bool, index: 5)
        var isLite = lite, pave = feats & 1 != 0, lfade = feats & 2 != 0, water = feats & 4 != 0
        c.setConstantValue(&isLite, type: .bool, index: 6)
        c.setConstantValue(&pave, type: .bool, index: 7)
        c.setConstantValue(&lfade, type: .bool, index: 8)
        c.setConstantValue(&water, type: .bool, index: 9)
        var kill = feats & 8 != 0
        c.setConstantValue(&kill, type: .bool, index: 10)
        // Only the wet ground's pipelines differ by its parts; the noise map is everyone's.
        let wetHere = lite && weatherOn && feats & 16 != 0 && rainCut & RainCut.none == 0
        var wet = UInt32(wetHere ? rainCut | RainCut.ground : rainCut & RainCut.lattice)
        if lite { c.setConstantValue(&wet, type: .uint, index: 11) }
        return c
    }

    /// Is this draw added to what is under it? As its material says, except the route band as a candy
    /// cane (`uCandy`, pond.z: added to a sunlit road its red came out salmon) or as the painted line or the torn paper (`uPaint`, pond.w, under 0 for the paper).
    private static func additive(_ it: Item, _ u: DrawU) -> Bool {
        it.d.blending == 2 && !(u.flags & 131072 != 0 && (u.pond.z > 0.5 || u.pond.w != 0))
    }

    /// `mirror`: the wet ground's reflection pass (its own single-sampled target); everything else is
    /// the main pass, at the MSAA sample count.
    private func pipe(mask: UInt32, gloss: UInt8 = 0, feats: UInt8 = 15, blend: Bool, additive: Bool = false, colorWrite: Bool = true, mrt: Bool? = nil,
                      mirror: Bool = false, stamp: Bool = false) throws -> MTLRenderPipelineState {
        let w = Want(mask: mask, gloss: gloss, feats: feats, blend: blend, additive: additive, colorWrite: colorWrite, mrt: mrt, mirror: mirror, stamp: stamp)
        let name = key(w)
        if let p = pipes[name] { return p }
        let state = try build(w)
        pipes[name] = state
        return state
    }

    /// What `pipe` is asked for.
    private struct Want {
        var mask: UInt32, gloss: UInt8 = 0, feats: UInt8 = 15, blend: Bool, additive = false, colorWrite = true
        var mrt: Bool? = nil, mirror = false
        /// Blended, but whose it is written whole (`InkClass.stamps`).
        var stamp = false
    }
    /// Not on `lite`, which has no ink: a pipeline of its own there would be one its archive lacks.
    private func stamps(_ it: Item) -> Bool { !lite && InkClass.stamps(it.d.name, top: it.d.top, transparent: it.d.transparent, depthWrite: it.d.depthWrite) }

    /// Off `lite` these are uniform tests: one pipeline as before. A blended draw and the mirror's
    /// small target hide nothing worth skipping, so they keep the discard and share a pipeline.
    private func wornFeats(_ w: Want) -> UInt8 {
        let f = lite ? (w.blend || w.mirror || !hsr ? w.feats | 8 : w.feats) : 15
        // There is no mirror in the mirror, and no wet ground in a build without it.
        return w.mirror || rainCut & RainCut.none != 0 ? f & 15 : f
    }

    private func key(_ w: Want) -> String {
        "\(w.mask)-\(w.gloss)-\(w.blend)-\(w.additive)-\(w.colorWrite)-\(w.mrt ?? settings.ao)-\(w.mirror ? 1 : settings.msaa)" + (lite ? "-f\(wornFeats(w))" : "") + (w.stamp ? "-own" : "")
    }

    /// Every pipeline the game draws with, several at a time: a phone's first launch after an install
    /// spent 9.8 of its 10.9 s here, one after another (docs/native.md, "Reading a cold launch").
    /// `lite` stays one at a time: its compiler runs out of memory on a single one of these, and its
    /// archive's counts are not locked. `-compilers <n>` sets how many; 1 is the old way.
    private func compile(_ wants: [Want], progress: @escaping (Double) -> Void) throws {
        let asked = UserDefaults.standard.integer(forKey: "compilers")
        let lanes = lite || harvest != nil ? 1 : min(wants.count, asked > 0 ? asked : ProcessInfo.processInfo.activeProcessorCount)
        let began = CACurrentMediaTime()
        let lock = NSLock()
        var next = 0, done = 0, failure: Error?
        var out = [MTLRenderPipelineState?](repeating: nil, count: wants.count)
        DispatchQueue.concurrentPerform(iterations: max(1, lanes)) { _ in
            while true {
                lock.lock()
                let k = next
                next += 1
                let stop = k >= wants.count || failure != nil
                lock.unlock()
                if stop { return }
                let r = Result { try autoreleasepool { try build(wants[k]) } }
                lock.lock()
                switch r {
                case .success(let s): out[k] = s
                case .failure(let e): failure = e
                }
                done += 1
                progress(Double(done) / Double(wants.count))   // under the lock: the bar never steps back
                lock.unlock()
            }
        }
        if let failure { throw failure }
        for (w, s) in zip(wants, out) { pipes[key(w)] = s }
        NSLog("%@", String(format: "[launch] %d pipelines, %d at a time, in %.3f s", wants.count, lanes, CACurrentMediaTime() - began))
    }

    /// Touches nothing `compile`'s lanes share off `lite`: the device and the library are thread-safe.
    private func build(_ w: Want) throws -> MTLRenderPipelineState {
        let mask = w.mask, gloss = w.gloss, blend = w.blend, additive = w.additive, colorWrite = w.colorWrite
        let mrt = w.mrt ?? settings.ao, samples = w.mirror ? 1 : settings.msaa, feats = wornFeats(w)
        let c = constants(mask: mask, mrt: mrt, gloss: gloss, feats: feats)
        if UserDefaults.standard.bool(forKey: "pipelog") { print("[pipekey] \(mask) \(gloss) \(feats) \(mrt ? 1 : 0) \(mrt && glow ? 1 : 0) \(weatherOn ? 1 : 0) \(blend ? 1 : 0) \(samples)") }
        let p = MTLRenderPipelineDescriptor()
        p.vertexDescriptor = vertexDescriptor(proc: mask != 0)
        p.vertexFunction = try lib.makeFunction(name: "vs_main", constantValues: c)
        p.fragmentFunction = try lib.makeFunction(name: "fs_main", constantValues: c)
        p.colorAttachments[0].pixelFormat = Renderer.colorFormat
        if mrt { p.colorAttachments[1].pixelFormat = Renderer.shareFormat }
        if mrt && glow { p.colorAttachments[2].pixelFormat = .rgba8Unorm }
        p.depthAttachmentPixelFormat = Renderer.depthFormat
        p.stencilAttachmentPixelFormat = Renderer.depthFormat
        p.rasterSampleCount = samples
        if !colorWrite { for i in 0..<(mrt ? (glow ? 3 : 2) : 1) { p.colorAttachments[i].writeMask = [] } }
        if blend {
            for i in 0..<(mrt ? (glow ? 3 : 2) : 1) {
                let a = p.colorAttachments[i]!
                a.isBlendingEnabled = true
                a.sourceRGBBlendFactor = .sourceAlpha
                a.destinationRGBBlendFactor = additive ? .one : .oneMinusSourceAlpha
                a.sourceAlphaBlendFactor = .one
                a.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            }
            // Whose a pixel is does not blend: half a puff of smoke over a car's bumper came out as the police.
            if mrt && w.stamp { p.colorAttachments[1].isBlendingEnabled = false }
            else if mrt && colorWrite { p.colorAttachments[1].writeMask = [.red, .green, .alpha] }
        }
        return try built(p)
    }

    // MARK: - The shipped pipelines (docs/native.md, "The first launch on the 2017 Apple TV")

    /// `lite` only: this GPU's compiled pipelines, bundled, so a first launch loads them where it
    /// would compile for two minutes. Metal matches a pipeline by its functions and state, so a stale
    /// file is a miss and a compile, never a wrong shader; `[native] pipelines` counts the misses.
    /// `-archive 0` ignores it; `-harvest 1` writes a new one to Library/Caches.
    private static let ARCHIVE = "a10x"
    private var archive: MTLBinaryArchive?
    private var harvest: MTLBinaryArchive?
    private var archiveHits = 0, archiveMisses = 0

    private func openArchive() {
        guard lite else { return }
        let d = UserDefaults.standard
        if d.bool(forKey: "harvest") { harvest = try? device.makeBinaryArchive(descriptor: MTLBinaryArchiveDescriptor()) }
        guard d.object(forKey: "archive") == nil || d.bool(forKey: "archive"),
              let packed = Bundle.main.url(forResource: Renderer.ARCHIVE, withExtension: "pipelines") else { return }
        do {
            let desc = MTLBinaryArchiveDescriptor()
            desc.url = try Renderer.unpackArchive(packed)
            archive = try device.makeBinaryArchive(descriptor: desc)
        } catch { print("[native] pipeline archive: \(error)") }
    }

    /// The archive as a file Metal can open, unpacked into Library/Caches on the first launch and found
    /// there on the next. **It cannot ship as it is:** Metal writes a Mach-O, and the export's codesign
    /// takes any Mach-O in the bundle for code and refuses this one ("operation inapplicable or not
    /// supported for this type of code", Xcode Cloud build 537). So the app carries git's own packed
    /// copy (tools/a10x.sh): an .xz of a tar holding the one file. The name is the packed copy's hash,
    /// so an update unpacks its own and drops the last one; the system may also empty Caches, which
    /// only means unpacking again.
    private static func unpackArchive(_ packed: URL) throws -> URL {
        let fm = FileManager.default
        let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let xz = try Data(contentsOf: packed)
        let hash = SHA256.hash(data: xz).prefix(8).map { String(format: "%02x", $0) }.joined()
        let prefix = "\(ARCHIVE)-"
        let url = caches.appendingPathComponent("\(prefix)\(hash).binarchive")
        if fm.fileExists(atPath: url.path) { return url }
        let t0 = CACurrentMediaTime()
        let tar = try (xz as NSData).decompressed(using: .lzma) as Data
        // One ustar header: the size is octal text at 124, the file starts at 512.
        let digits = tar.count > 512 ? String(decoding: tar[124..<136], as: UTF8.self).trimmingCharacters(in: CharacterSet(charactersIn: " \0")) : ""
        guard let size = Int(digits, radix: 8), size > 0, tar.count >= 512 + size else { throw CocoaError(.fileReadCorruptFile) }
        try fm.createDirectory(at: caches, withIntermediateDirectories: true)
        for old in (try? fm.contentsOfDirectory(at: caches, includingPropertiesForKeys: nil)) ?? [] where old.lastPathComponent.hasPrefix(prefix) {
            try? fm.removeItem(at: old)
        }
        try tar.subdata(in: 512..<(512 + size)).write(to: url, options: .atomic)
        print(String(format: "[native] pipeline archive unpacked in %.2f s", CACurrentMediaTime() - t0))
        return url
    }

    private func built(_ p: MTLRenderPipelineDescriptor) throws -> MTLRenderPipelineState {
        if let harvest {
            do { try harvest.addRenderPipelineFunctions(descriptor: p) } catch { print("[native] harvest: \(error)") }
        }
        if let archive {
            p.binaryArchives = [archive]
            if let s = try? device.makeRenderPipelineState(descriptor: p, options: .failOnBinaryArchiveMiss, reflection: nil) {
                archiveHits += 1
                return s
            }
            archiveMisses += 1
        }
        return try device.makeRenderPipelineState(descriptor: p)
    }

    private func closeArchive() {
        if archive != nil { print("[native] pipelines from the archive: \(archiveHits), compiled: \(archiveMisses)") }
        guard let harvest else { return }
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("\(Renderer.ARCHIVE).binarchive")
        try? FileManager.default.removeItem(at: url)
        do { try harvest.serialize(to: url); print("[native] harvested \(pipes.count) pipelines to \(url.path)") } catch { print("[native] harvest: \(error)") }
        self.harvest = nil
    }

    private func buildFixedPipelines() throws {
        let c = constants(mask: 0, mrt: false)
        let s = MTLRenderPipelineDescriptor()
        s.vertexDescriptor = vertexDescriptor(proc: false)
        s.vertexFunction = try lib.makeFunction(name: "vs_shadow", constantValues: c)
        s.fragmentFunction = nil
        s.depthAttachmentPixelFormat = .depth32Float
        shadowPipe = try built(s)

        let q = MTLRenderPipelineDescriptor()
        q.vertexFunction = lib.makeFunction(name: "vs_quad")
        q.fragmentFunction = try lib.makeFunction(name: "fs_ao", constantValues: c)
        q.colorAttachments[0].pixelFormat = .r8Unorm
        aoPipe = try built(q)
        q.fragmentFunction = try lib.makeFunction(name: "fs_composite", constantValues: c)
        q.colorAttachments[0].pixelFormat = Renderer.colorFormat
        compositePipe = try built(q)
        #if !os(tvOS)   // no ink there, nor in its shaders (`useInk`), which `-lite 1` runs here
        if !lite {
            q.fragmentFunction = try lib.makeFunction(name: "fs_composite_ink", constantValues: c)
            inkPipe = try built(q)
        }
        #endif
        q.fragmentFunction = try lib.makeFunction(name: "fs_sharpen", constantValues: c)
        sharpenPipe = try built(q)
        q.colorAttachments[0].pixelFormat = .rgba16Float
        q.fragmentFunction = try lib.makeFunction(name: "fs_glowFirst", constantValues: c)
        glowFirstPipe = try built(q)
        q.fragmentFunction = try lib.makeFunction(name: "fs_glowDown", constantValues: c)
        glowDownPipe = try built(q)
        q.fragmentFunction = try lib.makeFunction(name: "fs_glowUp", constantValues: c)
        let add = q.colorAttachments[0]!
        add.isBlendingEnabled = true
        add.sourceRGBBlendFactor = .one; add.destinationRGBBlendFactor = .one
        add.sourceAlphaBlendFactor = .one; add.destinationAlphaBlendFactor = .one
        glowUpPipe = try built(q)

        let dw = MTLDepthStencilDescriptor()
        dw.depthCompareFunction = .less
        dw.isDepthWriteEnabled = true
        depthWrite = device.makeDepthStencilState(descriptor: dw)
        dw.isDepthWriteEnabled = false
        depthRead = device.makeDepthStencilState(descriptor: dw)
        // The seen-through outlines (geometry/ghostoutline.js): a mask stamps the stencil wherever its
        // mesh is, hidden or not; a rim draws where something stands in front and the stencil is clear;
        // a stamped material draws as itself and marks what it covers.
        func stencil(_ compare: MTLCompareFunction, _ pass: MTLStencilOperation) -> MTLStencilDescriptor {
            let d = MTLStencilDescriptor()
            d.stencilCompareFunction = compare
            d.depthStencilPassOperation = pass
            return d
        }
        let gm = MTLDepthStencilDescriptor()
        gm.depthCompareFunction = .always
        gm.frontFaceStencil = stencil(.always, .replace); gm.backFaceStencil = stencil(.always, .replace)
        ghostMask = device.makeDepthStencilState(descriptor: gm)
        let gr = MTLDepthStencilDescriptor()
        gr.depthCompareFunction = .greater
        gr.frontFaceStencil = stencil(.notEqual, .keep); gr.backFaceStencil = stencil(.notEqual, .keep)
        ghostRim = device.makeDepthStencilState(descriptor: gr)
        let gs = MTLDepthStencilDescriptor()
        gs.depthCompareFunction = .less
        gs.isDepthWriteEnabled = true
        gs.frontFaceStencil = stencil(.always, .replace); gs.backFaceStencil = stencil(.always, .replace)
        ghostStamp = device.makeDepthStencilState(descriptor: gs)
        let da = MTLDepthStencilDescriptor()
        da.depthCompareFunction = .always
        depthOff = device.makeDepthStencilState(descriptor: da)
    }

    private func projection(aspect: Float) -> simd_float4x4 {
        if let c = camera {
            // three's orthographic camera, in Metal's depth range.
            let hw = c.halfHeight * aspect, d = c.far - c.near
            return simd_float4x4(columns: (SIMD4(1 / hw, 0, 0, 0), SIMD4(0, 1 / c.halfHeight, 0, 0),
                                           SIMD4(0, 0, -1 / d, 0), SIMD4(0, 0, -c.near / d, 1)))
        }
        let h = view
        var proj = metalProjection(h.camera!.projection)
        // The station was taken at its viewport; keep its height and refit x to this aspect.
        let vp = h.viewport ?? [852, 393]
        let bakeAspect = Float(vp[0] / vp[1])
        proj.columns.0.x *= bakeAspect / aspect
        return proj
    }

    private func frameUniforms(aspect: Float) -> FrameU {
        let h = view
        let sun = h.sun!
        let look = h.look
        var f = FrameU()
        f.view = camera?.view ?? mat4(h.camera!.view)
        f.viewProj = projection(aspect: aspect) * f.view
        f.shadowVP = metalProjection(sun.shadowProjection) * mat4(sun.shadowView)
        f.sunDir = SIMD4(simd_normalize(SIMD3(sun.direction[0], sun.direction[1], sun.direction[2])), 0)
        f.sunColor = v4(sun.color)
        f.hemiSky = v4(h.hemi?.sky)
        f.hemiGround = v4(h.hemi?.ground)
        let sh = look?.shadow
        f.shadowColor = v4(sh?.color, sh?.tint ?? 0)
        f.shadowParams = SIMD4(settings.shadows ? 1 : 0, 1 / Float(mapSize), sh?.bias ?? -0.0002, sh?.normalBias ?? 0.045)
        f.haze = v4(look?.haze?.color, look?.haze?.near ?? 1e6)
        f.haze2 = SIMD4(look?.haze?.far ?? 2e6, sh?.knee ?? 0.45, 0, 0)
        f.skyTop = v4(look?.sky?.top, look?.sky?.exponent ?? 1)
        f.skyBottom = v4(look?.sky?.bottom)
        f.grade = v4(look?.grade?.uniform)
        // The camera's own +Z in the world: the inverse view's third column.
        let inv = f.view.inverse
        f.cameraBack = SIMD4(simd_normalize(SIMD3(inv.columns.2.x, inv.columns.2.y, inv.columns.2.z)), 0)
        f.camPos = SIMD4(inv.columns.3.x, inv.columns.3.y, inv.columns.3.z, 1)
        if let e = look?.edgeFog {
            f.edgeFog = v4(e.uniform)
            if let t = edgeFogTime { f.edgeFog.w = t }
            f.edgeFogSun = v4(e.sun)
            f.edgeFlags = SIMD4(1, e.shade ? 1 : 0, e.cost ? 1 : 0, 0)
            func c(_ k: String, _ i: Int = 0) -> Float { e.consts[k].map { i < $0.v.count ? $0.v[i] : 0 } ?? 0 }
            f.fogA = SIMD4(c("FOG_HALF_X"), c("FOG_HALF_Z"), c("FOG_RADIUS"), c("FOG_START"))
            f.fogB = SIMD4(c("FOG_END"), c("FOG_BILLOW"), c("FOG_SLOPE"), c("FOG_WARP"))
            f.fogC = SIMD4(c("FOG_WARP_SPEED"), c("FOG_LIGHT_STEP"), c("FOG_LIGHT_GAIN"), c("FOG_RIM_LIT"))
            f.fogD = SIMD4(c("FOG_SHADE_IN"), c("FLOOR_Y"), c("FOG_BODY", 0), c("FOG_BODY", 1))
            f.fogDrift = SIMD4(c("FOG_DRIFT", 0), c("FOG_DRIFT", 1), c("FOG_DRIFT_FINE", 0), c("FOG_DRIFT_FINE", 1))
            f.fogShadeLit = v4(e.consts["FOG_SHADE_LIT"]?.v)
            f.fogShadeDark = v4(e.consts["FOG_SHADE_DARK"]?.v)
            f.fogCool = v4(e.consts["FOG_REGION_COOL"]?.v)
            f.fogWarm = v4(e.consts["FOG_REGION_WARM"]?.v)
        }
        if let l = weather?.look { applyLook(l, to: &f) }
        if let garage { light(garage, sun, to: &f) }
        let live = pointLights.filter { simd_reduce_max($0.color) > 0 }.prefix(PointLight.MAX)
        f.lights.x = Float(live.count)
        withUnsafeMutableBytes(of: &f.lightPos) { pos in
            withUnsafeMutableBytes(of: &f.lightCol) { col in
                for (i, l) in live.enumerated() {
                    pos.storeBytes(of: SIMD4(l.position, l.distance), toByteOffset: i * 16, as: SIMD4<Float>.self)
                    col.storeBytes(of: SIMD4(l.color, l.decay), toByteOffset: i * 16, as: SIMD4<Float>.self)
                }
            }
        }
        let st = shared
        withUnsafeMutableBytes(of: &f.lfade) { b in
            for (i, s) in st.ltrainFade.prefix(8).enumerated() { b.storeBytes(of: SIMD4(s, 0), toByteOffset: i * 16, as: SIMD4<Float>.self) }
        }
        f.lcoast = st.ltrainCoast
        f.lradius = st.ltrainRadius
        withUnsafeMutableBytes(of: &f.sway) { b in
            for (i, s) in st.sway.prefix(4).enumerated() { b.storeBytes(of: s, toByteOffset: i * 16, as: SIMD4<Float>.self) }
        }
        withUnsafeMutableBytes(of: &f.swayDir) { b in
            for (i, s) in st.swayDir.prefix(4).enumerated() { b.storeBytes(of: SIMD4(s.x, s.y, 0, 0), toByteOffset: i * 16, as: SIMD4<Float>.self) }
        }
        f.swayT = st.swayT; f.swayK = st.swayK; f.swayC = st.swayC
        // -debug shadow|normal|ndl: one term of the lighting, as grey (a parity aid).
        f.debug.x = ["shadow": 1, "normal": 2, "ndl": 3][UserDefaults.standard.string(forKey: "debug") ?? ""] ?? 0
        return f
    }

    /// The grade's LUT as a 3D texture (half floats: filterable everywhere). A neutral 2³ when the
    /// station has none, so the binding always exists.
    /// The value noise's lattice for `lite` (Shaders.metal `latticeNoise`), exact inside +-128.
    private func makeNoise() -> MTLTexture {
        let n = lite ? 256 : 1
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rg16Unorm, width: n, height: n, mipmapped: false)
        d.usage = .shaderRead
        let t = device.makeTexture(descriptor: d)!
        func fract(_ x: Float) -> Float { x - x.rounded(.down) }
        var px = [UInt16](repeating: 0, count: n * n * 2)
        for j in 0..<n { for i in 0..<n {
            let x = Float(i < 128 ? i : i - 256), y = Float(j < 128 ? j : j - 256)
            let a = fract(sin(x * 127.1 + y * 311.7) * 43758.5453)
            var q = SIMD2(fract(x * 123.34), fract(y * 456.21))
            q += simd_dot(q, q + 45.32)
            px[(j * n + i) * 2] = UInt16(min(65535, a * 65536)); px[(j * n + i) * 2 + 1] = UInt16(min(65535, fract(q.x * q.y) * 65536))
        } }
        t.replace(region: MTLRegionMake2D(0, 0, n, n), mipmapLevel: 0, withBytes: px, bytesPerRow: n * 4)
        return t
    }

    private func makeLut() -> MTLTexture {
        let g = view.look?.grade
        let n = g?.lut != nil ? (g?.size ?? 2) : 2
        let d = MTLTextureDescriptor()
        d.textureType = .type3D
        d.pixelFormat = .rgba16Float
        d.width = n; d.height = n; d.depth = n
        d.usage = .shaderRead
        let t = device.makeTexture(descriptor: d)!
        var half = [Float16](repeating: 1, count: n * n * n * 4)
        if let off = g?.lut {
            let src = station.blob.contents().advanced(by: off).bindMemory(to: Float.self, capacity: n * n * n * 4)
            for i in 0..<(n * n * n * 4) { half[i] = Float16(src[i]) }
        } else {
            for z in 0..<n { for y in 0..<n { for x in 0..<n {
                let i = (x + y * n + z * n * n) * 4
                half[i] = Float16(Float(x) / Float(n - 1)); half[i + 1] = Float16(Float(y) / Float(n - 1)); half[i + 2] = Float16(Float(z) / Float(n - 1))
            } } }
        }
        t.replace(region: MTLRegionMake3D(0, 0, 0, n, n, n), mipmapLevel: 0, slice: 0, withBytes: half,
                  bytesPerRow: n * 8, bytesPerImage: n * n * 8)
        return t
    }

    /// The paint's city (util/gpupaint.js `setGlossCity`): the sightline height field, which is the
    /// same field `setCityOccluders` hands the web's paint, as an R8 texture nz wide and nx tall
    /// (cell (i, j) at row i, column j, as `heights[ci * nz + cj]`), linearly filtered, clamped.
    /// The bytes are the roof over SKYLINE_CEILING, as the web's `DataTexture` packs them. A 1x1
    /// zero (no roofs) where Data/fares.json cannot be read.
    private func makeGlossCity() -> MTLTexture {
        var nx = 1, nz = 1
        var bytes: [UInt8] = [0]
        let ceiling = view.look?.gloss?.ceiling ?? 20.5
        if let url = Bundle.main.url(forResource: "fares", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           let f = root["field"] as? [String: Any], let b64 = f["heights"] as? String, let raw = Data(base64Encoded: b64),
           let fx = f["nx"] as? Int, let fz = f["nz"] as? Int, raw.count >= fx * fz * 4 {
            let h = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
            nx = fx; nz = fz
            bytes = h.prefix(nx * nz).map { UInt8((min(max($0 / ceiling, 0), 1) * 255).rounded()) }
        }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: nz, height: nx, mipmapped: false)
        d.usage = .shaderRead
        let t = device.makeTexture(descriptor: d)!
        t.replace(region: MTLRegionMake2D(0, 0, nz, nx), mipmapLevel: 0, withBytes: bytes, bytesPerRow: nz)
        return t
    }

    /// This frame's paint uniforms: the header's, with the game's sky where it has one (`setGlossSky`
    /// runs with the day: Daylight's `glossTop`/`glossHorizon`) and the sun's luma for the rim share.
    private func glossFrame(_ f: FrameU) -> [SIMD4<Float>]? {
        guard var g = glossLook else { return nil }
        if let l = weather?.look {
            g.top = SIMD4(Float(l.glossTop.r), Float(l.glossTop.g), Float(l.glossTop.b), g.top.w)
            g.horizon = SIMD4(Float(l.glossHorizon.r), Float(l.glossHorizon.g), Float(l.glossHorizon.b), g.horizon.w)
        }
        g.rim.x = max(simd_dot(SIMD3(f.sunColor.x, f.sunColor.y, f.sunColor.z), SIMD3<Float>(0.2126, 0.7152, 0.0722)), 1e-4)
        return g.bytes
    }

    /// The estimator's rings as uv offsets: a world radius over the frustum's span, clamped in texels
    /// of the half-res buffer (game/gpuframe.js `ring`).
    private func aoUniforms(w: Int, h: Int) -> AOU {
        let a = city.header.ao ?? station.header.ao
        let proj = projection(aspect: Float(w) / Float(h))
        let spanX = 2 / proj.columns.0.x, spanY = 2 / proj.columns.1.y
        let halfW = Float((w + 1) / 2), halfH = Float((h + 1) / 2)
        let lo = a?.minTexels ?? 1, hi = a?.maxTexels ?? 6
        func ring(_ r: Float) -> SIMD2<Float> {
            SIMD2(min(max(r / spanX, lo / halfW), hi / halfW), min(max(r / spanY, lo / halfH), hi / halfH))
        }
        let tight = a?.ringTight ?? 0.4, broad = a?.ringBroad ?? 1
        // Off the camera the frame was drawn with: the garage's depth is 124 units deep and the city's 1,399.
        let depthScale = camera.map { $0.far - $0.near } ?? (view.camera!.far ?? 1400) - (view.camera!.near ?? 1)
        let passes = view.look?.passes
        var u = AOU(tight: ring(tight), broad: ring(broad), tightWorld: tight, broadWorld: broad, depthScale: depthScale,
                    strength: passes?.ao == false || Renderer.flagOff("occlusion") ? 0 : (a?.strength ?? 0.45), falloff: a?.falloff ?? 1.15, maxDepthDiff: a?.maxDepthDiff ?? 2)
        if passes?.crt == true, let c = view.look?.crt, c.enabled != false, Renderer.crtOn {
            let k = c.strength
            u.crtA = SIMD4(c.curvature * k, c.scanline * k, c.vignette * k, c.aberration * k)
            u.crtB = SIMD4(c.aperture * k, c.flicker * k, c.time ?? 0, 1)
            let ratio = Float(view.pixelRatio ?? 1)
            u.crtC = SIMD4(Float(h) / ratio, ratio, 0, 0)
        }
        // -rim 0: the rim line off (a look A/B, as the web's ?rim=off).
        if let g = view.look?.gloss, glossLook != nil, g.rimOn, g.rimShape.count >= 4, g.rim.count >= 4,
           !Renderer.flagOff("rim") {
            // game/gpuframe.js `end`: toward the sun in view space, y up (uv runs down); the width
            // in texels of the GLSL's half-res prepass, capped in world units (RIM_MAX_WORLD).
            let f = frameUniforms(aspect: Float(w) / Float(h))
            let toSun = (f.view * f.sunDir)
            let across = (toSun.x * toSun.x + toSun.y * toSun.y).squareRoot()
            // The web's width is in texels of *its* frame, which on a phone is drawn at 1.7 pixels a
            // point (Regular, the web's default); the app's Ultra frame is 3 a point, so the same
            // texel count drew a line 1.76x thinner and the rim all but vanished on the phone. Live,
            // the pen is held at the web phone's width in points (`pointsHigh`); a station keeps the
            // web's texels as captured, for parity.
            var pen = g.rimShape[2] * 2
            // Live, it is then drawn LIVE_RIM_BOLD times the web's (Tyler, 2026-12-18: "double the
            // thickness"; 2026-12-20: thicker again, 2 -> 3), the world cap with it, or the cap
            // (0.5 units, ~11.5 px at 3x play zoom) would take the widening straight back.
            var cap = g.rimMaxWorld
            if let ph = pointsHigh, ph > 0 {
                pen *= (Float(h) / ph) / Renderer.WEB_PHONE_RATIO * Renderer.LIVE_RIM_BOLD
                cap *= Renderer.LIVE_RIM_BOLD
            }
            let texels = min(pen, cap * Float(w) / spanX)
            if across > 1e-3 { u.rimSteps.x = toSun.x / across * texels / Float(w); u.rimSteps.y = -toSun.y / across * texels / Float(h) }
            u.rimSteps.w = -texels / Float(h)
            u.rimSun = SIMD4(f.sunColor.x, f.sunColor.y, f.sunColor.z, 1)
            u.rimTint = v4(g.rim)
            u.rimShape = v4(g.rimShape)
            var top = v4(g.top)
            if let l = weather?.look { top = SIMD4(Float(l.glossTop.r), Float(l.glossTop.g), Float(l.glossTop.b), 0) }
            u.rimSky = top
        }
        return u
    }

    private func ensureTargets(w: Int, h: Int, outW: Int, outH: Int) {
        guard targetSize != (w, h) || (settings.metalFX && (upscaled?.width != outW || upscaled?.height != outH)) else { return }
        targetSize = (w, h)
        let dd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.depthFormat, width: w, height: h, mipmapped: false)
        if settings.msaa > 1 {
            // The samples live and die on tile memory: resolved at the end of the pass, never stored.
            let cd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
            for t in [dd, cd] {
                t.textureType = .type2DMultisample
                t.sampleCount = settings.msaa
                t.usage = .renderTarget
                #if targetEnvironment(simulator) || os(macOS)
                t.storageMode = .private
                #else
                t.storageMode = .memoryless
                #endif
            }
            msaaColor = device.makeTexture(descriptor: cd)
        } else if settings.ao {
            // The estimator reads the frame's own depth, so it has to be kept.
            dd.usage = [.renderTarget, .shaderRead]
            dd.storageMode = .private
        } else {
            dd.usage = .renderTarget
            #if targetEnvironment(simulator)
            dd.storageMode = .private
            #else
            dd.storageMode = .memoryless
            #endif
        }
        depthTex = device.makeTexture(descriptor: dd)
        if settings.ao {
            func tex(_ f: MTLPixelFormat, _ tw: Int, _ th: Int) -> MTLTexture {
                let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: f, width: tw, height: th, mipmapped: false)
                t.usage = [.renderTarget, .shaderRead]
                t.storageMode = .private
                return device.makeTexture(descriptor: t)!
            }
            frameTex = tex(Renderer.colorFormat, w, h)
            shareTex = tex(Renderer.shareFormat, w, h)
            aoTex = tex(.r8Unorm, (w + 1) / 2, (h + 1) / 2)
            if glow {
                // three's RenderTarget sizes: half rounded, then each level half the last, floored.
                let hw = max(1, Int((Double(w) / 2).rounded())), hh = max(1, Int((Double(h) / 2).rounded()))
                glowTex = tex(.rgba8Unorm, w, h)
                glowHalf = tex(.rgba16Float, hw, hh)
                glowChain = (1...3).map { tex(.rgba16Float, max(1, hw >> $0), max(1, hh >> $0)) }
            }
        }
        guard settings.metalFX else { return }
        #if canImport(MetalFX) && !os(tvOS)  // tvOS has MetalFX only from 27.1 (the TV target is 17); the TV draws 1080p native (TV_SCALE)
        let sd = MTLFXSpatialScalerDescriptor()
        sd.inputWidth = w; sd.inputHeight = h
        sd.outputWidth = outW; sd.outputHeight = outH
        sd.colorTextureFormat = Renderer.colorFormat
        sd.outputTextureFormat = Renderer.colorFormat
        sd.colorProcessingMode = .perceptual
        scaler = sd.makeSpatialScaler(device: device)
        guard let scaler else { print("[spike] MetalFX spatial scaler unavailable"); return }
        let cd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
        cd.usage = MTLTextureUsage([.renderTarget, .shaderRead]).union(scaler.colorTextureUsage)
        cd.storageMode = .private
        lowColor = device.makeTexture(descriptor: cd)
        let od = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: outW, height: outH, mipmapped: false)
        od.usage = scaler.outputTextureUsage
        od.storageMode = .private
        upscaled = device.makeTexture(descriptor: od)
        print("[spike] MetalFX \(w)x\(h) -> \(outW)x\(outH)")
        #endif
    }

    /// The casters in one shadow map. `whole`: a map that is kept has to hold what the view does not see yet.
    private func encodeShadows(_ cb: MTLCommandBuffer, _ frame: FrameU, _ casters: [(Item, DrawU)], into map: MTLTexture, whole: Bool) {
        var f = frame
        let rp = MTLRenderPassDescriptor()
        rp.depthAttachment.texture = map
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = .store
        rp.depthAttachment.clearDepth = 1
        let e = cb.makeRenderCommandEncoder(descriptor: rp)!
        e.label = whole ? "shadow, kept" : "shadow"
        e.setRenderPipelineState(shadowPipe)
        e.setDepthStencilState(depthWrite)
        e.setFrontFacing(.counterClockwise)
        e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
        // Faces by the material's shadow side, as three draws them: a prop material puts its back
        // faces in (util/gpumaterial.js webglShadowSide); the bias is the light's, in the receiver.
        // A fading opaque mesh keeps its shadow (three draws a transparent caster's too), so the
        // ones moved to the blended pass are in here as well.
        let sun = SIMD3(f.sunDir.x, f.sunDir.y, f.sunDir.z)
        for (it, uu) in casters {
            let side = shadowSide(it)
            let runs = whole ? nil : visible(it, uu, f.viewProj, sun: sun, .shadow, back: sun, side: side)
            if let runs, runs.runs.isEmpty { continue }
            let some = whole ? nil : bodies(it, uu, f.viewProj, sun: sun)
            if let some, some.isEmpty { continue }
            if tricount { _ = count(whole ? "shadow kept" : "shadow", it, runs, some) }
            e.setCullMode(side == 2 ? .none : side == 1 ? .front : .back)
            drawOne(e, it, uu, runs, some)
        }
        e.endEncoding()
    }
    private func shadowSide(_ it: Item) -> Int { shadowCullTest ?? it.d.shadowSide ?? it.d.side ?? 0 }

    /// Which casters stand still, whether the kept map must be drawn again, and the movers' map's place. Nil
    /// where the view is so wide that the movers' map would be coarser than the city's: one map then, as before.
    ///
    /// Nothing is listed by hand. Everything starts out still; a draw that is found somewhere else, swaying,
    /// rewritten or filled by the sim is a mover from then on, and so is one that comes and goes, or that first
    /// turns up once the run is under way. A wrong guess costs one more drawing of the map, never a wrong shadow:
    /// the map is drawn again in the very frame a still caster changes.
    private func splitShadows(_ casters: [(Item, DrawU)], _ f: inout FrameU)
        -> (still: [(Item, DrawU)], movers: [(Item, DrawU)], redraw: Bool, vp: simd_float4x4)? {
        // The view's corners on the river bed and at roof height, in the city map's -1...1. A shadow lies at its
        // caster's own place in the sun's view, so a map round every receiver holds every caster that matters.
        let inv = f.viewProj.inverse
        var lo = SIMD2<Float>(repeating: .infinity), hi = -lo
        for x in [Float(-1), 1] { for y in [Float(-1), 1] {
            let a = inv * SIMD4(x, y, 0, 1), b = inv * SIMD4(x, y, 1, 1)
            for h in [Float(-4), 30] {
                guard abs(b.y - a.y) > 1e-4 else { return nil }
                let q = f.shadowVP * SIMD4(simd_mix(SIMD3(a.x, a.y, a.z), SIMD3(b.x, b.y, b.z), SIMD3(repeating: (h - a.y) / (b.y - a.y))), 1)
                lo = simd_min(lo, SIMD2(q.x, q.y)); hi = simd_max(hi, SIMD2(q.x, q.y))
            }
        } }
        let unit = simd_length(SIMD3(f.shadowVP.columns.0.x, f.shadowVP.columns.1.x, f.shadowVP.columns.2.x))   // -1...1 to a world unit
        // Its size goes up in steps and its middle by whole texels, or every mover's edge would crawl as the view pans.
        let rung = 4 * unit
        let half = ((max(hi.x - lo.x, hi.y - lo.y) / 2 + 2 * unit) / rung).rounded(.up) * rung
        guard half <= Float(Renderer.MOVERS_SIZE) / Float(mapSize) else { return nil }
        let texel = 2 * half / Float(Renderer.MOVERS_SIZE)
        let mid = ((lo + hi) / 2 / texel).rounded(.toNearestOrEven) * texel
        if moversMap == nil {
            let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: Renderer.MOVERS_SIZE, height: Renderer.MOVERS_SIZE, mipmapped: false)
            d.usage = [.renderTarget, .shaderRead]
            d.storageMode = .private
            moversMap = device.makeTexture(descriptor: d)
            moversMap?.label = "movers' shadows"
            print(String(format: "[native] movers' shadow map: %.3f units a texel, the city's %.3f", texel / unit, 2 / Float(mapSize) / unit))
        }
        guard moversMap != nil else { return nil }
        f.movers = SIMD4(1 / half, 1 / half, -mid.x / half, -mid.y / half)
        var place = matrix_identity_float4x4
        place.columns.0.x = 1 / half; place.columns.1.y = 1 / half
        place.columns.3.x = -mid.x / half; place.columns.3.y = -mid.y / half

        shadowFrames += 1
        let settling = shadowFrames < 120
        var still: [(Item, DrawU)] = [], movers: [(Item, DrawU)] = [], now: [Int: Still] = [:]
        for (it, u) in casters {
            let k = it.order
            if moves.contains(k) { movers.append((it, u)); continue }
            let s = Still(world: u.world, side: shadowSide(it))
            // `now[k]`: two nodes drawing one mesh cannot be told apart by its number.
            if it.dynamic != nil || it.geo != nil || patched[it.d.name] != nil || u.flags & Renderer.SWAY != 0 || now[k] != nil
                || (kept[k].map { $0 != s } ?? false) || (kept[k] == nil && !settling && comings[k] == nil) {
                moves.insert(k)
                if let i = still.firstIndex(where: { $0.0.order == k }) { movers.append(still.remove(at: i)); now[k] = nil }
                movers.append((it, u)); continue
            }
            if kept[k] == nil {
                comings[k, default: 0] += 1
                if comings[k]! > 4 { moves.insert(k); movers.append((it, u)); continue }
            }
            now[k] = s
            still.append((it, u))
        }
        let redraw = keptVP != f.shadowVP || now != kept
        // Said once the first seconds' guesses are over: a redraw costs that frame what every frame used to.
        if redraw && !settling { print("[shadow] city drawn again at frame \(shadowFrames): \(now.count) still, \(movers.count) movers") }
        else if shadowFrames == 120 { print("[shadow] city drawn \(keptDraws) times in 120 frames: \(now.count) still, \(movers.count) movers") }
        kept = now; keptVP = f.shadowVP
        return (still, movers, redraw, place * f.shadowVP)
    }

    /// Encodes the shadow pass and the main pass into `cb`, drawing into `target` — directly, or
    /// through the AO frame target and its composite, or through MetalFX and a blit.
    /// Copies this frame's vehicle instances into the slot's buffers (packed float3 colours, as the
    /// bake's are).
    /// Meshes the game rewrites each frame, by their node's name (`DynamicGeometry`).
    var geometries: [String: DynamicGeometry] = [:]
    private var patched: [String: Int] = [:]
    /// A baked mesh whose positions the game rewrites in place, by its draw's name (the garage's
    /// door curtain, city/garage.js `setDoor`): written into the shared blob when `version` moves.
    /// Same vertex count and order as the bake; normals, colours and indices stay the bake's.
    func patchPositions(_ name: String, _ positions: [Float], version: Int) {
        if patched[name] == version { return }
        patched[name] = version
        for it in draws + Array(kitItems.values) where it.d.name == name {
            let n = min(positions.count, it.g.vertices * 3)
            positions.withUnsafeBytes { it.blob.contents().advanced(by: it.g.position).copyMemory(from: $0.baseAddress!, byteCount: n * 4) }
        }
    }
    /// The positions a baked draw was baked with (the first draw of that name), or nil.
    func bakedPositions(_ name: String) -> [Float]? {
        guard let it = (draws + Array(kitItems.values)).first(where: { $0.d.name == name }) else { return nil }
        let n = it.g.vertices * 3
        let p = it.blob.contents().advanced(by: it.g.position).bindMemory(to: Float.self, capacity: n)
        return Array(UnsafeBufferPointer(start: p, count: n))
    }
    /// The same for a baked mesh's vertex colours (the taxi's chameleon paint, Game/TaxiParts.swift).
    func patchColors(_ name: String, _ colors: [Float], version: Int) {
        let key = "color:" + name
        if patched[key] == version { return }
        patched[key] = version
        for it in draws + Array(kitItems.values) where it.d.name == name {
            let n = min(colors.count, it.g.vertices * 3)
            colors.withUnsafeBytes { it.blob.contents().advanced(by: it.g.color).copyMemory(from: $0.baseAddress!, byteCount: n * 4) }
        }
    }
    /// The same for its normals, with a rewritten shape (the boxing glove's coil, Game/PartsMesh.swift).
    func patchNormals(_ name: String, _ normals: [Float], version: Int) {
        let key = "normal:" + name
        if patched[key] == version { return }
        patched[key] = version
        for it in draws + Array(kitItems.values) where it.d.name == name {
            let n = min(normals.count, it.g.vertices * 3)
            normals.withUnsafeBytes { it.blob.contents().advanced(by: it.g.normal).copyMemory(from: $0.baseAddress!, byteCount: n * 4) }
        }
    }
    /// A baked draw's positions, normals and colours as they stand (the first draw of that name), or nil.
    func bakedMesh(_ name: String) -> BakedMesh? {
        guard let it = (draws + Array(kitItems.values)).first(where: { $0.d.name == name }) else { return nil }
        let n = it.g.vertices * 3
        func read(_ at: Int) -> [Float] {
            Array(UnsafeBufferPointer(start: it.blob.contents().advanced(by: at).bindMemory(to: Float.self, capacity: n), count: n))
        }
        return BakedMesh(positions: read(it.g.position), normals: read(it.g.normal), colors: read(it.g.color))
    }
    /// The same of one node's own mesh; nil for one with no paint of its own.
    func bakedMesh(_ node: KitNode) -> BakedMesh? {
        guard let k = node.draw, let it = kitItems[k], it.d.vertexColors == true, it.d.instanced != true else { return nil }
        let n = it.g.vertices * 3
        func read(_ at: Int) -> [Float] {
            Array(UnsafeBufferPointer(start: it.blob.contents().advanced(by: at).bindMemory(to: Float.self, capacity: n), count: n))
        }
        return BakedMesh(positions: read(it.g.position), normals: read(it.g.normal), colors: read(it.g.color))
    }
    private struct GeoSlot { var buffer: MTLBuffer; var vertices = 0; var indices = 0; var nrm = 0, col = 0, alpha = 0, index = 0; var hasAlpha = false }
    private var geoBuffers: [String: [GeoSlot?]] = [:]
    private var geoNow: [String: GeoSlot] = [:]

    private static let MARKS: Set<String> = ["skid-marks", "wet-tracks", "turf-tracks"]

    private func uploadGeometries() {
        geoNow.removeAll(keepingCapacity: true)
        for (name, g) in geometries {
            let nv = g.positions.count / 3
            // The tyre marks' pools without the marks that have faded out: blended at alpha 0, they draw
            // nothing (11,520 triangles a pool), and with none left there is no draw.
            var live = g.indices
            if lite && cull && Renderer.MARKS.contains(name) {
                live.removeAll(keepingCapacity: true)
                for at in stride(from: 0, to: g.indices.count - 2, by: 3)
                where g.alphas[Int(g.indices[at])] > 0 || g.alphas[Int(g.indices[at + 1])] > 0 || g.alphas[Int(g.indices[at + 2])] > 0 {
                    live.append(g.indices[at]); live.append(g.indices[at + 1]); live.append(g.indices[at + 2])
                }
                if live.isEmpty { continue }
            }
            let ni = g.indices.isEmpty ? nv : live.count
            if nv == 0 || ni == 0 { continue }
            let need = nv * 40 + ni * 4
            var ring = geoBuffers[name] ?? [nil, nil, nil]
            var slot = ring[frameSlot]
            if slot == nil || slot!.buffer.length < need {
                slot = GeoSlot(buffer: device.makeBuffer(length: max(need * 2, 4096), options: .storageModeShared)!)
            }
            var s = slot!
            s.vertices = nv; s.indices = ni
            s.nrm = nv * 12; s.col = nv * 24; s.alpha = nv * 36; s.index = nv * 40
            let p = s.buffer.contents()
            g.positions.withUnsafeBytes { p.copyMemory(from: $0.baseAddress!, byteCount: nv * 12) }
            let f = p.bindMemory(to: Float.self, capacity: nv * 10)
            if g.normals.count >= nv * 3 { g.normals.withUnsafeBytes { (p + s.nrm).copyMemory(from: $0.baseAddress!, byteCount: nv * 12) } }
            else { for v in 0..<nv { f[nv * 3 + v * 3] = 0; f[nv * 3 + v * 3 + 1] = 1; f[nv * 3 + v * 3 + 2] = 0 } }
            if g.colors.count >= nv * 3 { g.colors.withUnsafeBytes { (p + s.col).copyMemory(from: $0.baseAddress!, byteCount: nv * 12) } }
            else { for k in 0..<(nv * 3) { f[nv * 6 + k] = 1 } }
            s.hasAlpha = g.alphas.count >= nv
            if s.hasAlpha { g.alphas.withUnsafeBytes { (p + s.alpha).copyMemory(from: $0.baseAddress!, byteCount: nv * 4) } }
            let ix = (p + s.index).bindMemory(to: UInt32.self, capacity: ni)
            if g.indices.isEmpty { for k in 0..<ni { ix[k] = UInt32(k) } }
            else { live.withUnsafeBytes { (p + s.index).copyMemory(from: $0.baseAddress!, byteCount: ni * 4) } }
            ring[frameSlot] = s
            geoBuffers[name] = ring
            geoNow[name] = s
        }
    }

    /// A pool parks what it is not using at scale 0 (the spray, the dust, the blast's puffs), and the
    /// GPU still ran every vertex of it: 28k triangles of the 160k in view on a dry street. The ones
    /// with a size keep their order.
    private static func dropEmpty(_ set: inout InstanceSet) {
        let n = min(set.count, set.matrices.count / 16)
        let colors = set.colors.count >= n * 3, alphas = set.alphas.count >= n
        var keep: [Int] = []
        keep.reserveCapacity(n)
        set.matrices.withUnsafeBufferPointer { m in
            for i in 0..<n {
                let b = i * 16
                if m[b] != 0 || m[b + 1] != 0 || m[b + 2] != 0 || m[b + 4] != 0 || m[b + 5] != 0 || m[b + 6] != 0
                    || m[b + 8] != 0 || m[b + 9] != 0 || m[b + 10] != 0 { keep.append(i) }
            }
        }
        if keep.count == n { return }
        for (to, from) in keep.enumerated() where to != from {
            for k in 0..<16 { set.matrices[to * 16 + k] = set.matrices[from * 16 + k] }
            if colors { for k in 0..<3 { set.colors[to * 3 + k] = set.colors[from * 3 + k] } }
            if alphas { set.alphas[to] = set.alphas[from] }
        }
        set.count = keep.count
    }

    private func uploadInstances() {
        frameSlot = (frameSlot + 1) % 3
        for (name, rings) in dynBuffers {
            guard var set = instances[name] else { dynCounts[name] = nil; continue }
            if inkPipe != nil, ComicInk.look != nil, let cab = instances["carPoliceCab"],
               let per = InkClass.perCar(name, wheels: max(1, (instances["carWheels"]?.count ?? 0) / max(1, cab.count))) {
                InkClass.stamp(&set, per: per, cab: cab)
            }
            // Past its buffer (the photographers' cars, in slots beyond the traffic's own) a pool has to be
            // packed whatever the cull says, or the live cars at its end are the ones cut off.
            if lite && cull || set.count > (dynCapacity[name] ?? 0) { Renderer.dropEmpty(&set) }
            let n = min(set.count, dynCapacity[name] ?? 0, set.matrices.count / 16)
            dynCounts[name] = n
            if n == 0 { continue }
            let b = rings[frameSlot]
            dynAlpha[name] = set.alphas.count >= n
            if dynAlpha[name] == true { set.alphas.withUnsafeBytes { b.alphas.contents().advanced(by: dynAlphaAt[name] ?? 0).copyMemory(from: $0.baseAddress!, byteCount: n * 4) } }
            set.matrices.withUnsafeBytes { b.matrices.contents().copyMemory(from: $0.baseAddress!, byteCount: min($0.count, n * 64)) }
            let colors = set.colors.count >= n * 3 ? set.colors : set.colors + [Float](repeating: 1, count: n * 3 - set.colors.count)
            colors.withUnsafeBytes { b.colors.contents().copyMemory(from: $0.baseAddress!, byteCount: n * 12) }
            dynCounts[name] = n
        }
    }

    func encode(_ last: MTLCommandBuffer, target: MTLTexture, renderW: Int, renderH: Int) {
        // -passtime 1: each pass in a command buffer of its own, waited for before the next is sent.
        var cb = passTime.on ? queue.makeCommandBuffer()! : last
        let began = CACurrentMediaTime()
        var waited = 0.0
        func passDone(_ name: String) {
            guard passTime.on else { return }
            cb.commit()
            let t = CACurrentMediaTime()
            cb.waitUntilCompleted()
            waited += CACurrentMediaTime() - t
            passTime.add(name, (cb.gpuEndTime - cb.gpuStartTime) * 1000)
            cb = queue.makeCommandBuffer()!
        }
        defer {
            if passTime.on { cb.commit(); passTime.add("cpu encode", (CACurrentMediaTime() - began - waited) * 1000); passTime.note = "\(sent / 1000)k of \(whole / 1000)k triangles, mirror \(mirrorSent / 1000)k"; passTime.frame() }
        }
        sent = 0; whole = 0; mirrorSent = 0; tally = [:]
        ensureTargets(w: renderW, h: renderH, outW: target.width, outH: target.height)
        uploadInstances()
        uploadGeometries()
        var f = frameUniforms(aspect: Float(renderW) / Float(renderH))
        gather(f.viewProj)
        // The weather's block and maps for this frame (nil off, or before the game has handed any).
        let inputs = weatherOn ? weather : nil
        var wu = inputs.map { WeatherUBytes($0.look, paint: $0.paint) }
        var maps: WeatherMaps?
        if let inputs, let layers, wu != nil {
            maps = layers.upload(inputs, slot: frameSlot)
            wu!.view = f.view
            wu!.proj = projection(aspect: Float(renderW) / Float(renderH))
            wu!.screenSize = SIMD4(Float(renderW), Float(renderH), 0, 0)
            wu!.lens.z = Float(renderW) / Float(renderH)
            if let ph = pointsHigh, ph > 0 { wu!.splashB.z = Float(renderH) / ph }
            // Let go of the game's arrays now they are on the GPU, so its next write copies nothing.
            weather!.wetMap = []; weather!.tracks = []; weather!.trail = []
        }

        if settings.shadows {
            let casters = (frameOpaque + frameTransparent).filter { $0.0.castOverride ?? ($0.0.d.cast && !$0.0.d.transparent) }
            let split = lite && shadowKeep && garage == nil ? splitShadows(casters, &f) : nil
            if let split {
                if split.redraw { encodeShadows(cb, f, split.still, into: shadowMap, whole: true); keptDraws += 1 }
                var mf = f
                mf.shadowVP = split.vp
                encodeShadows(cb, mf, split.movers, into: moversMap!, whole: false)
            } else {
                encodeShadows(cb, f, casters, into: shadowMap, whole: false)
                keptVP = nil
            }
            passDone("shadow")
        }

        // The wet ground's mirror (game/rain.js L315-400): the scene reflected in y = 0 at half size.
        var mirrored = false
        if let inputs, inputs.look.mirrorOn, let wuNow = wu, let maps {
            mirrorAge = mirrorAge == .max ? .max : mirrorAge + 1
            if !lite || mirrorAge >= mirrorEvery {
                if !lite || rainCut & RainCut.noMirror == 0 { encodeMirror(cb, f, wuNow, maps, sky: inputs.mirrorSky, w: renderW, h: renderH) }
                if lite { layers?.drawWetTiles(cb, time: wuNow.rainGround.y) }
                mirrorAge = 0
            }
            passDone("mirror")
            mirrored = true
        } else { mirrorAge = .max }
        if lite && rainDry { wu?.rainGround.x = 0 }

        // The sharpen's own pass, where there is no composite to carry it: the frame drawn into a
        // texture of the drawable's size first (game/gpusharpen.js `begin`).
        let sharpenOwn = sharpen > 0 && !settings.ao && !settings.metalFX
        if sharpenOwn && (sharpenSource?.width != renderW || sharpenSource?.height != renderH) {
            let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: renderW, height: renderH, mipmapped: false)
            t.usage = [.renderTarget, .shaderRead]
            t.storageMode = .private
            sharpenSource = device.makeTexture(descriptor: t)
        } else if !sharpenOwn { sharpenSource = nil }
        let colorTarget = settings.ao ? frameTex! : (settings.metalFX && scaler != nil) ? lowColor! : sharpenOwn ? sharpenSource! : target
        let rp = MTLRenderPassDescriptor()
        if settings.msaa > 1, let msaaColor {
            rp.colorAttachments[0].texture = msaaColor
            rp.colorAttachments[0].resolveTexture = colorTarget
            rp.colorAttachments[0].storeAction = .multisampleResolve
        } else {
            rp.colorAttachments[0].texture = colorTarget
            rp.colorAttachments[0].storeAction = .store
        }
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].clearColor = MTLClearColor(red: 0.55, green: 0.75, blue: 0.9, alpha: 1)
        if settings.ao {
            rp.colorAttachments[1].texture = shareTex
            rp.colorAttachments[1].loadAction = .clear
            rp.colorAttachments[1].storeAction = .store
            rp.colorAttachments[1].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
            if glow, let glowTex {
                rp.colorAttachments[2].texture = glowTex
                rp.colorAttachments[2].loadAction = .clear
                rp.colorAttachments[2].storeAction = .store
                rp.colorAttachments[2].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
            }
        }
        rp.depthAttachment.texture = depthTex
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = settings.ao ? .store : .dontCare
        rp.depthAttachment.clearDepth = 1
        rp.stencilAttachment.texture = depthTex
        rp.stencilAttachment.loadAction = .clear
        rp.stencilAttachment.storeAction = .dontCare
        rp.stencilAttachment.clearStencil = 0
        let e = cb.makeRenderCommandEncoder(descriptor: rp)!
        e.setStencilReferenceValue(1)
        e.label = "main"
        e.setFrontFacing(.counterClockwise)
        e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
        e.setFragmentBytes(&f, length: MemoryLayout<FrameU>.stride, index: 0)
        procBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 2) }
        e.setFragmentTexture(shadowMap, index: 0)
        if lite { e.setFragmentTexture(moversMap ?? shadowMap, index: 12) }
        e.setFragmentTexture(lut, index: 1)
        e.setFragmentTexture(roadPaint, index: 4)
        e.setFragmentTexture(noise, index: 9)
        paveBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 3) }
        if let t = waterTime, waterBytes.count > 8 { waterBytes[8].w = t }
        waterBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 4) }
        if weatherOn, let layers {
            bindWeather(e, wu: &wu, maps: maps, mirror: mirrored ? layers.mirror : nil)
        }
        bindGloss(e, f)
        bindBlankMaps(e)
        var current: MTLRenderPipelineState?
        var currentDepth: MTLDepthStencilState?
        for (it, u) in frameOpaque + frameTransparent {
            let side = it.d.side ?? (it.d.doubleSided ? 2 : 0)
            let runs = visible(it, u, f.viewProj, .main, back: SIMD3(f.cameraBack.x, f.cameraBack.y, f.cameraBack.z), side: side)
            let some = bodies(it, u, f.viewProj)
            if passTime.on {
                let n = it.geo == nil ? it.g.indices / 3 * (it.dynamic.flatMap { dynCounts[$0] } ?? max(1, it.d.instances)) : 0
                whole += n; sent += some.map { $0.reduce(0) { $0 + $1.count } * it.g.indices / 3 } ?? runs.map { $0.runs.reduce(0) { $0 + $1.count } / 3 } ?? n
            }
            if let runs, runs.runs.isEmpty { continue }
            if let some, some.isEmpty { continue }
            if tricount { _ = count("main", it, runs, some) }
            var uu = u
            let blended = it.d.transparent || u.flags & Renderer.FADED != 0
            let pipe = try! self.pipe(mask: it.mask, gloss: it.gloss, feats: it.feats | (Item.kills(u) ? 8 : 0), blend: blended, additive: Renderer.additive(it, u), colorWrite: it.d.colorWrite != false, stamp: stamps(it))
            if pipe !== current { e.setRenderPipelineState(pipe); current = pipe }
            // three writes depth from a transparent material too, unless it says not to; a fade
            // switches it off with `transparent`.
            let writes = u.flags & Renderer.FADED != 0 ? false : it.d.depthWrite ?? !it.d.transparent
            let depth: MTLDepthStencilState = it.d.stencil == 2 ? ghostRim
                : it.d.stencil == 1 ? (it.d.colorWrite == false ? ghostMask : ghostStamp)
                : it.d.depthTest == false ? depthOff : writes ? depthWrite : depthRead
            if currentDepth !== depth { e.setDepthStencilState(depth); currentDepth = depth }
            e.setCullMode(side == 2 ? .none : side == 1 ? .front : .back)
            e.setFragmentBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 1)
            if let m = it.map { e.setFragmentTexture(m.texture, index: 2); e.setFragmentSamplerState(m.sampler, index: 0) }
            if let m = it.alphaMap { e.setFragmentTexture(m.texture, index: 3); e.setFragmentSamplerState(m.sampler, index: 1) }
            drawOne(e, it, uu, runs, some)
        }
        if let inputs, let layers, var w = wu, let maps {
            layers.draw(e, wu: &w, look: inputs.look, bolt: inputs.bolt, wet: maps.wet, depth: depthRead, few: lite && fewRain ? frameSlot : nil)
        }
        e.endEncoding()
        passDone("main")

        if settings.ao, let frameTex, let shareTex, let aoTex, let depthTex {
            var a = aoUniforms(w: renderW, h: renderH)
            let ap = MTLRenderPassDescriptor()
            ap.colorAttachments[0].texture = aoTex
            ap.colorAttachments[0].loadAction = .dontCare
            ap.colorAttachments[0].storeAction = .store
            let ae = cb.makeRenderCommandEncoder(descriptor: ap)!
            ae.label = "ao (half)"
            ae.setRenderPipelineState(aoPipe)
            ae.setFragmentBytes(&a, length: MemoryLayout<AOU>.stride, index: 0)
            ae.setFragmentTexture(depthTex, index: 0)
            ae.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            ae.endEncoding()
            passDone("ao")

            if glow, let glowTex, let glowHalf {
                struct GlowU { var texel: SIMD2<Float>; var weight: Float; var pad: Float = 0 }
                let reach = garage?.bloom.reach ?? station.header.look?.glow?.reach ?? 0.55
                func blit(_ pipe: MTLRenderPipelineState, from src: MTLTexture, into dst: MTLTexture, load: MTLLoadAction, label: String) {
                    let gp = MTLRenderPassDescriptor()
                    gp.colorAttachments[0].texture = dst
                    gp.colorAttachments[0].loadAction = load
                    gp.colorAttachments[0].storeAction = .store
                    let ge = cb.makeRenderCommandEncoder(descriptor: gp)!
                    ge.label = label
                    ge.setRenderPipelineState(pipe)
                    var g = GlowU(texel: SIMD2(1 / Float(src.width), 1 / Float(src.height)), weight: reach)
                    ge.setFragmentBytes(&g, length: MemoryLayout<GlowU>.stride, index: 0)
                    ge.setFragmentTexture(src, index: 0)
                    ge.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                    ge.endEncoding()
                }
                blit(glowFirstPipe, from: glowTex, into: glowHalf, load: .dontCare, label: "glow half")
                var last = glowHalf
                for t in glowChain { blit(glowDownPipe, from: last, into: t, load: .dontCare, label: "glow down"); last = t }
                for i in stride(from: glowChain.count - 1, to: 0, by: -1) {
                    blit(glowUpPipe, from: glowChain[i], into: glowChain[i - 1], load: .load, label: "glow up")
                }
                a.glowStrength = garage?.bloom.strength ?? station.header.look?.glow?.strength ?? 0.25
                passDone("bloom")
            }

            // In the garage what stands well behind or in front of the taxi is out of focus, unless it is inked: a
            // line is drawn off the depth, so it would lie sharp over the blur (gpuframe.js, the same).
            let ink = inkPipe == nil ? nil : garage == nil ? ComicInk.look : ComicInk.look?.indoors
            if garage == nil { focus = nil } else if focus == nil { focus = focusPipes.map { GarageFocus(device: device, pipes: $0) } }
            let shown = ink != nil ? frameTex : garage.flatMap { focus?.encode(cb, frame: frameTex, depth: depthTex, shot: $0) } ?? frameTex

            // While the glass is wet the frame ends in a target of the lens's own (main.js L809-817).
            let lens = inputs?.look.lensOn == true && lensShown && wu != nil ? layers : nil
            let finished = lens?.ensureLensSource(w: target.width, h: target.height, color: Renderer.colorFormat) ?? target
            let cp = MTLRenderPassDescriptor()
            cp.colorAttachments[0].texture = finished
            cp.colorAttachments[0].loadAction = .dontCare
            cp.colorAttachments[0].storeAction = .store
            let ce = cb.makeRenderCommandEncoder(descriptor: cp)!
            ce.label = "composite"
            if let ink, let inkPipe {
                let spanX = 2 / projection(aspect: Float(renderW) / Float(renderH)).columns.0.x
                var k = ComicInk.uniforms(ink, w: renderW, h: renderH, points: pointsHigh ?? Float(renderH), spanX: spanX, viewProj: f.viewProj)
                ce.setRenderPipelineState(inkPipe)
                ce.setFragmentBytes(&k, length: MemoryLayout<InkU>.stride, index: 1)
            } else { ce.setRenderPipelineState(compositePipe) }
            a.sharpen = sharpen
            ce.setFragmentBytes(&a, length: MemoryLayout<AOU>.stride, index: 0)
            ce.setFragmentTexture(shown, index: 0)
            ce.setFragmentTexture(shareTex, index: 1)
            ce.setFragmentTexture(aoTex, index: 2)
            ce.setFragmentTexture(glow ? glowChain.first : aoTex, index: 3)
            ce.setFragmentTexture(depthTex, index: 4)
            ce.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            ce.endEncoding()
            if let lens, var w = wu { lens.drawLens(cb, source: finished, target: target, wu: &w) }
            passDone("composite")
        }

        if sharpenOwn, let sharpenSource {
            let sp = MTLRenderPassDescriptor()
            sp.colorAttachments[0].texture = target
            sp.colorAttachments[0].loadAction = .dontCare
            sp.colorAttachments[0].storeAction = .store
            let se = cb.makeRenderCommandEncoder(descriptor: sp)!
            se.label = "sharpen"
            se.setRenderPipelineState(sharpenPipe)
            var amount = sharpen
            se.setFragmentBytes(&amount, length: 4, index: 0)
            se.setFragmentTexture(sharpenSource, index: 0)
            se.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            se.endEncoding()
        }

        #if canImport(MetalFX) && !os(tvOS)  // tvOS has MetalFX only from 27.1 (the TV target is 17); the TV draws 1080p native (TV_SCALE)
        if settings.metalFX, let scaler, let lowColor, let upscaled {
            scaler.colorTexture = lowColor
            scaler.outputTexture = upscaled
            scaler.inputContentWidth = renderW
            scaler.inputContentHeight = renderH
            scaler.encode(commandBuffer: cb)
            let b = cb.makeBlitCommandEncoder()!
            b.copy(from: upscaled, to: target)
            b.endEncoding()
        }
        #endif
    }

    private var frameOpaque: [(Item, DrawU)] = []
    private var frameTransparent: [(Item, DrawU)] = []

    /// This frame's draws: the standing ones, then one for every shown kit node that carries a mesh,
    /// with the node's world matrix and paint. Transparent ones in three's order: by renderOrder,
    /// then back to front by the object's own position, then as they stand in the scene.
    private func gather(_ vp: simd_float4x4) {
        // Another city draws the kit's group of its name in place of these (the game shows that group).
        let vbit = weather?.cityVariant.flatMap { variantBits[$0] } ?? 0
        let sway = shared.swayLive && !swayAnchors.isEmpty
        func swaying(_ it: Item) -> DrawU {
            var u = it.u
            if sway && swayAnchors[it.order] != nil { u.flags |= Renderer.SWAY }
            return u
        }
        frameOpaque = opaque.compactMap { $0.hiddenIn & vbit != 0 ? nil : ($0, swaying($0)) }
        var tr: [(Item, DrawU, Float, Float, Int)] = transparent.filter { $0.hiddenIn & vbit == 0 }.map { it in
            let w = it.u.world.columns.3
            let p = vp * SIMD4(w.x, w.y, w.z, 1)
            return (it, swaying(it), it.d.renderOrder ?? 0, p.z / p.w, it.order)
        }
        if let kit {
            for n in kit.nodes {
                guard let di = n.draw, n.shown, var it = kitItems[di] else { continue }
                if (it.d.matVisible == false && n.shade & Renderer.GLINT == 0) || n.opacity <= 0 { continue }
                if let top = it.d.top, hiddenTops.contains(top) { continue }
                if n.opaque && it.d.transparent { it.d.transparent = false; it.d.depthWrite = nil }
                it.castOverride = n.castShadow
                var u = it.u
                if let name = it.dynamic, let count = dynCounts[name] {
                    // A pool the game is filling: drawn with its own look even where the web's is a
                    // shader effect the bake marked cost-only.
                    if count == 0 { continue }
                    u.flags &= ~UInt32(32)
                    u.flags |= 4 | 8
                    // An opaque pool's per-instance alpha is a dissolve (the cruiser and a crushed
                    // car's shell, faded in the traffic's own pools); a transparent one's a blend.
                    if dynAlpha[name] == true { u.flags |= 16384 | (it.d.transparent ? 0 : Renderer.DISSOLVE) }
                } else if it.d.instanced == true {
                    if it.d.instances == 0 { continue }
                    if it.d.instanceColor == nil { u.flags &= ~UInt32(8) }
                }
                let geoKey = n.geometryKey ?? n.name
                if geometries[geoKey] != nil {
                    guard let g = geoNow[geoKey] else { continue }
                    it.geo = geoKey
                    u.flags &= ~UInt32(32 | 4096 | 32768)
                    if g.hasAlpha { u.flags |= 32768 }
                }
                u.world = n.world
                // The Snow Day's grafted props and fuzz sway as the bake's do (their own anchors), and
                // the holiday bulbs by theirs (per instance).
                if sway && swayAnchors[it.order] != nil { u.flags |= Renderer.SWAY }
                if u.flags & 65536 != 0 { u.tuneA.x = n.fill }
                if n.shade != 0 {
                    u.flags |= n.shade
                    // A shader of the game's own draws its look even where the bake marked the mesh
                    // cost only (the glint: hidden by material at the bake).
                    if n.shade & (Renderer.GLINT | Renderer.EFFECT) != 0 { u.flags &= ~UInt32(32) }
                    u.tuneA = n.params[0]; u.tuneB = n.params[1]; u.lobes = n.params[2]; u.pond = n.params[3]
                }
                // An opaque material's opacity is not its alpha (three pins it to 1 under OPAQUE): what
                // fades one is the node's, the web's alphaHash. The bake can catch a fader mid-fade at
                // 0 (the garbage truck, the fire engine), which drew the whole truck black.
                let base = it.d.transparent ? n.materialOpacity ?? u.color.w : 1
                var rgb = (n.materialColor ?? SIMD3(u.color.x, u.color.y, u.color.z)) * n.tint
                if n.toward.w > 0 { rgb += (SIMD3(n.toward.x, n.toward.y, n.toward.z) - rgb) * n.toward.w }
                u.color = SIMD4(rgb, base * n.opacity)
                let e = SIMD3(u.emissive.x, u.emissive.y, u.emissive.z) * (n.tintsEmissive ? n.tint : SIMD3(repeating: 1)) * n.glow + n.lift
                u.emissive = SIMD4(e, u.emissive.w)
                if let s = n.bloomScale, let b = it.d.bloomBase { u.bloom = b * s }
                u.bloom *= n.bloom
                // An opaque mesh fading: dissolved where the web's material is alphaHash, else moved
                // to the transparent pass, blended and not writing depth, as three does once the
                // fade sets `transparent`.
                var faded = false
                if !it.d.transparent && n.opacity < 1 {
                    if n.dissolve { u.flags |= Renderer.DISSOLVE } else { u.flags |= Renderer.FADED; faded = true }
                }
                if it.d.transparent || faded {
                    let p = vp * SIMD4(n.world.columns.3.x, n.world.columns.3.y, n.world.columns.3.z, 1)
                    tr.append((it, u, n.renderOrder, p.z / p.w, it.order * 4096 + (n.index & 4095)))
                } else {
                    frameOpaque.append((it, u))
                }
            }
        }
        frameTransparent = tr.sorted { a, b in
            if a.2 != b.2 { return a.2 < b.2 }
            if a.3 != b.3 { return a.3 > b.3 }
            return a.4 < b.4
        }.map { ($0.0, $0.1) }
    }

    /// `-checkdraws 1`: every draw's reads held against the buffers they come from, each breach
    /// printed once. The GPU answers one with a page fault, and after a few the system stops taking
    /// the process's work (docs/native.md, "The picture froze and the game went on").
    private static let lit11 = UserDefaults.standard.string(forKey: "lit11")
    private static let oldBind = UserDefaults.standard.bool(forKey: "oldbind")
    /// The vertex slots vs_main and vs_shadow read only under a flag, and the flag.
    private static let guarded: [(slot: Int, reads: UInt32)] = [
        (6, 8), (8, 4096), (9, 16384), (10, 32768 | 65536), (11, 262144 | 524288), (13, SWAY)]
    /// `-tightslots all|<slot>`: each slot this draw's flags leave unread holds the last 16 bytes of a
    /// buffer, with an unmapped page after it: a GPU that loads one ahead of its flag faults at once.
    private static let tightSlots = UserDefaults.standard.string(forKey: "tightslots")
    private lazy var tightBuffer = device.makeBuffer(length: 1 << 18, options: .storageModeShared)!
    /// What an unread slot holds: long enough for any index this draw can put to it. The A10X loads a
    /// slot ahead of the flag that guards it, so a short buffer there is a page fault, and enough of
    /// those stop the picture (docs/native.md, "The picture froze and the game went on").
    private var spare: MTLBuffer?
    private func bindUnread(_ e: MTLRenderCommandEncoder, _ flags: UInt32, count: Int) {
        if let t = Renderer.tightSlots {
            for g in Renderer.guarded where flags & g.reads == 0 && (t == "all" || Int(t) == g.slot) {
                e.setVertexBuffer(tightBuffer, offset: tightBuffer.length - 16, index: g.slot)
            }
            return
        }
        if Renderer.oldBind { return }
        let need = count * 16
        if spare == nil || spare!.length < need {
            spare = device.makeBuffer(length: max(1 << 20, need * 3 / 2), options: .storageModeShared)
            spare?.label = "unread slots"
        }
        for g in Renderer.guarded where flags & g.reads == 0 { e.setVertexBuffer(spare, offset: 0, index: g.slot) }
    }
    private static let checkDraws = UserDefaults.standard.bool(forKey: "checkdraws")
    private var topIndex: [String: Int] = [:]
    private var breaches: Set<String> = []
    private var lastAlphas: (String, MTLBuffer)?
    private func check(_ it: Item, _ u: DrawU, _ runs: Tiles?) {
        func need(_ what: String, _ b: MTLBuffer, _ offset: Int, _ bytes: Int) {
            guard offset + bytes > b.length, breaches.insert("\(it.order) \(what)").inserted else { return }
            print("[breach] \(it.d.name) order \(it.order): \(what) reads \(offset)+\(bytes) of \(b.length) (\(b.label ?? "-")) flags \(u.flags) mask \(it.mask) gloss \(it.gloss)")
        }
        func top(_ key: String, _ b: MTLBuffer, _ at: Int, _ n: Int) -> Int {
            if let t = topIndex[key] { return t }
            let ix = b.contents().advanced(by: at).assumingMemoryBound(to: UInt32.self)
            var t = 0
            for i in 0..<n { t = max(t, Int(ix[i])) }
            topIndex[key] = t
            return t
        }
        if let name = it.geo, let g = geoNow[name] {
            let ix = g.buffer.contents().advanced(by: g.index).assumingMemoryBound(to: UInt32.self)
            var t = 0
            for i in 0..<g.indices { t = max(t, Int(ix[i])) }
            if t >= g.vertices, breaches.insert("\(name) index").inserted { print("[breach] \(name): index \(t) of \(g.vertices) vertices") }
            need("geo indices", g.buffer, g.index, g.indices * 4)
            if it.mask != 0 { need("geo mat", it.blob, 0, (t + 1) * 16) }
            if u.flags & 4 != 0 { need("geo instance", it.blob, 0, 64) }
            if u.flags & 16384 != 0 { need("geo ialpha", it.blob, 0, 4) }
            return
        }
        need("indices", it.blob, it.g.index, it.g.indices * 4)
        let n = top("\(it.order)", it.blob, it.g.index, it.g.indices) + 1
        if n > it.g.vertices, breaches.insert("\(it.order) index").inserted { print("[breach] \(it.d.name): index \(n - 1) of \(it.g.vertices) vertices") }
        need("position", it.blob, it.g.position, n * 12)
        need("normal", it.blob, it.g.normal, n * 12)
        need("color", it.blob, it.g.color, n * 12)
        if u.flags & 4096 != 0 { need("uv", it.blob, it.g.uv ?? 0, n * 8) }
        if it.mask != 0 {
            if let m = it.g.mat { need("mat", it.blob, m, n * 16) }
            else if breaches.insert("\(it.order) mat").inserted { print("[breach] \(it.d.name): mask \(it.mask) and no aMat, so slot 7 keeps the last draw's") }
        }
        if u.flags & (32768 | 65536) != 0 { need("valpha", it.blob, it.g.wall ?? it.g.alpha ?? 0, n * 4) }
        if u.glossK.y > 0.5 { need("finish", it.blob, it.g.finish ?? 0, n * 4) }
        if u.glossK.z > 0.5 { need("pane", it.blob, it.g.pane ?? 0, n * 16) }
        let dyn = it.dynamic.flatMap { k in dynCounts[k].map { (k, $0) } }
        let instances = dyn?.1 ?? max(1, it.d.instances)
        // The same for the slots this draw's flags leave unread, as `-oldbind 1` binds them.
        func early(_ slot: Int, _ b: MTLBuffer?, _ offset: Int, _ bytes: Int) {
            guard let g = Renderer.guarded.first(where: { $0.slot == slot }), u.flags & g.reads == 0, let b,
                  offset + bytes > b.length, breaches.insert("\(it.order) early \(slot)").inserted else { return }
            print("[early] \(it.d.name) order \(it.order) slot \(slot): \(offset)+\(bytes) of \(b.length), \(n) vertices, \(instances) instances")
        }
        let most = max(n, instances)
        if dyn == nil { early(6, it.blob, it.d.instanceColor ?? 0, instances * 12) }
        early(8, it.blob, it.g.uv ?? 0, n * 8)
        early(10, it.blob, it.g.wall ?? it.g.alpha ?? 0, n * 4)
        early(11, it.lit ?? it.blob, 0, most * 16)
        early(13, swayAnchors[it.order] ?? it.blob, 0, most * 8)
        if let dyn { lastAlphas = (dyn.0, dynBuffers[dyn.0]![frameSlot].alphas) }
        else if it.dynamic == nil { lastAlphas = ("its own blob", it.blob) }
        else if let l = lastAlphas {
            early(9, l.1, 0, instances * 4)
            if breaches.insert("\(it.order) left \(l.0)").inserted { print("[left] \(it.d.name): \(instances) instances over the alphas of \(l.0), \(l.1.length) bytes") }
        }
        if u.flags & 4 != 0 || dyn != nil {
            if let dyn {
                let b = dynBuffers[dyn.0]![frameSlot]
                need("matrices", b.matrices, 0, instances * 64); need("colors", b.colors, 0, instances * 12); need("alphas", b.alphas, 0, instances * 4)
            } else {
                need("matrices", it.blob, it.d.instanceMatrix ?? 0, instances * 64)
                if u.flags & 8 != 0 { need("colors", it.blob, it.d.instanceColor ?? 0, instances * 12) }
            }
        }
        if u.flags & Renderer.SWAY != 0 {
            if let a = swayAnchors[it.order] { need("anchors", a, 0, (u.flags & 4 != 0 ? instances : n) * 8) }
            else if breaches.insert("\(it.order) sway").inserted { print("[breach] \(it.d.name): sways with no anchors") }
        }
        if u.flags & (262144 | 524288) != 0 {
            if let l = it.lit { need("lit", l, 0, (u.flags & 524288 != 0 ? instances : n) * 16) }
            else if breaches.insert("\(it.order) lit").inserted { print("[breach] \(it.d.name): a switched light with no anchors") }
        }
        if let t = runs { for r in t.runs { need("tile", t.index, t.offset + r.start * 4, r.count * 4) } }
    }

    private func drawOne(_ e: MTLRenderCommandEncoder, _ it: Item, _ u: DrawU, _ runs: Tiles? = nil, _ some: [Range<Int>]? = nil) {
        let blob = it.blob
        var uu = u
        if Renderer.checkDraws { check(it, u, runs) }
        // `bindUnread` below replaces whichever of these the draw's flags leave unread.
        // `-lit11 none|blank` is the test that cleared this slot of the frozen picture.
        if let lit = it.lit { e.setVertexBuffer(lit, offset: 0, index: 11) }
        else if Renderer.lit11 == nil { e.setVertexBuffer(blob, offset: 0, index: 11) }
        else if Renderer.lit11 == "none" { e.setVertexBuffer(nil, offset: 0, index: 11) }
        // The sway's anchors, or the blob where a draw has none (the shader reads them only under SWAY).
        e.setVertexBuffer(swayAnchors[it.order] ?? blob, offset: 0, index: 13)
        if let name = it.geo, let g = geoNow[name] {
            e.setVertexBuffer(g.buffer, offset: 0, index: 0)
            e.setVertexBuffer(g.buffer, offset: g.nrm, index: 1)
            e.setVertexBuffer(g.buffer, offset: g.col, index: 2)
            uu.glossK.y = 0; uu.glossK.z = 0
            e.setVertexBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 4)
            e.setVertexBuffer(blob, offset: 0, index: 5)
            e.setVertexBuffer(blob, offset: 0, index: 6)
            if it.mask != 0 { e.setVertexBuffer(blob, offset: 0, index: 7) }
            e.setVertexBuffer(blob, offset: 0, index: 8)
            e.setVertexBuffer(blob, offset: 0, index: 9)
            e.setVertexBuffer(g.buffer, offset: g.alpha, index: 10)
            // A rewritten mesh carries no finish: tyre, as a missing attribute reads (glossK.y 0).
            if it.gloss > 0 { e.setVertexBuffer(blob, offset: 0, index: 14) }
            if it.gloss > 1 { e.setVertexBuffer(blob, offset: 0, index: 15) }
            bindUnread(e, uu.flags, count: g.vertices)
            e.drawIndexedPrimitives(type: .triangle, indexCount: g.indices, indexType: .uint32,
                                    indexBuffer: g.buffer, indexBufferOffset: g.index, instanceCount: 1)
            return
        }
        e.setVertexBuffer(blob, offset: it.g.wall ?? it.g.alpha ?? 0, index: 10)
        e.setVertexBuffer(blob, offset: it.g.position, index: 0)
        e.setVertexBuffer(blob, offset: it.g.normal, index: 1)
        e.setVertexBuffer(blob, offset: it.g.color, index: 2)
        e.setVertexBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 4)
        var instanceCount = max(1, it.d.instances)
        if let name = it.dynamic, let count = dynCounts[name] {
            instanceCount = count
            if instanceCount == 0 { return }
            let b = dynBuffers[name]![frameSlot]
            e.setVertexBuffer(b.matrices, offset: 0, index: 5)
            e.setVertexBuffer(b.colors, offset: 0, index: 6)
            e.setVertexBuffer(b.alphas, offset: dynAlphaAt[name] ?? 0, index: 9)
        } else {
            e.setVertexBuffer(blob, offset: it.d.instanceMatrix ?? 0, index: 5)
            e.setVertexBuffer(blob, offset: it.d.instanceColor ?? 0, index: 6)
        }
        if it.mask != 0, let m = it.g.mat { e.setVertexBuffer(blob, offset: m, index: 7) }
        if it.gloss > 0 { e.setVertexBuffer(blob, offset: it.g.finish ?? 0, index: 14) }
        if it.gloss > 1 { e.setVertexBuffer(blob, offset: it.g.pane ?? 0, index: 15) }
        e.setVertexBuffer(blob, offset: it.g.uv ?? 0, index: 8)
        if it.dynamic == nil { e.setVertexBuffer(blob, offset: 0, index: 9) }
        bindUnread(e, uu.flags, count: max(it.g.vertices, instanceCount))
        if let t = runs {
            for r in t.runs {
                e.drawIndexedPrimitives(type: .triangle, indexCount: r.count, indexType: .uint32,
                                        indexBuffer: t.index, indexBufferOffset: t.offset + r.start * 4, instanceCount: 1)
            }
            return
        }
        if let some {
            for r in some {
                e.drawIndexedPrimitives(type: .triangle, indexCount: it.g.indices, indexType: .uint32, indexBuffer: blob,
                                        indexBufferOffset: it.g.index, instanceCount: r.count, baseVertex: 0, baseInstance: r.lowerBound)
            }
            return
        }
        e.drawIndexedPrimitives(type: .triangle, indexCount: it.g.indices, indexType: .uint32,
                                indexBuffer: blob, indexBufferOffset: it.g.index, instanceCount: instanceCount)
    }

    /// The station's own frame size: its viewport in points times the pixel ratio it was taken at.
    var stationPixels: (Int, Int) {
        let vp = view.viewport ?? [852, 393]
        let r = view.pixelRatio ?? 1
        return (Int((vp[0] * r).rounded()), Int((vp[1] * r).rounded()))
    }

    /// `-station`: a path to a station's folder (the simulator reads the Mac's disk), or a bare name
    /// under Documents/stations/ (a phone, after `devicectl device copy to`).
    static func stationURL(_ arg: String?, look: String?) -> URL? {
        guard let arg else { return nil }
        let fm = FileManager.default
        var dir = URL(fileURLWithPath: arg)
        if !arg.hasPrefix("/") {
            dir = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("stations").appendingPathComponent(arg)
        }
        let name = look.map { $0 == "full" ? "station.bin" : "station-\($0).bin" } ?? "station.bin"
        let file = dir.hasDirectoryPath || !arg.hasSuffix(".bin") ? dir.appendingPathComponent(name) : dir
        return fm.fileExists(atPath: file.path) ? file : nil
    }

    // MARK: - Weather (slice 8; the shaders are Render/Weather/, the rest WeatherRender.swift)

    /// Which of the weather's surface hooks a draw wears, by the mesh the web wraps (README.md in
    /// Render/Weather/). The bake has no material keys for these, so they go by name:
    ///  - wet ground (`rain.wetGround`, main.js L1073-1137): the ground, the manholes, the bridges
    ///    (the bake merges each bridge whole, so its rails get wet too) and their joints;
    ///  - wet foliage (`rain.wetFoliage`, L1260): the grass tufts and the canopy's leaf cards (the
    ///    crowns themselves are merged into `props`, which the web leaves dry);
    ///  - snowy (gpumaterial.js L141): every prop material but the water's (gloss paint is
    ///    `PaintNodeMaterial` and stays bare), the bridges' decks as decks;
    ///  - switched lights (citylights.js `litSwitch`): the lit panes, the lamp heads, the depot's
    ///    office windows; and the lamps' pools.
    static func weatherFlags(_ d: SceneFile.Draw, standing: Bool) -> UInt32 {
        var f: UInt32 = 0
        let m = d.material ?? ""
        if standing {
            if d.name == "ground" || d.name == "manholes" || d.name.hasPrefix("bridge-") { f |= 1048576 }
            if d.name.hasPrefix("bridge-") && d.name != "bridge-joints" { f |= 8388608 }
            if d.name == "grass" || d.name == "canopy-fuzz" { f |= 2097152 }
        } else {
            if ["litWindows", "lampHeads", "depotWindows"].contains(d.name) { f |= 262144 }
            if d.name == "lampPools" { f |= 524288 }
            if d.name.hasSuffix("HeadlightCones") || d.name == "taxiHeadlightCone" { f |= 16777216 }
        }
        if m.hasPrefix("Prop") && d.water == nil && d.snow != false { f |= 4194304 }
        return f
    }

    /// `aLitAt` and `aLitXZ` for a switched light: the web's own, from the kit's `litRuns`. A kit
    /// baked before those carries none (tools/rrsc.mjs keeps position, normal, colour, uv and aMat),
    /// and then they are rebuilt from the geometry, as they were at first: a pane is six
    /// vertices (`facadeQuads`) and its anchor its own centre, exactly as citylights.js stamps it; a
    /// lamp head is 36 (a box) and takes the anchor and threshold of the pool nearest it, as the web
    /// gives a head and its pool the same pair. APPROX: the thresholds are the web's ranges
    /// (`LIT_AT.punched`, `LAMP_LIT_AT`) drawn from a hash of the anchor, not its rng's draws, so
    /// which pane lights first differs. That was not harmless: every shop pane drew a threshold in
    /// the punched panes' 0.2..0.92 rather than the shops' 0.08..0.5, and a Snow Day holds the level
    /// at SNOW_DARK (0.42), so the wrong panes stood lit all day.
    private func litAnchors(_ it: Item) -> MTLBuffer {
        // The web's own, where the kit carries them (tools/kit.mjs `litRuns`): exact, so the panes
        // that are on are the web's. The rebuild below is for a kit baked before that.
        let count = it.d.instanced == true ? max(it.d.capacity ?? 0, it.d.instances) : it.g.vertices
        if let runs = station.header.litRuns?[it.d.name] {
            if runs.vertices == (it.d.instanced == true ? it.d.instances : it.g.vertices) {
                var out = [SIMD4<Float>](repeating: SIMD4(2, 0, 0, 0), count: max(count, 1))   // at 2: never on
                for r in runs.runs where r.count == 5 {
                    let start = Int(r[0]), n = Int(r[1])
                    for v in start..<min(start + n, out.count) { out[v] = SIMD4(Float(r[2]), Float(r[3]), Float(r[4]), 0) }
                }
                return device.makeBuffer(bytes: out, length: out.count * 16, options: .storageModeShared)!
            }
            print("[native] lit: \(it.d.name) has \(it.g.vertices) vertices, the kit \(runs.vertices): re-bake")
        }
        func hash(_ x: Float, _ z: Float) -> Float { let v = sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - v.rounded(.down) }
        let blob = it.blob.contents()
        func positions(_ g: SceneFile.Geometry) -> UnsafeBufferPointer<Float> {
            UnsafeBufferPointer(start: blob.advanced(by: g.position).bindMemory(to: Float.self, capacity: g.vertices * 3), count: g.vertices * 3)
        }
        // The pools: one anchor a lamp, its instance's place.
        var pools: [SIMD4<Float>] = []
        if let pi = kitItems.values.first(where: { $0.d.name == "lampPools" }), let m = pi.d.instanceMatrix {
            let mats = pi.blob.contents().advanced(by: m).bindMemory(to: Float.self, capacity: pi.d.instances * 16)
            for i in 0..<pi.d.instances {
                let x = mats[i * 16 + 12], z = mats[i * 16 + 14]
                pools.append(SIMD4(Float(LAMP_LIT_AT.0) + Float(LAMP_LIT_AT.1 - LAMP_LIT_AT.0) * hash(x, z), x, z, 0))
            }
        }
        var out: [SIMD4<Float>] = []
        if it.d.name == "lampPools" {
            out = pools
        } else {
            let p = positions(it.g)
            let n = it.g.vertices
            let group = it.d.name == "lampHeads" ? 36 : 6
            out.reserveCapacity(n)
            var v = 0
            while v < n {
                let k = min(group, n - v)
                var cx: Float = 0, cz: Float = 0
                for i in v..<(v + k) { cx += p[i * 3]; cz += p[i * 3 + 2] }
                cx /= Float(k); cz /= Float(k)
                var rec = SIMD4<Float>(0.2 + 0.72 * hash(cx, cz), cx, cz, 0)   // LIT_AT.punched
                if group == 36, let near = pools.min(by: { simd_distance_squared(SIMD2($0.y, $0.z), SIMD2(cx, cz)) < simd_distance_squared(SIMD2($1.y, $1.z), SIMD2(cx, cz)) }) {
                    rec = near
                }
                for _ in 0..<k { out.append(rec) }
                v += k
            }
        }
        if out.isEmpty { out = [SIMD4<Float>()] }
        return device.makeBuffer(bytes: out, length: out.count * 16, options: .storageModeShared)!
    }

    /// The garage's lamp and its shadows, no haze and no fog. The shadow map is drawn round the lift alone, at
    /// the city's own depth, which the bias is a share of (geometry/garageroom.js under game/splitshadow.js).
    private func light(_ g: GarageShot, _ sun: SceneFile.Sun, to f: inout FrameU) {
        f.sunDir = SIMD4(g.sun, 0)
        f.sunColor = SIMD4(g.sunColor, 0)
        f.hemiSky = SIMD4(g.sky, f.hemiSky.w)
        f.hemiGround = SIMD4(g.ground, f.hemiGround.w)
        f.haze.w = 1e6
        f.haze2.x = 2e6
        f.edgeFlags = .zero
        let p = sun.shadowProjection                  // OpenGL's: z runs -1...1
        let near = (p[14] + 1) / p[10], far = (p[14] - 1) / p[10]
        let z = simd_normalize(g.sun), x = simd_normalize(simd_cross(SIMD3(0, 1, 0), z)), y = simd_cross(z, x)
        let eye = g.middle + z * (near + far) / 2
        let view = simd_float4x4(columns: (SIMD4(x.x, y.x, z.x, 0), SIMD4(x.y, y.y, z.y, 0), SIMD4(x.z, y.z, z.z, 0),
                                           SIMD4(-simd_dot(x, eye), -simd_dot(y, eye), -simd_dot(z, eye), 1)))
        var ortho = matrix_identity_float4x4
        ortho.columns.0.x = 1 / g.reach
        ortho.columns.1.y = 1 / g.reach
        ortho.columns.2.z = 1 / (near - far)
        ortho.columns.3.z = near / (near - far)       // Metal's: 0...1
        f.shadowVP = ortho * view
    }

    /// The frame's look from the weather (LookState's table says which header field each replaces):
    /// the sun, the hemisphere, the sky, the haze and its band, the fog bank's colour and its sun. On
    /// a fair day every one of these is the bake's own value to the last digit.
    private func applyLook(_ l: LookState, to f: inout FrameU) {
        func c(_ w: WColor, _ a: Float) -> SIMD4<Float> { SIMD4(Float(w.r), Float(w.g), Float(w.b), a) }
        let d = l.sunDirection
        f.sunDir = SIMD4(Float(d.x), Float(d.y), Float(d.z), 0)
        f.sunColor = c(l.sunLight, 0)
        f.hemiSky = c(l.hemiSkyLight, 0)
        f.hemiGround = c(l.hemiGroundLight, 0)
        f.skyTop = c(l.skyTop, f.skyTop.w)
        f.skyBottom = c(l.skyBottom, 0)
        f.haze = c(l.hazeColor, Float(l.hazeNear))
        f.haze2.x = Float(l.hazeFar)
        if f.edgeFlags.x > 0.5 {
            f.edgeFog = c(l.edgeFogColor, f.edgeFog.w)
            f.edgeFogSun = SIMD4(Float(l.edgeFogSun.x), Float(l.edgeFogSun.y), Float(l.edgeFogSun.z), f.edgeFogSun.w)
        }
    }

    /// `fs_main` declares the colour and alpha maps' slots in every pipeline, and only a mesh with a map
    /// binds them: something valid has to be there from the first draw.
    private func bindBlankMaps(_ e: MTLRenderCommandEncoder) {
        if Renderer.oldBind { return }
        for i in 0..<2 {
            e.setFragmentTexture(roadPaint, index: 2 + i)
            e.setFragmentSamplerState(blankSampler, index: i)
        }
    }

    /// The paint's bindings (only the gloss pipelines read them): its uniforms and the city's roofs.
    private func bindGloss(_ e: MTLRenderCommandEncoder, _ f: FrameU) {
        guard let g = glossFrame(f) else { return }
        g.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 6) }
        e.setFragmentTexture(glossCity, index: 8)
    }

    /// Every weather binding a lit pipeline declares, so none is ever missing: the block (or a
    /// neutral one before the game has handed any), the maps, the mirror (or a blank texel).
    private func bindWeather(_ e: MTLRenderCommandEncoder, wu: inout WeatherUBytes?, maps: WeatherMaps?, mirror: MTLTexture?) {
        guard let layers else { return }
        var block = wu ?? WeatherUBytes(LookState())
        e.setVertexBytes(&block, length: MemoryLayout<WeatherUBytes>.stride, index: 12)
        e.setFragmentBytes(&block, length: MemoryLayout<WeatherUBytes>.stride, index: 5)
        e.setVertexBuffer(layers.blankLit, offset: 0, index: 11)
        e.setFragmentTexture(maps?.wet ?? layers.blank, index: 5)
        e.setFragmentTexture(mirror ?? layers.blank, index: 6)
        e.setFragmentTexture(maps?.tracks ?? layers.blank, index: 7)
        e.setFragmentTexture(maps?.trail ?? layers.blank, index: 10)
        if lite {
            e.setFragmentTexture(mirror == nil ? layers.blank : layers.mirrorBlurred ?? layers.blank, index: 13)
            e.setFragmentTexture(mirror == nil ? layers.blank : layers.ripples ?? layers.blank, index: 11)
        }
    }

    /// The mirror (rain.js L437-455): the frame's draws from `Rain.mirrorCamera`, into a target half
    /// the frame's size, cleared to the mood's sky. The sky dome, the lamp pools, the route band and
    /// the seen-through outlines are left out; the wet level is 0 so the mirror has no mirror in it;
    /// the shadow map is this frame's; no AO and no bloom (one attachment).
    private func encodeMirror(_ cb: MTLCommandBuffer, _ f: FrameU, _ wuIn: WeatherUBytes, _ maps: WeatherMaps,
                              sky: SIMD3<Float>, w: Int, h: Int) {
        guard let layers else { return }
        // `lite`: a quarter of the frame each way rather than half (7.6 ms of a wet frame on the A10X);
        // the ripples blur it either way.
        let k = lite ? 2 : 1
        let (tex, depth) = layers.ensureMirror(w: w / k, h: h / k, color: Renderer.colorFormat, depth: Renderer.depthFormat)
        func dbl(_ m: simd_float4x4) -> simd_double4x4 {
            simd_double4x4(columns: (SIMD4<Double>(m.columns.0), SIMD4<Double>(m.columns.1), SIMD4<Double>(m.columns.2), SIMD4<Double>(m.columns.3)))
        }
        func flt(_ m: simd_double4x4) -> simd_float4x4 {
            simd_float4x4(columns: (SIMD4<Float>(m.columns.0), SIMD4<Float>(m.columns.1), SIMD4<Float>(m.columns.2), SIMD4<Float>(m.columns.3)))
        }
        let cam = Rain.mirrorCamera(cameraWorld: dbl(f.view).inverse, projection: dbl(projection(aspect: Float(w) / Float(h))))
        var mf = f
        mf.view = flt(cam.view)
        mf.viewProj = flt(cam.projection * cam.view)
        let back = simd_normalize(SIMD3(cam.world.columns.2.x, cam.world.columns.2.y, cam.world.columns.2.z))
        mf.cameraBack = SIMD4(Float(back.x), Float(back.y), Float(back.z), 0)
        mf.camPos = SIMD4(Float(cam.world.columns.3.x), Float(cam.world.columns.3.y), Float(cam.world.columns.3.z), 1)
        var mwu: WeatherUBytes? = wuIn
        mwu!.rainGround.x = 0
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = tex
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].storeAction = .store
        rp.colorAttachments[0].clearColor = MTLClearColor(red: Double(sky.x), green: Double(sky.y), blue: Double(sky.z), alpha: 1)
        rp.depthAttachment.texture = depth
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = .dontCare
        rp.depthAttachment.clearDepth = 1
        rp.stencilAttachment.texture = depth
        rp.stencilAttachment.loadAction = .clear
        rp.stencilAttachment.storeAction = .dontCare
        guard let e = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        e.label = "mirror"
        e.setFrontFacing(.counterClockwise)
        e.setVertexBytes(&mf, length: MemoryLayout<FrameU>.stride, index: 3)
        e.setFragmentBytes(&mf, length: MemoryLayout<FrameU>.stride, index: 0)
        procBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 2) }
        e.setFragmentTexture(shadowMap, index: 0)
        if lite { e.setFragmentTexture(moversMap ?? shadowMap, index: 12) }
        e.setFragmentTexture(lut, index: 1)
        e.setFragmentTexture(roadPaint, index: 4)
        e.setFragmentTexture(noise, index: 9)
        paveBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 3) }
        waterBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 4) }
        bindWeather(e, wu: &mwu, maps: maps, mirror: nil)
        bindGloss(e, mf)
        bindBlankMaps(e)
        var current: MTLRenderPipelineState?
        var currentDepth: MTLDepthStencilState?
        for (it, u) in frameOpaque + frameTransparent {
            if it.d.stencil != nil || it.d.colorWrite == false { continue }
            // Tyre marks lie flat, facing up: the mirror looks from under the street.
            if lite && faces, let g = it.geo, Renderer.MARKS.contains(g), (it.d.side ?? (it.d.doubleSided ? 2 : 0)) == 0 { continue }
            if u.flags & (32 | 128 | 131072 | 524288) != 0 { continue }
            let side = it.d.side ?? (it.d.doubleSided ? 2 : 0)
            let runs = visible(it, u, mf.viewProj, .mirror, back: SIMD3(mf.cameraBack.x, mf.cameraBack.y, mf.cameraBack.z), side: side)
            if let runs, runs.runs.isEmpty { continue }
            let some = bodies(it, u, mf.viewProj, mirror: true)
            if let some, some.isEmpty { continue }
            if passTime.on || tricount { mirrorSent += count("mirror", it, runs, some) }
            var uu = u
            let blended = it.d.transparent || u.flags & Renderer.FADED != 0
            guard let pipe = try? self.pipe(mask: it.mask, gloss: it.gloss, feats: it.feats, blend: blended, additive: it.d.blending == 2, mrt: false, mirror: true) else { continue }
            if pipe !== current { e.setRenderPipelineState(pipe); current = pipe }
            let writes = u.flags & Renderer.FADED != 0 ? false : it.d.depthWrite ?? !it.d.transparent
            let ds: MTLDepthStencilState = it.d.depthTest == false ? depthOff : writes ? depthWrite : depthRead
            if currentDepth !== ds { e.setDepthStencilState(ds); currentDepth = ds }
            e.setCullMode(side == 2 ? .none : side == 1 ? .front : .back)
            e.setFragmentBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 1)
            if let m = it.map { e.setFragmentTexture(m.texture, index: 2); e.setFragmentSamplerState(m.sampler, index: 0) }
            if let m = it.alphaMap { e.setFragmentTexture(m.texture, index: 3); e.setFragmentSamplerState(m.sampler, index: 1) }
            drawOne(e, it, uu, runs, some)
        }
        e.endEncoding()
    }

    // MARK: - Still (simulator check)

    func writeStill(to path: String, size: (Int, Int)? = nil) {
        let (width, height) = size ?? settings.stillSize ?? stationPixels
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: width, height: height, mipmapped: false)
        td.usage = [.renderTarget, .shaderRead]
        td.storageMode = .private
        let tex = device.makeTexture(descriptor: td)!
        let buf = device.makeBuffer(length: width * height * 4, options: .storageModeShared)!
        let cb = queue.makeCommandBuffer()!
        facedNow = true
        encode(cb, target: tex, renderW: width, renderH: height)
        facedNow = false
        if tricount { printTally() }
        let b = cb.makeBlitCommandEncoder()!
        b.copy(from: tex, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(), sourceSize: MTLSize(width: width, height: height, depth: 1),
               to: buf, destinationOffset: 0, destinationBytesPerRow: width * 4, destinationBytesPerImage: width * height * 4)
        b.endEncoding()
        cb.commit()
        cb.waitUntilCompleted()
        let cs = CGColorSpace(name: CGColorSpace.sRGB)!
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        let ctx = CGContext(data: buf.contents(), width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: cs, bitmapInfo: info.rawValue)!
        #if canImport(UIKit)
        let png = UIImage(cgImage: ctx.makeImage()!).pngData()
        #else
        let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])
        #endif
        try? png!.write(to: URL(fileURLWithPath: path))
        print("[spike] still \(path) \(width)x\(height)" + (cb.error.map { " error \($0)" } ?? ""))
        // -gputime <n>: the same frame encoded n more times, one at a time, and the median of their
        // GPU spans (a cost A/B on the Mac's GPU, with `-gloss 0` and the like, that needs no simulator).
        let n = UserDefaults.standard.integer(forKey: "gputime")
        guard n > 0 else { return }
        var spans: [Double] = []
        for _ in 0..<n {
            let c = queue.makeCommandBuffer()!
            encode(c, target: tex, renderW: width, renderH: height)
            c.commit()
            c.waitUntilCompleted()
            spans.append((c.gpuEndTime - c.gpuStartTime) * 1000)
        }
        spans.sort()
        print(String(format: "[spike] gpu ms median %.3f (p10 %.3f, p90 %.3f, n %d)", spans[n / 2], spans[n / 10], spans[n * 9 / 10], n))
    }

    // MARK: - Run-end still

    /// The run-end card's still (game/polaroid.js `wide`): the next `frame` draws the city into an
    /// offscreen texture of the drawable's size instead of the drawable, copies `crop` (drawable px)
    /// back, and hands `done` a CGImage on the main thread. That frame presents nothing, so the
    /// screen holds the one before it — the iris's hold, where nothing on screen moves. It cannot be
    /// a second encode beside the live one: an encode consumes per-frame state (the weather's maps
    /// are let go once uploaded), and the drawable is `framebufferOnly`, so it cannot be copied from.
    struct StillRequest {
        var crop: CGRect
        /// The image's size: the crop scaled down to what the card shows (RunEndStill).
        var outW: Int
        var outH: Int
        var done: (CGImage?) -> Void
    }
    var stillRequest: StillRequest? = nil
    private var stillTarget: MTLTexture? = nil

    private func captureStill(_ req: StillRequest, layer: CAMetalLayer) {
        let w = Int(layer.drawableSize.width), h = Int(layer.drawableSize.height)
        let cx = max(0, min(w - 1, Int(req.crop.minX))), cy = max(0, min(h - 1, Int(req.crop.minY)))
        let cw = max(1, min(w - cx, Int(req.crop.width))), ch = max(1, min(h - cy, Int(req.crop.height)))
        guard w > 0, h > 0 else { inFlight.signal(); req.done(nil); return }
        if stillTarget == nil || stillTarget!.width != w || stillTarget!.height != h {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead, .shaderWrite]   // shaderWrite: MetalFX's output, when on
            td.storageMode = .private
            stillTarget = device.makeTexture(descriptor: td)
        }
        guard let tex = stillTarget, let buf = device.makeBuffer(length: cw * ch * 4, options: .storageModeShared) else {
            inFlight.signal(); req.done(nil); return
        }
        let cb = commandBuffer()
        let rw = settings.metalFX ? Int((CGFloat(w) * settings.scale / layer.contentsScale).rounded()) : w
        let rh = settings.metalFX ? Int((CGFloat(h) * settings.scale / layer.contentsScale).rounded()) : h
        encode(cb, target: tex, renderW: rw, renderH: rh)
        let b = cb.makeBlitCommandEncoder()!
        b.copy(from: tex, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(x: cx, y: cy, z: 0),
               sourceSize: MTLSize(width: cw, height: ch, depth: 1),
               to: buf, destinationOffset: 0, destinationBytesPerRow: cw * 4, destinationBytesPerImage: cw * ch * 4)
        b.endEncoding()
        let done = req.done
        let ow = max(1, min(req.outW, cw)), oh = max(1, min(req.outH, ch))
        cb.addCompletedHandler { [inFlight, faults] cb in
            faults.note(cb)
            inFlight.signal()
            var image: CGImage? = nil
            if cb.error == nil {
                let cs = CGColorSpace(name: CGColorSpace.sRGB)!
                let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
                // Scaled down to the still's own size here, off the main thread: the crop is up to
                // a third of a 3x screen, and the card never shows it wider than 320pt.
                if let src = CGContext(data: buf.contents(), width: cw, height: ch, bitsPerComponent: 8, bytesPerRow: cw * 4,
                                       space: cs, bitmapInfo: info.rawValue)?.makeImage(),
                   let out = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0,
                                       space: cs, bitmapInfo: info.rawValue) {
                    out.interpolationQuality = .high
                    out.draw(src, in: CGRect(x: 0, y: 0, width: ow, height: oh))
                    image = out.makeImage()
                }
            }
            DispatchQueue.main.async { done(image) }
        }
        cb.commit()
    }

    // MARK: - The reel as a video

    private var filmTarget: MTLTexture? = nil
    private var filmBuffer: MTLBuffer? = nil

    /// One frame of the shared video (UI/ReelShare.swift): the city into a texture of the video's own size
    /// and read back. `done` gets the BGRA rows, `width * 4` bytes each, on Metal's thread, and they are
    /// only good until it returns: the next frame is read into the same memory. Nothing is presented.
    /// False if the frame was not taken, to be asked for again.
    func film(width w: Int, height h: Int, done: @escaping (UnsafeRawPointer?) -> Void) -> Bool {
        recover()
        guard inFlight.wait(timeout: .now() + 0.1) == .success else { faults.waited(); return false }
        if filmTarget == nil || filmTarget!.width != w || filmTarget!.height != h {
            let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
            td.usage = [.renderTarget, .shaderRead, .shaderWrite]
            td.storageMode = .private
            filmTarget = device.makeTexture(descriptor: td)
            filmBuffer = device.makeBuffer(length: w * h * 4, options: .storageModeShared)
        }
        guard let tex = filmTarget, let buf = filmBuffer else { inFlight.signal(); done(nil); return true }
        let cb = commandBuffer()
        encode(cb, target: tex, renderW: w, renderH: h)
        let b = cb.makeBlitCommandEncoder()!
        b.copy(from: tex, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(x: 0, y: 0, z: 0),
               sourceSize: MTLSize(width: w, height: h, depth: 1),
               to: buf, destinationOffset: 0, destinationBytesPerRow: w * 4, destinationBytesPerImage: w * h * 4)
        b.endEncoding()
        cb.addCompletedHandler { [inFlight, faults] cb in
            faults.note(cb)
            done(cb.error == nil ? UnsafeRawPointer(buf.contents()) : nil)
            inFlight.signal()
        }
        cb.commit()
        return true
    }
    /// The video is made: its texture and its eight megabytes go back.
    func filmDone() { filmTarget = nil; filmBuffer = nil }

    // MARK: - Live loop

    private let stats = Stats()
    let faults = FrameFaults()
    private let passTime = PassTime()

    /// After a few frames in a row come back failed the system stops taking the queue's work, and says
    /// so to nobody: every later frame fails too and the picture stands still for good. A new queue is
    /// a clean slate. Every `RETRY` failed frames, so a fault that repeats is retried, not hammered.
    private static let RETRY = 4
    private var renewedAt = 0
    private(set) var renewals = 0
    private func recover() {
        let n = faults.streak
        if n == 0 { renewedAt = 0; return }
        guard n >= renewedAt + Renderer.RETRY, let fresh = device.makeCommandQueue() else { return }
        renewedAt = n
        renewals += 1
        queue = fresh
        targetSize = (0, 0)        // the frame's own targets anew as well
        print("[gpu] \(n) frames failed in a row (code \(faults.lastCode)): new command queue, number \(renewals)")
    }

    /// `-gpufault <s>[,frames]`: from that second on, that many frames read far past a buffer's end, as
    /// a real overrun does, to see the renderer come back.
    private lazy var faultPlan: (from: Int, count: Int)? = {
        let v = (UserDefaults.standard.string(forKey: "gpufault") ?? "").split(separator: ",").compactMap { Int($0) }
        return v.isEmpty ? nil : (v[0] * 30, v.count > 1 ? v[1] : 6)
    }()
    private var framesSent = 0
    private func faultOnPurpose(_ cb: MTLCommandBuffer) {
        framesSent += 1
        guard let p = faultPlan, framesSent >= p.from, framesSent < p.from + p.count, let small = device.makeBuffer(length: 16, options: .storageModeShared) else { return }
        let rp = MTLRenderPassDescriptor()
        rp.depthAttachment.texture = shadowMap
        rp.depthAttachment.loadAction = .clear
        guard let e = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        e.label = "fault on purpose"
        e.setRenderPipelineState(shadowPipe)
        var f = frameUniforms(aspect: 1), u = draws[0].u
        e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
        e.setVertexBytes(&u, length: MemoryLayout<DrawU>.stride, index: 4)
        for i in [0, 1, 2, 5, 9, 13] { e.setVertexBuffer(small, offset: 0, index: i) }
        e.drawPrimitives(type: .triangle, vertexStart: 60_000_000, vertexCount: 3000)
        e.endEncoding()
    }

    /// The least time a frame stays on screen (App.swift `holdFor`); 0 is none.
    var holdFor = 0.0
    /// When a refresh of the screen was, and how long one lasts, for the log's `held`.
    func refresh(at t: CFTimeInterval, every d: CFTimeInterval) { stats.refresh(at: t, every: d); linkAt = t; linkEvery = d }
    private var linkAt = 0.0, linkEvery = 0.0
    /// Chooses each frame's refresh on the 2017 Apple TV's 30 (FramePacer.swift); nil everywhere else.
    /// `-pace min` goes back to `holdFor` and leaves this to keep the times, for a before and after.
    var pacer: FramePacer?
    static let paceMin = UserDefaults.standard.string(forKey: "pace") == "min"

    /// `print`: through the front page's ink on the way (Render/Print.metal). The pipeline is built by the
    /// first photo, and a frame it cannot be built for is shown as it is.
    private var printSource: MTLTexture? = nil
    private lazy var printPipe: MTLRenderPipelineState? = {
        let d = MTLRenderPipelineDescriptor()
        d.vertexFunction = lib.makeFunction(name: "vs_print")
        d.fragmentFunction = lib.makeFunction(name: "fs_print")
        d.colorAttachments[0].pixelFormat = Renderer.colorFormat
        return try? device.makeRenderPipelineState(descriptor: d)
    }()

    func frame(layer: CAMetalLayer, print: Bool = false) {
        recover()
        takeFaced()
        guard inFlight.wait(timeout: .now() + 0.1) == .success else { faults.waited(); return }
        if let req = stillRequest {
            stillRequest = nil
            captureStill(req, layer: layer)
            return
        }
        guard let drawable = layer.nextDrawable() else { faults.undrawn(); inFlight.signal(); return }
        let cb = commandBuffer()
        let w = drawable.texture.width, h = drawable.texture.height
        let rw = settings.metalFX ? Int((CGFloat(w) * settings.scale / layer.contentsScale).rounded()) : w
        let rh = settings.metalFX ? Int((CGFloat(h) * settings.scale / layer.contentsScale).rounded()) : h
        if print, let printPipe {
            if printSource == nil || printSource!.width != w || printSource!.height != h {
                let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
                td.usage = [.renderTarget, .shaderRead, .shaderWrite]   // shaderWrite: MetalFX's output, when on
                td.storageMode = .private
                printSource = device.makeTexture(descriptor: td)
            }
            encode(cb, target: printSource ?? drawable.texture, renderW: rw, renderH: rh)
            let pd = MTLRenderPassDescriptor()
            pd.colorAttachments[0].texture = drawable.texture
            pd.colorAttachments[0].loadAction = .dontCare
            pd.colorAttachments[0].storeAction = .store
            if let printSource, let e = cb.makeRenderCommandEncoder(descriptor: pd) {
                e.label = "print"
                e.setRenderPipelineState(printPipe)
                e.setFragmentTexture(printSource, index: 0)
                e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
                e.endEncoding()
            }
        } else {
            encode(cb, target: drawable.texture, renderW: rw, renderH: rh)
        }
        if faultPlan != nil { faultOnPurpose(cb) }
        let stats = self.stats
        #if targetEnvironment(simulator)
        // The simulators' SDKs leave out the timed present and the presented handler; the devices'
        // have both. So nothing is held here, and `held` is worked out from when the GPU finished.
        cb.present(drawable)
        #else
        if holdFor > 0, linkEvery > 0, let pacer {
            // Presented once the GPU is done: only then is it known which refresh it can make.
            let min = Renderer.paceMin
            let plan = Kept(pacer.plan(link: linkAt, every: linkEvery, now: CACurrentMediaTime()))
            if min { cb.present(drawable, afterMinimumDuration: holdFor) }
            cb.addCompletedHandler { cb in
                if min { plan.frame.done = cb.gpuEndTime; return }
                let given = pacer.finish(plan.frame, now: CACurrentMediaTime())
                plan.frame = given.frame
                drawable.present(at: given.at)
            }
            #if os(tvOS)
            drawable.addPresentedHandler { pacer.shown(plan.frame, at: $0.presentedTime) }
            #endif
        } else if holdFor > 0 { cb.present(drawable, afterMinimumDuration: holdFor) } else { cb.present(drawable) }
        #if os(tvOS)
        drawable.addPresentedHandler { stats.shown(at: $0.presentedTime) }
        #endif
        #endif
        cb.addCompletedHandler { [inFlight, faults] cb in
            faults.note(cb)
            // fps counts completed frames: with the display link pacing submissions, a completed
            // frame is a presented one.
            stats.completed(at: cb.gpuEndTime)
            stats.gpu(ms: (cb.gpuEndTime - cb.gpuStartTime) * 1000)
            inFlight.signal()
        }
        cb.commit()
    }

    /// A frame's times on their way from the GPU's handler to the screen's: the first is always done before
    /// the second can start, so nothing locks it.
    private final class Kept { var frame: FramePacer.Frame; init(_ f: FramePacer.Frame) { frame = f } }

    /// A frame's command buffer, which can say which pass failed (`FrameFaults`).
    private func commandBuffer() -> MTLCommandBuffer {
        let d = MTLCommandBufferDescriptor()
        d.errorOptions = .encoderExecutionStatus
        return queue.makeCommandBuffer(descriptor: d)!
    }

    /// Where the long-lived buffers stand on the GPU, to name the one a page fault ran off.
    func logAddresses() {
        var all: [(String, MTLBuffer)] = []
        for it in draws + Array(kitItems.values) { if !all.contains(where: { $0.1 === it.blob }) { all.append((it.blob.label ?? "blob", it.blob)) } }
        for (k, rings) in dynBuffers { for (i, b) in rings.enumerated() { all += [("\(k).m\(i)", b.matrices), ("\(k).c\(i)", b.colors), ("\(k).a\(i)", b.alphas)] } }
        for (k, b) in swayAnchors { all.append(("sway \(k)", b)) }
        for it in draws + Array(kitItems.values) { if let l = it.lit { all.append(("lit \(it.order) \(it.d.name)", l)) } }
        if let b = layers?.blankLit { all.append(("blankLit", b)) }
        for (k, t) in tiles where t.offset == 0 { all.append(("tiles \(k)", t.index)) }
        for (k, g) in geoBuffers { for (i, s) in g.enumerated() { if let s { all.append(("geo \(k) \(i)", s.buffer)) } } }
        for (name, b) in all.sorted(by: { $0.1.gpuAddress < $1.1.gpuAddress }) {
            print("[addr] \(name) \(String(b.gpuAddress, radix: 16))..\(String(b.gpuAddress + UInt64(b.length), radix: 16)) alloc \(b.allocatedSize)")
        }
        print("[addr] allocated \(device.currentAllocatedSize / 1_000_000) MB")
    }

    func tick() -> Stats.Second { stats.drainSecond() }
    func summary() -> Stats.Summary { stats.summary(skipFirst: 3) }
}

/// Why the picture is not moving, for the log: a frame the GPU gave back with an error, a wait for a
/// free frame that ran out, no drawable. Each was silent, and to the player they are one bug (the game
/// and its sound go on over a still: docs/native.md, "The picture froze and the game went on").
final class FrameFaults {
    private let lock = NSLock()
    private var failed = 0, waits = 0, undrawable = 0, printed = 0
    /// Failures since the last good frame, and the last one's code.
    private(set) var streak = 0
    private(set) var lastCode = 0

    func note(_ cb: MTLCommandBuffer) {
        lock.lock(); defer { lock.unlock() }
        guard let error = cb.error as NSError? else { streak = 0; return }
        failed += 1; streak += 1; lastCode = error.code
        guard printed < 12 else { return }
        printed += 1
        let passes = (error.userInfo[MTLCommandBufferEncoderInfoErrorKey] as? [MTLCommandBufferEncoderInfo] ?? [])
            .map { "\($0.label): \(["unknown", "completed", "affected", "pending", "faulted"][min(4, max(0, $0.errorState.rawValue))])" }
        print("[gpu] frame failed (\(failed), \(streak) in a row): \(error.domain) \(error.code) \(error.localizedDescription) | \(passes.joined(separator: ", "))")
    }
    func waited() { lock.lock(); waits += 1; lock.unlock() }
    func undrawn() { lock.lock(); undrawable += 1; lock.unlock() }

    /// This second's counts, or nil when every frame was good.
    func drainSecond() -> String? {
        lock.lock(); defer { lock.unlock() }
        defer { failed = 0; waits = 0; undrawable = 0 }
        return failed + waits + undrawable == 0 ? nil
            : "failed \(failed) (code \(lastCode), \(streak) in a row), waits timed out \(waits), no drawable \(undrawable)"
    }
}

/// `-passtime 1`: what each pass costs with the GPU to itself. A live frame's own span cannot say: up
/// to three frames are in flight and a tile-based GPU runs one's vertices under another's fragments,
/// so the spans overlap (the 2017 Apple TV read 130 ms a frame at 14 fps). Waiting between passes
/// lowers the frame rate, so read that from a run without this.
private final class PassTime {
    let on = UserDefaults.standard.bool(forKey: "passtime")
    private var ms: [String: [Double]] = [:]
    private var order: [String] = []
    private var frames = 0
    var note = ""

    func add(_ name: String, _ v: Double) {
        if ms[name] == nil { ms[name] = []; order.append(name) }
        ms[name]!.append(v)
    }

    func frame() {
        frames += 1
        guard frames % 60 == 0 else { return }
        var total = 0.0
        let parts = order.compactMap { k -> String? in
            guard let v = ms[k]?.sorted(), !v.isEmpty else { return nil }
            let m = v[v.count / 2]
            if k != "cpu encode" { total += m }
            return String(format: "%@ %.1f", k, m)
        }
        print("[pass] " + parts.joined(separator: ", ") + String(format: "; gpu total %.1f ms; ", total) + note)
        ms = [:]
        order = []
    }
}

/// GPU milliseconds per command buffer and presented-frame times, rolled up once a second.
final class Stats {
    /// `held`: how many refreshes of the screen each frame was up for, as "2x29 3x1". Smooth is one
    /// number, whatever it is. On an Apple TV it is the system's own `presentedTime`; elsewhere it is
    /// worked out, a frame going up at the first refresh after the GPU finishes it.
    struct Second { let held: String; let fps: Double; let median: Double; let p95: Double; let frames: Int }
    struct Summary: Encodable { let fps: Double; let medianGpuMs: Double; let p95GpuMs: Double; let frames: Int; let seconds: Int; let held: String }
    private let lock = NSLock()
    private var gpuSecond: [Double] = []
    private var presents = 0
    private var refreshAt = 0.0, refreshFor = 0.0
    private var shownAt = 0.0
    private var held: [Int: Int] = [:]
    private var heldBySecond: [[Int: Int]] = []
    private var history: [(fps: Double, gpu: [Double])] = []

    func gpu(ms: Double) { lock.lock(); if ms > 0 { gpuSecond.append(ms) }; lock.unlock() }
    func refresh(at t: CFTimeInterval, every d: CFTimeInterval) { lock.lock(); refreshAt = t; refreshFor = d; lock.unlock() }
    func completed(at t: CFTimeInterval) {
        lock.lock(); defer { lock.unlock() }
        presents += 1
        #if !os(tvOS) || targetEnvironment(simulator)
        guard refreshFor > 0, t > 0 else { return }
        // Counted from the newest refresh known, so its length being a hair out never adds up.
        up(at: refreshAt + ((t - refreshAt) / refreshFor).rounded(.up) * refreshFor)
        #endif
    }
    /// The system's word for when a frame went up: 0 for one that never did, whose time then counts
    /// towards the frame it should have replaced.
    func shown(at t: CFTimeInterval) {
        lock.lock(); defer { lock.unlock() }
        if refreshFor > 0, t > 0 { up(at: t) }
    }
    private func up(at t: CFTimeInterval) {
        if shownAt > 0 {
            let n = Int(((t - shownAt) / refreshFor).rounded())
            if n <= 60 { held[n, default: 0] += 1 }   // longer is the game having drawn nothing (a card, the loading)
        }
        shownAt = t
    }
    private static func text(_ h: [Int: Int]) -> String {
        h.isEmpty ? "-" : h.sorted { $0.key < $1.key }.map { "\($0.key)x\($0.value)" }.joined(separator: " ")
    }

    func drainSecond() -> Second {
        lock.lock(); let g = gpuSecond; let n = presents; gpuSecond = []; presents = 0; history.append((Double(n), g))
        let h = held; held = [:]; heldBySecond.append(h); lock.unlock()
        return Second(held: Stats.text(h), fps: Double(n), median: pct(g, 0.5), p95: pct(g, 0.95), frames: g.count)
    }

    func summary(skipFirst: Int) -> Summary {
        lock.lock(); let h = Array(history.dropFirst(skipFirst)), all = heldBySecond.dropFirst(skipFirst); lock.unlock()
        let g = h.flatMap(\.gpu)
        let fps = h.isEmpty ? 0 : h.map(\.fps).reduce(0, +) / Double(h.count)
        return Summary(fps: fps, medianGpuMs: pct(g, 0.5), p95GpuMs: pct(g, 0.95), frames: g.count, seconds: h.count,
                       held: Stats.text(all.reduce(into: [:]) { $0.merge($1, uniquingKeysWith: +) }))
    }

    private func pct(_ a: [Double], _ p: Double) -> Double {
        guard !a.isEmpty else { return 0 }
        let s = a.sorted()
        return s[min(s.count - 1, Int((Double(s.count - 1) * p).rounded()))]
    }
}
