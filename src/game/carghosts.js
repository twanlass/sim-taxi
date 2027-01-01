import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { GPU } from '../util/gpu.js';
import { instanceAlpha } from '../util/gpunodes.js';
import {
  CAR_GHOST_MASK_ORDER, CAR_GHOST_RIM_ORDER, inflatedGeometry, ghostMaskMaterial, ghostRimMaterial,
} from '../geometry/ghostoutline.js';

// Ghost outlines for the ambient traffic nearest the taxi — the instanced variant of the
// per-mesh outline the taxi wears (geometry/ghostoutline.js, which owns the stencil recipe both
// paths share).
//
// Why it exists: sim/collisions.js only charges a contact while boosting, and in Loco Mode the taxi runs
// at 2.2× through junctions it has flipped green. The one moment a car hidden behind a tower
// matters is the one moment the player cannot see it. The taxi's own outline says where the player
// is; this says what they are about to drive into.
//
// It runs whether or not the taxi is currently boosting — see update()'s `want`. A warning that
// only appeared once the collision test was already armed would only ever confirm a decision
// already made; showing it beforehand is what lets the player see the hidden car and choose not to
// press the button at all.
//
// Why only the nearest dozen: not to keep the screen clean — a rim paints nothing at all on a
// vehicle standing in the open (see GHOST_RADIUS) — but because tracing every car in the city is
// fill and stencil traffic spent on vehicles too far away to be the player's problem. The radius
// is a warning horizon, and the cap is a rail under it, not a filter.
//
// **Box trucks wear it too**, which they did not at first. A truck lives in its own instance space
// (sim/traffic.js keeps `trucks` out of `ambient` because an InstancedMesh draws one geometry for
// every instance, so a 5.6-unit vehicle cannot share the car body's buffer), and the pool used to
// read `car.instanceIndex` straight into the car meshes with no type check — so the only way to
// include a truck was to trace it from whichever *car* happened to hold the same index. It was
// left out instead. That gap pointed the wrong way: a truck is the biggest thing on the road, the
// one obstacle that most fills a lane, and at TRUCK_SPEED it is also the one most likely to be
// sitting in a junction the taxi is arriving at. The pool is now one per vehicle class — see
// createPool — and selection runs across both arrays against one shared cap.
//
// Nothing here drives a car or recomputes a transform. traffic.js has composed every ambient
// matrix by the time this runs, so the pool copies those matrices straight back out — the same
// read-back wreckShell() does. That is what keeps the bob, the corner lean, the pitch rock, the
// wheelie, the Loco weave and the panic wobble exactly in step with the car being traced; a
// recomposition here would duplicate five separate pieces of maths and drift the day a sixth
// lands.

