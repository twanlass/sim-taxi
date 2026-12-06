import { rigidSkin } from '../util/rigidskin.js';
import { unlitMaterial } from '../util/geo.js';
import { stampGhostMask } from '../geometry/ghostoutline.js';

/**
 * One shadow draw for a jointed figure instead of one per piece.
 *
 * A person is nine meshes — torso and eight limb halves (geometry/person.js) — so a basketball court
 * of them costs the movers' shadow map dozens of draws a frame for shadows a few pixels across. The
 * main pass keeps the nine meshes (they are what the picker, the highlight and the fades touch);
 * only the shadow pass swaps them for a **proxy**: the same nine pieces merged into one rigid
 * `SkinnedMesh` whose bones *are* the nine meshes (util/rigidskin.js), so it stands in exactly their
 * pose on every frame with nothing to sync.
 *
 * The proxy lives on `SHADOW_PROXY_LAYER`, which no camera draws but the movers' shadow map
 * (game/splitshadow.js enables it on that map's camera for its own pass). Around that pass `begin()`
 * turns the pieces' `castShadow` off and the proxy's on, and `end()` hands them back, so outside it —
 * the WebGL renderer's single map, `?shadowsplit=classic`, `?shadowproxy=classic` — the figure casts
 * piece by piece as it always has. What the proxy inherits from the pieces at `begin()`:
 *   - whether to cast at all, from the torso — so the shadow cull's verdict (game/shadowcull.js,
 *     which tests the torso like any mesh; the proxy itself is never culled by three) carries over;
 *   - a figure that is fading (`setOpacity`) keeps its pieces, which fade, rather than casting a
 *     solid proxy.
 */

export const SHADOW_PROXY_LAYER = 7;

const ON = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('shadowproxy') !== 'classic';

const registry = [];
const handedBack = [];
let proxyMaterial = null;

/**
 * @param pieces  the figure's meshes, torso first; each a plain mesh whose geometry is in its own
 *                frame. Must share attributes (rigidSkin merges them).
 * @param parent  where the proxy hangs (any object that shows and hides with the figure)
 */
export function addShadowProxy(pieces, parent, name = 'shadow-proxy') {
  if (!ON) return null;
  // Never drawn in a colour pass (no camera sees its layer); the shadow pass swaps in its own.
  // Stamped like every other piece of a figure (the ghost-rim rule), though it never draws there.
  proxyMaterial ??= stampGhostMask(unlitMaterial({ color: 0x000000 }));
  let proxy;
  try {
    proxy = rigidSkin(pieces.map((m) => ({ geo: m.geometry, bone: m })), proxyMaterial,
      { name, castShadow: false, receiveShadow: false });
  } catch {
    return null;   // pieces that do not share attributes: leave the figure casting piece by piece
  }
  proxy.layers.set(SHADOW_PROXY_LAYER);
  parent.add(proxy);
  registry.push({ proxy, pieces });
  return proxy;
}

/** Just before the movers' shadow pass: proxies on, their pieces off. */
export function beginProxyPass() {
  for (const { proxy, pieces } of registry) {
    const torso = pieces[0];
    const fading = torso.material?.transparent && torso.material.opacity < 1;
    if (!proxy.parent || !torso.castShadow || fading) { proxy.castShadow = false; continue; }
    proxy.castShadow = true;
    for (const p of pieces) {
      if (p.castShadow) { p.castShadow = false; handedBack.push(p); }
    }
  }
}

/** Just after it: everything as it was. */
export function endProxyPass() {
  for (const { proxy } of registry) proxy.castShadow = false;
  for (const p of handedBack) p.castShadow = true;
  handedBack.length = 0;
}

/** For the probe and `?perf`: how many figures have a proxy. */
export const shadowProxyCount = () => registry.length;
