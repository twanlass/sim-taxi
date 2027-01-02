# Testing and iteration

## One command

```bash
npm run check
```

Runs the whole headless suite and prints a line a tool as each finishes, with its seconds, then any notes and the verdict.
On a four-core cloud box that is **five and a half minutes**, against 19 minutes one tool after another (2026-12-31).

```bash
npm run check -- probe fares     # only these, by the name in the first column
CHECK_JOBS=2 npm run check       # fewer at once; the default is one a core
```

**After a red run, re-run only what was red**: the last line gives the command. The tools share nothing and run in any
order, longest first (`slow` in `tools/check.mjs` is a tool's seconds on its own), so a new tool must not lean on
another having run. The probe is the longest and nothing finishes sooner than it does, however many cores there are.

A line starting `NOTE ` from any tool is printed again at the end. A note is not a failure.

The point is round trips: one command, and a change is made and verified in a single step.

## The map the checks run on

The game's own: seed 296 **with the edits made by hand** (`city/blockswaps.js`), laid out by `tools/nativelayout.mjs`.
A tool must call `nativeLayout(seed)` and not `createLayout`, which is the generator alone and has none of the sweeps,
the bent river, the police station or the fog line. Two tools test the generator itself and keep to it: `roadnet` and
`yjunction`. The sweeps over other seeds in the probe are still generated cities.

**The map is not square, so a check that stages cars has to choose where.** Its V, its Y and the swept street at its
south end bend streets and stand junctions off the grid's crossings; "the first junction that fits" lands on one of
them. `squareJunction(i, j)` in the probe and `plainCrossing()` and `openGround()` in `steer.mjs` find a spot with
straight streets round it. Ask the network where something is (`path.at`), not the grid's arithmetic.

Until 2027-01-01 most of this ran on seed 71624, a city nobody plays. Moving it found a hop at the short street on the
south ring and a police car that froze the robber's arrest.

## What each step covers

| Step | Tool | Asserts |
|---|---|---|
| **modules** | inline in `check.mjs` | Every browser-only module imports *and constructs* in node, and a full simulated day swings the sun from 0.00 to >3 |
| **roadnet** | `tools/roadnet.mjs` | The road network reproduces the grid at 1e-9 — positions, lanes, turns, legal moves, signal phase across a cycle — plus diagonals, roundabouts and curves the grid can't express. It is the control on every other step: read it first when several are red |
| **yjunction** | `tools/yjunction.mjs` | The Y and the V: how many cities get them, always in opposite corners, their arms at the right angles, every way through driven with no red run, no wall over the kerb, taps name the drawn street, and free driving follows the bend. `--case <0-3>` runs one of its four cities. `roadnet` runs with `YJUNCTION=classic` |
| **probe** | `tools/probe.mjs` | Traffic invariants: no car in a park, no car off-map, no signal violations, all 5,184 (approach, destination) pairs routable, front wheels locked through corners and straight on the straight |
| **routing** | `tools/taxi.mjs 30` | Given a target, the routed taxi actually **arrives** — while still stopping at every red |
| **steer** | `tools/steer.mjs 20` | Swipes read the way they look on screen; a steered taxi (one queued turn at a time) arrives with no red run; hands off it goes straight on and holds at a dead end |
| **scores** | `tools/scores.mjs` | The high-score table against a fake `localStorage`: ranking by score with nothing else reordering it, the five-row cap, name normalising, and every way storage misbehaves — corrupt JSON, hand-edited entries, a store that throws on read, one that throws on write |
| **tunesave** | `tools/tunesave.mjs` | The Edit mode Save button's source rewriter (`tools/tune-save.mjs`), run against the real files in memory without writing to them: the client and server name the same targets, each `*_DEFAULTS` is still exported where the server looks, every numeric leaf rewrites and reads back without moving a line, comments stay beside their values, a constant is followed, a missing key is inserted in the object's own layout, and an expression is refused |
| **eta** | `tools/eta.mjs 40 3` | Fits and grades the trip-time estimator every fare deadline is budgeted from. If it is red, the soak's numbers are a measurement of the drift |
| **fares** | `tools/soak.mjs 25 4 9` | Auto-plays the fare loop over **9 situations** on the game's map with a fixed "player reaction" delay, and gates on a **band** around the median |
| **roborun** | `tools/roborun.mjs` | The robo-taxis' depot: up the ramp and home down it through live traffic with nobody driven through and no jump at the hand-over, the scene that brings them in, and the taxi parked across the mouth |
| **ambulance** | `tools/ambulance.mjs` | [The ambulance](traffic.md#the-ambulance) start to finish: the skater down, fetched, wheeled into the hospital and back with a cast, with no jumps and nothing driven into; the stretcher hit by the taxi; nobody able to come; and a second call after a wreck |
| **northrow** | `tools/northrow.mjs` | The streets past the north ring road: traffic uses every lane, nobody gets stuck, cars pass through each other no more than round the rest of the ring, and the taxi can be routed there and back |
| **signals** | `tools/signals.mjs` | Throughput, stationary fraction, green-wave hit rate. Informational — it reports rather than fails |
| **nativedata** | `tools/nativedata.mjs` | The native app's `city.bin` and `kit.bin` against each other: one seed, the tree sway's runs count the meshes they move, every mesh a holiday or snow city hides is in the bake, and no field the app's decoder needs is missing (one is enough to stop the app on its load bar) |
| **nativestale** | `tools/nativestale.mjs` | Whether the iPhone app's data is behind the source ([Re-baking](native.md#re-baking)). Prints a note naming what is, and never fails |
| **wreckreplay** | `tools/wreckreplay.mjs` | Every kind of vehicle — car, truck, patrol cruiser, racer, fire engine — is wrecked and played back through [the crash replay](traffic.md#the-replay): something car-sized is drawn where it stands on every frame from 0.25s before the hit to 0.1s after. `OLDROOTS=1` tapes the taxi alone, the control: it goes red on the three skinned vehicles |
| **bends** | `tools/bendsweep.mjs --check` | Hands off through every bent junction's continuation (the Y's arms, the V's arms into its stem), both ways, over three cities with no buildings, at 10, 16 and Loco from ±2 off the lane: every run gets 10 units down the far street, within a unit of its lane, touching no wall |
| **skate** | `tools/skatesweep.mjs --check` | The skatepark ridden: drives in, through and out from every side and up each pipe from the floor, over three cities, never stranded (under 2 u/s for over a second on the gas), never touching a wall, out the far side every time |
| **zfight** | `tools/zfight.mjs` | No two front-facing surfaces share a plane over the same ground, in eight built cities and in every model on [the workshop's](workshop.md) bench — the scan in `src/util/zfight.js`, run against shapes with known answers first. `--model <id>` and `--seed <n>` list everything for one model or city |
| **lab** | `tools/lab.mjs` | [The passing lab](lab.md) at `/lab/`: its road is one straight signal-free chain with the city's own lane geometry, and a taxi staged behind a cruising leader with the button held gets past it and back into lane without clipping it |

`taxi.mjs` is the assertion that matters most and the one **no screenshot can make**.

`soak.mjs` is the difficulty gauge. A perfect player is *meant* to lose eventually, so it does not
gate on "never fails" — it gates on the median run landing inside a **band**. The lower bound is the
old one, a run so short the loop never got going. The upper bound is newer and catches the failure
nothing used to: a difficulty system is broken by being too easy exactly as readily as by being too
hard, and a median that climbs out of the top means the ramp has stopped biting.

It reports a distribution rather than a single number, because what is being tuned is the *shape* of
the survival curve — p10 is the "did anyone die during the tutorial" number and a median hides it.
It also reports how much of its budget the average fare ate, bucketed along the ramp, which is the
direct read on whether the ramp is ramping: 50% → 56% → 73% → 87% is what the shipped curve does.

**The harness plays the game as shipped, including the bank robbery.** `autoplay.mjs` builds the
city's buildings as well as its layout (about 30ms a run) so the [bank](city.md#the-bank) exists, and
runs [the robbery](gameplay.md#the-bank-robbery) exactly the way `main.js` does. That is not a
cosmetic inclusion: an event that takes the seat for a getaway spends the clock of every rider
standing on a kerb while it runs, which is a difficulty change whether or not anybody tuned it as
one, and a harness that skipped it would report the survival curve of a game nobody plays. `play()`
takes `{ robbery: false }` to measure what it costs, which is the only reason the switch exists.

**Except the chase after the drop-off.** The harness's player never boosts, and the patrol chase a
delivered robbery hands the taxi (`handOff` in game/robbery.js) is lost by boosting — a player that
never does is caught 15 times in 16 (the table in game/patrol.js). So autoplay leaves `handOff` out:
the arrest still plays (and seals its junction, which the harness's taxi can queue at), but nobody
comes after the taxi. Its numbers are those of a player who gets away every time; wiring the chase
in would report one who never does, which is no closer.

`difficulty-sweep.mjs` is what the numbers in [difficulty.md](difficulty.md#what-the-sweep-found)
came from. It plays the same cities and situations through several tunings at three reaction times,
so the comparison is paired. Both drive `tools/autoplay.mjs`, which holds the perfect-player harness
— a copied harness is one that drifts, and the sweep only means anything if it is playing the same
game the soak gates on.

**It sweeps situations, and that is the point.** A single run is trip-length luck more than it is
difficulty: one corner-to-corner fare eats 40s against a 17s average, and on some seeds even a
perfect player loses the very first fare. Tuning against one seed is tuning against noise — it is
how a 30% harder game once measured as a 75% harder one, and how a one-seed gate stayed green on
luck rather than on merit.

The module-construction step exists because a scope slip in `scene.js` once shipped undetected —
nothing headless imported it. Anything browser-only belongs in that file's `BOOT` list.

## Other tools

```bash
node tools/roadnet.mjs 40                     # road-network equivalence over 40 city seeds
node tools/probe.mjs                          # individually, for detail on a failure
node tools/taxi.mjs 60                        # more trials
node tools/soak.mjs 40 3 20                   # 40 fares, 3s reaction, 20 runs
node tools/soak.mjs 25 4 15 71624 103300      # ...on another city, to tell a fact about the map from one about the game
node tools/eta.mjs 100 6                      # refit the trip-time estimator over 6 situations
node tools/difficulty-sweep.mjs 9 slack       # sweep a difficulty preset: slack, board, gap, shape
node tools/signals.mjs                        # signal metrics, incl. cycle-length sweeps
node tools/lab.mjs                            # the passing lab's road and its overtake
node tools/roadwork-pull.mjs                  # how often a run actually meets the construction zone
node tools/diag.mjs                           # ad-hoc scratch diagnostics
node tools/alloc.mjs 6000 110                 # bytes of garbage per simulated frame
node tools/links.mjs --url http://localhost:5173   # shaders compiled *during* a run
node tools/perf.mjs --url http://localhost:5173    # draws/tris per pass, JS per frame (counts exact, times not)
node tools/gpucost.mjs --flags msaa=off ao=off     # whole-frame draw cost per flag set, GPU included (relative)
node tools/boottime.mjs --runs 3 --compare 'nodememo=classic' ''   # WebGPU boot to taxi:ready, and same-shaders check
node tools/smoke.mjs --url http://localhost:4173   # real browser, real DOM
node tools/native-smoke.mjs --url http://localhost:4173   # the iOS fork, both ways
./shots.sh                                    # render the screenshot set
```

`native-smoke.mjs` is the regression test for the one behavioural difference between the web build
and the App Store build — see [ios.md](ios.md). It loads the *same* production bundle twice, once
with `window.__native = true` injected at document start the way the shell's `WKUserScript` does and
once without, and asserts each fork in **both** directions. Every difference it covers is invisible
on the web by design, so nothing else in the suite would notice one regressing; the one that matters
most is the Add-to-Home-Screen gate, which left unguarded would open the App Store build on a
full-screen panel telling the player to install the game from Safari — silently, and every launch.

Two things it has to get right, both learned by getting them wrong first. Each probe gets **its own
Chrome and its own profile**, because a service-worker registration persists per origin and a shared
profile lets the second probe read back the first one's worker — "not registered" then passes for
the wrong reason. And **both probes spoof an iPhone UA**, because `game/homescreen.js` asks
`isIOS()` before `isInstalled()`, so on a desktop UA the gate never constructs either way and the
most important assertion in the file passes against a completely broken build.

Like `smoke.mjs`, it needs a browser and a served bundle, so it is not in `npm run check`.

### Recording a drive — `?driveviz=pilot` and `drivereplay.mjs`

Under `npm run dev`, `?driveviz=pilot` records every free-driving step to `drive-logs/<started>.jsonl`
(git-ignored; game/driverec.js, saved by the dev server's `/__drivelog`, tools/drivelog-save.mjs).
A red **REC** badge shows at the top; **X**, or a tap on the badge, marks "that felt wrong" at the
current moment. The overlay's panel shows the run clock `t`, the same clock the log uses, so a moment
in a screen recording can be found in the data. Add `?quick&god` to skip to a run and stay in it.

Each line is a header (both seeds, the URL, the tune and everything the collider is built from), a
keyframe every 2s (`freeDrive.state()` and the taxi's plain fields), a step (the raw stick, the
pedals, the pose before and after, the stick's heading and the steered one, the pilot's record, wall
hits and the vehicles within 40 units), or a mark. `node tools/drivereplay.mjs [log] [--v]` rebuilds
the collider and re-drives the real model from every keyframe for 2s on the recorded inputs: on a
33s scripted drive every window without a vehicle hit matched to 0.0001u, the log's own rounding. A
window where something outside the model moved the taxi (`ext`: a vehicle hit) is reported apart.
Its `replayWindow` takes a different `tune`, which is how a change is tried against a recording. The
recorder is behind `import.meta.env.DEV` and is not in the production build.

### The collider against what is drawn — `?driveviz=walls`, `bridgesweep.mjs`, `skatesweep.mjs`, `contactreplay.mjs`

`?driveviz=walls` (or `&walls` beside another overlay) traces the free-driving collider's zero over
the whole map (game/wallviz.js, marching squares at 0.5) and draws it in red, with the body radius
— where the car's centre stops — in faint yellow. A red line on nothing drawn is a wall the player
cannot see. Three tools measure against a recorded city (newest log by default):

- `node tools/bridgesweep.mjs [log] [--tune '{"bridgeWall":0}']` drives every bridge both ways,
  straight, slanted and turned onto from the bank street, at 10, 16 and Loco: across, stuck, lost
  over half its speed, touched a wall, speed kept.
- `node tools/bendsweep.mjs [log] [--through 0]` drives hands off through every bent junction's
  continuation on a recorded city, before (`--through 0`) and after lane assist follows the junction's
  path; per continuation, how many runs got down the far street and how many touched a wall.
- `node tools/skatesweep.mjs [log] [--ride 0]` drives into and through the skatepark from every side
  and up each pipe from the floor; `--ride 0` is the park as boxes.
- `node tools/contactreplay.mjs [logs…] --where bridge` finds every wall contact near a bridge in
  the recordings and replays it under two tunes (`--a`, `--b`).

### How long the boot takes — `boottime.mjs`

`boottime.mjs` boots the production bundle under headless WebGPU, a fresh browser and profile per
run, pinned to one city, and prints the `?perf` startup marks and the median `taxi:ready`. With
`--compare A B` it boots two query strings interleaved and also checks that both handed
`createShaderModule` the same WGSL, module for module — the test for any change meant to make
three's node builder faster without changing what it writes (`util/nodememo.js`). Headless WebGPU is
SwiftShader, so read the split and the difference, not the absolute seconds: the boot is mostly
JavaScript (three building node graphs), which a desktop core runs at about desktop speed, but a
phone's own number needs `?perf` on the phone. Measured 2026-11-24 (390 × 844, seed 7, three runs
each): 12.6 s with `?nodememo=classic`, 9.0 s without, 247 identical modules.

### The two performance tools

They answer the two halves of "the game hitches", and they are worth running in that order, because
the first one almost always rules itself out.

`alloc.mjs` runs the headless simulation under V8's allocation sampler and reports **bytes per
frame**. A full city allocates around 60 of them — call it 4 KiB a second, which is a young-generation
scavenge about once an hour. Stutter in a browser game reads as garbage collection whether or not it
is one, and this is how to find out in ten seconds rather than by reading the sim looking for object
literals. A number in this range means the problem is on the GPU side.

`links.mjs` is the GPU side, and it counts one specific thing: **shader programs linked after the
game has started**. Three compiles a material's program on the frame that first draws it, and a link
is a synchronous stall — a few milliseconds on a desktop, tens of them on a phone. Compiled at boot
it is free, because the player is looking at a wipe; compiled ninety seconds in it is a hitch, and by
construction it arrives at the moment something interesting started happening. The tool wraps
`linkProgram` before the page's first script runs, so nothing in `src/` knows it exists, and it exits
non-zero past `--budget` (12 by default).

It runs under SwiftShader like every other headless browser tool here, so its **wallclock is
meaningless** — a couple of frames a second, and a run stretched into slow motion. The count is not:
what compiles, and whether it compiles before or after the game starts, is the same on any GPU.

Two things it caught, both of which had been shipping for a long time and neither of which is visible
in a profile of the frame loop, because the work happens inside the driver:

  - **A light inside a group that gets hidden.** The police cruiser's two siren lamps used to sit
    under the group that `group.visible = false` hid between runs. Three collects the scene's lights
    with `traverseVisible`, so hiding the car did not dim them, it *removed* them — and the light
    count is part of every lit material's program cache key. Every lit material in the city relinked
    on the frame the cop appeared, and again on the frame it left: 22 programs, then 9. The fix is in
    `sim/police.js`: the group stays visible, a `shell` one level in carries everything that draws,
    and the lamps sit outside it at `intensity = 0`.
  - **A program cache key that was unique per material.** `game/bloom.js` keyed each lamp's emissive
    copy off a counter, so every lamp in the game had a program to itself — and three deletes a
    program when its last material is disposed, which `unmarkEmissive` does. Every pooled marker
    relinked a shader each time it came back. It is keyed off the source material's own
    `customProgramCacheKey` now, so lamps that compile to the same source share one program.

Together those took a run from 35 mid-run links to 8, and took 11 programs out of the boot as well.
The third piece is the `renderer.compile(scene, camera)` at the bottom of `main.js`: `compile()`
walks the scene with `traverse` rather than `traverseVisible`, so it reaches the pooled effects that
are sitting there invisible, and moves another six links out of the run.

The fourth is **faded variants** (`fadeVariants` in `game/warmup.js`). `transparent` is part of a
program's key (three's `OPAQUE` define), so anything that fades out — a delivered rider, the boats
and gulls, the roadworks packing up — relinks its shader the first time it goes see-through, mid-run.
The warm-up draws one copy per distinct opaque program with `transparent` on, once, at boot, and
keeps the copies alive so three does not delete the programs. The roadworks' props are the only
shadow-casting, non-receiving instanced meshes in the city, so `roadwork.js` adds two hidden
stand-ins (`roadwork-warm`) that give the warm-up that key to find. On tdub this took three links
worth ~850 ms of stalls out of the scripted run.

`roadwork-pull.mjs` is deliberately **not** in `npm run check`. What it measures is a distribution —
the share of runs in which the taxi is routed through the closed street — and the honest assertion
("most players meet it") is a percentage with real variance across seeds. A suite that gates on one
goes red for reasons nobody can act on. What it produced instead are the invariants that *are*
crisp, and those are in `probe.mjs`: that the discount reaches the router at all, that it never
lengthens a route by more than a leg, and that an aimed drop-off lands on the zone or falls back
cleanly. The percentages live in the comments they justify — `EDGE_COST.roadwork` in `route.js` and
the table in [traffic.md](traffic.md#getting-the-player-there).

### Who the draw calls are — ⚙️ Visuals › Draw calls

On a phone the frame tracks its draw-call count more than anything else measured (WebKit forwards
every call to its GPU process), so the ⚙️ panel (`?debug`) can count them live
([game/drawcalls.js](../src/game/drawcalls.js)). Tick **Count draw calls** for this frame's total,
its average and peak since counting started, and the split by pass: `main`, `shadow 2048` (the movers'
map, every frame), `shadow 4096 (last drawn)` (the standing city's map, which redraws once in a while)
and `post` (the full-screen quads). Below that, every object drawn while counting, grouped by
**material** (same shader *and* uniforms: instanceable if they share a geometry, mergeable if they
stand still or ride one parent rigidly) or by **shader** (the next ring out: one material once the
colour moves into vertex colours). Each row says draws / meshes / estimated saving. **Tint by group**
recolours the main pass by group, and a row isolates its group with everything else grey. **Copy
report** puts the table on the clipboard. `__taxi.drawCalls` is the same object for a headless run
(`setCounting(true)`, wait, `report('material')`).

**The debug views** live in the same section. **Group by** also takes **mesh** (one colour per draw,
which shows what the static city was merged into); with **shader** the tint is the unique-shaders
view. **Wireframe** draws the main pass as lines, over the tint if one is on. The summary counts
triangles for the main pass and for every pass (index count, or vertices, over three, times
instances), and **Hover readout** names the drawn mesh under the pointer, white, with its triangles,
instances and draws a frame (`__taxi.drawCalls.pick(x, y)`).

**Measure cost** is the red-to-green heatmap, and it is *measured*, not estimated: there is no
per-draw GPU timer (WebGPU's timestamp queries are per pass, and iOS Safari has none), so it holds
the game loop and redraws the frozen frame, alternating between the whole frame and the frame with
one group's draws dropped at the backend, in every pass, and charges the group the difference of
the medians. Dropping at the backend skips the GPU work but not the CPU's encode, so this is the
GPU side of a draw. Frames are closed by `onSubmittedWorkDone` (or a one-pixel `readPixels` on
WebGL); under `?gputime` it reads the timestamp span instead, which is the number to trust on a
Mac. It groups by whatever **Group by** says, takes several seconds a group (a minute or more by
mesh), freezes the game while it runs (the button turns to Stop), and reports its own noise floor:
anything under that reads as nothing. **Copy cost** and `__taxi.drawCalls.costReport()` give the
table. First run, headless SwiftShader WebGL (relative only, a CPU rasteriser is not a phone): the
ground's one draw was the dearest group by far, with noise around ±5 ms on a 560 ms frame.

The saving column is an estimate, not a plan. It cannot see that fourteen tube men with fourteen
geometries are one geometry with a phase, and it counts a still object as mergeable whatever the
entrance wave or the static shadow map needs from it. Under `?renderer=classic` the AO prepass draws
with its own depth materials, so the WebGL list shows a `MeshDepth` group that is really the
prepass. Measured 2026-11-27, WebGPU, phone viewport, `?bot` for a minute: 228 calls a frame on
average, peak 264 — main ~140, movers' shadow ~70, post 7. The first pass off the back of it took the
tube man (14 pieces) and each barge's gull flock (15) to one rigidly skinned mesh apiece
([util/rigidskin.js](../src/util/rigidskin.js): every vertex weighted wholly to its piece's bone, so
the transforms are the ones the separate meshes had), and every trash pile into one instanced mesh
for the bags and one for the sheen. Same run after: 202 on average, peak 249; the four shots of
them (`tubeman`, `barge`, `trash-pile`, `garbage-truck`) came out pixel-identical on WebGPU.

### How many times each pixel is shaded — the overdraw view

On the phone the game is fill-bound ([below](#profiling-on-the-phone)): a frame costs roughly
pixels × fragments per pixel × the shader's price per fragment. The overdraw view measures the middle
term ([game/overdraw.js](../src/game/overdraw.js)). **Overdraw view** in ⚙️ Visuals › Draw calls, or
`?overdraw`, replaces the frame with a heat map: blue is one fragment, the one every covered pixel
has to cost, then green, yellow and red up to white at 8+. A legend on the page carries the live
numbers: fragments per screen pixel, split into opaque and cut/blended, and the share of pixels at 3
or more. It is WebGPU only.

What a GPU actually shades depends on the GPU, so there are three modes:

- **tiled** (the default): Apple's GPUs, so every iPhone and Mac. They sort a tile's opaque
  triangles before shading, so an opaque surface costs one fragment where it is nearest and nothing
  where it is covered, *whatever the draw order*. A cut (`alphaTest`) or blended surface cannot be
  sorted out: its shader runs over its whole quad wherever it is in front of the nearest opaque
  surface. Modelled as an opaque depth prepass, then one fragment for the nearest opaque surface and
  one for every cut or blended layer in front of it.
- **order**: an immediate-mode GPU (most Android, desktop NVIDIA/AMD) with early depth test, in the
  order three draws. Opaque overdraw shows up here and nowhere else.
- **all**: every fragment every triangle rasterises, with no depth test.

**Overdraw breakdown** counts each cut or blended surface alone over the opaque prepass and lists
them dearest first, in fragments per screen pixel, so the rows add up to the legend's cut/blended
figure. It also logs as `[overdraw]`. `__taxi.overdraw` is the same object for a headless run:
`setMode(...)`, `stats()`, `breakdown()`. The counts are made at half resolution: fragments per
pixel is a ratio, and a full-size half-float readback of a 2x frame is 25–30 MB.

It counts fragments, not their price, so a fragment of the asphalt's procedural shader weighs the
same as one of a flat particle. Nor does it see the full-screen passes after the main one
(occlusion, the bloom chain, the CRT), each about one more fragment on every pixel. The shadow map,
the wet road's mirror and the HUD are left out too.

First measurement, 2026-12-05, through `tools/shoot.mjs` (390×844 at 2x, shots 0 and 11). A count of
fragments does not depend on the GPU drawing them, so the harness's software renderer gives the
phone's numbers:

| mode | fragments / pixel | opaque | cut + blended | pixels at 3+ |
|---|---|---|---|---|
| tiled | 1.16–1.17 | 0.94 | 0.22–0.23 | 3% |
| order | 2.76–2.77 | 2.43 | 0.32–0.33 | 36% |
| all | 4.29–4.32 | 3.87 | 0.42–0.44 | 94% |

So on the phone, overdraw is not where the fill goes: the main pass shades about 1.17 fragments a
pixel, and removing every cut and blended layer would save under a fifth of it. The price of each
fragment is the lever, along with the full-screen passes. The cut and blended share at shot 11, by
the breakdown: park grass 0.074, the canopy fuzz 0.048, the island's asphalt fade 0.045, the river
0.028, the manhole steam 0.016 (by area, its sprite quads are the flat squares that show up green over
empty road: blended, so shaded whole, however little of them is steam), everything else under 0.01.
Hiding each in turn and re-measuring agrees with the breakdown to the third decimal. The trees are the hottest spots on screen (5–8 layers where the
crowns overlap) but cover little of it. `order` is the number for an Android port: there the opaque
overdraw is 2.4, and a depth prepass or a front-to-back sort would matter.

## Screenshots

`shots.sh` / `tools/shoot.mjs` drive headless Chrome over CDP. `?shot=<name>` puts the app in
screenshot mode: the HUD hides, the day/night cycle freezes, the sim warms forward to a chosen
moment (mid-pickup, mid-patrol, framed on the rider), and then `document.body.dataset.shotReady`
is set for the capture to wait on.

Rendering costs about **2s per shot** against ~1s for the entire assertion suite, so screenshots
are for *looking at* the game, not for verifying it.

Shot 11 (`busy`) pins the difficulty curve at its top (`difficulty: 1` on the preset) and auto-plays
the fare loop until the board is full, so a four-fare late-game board can be looked at without
playing ten fares to reach it. It exists because "can you read this board" is the one question a
screenshot answers better than an assertion — and because the board was capped at three for years
on a readability judgement made against a marker that no longer exists.

Shots 27–28 (`parcel`, `parcel-board`) and 36 (`food`) are the only ones that need a **query param to work at all**: the
package courier is off in shot mode by default, so both want `?parcels=1`. Every framing
in the sweep was composed before packages existed, and a cyan pad wandering into one is a change to a
reference image that has nothing to do with whatever is being looked at — so the layer stays out
unless a shot asks for it. `untilParcel` then opens the spawn gate by hand (faking `delivered` past
`PARCEL_MIN_DELIVERED` and resetting the stagger), since a still frame has no time to earn a
delivery. Two distances because the two questions are at different distances: close, does a kraft box
read as a *parcel* and does the tape cross survive; at play zoom, is the pad's rounded square
distinguishable from a fare's disc. That second one is the whole of "shape says what a thing is" and
is the one claim no assertion can make.

`food` is the [other load](gameplay.md#two-kinds-of-load-and-one-of-them-has-an-address) on the same pad, and it is a separate shot
rather than a re-run of `parcel` at a lucky seed because which load a package carries is a coin flip
inside the run seed: without the `cargoKind` pin half of every sweep photographs a box under a name
that says food. One framing rather than the usual pair — the play-zoom question is about the *pad*,
and both loads stand on the same one, so `parcel-board` already answers it. What only a close-up can
answer is this shot's own question: do a burger and a cup read as food at all at this size, and does
the straw survive being two pixels. It frames itself on the **drive-through** without being asked to,
because a food order is collected at the burger joint and nowhere else
([gameplay.md](gameplay.md#two-kinds-of-load-and-one-of-them-has-an-address)) — so the second thing it
answers for free is whether a cyan pad on that lot reads as part of the restaurant or as litter on
it.

Shot 29 (`clouds`) frames the map's **far corner** rather than the middle of it, which is the whole
point of it: the clouds ring the island (see [rendering.md](rendering.md#clouds--gamecloudsjs-geometrycloudjs)),
so a framing centred on the city photographs the one part of the sky they are never in. It is also
why they turn up in the corners of every *other* shot — that is the band doing its job, not a shot
that needs recomposing.

Shots 30–31 (`pond`, `pond-far`) are the [duck pond](rendering.md#the-duck-pond--citypondjs-gameducksjs),
close and at play zoom, and neither stages anything — a pond has no moment, and the ducks are posed
the instant they are built precisely so a frozen frame has birds sitting on the water rather than a
default pose. Both aim at the same water, which is the point of having two: the close one asks
whether it reads as water at all (a shore, a dark middle, birds *in* the surface rather than on it)
and the far one whether it is a landmark you notice while driving past or a blue smudge on a lawn.
The close framing is what caught the first two versions — ducks floating half-submerged, and a mix of
plumage balanced against grass rather than against water.

Shots 32–33 (`burger`, `burger-far`) are the
[burger joint](city.md#the-burger-joint-and-its-drive-through), close and at play zoom, and they are
the pond's pair with one difference: this one *is* staged. A shot ticks the world once, and a
drive-through left to fill itself is a drive-through photographed empty — so `driveThru.settle()`
puts three cars in the lane by hand, one pulling out, one at the window and one queued behind it.
The sim frame after that call is not optional: `settle` writes each car's position, and the
*instanced* matrix those cars are actually drawn from is composed inside `traffic.update`.

Both framings aim at the lane rather than at the building. The close one asks whether a stack of
five cylinders on a pole reads as a **burger** — it did not on the first pass, and the fix (a lower
crown and wider fillings, so a ring of cheese and lettuce shows past the dome from a camera looking
down at 33°) is a judgement only a picture could make — and whether the car at the window is still
visible from under its own canopy, which is a clearance worked out on paper in `CANOPY_Y`. The far
one asks whether any of it is a landmark you notice while driving past.

Shots 34–35 (`depot`, `depot-far`) are the [depot](city.md#the-depot-block), on the same pair of
distances and staging nothing — a depot has no moment either, and the door is shut in both because
shot mode never puts the taxi in the bay. They are newer than the building: for as long as the only
reason to look at the depot was the vignette, the vignette framed itself. It wears a livery now, so
there is something to look at from outside the cut scene. Close: does the chequer read as a
**chequer** — it did not at first, being square on the wall and therefore a row of narrow bars in a
foreshortened frame — and does the thing turning on the roof read as a sign (the neon taxi cutout; `?depot=model` and `?depot=classic` for the two before it). At play zoom: is the
depot a block you can pick out of a city of muted concrete, which is what the yellow is for, and is
it still distinguishable from the taxi, which is the thing that yellow costs.

There were two more, `parcel-aboard` and `parcel-flight`, and both photographed a load that has since
left the world: a collected box no longer rides on the taxi's rear deck and no longer crosses the road
to get there — it flies into the HUD, and **shot mode hides the HUD**. There is nothing left for a still
frame to frame. That flight is checked in `tools/smoke.mjs` instead, on a page, which is the only place
a Web Animation can be checked at all. Both were removed from the *end* of the list, which is the one
edit the index-addressing rule allows without renumbering anything that survived.

Shot 9 (`route-far`) is the odd one out: instead of routing at whichever fare the seed produced — often
two blocks away, where the route band's two end fades meet in the middle and show you nothing — it
sends the taxi to the **opposite corner of the map**, so a full-length band with several turns is
in frame.

Shot 12 (`wreck`) is the other exception, and for the opposite reason: everything else in the game
has a steady state to point a camera at, and the crash does not — it fires once, ends the run and is
over in about a second and a half. So the shot **stages a real one**: the taxi is parked on an
ambient car with boost on, `collisions.update()` detonates it through the same handler a live run
uses, and then only the blast and the two wrecks are stepped forward, to `wreckAt` seconds. Traffic is deliberately *not* stepped with them — the rest of the city driving on under a
frozen wreck is a different picture. Driving the real path rather than firing the effects by hand is
what stops the framing drifting away from the thing it exists to review; move `wreckAt` to look at a
different beat of the explosion (0.08 is the flash, 0.22 the peak, 0.9 the embers).

Shot 17 (`wreck-smoke`) is the same staging one second later, and it exists because shot 12 answers
only half the question now. The wreck's [smoke collar](rendering.md#the-smoke-collar) is thrown
outward and is at its most legible once it has travelled — by which time the fireball shot 12 is
framed on has gone out entirely. At `wreckAt` 1.15 the fire is a couple of frames dead and the
smoke is what is left, which is what the player is actually looking at while the retry banner comes
up. The dust pool is stepped alongside the blast in this staging; left out, the collar would freeze
stacked on the impact point at zero age.

Shot 37 (`wreck-rest`) is the third of the set and the one the other two now exist against. It is
the same staging at `wreckAt` 3.2, by which point the fire, the shards and the collar are all
spent and what is left on the road is the two cars themselves —
[crumpled and scorched](rendering.md#the-wrecks-that-stay) rather than faded out from under their
own fireballs. 12 and 17 ask whether the crash reads as an *event*; this one asks whether the wreck
reads as a *pair of cars*, which is only askable once the fire is out. It is appended at the end of
the list rather than filed beside 17 because inserting an entry renumbers every shot after it.

A still answers only one beat, so the whole crash has a reel: `tools/wreckreel.mjs` opens shot 12 at
`&wreckAt=0` and steps the wreck's own pools on through `window.__wreckStep(frames)`, capturing a
frame each time, so the take comes out at an even 30 fps whatever the software renderer manages.
Phone-sized by default, and `--mp4` writes the H.264 that plays inline on an iPhone:

```bash
CHROME=/opt/pw-browsers/chromium CHROME_FLAGS=--no-sandbox \
  node tools/wreckreel.mjs --url 'http://localhost:5173/?rain=night' --out ./reel --mp4 reel.mp4
```

Shot 38 (`median`) is the arterial's planted island at `zoom: 11`, and it is close for the reason
`mouth` is close: everything on a median is decided by a sightline measured in fractions of a unit
— how far a bed sits off the island's spine, whether a
[small tree's crown](city.md#and-a-small-tree-in-some-of-the-bedding) reaches the far carriageway —
and at play zoom the whole island is a green smudge fourteen pixels long. The probe asserts every
one of those clearances; this is for looking at the planting. It frames an 8.4-unit run, the length
that carries two trees rather than one, with a park across the road, so the ornamental and the
broadleaf it is deliberately *not* are in the same frame. Appended, same rule as 37.

Shot 13 (`flyover`) has the wreck's problem without the wreck's drama: the
[ambient plane](rendering.md#the-flyover--gameflyoverjs-geometryplanejs) is up for six seconds every minute or so,
so there is nothing to point a camera at unless one is staged. It launches a flight, steps it
`flyoverAt` seconds forward, and then **aims at the aeroplane** rather than at the middle of the
map — the heading and the sideways offset of the flight line both come off the run seed, so a
fixed target frames it by luck or not at all. The aim is taken along `VIEW_DIR` rather than
straight down: the camera targets a point on the *ground*, and an orthographic camera projects
everything along the view axis to the same place, so the ground point that shares the aeroplane's
screen position is its own position slid back down that axis to y = 0. Aiming at the point
underneath it instead puts it 33 units off the top of a close framing, which is exactly what the
first attempt did.

A flyover never appears in any *other* shot, and that is structural rather than lucky: shot mode
never starts the frame loop, so nothing ever calls `flyover.update()` outside this one preset.

Shot 19 (`route-grab`) is the third of these, and the most extreme case of it: the
[grab flourish](gameplay.md#the-grab-flourish) exists **only while a finger is on the band**, and a
screenshot has no finger. So the shot stages one — `routeLine.setGrab` plus `pathDrag.stage`, the
latter existing for this and nothing else — and then aims at the grab point rather than at the
taxi. That aim is the part worth keeping: the first cut inherited `route-far`'s framing on the car,
and since the bloom is 11 units wide on a route that runs to the far corner of the map, the entire
subject of the shot was off the bottom of the frame. `grabAt` is the fraction along the band to put
the finger.

It is also the shot that found the two things the flourish got wrong on the first build — a bloom
that washed the band white and a handle that disappeared into it — neither of which any assertion
here could have raised.

Shot 18 (`birds`) stages a take-off the same way — the [park flock](rendering.md#the-park-flock--gamebirdsjs-geometrybirdjs)
walks about for most of a run and its departure is over in a couple of seconds — with one difference
worth knowing. It aims at the **park**, not at the birds: which park they picked comes off the run
seed and moves between shots, and the flock is in the air by the time the shot freezes, so aiming at
it would run into the same orthographic trap the flyover's aim solves. The park is on the ground and
does not move. The same structural point applies in reverse here: since the frame loop never runs,
every *other* shot renders both flocks exactly as `createBirds` settled them — standing on the grass.

Both flocks go up in shot 18 and the framing follows `flocks[0]`. The other one is a park or more
away, and a zoom that held them both would put each bird back to the handful of pixels this shot
exists to get past. To look at the second, `?shot=0` has both parks in frame at play zoom — which is
the framing the pair is actually for.

Shots 20 and 21 (`heli`, `heli-far`) stage a [helicopter visit](rendering.md#the-rooftop-helicopter--gamechopperjs-geometryhelicopterjs)
and freeze it at two moments of the same run. `heliAt` is seconds into the visit — 11.6 is a beat
after touchdown, with the dust still going up and the rotor winding down; 4.4 is the turn onto
final, out over the city with the bank on. They aim at the **machine**, with the flyover's
projection correction, since the pad's position comes off the *city* seed and the framing has to
follow the aircraft rather than a fixed point. The dust pool is stepped inside the staging loop
rather than after it, for the reason the wreck's smoke is: run afterwards, every puff of a
three-second landing freezes at the same age.

The pair exists because the two questions are different. The close one asks whether the wash, the
skids and the blade read at all at a size a screenshot can judge; the play-zoom one asks the
flyover's question — noticeable without being a distraction — which no close-up can answer. Both
were worth their cost immediately: the first rendering of the close shot is what showed the rotor
wash coming out as a dozen hard little lit lumps that read as gravel scattered on the roof, and the
same frame showed the rotor disc, carried over from the propeller's alpha, lying across the block
behind it as a grey lens.

Both browser tools take the same two env overrides, for boxes that aren't a Mac desktop:

```bash
CHROME=/opt/pw-browsers/chromium CHROME_FLAGS=--no-sandbox node tools/shoot.mjs --url http://localhost:4173
```

`--width 390 --height 844 --dpr 2` shoots the way a phone sees it — an iPhone in portrait at the
default resolution cap — which puts about twice the pixels on every world unit the 1280x800
default does. Anything whose look depends on its size in pixels (a flake, a sparkle, a hairline)
has to be judged there rather than on the desktop framing: the car paint's flake fades out at
0.85 cells a pixel, which a phone reaches at play zoom and a 1280x800 frame reaches far sooner.

`--url` may carry query params of its own — `--url 'http://localhost:4173/?run=7'` picks which
situation gets shot, since `?shot=` is merged in rather than concatenated. `?blend=<name>` pins the
route band's blend mode the same way, which is the only way to shoot it: the ⚙️ panel that switches
it live doesn't exist in shot mode. `?ao=off` does the same for
[ambient occlusion](rendering.md#ambient-occlusion--gamessaojs), which is what makes an A/B pair
out of one URL — it is a build-time switch, so it cannot be toggled after load either.

The AO pass is safe to shoot through: its taps are fixed rather than jittered, so it adds nothing
non-deterministic to a frozen frame. It does change every reference shot once, being new.

## What a frame costs on a phone — `?bench`

`tools/perf.mjs` counts draws exactly but runs on SwiftShader, so its times mean nothing. `?bench`
is the other half: open it on the phone, tap Start, and it reloads the game once per setting
(baseline, `dpr=3` (a phone's native density), `dpr=1`, `msaa=off`, `shadows` 1024 and off, `ao=off`, `bloom=off`, `fps=30`, a
squall pinned overhead, everything off at once, baseline again), each time on the same pinned city with the taxi driving
itself, and ends on a table with a Copy button. About five minutes in all
(`src/game/bench.js`).

Reading it:

- **`fps` is capped by the display**, so on a phone that already holds 60 every row says 60, and
  the first version of the bench could not rank the GPU settings at all. **`work`** fixes that:
  each measured frame ends with a one-pixel `readPixels`, which cannot return until the GPU has
  finished the frame, so it is the frame's whole cost, GPU included. **`busy%`** is work as a
  share of wall time, the closest thing to power a web page can see, and `vs base` compares it.
  The read stalls the pipeline, so `fps` and `jank` run a little worse under the bench than in
  play. `cpu` is the JS alone.
- **Heat is not pixels alone.** The first bench's motivating report was a phone running warm at
  *1x* (Tyler, 2026-10-11), so the rows that do not depend on resolution (shadows, the frame rate)
  are the ones to read first.
- **The two baselines bracket thermal drift.** A row that beats the first baseline by less than the
  second one moved has not shown anything.
- One reload per row, because MSAA and AO cannot change on a live renderer. The state rides in the
  URL, not storage. Run in a headless SwiftShader Chromium, it completes all eleven rows in about
  four minutes (the numbers are meaningless there; the plumbing is what that run checks).

### The heat test — `?soak`

`?bench` measures fifteen seconds a row, and its own second baseline is the reason that isn't
enough: the phone throttles a few minutes in. `?soak` (or `?soak=N` minutes, 20 by default) runs
whatever flags are on its URL for the whole time, with the governor on unless `&governor=off`, and
reports one row per minute plus a start-against-end summary (`src/game/soak.js`). Compare budgets
as separate runs from a cool, unplugged phone (`?soak` against `?soak&dpr=1.5`), and note the
battery level at each end by hand: Safari has no battery API. A wreck reloads into a fresh run with
the rows carried in the URL.

## Profiling on the phone

`?bench` and `?soak` answer "what does a setting cost"; `?hitch` shows the last few late frames on
screen. None of them leaves the phone, so every hitch report used to be someone reading numbers
off the glass. `?perf` (`src/game/perf.js`) records **every** frame of a run and the startup, and
the iOS shell saves it into the app's own container, where the Mac copies it off with `devicectl`.
Nobody reads anything aloud.

The loop, from the Mac, with a DEBUG build on the phone (`npm run push:ios -- --device tdub`):

```bash
node tools/ios-perf.mjs launch --device tdub            # relaunches the app as ?perf
node tools/ios-perf.mjs trace --device tdub --seconds 150   # optional: Metal System Trace meanwhile
node tools/ios-perf.mjs pull --device tdub              # copies the captures off and prints the report
```

`launch` takes `--query` for any other flags (`--query "perf&hitch&governor=off"`): the app has no
address bar, so a DEBUG build reads a `--query` launch argument and appends it to its start URL
(`launchURL` in `GameViewController.swift`). Release ignores it. A capture saves every minute, on
game over and whenever the app leaves the foreground, so pressing the Home gesture is the reliable
"save now"; the frame a save lands on is tagged `save` and the report names it as such.

**What the report says.** A startup timeline (`boot` → `import:start` → `renderer` →
`compile:start/end` → `warmup:end` → `first-frame`, plus the links and uploads between capture start
and the first frame), frame-gap percentiles, JS by phase (`sim` is the game's update; `pre`, `ao`,
`bloom`, `main`, `post` are the render passes' JS submission; `after` is what `tick` does once the
frame is submitted), then late frames grouped by cause and the worst 25 in a table. A late frame's
cause is the first of: a shader link, a resize, first-draw uploads (≥256 KB or ≥4 textures), JS
over 80% of the budget, and otherwise **not JS**. A shader linked mid-run is named in its own section, by the meshes that draw with it and by
the game function that rendered it (the call stack with three's frames taken out); that is how a
5.6 s run-end freeze on an iPhone turned out to be the wreck fireball's bloom copy.

**Under WebGPU the same columns are fed from the device**, since there is no GL context to hook
(captures taken before 2026-11-22 read 0 links and 0 uploads on WebGPU for that reason, which was
the profiler being blind). `link` counts render pipelines built **and** materials whose nodes were
rebuilt: `material.needsUpdate` re-runs three's node builder and regenerates the WGSL in JavaScript
even when the pipeline is cached, which costs a frame the device never hears about. Each is named
in a note, `link pipeline <label>` or `link nodes <object>`. `up` is `queue.writeBuffer` bytes,
uniform buffers included, so it sits around 100 to 300 KB on every frame where WebGL's is 0 on a
quiet one; `tex` is `queue.writeTexture` and `copyExternalImageToTexture`.

**"Not JS" is where the trace comes in.** WebKit has no GPU timer queries, so a GPU-bound frame
reads as a long gap with a short `cpu` and that is all the page can say about it. `trace` records
Instruments' Metal System Trace across all processes — WebGL draws in `com.apple.WebKit.GPU`, not in
the app — and the report prints the worst five frames on the wall clock so they can be found on the
trace's timeline. Open the `.trace` in Instruments and look at the GPU process's command buffers
under that timestamp. Safari Web Inspector (Develop ▸ tdub ▸ Rocket Rides, DEBUG builds only) is
the third view: its Timelines tab records JS call stacks for a frame the report flagged as `JS`.

Captures and traces land in `perf-captures/`, which is git-ignored. In a desktop browser,
`?perf` keeps the capture on `window.__perfCapture.last`; `__perfCapture.download()` saves it, and
`node tools/ios-perf.mjs report <file>` reads it the same way.

### The unattended loop

`?perf` with somebody playing measures whatever they happened to do. `?bot`
([src/game/perfbot.js](../src/game/perfbot.js)) plays one fixed session instead, on pinned seeds:
`warm` (8 s), `fares` (40), `loco` (25, Loco held), `drift` (30, a brake tap before each corner),
`bigair` (35, straight over the arched bridges on Loco), `robbery` (up to 75: the bank rider, the
cut, the getaway), `cops` (35, a patrol spots the taxi and chases), then `crash` (14: the wreck, the
replay, the run-end card). Each scene is a `bot:<name>` note in the capture, so the report splits
fps, p95 and hitches by scene, and the bot's own tally of what each scene managed (drifts kicked,
hops, chases) is in the `bot:done` note. Until the crash the run cannot be lost: HP is topped up,
the fare and shift clocks are held, and a chasing cop is kept in its grace window. Same input, not
the same frames: a slow frame takes a bigger sim step, so compare scenes, not single frames.

```bash
node tools/ios-perfloop.mjs --device tdub --runs 3                       # build, install, 3 runs
node tools/ios-perfloop.mjs --device tdub --no-build --variants "webgpu=,webgl=renderer=classic"
```

`tools/ios-perfloop.mjs` builds and installs a DEBUG build, then for each run relaunches the app with
`?perf&bot` and the pinned base query (`governor=off&dpr=2&fps=60`: no resizes, never under 2x,
uncapped so headroom shows), waits for the `bot-done` save, copies it off, kills the app and lets
the phone cool (`--cool`, 180 s, longer after a hot run). Variants interleave so heat lands on each
alike. The shell writes the phone's **thermal state** into the capture (`thermal fair` notes, from
`ProcessInfo.thermalState`, through `ThermalBridge` in `GameViewController.swift` and
`src/util/thermal.js`); a run that starts above `nominal` is flagged and
kept out of the medians while a cool one exists. Everything lands in `perf-captures/loop/<stamp>/`
with a `summary.md`. The phone has to stay unlocked with Auto-Lock set to Never: the app holds the
screen on only while it is frontmost, and it is killed to cool.

## When a device renders nothing

A phone came up **black**: no city, no sky, no markers — and the page underneath it working
perfectly. The HUD counted, the tutorial talked, its spotlight tracked a taxi nobody could see.
Nothing in the toolbox above reaches that. `npm run check` passes, because the failure is not in
any of the logic it asserts; a screenshot from this machine is a picture of this machine's GPU.

**The failure is silent by construction.** Three of the ways a WebGL page stops producing pixels
throw nothing at all:

| What happened | What three does | What you see |
|---|---|---|
| Context lost (memory pressure, driver reset, the OS reclaiming the GPU) | `console.log('THREE.WebGLRenderer: Context Lost.')`, sets a flag, every later `render()` returns immediately | black |
| A shader the driver refuses to compile | `console.error('THREE.WebGLProgram: Shader Error …')`, carries on | that material missing |
| No context could be created | `console.error`, from `webglcontextcreationerror` | black |

So `index.html`'s error overlay never opened — it only listens for `error` and
`unhandledrejection`, and none of the above is either. Three legs were added for this:

**1. Three's own reports are mirrored onto the screen.** An inline script in `index.html`, ahead
of the module so it catches a context-creation failure mid-evaluation, wraps `console.log/warn/
error` and copies the messages above into the `#error` panel. It is an **allow-list, not a
`THREE.` prefix match**: that panel covers the whole screen, and three writes plenty of benign
prefixed warnings that would turn a working build into a broken-looking one.
`Context Restored.` takes the panel back down.

**2. `?diag`** puts [the renderer readout](rendering.md#the-renderer-readout--gamediagjs) in the
bottom-left corner: the GPU's own name, what the context was *granted* as opposed to asked for,
whether the context is alive, how many draw calls the frame just made, and `mid` — one pixel read
back out of the frame that is supposedly on screen, which is what separates "drew nothing" from
"drew the city and never presented it".

**3. `?safe` and the budget flags** let the renderer be turned down from the address bar, on the
device, with no rebuild. Each drops one of the four things this page asks a GPU for that a plain
three.js page does not:

```
?msaa=off        the multisampled back buffer — the largest single allocation at DPR 2
?shadows=off     the sun's 2048² shadow map (?shadows=1024 for a quarter of it)
?dpr=1           the drawing buffer itself, quartered
?ao=off          the depth prepass, its two render targets, and the patch on every material
?safe            all four at their cheapest, in one load
```

`?safe` is a **playable** configuration rather than a diagnostic one — a device that only works
this way can still be played this way. Every flag overrides it, so `?safe&msaa=on` bisects upward
exactly as `?msaa=off` bisects down, and the flags reach the
courier cargo chip's renderer, the taxi finder's and the rider-finder chips' under `?chips=on` too: each of
those opens a WebGL context of its own, and "how many contexts is this page holding" is part of what
`?safe` is asking.

**Android defaults to it**, as a holding measure — see below. The consequence for bisecting is
that a bare `?msaa=off` on an Android device tells you nothing, because the other three are
already off: reach for **`?safe=off`** first and bisect down from the full budget
(`?safe=off&msaa=off`, and so on). Desktop and iOS are unaffected and bisect either way.

The order to try them in is the order of what they rule out. `?diag` first — it answers *which
kind* of failure this is before anything is changed, and `ctx LOST`, `calls 0`, `calls 40` with a
black `mid`, and `calls 40` with a *sky-blue* `mid` are four different investigations. Then
`?safe`, which is the one load that says whether the device will render this scene at all.

### What the first one turned out to be

`?diag` on the reporting device, in one screenshot:

```
ANGLE (Imagination Technologies, PowerVR D-Series DXT-48-1536, OpenGL ES 3.2)
webgl2 · aa yes (4x) · stencil yes (8b)
depth 24b · maxtex 8192 · vary 15 · funif 1024 · tex 24
flags msaa=on shadows=2048 dpr=2 ao=on
ctx LOST · calls 37 (stale) · tris 22969 · progs 27
822x1520 @2.625 · 60fps · mid --
```

`THREE.WebGLRenderer: Context Lost.` three times over, and the city visibly rendering for about a
second between each. **A context-loss loop**, not a rendering bug: 37 draw calls and 23k triangles
say the scene was fine right up to the moment the driver reset. The GPU is a PowerVR D-Series —
the Tensor G5 — which is a different vendor from every previous Pixel and a very new driver.

`game/recovery.js` is the answer to the loop itself: turn the budget down rather than leave the
player looking at a black screen. It de-escalates in two steps, split by what a live renderer can
change (pixel ratio, shadow map size) versus what needs a new context and new programs (MSAA, AO).

`?safe` holds on that device. **Which one of the four flags is the trigger is still not known** —
the four single-variable loads have not been run — so Android defaults to the whole reduced budget
in the meantime. That default is deliberately wider than the evidence (one device, not a platform)
and costs real quality on Android phones that were rendering this fine; it is taken because the
failure it avoids is not "slightly soft" but "black screen, no game", and recovery can only climb
*down* from a budget, never up. It should be replaced with whichever single flag turns out to be
responsible. `?safe=off` is the escape hatch that keeps that narrowing possible on the affected
device.

Note `vary 15` — `MAX_VARYING_VECTORS` at the ES spec minimum, against 31 on a desktop. It is not
what caused this (a program over the limit fails to link, and 27 linked), but it is the sort of
headroom this panel exists to show, and it is worth remembering before adding a varying.

### Reading the pair

The first report of this was **Android Chrome, with iOS Chrome on the same build working fine**.
That pair is worth reading carefully rather than as "mobile is broken": iOS Chrome is WebKit, so
it shares nothing below the JavaScript with Android Chrome's Blink and ANGLE-over-GLES. It says
the scene, the shaders as written and the game logic are all fine, and puts the fault in the
bottom half of one browser on one GPU — which is exactly the half none of the headless tools can
reach, and why the panel reports the driver's own strings and limits.

## Working notes

These are the things that have actually cost time on this project:

- **Assertions catch what screenshots can't.** A yaw = −2π deadlock, four separate airport traffic
  bugs, unfair fare deadlines, and cars driving off the map to x = −1064 were all found headlessly
  and would all have looked fine in a still.
- **The real cost is round trips and self-inflicted breakage**, not compute. Batch verification
  into one `npm run check`.
- **Never patch with a blind `s.replace()`.** A no-op replace fails silently and you discover it
  three steps later. Every scripted edit should assert its match and exit on NO MATCH.
- **`vite preview` serves a stale `dist/`.** Rebuild first, or verify against `npm run dev`. This
  has invalidated a verification run before.
- **Check assumptions with a sweep.** "A longer signal cycle will read calmer" was wrong, and one
  parameter sweep showed it immediately (14s → 3.80, 28s → 2.36 throughput).
- **Measure the metric itself.** An early green-wave measurement always read exactly 50% because it
  released phantom cars at random phases — a wave only helps a platoon released *by* a green. The
  metric was broken, not the signals. It was broken **twice more** after that, both times reading
  plausibly the whole while: it walked `i = 0..GRID` along a row whether or not those roads existed,
  driving a phantom platoon straight through a park district; and it looked for its release green at
  `(0, j)`, which is on the ring for every interior `j`, so the condition never fired and every
  platoon in fact departed at `t = 0`. It now walks a *chain* — the network's maximal through-route,
  which stops where the road does — and releases at the first signalised junction the platoon
  actually meets. The number it prints is not comparable to the old one.
- **A sweep has to sweep the thing that varies most.** `soak.mjs` averaged over nine *situations* on
  one *city*, and the city is the larger source of variance: a change that shifted that one city's
  signal offsets moved the median a whole fare, while across six cities the same change was
  invisible. It now rerolls the city per run, the way `main.js` does, connectivity check included.

## Test hook

The tools drive the game through `window.__taxi` (`traffic`, `boost`, `skids`, `police`, `fares`,
`daylight`, `pause`, `routeTo`, `findRoute`, `findRouteVia`, `pathDrag`, `isSelected`, `redraw`)
rather than through the DOM. That's what makes the suite fast.

`pathDrag` is there for the one thing only a browser can check about
[dragging the route band](gameplay.md#dragging-the-route): that a press on the band beats
`attachDragPan` to the gesture. Its `hitTest(clientX, clientY)` is what lets the camera-pan checks
pick a drag origin that is *not* on the band — there has been a route on screen since the fare tap
above them, and a pan check that quietly started re-routing the taxi instead would go on passing
while measuring the wrong feature. `routeScreenPosition()` is the other half: a point on the band
to press, read off the same `routePath` the band is built from, so a band that stopped being drawn
where the tool thinks it is fails rather than drifting.

That check also holds its gesture **open across CDP round trips** — `pointerdown`, the moves, then
a sleep, then `pointerup` — because the re-plan happens in the frame loop rather than in the move
handler. The route the drag produces does not exist yet when the last `pointermove` returns.

> Shot mode renders **once** and stops — there is no loop behind a frozen shot. Poking the world
> over CDP therefore changes nothing on screen until `__taxi.redraw()` is called, and
> `Page.captureScreenshot` will happily hand back the stale frame with no sign anything is wrong.
> That is how a shader patch that was genuinely broken looked identical to one that worked.

> `tools/smoke.mjs` clicks with synthetic DOM events. CDP's `Input.dispatchMouseEvent` is accepted
> in this headless config but never produces a DOM click, so it tests nothing. The picker, raycast
> and listener are covered; Chrome's OS-level input plumbing is not. **Keys are the exception** —
> `Input.dispatchKeyEvent` does arrive, which is why the [spacebar hold](gameplay.md#spacebar) is
> checked with real key events and the taps around it are not.

Two things about that tool bit once and are worth keeping in mind when adding to it.

**It targets `body > canvas`, not `canvas`.** Every rider-finder chip carries its own 38px WebGL
canvas, inside `#rider-finder-stack` — which sits *earlier* in the DOM than the game's canvas. Once
a rider was waiting, `querySelector('canvas')` handed back a chip, so every gesture went to a
38-pixel button in the corner. The drag check failed for it; the tap check *passed* for it, because
a click on a chip's canvas bubbles to the chip's button and dispatches the taxi anyway. The
[cargo chip](gameplay.md#the-load-is-carried-into-the-hud) has since put a 42px canvas earlier still —
it lives in `#hud`, the first element in the body — and the
[taxi finder](rendering.md#getting-back-to-the-taxi) a 44px one beside the rider row, so the rule has
several things enforcing it now. Note that the chips themselves are only there because **this tool
loads the page with `?chips=on`** — they are off on an ordinary run now (see [finding the next
rider](gameplay.md#finding-the-next-rider)), and the flag is what keeps the two checks that cover
them, and this trap, alive.

**It waits out the opening vignette before it touches anything**, and that wait doubles as the one
end-to-end assertion [the vignette](gameplay.md#the-opening-vignette) can only get in a page: the
sequence has to finish and hand the taxi back to the traffic model, rather than parking the run in a
garage forever. It is polled on the sequence's own `phase()` rather than slept — under the software
renderer the vignette's clock advances at a fraction of wallclock, so a couple of seconds on a GPU
is a minute here and any fixed wait is either far too long or a flake. Everything below it needs the
wait anyway: the fare board is held empty for the whole vignette, so there is nothing to tap until
it lands.

**The skip gets a page of its own**, for the one reason a check ever should: the claims are mutually
exclusive. The wait above needs a vignette that runs all the way to its end and
[tap-to-skip](gameplay.md#tap-to-skip) needs one that doesn't, so a second target boots the game
again and taps it mid-sequence. Every part of that is browser — a `pointerdown` on the canvas, a
black div that has to be on top of the HUD *and* taking the taps (`elementFromPoint`, not the
`hidden` flag: only the first one can tell a cover from a cover that is painting under something),
and a fade that has to take itself back down. What the black is hiding — the handover and the camera
snap — is arithmetic, and `tools/probe.mjs` has it.

**The camera checks emulate a phone.** Drag-to-pan, both follow-cams and the rider peek are all
gated under `NARROW_VIEWPORT = 768`, and the tool launches a 900px window — so the drag check was
asserting a feature that is deliberately switched off there. That half of the run now flips to a
390×844 viewport with `Emulation.setDeviceMetricsOverride` first.

**A backslash inside an evaluated template literal is eaten before the page ever sees it.** Every
assertion in this tool is a JavaScript string built here and run there, and a template literal
resolves its own escapes on the way: `/^rgba?\(/` written in `smoke.mjs` arrives in the page as
`/^rgba?(/`, an unterminated group. It needs `\\(`. What makes this worth a paragraph rather than a
shrug is the blast radius — the page threw a `SyntaxError`, `evaluate` hands a thrown expression back
as `undefined`, the caller's `JSON.parse` threw on that, and the run ended there. The edge-arrow
check and **every check after it** (the cargo chip, the taxi finder, the pedals, the initials, the
offline reload — a good half of the suite) silently stopped running, with nothing but the tool's own
`n/m checks passed` summary to say so. Read that total, not just the absence of FAILs.

**The tutorial's spotlight is checked as two claims, not one.** That the city dims for the rider
beat, and that the pool is centred on the *rider* rather than on the taxi — each passes on its own
against a real failure, since a pool at full opacity still parked on the car is exactly what a
`classList.contains` check waves through. It is browser-only in every part (a CSS gradient on a div,
aimed through the live camera, switched by a class on `body`), which is how it once shipped aimed
correctly and never switched on: see [the spotlight](gameplay.md#the-spotlight).

A third is about reading state back: anything asserted *at the instant of* an input has to be
gathered inside a single `Runtime.evaluate`, with no `await` in the middle. Split across round
trips the page renders in between — long enough that a pan reads as having already jumped, which is
precisely the bug that check exists to catch.

**The offline check only means anything against a built preview.** The service worker registration
in `main.js` is skipped under `npm run dev` on purpose — see
[architecture.md](architecture.md#installability-and-offline-support) — so run this tool with
`--url http://localhost:4173` (or the deployed site), not against the dev server. The check disables
Chrome's own HTTP cache before going offline, which is what makes a pass mean the worker's Cache
Storage actually served the reload rather than the browser's ordinary disk cache quietly covering
for a worker that isn't caching anything.

**The Home Screen screen is checked here for want of anywhere better.** It is a user-agent test
([rendering.md](rendering.md#the-add-to-home-screen-screen)), so nothing in the node suite can see
it — and it is invisible on every machine the game is developed on, which is exactly how a broken
condition ships. The run opens a *second* page under an emulated iPhone, because the emulation has
to be in place before the navigation. Five things are asserted there, and the one that is easy to
get subtly wrong is worth naming: that the steps read back **More → Share → Add to Home Screen, in
that order**. Naming a first tap that isn't on the player's screen sends them hunting for a button
that doesn't exist, and a wrong list renders perfectly well, so only a check that reads the labels
catches it.

The rest: it shows under an iPhone user-agent and not otherwise, it returns after a reload (nothing
is remembered, so a dismissal that persisted would be the bug), and the run hold — no fare may exist
while the screen is up, and one must appear once it is dismissed. That second half matters as much
as the first: a hold that is never released is a game that never starts.