/**
 * How near a car has to be to earn a ghost, in world units — 2.1 × PITCH, so it reaches past the
 * junction the taxi is committed to and covers the one after it.
 *
 * **This was 1.5 × PITCH — 30 — and 30 is a braking distance, not a warning.** The number the
 * player actually needs is a *time*: long enough to read a hidden car and lift off the button
 * before the junction, not long enough to watch the crash arrive. The old radius did not buy it.
 * Measured by driving 150 boost crashes headlessly, taking the vehicle the taxi went on to hit,
 * and asking what its outline was doing on the frames before the impact — with occlusion resolved
 * against the city's own building and tree geometry, not guessed:
 *
 *   - 1.5s out — 17 of the 123 crash partners still on the road were hidden behind something, and
 *     **4 of those 17 wore no outline at all**, the rest averaging 0.41 alpha. They were sitting
 *     at 29-30 units, right on the old line, so the effect had least to say at the exact moment
 *     the player could still act on it.
 *   - 2.0s out — 19 hidden, 6 of them unoutlined, mean alpha 0.34.
 *   - 1.0s out and closer, everything is lit at full opacity. That is the report this came from:
 *     the outline does arrive, it just arrives once the taxi is already committed.
 *
 * At 42 the same 150 crashes gave **0 of 17 unoutlined at 1.5s** (mean alpha 0.41 → 0.55) and 3 of
 * 19 at 2.0s (0.34 → 0.42), measured when Loco cruise was 18.7 u/s.
 *
 * **It is 46 now, because the speed it is a warning against went up.** This radius is a *time*
 * written down as a distance, so when the boost ceiling moved to 22.1 the same 42 units quietly
 * became 1.63s of fully-lit warning instead of 1.9 — under the 1.8s floor `tools/probe.mjs` holds
 * it to, which is what caught it. 46 puts the fully-lit distance (RADIUS − FADE_BAND = 40) back at
 * 1.81s. Anything that raises Loco Mode's speed has to come back here, and the ceiling on doing so
 * is `SPAWN_CLEARANCE` (50) — at 46 there are 4 units left, so the next raise needs that to move
 * first. Past 42 the returns go flat:
 * 46 buys about one more of those three and starts putting pressure back on the cap.
 *
 * The old note here said 40 would put "half a dozen more cars in range" and make MAX_GHOSTS the
 * real filter. Both halves were wrong, and it is worth writing down why, because the same argument
 * will come back: 30 holds **3.4** vehicles on a frame, not the 6.5 that note assumed, and 42
 * holds 6.1 — so the cap only bit at all because it was set just above a number that was already
 * too low (it is 12 now; see below). And "busy" is the wrong worry entirely. A rim only rasterises
 * where something in the depth buffer is *in front of* it, so a vehicle standing in the open costs
 * fill and paints **nothing**. What the player sees is only the hidden ones, and there are barely
 * more of those: measured against the city's own buildings and trees, 0.77 hidden vehicles per
 * frame at 30 against 1.28 at 42 — half an extra outline on screen, for two thirds more warning.
 *
 * Measured from vehicle centre for both classes, deliberately unchanged for the longer truck: half
 * a truck is 2.8 against a car's 1.7, so its tail crosses the line about a unit later than its
 * centre says. A per-class radius would be a second number to keep in step with PITCH for barely
 * a tenth of a second of warning, on the one vehicle whose size already makes it easiest to see.
 */
export const GHOST_RADIUS = 46;

/**
 * The hard cap, shared across cars and trucks. Set deliberately *above* the 6.1 vehicles that
 * radius holds on average, so it acts as a rail against a clump — a queue at a red — rather than
 * as the real filter.
 *
 * It was 8 against a radius of 30, which was already only a rail by luck; at 42 it would have
 * become the filter, and the thing it evicted would have been the vehicle that mattered. Eviction
 * drops the farthest, and *farthest* is not *safest* — the whole point of the widened radius is
 * the car two junctions out. Measured: at radius 42 with a cap of 8, a genuinely hidden vehicle
 * was dropped by the cap on 5.5% of frames.
 *
 * **12 was then read off too small a sample and was quietly binding all along.** The figure came
 * from one 15-second window on one seed, which is the same window `tools/probe.mjs` asserts it in
 * — so the check agreed with the constant because both were looking at the same handful of
 * frames. Swept properly (24 city seeds × 60s of boosting, 86,400 frames) the count in range runs:
 *
 *     cap          10      11      12      13      14      15      16
 *     binds on   10.0%   5.1%   1.92%   0.59%   0.09%   0.01%   0.00%
 *
 * So a cap of 12 was evicting the farthest vehicle — the one the radius exists to show — on
 * roughly one boosting frame in fifty. Peak observed is 16, and 18 clears it with two slots spare;
 * it also clears the peak of 17 measured before the ring's corners lost their signals, since that
 * change moved traffic around. Raising the cap never paints more than the vehicles genuinely
 * within the radius, which is the set the feature wants drawn; the spare slots cost a matrix each
 * and draw nothing.
 *
 * **Re-swept when the radius went to 46, and it did not move.** Same method, same 24 seeds × 60s
 * of boosting: peak 16, binding 0.01% at a cap of 15 and 0.00% from 16 up. So 18 stands.
 *
 * The reasoning that said it *would* move is worth keeping, because it is the obvious one and it
 * is wrong: a radius holds vehicles by area, so 42 → 46 is 1.2× the ground and ought to be 1.2×
 * the cars. It isn't, because the city holds 22 vehicles in total at the top of the density ramp
 * and they are strung along a road network rather than sprinkled on a plane — the taxi's
 * neighbourhood saturates a long way below anything the geometry implies. **Scaling this on paper
 * would have raised the cap for nothing.** Which is the same lesson as the sweep above, from the
 * other side: measure it.
 *
 * One cap over both classes rather than one each: the cap exists to bound how much of the frame
 * this may paint, and that ceiling is about the player's screen, not about which buffer a vehicle
 * happens to be drawn from. Each *pool* is nevertheless sized for the full cap, since a lane
 * carrying three trucks and five cars is legal at 1/18 and a pool that ran out of slots would drop
 * the nearest vehicle on a technicality; the spare slots cost a matrix each and draw nothing.
 */
