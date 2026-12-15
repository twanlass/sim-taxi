# The native port — Swift + Metal

> **Status: in progress, on a branch (PR #941).** The web game is still the game, and the App Store
> build is still the WKWebView shell in `ios/` ([ios.md](ios.md)). The native app lives beside it in
> `native/RocketRides/` under its own bundle id. It replaces nothing until it is trusted.

This page is the plan and the ledger for the port. Each slice ends in something that runs on a
phone and one committed comparison sheet. When a slice lands, its section here is updated to say
what it actually did.

## Why

The spike (`native/MetalSpike/`, PR #941) answered the GPU question before any of the game was
ported. On tdub (iPhone 16 Pro) at 3x with shadows on at 60 Hz, all runs from a cool start and all
staying cool:

| | GPU ms / frame (median) |
|---|---|
| WebGPU build, fares scene (Metal System Trace over USB, union of GPU intervals) | ~18–19 |
| spike: city, flat colours | 8.05 |
| spike: + the lite uber shader, ported line for line | 10.66 |
| spike: + the game's half-res AO | 12.06 |

The WebGPU frame still draws things the spike does not: glow, the rim line, hemisphere and Phong
lighting, fog, the colour grade and water. The honest expectation is therefore a **20–30% GPU saving
once the look is complete**, not the 2.5x the bare spike showed.

What native is expected to buy, roughly in order of how sure we are:

1. **Load time.** A repeat web load spends ~70% of its ~2.8 s building WGSL in JavaScript (312 node
   builds). A first load after an update adds ~7 s of serial Metal pipeline compiles
   ([testing.md](testing.md#how-long-the-boot-takes--boottimemjs)). Native has none of this. Shaders
   are compiled by Xcode into a `.metallib`, pipelines are built once from it, and the static city is
   a baked file read straight into one `MTLBuffer` instead of being generated.
2. **Frame pacing.** `CADisplayLink` with `preferredFrameRateRange` up to 120 Hz, and frames that are
   not waiting on a web process and its compositor. iOS's compositor took 28–45% of GPU occupancy in
   the web traces.
3. **GPU time.** About 20–30% per frame, from the numbers above.
4. **Heat.** The web build goes from nominal to serious within one run and then throttles to
   35–45 fps. Less GPU work, and no compositor tax, should buy time before that happens. This is the
   least certain item until slice 3 puts a playable build on tdub.

## What is being ported — the survey

Counted on `main` @ 49b048b2 (2026-12-14):

| | |
|---|---|
| JavaScript under `src/` | **152,124 lines**: game 79.7k (208 files), city 24.1k (47), geometry 12.5k (39), sim 10.1k (3; `traffic.js` alone is 9.0k), util 6.5k (28), workshop/lab/talk 5.6k (not ported) |
| `main.js` (wiring, frame loop, HUD glue) | 11,806 lines |
| `index.html` (HUD markup + CSS) | 3,927 lines, 3,382 of them one `<style>` block |
| URL parameters (`params.md` rows) | 371. Most are `?x=classic` toggles that the port does not carry. |
| Hand-written GLSL (WebGL path) | 108 shader literals in 24 files, plus `onBeforeCompile` patches in 33 files |
| TSL / WebGPU node files (the path phones run) | 40 files. **The port follows these**, not the GLSL. |
| Post passes, WebGPU path | frame + fill share (MRT), AO estimator, AO composite, bloom (downsample chain), rim line, CRT, rain on the lens, the wet road's mirror, sharpen |
| Off-screen maps | two shadow maps (`splitshadow.js`), the AO buffer, the bloom chain, the mirror, the rim depth, capture targets. `RenderTarget` is constructed in 12 files. |
| Textures made in code | 9 `CanvasTexture`s (graffiti, billboard posters, labels), 10 `DataTexture`s (colour-grade LUT, noise, road paint) |
| Sounds | 90 files, 9.8 MB of `assets/audio/*.m4a`, mixed by `game/sfx.js` ([audio.md](audio.md)) |
| Libraries | one: three r0.180. No physics engine and no UI framework; everything else is in the repo. |

## The playbook

This is the one the Sheep port proved, applied here.

- **The web stays the lead.** Features keep landing on the web. The port chases a named web commit,
  and the ledger below records which one each Swift file matches.
- **Bake what stands still, from the web's own builders.** The city is never regenerated in Swift.
  `tools/exportscene.mjs` runs the real game headless and writes the city's meshes (positions, normals,
  vertex colours, the uber shader's `aMat`, indices, instance matrices) into one binary file. Each
  baked file is read back and checked against known values (vertex and draw counts, a hash), and two
  runs must give identical hashes.
- **Port what moves, file for file.** `src/sim/traffic.js` becomes `Sim/Traffic.swift`, with the same
  names, the same constants (same values, same comments) and the same order of operations. A port
  that cannot be diffed against its source by eye cannot be kept in step with it.
- **Parity by numbers, not by eye.** Looks are compared at fixed *stations*: seeded, frozen frames
  rendered by both the web and the app from the same camera. They are scored as a mean absolute
  difference per channel, /255. Motion is compared by seeded traces: the web and the app step the
  same `?seed`/`?run` at a fixed 1/60 s and dump the same state (car positions, signal phases, the
  taxi) every N steps, and a tool diffs the two.
- **Slices in order of risk.** Each slice ends in something that runs on the phone and a committed
  comparison sheet: one ≤1600 px JPEG in `native/RocketRides/shots/`, small enough to open on a
  phone.

## Where things live

| | |
|---|---|
| `native/RocketRides/` | The app. Generated by XcodeGen from `project.yml`; the `.xcodeproj` is git-ignored. |
| bundle id | **`com.twanlass.rocketrides.native`**, a development id of its own, so the App Store / TestFlight app (`ios/`) is never touched |
| `native/RocketRides/RocketRides/Render/` | Metal: the renderer, passes, `.metal` shaders |
| `native/RocketRides/RocketRides/Sim/`, `Game/`, `City/` | Ported JS, one Swift file per JS file, same names |
| `native/RocketRides/Data/` | Baked files the app ships: `city.bin` (`tools/bake.mjs`), `sim.json` (`tools/simstate.mjs`) and `ambient.json` (`tools/ambientstate.mjs`). Generated and git-ignored. |
| `native/RocketRides/stations/` | **Test data: kept out of the bundle.** Station dumps and the web's own stills. Pushed to the phone at test time (`devicectl device copy to`) or read by the simulator from a path. |
| `native/RocketRides/shots/` | The committed comparison sheets, one per slice |
| `native/MetalSpike/` | The GPU spike. Kept as the measuring stick; not developed further. |

## Launch arguments

The app reads these through `UserDefaults` (`-name value`), as the spike does:

| | |
|---|---|
| `-station <path>` | Load a station dump (camera, sun, time of day, frozen movers) instead of starting a run |
| `-still <path>` | Render one frame offscreen to a PNG and quit. `-stillw`/`-stillh` set its size (default: the station's own). |
| `-play` | Start a run (from slice 3) |
| `-seed <n>`, `-run <n>` | As `?seed`/`?run` on the web |
| `-fixedstep 1` | 1/60 s per frame whatever the display does, as `?fixedstep` |
| `-live 0` | Draw the station's frozen frame alone. On by default except for `-still`, so the parity stills stay frozen. |
| `-warmup <s>` | Run the traffic this long before the first frame (a live still: `-still x.png -live 1 -warmup 12`) |
| `-duration <s>`, `-tag <name>` | Timed run that prints a `SUMMARY` line and writes `Documents/summary-<tag>.json`, as the spike does |
| `-scale`, `-fps`, `-shadows`, `-ao`, `-bloom` | Render knobs for A/Bs. The defaults are the game's look. |
| `-hud 1` | The timing overlay (fps, GPU time, thermal state). Off by default now that the game's own HUD is up. |
| `-uipreview <state>` | The 2D interface over fake data (`UI/UIPreview.swift`; states listed at its top). The game is left alone. |
| `-pickup 1`, `-wide <k>` | Stills aids: hop the taxi to the first rider; widen the camera by `k` |

## What the app adds that the web lacks

So that a report does not call these mismatches:

- an on-screen timing overlay (fps, GPU ms, thermal state) behind `-hud 1`, and the `SUMMARY` lines;
- `-still`/`-station`, which render without a run;
- 120 Hz when asked for (the web caps at the display's rAF rate, with `?fps` for 60);
- memoryless depth and MSAA resolve on tile memory, which have no web equivalent and change no pixels.

## The slices

### 0. Harness: done

What it is now:

- **Deterministic web, behind flags that are off by default.** `?fixedstep` makes every frame
  exactly 1/60 s. `?seedrandom=N` swaps `Math.random` for a seeded mulberry32 before any module runs:
  `util/determinism.js` is boot.js's first import. Shot mode already pins `?seed`/`?run`, warms the
  sim to a set moment and holds every clock. `__taxi.station()` reports the frame's seeds, its hour
  and its weather.
- **`tools/rrsc.mjs`**: the scene file shared by every tool. Version 3 keys each draw by a hash of its
  geometry, world matrix and instance matrices.
- **`tools/bake.mjs` measures what stands still.** It runs the game at `?fixedstep` on shot mode's
  city seed (71624) and keeps the draws whose key is unchanged at three moments, four game seconds
  apart. It leaves out a short, commented list of things that stand still but move later (street
  furniture a car can knock over, the drawbridge, the lamp pools) and effects with shaders of their
  own. Result: **64 draws, 69 geometries, 104k triangles, 14.3 MB**, from 13 s of headless WebGPU.
  Two bakes in fresh browsers give the same sha256. The file is read back and checked: every offset
  inside the blob, every index inside its geometry, no non-finite position, and the ground,
  buildings, river and props all present.
- **`tools/stations.mjs`** draws four shot-mode stations on the web (WebGPU, 852x393 points at 2x,
  phone tier, AO on): `city` (shot 0), `river` (14), `depot` (34) and `pond` (30). Each writes the
  web's own frame (`web.png`) and a `station.bin`: camera, sun, hemisphere, clock, and the ~195 draws
  that are not in the bake. Each station checks that it finds all 64 of the bake's draws in its own
  scene, and every station finds 64/64.
- **`tools/paritysheet.py`** scores each station as the mean |web − app| per channel, /255, and draws
  the sheet: web | app | the difference amplified 4x.
- **The app** (`native/RocketRides/`, started from the spike's renderer) reads `city.bin` from its
  bundle and a station from `-station`. It draws it live, or as one still with `-still`.
  `tools/stills.sh` draws every station in the simulator.

The first sheet, drawn with slice 2's spike shader, scores a **mean of 32.9/255** (city 50.9,
river 35.9, depot 24.6, pond 20.2): `shots/slice0.jpg`. The geometry lands where the web puts it.
Everything that differs is the look, which is slice 1.

### 1. The full look: done

**A mean of 1.75/255 on the four stations** (city 0.99, river 1.78, depot 2.11, pond 2.13), against
a target of ≤2: `shots/slice1.jpg`. What the app draws now, each from the WebGPU node files:

- **Lighting**: three's Lambert terms with the `1/π` it normalises by, the hemisphere, and the prop
  materials' shadow tint (`util/gpumaterial.js`). The shadow is one hardware-bilinear compare off a
  normal-biased receiver (`splitshadow.js` at softness 0), each caster culled by its material's
  `shadowSide`. One 4096 map stands in for the static 4096 and the fitted dynamic 1024.
- **The frame in display space.** The target is `bgra8Unorm`, not sRGB, because every web material
  ends display-encoded and blends there. The sky dome, the haze, the edge fog bank (`gpufog.js`,
  shaded sides and regions) and the colour grade (the 33³ LUT, exported as floats) all follow.
- **The uber layer** (`ProcMat.h`), the **painterly ground** (`util/gpupaving.js`: the paved
  junction, the pixel asphalt; the painted road texture is zero in the shipped game and not ported),
  **textures** (grass and leaf atlases cut at their `alphaTest`, posters), and the **water**
  (`city/gpuwater.js`, the smooth style: the river's refraction, channel reflection, bridges and
  caustics, and the still-water shelf for the pond, rink and lake).
- **The last pass**: AO, the **bloom** (the glow attachment, its three-level chain, the `exp`
  shoulder) and the **CRT** screen, at time 0 for a still.

Two things the measuring taught:

- **The reference has to be drawn on the same kind of GPU.** The game's noise is
  `fract(sin(x) * 43758.5)`, and a sine that differs in its fifth decimal place gives an unrelated
  hash. Against SwiftShader the fog bank alone was 4.7/255 of the city station's 7.7: same shape,
  none of the same billows. `tools/stations.mjs --adapter hardware` draws the web's stills on the
  Mac's own GPU, which is what the iOS Simulator draws on too, and the whole score fell from 6.1 to
  2.75 with no change to the app.
- **`tools/stations.mjs --look bare`** draws the stations with the post passes off, so the lighting
  could be brought to parity before the look went on top of it.

Left for the slices that own them: the fare marker's pie (slice 4; it draws as its black glass now),
lit windows and interiors (`util/gpupaint.js`), cloud shadows (off in fair weather, slice 8), the
rim line (off in shot mode).

### 2. The road network and ambient traffic: done

**A ten-minute run of 24 vehicles traces the same to 1e-9 on both sides**, and every vehicle mesh's
instance matrices and colours come out identical too: 24 meshes, a difference of 0. In the
simulator the traffic drives over the city station's frozen frame (`shots/slice2.jpg`).

- **The network is baked, not regenerated.** `tools/simstate.mjs` builds the layout headless and
  writes `Data/sim.json`: the grid's state (arterials, closed segments, the river row and its
  crossings), every node, lane and turn with its curve's own parameters, and the vehicles' rig
  (where each wheel, lamp and bumper sits on its car, and the paint). `Sim/RoadNet.swift` reads it
  and answers what `roadnet.js` answers (`phaseAt`, `laneSignal`, the grid adapters).
- **`Sim/Traffic.swift` is `sim/traffic.js`'s ambient model, line for line**: spawning (the same
  rng draws in the same order), car following, the all-way stops the signalised junctions run as by
  default (`SIGNAL.stopSigns`), the ring roads' give-way, left-turn yielding, full exit lanes, the
  turn through a junction, the turn signals (which draw from the rng too, so they had to be ported
  for the trace to hold) and the pose. `Sim/Vehicles.swift` is the render pass (`writeAmbient`,
  `writeLight`) as instance data the renderer uploads each frame.
- **The check**: `node tools/trace.mjs --out web.jsonl --matrices web.json` runs the web's traffic
  in Node; `native/RocketRides/tools/simtrace/build.sh` builds `Sim/` as a Mac tool that writes the
  same (`build/simtrace Data/sim.json 600 60 native.json > native.jsonl`); `--diff` and
  `--diff-matrices` compare.
- Two things that had to be exactly right for the numbers to be zero rather than small: JS's sort
  is stable and Swift's is not (the lane queues and the look-ahead sort on ties), and `Math.round`
  rounds halves up where Swift's `.rounded()` rounds them away from zero.

Not here yet, and inert in an ambient run because nothing sets them: the taxi (slice 3, and its
frozen station copy is hidden in live mode), the boost and everything it gates, police and racers,
U-turns, the pull-over, knocks, crashes and the wreck parts, running lights at night (`running` is
0), the drawbridge's lane closures (`setClosedLanes`), and the difficulty's car count (the run
keeps the 24 it starts with).

### 3. The taxi and Joystick-mode controls: done

The app runs the game's own loop now, with no `-station`: `Game/Game.swift` is main.js's `tick()`
in the web's order, stepped at a fixed 1/60, over the baked network and **the kit**.

- **The kit** (`tools/kit.mjs` → `Data/kit.bin`): the whole scene as a node tree, with every mesh
  the city bake does not hold, hidden ones and empty pools included. `Render/Kit.swift` is its scene
  graph: game code poses nodes by the `.name` the web gives them, clones pooled ones, and paints
  them through `tint`, `opacity` and `glow`. Regenerate it whenever a `.name` is added on the web.
- **What the renderer gained for it**: one draw per shown node; pools the game fills by name
  (`InstanceSet`: matrices, colours, per-instance alpha); meshes rewritten each frame
  (`DynamicGeometry`, with vertex alpha); additive blending; the seen-through outlines (a stencil
  in the frame's depth: mask, rim and stamp states); the road's wear map; the water's and the fog
  bank's clocks. `docs/native-porting.md` states the contract a ported module can rely on.
- **Driving**: `Game/FreeDrive.swift`, `FreeCollider.swift`, `Boost.swift`, `Joystick.swift`,
  `PedalZones.swift`, with the collider's boxes and edges baked by `tools/gamestate.mjs` into
  `Data/game.json`. Trig goes through `Game/JSMath.swift`: Apple's libm differs from V8 in the last
  bit often enough to end a drift on one side only.
- **The camera**: `Game/Camera.swift` is `createCityCamera` whole; the follow rung of main.js runs.
- **Controls**: an interim touch layer in `App.swift` (left half the stick, right half the pedals)
  until the HUD's own stick and pedals land with slice 7.
- **Proof**: `tools/freetrace.mjs` against `native/RocketRides/tools/freetrace`: ten scripted drives
  (straight, corners, walls, drift, U-turns, Big Air, Mega Air over the drawbridge, reverse, the fog
  edge, hand-offs), every frame, worst difference 1.8e-15. The collider agrees with the live game on
  3,710 distance probes. The frozen kit against the web's own frame at the bake: 4.68/255
  (`-frozen 1`, `build/kit-web.png`).
- **Approximated**: one baked city (seed 71624) and one baked look; the traces drive a scripted
  drawbridge, not the real cycle; canvas-made textures (the garage's sign, a billboard) are blank.

### 4. The fare loop: the loop runs; the HUD and the marker's look are still to come

The fare board runs in the app, in main.js's order (`Game.updateFares`, after the drawbridge),
over Story's Friday as a fresh install opens on it (`game/days.js` `DAYS[0]`: 150 s, $150, no
bank, no race), with Joystick mode's collect-by-driving-up (`setSteered(true)`).

- **Ported, file for file** (`Game/`): `Route.swift` (every `find*`, `planOrigin`, the path
  helpers), `Difficulty.swift`, `ComboMeter.swift`, `Waves.swift`, `Sightline.swift`,
  `Urgency.swift`, `Fares.swift` (the module level and the types) and `FareSystem.swift` (the
  system), `FareMarker.swift`, `TargetRing.swift`, `FarePerson.swift` (the rider's poses and the
  curse bubble; the people rig's figure is `Person.swift`), `TaxiDoor.swift`, `SelectPop.swift`,
  `BoostMeter.swift`, and the pose side, `FaresPose.swift`, which finds each slot's meshes under
  `fareSlot<n>` in the kit. `ShiftBar.swift` (Arcade's wave bar, as state) is ported but untraced and not yet wired;
  `Pick.swift` (a tap on a fare, as a screen-plane rectangle test) is wired, below.
- **`tools/farestate.mjs` → `Data/fares.json`**: what the board asks of the built city: the park
  and river blocks, the sightline height field `cornerSeen` reads, the three tap sites' boxes, and
  the constants the fare modules derive from mesh builders Swift does not port.
- **Proof**: `tools/faretrace.mjs` against `native/RocketRides/tools/faretrace` (its header has the
  commands): difficulty, combos, waves, the boost gauge, sightlines, routes, paths, and 25
  scripted runs of the whole board (Story's four days, Arcade, the classic race, endless, idle,
  tapped, wrecked, pinned clocks, naps, the bank) at 1/30 — **32 sections, every one exact (worst
  difference 0)**. Run against the merged tree, 2026-12-15.
- **In the app**: riders spawn, their discs run green to red, a rider let go is a strike, the
  third ends the run (`build/out` from `-steps 10000`). Shot: `shots/fares.jpg` (`-steps 1500
  -wide 1.8`; `-wide k` draws a still k times wider).
- **Approximated, or not yet**: the HUD (money, clock, strikes, combo) is slice 7's, so the
  events print as `[fares]` lines; the run end is the shell's, so a run that ends starts again
  4 s later; `failed` does not wreck the taxi (the crash sequence is slice 5's); the robber's
  and Santa's kits are not in the kit (the web builds them on demand). The other `// LOOK:` items
  in `FaresPose.swift` (the rings' sweep, the select pop's emissive, the fades) are still open.
- **The crystal's pie** is drawn by the renderer itself (flag 65536 in `Shaders.metal`):
  `tools/rrsc.mjs` exports the pie geometry's `fillXY` as its uvs and `pieWall` as a float a
  vertex, and marks the draw `pie`; `FaresPose` puts `uFill` on the node (`KitNode.fill`). It is
  `geometry/gpumarker.js`'s pie branch with `uFillLow` at 0, which is all the pie ever sets: the
  part left is the lit crystal, the eaten part a flat black at `PIE_EATEN_ALPHA` with no glow, and
  a wall draws only on the cut. Checked by eye against a web still of the same rider.
- **Taps on riders** (`Game.tap`, `Pick.swift`): a touch that lands on a fare's tap target is a
  tap rather than the stick or a pedal, and runs main.js's pick handler for fares (L4945-5014). In
  Joystick mode `routeTo` answers true without routing, so a tap directs the rider (the select
  pop, the band's colour) and a tap on a waiting rider with someone aboard turns them down. The
  ray comes from `CityCamera.ray`. Checked by tapping a rider in the simulator. Untraced: the
  web orders a fare's hit against every other pickable (parcels, the depot, the burger joint).
- **The route band** (`Game/RouteLine.swift`, game/routeline.js): `bandTriangles` and the band's
  update, traced with the paths (`faretrace`'s `path` section now carries every path's triangles
  at both widths, exact), and main.js's `steerGuide`, so in Joystick mode the band runs from the
  taxi to the drop-off while a rider is aboard. The web's `aDist`/`aSide` ride in the
  DynamicGeometry's colour channel and its shader is `Shaders.metal`'s flag 131072, with the
  uniforms on the `route-line` node (`KitNode.shade`, `params`). `-pickup 1` (a test aid) hops the
  taxi to the first rider so a still can show a ride: `shots/route.jpg` (`-steps 100 -wide 1.3`).
- **A web still under `?dev` has the clocks stopped**: main.js L2481 pauses the board for
  `debugMode`, the tutorial's lines, the opening's visit and the lock beat. The app has none of
  those yet, so its clocks run from the first frame; wire `setPaused` the same way when they land.

### 5. The rest of the city's life

Cops, the cruiser, the robbery, the street race, the drawbridge and boats, the L train, people and
scatter, crashes, the wreck, the replay and the iris.

#### Crashes, the wreck, the replay and the iris (`native-crash`): ported and traced, not wired

Thirteen crash modules, each a file-for-file port of the web's, **every one agreeing with the web to
1.2e-13 or better** (state) and 9e-16 (Float32 buffers). Not called from `Game.tick` yet: wiring is
below.

| Swift (`Game/`) | Web | Trace | Worst diff (state / buf) |
|---|---|---|---|
| `Blast.swift` | `game/blast.js` | 184 samples: every style (and an unknown name), fires with and without paint, at rest and at speed, landing shocks, burns on moving shells past `MAX_BURNS`, every pool wrapped, `tyreAt` | 3.6e-15 / 1.4e-16 |
| `Wreckage.swift` | `game/wreckage.js` | 281: four shells (taxi, struck copy with `hideBefore`, a truck, level), scrubbed like the replay, smoulder puffs, `clear` | 8.9e-16 / 0 |
| `Ejection.swift` | `game/ejection.js` | 2097: a throw from every junction of the real city (blocks, edge, river all hit; `throwScale` below 1 covered) | 4.4e-16 / 0 |
| `Windshield.swift` | `game/windshield.js` | 149: the taxi's (runSeed+919, flash) and the struck car's (runSeed+921, no flash) | 0 / 0 |
| `Replay.swift` (`Tape`, `CrashReplay`) | `game/replay.js` | 331: the tape over pools that come, go, park and jump, a pool only a rescan finds, `boat-wake` excluded, a late child node; start refused twice; three cuts played out on uneven wall steps over the real sightline field; a second crash skipped mid-cut; `reset` | 0 / 8.9e-16 |
| `IrisOut.swift` (`IrisOut`, `enum Iris`) | `game/iris.js` | 279 | 1.1e-13 / 0 |
| `HitCue.swift` | `game/hitcue.js` | 1044: every `?hitcue` mode | 0 / 0 |
| `TaxiDamage.swift`, `TaxiDamageRig.swift` | `game/taxidamage.js`, `geometry/damage.js`, `geometry/taxi.js` `buildDamage` | 305: tiers 0 to 3, sparks, dust, the hood, both mirrors | 2.2e-16 / 0 |
| `CarDamage.swift` | `game/cardamage.js` | 431: 24 cars, 322 spark calls, the pool full, bumpers, boots | 1.8e-15 / 3.3e-16 |
| `RepairFx.swift` | `game/repairfx.js` | 901: on the real garage site (runSeed+135) | 0 / 0 |
| `Vanish.swift` | `game/vanish.js` | 91 | 8.9e-16 / 0 |
| `CrushSlowMo.swift` | `game/crushslowmo.js` | 401 | 0 / 0 |
| `Hydraulics.swift` | `game/hydraulics.js` (the street racer's bounce) | 601 | 0 / 0 |

`Impact.swift` and `Arrest.swift` came in with the integration line and are traced there
(`ambienttrace`, `arresttrace`: zero). `Game/CrashMath.swift` is what the crash modules share:
`CrNode` (an `Object3D` stand-in with `tint` and `opacity` for what the web writes through a
material), `CrashPool` (an `InstancedMesh`: Float32 matrices, colours and named extra attributes,
`set()` for the renderer), `CrDummy`, `CrF32` and `CrashPalette`.

```
node tools/crashtrace.mjs                              # the web side, into native/RocketRides/build/crash/
native/RocketRides/tools/crashtrace/build.sh           # the Swift side (build.sh Blast Replay: just those)
(cd native/RocketRides && build/crash/crashtrace build/crash)
node tools/crashtrace.mjs --diff                       # one line per module
```

The harness is `ambienttrace`'s (main.swift, TraceOut.swift, `t.input` → `<module>.in.json`); a
Swift trace names the files it needs on `// deps:` lines. `tools/crashtrace/lib/dom.mjs` is the
fake page hitcue and iris need (elements, `performance.now`, and `toFixed` recorded so CSS
strings compare as numbers).

**Approximations and gaps:**

- **No kit bridge yet.** Shells, the taxi's damage parts and the ejected driver are `CrNode`s;
  nothing copies a `CrNode` tree onto kit nodes yet (comments that used to call it `CrashKit` now
  say so). `traffic.wreckShell` returns a `WreckShell` (pose + car), not a group: the integrator
  builds the `CrNode` from it, with the car's paints as `materials:` for `Wreckage.take`.
- **The ejected driver's own rest pose** (`createPerson`'s default limbs) is not ported, so the
  trace emits the limbs from the second sample on.
- **`game/boxspill.js` is not ported** (a wrecked box truck's cargo, `boxSpill.wreck` in
  `onImpact`, `boxSpill.hit` in `onBump`).
- **Looks are `// LOOK:` notes**, as with the ambient effects: blast's five pools (the puffs'
  `fireFinish` shader and `aFire`), the windshield's flash, the wreck's scorch (`CrNode.tint`) and
  fade (`opacity`), the iris's mask (`IrisOut.painted`: centre, radius, black), the hit cue's chip
  and edge (`HitCue.drawn`), the replay's cut flash (`ReplayOverlay.cutFlash`), vanish's fade.
- The replay's yaw picker uses `REPLAY_SKYLINE_CEILING` (20.5, `city/buildings.js`), not
  `Sightline.CEILING`; they are the same number.
- **The taxi's group is posed from `traffic.taxiPose` only while `!taxi.crashed`**; the web's
  traffic stops writing it then and `TaxiDamage.update` and the wreck own it. A port that poses it
  every frame moves the wreck (the trace caught 0.059 on frame 840).

**Wiring (main.js, in its order):**

- *Construction* (main.js L2958-3087, L4095-4203): `Blast(Rng(runSeed + 88))` then
  `setStyle(DEFAULT_WRECK_STYLE)`; `RepairFx` with `garage.site`, `Rng(runSeed + 135)`, the
  sparks and dust; `Wreckage(smoke:)` → `dust.add(x, z, taxi.yaw, 0.5, 0.45, wreckSmoke, y)`;
  `Ejection`; `Windshield` twice (runSeed+919 with flash, +921 without); `Tape(pools:roots:)` over
  every dynamic pool but `boat-wake` and `traffic.drawnRoots`; `CrashReplay` with `hide: [clouds]`,
  `scrub: [ejection, windshield, struckGlass]`, `onImpact: sfx crash 0.75`, `lastHold: (Iris.HOLD_MS
  + Iris.SHUT_MS + Iris.BLACK_MS) / 1000`, `heightAt: Sightline.heightAt`; `TaxiDamage` (rng is
  `Math.random`); `CarDamage(Rng(runSeed + 137))`; `HitCue` only under `?hitcue`; `Vanish` and
  `CrushSlowMo` for the crush; `IrisOut` unless `?iris=classic`.
- *`collisions.onBump`* (L4133-4170): `hitCue.hit`, combo, shake, sfx, `impact.fire(x, z,
  closing)`, the sparks and dust bursts, `taxiDamage.hit(x, z, rearEnd:)`, `carDamage.hit(other, x,
  z, closing:)`, `boxSpill.hit`.
- *`collisions.onImpact`* (L4279-4400): `blast.fire` for the taxi (taxiBody paint, its yaw and
  speed) and the struck car (`speed * STRUCK_SHOVE`), `dust.wreckSmoke` only if
  `blast.wantsCollar()`, `taxiDamage.scuff`, `wreckShell` + `wreckage.take` for both, ejection +
  windshield + `breakScreen` when `closing >= EJECT_CLOSING`, the struck car's glass, `blast.burn`
  on both shells (0.85 for the struck one), then `replay.arm(t0: simClock, x, z, yaw)` and a forced
  tape sample this frame.
- *Crush landings* (L4203-4270): `crushBang` per car, `crushSlowMo.start`, the pops,
  `crushVanish.update(dt)`; `crushSlowMo.scale(now, pops)` multiplies the sim dt (L9287).
- *Frame loop:* the replay block first, on the wall clock (L9255-9275: `replay.start()` once
  `REPLAY_LEAD` has passed, `replay.update(wallDt)`, the iris tracking the taxi through the last
  cut); then in the sim step `blast.update`, `repairFx.update`, `wreckage.update`,
  `ejection.update`, `windshield.update` ×2 (L9392-9401), later `impact.update`,
  `taxiDamage.update`, `carDamage.update` (L9638-9642), `hitCue.update(dt, taxi)` (L9896), and
  last `tape.record(simClock, tapeImpact)` while the run is on or a replay is armed (L10351).
- *The fare loop:* a `failed` strike does not wreck the taxi yet (slice 4's note); when it does,
  it goes through the same `onImpact` path. `IrisOut.start` comes from the run-end beat (L6500).
- *Reset* (L8807-8888): `crushSlowMo.reset`, burn the blast and impact out (`BURN_OUT_STEP`),
  `carDamage.reset`, `replay.reset`, `tape.reset`, `hitCue.clear`.

### 6. Audio, haptics, Game Center and the thermal governor

Audio is an `AVAudioEngine` player pool with `sfx.js`'s mix table, reading the same files from
`assets/audio` by reference.

### 7. The shell

Title, splash, menus, settings, Story days and Arcade waves, run end, scores, saved progress.

**The 2D interface is merged (from `native-ui`) and the in-run HUD is wired.** `UI/` is SwiftUI
over the Metal view (`GameOverlay`), driven by one `HUDModel`; `-uipreview <state>` shows every
screen over fake data, and `shots/ui-*.jpg` are those screens. What reads the live game
(`UI/GameBridge.swift`):

- **Controls:** the HUD's stick and pedals drive `Game` (`GameDriveActions`), and replace the
  interim halves-of-the-screen layer except for taps on riders, which App.swift still takes first.
- **HUD:** a Story run on Friday is assumed (`startRun`: `Fri`, $150 goal, 2:30 shift), as the
  fare loop is configured. Each frame `feed` puts money, the shift clock, strikes, the taxi's place
  on screen and the fare pointers (a waiting rider's kerb with its pie, or the drop-off of the one
  aboard, in `fares.colorOf`). A delivery pops its pay (`popEarning`, or `popComboPayout` when the
  combo paid) and the counter rolls when the pop lands. `shots/hud.jpg` is one after an $11 drop.
- **Not yet wired:** the title, backstory, day cards, pause, run end and scores (the game still
  restarts by itself 4 s after a game over), speech bubbles, the combo meter, the cargo chip, the
  siren glow. These wait on the opening, modes and story ports that own the events behind them.
- **Merge fixes:** the UI branch's `BoostMeter.swift` duplicated `Game/BoostMeter.swift` (the traced
  one, kept; its `State` is now `Equatable`), and its `ComboMeter.swift` is `ComboMeterDisplay.swift`
  so the two file names don't collide. `project.yml` turns off the app icon, as the asset catalog
  holds only the two HUD pictures (`tools/uiassets.mjs`).

### 8. Weather

Rain, snow, the squall, lightning, and any effects still left over.

## Beside the slices: the particle effects and the ambient animations (wired)

**Wired into the game (2026-12-15)**: `Game/GameFx.swift` owns the lot, builds each at main.js's
seed offset, and is ticked from `Game.tick` in main.js's order (`updateEarly` before the taxi
moves, `updateLate` after); its pools and rewritten meshes go to the renderer by name, and its
nodes are posed in `Game.pose`. A kit missing any of its names says so at launch. Shot:
`shots/ambient.jpg` (the taxi under the Loco plume, a cloud bank off the coast). Not yet:
`dark` is passed as 0 until the look state lands, and the `// LOOK:` items below are still open.

Ported ahead of the slices that will draw them, because they are self-contained: each is a web
module with a seed and an `update`, and each can be proven on its own. **Nineteen traces, every one
agreeing with the web to 3e-14 or better** (state) and to 2e-16 (what three holds in
Float32Arrays): `node tools/ambienttrace.mjs --diff`.

- **The taxi's trail** (`Game/`): `Skidmarks.swift` (both pools, as the vertex arrays the web
  rewrites), `Dust.swift`, `Spray.swift`, `Flames.swift`, `Sparks.swift`, `LocoFlame.swift`,
  `Impact.swift`, `Glint.swift`, `Carry.swift`, and **`TaxiFx.swift`**: main.js's own glue
  (`layRubber`, `stampRearRubber`/`stampAllRubber`, `freeWallSparks`, `wetTyres`, `pondSplash`,
  `kickDust`, and the effects half of `traffic.onTaxiLand`), which reads the taxi `Car` and calls the
  effects. Where main.js plays a sound, buzzes or shakes the camera, `TaxiFx.onEvent` is called
  with the same arguments.
- **The ambient city**: `Clouds.swift`, `Flyover.swift`, `Chopper.swift`, `TubeMan.swift`,
  `Crane.swift`, `Signs.swift` (the burger sign, the vet's, the depot's neon, door and lamp, the
  graveyard's mist, the roadside lot), `ManholeSteam.swift`, `Leaves.swift`, `TreeSway.swift`, and
  `Foliage.swift` (main.js's `driveThroughFoliage`).
- **`Game/ThreeMath.swift`** is the three.js maths these lean on, operation for operation:
  `Object3D.updateMatrix` on any Euler order (`Dummy`), `Quaternion.setFromUnitVectors`,
  `setFromRotationMatrix`, `slerp`, `Matrix4.lookAt`, `Color.lerp`, the sRGB transfer, and
  `F32Array`, which reads as a double and stores as a float the way a `Float32Array` does.
- **`tools/ambientstate.mjs` → `Data/ambient.json`**: what an effect reads off the built city and
  Swift cannot regenerate. One section per module (`tools/ambientstate/<module>.mjs`): the clouds'
  shapes and lanes, the helipad, the crane's site, the signs' pivots, the manholes, the park's tree
  crowns, every tree and flower bed the taxi can drive through, the taxi's axles and the pond. The
  whole palette goes in as three holds it (linear rgb), so no colour is retyped.
  `Game/AmbientData.swift` reads it.

How each is proven: `tools/ambienttrace/<module>.mjs` builds the real web module in Node at the
web's seed offset and drives it through a scripted sequence at 1/60 (bursts with every option
main.js passes, slow-motion steps, pools wrapping, several minutes of the ambient ones);
`native/RocketRides/tools/ambienttrace/<Module>Trace.swift` does the same with the Swift port;
both write the state and the instance matrices, colours and alphas (or node transforms) every few
steps.

```
node tools/ambientstate.mjs                            # Data/ambient.json
node tools/ambienttrace.mjs                            # the web side, into native/RocketRides/build/ambient/
native/RocketRides/tools/ambienttrace/build.sh         # the Swift side as a Mac tool (about 50 s)
(cd native/RocketRides && build/ambient/ambienttrace build/ambient)
node tools/ambienttrace.mjs --diff                     # one line per module: ok / FAIL, max diffs
```

Things worth knowing before wiring them:

- **The glue traces run main.js's own text.** main.js boots a page and cannot be imported, so
  `taxifx.mjs` and `foliage.mjs` cut the functions out of its source (each cut asserts its
  anchors) and evaluate them over stand-ins. Nothing is retyped, so a change to the glue shows up
  as a failing diff rather than as a stale copy.
- **`Math.random` has to be seeded after the scene is built** in a trace: three draws every
  object's uuid from it. (Skid marks jitter off `Math.random`; so does the impact's spin.)
- **A pool is filled by name**: `dust`, `spray`, `sparks`, `flames`, `leaves`. Each class has
  `instances() -> [String: InstanceSet]`. Geometry the web rewrites is handed over the same
  way, as `geometries() -> [String: DynamicGeometry]`: `skid-marks` and `wet-tracks`
  (`TaxiFx.geometries()`), and `plane-trails`. Things that are posed nodes have `pose(kit:)`; those
  compile but have not run against a kit, because the names this slice added to the web
  (below) are not in `kit.bin` until it is baked again.
- **Looks the renderer does not have yet are marked `// LOOK:`** in the Swift, each with what the
  web shader or material does: the skid marks' rewritten geometry (`positions`, `colors`,
  `indices`), the plane's streamers, the depot's neon colours and door, tree sway's vertex offset
  (four `sway` slots and `swayDir`, keyed on `aEntry.xy`; needed in both depth passes too), manhole
  steam's fragment shader, the glint's shader, the tube man's skinned body, and every opacity or
  colour the web sets on a shared material.
- **City 71624 has no tube man** (its roadside lot is the gas station), so `ambient.json`'s
  `tubeman.at` is null and the app should not build one there. The cloud shapes depend on the *run*
  seed (`tools/ambientstate.mjs --run`), so the kit's cloud meshes and this bake must use the same.

## Waiting on the phone

From 2026-12-14 the slices are built and measured in the iOS Simulator only: the phone is away.
The simulator runs on the Mac's GPU, so its stills are good for parity and its timings mean nothing.
These are the checks that only the phone can answer, to run when it is back:

- GPU ms a frame and fps at each station, against the web build's on the same phone (`?perf`).
- Heat over a ten-minute run, and the thermal governor's steps.
- 120 Hz: does the frame pacing hold on ProMotion.
- Touch feel: taps on fares, the pedals, the Joystick-mode stick.
- Cold launch to first frame (the Metal compile the web pays at boot).

## Ledger

Which web commit each ported file matches. A Swift file whose source has moved on since is
out of date.

| Swift | Web source | Web commit |
|---|---|---|
| `Render/ProcMat.h` | `src/city/procmat.js` (lite tier) | 49b048b2 |
| `Render/Shaders.metal`: AO, bloom chain, CRT | `src/game/gpuframe.js`, `src/game/ssao.js`, `src/game/gpubloom.js`, `src/game/gpucrt.js` | 91374738 |
| `Render/Shaders.metal`: lighting, shadows | `src/util/gpumaterial.js`, `src/game/splitshadow.js` | 91374738 |
| `Render/Shaders.metal`: haze, edge fog, grade, sky | `src/game/gpufog.js`, `src/game/colorgrade.js`, `src/game/scene.js` | 91374738 |
| `Render/Shaders.metal`: painterly ground | `src/util/gpupaving.js` | 91374738 |
| `Render/Shaders.metal`: water | `src/city/gpuwater.js`, `src/city/riverwater.js` | 91374738 |
| `Sim/Rng.swift` | `src/util/rng.js`, `src/util/determinism.js` | b5753cb5 |
| `Sim/Grid.swift` | `src/city/grid.js` (defaults only) | b5753cb5 |
| `Sim/Curves.swift` | `src/city/curves.js` | b5753cb5 |
| `Sim/RoadNet.swift` | `src/city/roadnet.js` (queries; the network is baked), `src/city/river.js` (`deckHeightAt`) | b5753cb5 |
| `Sim/Traffic.swift` | `src/sim/traffic.js`: constants, Loco tuning, signals, closures, the `Car`, the following and passing predicates | 72f5c5c7 |
| `Sim/Air.swift` | `src/sim/traffic.js`: hops, Big Air, Mega Air, the landing bounce | 72f5c5c7 |
| `Sim/TrafficMoves.swift` | `src/sim/traffic.js`: U-turn, handbrake spin, drift and chain, fishtail, slip, `placeCar`/`stageCar`/`releaseCar`, knocks | 72f5c5c7 |
| `Sim/TrafficFleet.swift` | `src/sim/traffic.js` `createTraffic`: spawning, car count, police, guests, skins, wrecks, sealing | 72f5c5c7 |
| `Sim/TrafficUpdate.swift` | `src/sim/traffic.js` `update`: every loop, and the pose (`taxiPose`) | 72f5c5c7 |
| `Sim/Vehicles.swift` | `src/sim/traffic.js` (`writeAmbient`, `writeLight`, `writeLamps`, `paint`, the stop bars, `wreckShell`'s collapse), `src/geometry/damage.js` (`lampSocket`, `lampHang`, `bumperHinge`) | 72f5c5c7 |
| `Sim/Collisions.swift` | `src/sim/collisions.js` | 72f5c5c7 |
| `Sim/Police.swift` | `src/sim/police.js` (state, pose and lamps; no meshes) | 72f5c5c7 |
| `tools/simtrace/main.swift` | `tools/tracescenario.mjs` (the scenario runner, command for command) | 72f5c5c7 |
| `Sim/Traffic.swift` | `src/sim/traffic.js` (the ambient model) | b5753cb5 |
| `Sim/Vehicles.swift` | `src/sim/traffic.js` (`writeAmbient`, `writeLight`, the pose) | b5753cb5 |
| `Game/ThreeMath.swift` | three r0.180 `math/` (`Quaternion`, `Matrix4`, `Euler`, `Color`, `MathUtils`) | 8f2ea6a5 |
| `Game/Skidmarks.swift`, `Dust.swift`, `Spray.swift`, `Flames.swift`, `Sparks.swift`, `LocoFlame.swift`, `Impact.swift`, `Glint.swift` | `src/game/` files of the same names | 8f2ea6a5 |
| `Game/Carry.swift` | `src/util/carry.js` | 8f2ea6a5 |
| `Game/TaxiFx.swift` | `src/main.js`: `layRubber`, `stampRearRubber`, `stampAllRubber`, `freeWallSparks`, `wetTyres`, `pondSplash`, `kickDust`, `traffic.onTaxiLand` (effects); `src/city/pond.js` (`pondDist`) | 8f2ea6a5 |
| `Game/Clouds.swift`, `Flyover.swift`, `Chopper.swift`, `TubeMan.swift`, `ManholeSteam.swift`, `Leaves.swift`, `TreeSway.swift` | `src/game/` files of the same names | 8f2ea6a5 |
| `Game/Crane.swift` | `src/city/crane.js` (`update`) | 8f2ea6a5 |
| `Game/Signs.swift` | the `update`s of `src/city/burgerjoint.js`, `vetclinic.js`, `garage.js`, `graveyard.js`, `roadside.js` | 8f2ea6a5 |
| `Game/Foliage.swift` | `src/main.js`: `foliageHits`, `driveThroughFoliage` | 8f2ea6a5 |
| `Game/Route.swift`, `Difficulty.swift`, `ComboMeter.swift`, `Waves.swift`, `Sightline.swift`, `Urgency.swift`, `BoostMeter.swift`, `SelectPop.swift` | `src/game/route.js` (+ `routeline.js`'s path helpers), `difficulty.js`, `combometer.js`, `waves.js`, `sightline.js`, `urgency.js`, `boostmeter.js`, `selectpop.js` | 07397d63 |
| `Game/Fares.swift`, `FareSystem.swift`, `FareMarker.swift`, `TargetRing.swift`, `FarePerson.swift`, `TaxiDoor.swift`, `FaresPose.swift` | `src/game/fares.js`, `faremarker.js`, `src/geometry/targetring.js`, `person.js` (the rider's poses), `cursebubble.js`, `src/game/taxidoor.js` | 07397d63 |
| `Game/ShiftBar.swift`, `Pick.swift` (untraced) | `src/game/shiftbar.js`, `src/game/pick.js` (the fares' part) | 07397d63 |
| `Game/Blast.swift` | `src/game/blast.js` | 2ef0e832 |
| `Game/Wreckage.swift`, `Ejection.swift`, `Windshield.swift` | `src/game/wreckage.js`, `ejection.js`, `windshield.js` | 33827121 |
| `Game/Replay.swift` | `src/game/replay.js` | f0dfa372 |
| `Game/IrisOut.swift` | `src/game/iris.js` | c0e48ea1 |
| `Game/HitCue.swift` | `src/game/hitcue.js` | 7019369e |
| `Game/TaxiDamage.swift`, `TaxiDamageRig.swift` | `src/game/taxidamage.js`, `src/geometry/damage.js`, `src/geometry/taxi.js` (`buildDamage`) | 784eae1f, 69b1f907 |
| `Game/CarDamage.swift` | `src/game/cardamage.js` | b6acc948 |
| `Game/RepairFx.swift` | `src/game/repairfx.js` | 4587615f |
| `Game/Hydraulics.swift`, `Vanish.swift`, `CrushSlowMo.swift` | `src/game/hydraulics.js`, `vanish.js`, `crushslowmo.js` | 820c970f, 0d6711e8, 5c415377 |

## Handoff (2026-12-15: the fare loop, taps, route band and HUD running)

Written for whoever picks the port up next. Slices 0–3 are done; slice 5's traffic, cops,
collisions, drawbridge, boats, L train, street props and people are merged; the effects and
ambient motion (`GameFx`) and the fare loop (slice 4's core) are merged, wired into `Game.tick`
and looked at in the simulator, with the crystal's pie, taps on riders, the route band and the
in-run HUD (slice 7's `UI/`, merged from `native-ui`). All on `claude/project-thread-3h9ab3` (worktree
`~/Code/sim-taxi-metal`; leave the main checkout alone).

**Budget rule from Tyler (2026-12-15): don't burn all the credits in a day.** One port at a time,
no parallel agents, `npm run check` once per merged port, and stop after about three hours or two
merged ports.

**Next, in order.**

1. The other `// LOOK:` items in `FaresPose.swift` (the rings' sweep, the select pop's emissive,
   the fades). The pie, taps and the route band are done.
2. The remaining `native-<topic>` branches, each in its own worktree `~/Code/sim-taxi-metal-<topic>`
   and each to be finished, traced to zero and merged one at a time: `native-opening` (its worktree
   has uncommitted edits and an untraced `tools/openingtrace.mjs`), `native-crash`, `native-story`,
   `native-street`, `native-audio`, `native-modes`, `native-weather`. Check each worktree's
   `git status` first. As each lands, wire its screens in `UI/GameBridge.swift` (slice 7 above).

When all eight slices are done: build Release and install `com.twanlass.rocketrides.native` on
Tyler's phone (tdub). Until then, simulator only. Never touch `ios/`.

**The loop, per slice.**

1. Port the JS file for file into `native/RocketRides/RocketRides/<Sim|Game|City>/`.
2. Prove it against the web:
   - **Motion**: extend `tools/trace.mjs` and `tools/simtrace`, and diff to zero.
   - **Looks**: use `native/RocketRides/tools/cycle.sh <rung> [cap]` and `tools/paritysheet.py`.
3. Commit, push, and run `npm run check` (about 100 s, all green at this handoff).
4. Save `native/RocketRides/shots/sliceN.jpg` (≤1600 px), write this doc's section and ledger
   rows, and send a short report.

**Setup a fresh session needs.**

- **The dev server:** `npx vite --port 5199 --strictPort` in the worktree. Station captures and
  `tools/bake.mjs` read from it.
- **Keep the Mac awake:** `caffeinate -dimsu`.
- **Playwright** for the capture tools: `NODE_PATH=$HOME/Code/draw-ui/node_modules`.
- **The simulator:** iPhone 17 Pro, `957AE975-4FFA-4567-9A2E-936D6C973FA6`.
- **Build:**
  `xcodebuild -project native/RocketRides/RocketRides.xcodeproj -scheme RocketRides -configuration Release -sdk iphonesimulator -destination 'platform=iOS Simulator,id=…' -derivedDataPath native/RocketRides/build/sim CODE_SIGNING_ALLOWED=NO build`.
- **After adding a Swift file:** run `cd native/RocketRides && xcodegen generate`.
- **The generated inputs:** `node tools/bake.mjs --url http://localhost:5199` and
  `node tools/simstate.mjs` regenerate `Data/`. Both are git-ignored.

**Gotchas.**

- **Read the JS with its comments stripped by esbuild, not by grep.** The house style breaks long
  expressions over lines that begin with `*`, so a `grep -v '^\s*\*'` silently deletes the
  multiplications. Use
  `require('esbuild').transformSync(src, {loader: 'js', legalComments: 'none'})`.
- **`createTraffic` and `createLayout` both install global state.** `tools/simstate.mjs` calls
  `createLayout` a second time after building the traffic for its rig.
- **Draws are named by mesh, and `top` names the scene's top-level group.** Live mode drops the
  station draws whose `top` is `taxi` and drives every `car*`/`truck*` mesh by name from
  `Sim/Vehicles.swift`.
- **The web reference must be captured with `--adapter hardware`.** Under SwiftShader the sine
  hashes differ.
- **Slice 3 must take the taxi's pose from the sim:** `sim/traffic.js`'s `taxiGroup` branch, built
  from `geometry/taxi.js`. Its `taxiActive` block (the boost, the weave, the pass, the dodge) is
  the first thing to port. `Traffic.swift` already carries every field those guards read.
- **The app still needs `-station` for its camera, sun and look.** Before the phone build it needs
  a camera of its own (the follow camera from `main.js`/`game/camera.js`) and the look state baked
  rather than taken from a station.
