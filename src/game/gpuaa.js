/**
 * Post-process antialiasing for the WebGPU renderer: the city drawn once at one sample a pixel into
 * a target, then one full-screen pass (FXAA by default, `?aa=smaa` for SMAA) onto the canvas.
 *
 * **Why it replaced MSAA.** The phone is GPU-bound at DPR 2 and MSAA cost about what AO did
 * (memory: shadows > AO ≈ MSAA > bloom). The reason is in three's WebGPU backend rather than in
 * MSAA itself: the canvas's multisampled colour buffer is attached with `storeOp: 'store'`
 * (`WebGPUBackend._getDefaultRenderPassDescriptor`), so on a tiler, where 4x MSAA is meant to live
 * and die in tile memory, every pass writes all four samples a pixel out to memory and every pass
 * after the first loads them back. At 1179 × 2556 that is ~48 MB of colour a pass before depth.
 * One sample a pixel plus a fullscreen pass is ~12 MB written, ~12 MB read, ~12 MB written.
 *
 * **What it costs in looks.** FXAA blurs along edges it finds by luma, so it softens a one-pixel
 * line it cannot tell from an edge (road paint, railings, the roof sign's chequer) where MSAA kept
 * them crisp, and it cannot fix a sub-pixel feature MSAA would have caught on a sample. Under this
 * flat-shaded, high-contrast look it holds up well on the building edges that are most of what
 * aliasing looks like here; the thin things are where to look when comparing.
 *
 * The frame arriving here is already in display space (every node material writes finished
 * values, `installNodeGrade` in gpufog.js), which is what both FXAA and SMAA want: they find edges
 * by perceptual luma.
 *
 * `?aa=classic` is the old MSAA; the Antialiasing setting and `?msaa=off` switch either off.
 */
import * as THREE from 'three';
import { NodeMaterial, QuadMesh } from 'three/webgpu';
import { texture } from 'three/tsl';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';

/**
 * @param renderer  the WebGPURenderer
 * @param mode      'fxaa' or 'smaa'
 */
export function createGpuAa(renderer, { mode = 'fxaa' } = {}) {
  // Depth and stencil because the city draws into this exactly as it drew into the canvas: the
  // ghost outlines stamp their mask into the stencil (geometry/ghostoutline.js).
  const target = new THREE.RenderTarget(1, 1, { depthBuffer: true, stencilBuffer: true });
  // 'output' so the draw-call census (game/drawcalls.js) files the city's draws as the main pass.
  target.texture.name = 'output';
  // FXAA reads its neighbours a fraction of a texel off-centre, which is the filtering doing the
  // blend; three's targets already default to linear.
  const source = texture(target.texture);
  const material = new NodeMaterial();
  material.fragmentNode = mode === 'smaa' ? smaa(source) : fxaa(source);
  material.depthTest = false;
  material.depthWrite = false;
  material.fog = false;
  // Finished display values in, finished display values out: no grade on top (gpufog.js).
  material.userData.display = true;
  const quad = new QuadMesh(material);
  quad.name = `aa-${mode}`;

  const size = new THREE.Vector2();
  return {
    mode,
    target,
    /** Size the target to the drawing buffer and aim the renderer at it. */
    begin() {
      renderer.getDrawingBufferSize(size);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      renderer.setRenderTarget(target);
    },
    /** Antialias the target onto `destination` (null is the canvas). */
    end(destination = null) {
      renderer.setRenderTarget(destination);
      quad.render(renderer);
      renderer.setRenderTarget(null);
    },
    dispose() {
      target.dispose();
      material.dispose();
    },
  };
}