export const MAX_GHOSTS = 18;

/** Seconds to fade the whole set in at run start, or out when the taxi crashes. */
const GHOST_FADE = 0.35;

/**
 * The outer band of the radius, in world units, over which a single ghost fades in. This is what
 * makes a plain-radius rule feel deliberate instead of binary — and what hides the cap's eviction.
 *
 * Stays 6 units as the radius grew, rather than scaling with it: what it is hiding is a pop, and a
 * pop is hidden by *time*, not by a fraction of the radius. 6 units is a third of a second at Loco
 * Mode's 18.7 u/s either way. Widening it in step with the radius would only have pushed the
 * fully-lit distance — the figure the warning is actually measured at, RADIUS − FADE_BAND — back
 * out again, which is the number GHOST_RADIUS was raised to move.
 */
export const FADE_BAND = 6;

/**
 * Peak opacity, against the taxi's 0.85. Deliberately well under: with both on screen the player's
 * own outline has to stay the loudest thing in the frame.
 */
export const GHOST_OPACITY = 0.62;

// Rim thickness, before CAR_SCALE like the taxi's 0.3 (geometry/ghostoutline.js). A hair heavier than
// it, 0.38 drawn against 0.33: from when the taxi alone was scaled, and under half a pixel at play zoom. Trucks take the same 0.35 rather than a thicker
// rim scaled to the vehicle: the line is a signal to the player, and a signal reads at one weight.
const RIM = 0.35;

/** Pool meshes are pure paint — the picker must see straight through them. */
const noRaycast = () => {};

const smoothstep = (t) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * One vehicle class's pool: a mask per opaque instanced mesh the class draws, plus a single rim.
 *
 * @param scene      the scene to hang the pool in
 * @param name       mesh-name prefix, so a scene dump says which class a pooled mesh belongs to
 * @param body       the instanced mesh whose matrix *is* the vehicle's transform; the rim rides it
 * @param parts      every opaque instanced mesh the class draws, `body` included, each with how
 *                   many instances it holds per vehicle (`instanceIndex * per + p`) and a `label`
 *                   for its pooled mesh's name — a scene dump has to say which part it is looking
 *                   at, since three of them share one geometry-less name otherwise
 * @param rimSource  the geometry to inflate into the rim hull
 */
