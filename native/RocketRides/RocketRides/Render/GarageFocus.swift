import Metal
import simd

/// The garage's depth of field (GarageFocus.metal): two passes between the frame and its composite, and nothing
/// at all in the city. Made when the room opens and let go when it shuts, so its targets are only held inside.
final class GarageFocus {
    private struct U { var size: SIMD2<Float>; var near, range, at, sharp, soft, pad: Float }
    private let device: MTLDevice
    private let softPipe: MTLRenderPipelineState, layPipe: MTLRenderPipelineState
    private var soft: MTLTexture?, whole: MTLTexture?

    struct Pipes { let soft: MTLRenderPipelineState, lay: MTLRenderPipelineState }
    /// `build` is the renderer's, which finds them in the 2017 Apple TV's shipped archive.
    static func pipes(lib: MTLLibrary, format: MTLPixelFormat, build: (MTLRenderPipelineDescriptor) throws -> MTLRenderPipelineState) -> Pipes? {
        func pipe(_ name: String) throws -> MTLRenderPipelineState {
            let p = MTLRenderPipelineDescriptor()
            p.vertexFunction = lib.makeFunction(name: "vs_focus")
            p.fragmentFunction = lib.makeFunction(name: name)
            p.colorAttachments[0].pixelFormat = format
            return try build(p)
        }
        do { return Pipes(soft: try pipe("fs_focusSoft"), lay: try pipe("fs_focusLay")) } catch { print("[native] garage focus: \(error)"); return nil }
    }

    init(device: MTLDevice, pipes: Pipes) {
        self.device = device
        softPipe = pipes.soft
        layPipe = pipes.lay
    }

    /// `frame` with what is far from the taxi out of focus.
    func encode(_ cb: MTLCommandBuffer, frame: MTLTexture, depth: MTLTexture, shot: GarageShot) -> MTLTexture? {
        let w = frame.width, h = frame.height
        if whole?.width != w || whole?.height != h {
            func target(_ w: Int, _ h: Int) -> MTLTexture? {
                let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: frame.pixelFormat, width: w, height: h, mipmapped: false)
                t.usage = [.renderTarget, .shaderRead]
                t.storageMode = .private
                return device.makeTexture(descriptor: t)
            }
            whole = target(w, h)
            soft = target((w + 1) / 2, (h + 1) / 2)
        }
        guard let whole, let soft else { return nil }
        // Of the short side, so an upright phone is not a smear.
        let r = shot.focus.size * Float(min(w, h))
        var u = U(size: SIMD2(r / Float(w), r / Float(h)), near: shot.near, range: shot.far - shot.near,
                  at: shot.focus.at, sharp: shot.focus.sharp, soft: shot.focus.soft, pad: 0)
        func pass(_ pipe: MTLRenderPipelineState, into target: MTLTexture, _ from: [MTLTexture]) {
            let rp = MTLRenderPassDescriptor()
            rp.colorAttachments[0].texture = target
            rp.colorAttachments[0].loadAction = .dontCare
            rp.colorAttachments[0].storeAction = .store
            guard let e = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
            e.label = "garage focus"
            e.setRenderPipelineState(pipe)
            e.setFragmentBytes(&u, length: MemoryLayout<U>.stride, index: 0)
            for (i, t) in from.enumerated() { e.setFragmentTexture(t, index: i) }
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            e.endEncoding()
        }
        pass(softPipe, into: soft, [frame, depth])
        pass(layPipe, into: whole, [frame, depth, soft])
        return whole
    }
}
