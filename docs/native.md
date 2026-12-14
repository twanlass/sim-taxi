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
| `native/RocketRides/Data/` | Baked files the app ships (`city.bin`). Generated, git-ignored, rebuilt by `tools/bake.mjs`. |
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
| `-trace <path>` | Write the motion trace (slice 2 on) |
| `-duration <s>`, `-tag <name>` | Timed run that prints a `SUMMARY` line and writes `Documents/summary-<tag>.json`, as the spike does |
| `-scale`, `-fps`, `-shadows`, `-ao`, `-bloom` | Render knobs for A/Bs. The defaults are the game's look. |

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

### 2. The road network and ambient traffic

`city/roadnet.js`, `city/curves.js`, `sim/traffic.js`, signals. Seeded motion traces must match the
web's.

### 3. The taxi and Joystick-mode controls

Steer, gas, brake, Loco boost, drift and Big Air, with touch input. Built and checked in the
iOS Simulator while the phone is away; feel and heat wait for it ("Waiting on the phone", below).

### 4. The fare loop

Routing, picking, markers, the timer ring, the economy and combos. The HUD becomes native
(UIKit/SwiftUI), ported from `index.html`'s markup and CSS.

### 5. The rest of the city's life

Cops, the cruiser, the robbery, the street race, the drawbridge and boats, the L train, people and
scatter, crashes, the wreck, the replay and the iris.

### 6. Audio, haptics, Game Center and the thermal governor

Audio is an `AVAudioEngine` player pool with `sfx.js`'s mix table, reading the same files from
`assets/audio` by reference.

### 7. The shell

Title, splash, menus, settings, Story days and Arcade waves, run end, scores, saved progress.

### 8. Weather

Rain, snow, the squall, lightning, and any effects still left over.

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