function createPool(scene, {
  name, body, parts, rimSource,
}) {
  const meshes = [];

  // --- Pass 1, the masks.
  //
  // EVERY opaque part of the traced vehicle, and this is the part that is easy to get wrong. The
  // rim's rule is "draw where something sits in front of the hull", so any opaque part of the
  // traced vehicle left out of the mask *is* something in front of the hull. Skipping the taxi's
  // front wheels painted a yellow streak along the rocker panel of a fully visible car
  // (docs/rendering.md records how long that took to find); the steered wheels are a second
  // InstancedMesh for the same reason the taxi's are separate meshes, and a truck's cargo box is a
  // third — a box left out would have stamped nothing and let the cab's own rim paint across it.
  //
  // All of them share traffic's own geometries rather than cloning them — a mask has to match the
  // silhouette exactly or slivers of rim leak inside it. Nothing here may call setAttribute on
  // them: they are live on InstancedMeshes with a different instance count.
  const masks = parts.map(({ source, per, label }) => {
    const pooled = new THREE.InstancedMesh(source.geometry, ghostMaskMaterial(), MAX_GHOSTS * per);
    pooled.name = `${name}${label}Mask`;
    pooled.renderOrder = CAR_GHOST_MASK_ORDER;
    meshes.push(pooled);
    return { pooled, source, per };
  });

  // --- Pass 2, the rim. One hull for the whole vehicle.
  //
  // The taxi wears rims on its wheels too, because its outline is a find-my-car signal that has to
  // be complete. This one is a don't-hit-that signal, and the body box is the whole message. The
  // measurement, so nobody has to re-derive it: a front wheel reaches x 1.66, |z| 0.96 against the
  // body rim hull's x 2.0, |z| 1.26 — it is inside the body's outline on every axis but a ~0.4-unit
  // sliver under the front valance, about 3px at play zoom against a rim that is itself 2.3px wide.
  // A wheel rim tier would cost a fourth draw call, a second inflated geometry and a second patched
  // material for that.
  const rimGeometry = inflatedGeometry(rimSource, RIM);

  // Per-instance alpha. `instanceColor` is RGB only, so the fade rides a custom attribute and a
  // small shader patch multiplies it in at the end — the same trick as game/dust.js. It carries two
  // things at once: the boost envelope, and each ghost's own distance fade, so a car crossing the
  // radius edge dissolves instead of blinking. Safe to setAttribute on this one and only this one:
  // it is a private clone, not a geometry traffic is drawing.
  const alphas = new Float32Array(MAX_GHOSTS);
  rimGeometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));

  // White, so `instanceColor` is the only thing tinting the rim — three multiplies the two.
  const rimMaterial = ghostRimMaterial({ tint: 0xFFFFFF, opacity: 1 });
  rimMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= vAlpha;');
  };
  if (GPU) instanceAlpha(rimMaterial);

  const rim = new THREE.InstancedMesh(rimGeometry, rimMaterial, MAX_GHOSTS);
  rim.name = `${name}Rim`;
  rim.renderOrder = CAR_GHOST_RIM_ORDER;
  meshes.push(rim);

  for (const pooled of meshes) {
    // Three computes an InstancedMesh's bounding sphere once and caches it forever. Every slot
    // starts collapsed at the origin, so that cached sphere would be a point at world centre and
    // the pool would vanish the moment the origin left frame. Worse, if the mask and rim ever
    // culled *differently* the result is rim-without-mask — a filled ghost instead of an outline.
    // Turning culling off on all of them ties them together; a handful of objects, so it costs
    // nothing.
    pooled.frustumCulled = false;
    pooled.raycast = noRaycast;
    // Deliberately no castShadow, unlike the traffic meshes these borrow their geometry from —
    // inheriting it would drop phantom car shadows around the taxi.
    pooled.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    pooled.count = 0;
    scene.add(pooled);
  }

  // Seed every slot's colour so `instanceColor` exists before the first compile — three decides
  // whether to emit the per-instance colour path from whether this attribute is null at that point,
  // and a pool that only tinted a slot once a car came near would compile without it.
  const tint = new THREE.Color(0xFFFFFF);
  for (let slot = 0; slot < MAX_GHOSTS; slot++) rim.setColorAt(slot, tint);
  rim.instanceColor.needsUpdate = true;

  const matrix = new THREE.Matrix4();
  let filled = 0;

  return {
    meshes,
    masks,
    rim,
    alphas,

    /** Take the next free slot and trace `car` into it, at `alpha`. */
    trace(car, alpha) {
      const slot = filled++;
      for (const { pooled, source, per } of masks) {
        for (let p = 0; p < per; p++) {
          source.getMatrixAt(car.instanceIndex * per + p, matrix);
          pooled.setMatrixAt(slot * per + p, matrix);
        }
      }
      // Read back separately rather than reusing the loop's last matrix: `body` is one of `parts`,
      // but which one, and whether anything follows it, is the caller's business.
      body.getMatrixAt(car.instanceIndex, matrix);
      rim.setMatrixAt(slot, matrix);   // the rim geometry is pre-inflated in object space
      // A truck's cab wears PALETTE.carBody at its own colorIndex exactly as a car's body does, so
      // one paint list addresses both. Its cargo box does not — that is baked at a fixed
      // PALETTE.truckBox — but the outline is the vehicle's, not the panel's, and one vehicle gets
      // one line in one colour.
      tint.set(PALETTE.carBodyGhost[car.colorIndex]);
      rim.setColorAt(slot, tint);
      alphas[slot] = alpha;
    },

    /** Publish this frame's slots and hand back how many were claimed. */
    commit() {
      // Counts, not zero-scaled spare slots: three's instanced path early-outs on count 0, so the
      // slots nobody claimed cost no vertex work at all rather than a degenerate triangle each.
      for (const { pooled, per } of masks) pooled.count = filled * per;
      rim.count = filled;
      for (const pooled of meshes) pooled.instanceMatrix.needsUpdate = true;
      rim.instanceColor.needsUpdate = true;
      rimGeometry.attributes.aAlpha.needsUpdate = true;
      const traced = filled;
      filled = 0;
      return traced;
    },

    /** Retire the pool outright — see the note at the strength floor in update(). */
    clear() {
      filled = 0;
      for (const pooled of meshes) pooled.count = 0;
    },
  };
}

/**
 * @param scene    the scene to hang the pool in
 * @param traffic  what createTraffic() returned — read-only here
 */
export function createCarGhosts(scene, traffic) {
  const {
    mesh, wheelMesh, ambient, wheelsPerCar, taxi, cars = [],
    truckMesh, truckWheelMesh, truckBoxMesh, trucks, truckWheelsPerCar,
    classicMeshes = {}, modelOf = () => null, classicInteriorMesh = null,
  } = traffic;

  const carPool = createPool(scene, {
    name: 'carGhost',
    body: mesh,
    parts: [
      { source: mesh, per: 1, label: 'Body' },
      { source: wheelMesh, per: wheelsPerCar, label: 'Wheel' },
    ],
    rimSource: mesh.geometry,
  });

  // The truck's rim traces cab and cargo box as ONE hull, merged before inflation rather than a
  // hull each. Two hulls would have been the obvious build — the cab and the box are already two
  // meshes — and it is wrong twice over. The rim blends, so wherever two hulls overlap the fragment
  // is drawn twice and comes out at 0.86 instead of 0.62, and inflating the two separately puts
  // them 0.7 units into each other at the chassis line: measured, a doubled band down the flank
  // from y 1.65 to 2.95, about 10px at play zoom, which reads as a lit stripe rather than an
  // outline. Merged first, the chassis and box still only *touch* at y 1.5 — one affine scale
  // preserves that — so the whole vehicle traces at one opacity.
  //
  // What the merge costs: inflatedGeometry scales about the bounding box, so every offset is
  // proportional to the part's distance from the centre and only the outer silhouette gets the full
  // 0.35. Measured on the hull it builds — nose +0.35, tail +0.35 off the chassis, box roof +0.35,
  // flank +0.35, but the **cab roof only +0.17** (≈1.3px against 2.7px), since it sits well inside
  // a bounding box the box roof defines. That is the one soft edge, it faces the cargo box rather
  // than open sky, and a truck's silhouette is legible from the box alone.
  const truckHull = mergeGeometries([truckMesh.geometry, truckBoxMesh.geometry], false);
  const truckPool = createPool(scene, {
    name: 'truckGhost',
    body: truckMesh,
    parts: [
      { source: truckMesh, per: 1, label: 'Cab' },
      // The cargo box rides the cab's transform exactly (its offset is baked into its geometry),
      // but it is read back from its own mesh all the same — the same read-back rule as everything
      // else here, so a day traffic.js gives the box a life of its own cannot desync the mask.
      { source: truckBoxMesh, per: 1, label: 'Box' },
      { source: truckWheelMesh, per: truckWheelsPerCar, label: 'Wheel' },
    ],
    rimSource: truckHull,
  });
  // Scaffolding: inflatedGeometry works on a clone, and nothing draws the merge itself. The car's
  // rimSource is traffic's live car geometry, which is why disposal is the caller's call and not
  // createPool's.
  truckHull.dispose();

  // The rare classics (sim/traffic.js `classicMeshes`) are ordinary cars in their own body mesh,
  // so each is a car pool of its own: masked and rimmed by its own silhouette — a camper traced
  // with a sedan's hull would leave its whole upper half outside the outline — and read back off
  // the mesh that actually holds its matrix, since `mesh` holds a zero one for it.
  const classicPools = {};
  for (const [model, classic] of Object.entries(classicMeshes)) {
    classicPools[model] = createPool(scene, {
      name: `${model}Ghost`,
      body: classic,
      parts: [
        { source: classic, per: 1, label: 'Body' },
        // The police car steers a wheel mesh of its own.
        { source: classic.userData.wheels ?? wheelMesh, per: wheelsPerCar, label: 'Wheel' },
        // The convertible's interior and driver are an opaque part of that car, so it is masked like one —
        // left out, the rim would paint across them wherever they stand in front of the hull.
        ...(model === 'convertible' && classicInteriorMesh
          ? [{ source: classicInteriorMesh, per: 1, label: 'Interior' }] : []),
      ],
      rimSource: classic.geometry,
    });
  }
  const poolFor = (car) => classicPools[modelOf(car)] ?? carPool;

  const pools = [carPool, truckPool, ...Object.values(classicPools)];

  // Nearest-N working set, across both classes. Preallocated and refilled in place: a build-and-sort
  // per frame would allocate through a loop that already runs at 60Hz for nothing — N is 8 against
  // two dozen vehicles, so insertion wins outright.
  const near = Array.from({ length: MAX_GHOSTS }, () => ({ car: null, dist: 0, pool: null }));
  let found = 0;

  const state = {
    strength: 0, active: 0, cars: 0, trucks: 0, skins: 0,
  };

  function consider(car, dist, pool) {
    if (found === MAX_GHOSTS && dist >= near[MAX_GHOSTS - 1].dist) return;
    let at = Math.min(found, MAX_GHOSTS - 1);
    while (at > 0 && near[at - 1].dist > dist) {
      near[at].car = near[at - 1].car;
      near[at].dist = near[at - 1].dist;
      near[at].pool = near[at - 1].pool;
      at--;
    }
    near[at].car = car;
    near[at].dist = dist;
    near[at].pool = pool;
    if (found < MAX_GHOSTS) found++;
  }

  function scan(vehicles, pool) {
    const limit = GHOST_RADIUS * GHOST_RADIUS;
    for (const car of vehicles) {
      if (car.crashed) continue;
      // The flatbed (game/flatbed.js) has its cargo box collapsed to zero scale, and the truck
      // rim is one hull over cab *and* box — so the box's mask stamped nothing and the box-shaped
      // half of the rim drew in the open, round the crates, all the time. It sits out of the
      // outlines rather than getting a cab-only pool of its own for one vehicle.
      if (car.flatbed) continue;
      // A car wearing a skin (the patrol cruiser) has its instance collapsed under the skin, so
      // tracing it would spend a slot on nothing. Its outline is the skin's own — see skins below.
      if (car.skin) continue;
      const dx = car.x - taxi.x;
      const dz = car.z - taxi.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > limit) continue;
      consider(car, Math.sqrt(d2), typeof pool === 'function' ? pool(car) : pool);
    }
  }

  // --- Skins: every vehicle drawn as ordinary meshes rather than an instance (the racer, the
  // patrol cruiser, the fire engine, the garbage truck, the robo-taxis). Each wears a per-mesh
  // outline (`outlineVehicle` in geometry/ghostoutline.js) and this sets its strength on the same
  // rules as the pool's: the boost-independent envelope, the radius and its fade band. Outside the
  // MAX_GHOSTS cap, because a skin costs no pool slot, and there are a handful at most.
  //
  // Every handle seen is kept, so one whose car has left the road (retired, or a wreck taking
  // over) is switched off rather than left at the alpha it last had.
  const skinGhosts = new Set();
  const liveSkins = new Set();
  function updateSkins(envelope) {
    liveSkins.clear();
    if (envelope > 0) {
      const limit = GHOST_RADIUS * GHOST_RADIUS;
      for (const car of cars) {
        // On the robo-taxi depot's ramp it is behind the ground, and the outline drew it through the pavement.
        const ghost = car.inDepot ? null : car.skinRoot?.userData.ghost;
        if (!ghost || car.crashed) continue;
        skinGhosts.add(ghost);
        // A robo-taxi is outlined wherever it is (Tyler, 2026-11-27: "robos don't have a ghost
        // outline when behind buildings"). The radius is a *collision* warning, sized for things
        // the taxi might hit; a robo-taxi is a rival the player is racing to a rider, and the one
        // it matters to track is usually the far one, past GHOST_RADIUS, heading for a kerb.
        if (car.robo) {
          ghost.set(smoothstep(envelope) * GHOST_OPACITY);
          liveSkins.add(ghost);
          continue;
        }
        const dx = car.x - taxi.x;
        const dz = car.z - taxi.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > limit) continue;
        ghost.set(smoothstep(envelope) * GHOST_OPACITY * smoothstep((GHOST_RADIUS - Math.sqrt(d2)) / FADE_BAND));
        liveSkins.add(ghost);
      }
    }
    for (const ghost of skinGhosts) if (!liveSkins.has(ghost)) ghost.set(0);
    return liveSkins.size;
  }

  /**
   * Must run AFTER traffic.update() — it reads the matrices that composed this frame. A frame
   * behind, at 18.7 u/s, is 0.31 units ≈ 2.4px of rim sliding off its own car (0.38 units ≈ 2.9px
   * at the top of overdrive), which reads as the outline being broken rather than as lag.
   */
  function update(dt) {
    // Not gated on `taxi.boost`. A contact only costs anything while boosting, but the whole
    // point of a warning is to inform the decision to press the button, not just to accompany it —
    // a player who never sees the hidden car until they're already committed gets no benefit from
    // the outline. `crashed` still cuts it: a wrecked taxi has nothing left to warn — and so does
    // `staged`, where the taxi is shut in its garage during the opening vignette and every ghost
    // in range is a car it could not reach and the player is not being asked to look at.
    const want = !taxi.crashed && !taxi.staged ? 1 : 0;
    const step = dt / GHOST_FADE;
    state.strength += Math.sign(want - state.strength)
      * Math.min(Math.abs(want - state.strength), step);

    // Off means *gone*, not transparent. A mask writes no colour at all, so fading its rim to zero
    // leaves it stamping the stencil every frame regardless — and a stamp that outlives the effect
    // goes on hollowing out whatever rim draws after it. Dropping the counts is also the only way
    // the pool costs nothing while the player isn't boosting, which is most of a run.
    if (state.strength <= 0.002) {
      state.strength = 0;
      state.active = 0;
      state.cars = 0;
      state.trucks = 0;
      state.skins = 0;
      for (const pool of pools) pool.clear();
      updateSkins(0);
      return;
    }

    found = 0;
    scan(ambient, poolFor);
    scan(trucks, truckPool);

    const fade = smoothstep(state.strength) * GHOST_OPACITY;
    for (let slot = 0; slot < found; slot++) {
      const { car, dist, pool } = near[slot];
      pool.trace(car, fade * smoothstep((GHOST_RADIUS - dist) / FADE_BAND));
    }

    state.cars = carPool.commit();
    for (const pool of Object.values(classicPools)) state.cars += pool.commit();
    state.trucks = truckPool.commit();
    state.active = found;
    state.skins = updateSkins(state.strength);
  }

  return {
    update,
    state,
    // Named the way the probe and any future readout want them: the car pool's three meshes under
    // the names they have always had, the truck pool's four alongside.
    bodyMask: carPool.masks[0].pooled,
    wheelMask: carPool.masks[1].pooled,
    bodyRim: carPool.rim,
    alphas: carPool.alphas,
    truckCabMask: truckPool.masks[0].pooled,
    truckBoxMask: truckPool.masks[1].pooled,
    truckWheelMask: truckPool.masks[2].pooled,
    truckRim: truckPool.rim,
    truckAlphas: truckPool.alphas,
  };
}
