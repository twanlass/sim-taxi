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
| `native/RocketRides/` | The app. Generated by XcodeGen from `project.yml`; the `.xcodeproj` is committed, for Xcode Cloud ([TestFlight](#testflight)): regenerate and commit it whenever `project.yml` or the file list changes. |
| bundle id | **`com.twanlass.rocketrides`** as committed (`Config/Base.xcconfig`, the TestFlight build); every build on the Mac passes `-xcconfig Config/Dev.xcconfig` for **`com.twanlass.rocketrides.native`**, a development id of its own, so a local install never replaces the TestFlight app |
| `native/RocketRides/RocketRides/Render/` | Metal: the renderer, passes, `.metal` shaders |
| `native/RocketRides/RocketRides/Sim/`, `Game/`, `City/` | Ported JS, one Swift file per JS file, same names |
| `native/RocketRides/Data/` | Baked files the app ships: `city.bin` (`tools/bake.mjs`), `sim.json` (`tools/simstate.mjs`), `ambient.json` (`tools/ambientstate.mjs`), `kit.bin` (`tools/kit.mjs`) and the rest. Generated, and **committed**, so Xcode Cloud can archive a clean clone ([TestFlight](#testflight)): commit a re-bake with the change it belongs to. |
| `native/RocketRides/stations/` | **Test data: kept out of the bundle.** Station dumps and the web's own stills. Pushed to the phone at test time (`devicectl device copy to`) or read by the simulator from a path. |
| `native/RocketRides/shots/` | The committed comparison sheets, one per slice |
| `native/MetalSpike/` | The GPU spike. Kept as the measuring stick; not developed further. |

## Re-baking

The app builds no city. It reads `Data/`, so a change to the map, or to a number that data carries, reaches it with:

```bash
npm run bake:native     # about two minutes on a four-core cloud box; then commit what it changed
```

`tools/bakenative.mjs` starts a dev server of its own, runs every bake in the order they need each other, holds
`city.bin`, `kit.bin` and the JSON against each other (`tools/nativedata.mjs`), and only then copies over the files that
changed. If a step fails, `Data/` is as it was. With nothing changed it writes nothing.

- **The kit is not replaced.** A whole new one brings in every web change since, and a mesh with no Swift behind it stands
  in the city unposed. `tools/kitmap.mjs` lists what the map places (the lamps, the lit windows, the hydrants, the police
  station, the snowy and holiday cities and so on) and the pivots the app turns things about, and copies over only those
  that differ. **Something new that the map places needs a name on its list**, once the app has the code for it.
- **What was put down or taken away by hand comes along** (`PLACED_PROPS`, [city.md](city.md)): `tools/worldstate.mjs` takes
  out of `world.json`'s prop plan what is gone and adds the rest in the kit's order, and stops if the kit says otherwise.
- **The taxi, the shop's parts and the people are not covered.** They go in by graft (`tools/kitgraft.mjs`) with the Swift
  that draws them.
- **`npm run check` says when the data is behind**, in a note at the end and never as a failure, since a web change is free
  to land first. `tools/nativestale.mjs` runs the bakes that need no browser again and compares the values, and holds
  each builder of the city against its fingerprint in `native/RocketRides/baked.json`, which the command rewrites.
- **Two branches that both bake conflict** in files git cannot merge. Take either side and run the command again.

## Launch arguments

The app reads these through `UserDefaults` (`-name value`), as the spike does:

| | |
|---|---|
| `-station <path>` | Load a station dump (camera, sun, time of day, frozen movers) instead of starting a run |
| `-still <path>` | Render one frame offscreen to a PNG and quit. `-stillw`/`-stillh` set its size (default: the station's own). |
| `-vignette 0` | Land the opening vignette at once (`?vignette=off`): the taxi starts on the street with the door up. `-pickup` and `-steps` do the same, unless `-vignette 1` keeps it running for a still partway through. |
| `-close "zoom[,x,z]"`, `-door "side,angle"` | Stills aids: the camera cut onto the taxi (or onto x, z) at that zoom, as `__taxi.controller.cutTo`; the taxi's rear door held open on one flank, as `__taxi.traffic.setTaxiDoor`. |
| `-play <story\|arcade\|1>` | Skip the title and begin a run at once (`RunFlow`'s `skipTitle`, the web's reload into the run). `story`/`arcade` also store the mode, as the title's pick does; any other value keeps the saved one. `-still`, `-steps`, `-pickup` and `-drive` skip the title too, so the stills aids still show a run under way. |
| `-run <n>` | As `?run=`: the run seed, which the shop's cards, the riders, the traffic and the weather draw from. Random each launch without it (`RunSeed`, Sim/Rng.swift), and printed as `[native] run seed <n>`. The arguments that draw a set frame or time a set run (`-station`, `-still`, `-steps`, `-pickup`, `-drive`, `-warmup`, `-titleat`, `-duration`) keep the city's seed, as shot mode does. There is no `-seed`: the app has one baked city. |
| `-fixedstep 1` | 1/60 s per frame whatever the display does, as `?fixedstep` |
| `-live 0` | Draw the station's frozen frame alone. On by default except for `-still`, so the parity stills stay frozen. |
| `-warmup <s>` | Run the traffic this long before the first frame (a live still: `-still x.png -live 1 -warmup 12`) |
| `-duration <s>`, `-tag <name>` | Timed run that prints a `SUMMARY` line and writes `Documents/summary-<tag>.json`, as the spike does |
| `-scale <s>` | Pins the render scale's cap at `s` pixels per point, as `?dpr=` does: the Quality row's resolution half stands aside, the governor still steps below it ([Quality](#quality-antialiasing-and-the-governor-native-quality)). |
| `-scale3x 1` | Ultra at the screen's own 3 pixels per point again, with its floor of 2, rather than the iPhone's 2 ([Quality](#quality-antialiasing-and-the-governor-native-quality)). Native only. |
| `-fps <n>` | Pins the frame rate, as `?fps=` does: the Quality row's frame-rate half stands aside. |
| `-shadows`, `-ao`, `-bloom` | Render knobs for A/Bs. The defaults are the game's look. |
| `-msaa 0\|1` | As `?msaa=`: 4x MSAA on or off for this launch, beating the Antialiasing row. On means no occlusion target, so no AO, bloom or CRT screen, as on the web. |
| `-quality <ultra\|regular>`, `-antialias 0\|1` | Test aids: the Quality or Antialiasing row picked and saved before the first frame, as a tap would (Antialiasing, as a tap, takes effect at the next launch). |
| `-qualityswap <s>` | Test aid: the Quality row flipped `s` seconds in, as a tap on the other option would, to watch the live change in the `[quality]` lines. |
| `-heat <state>[,s]` | Test aid: the governor handed that thermal state (`fair`, `serious`, `critical`, `nominal`) `s` seconds in (default 5), as the thermal notification would. The simulator never leaves nominal. |
| `-governor off`, `-govfloor classic`, `-thermalgov classic`, `-sharpen <0..1\|off>` | As `?governor=off`, `?govfloor=classic`, `?thermalgov=classic`, `?sharpen=`. |
| `-hud 1` | The timing overlay (fps, GPU time, thermal state). Off by default now that the game's own HUD is up. |
| `-newmove <move>[,t]` | Stills aid (`drift`, `uturn`, `overtake` or `repair`, the depot's card): that move's New Move card opened three seconds in, whatever the gates say (`__taxi.newMove.open(name)`), its clip held at `t` s (`newMove.seek(t)`) |
| `-uipreview <state>` | The 2D interface over fake data (`UI/UIPreview.swift`; states listed at its top). The game is left alone. |
| `-pickup 1`, `-wide <k>` | Stills aids: hop the taxi to the first rider; widen the camera by `k` |
| `-people classic`, `-neighbors classic` | As `?people=classic` (the box people, and nobody on the streets but riders) and `?neighbors=classic` (block people, empty sidewalks) |
| `-weather <sun\|squall\|snow>` | As `?weather=`: an Arcade run's first spell pinned (`WeatherTurn`'s `kind`). Story keeps its squall. |
| `-weather rain` | Native only: `-squall 0.5`, the cell over the middle of its crossing, for a still of the rain |
| `-weather off` | Native only: the renderer without the weather (function constant 3 off), for a cost A/B. The game still steps it. |
| `-squall <0..1>` | As `?squall=`: the cell that far along a crossing on the first frame. The web pins it; here the crossing clock is set 30 s short and the weather alone runs up to it, so the wet map, the lens and the lights have caught up. |
| `-snow <depth>` | As `?snow=0.8`: Snow Day's snow on any day, its cover held at that depth (dressed for the holidays too, unless `-holiday off`) |
| `-holiday on\|off` | As `?holiday=`: the holiday dressing pinned on or off rather than by the month (`Game/Holiday.swift`). The stills aids (`-station`, `-still`, `-steps`, `-pickup`, `-drive`) are undressed unless it is given, as shot mode is. |
| `-weatherat <s>` | As `?weatherat=`: an Arcade run's weather clock started that far in |
| `-weatherfast 1` | As `?weatherfast`: Arcade's weather turns quickly (the ⚙️ panel's hidden Fast weather row) |
| `-strike 1` | Lightning on the frame a still draws (after `-steps`) |
| `-crash <s>` | A crash on demand: `s` seconds into the run (counted once the vignette is done and the taxi is free driving), the taxi is put 9 units in front of the nearest car that has that much lane left and is off the bridges, facing it at 20 u/s with the gas held and 1 hit point left. The collision check then wrecks it for real, through `onImpact`: the blast, the shells, the driver (if the closing speed reaches `EJECT_CLOSING`), the replay, the iris and the card. The web has no such parameter; `__taxi.wreck()` in the console is the nearest thing. It fires again on every run after Play Again. `-crash 1 -play arcade -vignette 0` is the quick way to watch it. |
| `-robbery <1\|now\|off>` | The bank robbery (Game/GameStory.swift). `1`: Monday's rules (`today.bank === 'force'`), so the bank rider comes after the second drop-off and is always the robbery, in any day of the week. `now`: that, and `robbery.force()` a second after the opening hands over, wherever the taxi is (the cut, the robber's line, the alarm and the getaway in the first 15 s). `off`: no bank rider. |
| `-spook <here\|classic>` | The getaway's pill (Game/Spook.swift). `here`: it floats ten units ahead of the taxi as the getaway opens (`-robbery now -spook here`). `classic`: none. |
| `-reelshare classic` | As `?reelshare=classic`: no Share button on the highlight reel. |
| `-getaway classic` | As `?getaway=classic`: the getaway's four checkpoints instead of the heat meter. |
| `-reel classic` | As `?reel=classic`: the run-end card with only the still of the ending in its frame. |
| `-race <1\|classic>` | The street race. `1`: `?race=soon` (the first racer four seconds into the run, no drop-offs needed) and the day's "no racers today" lifted. `classic`: no racers, as `?race=classic`. |
| `-raceyes <s>`, `-raceburn 1` | `tools/macstill` only, with `-race 1 -viaframe 1`: the racer's offer is taken (tag, then "Yep"), the wipe closes at once, the taxi readies at the line, and the steps stop `s` seconds into the race; with `-raceburn 1` the gas goes down through the count instead and the steps stop `s` seconds into it (the burnout). Prints each race phase as `[macstill] race: <phase>`. `shots/ghosts-race.jpg`. |
| `-heli 1` | The police helicopter flies over the taxi for the whole run, robbery or not (no web equivalent). |
| `-soundlog 1` | A `[sound] t=… name` line for every `sfx.play` asked for (`-` where it was refused) and a `[haptic] t=… name` for every buzz, on stdout (Audio/GameSound.swift, Platform/Haptics.swift) |
| `-soundscript <steps>` | Scripted thumbs for comparing `-soundlog` with the web's: `gas:a-b`, `brake:a-b` (held from a to b seconds after the handover), `horn:t` (a tap on the taxi), `race` (Yep whenever the racer offers), `robber` (the robber's line tapped away). Audio/SoundScript.swift |
| `-patrol 1` | Every patrol that is out comes on duty at once (`patrol.state.cooldown = 0`) rather than 5-12 s in. |
| `-tutorial <0\|boost>` | `0`: no tutorial (as shot mode and a player who has seen it). `boost`: the rider's beat answers itself and the first drop-off counts as made, so the third beat ("Hold to floor it") comes up 2 s after the handover, for a still. The stills aids (`-still`, `-steps`, `-pickup`, `-drive`) never run it, as shot mode doesn't on the web. |
| `-depotcall 1` | The depot's repair line as if the taxi could be repaired (`canRepair`, which otherwise waits for a damaged taxi), said at the handover. Needs the tutorial out of the way: `-tutorial 0`. |
| `-parcel 1` | The courier's gate opened at once (shot mode's `untilParcel`: the board's drop-offs read as at least 9), so a package goes up on a corner on the first frame of the fare loop; its corner prints as a `[parcels]` line. `shots/parcel.jpg` is the web's `?shot=parcel&parcels=1` beside `-play story -vignette 0 -parcel 1 -steps 30 -close "34,-17.583,41.5"` (the shot's corner; 34 rather than the shot's 11 because a `-still` frames through the phone's `landscapeFit`, which shot mode doesn't). |
| `-taxiflash <level>` | Stills aid: the taxi's highlight held at that level (`TaxiFlash`; the flash peaks at 0.944), as `__taxi.traffic.setTaxiHighlight(0.944)` on the web. `shots/taxi-flash.jpg`. |
| `-uipreview cargofly`, `-cargoflyat <p>` | The cargo chip arriving (a food order, from up-left), its fly-in held at progress `p` (0 to 1 on cargochip.js's curve) for a still. `shots/cargo-fly.jpg` is `-cargochip classic`. |
| `-uipreview lunch` | The lunch rush's bar, its clock from 26 s down to 2 (plain, red, 3D), and its five orders, one handed over every 4 s, and the drop-off's arrow over the row. |
| `-ordertalk 1` | The drive-through's four subtitles from the handover on, as if the taxi stood in the lot (they otherwise start when the burger lot takes the taxi). |
| `-hitcue <chip\|edge\|both>` | As `?hitcue=`: the chip over the roof and/or the red edge on a hit. Off by default, as on the web. |
| `-coplight 1` | A cop light's pair held at full strength 4 units either side of the taxi along x (red at +x, blue at -x), for a still of the point lights' wash. The web's twin: pin `coplight-red-0`/`coplight-blue-0`'s `intensity` at 62 and place them by hand. |
| `-gamecenter 0` | No Game Center: GameKit is never attached, as the web outside the app, so there is no sign-in sheet over an automated session, no Scores row, and nothing is submitted. On by default. |
| `-plow 1` | Stills aid: the snowplow brought on at the first chance wherever there is snow (`-snow 0.6`), as the web's `__taxi.plow.spawn()` from the console; prints `[native] plow: truck at x, z` for `-close` (Game/SnowDay.swift). |
| `-santa 1` | Stills aid: every ordinary rider dressed as Santa (FaresPose.swift), the web's `__taxi.fares.slots[k].passenger.standing.setSanta(true)` from the console; prints the first one's place as `[native] santa: rider at x, z` for `-close`. `tools/macstill` reads `-close` too. |
| `-drag "x0,y0,x1,y1[,at[,dur]]"` | Stills and test aid (the simulator cannot be dragged from the command line): one finger down at (x0, y0) in the frame's points `at` s of game time after the handover (default 1), drawn to (x1, y1) over `dur` s (default 0.5) and lifted, through the map's own listeners (`Game/MapPan.swift` `DragAid`). Prints `[pan]` lines, as the camera's rides home do. Points rather than a delta because an argument starting with "-" reads as a key. `shots/drag-pan.jpg`. |
| `-gravesmash <s>` | Test aid (Game/GraveSmash.swift): `s` seconds into free driving, the taxi is set down on the ring road 6 units west of the graveyard's west wall, facing it at 16 u/s, so the whole smash runs: the hole, the rubble, the dust, the shake, the crash and the buzz, ~15 HP off the taxi, and on across the lot over the headstones and the statue. Prints `[gravesmash]` lines (lengths standing, HP, rubble). No web twin. `shots/grave-smash.jpg` is `-play arcade -vignette 0 -tutorial 0 -gravesmash 0.5 -steps 62` and `-steps 320` with `-close "16,-46,-58"` in `tools/macstill`. With `-gravegate 1` the taxi is set down 6 units north of the north gate heading through it instead, and `[gravesmash] gate down` prints once it goes; `shots/grave-gate.jpg` is that run. |
| `-smash <s>` | Test aid (Game/SmashWire.swift): `s` seconds into free driving, the taxi is set down beside the nearest standing post box or cart and it is knocked over as if hit at 12 u/s, so the whole smash runs (dust, shake, sound, buzz, and with a job on, `-pickup 1`, the half step and its word). Prints `[smash]` with the meter before and after. `shots/smash-payout.jpg`. |
| `-taxiat "@x,z,yaw[,v]"` | Stills aid (Game/SmashWire.swift): on the first frame of free driving the taxi is set down at (x, z) heading `yaw` at `v` u/s, so `-drive` and `-steps` can take it where a run would not have reached: round the Y, through the flatiron's square. The `@` keeps a negative x from reading as a launch key. Prints `[taxiat]`. No web twin. The Y/V stills: `-taxiat "@31.9,28,-1.5708,9" -drive "0,0" -steps 45 -close "52,38,46"` (the Y's arc) and `-taxiat "@-25.07,-48.08,-1.97,10" -drive "0,0" -steps 68 -close "52,-27.5,-43"` (two café tables and a newsbox). |
| `-titleat <t>` | Stills aid: the title's first `t` seconds run in fixed steps (the slide's clock at exactly t after round(60 t) frames, the traffic running behind it), whatever `-still` says about skipping the title. Prints a `[title]` line with the clock and the camera. The web's twin is `tools/titlestills.mjs`, which holds every `requestAnimationFrame` and hands them out one at a time. `shots/title.jpg`. |
| `-titleplay <p>` | With `-titleat`: then Arcade is pressed (no backstory), and the frames run until the camera has covered `p` (0 to 1) of the way from where the slide had it to the depot door, or until the opening's approach hands over, whichever is first. `[title] play +n progress …` says where it stopped. |
| `-bust <s>` | Test aid (Game/GameStory.swift `StoryDebug`): `s` seconds after the handover, `bustByPolice` as if a cruiser had rammed the taxi's right flank at 12 u/s: the dent, the shove, the pull-in under the iris and the Busted! ending. Prints `[story] -bust`. No web twin (`bustByPolice` is not on `__taxi`). |
| `-crashguest <1\|race\|garbage\|fire\|ambulance\|plow>` | With `-crash`: the taxi is driven into a guest car only: any (`1`), or that owner's (the street racer with `-race 1`, the garbage truck with `-garbage soon`, the fire engine with `-fire soon`, the plow with `-snow 0.6 -plow 1`), for a still of its wreck ([Guest cars' wrecks](#guest-cars-wrecks-and-the-replays-other-cars-native-wrecks)). The `[crash]` line names which. |
| `-garbage soon`, `-fire soon` | As `?garbage=soon` and `?fire=soon`: the garbage truck's first run, or a fire and its engine, a few seconds in. |
| `-ambulance classic\|soon` | As `?ambulance=`: none, or a skater hurt as soon as the taxi is near the park. |
| `-uipreview sirenglow\|robberyglow\|replayflash`, `-flashat <p>` | The screen's washes alone over `-uibg black` (the HUD away): a lit cruiser off the right edge, the getaway's six blooms at full strength (`RobberyGlow.update(1, true, 0.05)`), the replay's white flash held at progress `p` (default 0.25). `shots/small-looks-2.jpg`. |
| `-reducedmotion 1` | As the system's Reduce Motion (`prefers-reduced-motion: reduce` on the web): the iris never closes on an ending, the run-end card comes straight up. |
| `-reducedmotion 1` | As the system's Reduce Motion (`prefers-reduced-motion: reduce` on the web): the iris never closes on an ending, the run-end card comes straight up, the startup screen is its quick fade alone. |
| `-uipreview credits -eggat <ms>` | The Credits page's easter egg ([below](#the-credit-egg-native-creditegg)) started by itself once the page has laid out and held at `ms` after the tap, silent: 0 is at rest, 400 the taxi arriving, 900 the hop, 1200 the rev, 1700 the boost. The web's twin is `tools/eggtrace.mjs --shots`. `shots/credit-egg.jpg`. |
| `-gloss 0` | Native only: the paint, the rim line and the glass off (their draws lit as plain props, function constants 4 and 5 off), for a cost A/B. |
| `-gputime <n>` | With `-still`: the same frame encoded `n` more times and the median of their GPU spans printed (`[spike] gpu ms median …`). `tools/macstill` reads it too, which is the cost measure that needs no simulator. |
| `-splash <t\|off>` | The startup screen ([below](#the-startup-screen-native-splash)): `t` holds it at timeline time t once the game is ready (stepped at 1/60, as the web's `?splashat=<t>`; the word stands at 1.05, the car lands at 1.77), with no fade; `off` launches without it. `tools/macstill` takes `-splash <t>` too and writes the splash alone at `-stillw`×`-stillh` (default 1704×786); a t under 1.05 (`0`) is the word standing through the load. |
| `-splashpart <id\|classic>` | The shop part the startup screen's taxi comes down wearing, or none (the web's `?splashpart=`). Random otherwise, never the last launch's. `tools/macstill` takes it too. |
| `-shiftclear <s>` | Test aid (Game/ShiftDone.swift): the first shift to start is `s` seconds long with its quota in and $400 in the till, so a shift's end, the Shop button and a real visit can be had without driving one. With `-breakevent`, each event too. A device that has never finished a ride wants `-simTaxi.firstRideDone 1`. |
| `-padscript <steps>` | tvOS only ([tvOS](#tvos-the-apple-tv)): a game controller's buttons held from the command line, for a simulator with no pad, through the same path a pad takes. `;`-separated, seconds after the pad starts: `gas:1-9`, `brake:9-10`, `stick:x,y:1-9` (the pad's own axes, y up), and presses `pause:12`, `cross:14`, `back:3`, `top:24` (△). A `stick` held 0.2 s moves a menu one row. |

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
- **`tools/bake.mjs` measures what stands still.** It runs the game at `?fixedstep` on the app's
  city seed (`NATIVE_CITY`, tools/nativecity.mjs) and keeps the draws whose key is unchanged at three moments, four game seconds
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
  `shadowSide`. One 4096 map stands in for the static 4096 and the fitted dynamic 1024 (the 2017 Apple TV splits them again: "Even frames").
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

Left for the slices that own them: the fare marker's pie (slice 4; it draws as its black glass now)
and cloud shadows (off in fair weather, slice 8). The paint, the rim line and the building glass
came later ([The paint, the rim line and the glass](#the-paint-the-rim-line-and-the-glass-native-gloss)).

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
0) and the drawbridge's lane closures (`setClosedLanes`). (Since ported, each in its own section;
the game's car count follows the difficulty curve: [the traffic count ramp](#the-traffic-count-ramp-native-ramp).
`tools/trace.mjs` and `simtrace` still pin 24 cars, as the web's headless tools do.)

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
- **Controls**: the HUD's own stick and pedals (`UI/ControlsView.swift`, slice 7). The interim
  layer that once made the left half of the screen a stick and the right half the pedals is gone:
  every touch the controls do not claim is the map's (see "The map in the hand" below).
- **Proof**: `tools/freetrace.mjs` against `native/RocketRides/tools/freetrace`: eighteen scripted drives
  (straight, corners, walls, drift, U-turns, Big Air, Mega Air over the drawbridge, reverse, the fog
  edge, the graveyard wall on the gas and at a creep, hand-offs; and for the steering port the
  corner pilot's turns, a car parked in the exit lane, both arches' railings, the skate park and
  both bent junctions), every frame, the pilot's aim, the junction path lane assist follows and the
  favoured side street included, worst difference 1.1e-13. Both sides hand the free drive the
  traffic (`nearby`) and the park's ramps (`groundAt`, `Data/people.json`), and a script can park an
  ambient car (`cars`). The six new scripts were added to `scripts.json` beside the twelve as they
  were authored: `--write-scripts` re-drives the web for the three pilot-driven ones (`corners`,
  `bigair`, `megaair`), and under the new steering `megaair`'s pilot stalls on the river wall in its
  first second-and-a-half and records 4 steps instead of 276 (its laps assume a drawbridge on street 3,
  which seed 296 does not have). The old steps still trace to 1.1e-13. The collider agrees with the
  live game on 3,710 distance probes. The frozen kit against the web's own frame at the bake: 4.68/255
  (`-frozen 1`, `build/kit-web.png`).
- **Approximated**: one baked city (seed 296) and one baked look; the traces drive a scripted
  drawbridge, not the real cycle; canvas-made textures (the garage's sign, a billboard) are blank.

### 4. The fare loop: done

The fare board runs in the app, in main.js's order (`Game.updateFares`, after the drawbridge),
with the shift, target and difficulty floor the run flow plans (slice 7: Story's day, or Arcade's
waves), no bank, and Joystick mode's collect-by-driving-up (`setSteered(true)`).

- **Ported, file for file** (`Game/`): `Route.swift` (every `find*`, `planOrigin`, the path
  helpers), `Difficulty.swift`, `ComboMeter.swift`, `Waves.swift`, `Sightline.swift`,
  `Urgency.swift`, `Fares.swift` (the module level and the types) and `FareSystem.swift` (the
  system), `FareMarker.swift`, `TargetRing.swift`, `FarePerson.swift` (the rider's poses and the
  curse bubble; the people rig's figure is `Person.swift`), `TaxiDoor.swift`, `SelectPop.swift`,
  `BoostMeter.swift`, and the pose side, `FaresPose.swift`, which finds each slot's meshes under
  `fareSlot<n>` in the kit. `ShiftBar.swift` (Arcade's wave bar, as state) is wired (RunFlow drives
  it, `UI/HUDView.swift` draws it) and traced by `modestrace`;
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
- **Approximated, or not yet**: the events also print as `[fares]` lines; the run's end is the
  shell's run-end card (slice 7); `failed` does not wreck the taxi (only a collision does: `Game/CrashWire.swift`); the robber's
  and Santa's kits are not in the kit (the web builds them on demand).
- **The marker's looks** (`FaresPose.swift`): the rings' beam is the renderer's ring-sweep shader
  (DrawU flag 134217728: `uHead` and `uTail` on the `ringSweep` node, each fragment faded by how far
  it trails the head, `aAngle` read as the torus's `uv.x` a turn), on the fare board's discs and the
  race's finish ring; the select pop lifts the rider's emissive from black (`KitNode.lift`); a fading
  rider is drawn blended without depth (any opaque mesh whose node opacity is under 1, see "Point
  lights and fades" below); and a marker stepped back behind the rider in the car dims its bloom
  (`KitNode.bloom`, game/bloom.js `setEmissiveScale`) rather than its emissive. The crystal's
  emissive follows its tint (`KitNode.tintsEmissive`: colour and emissive are one hue at two
  strengths, the bake's emissive is its colour x 0.35, so the ratio recolours both exactly), and a
  bag's colour is the tint on a bag baked white. Santa's `tintTo` and the courier pad's beam are
  drawn too (see "The small looks" below).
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
  ray comes from `CityCamera.ray`. Checked by tapping a rider in the simulator. The errands'
  pickables (a package's pin, the depot, the burger joint, the gas station) are in the same pick:
  see "The errands" below. Untraced, like the rest of the picker.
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

### The errands: the drive-through, the pump, the depot's visit and the courier

`Game/Errands.swift` is main.js's glue round the errands, line for line where its comments give
the line: `routeTo` (with Joystick mode's shortcut) and `scriptedRouteTo`, `freeStops`,
`canRepair`, `canFuel`, `resumeJob`, the depot run's `onArrive` (into `opening.enter`, the
repair, the $25 on the way out, the held clocks, the patrol's `hideout`), the lots' `onServed`
(the burger's $10 and its top-up, the gas station's $5 boost), the `detoured` re-plan, a lot trip laid again when a
rider boards, the courier's event block, and the pick handler's errand branches. The modules
under it (`DriveThru`, `BurgerRun`, `DepotRun`, `Parcels`, `CargoChip`) were ported and traced
earlier by `openingtrace`; this wires them. `Game` builds it with the opening's data and steps it
where main.js does (`beforeTraffic` after `opening.update`, `afterTraffic` after the collisions,
`afterFares` after the board); the run flow's reset steps (`lotRunsAbandon`, `depotRunAbandon`,
`parcelsReset`, `cargoChipOff`) reach it.

- **What comes alive**: drive up onto the burger joint's or the gas station's entrance kerb and
  the lot takes the wheel (the speaker and its subtitles, the radio's duck, the `burger` buzz,
  "−$10"); drive a damaged taxi up the depot's driveway and the door rises, the visit plays (the
  welder, `RepairFx`, behind the shut door), the car comes out repaired and "−$25" pops; the
  depot's line comes up the first time the car smokes, and goes for good once it has been sent in
  (`simTaxi.used.repair`). Packages appear after the first drop-off; driving over one collects it
  (`parcel-in`, the taxi's flash, the box lifting toward the cargo dock and the chip flying in
  from where it faded), over its pad delivers it (`parcel-out`, its pay). Taps work as on the
  web: a package's pin answers before the stick (as a rider's does), and a tap on the depot, the
  joint or the station does nothing, the player driving up to them. A tap on the
  taxi honks it and flashes it. A repair
  visit takes the HUD and the pedals away until it hands the car back (`visitAway`), and a tap
  skips it unless it lands on a rider or a package.
- **Proof**: `tools/errandtrace.mjs` against `native/RocketRides/tools/errandtrace` (the commands
  are in their headers). A pilot drove the web once and its thumb is the script
  (`tools/errandtrace/script.json`, 91 steps), replayed open loop on both sides: a package
  collected and delivered, the drive-through, the pump, then a knock to 30 hp and the depot's
  driveway, the visit and the drive back out, 2380 frames at 1/60 through the real `FreeDrive`,
  `Opening`, traffic and courier, and the taxi's flash level every row (`flash`, `TaxiFlash`).
  **1568 lines, 69,150 numbers, worst 7.1e-15, no divergence.** Re-author the script
  (`--write-script`) only when the web's driving changes under it. It was re-authored on 2026-12-26 for the
  gas boost: the pilot had stuck on a wall, so it is now set down at each lot's kerb (`at`).
- **The taxi's flash** (`Game/TaxiFlash.swift`, main.js `flashTaxi`/`taxiFlashAge`): the select
  pop's `popHighlight` envelope, stepped on sim time after the camera (L10230), held fare loop or not,
  drawn by `TaxiMesh.setHighlight` as geometry/taxi.js's white emissive lift of 0.32 on every mesh
  wearing the three materials it lifts (the shell's: shell, bumpers, mirrors, the shut chequers,
  the loose bumper bar; the steered wheels'; the hat's), through `KitNode.lift`. Fired by a
  collected package, a tap on the taxi, and the camera's two rides home (`panToTaxi`'s landing and
  `rideHomeAfterPick`'s), wired with the drag pan (see "The map in the hand"). Off at the run reset (`taxiHighlightOff`).
- **The load's fly-in** (`UI/GameBridge.swift`, `LoadDiscsView`, and under `-cargochip classic` the `CargoDock` in
  `UI/HUDView.swift` that the rest of this describes): the
  `loaded` cue's point is projected (`Game.screenPoint`) and handed to `CargoChip.flyIn` (the
  traced model), whose slide (26% of the way, capped at 120 pt) the dock plays as cargochip.js's
  Web Animation does: one progress on `cubic-bezier(0.22, 1.12, 0.36, 1)` over 460 ms, scale 0.45
  to 1, opaque by 45%, the pop transition off while it flies. A chip raised with nothing to fly
  from (the HUD away, reduced motion) and every exit keep the pop. The courier's `towardHud` is
  wired too (main.js `towardCargoDock`, `Game.cargoDockCentre` off the overlay's layout), so the
  lifted box sets off toward the dock and the chip arrives from that side. The still is the kind's
  (`cargo-chip`, `cargo-chip-food`, `cargo-chip-donut`, `tools/uiassets.mjs`, at 2x off the chip's
  own canvas, with `#cargo-chip`'s drop shadow drawn by SwiftUI). **It turns**, as the web's live
  chip does (a turn every 20 s and a half-pixel bob): `tools/uiassets.mjs` also reads that canvas at
  72 moments of one turn, the page's clock pinned to each, into a sheet per kind (`cargo-spin`,
  `-food`, `-donut`, about 600 KB the three), and `UI/CargoSpin.swift` plays it on wall time from
  the moment the load came aboard, cross-fading neighbours, at 30 Hz. A sheet rather than a tiny
  live render because it is the same mesh, view and light every time and the renderer has no
  second scene to put it in: two image draws a frame, no pass, no pipeline, the web's own pixels.
  It gives up the web's per-frame re-light from the city's sun (the ⚙️ day/night cycle) and the
  fly-in's inherited extra spin; the bob rides in the frames and slips under a device pixel at the
  sheet's 20 s seam. Reduce Motion parks it on frame 0, as on the web. Until this the one still was a
  transparent square: the bake screenshotted a dock the page had not shown yet, so the app's chip
  had never drawn anything. `shots/cargo-fly.jpg`: the three stills on the web's own canvas, and
  the app's food order at progress 0.25, 0.6 and landed (`-uipreview cargofly -cargoflyat p`).
- **The energy's flight** (`Errands.Hooks.flyEnergy`): the burger's and a delivered package's
  fuel go through it, as main.js sends them through `flyEnergyToBoost`; the pump's fill is poured
  straight in, as on the web. Into a bottomless tank (the default path, `fuel-bottomless`) the web
  draws no sparks (energybits.js: the gauge they fly at is hidden) and only waits out `HANDOFF`
  before the top-up, so the app does exactly that: `boost.topUp` 1 s of wall time later on
  `Game.timers`, nothing drawn. Sparks would only be owed with a limited tank, which the app has no
  path to.
- **Building taps on the meshes**: `tools/farestate.mjs` bakes the three tappable groups' meshes
  into `Data/fares.json` (`tapMeshes`: each mesh's triangles in its own space, its baked world
  matrix, its name; 9,258 triangles, about 450 KB), and `Errands.buildingHits` casts against them
  as three's `Mesh.raycast` does (`Ray.intersectTriangle`, FrontSide culled), each mesh placed by
  its kit node of the same name when the kit draws it (the garage door raised, the burger turned)
  and the bake's matrix otherwise. The proof is `tapProbe` in the same file: 2,034 rays down the
  view through a grid over each building with three's own Raycaster's first building and depth;
  the errandtrace binary checks the cast against it and prints `tap probe: 2034 rays, 0 on a
  different building, worst depth …` to stderr. A file without `tapMeshes` falls back to the boxes.
- **Approximated**: a hidden building mesh is skipped rather than hit and sorted out by the
  stand-in rule (every one of them is drawn on the default path); the chip is a still, so it does
  not turn or bob, nor carry the arrival's excess spin;
  the street tap and the band drag (both off on the default path) are not ported, so a lot run
  only ever comes from a tap.

### 5. The rest of the city's life

Cops, the cruiser, the robbery, the street race, the drawbridge and boats, the L train, people and
scatter, crashes, the wreck, the replay and the iris.

#### Crashes, the wreck, the replay and the iris (`native-crash`, wired in `native-crashwire`)

Thirteen crash modules, each a file-for-file port of the web's, **every one agreeing with the web to
1.2e-13 or better** (state) and 9e-16 (Float32 buffers), and all of them running in the app:
`Game/CrashWire.swift` builds them, hooks the taxi's collisions to them, steps and resets them at
main.js's places, and poses what they move onto the kit.

| Swift (`Game/`) | Web | Trace | Worst diff (state / buf) |
|---|---|---|---|
| `Blast.swift` | `game/blast.js` | 184 samples: every style (and an unknown name), fires with and without paint, at rest and at speed, landing shocks, burns on moving shells past `MAX_BURNS`, every pool wrapped, `tyreAt` | 3.6e-15 / 1.4e-16 |
| `Wreckage.swift` | `game/wreckage.js` | 281: four shells (taxi, struck copy with `hideBefore`, a truck, level), scrubbed like the replay, smoulder puffs, `clear` | 8.9e-16 / 0 |
| `Ejection.swift` | `game/ejection.js` | 2097: a throw from every junction of the real city (blocks, edge, river all hit; `throwScale` below 1 covered); every joint's Euler from frame 0 (`createPerson`'s own pose before the first throw) | 4.4e-16 / 0 |
| `Windshield.swift` | `game/windshield.js` | 149: the taxi's (runSeed+919, flash) and the struck car's (runSeed+921, no flash) | 0 / 0 |
| `Replay.swift` (`Tape`, `CrashReplay`) | `game/replay.js` | 331: the tape over pools that come, go, park and jump, a pool only a rescan finds, `boat-wake` excluded, a late child node; start refused twice; three cuts played out on uneven wall steps over the real sightline field; a second crash skipped mid-cut; `reset` | 0 / 8.9e-16 |
| `IrisOut.swift` (`IrisOut`, `enum Iris`) | `game/iris.js` | 279 | 1.1e-13 / 0 |
| `HitCue.swift` | `game/hitcue.js` | 1044: every `?hitcue` mode | 0 / 0 |
| `TaxiDamage.swift`, `TaxiDamageRig.swift` | `game/taxidamage.js`, `geometry/damage.js`, `geometry/taxi.js` `buildDamage` | 305: tiers 0 to 3, sparks, dust, the hood, both mirrors | 2.2e-16 / 0 |
| `CarDamage.swift` | `game/cardamage.js` | 431: 24 cars, 322 spark calls, the pool full, bumpers, boots | 1.8e-15 / 3.3e-16 |
| `RepairFx.swift` | `game/repairfx.js` | 901: on the real garage site (runSeed+135) | 0 / 0 |
| `Vanish.swift` | `game/vanish.js` | 91 | 8.9e-16 / 0 |
| `CrushSlowMo.swift` | `game/crushslowmo.js`, and main.js's `launchTimeScale` (cut from its source text) | 401: the crush's beat, and the Big Air and Mega Air hang through the arc taken with it | 1.1e-16 / 0 |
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

**What is wired, in main.js's order** (`CrashWire`, called from `Game`):

- *Construction* (main.js L2958-3087, L4074-4112), after the effects and the box spill:
  `Collisions(traffic, lethalPolice: false, bumpStop: true, hitType: true)` and `taxi.hp = TAXI_HP`;
  `Blast(Rng(run + 88))` with `DEFAULT_WRECK_STYLE`; `Wreckage(smoke:)` → `dust.add(..., wreckSmoke,
  y)`; `Ejection` (its landing → a dust burst and `.ejectionLand`); `Windshield` twice (run+919 with
  the flash, run+921 without); `TaxiDamage` over a `TaxiDamageRig` whose pods are the kit's
  `taxi-brake-*`/`taxi-turn-*` rest positions; `CarDamage(Rng(run + 137))`; `HitCue` (on, as
  `?hitcue`'s default); `Vanish` and `CrushSlowMo` for Crushin' It; `Tape` over every pool but
  `boat-wake` and the taxi's `CrNode` tree; `CrashReplay` with `scrub: [ejection, windshield,
  struckGlass]`, `lastHold` the iris's three beats, `heightAt: Sightline.heightAt`, and
  `CityCamera` as its `ReplayCamera` (the extension is in CrashWire.swift, so the replay's trace
  keeps its own camera); `IrisOut` projecting through `CityCamera.project` into the view's points.
- *`collisions.onBump`* (L4135-4173): `hitCue.hit`, `boost.cut()` when stalled, `combo.damage()`
  (whether the meter emptied rides out on `.bump` for the sound), the shake, `impact.fire`, the
  two spark fans and the dust, `taxiDamage.hit`, `carDamage.hit`, and `boxSpill.hit` when the
  other car struck the taxi.
- *`collisions.onImpact`* (L4281-4404): `boxSpill.wreck`, both blasts, the collar, `taxiDamage.scuff`,
  `wreckShell` + `wreckage.take` for the taxi and the struck car, the throw + windshield +
  `breakScreen` at `closing >= EJECT_CLOSING`, the struck car's glass, `blast.burn` on both shells,
  the ending's spot and zoom, `replay.arm`, a forced tape sample, then `RunFlow.wrecked` (the
  replay's lead, the banner, the slow motion, `fares.crash`). **Only a collision wrecks the
  taxi**: a failed fare ends the run through `RunFlow`'s timeout, which stops the taxi without a
  blast, a shell or a replay.
- *Crush landings* (L4195-4279): `crushLanding` (Crushin' It owed to the landing when airborne,
  paid by a `traffic.onTaxiLand` `big` landing), `crushSlowMo.start`, `crushBang` for the car
  landed on and the splash's pops one by one, each shell vanished by `Vanish`.
- *The frame.* `Game.frame(wallDt)` is main.js `frame()`'s head: the flow's timers and its cue, then
  the replay's block on the wall clock (L9248-9284; while it plays nothing else steps, and the iris
  tracks the taxi through the last cut), then the step dilated by the ending's slow motion and the
  crush's, or the Big Air's hang (`launchTimeScale(hopProgress(taxi))`, Mega Air's lower off the
  drawbridge, L9289-9295, in `CrushSlowMo.swift`), and stamped on `simClock`. `Game.tick(dt)` is the rest: the wreck's effects after
  the dust (L9394-9403), the taxi's group posed and the collisions, `taxiDamage` and `carDamage`
  after `traffic.update` (L9639-9644), `hitCue` after the fares (L9896), and last the tape
  (L10353). `App`'s `-steps` and `advance` both go through `frame`.
- *The ending.* `.startReplay` refreshes the tape's store and starts the replay; its end (or a tap,
  `skipReplay`, with `REPLAY_TAIL`) goes back to the flow. The camera's ending rung (L9804)
  settles on the ending's spot at `endZoom × iris.zoom()`; a timeout looks at the lost fare's
  corner and the shift's end at the taxi, both at `TIMEOUT_ZOOM`. The flow's iris hooks start and
  tick the iris; the HUD's `IrisView` draws `iris.painted` and a tap on it calls `iris.tap()`.
- *The run-end still* (web #954, `PHOTO.HOLD`). On the first frame the iris is held and still
  open, `CrashWire.takeStillRequest()` answers its painted circle; `App.askForStill` turns it into
  `RunEndStill.crop` (drawable px, 16:10, 2.6 hold radii tall) and sets `renderer.stillRequest`.
  The renderer's next `frame` draws into an offscreen texture instead of the drawable (one frame
  not presented, under the iris's hold), blits the crop back, scales it to ≤640 px wide and hands
  `CrashWire.still` a CGImage on main. The bridge puts it on `RunEnd.still`; `RunEndView` shows it
  under the reason, opening as a growing circle. No fallback frame: a skipped iris or Reduce Motion
  leaves the card without a picture (the web falls back to the replay's centred frame).
- *Reset* (L8768-8892), as `RunFlow`'s steps: the replay, the tape, the iris, the wreckage (the
  taxi's group comes back), the crush, the effects burnt out four times by `BURN_OUT_STEP`, the
  thrown driver, both windscreens, `carDamage`, the wrecks revived (and their paint put back),
  `taxiDamage`, the hit cue, the run's variables, `traffic.trimToStart()` (the cars the run added)
  and the roadworks' `reset`.
- *Sound.* `Game.onCrashCue` (`.bump`, `.wreck`, `.crushBang`, `.replayImpact`, `.ejectionLand`);
  `Audio/GameSound.swift` sends each to `sound.event`.

**The kit bridge.** The modules move `CrNode` stand-ins and fill `CrashPool`s, as their traces do;
`CrashWire.pose(kit:)` runs after `TaxiMesh.pose` and copies them over:

- *The taxi* is a `CrNode` tree (`taxiGroup`, the rig's parts under it), posed from
  `traffic.taxiPose` **only while the taxi is not crashed**; from then on the wreckage owns it. It
  goes onto the kit's `taxi` group (position, rotation, scale, visibility), its tint (the scorch) onto
  every draw under it but the ghost outline, and the damage parts by name (`taxi-boot-hinge`,
  `taxi-hood-bay`, `taxi-bumper-hinge` > `taxi-bumper-bar`, the lamp housings and wires, the
  broken screen, ...; the bumpers and mirrors are shown or hidden). The lamp pods' hang is written
  over `TaxiMesh`'s. The hit flash (`TaxiDamageRig.flash`) is the nodes' `lift`, written here since
  2026-12-26; before that the level was worked out and nothing read it. **The chipped paint is still
  not drawn** (`TaxiDamageRig.wear`, read by nothing): it is decided per fragment, so it needs a few
  lines in `Paint.h`, and any change to the shaders makes the 2017 Apple TV's stored pipelines stale.
- *A struck car* stays in the traffic's own pools. The traffic's render pass skips a crashed car, so
  after it `traffic.writeWreckShell(car, shell.matrix, keep:)` writes the car's body, wheels and
  parts at its shell's pose, darkened by the shell's scorch; a vanished crush shell writes zeros.
  No new mesh, and the tape records it with everything else.
- *The pools* (`blast-*`, `windscreen-glass`, `struck-glass`, `carDamage*`) are named on the web
  (f18cf74e) and filled by name in `Game.vehicles()`; the bake hides them (they were empty), so
  `bind` shows them once and an empty one costs nothing.
- *The thrown driver*: `ejection` > `ejection-pivot` > `ejection-holder` posed from the stand-ins,
  the person at rest under them and every joint from `Ejection.limbs`, every frame: `createPerson`'s
  own pose (`rest()` then `wave(0)`, the right arm up) until the first throw, `tumble` from then
  on, and the last tumble kept after `clear()` hides it, as the web's figure keeps it.
- *The replay* plays the tape back into a store of instance sets and the stand-ins: while it plays,
  `Game.vehicles()` hands the renderer that store (with the two windscreens the director scrubs),
  so nothing live is written. The store is only refreshed on a frame the tape samples (30 Hz).

The per-frame cost is a few dozen node copies and, on a sampled frame, one more pass over the pools
the renderer reads anyway. **The kit has to be baked again** (`tools/kit.mjs`) after f18cf74e for
the names; an old kit leaves the parts undrawn and logs what it lacks.

**Approximations, and `// LOOK:` items left:**

- **Looks**: blast's puffs (`fireFinish`, `aFire`), the windshield's flash (baked, so not driven).
  The replay's cut flash (`ReplayFlashView`, on `cutFlashes`)
  and the hit cue's chip and edge (`HitCueView`, from `HitCue.drawn`, behind `-hitcue`) are drawn
  in SwiftUI, as they are DOM on the web.
- **The scorch and the fades, drawn**: the wreck scorches as the web's does, `lerp(base * keep,
  wreckChar, mix)` on every material: the taxi's draws through `KitNode.toward` after the `keep`
  tint, a struck car's shell in its instance colour (`writeWreckShell(..., mix:, soot:)`). A crushed
  car's shell (`Vanish`) and the cruiser fade in the traffic's own pools as instance alpha on the
  car's slots (`Game.liveVehicles`, `Traffic.slotsOf`), which the renderer dissolves on an opaque
  pool. APPROX: the web blends the crushed shell (`FADED_SHELL`); here it dissolves, for 0.34 s.
- **The clouds hide during the replay** (main.js L3083, `hide: [clouds.group]`): `CrashWire` hands
  the replay a `TapeNode` over `Clouds.groupVisible`, which `Clouds.pose` writes to the kit's
  `clouds` group.
- **`reducedMotion`** is `Game.reducedMotion()`: the system's Reduce Motion
  (`UIAccessibility.isReduceMotionEnabled`, what a WKWebView answers `prefers-reduced-motion` from),
  or `-reducedmotion 1`. Under it the iris does not close, on the replay's last cut or on the
  ending: the card comes straight up.
- **`RepairFx`** (the welder behind the shut door on a repair visit, main.js L2968) is built once the
  garage's site is read, stepped where main.js steps it (L9397, beside the glint) and handed to the
  opening as its `workshop`; `GameFx.pose` writes `repair-glow-pool`/`-gap`'s visibility and opacity.
  It shows on a repair visit (`Opening.enter`, started by the depot run: see "The errands"
  above). Both quads are additive and vertex-coloured, as the bake carries them; the arc's level is
  the node's `materialOpacity` (the bake caught the material at 0, see "The small looks" below).
- **The patrol's part of the hooks is wired**: `CrashWire.bumped` hands the other car to
  `story.copBumped` (main.js L4143 `patrol.rammed`) before the boost cut, and `story.onPatrolRammed`
  is `collisions.strike` (Game.swift); storytrace's `patrol-rammed` covers it. The **robo-taxis'**
  part is `robotaxis.disable`, called beside it while `shareOn()` holds: see "The robo-taxis in
  Arcade's shifts" below.
- **The `dust` kit node is baked hidden** like the crash pools (`skipWhenEmpty` caught it empty);
  `GameFx.pose` shows it once, with `spray`, `sparks`, `flames` and `leaves`, and the renderer skips
  a pool whose count is 0, which is the web's skip. The snowplow's spray is a second `createDust`,
  named `plow-spray` on the web for the port, filled and shown by `Game/SnowDay.swift`.
- The replay's yaw picker uses `REPLAY_SKYLINE_CEILING` (20.5, `city/buildings.js`), not
  `Sightline.CEILING`; they are the same number.

**The street's life (merged from `native-street`): ported, traced and running.** `Game` builds
each module in `buildStreetLife` at main.js's seed offset (the flocks run+199/211, ducks +299,
roadworks +177, flatbed +523, box spill +529, fire +611, garbage +731, its exhaust +737) and steps
them in main.js's order: the flocks and ducks before `traffic.update` (L9414), the rest after it
(L9699-9708); each barge's gulls ride inside `Boats.update` (boats.js L398) and pose under its
`gulls` node. `Data/street.json` (from `tools/streetstate.mjs`) is bundled and its sightline field
installed. Wired events: the roadworks' bump shakes the camera, and the box spill's `hit` and `wreck` come
from the crash's collision hooks (`Game/CrashWire.swift`). The smashes' sounds and buzzes are wired
(`Game.onSound`: the trestle's crash and the Stuntman's `drift-kick`, the rubble's bump, a box or a
cart, the flatbed's crates, a punted box), and so is what each smash pays (below). The donut
cruiser's `keepClear` is wired (`native-looks2`, see "The small looks, the second round"); the
fire's rain and the robbery's `blocked` came in with the weather and the story. The kit must be baked after the merge (`tools/kit.mjs`) for the modules' nodes.
Since the weather landed, the fire reads the squall's `rainAt`/`rainSoon` (main.js L3551).
**What a smash pays** (`Game/SmashPay.swift`, main.js's glue, wired by `Game/SmashWire.swift`):
the roadworks' trestle is the Stuntman — a combo step and `STUNTMAN_FUEL` (a drift's first kick,
a sixth of a tank, through the energy's flight: on the bottomless tank no bits, `boost.topUp` on the
next turn of `Game.timers`), once per street (the far trestle smashed from behind pays nothing) and
not once the run is over — then a 1.1 shake and a full dust burst; a post box or a hot dog cart is
half a step ("Return to Sender", "Hot Diggity") and a 0.7 shake, and the props' own dust
(`StreetProps.dust`) is wired; the flatbed's crates (by the taxi: a 0.45 shake and 12 puffs; by a
car: 6) and their landings, and the box spill's hard landings and punts, are dust. The meter's step
goes through `ShellWire.landCombo` (only on a job; the word off the roof), which no longer hooks the
smashes itself. Big Air's fuel is off the default path (main.js gates it on a tank that is not
bottomless). **Proof**: `tools/streettrace/run.sh smashpay` (`tools/streettrace/smashpay.mjs`
against `tools/streettrace/TraceSmashPay.swift`): the real roadworks, props, meter and tank under a
scripted taxi with main.js's glue copied on the web side — three props (on a job, on a job, off
it), a drop-off paid at the meter, the flatbed's and box spill's six events, then three closed
streets driven end to end (on a job: Stuntman 2x and its fuel arriving a frame later, the exit
trestle paying nothing, a drop-off at 2x; off the job: the fuel without the combo; run over:
neither, and a prop knocked over with no step) — **3,360 lines, every number exact (worst
difference 0)**. In the app: `-smash <s>` (below); `shots/smash-payout.jpg` is
`-play story -vignette 0 -tutorial 0 -pickup 1 -smash 6`, "Return to Sender 1.5x" off the roof and
the letters in the air, the log's `[smash] … meter 1x -> 1.5x, job true`.
**An opaque kit draw's alpha is its node's** (Renderer.swift): the bake caught the garbage truck
and the fire engine mid-fade at a material opacity of 0, which three ignores on an opaque material
(their dissolve is alphaHash) and the renderer had multiplied in, drawing them solid black.
Eight web modules, Eight web modules,
each a Swift file of the same name in `Game/`, each traced against the web to zero:

| Module | Swift | Trace (lines) | State max diff | Nodes and pools max diff |
|---|---|---|---|---|
| `game/birds.js` (the two flocks) | `Birds.swift` | 137 212 | 4.6e-13 | 1.1e-16 |
| `game/ducks.js` (the rink, and a round pond made up beside it) | `Ducks.swift` | 57 602 | 1.1e-13 | 1.0e-17 |
| `game/gulls.js` (a barge's flock, the boat scripted) | `Gulls.swift` | 354 002 | 1.4e-13 | 2.4e-7 |
| `game/roadwork.js` (six zones' lives, + the meshes a zone builds, summed, + the crew's rigs) | `Roadwork.swift`, `RoadworkCrew.swift` (+ `Person.swift`) | 122 506 | 1.4e-14 | 1.1e-16 |
| `game/flatbed.js` + `geometry/crate.js` | `Flatbed.swift`, `Crate.swift` | 87 488 | 7.1e-15 | 3.7e-8 |
| `game/boxspill.js` + `geometry/truckdoors.js` | `BoxSpill.swift` (+ `Crate.swift`) | 117 992 | 2.8e-14 | 1.1e-16 |
| `game/fire.js` (seven fires, the engine, a rain-out) | `Fire.swift` | 390 315 | 0 | 1.9e-6 |
| `game/garbage.js` (the round, two wrecks, every lane shut) | `Garbage.swift` | 849 773 | 8.9e-16 | 3.8e-6 |
| `game/robotaxi.js` (shifts 3 to 8, 17 rams, 3 wrecks) | `RoboTaxis.swift` | 899 394 | 2.8e-13 | 3.8e-6 |
| `game/paparazzi.js` (eight celebrities, 2 wrecks, `--run 7`) | `Paparazzi.swift` | 97 261 | 1.0e-12 | none |

Node and pool diffs are float32 (the kit's precision); the tolerance is 1e-9 for state and 1e-5 for
nodes and pools. The knock-over props (`game/streetprops.js`) came in on the integration line as
`StreetProps.swift`.

How each is proven: `tools/streettrace/<module>.mjs` builds the web module under Node at main.js's
seed offset against the game's own city (the sightline field and whatever else only the built city
knows, baked by `tools/streetstate.mjs` into `Data/street.json`), drives it through a scripted run
(the taxi, the boat or the knocks decided as the run goes and written into the scenario), and
`native/RocketRides/tools/streettrace/Trace<Module>.swift` replays the scenario against the port,
built as a Mac tool from `Sim/`, `Render/Kit.swift`, `Game/StreetMath.swift` and the files in
`<module>.files`:

```
NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/streetstate.mjs   # Data/street.json (needs the dev server on 5199)
native/RocketRides/tools/streettrace/run.sh <module>                     # web side, Swift side, diff
```

What is not the web's, or not yet anywhere:

- **Fades, drawn**: the flock's (on each pool's node), the roadworks pools' (the zone's alpha),
  and the fire engine's and garbage truck's alphaHash dissolves (`KitNode.dissolve`); the fire pools'
  per-instance alpha and the bags' sheen were already drawn (transparent pools, `aAlpha` as instance
  alpha), and the engine's pods and the truck's beacon are baked into the bloom at the siren's level.
- **The birds' ghost-outline stamp and per-frame `castShadow`** are drawn (see "The small looks"
  below).
- **The roadworks zone draws opaque at full alpha**, as the web flips its materials
  (`setAlpha`): the specimens and the three pools were baked `transparent` (they warm the fade
  first), so `pose()` sets `KitNode.opaque` on every mesh under `roadwork-specimens` while
  `Roadwork.opaque` holds, and the renderer then draws them as an opaque mesh (depth written, in
  the shadow pass, faded like one below 1). That is also the web's AO enrolment
  (`markOccluder(group)` once the fade-in has made the zone opaque): Metal's AO is read off the main
  pass's depth, so a mesh that writes depth occludes. One difference: the web keeps the zone
  enrolled while the crew fades (the zone goes transparent for that half second); here it leaves
  the AO for that half second.
- **The meshes a roadworks zone builds when it is placed** (the hole, the rubble and the trestle
  halves; `Roadwork.geometries()`, traced as sums) are drawn through the renderer's dynamic-geometry
  path, on the two warm-up specimens the web keeps under `roadwork-specimens` and now names for the
  kit (`roadwork-specimen-static`, which receives shadows, and `roadwork-specimen-trestles`, which
  only casts). `Roadwork.drawGeometries()` hands them over in the `roadwork` group's space: the
  static mesh as built, and every trestle half moved by its holder and its own transform (as `pose`
  moves its node) and merged into one, with the zone's fade as a per-vertex alpha while it is off
  the opaque path. While a zone stands `pose` shows the specimens group at the `roadwork` group's
  height, which also shows the three pools that live in it (`roadwork-cones`, `-horses`, `-chips`).
  LOOK: the specimens are baked `transparent` (they warm the fade first), so the zone draws on the
  transparent path even at full alpha, where the web flips the real meshes opaque. A kit baked before
  the names draws none of it.
- **The roadworks crew is drawn** (`Game/RoadworkCrew.swift`): each worker is a `Person` posed by
  the zone (`RoadworkPerson`: `idle` while the taxi is away, `flee` once it comes down the closed
  lane within `FLEE_R`, the hold at the kerb and the fade after it) and written onto its nodes by a
  `T3Rig` in `pose()`, the worker's fade on every mesh of the figure. The web builds its workers per
  zone, long after the kit is baked, and their hi-vis and hard hat are baked into the torso's
  vertex colours, so no other figure in the kit can stand in: **tools/kit.mjs builds one for the
  bake**, `roadwork-specimen-worker` (the same `createPerson({ body: PALETTE.hiVis, hat:
  PALETTE.hardHat, pickable: null })`, in a hidden holder at the top of the scene; the game never
  builds it), and `Roadwork.workerHolder` clones it under the `roadwork` group once per worker slot
  and reuses the clones for every later zone. A kit baked before that draws no crew. The trace
  carries the rigs: `P` lines, each worker's figure, rig, chest and the nine pieces (position,
  quaternion, scale, in doubles) after every step's poses, against the web's `createPerson` posed by
  the module itself; 32 472 of the 122 506 lines, zero diff. Shot: `shots/roadwork-crew.jpg` (web |
  native, the zone on 1,5-2,5 at seed and run 71624: the app's `-play story -seed 71624 -run 71624
  -steps 5400 -close "16,-22.25,46"`; the web's zone placed on that edge with `roadwork.place` and the
  camera cut there, which draws the same crew to the centimetre because the run's stream is the
  same). The app logs `[native] roadworks placed on <edge>; crew at x,z x,z` for framing such a
  still.
- **`?roadworks=classic`**, the WebGL warm-up stand-ins (`roadwork-warm`) and the zone's nodes:
  barrier holders and trestle halves are created per zone on the web, after the kit is baked, so
  `Roadwork.pose()` finds no node for them until the renderer can add nodes at run time.
- **Ducks and gulls carry no geometry of their own**: the duck pool is the flock's bird body
  (`ducks-body`), and the gulls are the `gull-<k>` nodes (with `gull-body`, `gull-wing-left`,
  `gull-wing-right`) under each barge's `gulls` group. `Boats.swift` still leaves the gulls out; it
  keeps `gullSeed`, `gullsClear` and `gullLift` for them.
- **`src/` edits, names only**: the meshes and nodes these modules fill are named on the web (the
  fire's pools, the engine's parts, the garbage truck's parts and each bag pile's anchor, the
  roadworks' pools, holders and trestles, the ducks' pool, the gulls' bones), and roadwork.js returns
  its `workers` for the trace. Nothing behaves differently. The kit has to be baked again to carry
  the names.

**The story events (`native-story`): ported, traced and wired.** Patrol and the getaway pin,
the robbery, the bank job's cut, the police helicopter, the street race and its hydraulics, the
cash trail, the cop cars' ground wash and the two frame glows. **33 scenarios, 14,003 lines, every
one OK: worst 3.2e-12 on state** (the siren glow's analytic projection against three's matrices),
**2.9e-8 on float32 buffers** (the cash trail's instances).

- **The New Move clips' check**: `node tools/cliptrace.mjs --reels` writes `Data/reels.json` (the
  three reels and the street list the app reads; re-run it when a clip's timing changes), then
  `sh native/RocketRides/tools/cliptrace/build.sh`, `(cd native/RocketRides && build/clip/cliptrace
  Data/sim.json Data/fares.json Data/reels.json > build/clip/clip-native.jsonl)`, `node
  tools/cliptrace.mjs --out native/RocketRides/build/clip/clip-web.jsonl` and `--diff` the two. It
  asks each move's picker four ways (an empty city, a car parked on the pick, 40 scattered cars,
  the lanes within 30 closed) and plays each clip 2.5 loops at 1/60 plus 90 uneven steps: the
  car, the lead, the camera, the seam, the roof anchor, the rubber and the bursts, to 1e-9.
  Measured: 1845 lines, 38265 numbers, worst 1.3e-13. With `Data/opening.json` as the native
  binary's fourth argument it also traces the repair card's clip (the `repair` rows): every frame of
  `scriptVisit` on the bake's depot, the framing, and 2.5 loops of the clock at 1/60 plus the uneven
  steps. Measured with them: 3869 lines, 49676 numbers, worst 1.3e-13.
- **The check**: `sh native/RocketRides/tools/storytrace/build.sh [core|effects|scene|race]`, then
  `node tools/storytrace.mjs --all [--only <name>]`. Four sets: `core` (`patrol-*`, `pin-alone`,
  `robbery-*`), `effects` (`cashtrail`, `coplights`, `sirenglow`, `robberyglow`), `scene`
  (`bankjob-*`, `policeheli-sorties`), `race` (`race-won/lost/declined/void`, `hydraulics`). Each
  drives its module's state machine through the phases the game reaches (the chase ending in a
  catch, an escape, out of sight and CHASE_MAX; roadblocks single and paired, the drop-off, the
  stand-down, abandon; the cut from three cab stops and a skip; a won, lost, declined and voided
  race). `Data/story.json` (`tools/storystate.mjs`) carries the bank site, its stops and the
  sightline field of the buildings.
- **The arrest is stubbed on both sides** (`tools/storytrace/_arreststub.mjs`, `StubArrest`): its
  port is on `native-crash`, so `Robbery.swift` takes it as the `RobberyArrest` protocol. The
  robbery's own logic is traced end to end; the scene at the drop-off is not.
- **The web car's robbery fields** (`summoned`, `blocking`, `partnerOf`, `arrest`, ...) live in a
  side table, `CopNotes`, rather than on `Car`. Call `CopNotes.reset()` with every new traffic.
- `jsHypot` rather than libm `hypot` in the bank job, the helicopter, the cop lights and the siren
  glow: a 1-ulp difference flipped the robber's visibility in `hopIn` and a four-way distance tie.
- Not ported: `chasesiren.js` and `copshout.js` (off on the default path). The robber's line
  (`robberline.js`) is wired in GameStory.swift rather than ported as a module; see below.
- Not traced: every `pose(kit:)` (the trace compares the state they write), main.js's
  `heliTarget` (ported as `PoliceHeliSpotter`), the collisions pass's rams on the cruiser, and the
  bank job freezing the world. `kit.bin` has to be re-baked from this branch's web for the names
  it added (`bank-bystander*`, `race-rival-*`, `race-finish-ring`, `policeHelicopter-*`,
  `cashtrail-*`, `coplight-*`).
- **One port of `hydraulics.js`**: `native-crash` and this branch each had one; the merge kept
  this branch's (the constants nested, `Hydraulics.LIFT_MIN`, which `Race.swift` reads). The crash
  trace's hydraulics scenario runs against it.

**Wiring them into the game (`native-storywire`).** `Game/GameStory.swift` is one class,
`StoryWire`, that `Game` holds as `story` and calls from hook lines in Game.swift, each marked
`// story:`. It builds what main.js builds, at the web's seeds, and runs it at the web's places in
the frame:

- **Built** (main.js L1915-2180, L2979-3014, L3125-3171, L3557-3600): the cruisers and one
  `Patrol` each (seeds run+66, run+6600+k; extras 12 s apart; `patrolOut` gates the extras by
  `Difficulty.patrolCount()`), the getaway's `Pin`, `Robbery` (trigger `fare`, scripted, holding
  the alarm for the robber's line) over the real `Arrest` scene (`StoryArrest` adapts it and keeps
  `CopNotes.arrest` in step), `BankJob` from `Data/story.json`'s `bankjob` with the bank stop it hands
  `FareSystem.setBankStop`, `PoliceHeli` (run+457) with `PoliceHeliSpotter` as `heliTarget`,
  `Race` (run+743) on the default path, `CashTrail` (run+211), `CopLights`, `SirenGlow`,
  `RobberyGlow`. The fare loop's `bankOpen`/`forceRob`/`forceBank` (L1639-1647) answer through it.
- **Gates**: Arcade has no bank rider and no racer (`storyOnlyEvents`, commit 7b38f00a); a day with
  `bank: 'off'` shuts the bank, `'force'` (Monday) forces it; a day with `race: false` has no
  racers. Web defaults ship; the launch arguments above only bring the events forward.
- **The frame** (`tick`): the robber's line, the bank job's cut and the racer's question stop the
  world before anything else (L9185-9214); the bust's shove, the race's brake and the helicopter
  before `traffic.update` (L9367, L9405, L9504); the patrols, the getaway's pin and the cruisers
  after it (L9654-9671); the race after the street's modules (L9715); the robbery and dispatch's
  call before `fares.update`, inside the fare loop's hold (L9889), with `swapped` going to
  `robbery.swap()` (L9945), `robber-missed` counting as a miss and `delivered` re-reading
  `policeCooldown`; the cop lights, the cash trail and the glows late (L10286-10348); the bank job
  on game time after the camera (L9851). The Loco press kicks the cash trail (L6846).
- **The bust** is `bustByPolice` (L4416-4448): the ram's shake, impact, sparks and smoke, the
  shove (`carryTravel`), and `flow.busted()` for the hold, `fares.crash(..., 'Busted!')` and the
  ending. The camera pulls in on where the shove leaves the taxi (`endSpot`, WRECK_ZOOM).
- **The camera**: the bust's pull-in, the race's staged shot (zoom 22) and its watch of the loser
  (zoom 30), the peek at the finish line before the count, and the ease back to the zoom the race
  found (L9721, L9806-9824).
- **Taps**: a tap while the robber's line is up clears it; the racer's hit quad (HIT_W x HIT_H in
  the screen plane over the rival's feet) asks, then accepts; a tap elsewhere turns an asked race
  down (L4922-4964). The question's Yep / Nope are the bubble's replies (`speechReply`).
- **The screens** (`UI/StoryBridge.swift`): the story leaves its bubbles on `story.talk` (the
  racer on `raceTalk`, dispatch's 10-65 call on `radio` under `-copchat classic`, the
  bank rider's "!" and then the robber's line on `robberTalk`) and its one-shots on
  `story.takeCues()` (the countdown and the race's labels, its win and loss, its two wipe cuts);
  the bridge reads both each frame, with the siren wash into the existing `SirenGlowView` and the
  robbery's six edge blooms into `RobberyGlowView`.
- **The robber's hands-up `surrender`** at the drop-off (game/arrest.js) is `FarePerson.surrender`,
  person.js's, played on the fare figure the arrest scene holds. Traced by `tools/storytrace.mjs`'s
  `fare-poses` (the figure through 180 surrenders facing every way, with a duffel hung and
  without, between a `rest` and a `wave`): 187 lines, worst 4.4e-16.
- **The taxi's rear door** (geometry/taxi.js `buildDoors`) is drawn: `traffic.setTaxiDoor(side,
  angle)` keeps both, and `TaxiMesh.setDoor` shows the hinge and the dark gap on that flank
  (`taxi-door-hinge-left`/`-right`, `taxi-door-gap-left`/`-right`, named on the web for the kit; an
  older kit's four unnamed children of `taxi` are taken in the same order) and swings the hinge.
  The bank job's cut drives it, and so does `TaxiDoor` (game/taxidoor.js, traced in the opening's
  `door` section), now stepped where main.js steps it (L9645) for every rider who boards.
- **The cruiser let loose off the map** drives on as its own shell: once `crossOut` retires the
  traffic car the cruiser wore, `StoryWire.pose` shows that cruiser's own group from the kit
  (`police-cruiser`, `-shell`, `-body`, `-housing`, `-red`, `-blue`, `-wheel`, named on the web; an
  older kit's unnamed top-level groups of the same shape are taken in the same order) at the
  cruiser's position and quaternion, wheels straight, its bar's two pods as `update` leaves them,
  until the fade passes half.
- **Drawn**: the bank job, the helicopter and the race pose their own kit nodes; the bystander is
  a `Person` bound to `bank-bystander-figure`, and the robber in the cut a `Person` bound over the
  robber's fare slot (`fareSlot<k>/passenger/post/person`), written after the board's own pose.
  The cruiser has no shell in the kit, so its car is drawn as the ordinary police instance traffic
  left a hole for (`writeAmbient` with the skin's matrix, and its own lamp level). The fare
  board's robber kit (`mask`, `cap`, `jacket`, `sackBag`, `sackNeck`) and Santa's are matched by
  the names the kit actually uses, so the robber now shows his mask on the board too.
- **For the crash slice**: `story.onPatrolRammed` is patrol.js's `onRammed` (`collisions.strike`
  on the web) and `story.copBumped(other)` is the collisions pass's `patrol.rammed(other)`
  (L4143). Both are called now (see the hooks note above).
- **Sound and feel** go out on `Game.onSound` as they happen (Game/SoundCue.swift): the cut's
  `play` (the bystander's shout, the cab door), the robber's door slammed on the first unfrozen frame
  (`doorSlamDue`, L9220), `still()` on every frozen frame, the duck under the robber's line, a
  patrol's chirp, the bust's ram, the race's rocket start (`drift-kick` and the whoosh), fishtail
  squeal, burnout squeal and the loser's skid, the helicopter's rotor, the sirens. The story's
  buzzes (`cue(.haptic)`) go the same way rather than through the bridge. The racer's underglow beats
  to the music: `bass` is `Game.musicBass`, the dash radio's low end (`SfxEngine.bass()`).
- **Lit**: the cop lights and the cruiser's lamps are point lights (`StoryWire.pointLights`, see
  "Point lights and fades" below); the cruiser dissolves in and out; the helicopter reads `dark` off
  last frame's sun (`Game.darkBefore`, main.js L9407 runs ahead of `applyWeather`).
- **The cruiser's fade and shadow**: its skin dissolves on the traffic car's instance alpha and its
  shadow goes at half, and the loose shell dissolves the same way (see "The small looks" below).
- **Approximated or not wired**: `taxiDamage.hit` on the bust
  and the iris are the crash slice's. A getaway taxi left parked is not caught: the cops queue rather than touch it, as on the
  web.
- **Checked headless** with a scratch harness over `Game(kit: nil)`: `-robbery now` runs the cut
  (4.3 s), the robber's line, the alarm (4 cops) and dispatch's call; `-race 1` runs offer, cut,
  faceoff, reveal, the count, the race, the finale and "You lost!"; a forced bust ends the run with
  the `bust` ending and the taxi shoved 2.1 units to the pull-in spot.

### 6. Audio, haptics, Game Center and the thermal governor: ported and traced; the sound, the haptics and the governor are wired

Merged from `native-audio`. Everything below builds in the app and is checked on the Mac. The
sound and the haptics run in the app through `Audio/GameSound.swift`, which hangs off `Game`'s hooks
and only reads the game: the Mac trace tools compile `Game/` without `Audio/` or UIKit, so `Game`
names each moment and never plays it. The hooks:

- `Game.onTick`, after each step: `sfx.update` with the siren, the police helicopter's rotor and the
  city's beds (the roadworks, the court, the barge's gulls, the L, the rain), the city's one-shots
  (the depot gate, the pigeons, the drawbridge, the plane, the rooftop chopper), and what main.js
  catches up on beside `traffic.update`: the overtake's buzz, the spin's and the drift's kick
  (`drift-kick` and the Loco whoosh), a cop starting to slide (`copSkid`), the race's burnout squeal.
- `Game.onTaxiFx` (the trail: free driving's rubber, walls, landings) and `Game.onCrashCue`.
- `Game.onSound` (`Game/SoundCue.swift`) for everything else, fired where main.js fires it: the Loco
  pedal (`loco` and the launch), the brake (`brake` and the skid by speed), a tap on the taxi (the
  horn), a fare tap (`pick`), the street's smashes, the story (below), `still()` on the frozen
  frames, and the run flow's `.haptic` commands (`perfect`, `perfect-lost`).
- The fare events from `onFareEvent`: board, drop-off, a checkpoint's `pick`, a rider storming off
  (`angry`, from the cab or the kerb); the combo payout's tally buzz beside `popComboPayout`.
- `display()`, every drawn frame: `hold(paused)` and the duck under the robber's line.
- The screens (`UI/GameBridge.swift`): on air / new run / off air, the settings sheet (volumes,
  haptics switch, also read once at boot), the Sound switch, the run end's music fade, the
  backstory's voiced lines.

**Checked against the web** with `-soundlog 1`, which prints `[sound] t=… name` for every
`sfx.play` asked for (`-` where it was refused) and `[haptic] t=… name` for every buzz, against the
same hook put on the web's `sfx.js` `play` and `haptics.js` `tap` through CDP while a scripted
session runs (the app's side is scripted with `-soundscript`). Matched: Loco (`loco`, `locoLaunch`,
`locoActivate`) and the brake; the wreck (four `crash`es, 0.0/2.0/1.0/1.2-1.5 s apart on both); the
robbery from `force()` (`pick` 1.00/1.02 s, `angry` 1.57/1.59, `doorOpen` 4.35/4.32, the line
tapped, `doorClose`, then the chase's `copSkid`s); the race (`snap` asked, `pick` accepted, three
`snap`s for the count, `loco` on Go).

**What is ported.**

| Swift | What it is |
|---|---|
| `Audio/SfxGraph.swift` | A Web Audio shaped graph of plain objects (gain, panner, biquad, source) whose `AudioParam` is a real timeline: `setValueAtTime`, both ramps, `setTargetAtTime`, `cancelScheduledValues`, evaluated as the spec says. No audio framework in it. |
| `Audio/Sfx.swift`, `SfxRadio.swift`, `SfxTables.swift`, `SfxMix.swift` | `src/game/sfx.js` line for line on that graph: the effects, the beds, the engine and its pitch, Loco, the siren, the rotor, the station and its queue, the dash radio's swell, mute, volumes, hold and duck. `SfxMix` reads `assets/audio/mix.json` (the mix table) as the web does. |
| `Audio/GameAudio.swift` | main.js's sound glue: every `sfx.play` main.js makes and the haptic beside it, as one `Event` enum whose cases name their main.js lines; `placeAt`, the siren and cop-squeal levels, `ambientLevels`, `cityOneShots`, the drive-through speaker, and the per-frame `sfx.update` call. Foundation only. |
| `Audio/SfxEngine.swift` | The backend: an `AVAudioEngine` with a pool of `AVAudioPlayerNode`s (22 plain, 10 behind a varispeed for rates off 1, 4 for the station). It plays the graph's *sources* and reads every gain on a voice's path off the params' timelines a hundred times a second. A varispeed with no sound on it is bypassed: that takes 43 to 51% off what the engine spends (14.2 to 8.2 and 10.8 to 5.7 ms of CPU per second of sound, the first and last of four paired offline runs on a Mac), and what comes out is the same to 3e-8. |
| `Audio/DashRadioUnit.swift` | The dash radio (high-pass, bump, the tanh crush to 32 levels a side, low-pass) as one audio unit computed sample for sample with Web Audio's biquad formulas, plus the two synthesised sources: the AM static and the helicopter's rotor. |
| `Audio/AppAudio.swift` | The app's one handle: builds the four pieces from the bundle and passes main.js's calls through. iOS only. |
| `Platform/Haptics.swift`, `HapticPatterns.swift` | `util/haptics.js` on UIKit's feedback generators (held for the app's life, `prepare()`d after each fire) and Core Haptics for the combo patterns, as `ios/SimTaxi/HapticsBridge.swift` and `ComboHaptics.swift` do. |
| `Platform/GameCenter.swift` | `ios/SimTaxi/GameCenterBridge.swift` on GameKit, as the `GameCenterShell` behind `Game/GameCenterLink.swift` (`util/gamecenter.js`). Wired: see [Game Center](#game-center). |
| `Platform/Governor.swift` | `src/game/governor.js`, the thermal governor's steps. Wired in `App.swift` (`startGovernor`): see [Quality, antialiasing and the governor](#quality-antialiasing-and-the-governor-native-quality). |

The files are bundled **by reference**: project.yml lists `../../assets/audio` as a folder resource,
so the app carries the same `.m4a` masters and `mix.json` the web serves, as `audio/` (9.8 MB),
and nothing is copied into `native/`.

**Traced.** `node tools/audiotrace.mjs --all` runs `sfx.js` under node with Web Audio stubbed (every
node, connection, param call and start/stop written down with its context time) and the Swift
through the same scripted run (`native/RocketRides/tools/audiotrace/`, Foundation only):

- the schedule: **206,302 lines, 771,446 numbers, worst difference 2.4e-15**;
- the governor over eight scripted cases: **4,437 lines, 13,199 numbers, difference 0**;
- haptics: the **46 events** the web names are the 46 `HapticPatterns.swift` answers.

#### The haptics

Every event is a name, and `HapticPatterns.swift` holds what each one feels like: a knock, or a Core Haptics
pattern. The 2027-01-01 pass gave everything added since the combos an event of its own (the fare, landings,
smashes, the wreck, the shop parts, the garage); before it a mailbox, a fence and a hydrant all borrowed
`drift-kick`, the shop parts borrowed `bump`, and the wreck, the landings and the garage had nothing.

- **Told apart by rhythm and sharpness**, never by strength alone: the player is mid-drive.
- **A burst is not a buzz.** `HAPTIC_GAPS` is the least time between two of the same event, for the ones that
  come several at a time (fence boards, boxes, rubble).
- **A warning is felt once.** `heart` plays when a red band comes on and not for as long as it lasts, and `tick`
  only counts the last ten seconds of a shift that is still short of its money.
- **One moment, one event.** A delivery with a combo plays `perfect` and not `fare-out`; a hit that wrecks the
  taxi plays `wreck` over whatever it hit.

`GameAudio`'s event glue is a transcription of main.js, checked by reading against its line
references rather than traced: it is the *calls* main.js makes, and the trace covers what each call
does.

**Played.** `native/RocketRides/tools/audiorender/build.sh && build/audio/audiorender` renders
`SfxEngine` offline (AVAudioEngine's manual mode, no speakers) and checks what comes out against the
files and the web's arithmetic: a horn is its file times the mix's gain to 5e-8, a delayed start lands
on its frame, a rate of 0.7 is 1/0.7 as long, the pan gives each side the power the web's panner
would (to 0.00 dB at -0.7, -0.35 and 0.28), the beds run 20 s without a gap, hold and mute are
silent, the rotor chops at 11 Hz, the station crosses a join with no gap and through the dash has
less top, the biquads hit their corners, and a 13 s scripted run peaks at 1.26 with at most 26
voices at once and none stolen. All checks pass.

**Where AVAudioEngine is not Web Audio** (each is measured in `SfxEngine.swift`'s header):

- No gain nodes and no automation: a voice's level is the product of the gains on its path, sampled
  at 100 Hz and eased by the mixer across one render block, so a curve arrives as ~10 ms straight
  pieces (the shortest curve in the game is a 20 ms time constant).
- A mixer input stops at 1: every player is turned down by 8 and a fixed +18.06 dB after the effects
  mixer puts it back.
- A volume set as a sound starts ramps from the player's last volume, so every sound is led in by
  12 ms of silence. Everything is late by the same 12 ms, so nothing moves against anything else.
- The pan is a balance, not a StereoPannerNode: `aimed` converts per voice from how alike the
  file's two channels are.
- Sounds are started ahead of the host clock by the measured render pipeline (37–43 ms on a Mac),
  so one asked for now is in step with one scheduled behind it.
- One-shots over 8 s are streamed from disk rather than held decoded.

**The entry point.** `AppAudio` (Audio/AppAudio.swift). `Game` makes one (`AppAudio()`, nil if the
bundle has no `audio/`) and calls:

| When | Call | main.js |
|---|---|---|
| every live tick, after `traffic.update` | `frame(dt, GameAudio.Frame)` (taxi speed/crashed/air/blinker/boost, `boostCruise()`, holding, over, menu, sirens, rotor, the ambient beds, the city's counters) | L9603–9614 |
| every frame, before the early returns | `hold(paused \|\| newMove mid-run \|\| ...)` | L9157 |
| frames the world is frozen (robber's line, bank job, race ask) | `still()` | L9191, L9200, L9212 |
| after `opening.update` | `openDashIfDue(openingBusy:)` | L9460 |
| every frame | `audio.driveThruSpeaker(inLot: burgerRun.holdsTaxi())` | L8202 |
| the New Move card after the run | `cityAudio(...)` | L7841 |
| game events | `event(.board / .delivered / .horn / .bump / .wreck / .loco / .kick / .brakePedal / .land / ...)`; each case names its line. `Game` asks through `onSound` (`SoundCue`), `GameSound.cue` maps it | see `GameAudio.Event` |
| TaxiFx's events | `taxiFx(e)` (its `.sfx` and `.haptic`; `.shake`/`.shock` stay with the caller) | L7375–7682 |
| a bare buzz | `haptic(name)` | L4743, L9324, L9537, L9983, L10175, L10204 ... |
| Play / play again / quit | `goOnAir()` / `newRun()` / `offAir()` | L8531, L8943, L8936 |
| settings, Sound switch, run end | `settingsChanged(v)`, `soundChanged(on)`, `runEndStatsShown()`, `duckMusic(on)` | L2064–2074, L6558, L9160 |

The errands' sounds are wired with them (`Game/Errands.swift`): the drive-through's speaker and
the radio's duck (`GameAudio.driveThruSpeaker`, from `GameSound.frame`), the `burger` buzz (the
burger and the fill), `pick` (a stop taken, by tap or by driving in), `parcel-in` and `parcel-out`.

**Not done.** `dry` (Joystick mode's tank is bottomless) waits on
a system the app does not run; the city's entrance `spawn` likewise (no entrance
wave). The walk-out's `perfect-lost` waits on `combo.walkout`, which nothing calls yet. Not heard on a
phone (the simulator's output is not the phone's 256-frame session, which `LEAD` is sized against);
haptics need a real phone (the Simulator has no Taptic Engine: `-soundlog` is the only way to see
them there). The `?audio` panel's debug calls (`heldSounds`, `unloop`, the sound rings) are not
ported.

### 7. The shell

Title, splash, menus, settings, Story days and Arcade waves, run end, scores, saved progress.

**The 2D interface is merged (from `native-ui`), and the run flow drives it.** `UI/` is SwiftUI
over the Metal view (`GameOverlay`), driven by one `HUDModel`; `-uipreview <state>` shows every
screen over fake data, and `shots/ui-*.jpg` are those screens. The modes and the run flow are
ported (from `native-modes`, `Game/`):

- **Pure modules**, file for file: `Days.swift` (the week, its save), `Progress.swift` (the seen,
  unlock and demo flags, and the one key-value `Store`: `MemoryStore`, `DefaultsStore`),
  `ScoreTable.swift` (highscores.js, `HighScores`), `Settings.swift` (settings.js, the one
  `GameSettings`), `LocoStash.swift`, `RideShare.swift`, `GameCenter.swift`, `Recovery.swift`,
  `QuickTips.swift`, `JSValue.swift` (JSON as the web reads and writes it), `Timers.swift`
  (`setTimeout` on a clock the game advances).
- **Screens as state**: `ShiftBar.swift`, `DayCard.swift`, `Backstory.swift`, `Tutorial.swift`,
  `NewMove.swift`, `RunEnd.swift`, `Speech.swift` (a scripted bubble). The SwiftUI views draw the
  same screens with beats of their own; these are the web's sequences, traced.
- **`RunFlow.swift`**: main.js's closures that make the run (no state enum on the web: the mode,
  `planDay`, `chooseMode`, the HUD's `show*`, what ends a run, `updateHud`'s run-end card,
  `collectScores`, `closeDay`, `playAgain`, `rerun`, `resetRun`), as one class that is told what
  happened and queues `Command`s for everything that is someone else's. Its header is the
  integrator's contract.
- **Proof**: `tools/modestrace.mjs` against `native/RocketRides/tools/modestrace` (the header of
  each has the commands). Parts A (the pure modules) and B (the screens, on a fake DOM with
  virtual timers) are **623 lines, every one exact**, re-run after the merge with the integration
  line. Part C, `RunFlow` against main.js's own closures, is a stub on both sides
  (`tools/modestrace-flow.mjs`, `tools/modestrace/Flow.swift`): **the flow is untraced**, checked
  only by a scripted walk (title, backstory, Friday cleared, Saturday, the Snow Day rebuild, quit
  to the title).

**How the flow is wired** (`Game/Game.swift`, `UI/GameBridge.swift`, `App.swift`):

- `Game` builds the `RunFlow` over the fare loop at boot (`makeFlow`) and answers its commands'
  game side in `perform`: an ending stops the taxi (`crashed`, `v = 0`, the boost let go, the seat
  emptied on a lost rider), and `resetRun`'s steps reset the taxi, the boost and the combo. Every
  command then goes to `onFlow`, which `GameBridge` answers on the screens. The fare loop's shift,
  target, race and waves are the flow's (`setShift`, `riderRace`, `wavesForFares`); the fare loop
  holds while the title is up or a cut is black (`fareLoopHeld`), and the stick and pedals are dead
  at the title. Each tick feeds the fare events the flow answers (`wave`, `delivered`, `failed`,
  `missed`, `shift-buzzer`, `shift-over`) and then `updateHud`, as main.js L10292 does. The pause
  screen stops the steps (`Game.paused`).
- **The title's menu stands in the streets** (`Game/TitleWords.swift`, the web's game/titlewords.js:
  [gameplay.md](gameplay.md#the-title-screen)). The letters are the kit's hidden group `title-words`
  (`standTitleWords`, tools/rrsc.mjs, in by `node tools/kitgraft.mjs --names title-words`), and where they
  stand is planned on the web side for the app's one city, wide and upright (`title` in Data/opening.json,
  tools/openingstate.mjs), so the app has no planner. `UI/TitleView.swift` lays an empty button over each
  word. SCORES is a word like the others that only a signed-in player has. The letters are nodes of their own,
  posed by `LetterAnim`, the web's `hop` (game/titleanim.js). `-titlewords classic` is
  the flat menu over the slide below; `-story classic` has it too.
- **The flat title is the first screen, over the city on a slow slide** (`Game/TitleScreen.swift`,
  `Game/TitleCam.swift`; the web's default `?titlecam=slide`). While the title holds, the top rung of
  the camera list (main.js L9782-9806) is the title's: the camera cuts onto `panAt` on the first
  frame (`titleFramed`) and then trails it on a 0.8 ease. The slide is SLIDE_REACH 32 either side of
  the origin along screen-right at PAN_ZOOM 34, a cosine with a SLIDE_PERIOD of 160 s, starting 0.7 of
  the reach left of centre (`SLIDE_PHASE = acos(0.7)`). The city behind it is parked as the web's is:
  the traffic runs, the board is not seeded and the clocks hold (`fareLoopHeld`), the opening waits
  (`isBlocked`), the pedals, the weather's turn and the HUD wait for the run. Play with no story lets
  go of the rung, and the opening's approach (the next rung) eases from wherever the slide was onto
  the depot door: one continuous shot that hands into the vignette. With the backstory, Play first
  flies the camera from the slide to the story's own drift past the door (`storyCam`, `STORY_GLIDE`
  3.5 s on a smootherstep blend of the two moving frames; a cut under reduced motion), and the
  story's last tap lets the approach ease in from there. Quit to the title (`offAir`, `titleReopen`)
  clears `titleFramed` and `storyCam` and starts the slide's clock again. The menu's way in
  (`playIntro`, the default `'fade'`) is `UI/TitleView.swift`'s: the city sharp from the first frame,
  the menu and its shade at 0 and then up over 0.6 s ease-out from 0.25 s; Play mid-fade puts the
  menu straight up before the screen's own 260 ms fade takes it; reduced motion skips it, and so
  does a reopen. The web starts that timeline when the page's black lifts; here it starts when the
  title appears. Not ported: `?titlecam=reel` and `classic`, `?titleintro=blur`, `?backdrop`, demo
  mode's preamble hold.
  **Traced** by `tools/titletrace.mjs` against `native/RocketRides/tools/titletrace` (the web's own
  `createTitleScreen`, `createOpening` and `createCityCamera` under main.js's glue line for line; one
  session at 1/60 with the traffic running: the title held 170 s, a whole lap, then Play; back to
  the title and Play at 5 s and at 97 s; the backstory's glide, 8 s of story, then the last tap; the
  same under reduced motion; each down to the opening's handover to the door and 30 frames on):
  4376 lines, worst 5.7e-14. **Looked at**: `shots/title.jpg`, the web (`tools/titlestills.mjs`,
  `--adapter hardware`'s GPU) beside `tools/macstill` at slide times 40 s and 120 s and partway down
  Play's ease (`-titleplay 0.5`), scored with `tools/paritysheet.py`: slide 40 s 7.80/255, slide 120 s
  6.30/255, Play half way 7.72/255 (mean 7.27). The camera agrees to four decimals in all three
  (40 s: target 15.3501, -15.3501 at zoom 34; half way: 8.0988, -16.3141 at zoom 24.2483). What
  differs is not the title's: the traffic is in other places (the web's `?cars=24` builds the same
  count but not the same cars), the L train is elsewhere on its line, and more of the app's panes
  are lit.
  **Fixed on the way**: `quarterScale` (the 3/4 view's zoom) eased in whenever the taxi was not
  wrecked; the web eases it in only while free driving is `active()`, which it is not while the taxi
  is staged, so the title, the story and the vignette framed 1.6 times too tight.
  Story or Arcade calls `titlePick`; the backstory is the
  flow's decision (`wantsBackstory` answers `flow.telling`), told by the title's own view and
  marked seen when it ends; `goOnAir` brings the HUD and controls up. The day card ("Friday", or
  "Sunday / Snow Day") goes up on the first tick of the run, as it does when the opening is
  skipped. Arcade's shift bar, strikes and break cards follow `flow.hud` and `shiftBarArgs`.
- **The run's end**: the shift's buzzer or the third lost rider ends the run; once the ending's
  hold has played (`crashBannerAt`, on `Timers`) the flow builds its card (`closeDay` banks a
  cleared day and moves the week on; `collectScores` records the run on Story's or Arcade's table)
  and `showRunEnd` puts `HUDModel.runEnd` up: title, reason, the three stats, the initials and the
  board (`onScoreName` is the table's `setName`), and "Play Saturday" / "Replay Friday". Its tap
  calls `playAgain`: the wipe cuts to black, `resetRun` runs at the black, and the next day's card
  follows. Pause's Quit is the same cut to the title.
- **Snow Day**: the web reloads into the run when the day about to be played disagrees with the
  snow built at boot. The app has no snow to build, so `rebuildForSnow` makes a fresh flow over the
  same game behind a cut (resetting a run under way first), begun at once.
- **The opening vignette** (merged from `native-opening`; `Game/Opening.swift`,
  `OpeningData.swift`, read from `Data/opening.json`): the garage door rolls up, the taxi creeps
  out and drops off the kerb, then hands over. Each run stages it again (the flow's `stageOpening`
  step), and `cutToDoor` frames the door. It waits behind the title (`isBlocked: flow.parked()`),
  whose slide holds the camera; Play hands it to the opening's approach from wherever the slide is.
  While it runs the fare loop holds (`fareLoopHeld(openingRunning:)`), the camera is its own
  (`frameCamera`), and the HUD and pedals stay down until the handover (`pedalsDue`). The kerb
  drop announces the day (`openingDropped`). A tap on the city while it holds the camera skips it.
  The door curtain is rewritten in place: `Garage.useDoor` takes the bake's rest and head heights,
  `setDoor` rewrites the curtain's vertices, and `Renderer.patchPositions("garage-door", ...)`
  copies them into the baked blob whenever `doorVersion` moves. Traced against the web by
  `tools/openingtrace.mjs` and `native/RocketRides/tools/openingtrace` (pure, run, door and
  pointers sections): 2764 lines, worst 3.6e-15. `-vignette 0`, `-pickup` and `-steps` land it at
  once. The depot call and the order talk are wired (`Game/ShellWire.swift`, drawn by
  `UI/ShellBridge.swift`): the depot's line on `canRepair` and the order talk on the burger lot
  holding the taxi, both `Game/Errands.swift`'s. `-depotcall 1` and `-ordertalk 1` force them for
  a still. The steer tip is not wired: the web builds it only under `steer && !steerFree`, and the
  default is free driving, so the default path never shows it.
  The kerb drop throws the boost trail's dust (`dust.burst(x, z, yaw, 7, 0.5)`, main.js L11132) and
  the nose clearing the door fires the fender's glint (`glint.fire()`, L11137), on the web's frames
  (the opening trace: clear at f217, drop at f301 on both sides), and both draw: the glint's stars
  through the renderer's glint shader and the dust through the pool it shares with the boost trail
  (see "The glint and the pools" below). The welder (`RepairFx`) is the opening's `workshop`.
- **The tutorial** (`Game/ShellWire.swift` builds `Tutorial` with main.js's hooks; drawn by
  `UI/ShellBridge.swift`) runs as the web's default path does: free driving's follow outranks the
  glide, so the rider's "Hey! Taxi!" is up at the handover with its tag on the rider, the city
  dims round the rider (`#spotlight`, a pool in `SpotLive`), the fare clocks hold
  (`holdFareClocks`) and the top bar waits until it stops talking (`hudReady`). The pedals come
  earlier, as on the web. A tap anywhere (a touch that lifts within 16 pt) finishes the line, the
  gas dismisses it. "Hold to floor it" comes 2 s after the first drop-off, docked, and pulses the
  Loco pill (`coachBoost`). Tags that move with the camera go through `AnchorLive`, so only the
  tag redraws (the story's bubbles too).
- **The combo's words**: the lands main.js makes (drift, Big Air, Mega Air, Crushin' It,
  Stuntman, the post box and the hot dog cart) pop "Drift 1.5x" off the roof in the combo colour,
  and a combo payout tallies up with its punch and flies home on the web's timings. The meter
  itself is not on screen, which is right: on the default path it rides the fuel gauge, and
  `body.fuel-bottomless` hides both. A lost combo bumps `comboBroken` for when it is.
- **New Move cards** after the run (cut from the game 2026-12-28; `-newmove classic` puts them back): `runEndFinale` asks the flow (`RunFlow.runEndFinale`) for the
  first move the run unlocked, and the card shows its name, its keys pressing in order
  (`Game/MoveKeys.swift`) and **its clip**: the move filmed in the city, as moveclip.js does it.
  `Game/MoveClip.swift` is the clock and the framing (the reels, `pickCorner`/`pickStreet`,
  `frameRun`, the seam), traced by `tools/cliptrace.mjs` (below); `Game/MoveClipFilm.swift` puts the
  stand-in (a `Kit.clone` of `taxi`, reset to its baked pose), its flame (the game's own
  `loco-flame` node: the player's is out under the card), its bursts and its rubber (merged into the
  game's `flames` and `skid-marks`) and the overtake's lead car (one more instance on the traffic's
  body and wheel pools); `Game/MoveClipWire.swift` is main.js's `clipSite`/`filmMove`, the traffic
  hidden when no street is clear. **Drawing differs from the web on purpose**: the web renders the
  whole screen through the clip camera and copies the middle crop onto the card's 2D canvas; here
  the renderer draws the city through the same camera, frustum sized to the card at the framing's
  pixels per unit, straight into the card's own `CAMetalLayer` (`UI/NewMoveView.swift`
  `ClipLayerView`), and the game's layer is not presented at all, so it keeps the frame the card
  found (the web's `#freeze-frame` still). Same pixels per world unit, a card's worth of fragments
  rather than a screen's. The seam is the layer's opacity over the print's white. The world holds
  still under the card (`Game.frame` returns after the door slam, L9224) with the city's beds
  going on (`onCardFrame` → `cityAudio`). The last card's tap goes straight into the next run, as
  on the web. `-newmove <drift|uturn|overtake|repair>[,t]` opens a card on demand, its clip held at `t`.
  **The combo over the clip** (newmove.js `comboOverlay`/`playCombo`, `.nm-overlay`): the cards carry
  main.js's `combo` (`comboValue(key)` and each clip's `LANDS_AT`, `MoveKeys.cards`), and NewMove's
  traced state (the meter's count, its flame tier off `comboFlameTier`, the roll, the word and the
  roof it pops off) is drawn by `UI/NewMoveCombo.swift`: the HUD's `.combo-meter` at 0.8 at the top
  of the print (Loco's tongue, `tongueOutline`, as a 16 fps flipbook in the three flame colours with
  its glow; the count rolling in on `cubic-bezier(0.34, 1.7, 0.64, 1)` as the old one slides out;
  the flare) and the purple word rising off the roof on `showLabel`'s 1400 ms, kept whole inside the
  print and clear of the meter. Its own `NewMoveComboLive`, published only on a landing or the
  loop's reset; the motion between is a TimelineView. A held clip (`-newmove name,t`) holds the word
  risen. The app draws no meter in play (it rides the hidden fuel gauge on the default path), so the
  card is the only place it is seen. `shots/newmove-combo.jpg`.
  **The repair card's clip** (repairclip.js): `Game/RepairClip.swift` is `scriptVisit` (the opening's
  own script, run again off `entryPath`/`exitPath`/VISIT, CLIP_REPAIR of shop work, no wait at the
  kerb), `framePoses` (the car's swept box plus the door's top) and the clip's clock and seam
  (`RepairClipRun`); `Game/RepairClipFilm.swift` films it: the move clips' stand-in with a
  `TaxiDamageRig`/`TaxiDamage` of its own (hp 0.3 of 1, `Rng(7)`, knocked about on every loop and
  healed behind the door), copied onto the clone's parts as CrashWire copies the player's; the
  depot's own door and welder (`Garage.setDoor`, `RepairFx`), put back shut and quiet on close; the
  city's dust and sparks ticked by the clip (the frame is frozen); the traffic and the player's taxi
  out of shot. `MoveClips.film` is a `ClipFilm` (a move's or the depot's) for App.swift and
  `Game.pose`. APPROX: the stand-in has no chipped paint or hit flash (material-level on the web).
  The card itself never goes up on the default path (the depot's line took its trigger;
  `?repairtip=classic` is not ported), so `-newmove repair[,t]` (`__taxi.newMove.open('repair')`)
  is the way to see it. `shots/repair-clip.jpg`.
- **Still not wired**: the steer tip (off on the default path), the siren glow. The flow's own `RunEnd` card is built but the
  SwiftUI `RunEndView` runs its own beats. `Timers` advance with `Game.frame`'s wall steps, before
  the slow motion dilates the sim's (the crash replay and iris are wired: see the crash section).
- **Merge fixes**: the UI branch's `BoostMeter.swift` duplicated `Game/BoostMeter.swift` (the traced
  one, kept; its `State` is now `Equatable`), and its `ComboMeter.swift` is `ComboMeterDisplay.swift`
  so the two file names don't collide. `project.yml` turns off the app icon, as the asset catalog
  holds only the HUD pictures (`tools/uiassets.mjs`: the inline robotaxi, the three cargo stills and the three cargo turn sheets). From `native-modes`: one `GameSettings`
  (the traced one; `UI/SettingsStore.swift` keeps the UI's names as aliases), one `HighScores`
  (`Game/ScoreTable.swift`; the UI's copy is gone, and `UI/HighScores.swift` would collide with
  `Highscores.swift` on a case-insensitive disk), one `Backstory`, and the integration line's
  `ShiftBar` with the percentages the web's DOM carries added for the trace.

### 8. Weather: done (wired, traced, looked at on the Mac and in the simulator)

**State.** `Game/LookState.swift` `WeatherGlue` is main.js's weather: the squall, the rain, Arcade's
turning weather, the snow and plough, lightning, the daylight and the city's lights, traced against
the web by `tools/weathertrace.mjs --all` (after merging the integration line: story 1.34e-11,
arcade a/b/c/fast 4.55e-12, snowday 7.28e-12). `Game` owns one (`weather`), built for the flow's day
(a Snow Day rebuilds it, where the web reloads) and stepped at the top of `tick`, where main.js
steps `rain.update` and `applyWeather` (L9408-9409). It begins with the pedals (L9477, L9482) and
resets on Play again (`.weatherTurnReset`). Its `dark` (`1 - smoothstep(sun intensity, 0.3, 2.6)`)
feeds `fx.updateEarly` and the L train's beams (`max(runningLightsAt, dark)`), which closes the two
`// LOOK:` comments that waited on it. `Game.weatherInputs()` hands the renderer the frame's
`LookState` and, only while something reads them, the wet map, the snow's track map and the bolt.

**Rendering.** The lit surface's hooks live in `fs_main` behind function constant 3, `useWeather`
(on for the game, off for a station and `-frozen`, so the parity stills compile none of it):

- the frame's sun, hemisphere, sky, haze band and fog bank's colour come from the `LookState`
  rather than the bake's header (equal to the last digit on a fair day: checked);
- the cloud light (`cloudSun`, the cell's shade and the lightning flash) scales the sun and sky
  terms of every lit draw and the water's sun, each behind a uniform test;
- wet ground (`wetAlbedo`, then `wetFinish` after the paving: the mirror, the ripples' sheen and
  the glint) on the ground, manholes and bridges; wet leaves on the grass and the canopy fuzz; the
  snow's cover on every `Prop*` material, the bridges as decks;
- the switched lights: the lit panes, the lamp heads and the depot's office discard below
  `litOn`, and the lamp pools and headlight cones draw their own display colour, additive.

`Render/WeatherRender.swift` (`WeatherLayers`) packs `WeatherU` and adds the passes:

- **the mirror** (rain.js L315-455), only while `LookState.mirrorOn`: the frame's draws from
  `Rain.mirrorCamera` into a half-size target, wet level 0, no sky, pools or route band. It is
  drawn even with no wet ground in view: leaving it out then was tried (2026-12-30) and saves nothing,
  as a trail takes over four minutes to dry to 0 and from the second minute of a run some of one is
  always in view;
- **the layers**, in the main pass after the transparents, each gated on the CPU on what it would
  draw: streaks, splashes, the shafts (cover over 0.08), the squall's rays, the flakes, the bolt;
- **the lens** (gpulens.js), only while `lensOn`: the composite lands in a target of the lens's own
  and the drops copy it to the drawable. AO path only (the default).

A fair day adds no pass and no draw; its cost is the branches above, and the lamp heads' and
panes' discard. Stills from `tools/macstill` (below): `shots/slice8-rain.jpg` (`-weather rain`),
`slice8-snow.jpg` (`-snow 0.8`), `slice8-bolt.jpg` (`-weather rain -strike 1`). Against the build
before it, a fair-day still differs only where the lamp heads and the depot's windows were.

**What a wet pixel skips** (2026-12-30; the picture is the same to the pixel): `wetFinish` where the ground
is dry or upright, the ripples where it is not raining and the wobble in a full puddle. About 0.1 ms of a
7.9 ms wet frame on a Mac. Tried with it and left out, as they saved nothing there: skipping the clouds'
noise where no sun reaches, a table for the ink's taps and no color read across its edges, and a cheaper
curve for the mirror's color.

**`tools/macstill`** (`tools/macstill/build.sh`, then `build/macstill/still -still x.png ...`) draws
the game as one still on the Mac's GPU with the app's own launch arguments, for when another
session owns the simulator. `Renderer.swift` builds on macOS for it (`#if canImport(UIKit)`). A
`-close` prints `[native] close: taxi at x, z`, so a web still can be cut onto the same spot.

**Approximated.**

- ~~The switched lights' thresholds~~: the kit now carries the web's own `aLitAt`/`aLitXZ` for the
  panes, the lamp heads, the depot's office and the pools (`litRuns`, runs of [start, count, at, x,
  z]), so the panes that are on are the web's. The hashed rebuild in `Renderer.litAnchors` is left
  for an older kit only: it drew every pane's threshold from the punched range (0.2..0.92) where
  the shops' is 0.08..0.5, which is not harmless (below).
- Surfaces are picked by draw name (`Renderer.weatherFlags`), and the bake merges each bridge whole,
  so a bridge's rails get wet and snowy too. No `rainDeck` lift on the arches.
- The cloud light is applied on every lit draw (the web leaves a few out).
- Lamp heads and the depot's office now switch off in daylight, as on the web; the bake drew them
  always lit.
- `-squall` runs the weather up to the cell rather than pinning it (no pinned squall in the port).

**The Snow Day and the holidays** (`Game/SnowDay.swift`, built with the weather). Two things build a
different standing city from the bake's, and since #955 (25b43a61) they are independent: the snow
(Story's Sunday, `-snow`: green crowns, the buildings' colours) and the holiday dressing, which goes
by the device's month, December and January, in Story and Arcade and whatever the weather
(`Game/Holiday.swift`, the web's `getHoliday`: `Calendar.current`, local time, read once per
weather; `-holiday on|off` pins it; the Xmas mode row in Settings overrides the month, and `Game.turnHoliday`
builds the weather and the breaks' events again for it, under the title or as the next run is staged). So there are four cities. The bake holds the dry, undressed one
(every tool that loads the page for `Data/` or a trace now pins `&holiday=off`, or a December bake
would dress it), and the kit carries the other three as differences: `tools/kit.mjs` loads the page
once each with `&snow&holiday=on`, `&holiday=on` and `&snow&holiday=off`, compares every standing
mesh with the bake by key and by content (vertex colours, the uber layer, the material) and grafts
what differs under a hidden top-level group of the city's name (`cityVariants` in the header, each
with its own `hides` and `treeSway`):

| City | When | Grafted (bake draws hidden) |
|---|---|---|
| `snowday` | snow, holidays | buildings, props, rink-ice, canopy-fuzz (pond-water hidden too) |
| `holiday` | dry, holidays | props, rink-ice, canopy-fuzz (pond-water hidden too) |
| `snowonly` | snow, out of season | buildings, props, canopy-fuzz |

The holiday lights are the same in both holiday cities (the kit checks, with the twinkle and the
star stopped first: left running they differ by the frame), so they are grafted once, under
`holiday-dressing`, and the hat once under `taxi-santa-hat`. The kit grew from 39.6 to 45.1 MB.
`Holiday.cityVariant` picks the city from (holiday, snow); `WeatherInputs.cityVariant` tells the
renderer, which leaves out the bake draws that city hides (`Item.hiddenIn`, a bit per city), and
`SnowDay.pose` shows that group and `holiday-dressing`. The grafted draws are standing for the
snow's cover, and a material the web keeps out of the cover (`userData.snow === false`: the ice, the
wreaths, the garland) carries `snow: false`. The rink and its skaters, no ducks or splash on the
ice, Santa (`santaOn`), the hat and the lights' twinkle follow `holiday`; the cover, the plow and
the grip stay on the snow. Traced: `tools/weathertrace.mjs`'s `holiday` run (a dry Story day with
the lights twinkling over the squall). Stills: `shots/holiday-cities.jpg` (top: out of season, a dry
holiday; bottom: a Snow Day, snow out of season). On a holiday:

- the skaters (`Game/Rink.swift`): each a clone of `rink-specimen-<coat>-<hair>` (25 specimens the
  kit builds hidden, since the web bakes coat and hair into the torso's colours) under
  `rink-skaters`, posed by the person rig, with a dodger each out of the taxi's way
  (`game/scatter.js`, #923), stepped after the hoopers as main.js L9422 has it;
- the snowplow (`Game/Plow.swift`), a traffic guest like the garbage truck, routed by the service
  lanes with a side street at twice the price, posed by the web's names (`snowplow-shell`, `-body`,
  `-blade`, `-wheel-0/1`, `-beacon`), dissolving in and out; its spray is the kit's `plow-spray`, a
  dust pool of its own seeded `runSeed + 361`;
- the holiday lights: the two bulb sets' twinkle as their nodes' tint (the kit catches both at 1) and
  the star's turn;
- no ducks on the ice and no splash through it; Santa among the riders (`santaOn`), with "Ho ho ho!"
  as he gets in.
- the taxi's Santa hat (geometry/santahat.js): the kit grafts the snow page's own `santaHat` under
  a hidden `taxi-santa-hat`, posed as a fresh hat (no lean, sway or squash), and `TaxiMesh` clones
  it onto the kit's taxi once, hidden, before anything walks the taxi, so the wreck's scorch
  (`CrashWire`, every draw under the taxi), the highlight, the ghost outlines and the clips'
  stand-ins (clones of the taxi) all carry it. `TaxiMesh.holiday` is santahat.js's `setSantaHat`
  flag, set with the weather: it shows the hat and takes the roof sign off.
  The spring is `Game/SantaHat.swift`, stepped where traffic.js steps it (`Traffic.updateSign`,
  L8828, off the taxi's speed); a stand-in never steps, as the web's fresh `createTaxiMesh` in a
  clip never does. Traced: `tools/freetrace.mjs` dresses its taxi (`setSantaHat(true)`) and writes
  the pivot's turn and the body's squash every frame (`hat`); all ten scripts at zero (worst
  1.4e-17 on the hat, which reaches 0.28 rad of lean and 0.14 of squash);
- no city lights: main.js builds the panes, the lamps and the depot's office only under
  `rain.enabled`, which a Snow Day is not (L1168, L1218, L1358). The app had the panes always on
  show, and a Snow Day holds the lights' level at `SNOW_DARK` (0.42), so every pane under it stood
  lit at noon (`shots/snowday-hat.jpg`, top: the shop front on the right). On a dry Story day the
  panes are there on both sides and now light where the web's do;
- the tree sway on the Snow Day's own props and fuzz: the kit carries their anchors too
  (`snowTreeSway`, from the snow page), and the renderer sets the sway on those kit draws as on
  the bake's (`shots/snowday-sway.jpg`, web top, app below, `-swaykick "32.35,-16.07,1,0,1.3,0.25"`).

The clouds take the sky's colour every frame (`clouds.setLight`, the squall's grey included).

Proven by stills web | app at the rink and over the middle of the city (`shots/snowday-rink.jpg`,
`shots/snowday-city.jpg`, `-play story -snow 0.6 -close ...` from `tools/macstill`), the plow at
work with its swath and spray (`shots/snowday-plow.jpg`, `-plow 1`), and by the people trace,
which now runs the rink with its scatter (below).

The hat: `shots/snowday-hat.jpg` (web | app over the court, the hat close, the wreck wearing it
under `-crash 1`, and a dry day beside a Snow Day). The roof sign's own bob and hop are still not
ported (the sign stands at its baked pose), so the hat's bounce is the only thing on the roof that
moves.

**The billboard** (city/billboard.js). Its lamp beams are additive, and the city bake records no
blending (tools/rrsc.mjs writes it for the kit only, so the bake's hash is untouched): blended as
ordinary transparents, their black far ends drew three solid black cones over the poster. The
poster's emissive is mapped by its own art (`emissiveMap`, at `POSTER_GLOW` 0.22) and drew flat,
which washed it pale. The kit now carries both for the bake's draws, by key (`cityBlending`,
`cityEmissiveMap`); `Renderer` writes the blending over the bake's and sets `emissive.w`, which
`fs_main` reads as "emissive times the map" (`emap`). `shots/billboard-beams.jpg`.
**AUTO MATE** (city/roboboard.js, 2026-12-29) replaced the robo-taxi poster. It is vertex colour throughout, so it
came with a re-bake of `city.bin` and no Swift: against the old bake only the board's draws and the donut shop's
parked cruiser (the police car's remodel, #1140) changed. The kit was not re-baked. Its `cityBlending` had the beams'
key exchanged for the roof glow's (`billboard-spill`), and the old poster's key came out of `cityEmissiveMap`.
`fares.json` and `street.json` were re-baked for the sightlines round the car on the board.
**NO BRAKES 2** (city/movieboard.js, same day) replaced the Dub Burger poster the same way: `city.bin` re-baked, its
roof glow's key in for the beams' in `cityBlending`, the poster's out of `cityEmissiveMap`, `fares.json` and
`street.json` re-baked. Neither board had a halo in the app: the city bake runs with the bloom off and writes 0
for every mesh. The kit now carries the boards' levels by key (`cityBloom`), and `Renderer` writes them over the
bake's. The other standing neon (the gas station, the garage) is still at 0. `tools/nativedata.mjs` checks that
the three lists name draws the city has.

**Not done.** No night: the daylight cycle is off in the game and there is no `?night` to mirror, and
the shadow matrices are the bake's. The lens is drawn on the AO path only. `Game.swift` still
reads `GameSettings.shared` (in `UI/`) at L165 and L342, so `swiftc` over `Sim/ Game/` alone fails;
the weather trace builds its own file list and is unaffected.

**Looked at in the simulator** (the integration line, see the handoff below), with
`-play story -steps 300 -still x.png` and `-weather rain`, `-snow 0.8`,
`-squall 0.3` and `-strike 1`: the mirror's orientation, the splash crown's sign (`weather_splash_vertex`
keeps the web's negated `corner.y`, marked UNCERTAIN), the lens; and a fair still against the last
one, which should differ only at the lamp heads.

## Beside the slices: the particle effects and the ambient animations (wired)

**Wired into the game (2026-12-15)**: `Game/GameFx.swift` owns the lot, builds each at main.js's
seed offset, and is ticked from `Game.tick` in main.js's order (`updateEarly` before the taxi
moves, `updateLate` after); its pools and rewritten meshes go to the renderer by name, and its
nodes are posed in `Game.pose`. A kit missing any of its names says so at launch. Shot:
`shots/ambient.jpg` (the taxi under the Loco plume, a cloud bank off the coast). `dark` comes off
the weather's sun (slice 8); the `// LOOK:` items below are still open.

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
  steam's fragment shader, the tube man's skinned body, and every opacity or
  colour the web sets on a shared material.
- **The baked city has no tube man** (its roadside lot is the gas station), so `ambient.json`'s
  `tubeman.at` is null and the app should not build one there. The cloud shapes depend on the *run*
  seed (`tools/ambientstate.mjs --run`), so the kit's cloud meshes and this bake must use the same.

## Point lights and fades (`native-gaps-looks`)

What the renderer learned so the `// LOOK:` items that waited on it could be drawn:

- **Point lights.** The web has six `PointLight`s, all police: the two cop cars nearest the taxi
  carry a red/blue pair each (game/coplights.js) and the lamped cruiser two (sim/police.js); the fire
  engine, the garbage truck, the helicopter and the blast throw none (their beacons are emissive and
  bloomed, already baked at the siren's level). `StoryWire.pointLights()` hands the lit ones to the
  renderer each frame (`Render/Kit.swift` `PointLight`); `FrameU` carries up to six and a live count,
  and `fs_main` adds three's term (`dotNL * colour * 1/max(d^decay, 0.01) * saturate(1 -
  (d/distance)^4)^2`, Lambert, no shadow) to the direct light of every lit surface, before the cloud
  light and the prop shadow tint read it, as `directDiffuse` is on the web. The web keeps its lights
  counted at intensity 0 because the count keys three's programs (`countInEveryPass`); here the
  count is a uniform, so a frame with no siren pays one uniform branch per lit fragment.
  `-coplight 1` holds a pair beside the taxi for a still: `shots/pointlights.jpg`, web | app.
  The scorch: `shots/wreck-scorch.jpg` (web | `tools/macstill`, `-crash 2 -steps 540`); the marker's
  sweep: `shots/marker-sweep.jpg` (web | macstill `-play story -steps 1500 -wide 1.8`).
- **Fades.** A kit node's `opacity` under 1 on a mesh the bake drew opaque moves it to the blended
  pass without depth writes (three's `transparent: true, depthWrite: false`, what a person's, a
  parcel rig's, a boat's or a plane's fade switches to), keeping its shadow; with `dissolve` set it
  stays opaque and discards under a per-pixel threshold (the web's `alphaHash`: the fire engine, the
  garbage truck, the rival's car). An opaque instanced pool with per-instance alpha dissolves the
  same way (the cruiser, a crushed car's shell). APPROX: the threshold is interleaved gradient noise
  on the pixel, not three's object-space hash, so the grain does not ride on the mesh. Opacity is
  per mesh, not inherited, as the web's is per material: a caller fading a group writes every mesh.
  Every opaque kit mesh's blended pipeline is built up front, so the first fade compiles nothing.
- **Paint**: `KitNode.toward` (a colour mixed in after `tint`: the scorch), `lift` (an emissive
  added after `glow`: the select pop), `bloom` (the mesh's share of the bloom: `setEmissiveScale`).

**Cost** (the simulator's numbers, which mean little; `-play arcade -vignette 0`, 15 s, the median of
the per-second GPU medians): 0.20 and 0.22 ms before, 0.18, 0.34 and 0.53 ms after, which is the
simulator's noise and not a cost. A frame with no light and no fade runs the same draws and
pipelines as before; the phone's number is still to take.

## The glint and the pools (`native-glint`)

- **The fender's glint** (game/glint.js) is a shader of the renderer's own, DrawU flag 268435456
  (`Renderer.GLINT`, `glintStreak` in Shaders.metal): the web's `FRAG` line for line (two long
  streaks on the quad's axes, a diagonal pair at 0.55, a hot core), additive, no depth write,
  written raw in display space as the web's `userData.display` twin is (no grade, no haze, bloom
  level 0). `Glint.pose` puts `uColor` (`color('glint')`, linear, as the uniform holds it) and
  `uStrength` (the star's level) in the node's params. The web hides a star by `material.visible`,
  which the bake caught false, so a node carrying the flag draws whatever the baked material said
  and the node's `visible` is the switch. Its pipeline is the additive one every transparent kit
  mesh already builds up front.
- **The pools were never drawn.** `dust`, `spray`, `flames` and `leaves` were baked with their nodes
  hidden (`skipWhenEmpty` had them empty), so nothing the game threw into them showed: the kerb
  drop's puffs, a landing's ring, the thrown driver's landing, a barricade's wall of dust, the
  tailpipe's flames, a puddle's spray, the leaves off a tree. Not a shader problem: their baked
  materials (Lambert with per-instance colour and alpha, additive basic) are what the renderer
  already draws. `GameFx.pose` shows them once.
- **Proof**: `shots/glint-dust.jpg`, web | app (`tools/macstill`) at the opening's own frames,
  matched on the taxi's x from the opening trace (f228: the glint's first star; f318: the kerb
  drop's puff to the taxi's left, one puff in frame on both sides), then the app before | after on
  the thrown driver's landing (`-crash 2 -play arcade -vignette 0 -steps 215`). The framing
  differs: the app's still is tighter than the web's at the same `zoom` (`camera.top` 6.99 on the
  web against the same `viewZoom` here), which is not this slice's and wants a look.
- **Cost**: no new pipeline, and no draw for a pool with nothing in it; a live pool is one instanced
  draw, as on the web. The simulator's number, as a sanity check only (`-play arcade -vignette 0
  -duration 15`): GPU median 0.34 ms, p95 0.51 ms, inside the 0.18-0.53 ms the run before this one
  measured. The phone's is still to take.
- **Fixed since**: the yellow band arcing round the door and the yellow bars at the taxi's flanks
  in the opening were the taxi's seen-through outline (`ghostRim`) tracing it through the garage:
  the opening's `setGhostOutlines` hook was never handed anything. `TaxiMesh.setGhostOutlines` now
  shows and hides every `ghostMask`/`ghostRim` under the taxi, as game/opening.js does.
- **Parity**: the opening trace (2764 lines, worst 3.6e-15), the crash traces and the ambient traces
  (the glint and the dust among them) unchanged.

## Game Center

Wired as the web's App Store build has it ([ios.md](ios.md#game-center)): one leaderboard,
`rocketrides.arcade.cash`, Arcade's cash per run, all-time.

| | |
|---|---|
| The terms | `RunFlow.submitArcadeRun` (main.js `submitArcadeRun`): on the frame the run-end card is built, Arcade only, no Story day and no pinned shift, `isRankedRun`, never in demo mode; the link floors the cash and sends nothing for zero or less, or while signed out. Every such run is sent: Game Center keeps each player's best. |
| The link | `Game/GameCenterLink.swift` (util/gamecenter.js), one for the app's life as `Game.gameCenter`, handed to every `RunFlow`. No GameKit, so the trace tools build it (`tools/modestrace` traces it). |
| The shell | `Platform/GameCenter.swift` (GameCenterBridge.swift): `hello` sets `authenticateHandler` once and reports the state back, `submit` is `GKLeaderboard.submitScore`, `show` presents `GKGameCenterViewController` on the key window's top controller. Attached in `GameUI.attach` (UI/GameBridge.swift), the web's `initGameCenter()` at boot. |
| The title | **Scores** shows only while signed in (`model.scoresRow` follows `onGameCenterChange`), and opens Apple's board. |
| The sign-in sheet | Presented over the title only. The web shell presents it at `viewDidAppear`, when the title is all there is; here `-play` can launch straight into a run, so a sheet GameKit offers then waits for the title (`titleShown`). GameKit decides whether to offer again after a cancel. |
| Failure | Silent and never waited on: sign-in and submit are asynchronous and their answers only print a `[gamecenter]` line on stdout. |
| Entitlement | `com.apple.developer.game-center`, in the committed `RocketRides/RocketRides.entitlements`: **on as committed** (`Config/Base.xcconfig`, the TestFlight build: [TestFlight](#testflight)), off on the Mac (`Config/Dev.xcconfig` signs with `NoGameCenter.entitlements`, below). |

**Checked in the simulator (2026-12-15).** The title came up with no Scores row and no sheet,
and the log read `[gamecenter] sign-in failed: GKErrorDomain 6 … local player has not been
authenticated` (the simulator has no Game Center account signed in). `-play arcade -vignette 0
-crash 1` wrecked and went straight to the run-end card: the run did not wait. A real sign-in and a
real submit were not tested. They need a Game Center account in the simulator's Settings, and
then, under this bundle id, the App Store Connect record below.

**The device build cannot be signed with the entitlement yet.** Run with `-allowProvisioningUpdates`,
the Release device build fails in `GatherProvisioningInputs` with `No Accounts: Add a new account
in Accounts settings` and `Provisioning profile "iOS Team Provisioning Profile: *" doesn't include
the Game Center capability` (and `… the com.apple.developer.game-center entitlement`). Xcode has
no developer account signed in, so it cannot register `com.twanlass.rocketrides.native` as an
explicit App ID with Game Center or make a profile for it. It falls back to the team's wildcard
profile, and a wildcard App ID cannot carry Game Center. The same build without the entitlement
signs and succeeds. To get it signed:

1. Xcode ▸ Settings ▸ Accounts: sign in to the team's account (DRQT93KRMC). The next
   `-allowProvisioningUpdates` build then registers the explicit App ID with Game Center and makes
   its development profile. (Or by hand in the developer portal: an explicit App ID
   `com.twanlass.rocketrides.native` with Game Center ticked, plus a development profile for it.)
2. For the leaderboard to exist under this id: an App Store Connect app record for
   `com.twanlass.rocketrides.native`, then Features ▸ Game Center ▸ Leaderboards ▸ + with the same
   settings as the shipping app's (ID `rocketrides.arcade.cash`, Classic, Integer, Best Score,
   High to Low: [ios.md](ios.md#game-center)). Until then, a signed-in player is still told nothing:
   `submit` fails silently, and Apple's board opens empty.

So the entitlement is **off on the Mac**: `Config/Dev.xcconfig` signs with `NoGameCenter.entitlements`
(a committed plist with no keys, in `native/RocketRides/`), and every device build signs as before.
After step 1, add `CODE_SIGN_ENTITLEMENTS=RocketRides/RocketRides.entitlements` to the command line. The
TestFlight build needs none of this: it is signed in Xcode Cloud under the App Store's own id, which
already carries Game Center and the leaderboard ([TestFlight](#testflight)). Without the entitlement GameKit's sign-in fails, which the app hears
as signed out: no Scores row and nothing submitted. (An empty `CODE_SIGN_ENTITLEMENTS=` does not
work as an off switch: automatic signing still asks the profile for Game Center; neither does
`CODE_SIGN_STYLE=Manual`.) Runs started with the stills aids (`-still`, `-steps`, `-pickup`,
`-drive`) are unranked, as the web's shot mode is.

## The small looks (`native-small-looks`)

What the renderer and the kit learned so the last small `// LOOK:` items could be drawn:

- **Santa's `tintTo`** (geometry/person.js): the sleeves, trousers and boots multiplied by the
  ratio of his colour to the colour the limb was built in. Every rider is `createPerson` with the
  defaults, so the ratios are fixed: santaRed over PALETTE.passenger on the arms, santaRed and
  santaBelt over `LEGS` below (`FaresPose`, beside the robber's 0.28 sleeves; a robber's spawn
  clears Santa first, so the two never meet). `-santa 1` dresses every rider for a still.
- **The courier pad's beam**: its band (geometry/parcelpad.js `SWEEP_GEO`) carries `aAngle`, arc
  length round the rounded square, and no uvs. `tools/rrsc.mjs` now bakes `aAngle / 2π` as uv.x,
  which is what the ring's torus carries there, so `pad-sweep` wears the ring's own sweep shader
  (DrawU 134217728) with `ParcelPad.sweepHead`.
- **`castShadow` at run time** (`KitNode.castShadow`, nil keeps the bake's). True puts a
  transparent material in the shadow pass, as three's shadow map draws any caster whatever its
  opacity, which the renderer otherwise leaves out: the birds while they stand on the deck (all
  three pools, per frame). False takes a mesh out: the loose cruiser under half its fade, and the
  helicopter's body above WASH_H. The birds' ghost-outline stamp needed nothing: the bake already
  marks their draws `stencil` 1 and the rims sort after them.
- **The cruiser's fade**: on a traffic car, its skin's shadow goes at half (sim/police.js: the
  shadow pass cannot dissolve). Per instance, so a **negative instance alpha** means "drawn at its
  magnitude, casts nothing" (`InstanceSet.fade(slot, alpha, cast:)`; `vs_shadow` collapses the
  instance, `vs_main` takes `abs`). A crushed shell's shadow stays whole, as the web's does. Let
  loose, the shell dissolves on its own (every fader `dissolve`, `opacity` = the fade) and drops
  its shadow at half; it used to stay whole to 0.5 and then vanish.
- **`materialOpacity`**: a transparent material's own opacity set at run time, for one the bake
  caught at 0, which no multiplier lifts: the depot's weld glow (`repair-glow-pool`, `-gap`,
  already additive and vertex-coloured in the kit), which therefore never drew.
- **`bloomScale`**: `setEmissiveScale` over the level a mesh is marked at, for a mesh the bake
  caught scaled. `tools/rrsc.mjs` writes `bloomBase` (the kit's draws only, so the city's bake and
  hash are untouched) where `bloomScale` was not 1: the drawbridge's gate lamps and the bank's
  alarm, both baked dark at 0. Their `glow` (an unlit material has no emissive) did nothing.
- **The garbage truck's diesel puffs** are spent from the dust pool (`exhaust`, main.js L2850), now
  that the pool is drawn.

**Proof**: `shots/small-looks.jpg`, web | app (`tools/macstill`, which now reads `-close`, and
`-weld <level>` for the glow): the pad's beam (`-play story -vignette 0 -parcel 1 -steps 30`),
Santa at the kerb (`-santa 1`) and the weld glow. The web's side is the console's own pin:
`setSanta(true)` on the rider, `material.opacity = 1` on the two glow quads. Traces unchanged:
street (birds, garbage), opening, errand, fares, story, ambient, crash.

**Cost**: no new pipeline (the sweep and the dissolve are existing flags, a transparent caster
uses the shadow pipeline every opaque one does); one branch per vertex in `vs_shadow` on a pool
with instance alpha. Simulator only, as a sanity check.

**Still open** (`grep -rn "LOOK:" native/RocketRides/RocketRides`), and why. The items this list
used to carry (the racer's wreck, the three screen washes, the taxi's flash, the bust's dent and
iris zoom, the race start's rubber and flame, the donut cruiser's `keepClear`) are closed in the
next section.

- Descriptive notes that are drawn as written (the effects' materials, the fare board's paint):
  left as the record of what the web does.
- The L train's fade in the title reel: the reel is not ported, so its slot list is the board's.
- The startup screen's taxi gloss and its sounds' ceiling ([The startup screen](#the-startup-screen-native-splash)).

## The small looks, the second round (`native-looks2`)

Each checked against rule zero first (on the web's default path, and reachable in city 71624):

| Item | Decision | How proven |
|---|---|---|
| The car wash (city/carwash.js: brushes, round sign, curtain) | **Skipped: not on the default path.** `roadsideKind` answers `'gas'` whatever the seed now that the gas station sells Loco; the car wash comes only under `?gas=classic` (a seeded coin flip, which for 71624 is also gas) or `?roadside=carwash`. Not in the bake or the kit. | `roadsideKind(71624)` under Node: `gas` |
| The replay's white flash (`.replay-flash`) | Already wired (`ReplayFlashView`, bumped by `CrashWire.cutFlashes`); the LOOK note was stale. A cut's flash inside `#replay`, so the hand-back's (after `#replay` is hidden) shows on neither side. `-flashat` pins it for a still. | Sheet row 3: web `.replay-flash` paused at 65 ms against `-uipreview replayflash`, **MAD 0.0039/255** (16 differing pixels, all in the simulator's rounded corner) |
| `#siren-glow` | Already wired (`SirenGlowView` from `StoryWire.sirenGlow`, traced in storytrace `effects`). Fixed: the two gradients now composite normally inside one group and the group blends `screen`, red on top, as CSS layers do (they were each blended separately, blue over red). | Sheet row 1: the custom properties pinned on both sides, **MAD 0.0002** |
| `#robbery-glow` | Wired, but drawn wrong: the view stacked a red and a blue gradient per bloom at the siren colours, where the web draws **one** gradient per bloom in the mixed colour robberyglow.js writes (`--rob-a`, `--rob-a2`, ...; three's linear channels written straight into CSS). `RobberyGlowView` now draws those strings (`RobberyGlowView.wash`), layered in CSS order, composited, then `screen`. | Sheet row 2: the web's own `createRobberyGlow().update(1, true, 0.05)` against the port's, **MAD 0.0005** |
| The taxi's highlight flash | Already wired at all four of `flashTaxi()`'s sites (the tap on the taxi, both rides home in `MapPan`, a package collected in `Errands`); stale item. | `shots/taxi-flash.jpg` (earlier) |
| The dent on a bust | Wired: `bustByPolice`'s `taxiDamage.hit(ram.x, ram.z)` (L4436) in `StoryWire.bust`. | `TaxiDamage` is crashtrace's (unchanged, all OK). Sheet row 4 right: `-bust 2`, the dented taxi shoved onto the kerb |
| The iris zoom on a bust | Fixed, and more than a zoom: the bust kept its spot on `StoryWire` (`bustSpot`), so `CrashWire.irisWanted` was false and **the iris never closed on a bust**. main.js has one `endSpot` for every ending, so the bust now hands it to `CrashWire.bustEnding` (WRECK_ZOOM): the ending's camera rung pushes in at `endZoom × iris.zoom()` on the quicker ease, and the iris starts on it. | Iris is crashtrace's (OK). Sheet row 4 right: the pull-in at WRECK_ZOOM |
| The race start's rubber and flame | Wired (`onRaceEvent`): `rocket-start` stamps all four tyres and bursts the flame at the tailpipe (L3780-3786), `fishtail` stamps the rear pair and holds `launchSkidT` open to `FISHTAIL_TIME` (L3793-3794), through `TaxiFx` and `Flames`. | Those functions are the free-drive trace's; storytrace `race` unchanged (4 scenarios, worst 7.1e-15). No still: a rocket start needs the Loco pill held from the "2". |
| The racer's wreck | Ported. The web clones `rival.shell` for the wreckage; the app draws the wreck with the live `race-rival` group, which nothing else needs until the run resets: `CrashWire` writes its stand-in's pose and scorch into `RaceWreck.draw` and `Race.poseWreck` places the group there, the dissolve off, the glow at the clone's opacity 1, the ghost outlines hidden, `tint`/`toward` on every draw; `Race.reset` puts it all back. `raceRivalWreckWarm` stays unused: it is three's shader warm-up. **And a crash fix**: a guest car has `instanceIndex` -1, and `writeWreckShell`/`collapseWreck` wrote at that slot through an unsafe pointer, so wrecking the taxi into *any* guest (the racer, the garbage truck, the fire engine, the plow) trapped the app; both now return for a guest, as the web's negative typed-array writes do nothing. | Sheet row 4 left: `-race 1 -crash 7 -crashguest 1 -steps 720 -close 14` (it trapped before the guard). App only: the web has no hook to wreck into the racer |
| `keepClear` for the donut cruiser | Wired: `tools/streetstate/donut.mjs` bakes `donutSite.carPoints` into `Data/street.json` (`donut`; five points at x 6.35, z -58.85 to -52.85 in 71624), and `Game.buildStreetLife` hands them to `Roadwork`. | `keepClear`'s test is in streettrace `roadwork` (scripted points, exact); the bake re-ran with `--only donut`, every other section unchanged |

The garbage truck's, fire engine's and plow's own wrecks, and the guests on the replay's tape,
followed in [Guest cars' wrecks](#guest-cars-wrecks-and-the-replays-other-cars-native-wrecks).

`tools/storytrace/build.sh` now leaves out `SmashWire.swift` (an extension over `Game`, which the
trace cannot build), which had broken every storytrace build since `native-smashpay`.

## Guest cars' wrecks and the replay's other cars (`native-wrecks`)

Both on the web's default path: the garbage truck (off only under
`?garbage=classic`), the fire engine and the street racer (the day's rules permitting) come on in
ordinary runs, the plow wherever there is snow, and every wreck outside shot mode runs the replay.

**What the web's replay records** (game/replay.js `createTape`, main.js L3064): every dynamic
`InstancedMesh` but `boat-wake` (the ambient cars and trucks, their wheels, bumpers and lamp pods,
the police cars, the wreck's and the weather's particle pools) and every node under each of
`traffic.drawnRoots`: the taxi's group and every group a car has worn through `wearSkin` (the
patrol cruiser, the racer, the garbage truck, the fire engine, the plow, the robotaxis). The app
already taped the first half (every pool in `Game.liveVehicles`, the traffic's included) and the
taxi's tree; it was missing the guests' groups, so a guest stood frozen where the wreck left it
(hidden) for the whole approach of every cut and popped in with the fireball, which is the bug
the web's `drawnRoots` comment describes.

**The wreck.** On the web each owner's `wreck()` answers `guestWreck` with a *clone* of its shell
(ghost outlines stripped, materials cloned at `alphaHash = false`, `opacity = 1`, the beacon or the
siren pods hidden) at the group's world transform, and hides the live shell. The app keeps no
clone, as the racer's port already didn't: the kit has one group per guest and nothing else needs
it until the reset or a new car, so the wreck is drawn by the live group. Shared now in
`Game/GuestWreck.swift`: `GuestWreck` (the racer's `RaceWreck`, `GarbageWreck` for the garbage
truck and the plow, `FireWreck`) carries `draw`, the clone's state this frame, and
`GuestWreckPainter` poses the owner's group from it after the owner's own pose: the pose, the
shell shown, the hidden parts hidden, the outlines off, the scorch (`tint`/`toward`) and the
vanish's fade on every draw. `CrashWire.drawGuestWrecks` writes each `draw` off the wreckage's
stand-in (`guestWreckDraw`, Game/GuestTape.swift) after the traffic **and after every replay
step**, whose `wreckage.seek` hides a `hideBefore` stand-in before the impact: a hidden `draw`
hands the group back to its owner, so the replay shows the live guest the tape recorded until t0
and the clone from then on, as the web's two objects do. The wreck is cleared at
`.wreckageClear` (the clone off the scene), when a crushed one finishes vanishing, and when the
owner brings a new car on (the one place the app's single group differs from the web's two: a
crush wreck still fading when the next truck appears is dropped).

**The tape.** Each owner (`TapedGuest`: `Race`, `Garbage`, `Fire`, `SnowDay` for the plow) hands
over its `wearSkin` root and `GuestTapePart`s, its pose state as nodes: the group's position and
quaternion, the shell's visibility, the wheels' steer (a one-axis turn, read back as an angle off
the blend), and per owner the lid's hinge and beacon, the ladder's two joints and the pods, the
plow's beacon. The cruisers are taped the same way from `Police`'s state (drawn in the traffic's
pools while worn, which the tape already had; by their own shell once let loose). `CrashWire`
wraps them as `GuestTapeNode`s and hands the tape the taxi's tree plus each root in
`traffic.drawnRoots` order, asked every sample, so a guest dressed mid-run is taped from its first
frame. The replay writes the owners' state, their `pose()` draws it, `Tape.restore` puts the live
frame back. `SnowDay` keeps the plow shell's visibility as its own state (`shellShown`) for this;
`Plow.beaconVisible` is settable. The robo-taxis are taped the same way
(`RoboTaxi.tapeParts`: the shell, the wheels, the door).

| What | Decision | How proven |
|---|---|---|
| The garbage truck's, fire engine's and plow's wrecks | Ported (drawn by the live group, as the racer's) | `tools/crashtrace/guestwreck.mjs` (below); sheet row 1 |
| The guests on the replay's tape | Ported (the racer, the three trucks, the cruisers' loose shells) | crashtrace `guestwreck`; sheet row 2 |
| The ambient cars, trucks and police cars on the tape | Already taped (the traffic's pools) | crashtrace `replay` (unchanged) |
| The robo-taxis | Ported with game/robotaxi.js | streettrace `robotaxi` (the wreck's pose); the tape itself has no trace |

**Motion.** `node tools/crashtrace.mjs guestwreck`, `tools/crashtrace/build.sh GuestWreck`: the
tape handed a live roots set (the taxi's group, then a guest truck's group added at frame 40 as
`wearSkin` does), the guest driven by a scripted skin (pose, steer, a blinking beacon), the wreck at
frame 150 as `onImpact` does it (the taxi to the wreckage; the owner's `wreck()` clone, the live
shell hidden; the clone to the wreckage with `hideBefore` and a truck's footprint; `arm`; the forced
sample), the beat to 170, then the three cuts on uneven wall steps and the hand-back. The Swift
side runs the owners' `GuestTapePart`s through `GuestTapeNode`, and `guestWreckDraw` after every
step. Each sample: the guest's group, shell, a wheel and the beacon as the tape posed them, the
clone's pose and visibility, and the clone's two paints (on the app, what the renderer makes of
the draw: `lerp(base * tint, toward.rgb, toward.a)`). **317 samples, 20376 numbers: state 8.9e-16,
buffers 4.8e-8.** Every other crashtrace module unchanged.

**Looks.** `shots/guest-wrecks.jpg`, app only (`tools/macstill`): the web has no hook to wreck the
taxi into a chosen guest (`__taxi.wreck()` takes the nearest car, and leaves the taxi where its
lane put it). Row 1: the wrecks at the end beat, `-play arcade -vignette 0 -tutorial 0` with
`-garbage soon -crash 4 -crashguest garbage -steps 600 -close 14`, `-fire soon -crash 9
-crashguest fire -steps 900 -close 16`, `-snow 0.6 -plow 1 -crash 4 -crashguest plow -steps 600
-close 16`. Row 2: the replay's first cut, `-viaframe 1 -steps 3000 -replayat "0,-0.12"` (the
engine driving in, siren lit) and `"0,0.05"` (its wreck has taken over), and the racer's approach
(`-play story -race 1 -crash 7 -crashguest race`), which before this was a frozen hidden group.
`tools/macstill` gained `-viaframe 1` (its `-steps` through `Game.frame`, the run flow and the
replay, as the app's are) and `-replayat "cut,u"` (stop on that cut at `u` sim seconds from the
impact, negative before).

## The effects' own shaders (`native-shaders`)

The looks the web draws with a shader of their own, each ported from its node or GLSL twin into the
uber shader (`Render/Shaders.metal`). No new pipeline: each rides a pipeline it already had (the
transparent or the additive one, `vs_shadow` for the sway), behind one of the three DrawU flag bits
left (`ShaderFX` in Render/Kit.swift, where the game modules can set them from the Mac traces):

- **`EFFECT`** (bit 29, kind in `tuneA.x`, uniforms in the node's `params`). The fragment returns
  early for the additive kinds, written raw as the web's `display` twins are (no grade, no haze):
  - *the L train's beams* (geometry/lights.js `coneNodes`): along = local x / CONE_LEN, the
    facing term off the view-space normal, `uColor` headlightBeam and `uStrength` from `setBeams`
    (the train's own position, as main.js passes it, not the taxi's);
  - *the helicopter's beam, pool and shade* (game/policeheli.js NODES, the soft look): the beam's
    along is the cone's local x, the discs' radius `length(local.xy)`. The beam is scaled
    (length, R, R), so the effect kinds take the normal through `M · n / s²` (three's
    `normalMatrix`); with the plain model matrix the facing term doubled and the beam drew twice
    as bright as the web's;
  - *the manhole steam* (game/manholesteam.js `steamNodes`): the twelve-puff fbm column on its
    fixed quad, the plume coordinate from the vertex index (six a vent) and the wind's winding,
    each vent's seed and kick in `params` (three vents in this city; more would need a buffer,
    and `ManholeSteam.pose` says so), and the Lambert modifiers on base, alpha and emissive.
- **`LFADE`** (bit 30): the deck, the bents and the cars dither out over the board's pins
  (game/gpultrain.js `fadeNodesOn`): eight slots, the coast band, the WebGPU Bayer with rows
  counted down the screen, a discard before the alpha test. Set at load on the draws by name;
  the sun's map has no discard, as on the web. `Game.ltrainFadePoints()` is main.js's list (the
  visible pins and drop-offs); the bank job's cut hands over its own.
- **`SWAY`** (bit 31): game/treesway.js `nodes()` in `vs_main` and `vs_shadow`, over the city's
  `props` and `canopy-fuzz` draws. Each vertex's trunk (`aEntry.xy`) is baked as runs in the
  kit's header (`treeSway`, tools/kit.mjs: 101 and 34 runs over 33 177 and 6 426 vertices),
  expanded to a float2 buffer at load (`[[buffer(13)]]`). The flag is set **only while a slot
  rings** (`TreeSway.live() > 0`), so an idle frame runs those vertices exactly as before.
  The holiday bulbs (`holiday-bulbs-0`, `-1`) carry it too, per **instance**: on an instanced
  draw the shader bends the world position after the instance, by `anchors[iid]`. The kit has the
  bulbs' matrices but not their trunks, so those come from Data/ambient.json `holidaysway`
  (tools/ambientstate/holidaysway.mjs), checked against the kit's first bulb at load. The fir's
  star is moved on the CPU (`TreeSway.offsetAt`, Game/SnowDay.swift), and the fir itself is put
  into `Foliage` at the holidays (`holidaysway.fir`: the dry bake has the statue there).

Three smaller things came with it:

- **Vertex alpha** (DrawU 32768, `valpha` at buffer 10): a colour baked with itemSize 4 now gives
  the kit its fourth component (`tools/rrsc.mjs`, `alpha`), applied where the material has
  `vertexColors`, as three does. That is the race rival's underglow (now `materialColor` and
  `materialOpacity`, for a mesh the bake caught at 0 and mid-kick) and also **the clouds' rim
  fade** (geometry/cloud.js bakes it per vertex), which had been drawing hard-edged.
- **The windscreen's starburst** (game/windshield.js `makeFlash`): the bake holds it as standing
  city parked at zero scale, so tools/kit.mjs now dumps it into the kit too (`KIT_TOO`), and
  `CrashWire` poses it from `Windshield.flash` (position, scale, `materialOpacity`).
- **Transparent casters**, decided per kit: the blast's shards and tyres cast (blast.js: the
  shadow is half of what sells the bounce), and so do the boats' hulls and wheelhouses
  (boats.js `castShadow`, their materials transparent only for the coast fade). Everything else
  transparent stays out, as before.

**Proof**: web | app stills (`tools/macstill`, which now reads `-ltrain " x,z"` (train parked at
cruise there), `-lfade " x,z"` (one more fade point), `-steamtime <s>` and `-swaykick
"x,z,dx,dz,strength,age"`; a value starting with a minus needs the leading space):
`shots/shaders-ltrain.jpg` (beams in the rain, the deck dithering over a point),
`shaders-heli.jpg`, `shaders-steam.jpg` (vent at 12.56, 26.54, clock 40), `shaders-sway.jpg` (web
top, app below; unkicked left, kicked right), `shaders-clouds.jpg` (web top), `shaders-flash.jpg`
(app, four frames of a crash: the starburst fading over the windscreen). The underglow has no
still: `?race=soon` did not bring a racer within a minute of headless play. Traces at zero:
ambient (all 19), world, story (all 34).

**Cost** (simulator, median GPU ms, a sanity check only): arcade 0.23 before, 0.21 after; story
with the helicopter up in the rain 0.240 before, 0.244 after. On the phone, two things to watch:
the **sway**, one more branch and a four-slot loop per vertex over 40k vertices in two passes, but
only on frames a tree is ringing; and the **steam**, twelve noise lookups per fragment over three
quads, the most expensive fragment of this slice per pixel, at a few thousand pixels a vent.

## The startup screen (`native-splash`)

The app opens the way the web does: ROCKET RIDES standing in the black while the game loads, a load
bar under it, then the taxi slamming down through the word, two bounces, a burnout, Loco Mode and
off the right of the frame, and a fade to the title. A tap skips to a quick fade (during the load
it asks for one as soon as the game is up); Reduce Motion (or `-reducedmotion 1`) is the quick fade
alone. The splash's sounds play under the effects slider and not at all when muted.

**Why there was a black screen.** Tyler's TestFlight report (a cold launch showed nothing, with no
load bar) had one cause: `GameView.init` built the `Renderer` (the city and kit read, every
pipeline compiled) and the `Game` synchronously on the main thread, inside SwiftUI's first layout,
so nothing presented until all of it was done, and `HUDModel.loadProgress` was never driven by
anything outside `-uipreview`. The launch screen was `UILaunchScreen: {}`, the system background.
Now (boot.js's order):

1. `RocketRidesApp.init` calls `SplashDirector.launch()` (`UI/SplashHost.swift`) before the first
   body: it reads `Data/splash.json` (the word, 0.4 MB), builds the splash's own pipelines
   (`Render/SplashRenderer.swift`, `Render/Splash.metal`) and puts the HUD on `.splash`, so the
   first layout already holds the splash's Metal view and its first tick draws the word. The launch
   screen before it is the same black (`UILaunchScreen.UIColorName` = `SplashVoid`).
2. `GameView` loads off the main thread (`GameView.build`): `Renderer.init` reports `("city", 1)`
   and `("compile", f)` through its new `progress` hook, the game build reports `game`/`traffic`,
   and those drive the bar (`LoadBar`'s shares and captions; the creep before the city is read is
   loadbar.js's). The splash's own scene (`Data/splashscene.json`) is read there too.
3. On the main thread: the launch arguments' last steps, `GameUI.attach` (which holds the title,
   `titleHeld`, while the splash covers), three warm frames of the game under the word
   (`WARM_FRAMES`), then the drop. The title goes up as the splash's fade starts, under it; the
   game's own frame is not drawn under the opaque splash once warm.

`-still` stays synchronous, so the stills tools are untouched; `-play`, `-steps`, `-still`,
`-uipreview`, `-frozen` and `-splash off` launch without the splash.

**What is ported, and how it is proved.**

- `Game/Splash.swift` is splash.js's timeline and its new `createSplashSim` (the drop pulled out of
  `createSplash` into a sim with no WebGL in it, so it can be traced): `splashPose`, the touchdowns,
  the burnout, the launch, `exitTime`, the hit-stop, the shake, every burst and every sound.
  `Game/SplashLogo.swift` is splashlogo.js's debris. `Render/SplashPlayer.swift` (beside the renderer it drives, so the trace tools that compile `Game/*.swift` stay renderer-free) runs them and turns
  them into a frame. The effects are the game's own pools (`Dust`, `Sparks`, `Flames`, `LocoFlame`,
  `Blast`, `SkidMarks`) at the splash's seeds.
- The letters are **baked**, not re-derived (`node tools/splashbake.mjs`): the web cuts each glyph
  and triangulates it with three's earcut, and the bake is `buildLogo(0)` (each letter's uncut slab
  and its pieces' as float32, hulls, homes and turns as doubles), with the taxi and the pools' meshes as a kit-style node tree and the
  constants and palette the splash reads from other modules.
- **The shop part** the taxi comes down wearing (`splashPartPose` in `Game/Splash.swift`, moved by
  `SplashPartWorn` in `Render/SplashRenderer.swift`): the splash runs before the kit is read, so every
  part is in `splashscene.json`, each fitted once by the web's own `setParts` with its bent tubes put
  back straight. Only the worn part's buffers are built. Corners are deduplicated under a 16-bit index
  (`Geo.index`), which is what keeps the file at 3.1 MB; without it the parts took it to 10.5 MB.
- The trace: `node tools/splashtrace.mjs`, then `native/RocketRides/tools/splashtrace/build.sh &&
  (cd native/RocketRides && build/splash/splashtrace)`, then `node tools/splashtrace.mjs --diff`.
  Three cases (a phone, a square frame, a phone with a hitch frame every 37), fixed 1/60 from
  `WAIT_START` to past the fade: the clock, hit-stop, shake and its jitters, the pose, every
  debris piece (position, turn, velocity, spin, flags), how the shop part hangs, the sounds asked for, and every third frame
  the pools as three holds them. **Worst difference: 1.8e-15 in state, 1.2e-16 in the buffers**, and
  3e-8 on a debris piece as it settles flat (`DEBRIS_TOL` says why).
  Two things had to be right for that: Math.random seeded after the scene is built (three draws
  every object's uuid off it, and the rubber jitters off it), and the debris's axis-angle and
  lay-flat slerp on `jsSin`/`jsCos`/`jsAtan2` (libm's last bit there, through the slerp's
  `1 - cos²`, came out as 3e-9 in where a settled piece lies).
- The look: `shots/splash.jpg`, the web (`?splashat=<t>`, WebGL on the Mac's GPU, 852×393 at dpr 2)
  beside the app (`tools/macstill/build.sh && build/macstill/still -splash <t> -still x.png`) at
  the word (1.05), the hit (1.62), the landing (1.8), the burnout (3.0) and the exit (3.5). Mean
  |web − app| over the frame: 0.04, 0.32, 0.36, 0.35, 0.31 /255; over the lit pixels alone (the
  frame is mostly black): 1.1, 3.1, 3.8, 3.8, 3.3 /255, nearly all of it on the taxi's paint.

**LOOKs and what is left.**

- The taxi's gloss (util/geo.js) is its diffuse darkening and its glint and sheen lobes off the
  flat normal: no bulge, flake, coat, flop or reflection. That is the yellow difference on the sheet.
  The game's full paint is `Render/Paint.h` now ([below](#the-paint-the-rim-line-and-the-glass-native-gloss));
  the splash would need its file to carry the bulge's shape to share it.
- The sounds are an AVAudioPlayer each (the game's SfxEngine is being built behind the splash), so
  a take whose gain under the master is over 1 plays at 1. The web plays its sounds only when its
  AudioContext is running, which a browser allows only after a gesture; the app always can.
- The fade is the splash view's alpha on UIKit's ease-in over real time (the web's CSS
  transition); the finish is on the timeline's clock, as the web's.
- Default path only: `?splashlogo`, `?splashwait`, `?splashburnout`, `?splashcam`, `?splashroad`,
  `?splashangle`, `?splashsign` and `?splashsound` `=classic` are not ported.
- The roof sign's pop (`SIGN_POP_AT`) is `RoofSign` stepped by `SplashPlayer` on the sim's clock and
  written onto the bake's `roofSign` > pop nodes by `SplashRenderer`. Its pulse is not: the splash
  draws the lens at the bake's glow.

### Reading a cold launch

Every launch logs `[launch]` lines, timed from the process's own start (the kernel's
`p_starttime`, so dyld and the Swift runtime count): `app init`, `splash ready` (the word's data
and pipelines), `load start`, `word up` (the first splash frame done on the GPU), `city read`,
`pipelines compiled`, `game ready`, `drop`, `fade` and `title`. They go through `NSLog`, so on a
phone they are in the unified log (Console.app filtered on `[launch]`, or `idevicesyslog | grep
'\[launch\]'`), and in the simulator on `simctl launch --console-pty`. `word up` is the number
that says whether anything is on screen; `pipelines compiled` minus `city read` is the Metal
compile, which is what a true cold start pays (the shader cache empty after an install or a
reboot). Measured in the simulator, Release: first launch after install word up 1.86 s,
pipelines compiled 23.4 s (the simulator's cold compile), game ready 24.7 s; second launch word up
1.46 s, pipelines 1.64 s, game ready 3.0 s, title 7.9 s.

**The compile runs several pipelines at a time** (`Renderer.compile`), one lane per active core. One after
another it was 9.8 s of a 10.9 s first launch on a 16 Pro, and 0.04 s on the second, when iOS has them cached.
Not yet timed side by side on a phone: `[launch] N pipelines, L at a time, in S s` is the line to read, and
`-compilers <n>` sets the lanes (1 is the old way), each on a fresh install. The 2017 Apple TV (`lite`) and a
harvest stay at one: that compiler runs out of memory on a single pipeline, and the archive's counts are not
locked. The keys are deduplicated first, so no two lanes build the same one, and an error in any lane still
fails the load.

## The credit egg (`native-creditegg`)

The pixel Claude after his name on the Credits page is a button, as on the web (game/creditegg.js):
tap him and a pixel taxi pulls up, he hops in through the front window, it shudders as the Loco
flame lights and boosts off the right of the screen, and he pops back into his spot 0.7 s later.

- **`UI/CreditEgg.swift`** is the part with no view: the four grids and their palette colours
  character for character, the timings (650 / 420 / 380 / 520 / 700 ms, the 260 ms pop), the
  placement measured off the mark's box at the tap, and `pose(at: ms)`. The web's run is setTimeouts
  that start Web Animations with `fill: forwards`, each one overriding the last; here it is one
  function of the time since the tap that evaluates whichever animation the web would have running,
  with the effect easing over the whole iteration and linear keyframes between (`Keyframes.whole`).
  The flame's CSS flicker (`120ms steps(2)`, scaleX 1 then 1.25 about its right edge) runs from the
  tap, as the CSS animation starts with the layer.
- **`UI/CreditEggView.swift`**: `ClaudeMark` (the sprite, 8 after the name with 6 points of slop
  round it, outside the text's shadow as the SVG is on the web), `CreditEggLayer` (the taxi, flame
  and rider over the whole title screen, clipped, no hits), and `CreditEggRun`, the clock. Grids
  draw as one `Canvas` path a colour at 2 points a cell. Leaving Credits mid-run cancels it.
- **The sound** is `SplashSound` at the tap: the Loco launch as the flame lights, the activate's
  roar as it boosts, the roar faded over 0.4 s as it leaves, closed 0.8 s after he is back. It is
  nil when muted or with the effects slider at zero, and plays at the mix's gain times the slider
  squared, as the splash does. Leaving the page mid-run fades whatever is playing over 50 ms (the
  web closes its context, which is a cut).
- **Reduce Motion** (or `-reducedmotion 1`): the tap does nothing, as `stillPlease()` on the web.

**The proof.** The timeline is computed (easings, keyframe offsets), so it is traced:
`NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/eggtrace.mjs --trace native/RocketRides/build/egg/egg-web.json`
taps the mark in Chrome in the simulator's 874×402 frame with the egg on a clock of its own (its
timers queued and run in order, every Web Animation paused at `T − its start`, so the browser
interpolates), and records the taxi, flame, rider and Claude every 10 ms from 0 to 2950 plus either
side of each boundary; `sh native/RocketRides/tools/eggtrace/build.sh` builds the Swift side, which
reads the web's mark box and screen width and writes the same samples; `node tools/eggtrace.mjs
--diff` compares them. **308 samples, every visibility flag the same, worst difference 0.0021
points** (the web's computed matrix printed to six figures). `shots/credit-egg.jpg` is the web
(`--shots 0,400,900,1200,1700`) beside the app (`-uipreview credits -uibg black -eggat <ms>`) at
rest, arriving, the hop, the rev and the boost, both on black: the sprite lands within ⅓ point
of the web's (204.3, 344.3 against 203.9, 344.3; the web snaps its box to a pixel), mean |web −
app| 2.7–3.4 /255 over the crop, most of it the text's antialiasing.

LOOKs: none in the motion. The sound has the splash's own (an AVAudioPlayer per take, so a gain
over 1 plays at 1). A tap during the 260 ms pop restarts the run, where the web would leave the
pop running under the new hop.

## The map in the hand (`native-pan`)

The web's default player (a landscape phone, Joystick mode) can drag the map, and the camera finds
its own way back. The app now does the same, from the same code.

- **`Game/MapPan.swift`** holds two web pieces. `DragPan` is game/camera.js `attachDragPan`: one
  finger pans past the 8 px `PAN_SLOP`, clamped per axis (`PAN_LIMIT_*`, the half spans here, since
  the app's city has no harbor and no west edge), and the finger's touch stops a glide.
  `MapCamera` is main.js's glue round it:
  - `cameraTakenOver` and `releaseCameraToPlayer`, which also releases the tutorial's framing.
  - The idle return and the canvas listeners behind it (`fingersOnMap`, `CAMERA_RETURN_IDLE`).
  - `panToTaxi`, `lookAtMark`, `rideHomeAfterPick` and `lookAtTalker` (with `tipLook`).
  - The camera list from `updateCameraReturn` down: Loco's follow (which ignores a drag, and whose
    press hands the camera back), the momentum chase, free driving's follow, the tutorial, the
    opening follow, the glide. The Loco punch comes after it.
  - The rungs above Loco's follow (the title's slide and the backstory's shot, the vignette, the
    ending, the story's shots) stay in
    `Game.updateCamera` as `upper`, so the list keeps the web's order.

  This replaced a simplified chain that had only free driving's follow (with a `v / 20` gain): Loco's
  3.2 chase while the gas is held, the momentum tail and the punch are all new. No UIKit. `Game`
  keeps `cameraTakenOver` as a property over `mapCamera.takenOver` for the story's race peek. The
  taxi's flash now steps after the camera (L10230 follows the list on the web), so a ride home
  lights the car on the frame it lands.
- **Who gets a touch.** The stick and the pedals are `ControlsRecognizer`'s, as they are elements
  over the canvas on the web. `GameView` (App.swift) skips any touch the recognizer `owns`. Every
  other touch is the city's:
  - A fare pointer on the frame's edge (`FarePointers.hit`: the box `inset: -8px`, turned with the
    arrow) is a press on the arrow. It dips while held (`HUDModel.heldPointer`, published on the
    press and the release only) and rides the camera to the mark (`lookAtMark`) if it lifts within
    `TAP_SLOP`.
  - A talker's tag is the racer's (always) or the depot line's (only while it waits at the edge),
    with a `-12px` pad. See below.
  - Anything else goes to `MapCamera`'s listeners in main.js's order: the drag pan, the picker's
    tap test, the camera return. A lift that did not slide and did not drag picks
    (`Game.tap`: riders, packages, the three buildings, the taxi's horn, the racer). The tutorial
    takes the tap as before. Nothing is published per move.
  - `isPrimary` is kept: a finger that lands while another is down anywhere (a thumb on the stick
    or the gas) is a second touch. It never pans, as on the web, and it is not taken as an arrow's
    or a tag's press either. A second-finger tap on the map still picks, because the web's `click`
    path picks it.
  - `panned` survives the lift's own tap and is cleared right after it (`settle()`, the web's
    `setTimeout(0)`), so a drag from minutes ago cannot swallow a later tap.
- **Fare pointers** now follow farepointers.js `update(aboard, gameOver ? [] : waiting)`. While a
  rider is aboard, the drop-off arrow is the only one, and there are no rider pins once the run is
  over. The app had been drawing both. Pointers are aimed at y = 0.1 and carry the mark's ground
  point for the tap.
- **The edge pie** (farepointers.js, #982). A waiting rider out of frame keeps their own crystal,
  slid to the frame edge (30pt from the glass, 64 at the top: `FarePointers.band`; stepped in round the camera cutout, `clearCutout`) by `FareMarker.setShift` (screen offset turned into world through
  `Camera.basis()`, lifted toward the eye by `edgePieLift`, scaled to 32pt across). `FarePointers.edgePie`
  does the arithmetic, `GameBridge` applies it each frame and zeroes any crystal it did not slide,
  and `FarePointer.edge` is the pad a tap lands on. No arrow is drawn beside it (`bare`) but for the
  bank's rider, who has no icon: theirs stands where the icon would. `-edgearrow classic` brings the arrows and the 72pt band back.
  Pies are clamped first and spread along the band (`FarePointers.spreadAlongBand`, 48pt) before
  any is placed, so two riders in the same direction do not stack.
- **Talkers' tags** (main.js `onEdgeTap`, `lookAtTalker`). The depot line's tag at the edge rides
  the camera to the garage and tops up the line (`ShellWire.depotEdgeTap`). The racer's tag at the
  edge chases the racer while it offers, and the first tap asks (`StoryWire.raceEdgeTapped`).
  Otherwise a press on the racer's tag is `raceTalkRoot`'s `pointerup`: it readies at the line, or
  takes the race on (`raceTalkTapped`). Whether a tag is at the edge is decided from the frame the
  UI draws, because `SpeechModel`'s own host has no safe area.
- **No pinch.** The web has no pinch zoom (the iOS shell turns the page's off, and `attachDragPan`
  only steps aside for a second finger). The wheel zoom and the WASD pan are
  `attachCameraControls`, a desktop debug tool.
- **Proof**: `tools/pantrace.mjs` against `native/RocketRides/tools/pantrace` (the commands are in
  their headers). The web side is the real `attachDragPan`, `createCityCamera`, `createBoost` and
  `popHighlight`, under main.js's glue written out line for line, with scripted pointer events
  dispatched into a stand-in canvas in main.js's listener order. Its `setTimeout` is the page's
  task queue. The Swift side runs the same scripts through `MapPan.swift`. The taxi is a kinematic
  stand-in on both sides. Five scenarios:
  - `drag`: Loco held through a drag, a fresh press handing the camera back, a held finger holding
    the return, a sub-slop smear as a tap.
  - `second`: a second touch that never pans, and any pointer's release ending the drag.
  - `arrow`: a look-out, its pick, the peek and the ride home; a look-out left alone; a drag
    mid-ride dropping the flash.
  - `talker`: the hold while the tag is up, and a touch ending it.
  - `staged`: off free driving, the punch, a drift's carry, the opening follow under a drag, the
    run over, the reset.

  Every frame records the camera target, zoom, punch, `cameraTakenOver`, the idle clock, the
  fingers, the glide, `panned` and the flash. **4320 lines, worst 8.5e-14 (a chase's x), no
  divergence.**
- **In the app**: checked in the simulator with real drags (the iOS Simulator tool): the map pans,
  1.5 s later the camera rides home and the taxi flashes; a tap on a rider's edge pin rides out to
  them and back. `shots/drag-pan.jpg`: the follow, a `-drag`, the ride home and the landing's
  flash (`-play arcade -vignette 0 -tutorial 0 -drag "697,201,437,311,1,0.5" -steps 150 / 196 / 207`).

### The survey: every default-on input on the web, and the app

The web's default player is a landscape phone in Joystick mode, not in debug or shot mode.

| Input (web) | App |
|---|---|
| The stick (joystick.js), the pedals and their slide (main.js L7195, pedalzones.js) | Had them (`UI/ControlsView.swift`). The interim half-screen stick and pedals under them are gone. |
| Drag to pan (camera.js `attachDragPan`, main.js L2495), the idle return (L5265) | **Ported** (above) |
| Tap a rider, a drop-off, a package, a building; refuse a second rider (pick.js, main.js L4909-5022) | Had them, but only for a touch that came down on a rider or a package, or on the left half for a building. **Every map tap now picks.** |
| Horn: tap the taxi (L4946) | Was unreachable (a left-half touch asked for buildings only, a right-half touch was a pedal). **Now reachable.** |
| The racer: tap the car to ask, take it on, ready (L4922, L4966) | Was unreachable the same way. **Now reachable.** |
| The racer's tag tapped (`raceTalkRoot` pointerup, L3624) | **Ported** for the tag. Not for the card: SwiftUI lays the docked card out by alignment, so its frame is not known to the touch layer. The car itself answers the same taps. |
| A talker's edge tag (`onEdgeTap` → `lookAtTalker`: the depot line L1887, the racer L3612) | **Ported** |
| Fare pointer tap → `lookAtMark` (farepointers.js, L5449), `rideHomeAfterPick` (L5014) | **Ported**, with the press dip |
| The taxi's flash on the rides home | **Ported** |
| Replay skip, vignette skip, a repair visit skipped, the tutorial's tap | Had them |
| Pause, the pause menu, Settings (Sound is the mute), the hidden rows (five taps on the heading) | Had them |
| Title (Story, Arcade, Scores, Settings, Credits), backstory, day card, robber line, New Move card, iris skip, run end (skip, initials, OK, retry), the race's Yep/Nope | Had them |
| The splash's tap to skip (splash.js) | **Ported** (UI/SplashHost.swift): a tap during the load asks for the quick fade once the game is up, after it is the quick fade |
| The Claude credit egg (creditegg.js, on the Credits page) | **Ported** ([The credit egg](#the-credit-egg-native-creditegg)) |
| Keyboard (WASD/arrows, Space/B/F pedals, M mute, Esc/P pause, the cards' keys) | Left: a desktop's input. No hardware keyboard on the phone |
| Gamepad (gamepad.js) | Left: live only with a pad connected; a `GCController` port is its own slice |
| Audio unlock on the first gesture, contextmenu and `touchstart` guards | Not applicable (AVAudio, UIKit) |
| The map shaped by hand | **Ported** ([The map shaped by hand](#the-map-shaped-by-hand-port-of-1185)) |
| Off by default on the web, so not ported: rider chips (`?chips=on`), the taxi finder (`?taxifinder=classic`), swipe steering, the route-band drag and its double-tap (`?drag=on`), the street tap (a no-op in Joystick mode), the bank job's skip, the lock beat. There are no long-presses on the default path. | — |

## TestFlight

The native app is built for TestFlight by Xcode Cloud, from `main`, under the App Store's own id,
**`com.twanlass.rocketrides`**: the same app record as the web shell (`ios/`), so the same testers,
the same icon and the same Game Center leaderboard. The web shell stays buildable and keeps its own
workflow; nothing in `ios/` changed.

**Why a clean clone builds.** Xcode Cloud clones the repo and runs `xcodebuild` on the project it
was pointed at, so everything the build reads has to be in git:

| Input | How it gets there |
|---|---|
| `RocketRides.xcodeproj` | **Committed.** XcodeGen output, so Xcode Cloud never runs XcodeGen: regenerate (`xcodegen generate`) and commit it with any change to `project.yml` or the file list. The scheme is shared (`xcshareddata/`). |
| `Data/` (`city.bin`, `kit.bin` and the JSON) | **Committed.** The bakes drive the web game in headless Chromium with WebGL, which an Xcode Cloud image cannot be relied on to run. About 61 MB on disk and 7 MB compressed, which is what a re-bake costs the repository. Commit a re-bake with the change it belongs to, so the data and the code that reads it never drift apart. |
| `Data/a10x.binarchive.tar.xz`, `Data/a10x.sums` | **Committed**, for the Apple TV's build only ([the first launch on the 2017 Apple TV](#the-first-launch-on-the-2017-apple-tv)). |
| `assets/audio/` | Already in git; bundled by reference as `audio/`. |
| The TestFlight identity | **The project's own**: `Config/Base.xcconfig` sets `com.twanlass.rocketrides`, Game Center on, *Rocket Rides*, 2.0. It has to be: Xcode links a new workflow to the app record whose id it reads from the project on the Mac, and with the development id as the default it offered to create a new app for `com.twanlass.rocketrides.native` (2026-12-16). Every build on the Mac passes `-xcconfig Config/Dev.xcconfig`, which outranks it, for the development id with Game Center off, so a local install never replaces the TestFlight app on a phone. A build from Xcode's own Run button has no such flag and installs the real id. |

**What differs in the TestFlight build:** the id `com.twanlass.rocketrides`, Game Center on
(`RocketRides/RocketRides.entitlements`), the display name *Rocket Rides*, and `MARKETING_VERSION`
**2.0**. The version keeps the native builds in a TestFlight version of their own: a submission of
the web shell's 1.0 can only select a 1.0 build, so a native build cannot go to App Review by
mistake. The build number is Xcode Cloud's (`CI_BUILD_NUMBER`, stamped over
`CURRENT_PROJECT_VERSION`, which stays `1`); it counts per product, so the two workflows never hand
out the same number. The icon is the App Store icon, copied from `ios/SimTaxi`.

**The scripts**, in `native/RocketRides/ci_scripts/` (Xcode Cloud only runs the ones beside the
project it builds; `ios/ci_scripts/` stays the web shell's):

- `ci_post_clone.sh` fails, by name, if any baked file or the audio folder is missing (or `kit.bin`
  is a Git LFS pointer). No Node, no bake, and no identity switch: the project's own is the App Store's.
- `ci_post_xcodebuild.sh` checks the archived `.app`: the id is `com.twanlass.rocketrides`, the baked
  files and `audio/` are inside, and Game Center is in the signature.

**Archiving the same thing on the Mac** (a check, not an upload): `xcodebuild archive` *without*
`Dev.xcconfig`, with `CODE_SIGNING_ALLOWED=NO`, then
`CI_ARCHIVE_PATH=<archive> ci_scripts/ci_post_xcodebuild.sh`. A signed
local archive needs Xcode signed in to the team (see [Game Center](#game-center)).

**Two workflows, one TestFlight app.** Both builds arrive as the same app on a tester's phone, and
TestFlight installs whichever build is newest. While the native app is the one being played, the web
shell's workflow should not upload on every push to `main` too (see the setup in the PR, and
[ios.md](ios.md#cloud-builds-xcode-cloud-to-testflight)).

### TestFlight on the Apple TV

The same app record and the same Xcode Cloud workflow as the phone's, with a second archive action
([Apple](https://developer.apple.com/documentation/xcode/creating-a-workflow-that-builds-your-app-for-distribution):
one archive action per platform). `ci_post_clone.sh` checks the packed pipelines when
`CI_PRODUCT_PLATFORM` is `tvOS`, and `ci_post_xcodebuild.sh` requires them in the archive.

**Once, in this order**, signed in as the Account Holder, an Admin or an App Manager:

1. **App Store Connect** ▸ Apps ▸ Rocket Rides ▸ **Add Platform** in the sidebar ▸ **tvOS** ▸ **Add**. Before
   the first TV build: an upload with no tvOS version on the record is refused. The new version starts
   at 1.0; set it to 2.0 under App Information ▸ Version, to match the build. TestFlight groups builds by
   their own version, so this should only matter at App Review.
2. **Xcode** ▸ Report navigator ▸ Cloud ▸ the native workflow ▸ **Edit Workflow** ▸ Actions ▸ **+** ▸ **Archive**:
   platform **tvOS**, scheme **RocketRidesTV**, deployment preparation **TestFlight (Internal Testing Only)**.
   Then Post-Actions ▸ **+** ▸ **TestFlight Internal Testing**, for the tvOS archive, with your group. In
   Environment, choose the Xcode named in `Data/a10x.sums` if it is offered.
3. **The Apple TV** ▸ App Store ▸ **TestFlight**, signed in with the account that is in the internal group.
   Apple asks for tvOS 18 or later.

A platform with no build uploaded can be removed again. Once App Review has approved two platforms,
neither can.

**Known only after an upload:** Apple's processing of the layered icon and the Top Shelf pictures, the
signing of Game Center for the tvOS app, and whether the pipelines match (above). `GCSupportedGameControllers`
lists `ExtendedGamepad`, the profile the App Store badge goes by; a single Joy-Con has none, plays all
the same, and has no profile name of its own to list. `GCRequiresControllerUserInteraction` is for iOS
and visionOS, so it is not set.

## Waiting on the phone

From 2026-12-14 the slices are built and measured in the iOS Simulator only: the phone is away.
The simulator runs on the Mac's GPU, so its stills are good for parity and its timings mean nothing.
These are the checks that only the phone can answer, to run when it is back:

- GPU ms a frame and fps at each station, against the web build's on the same phone (`?perf`).
- Heat over a ten-minute run, and the thermal governor's steps: the `[quality]` lines in the console
  or `Documents/perf-<tag>.log` ([Quality](#quality-antialiasing-and-the-governor-native-quality)).
  Then Tyler decides whether the app's default moves to the web's (Regular: 1.7x at 30 fps).
- 120 Hz: does the frame pacing hold on ProMotion.
- Touch feel: taps on fares, the pedals, the Joystick-mode stick.
- Cold launch to first frame (the Metal compile the web pays at boot).

## Carried over (`native-carryover`, 2026-12-15)

The twelve web commits `websince.mjs --web-only` listed against the ledger, each read and decided.
None needed new Swift: the two gameplay changes were already ported, and everything else is the
WebGL/WebGPU renderer's own bookkeeping or a tool. Every row they touched now reads `f18cf74e`.

| Commit | Decision | How proven |
|---|---|---|
| 05e03db3 scatter (#923) | In: `Game/Scatter.swift`, the hoopers', skaters' and the rink's dodgers, wired in `Game.tick` after the watch (main.js L9421); the rink's with its figures (`Game/Rink.swift`, `Game/SnowDay.swift`). | `tools/peopletrace` (every third pass at the rink): 180 s, 83 runs and 47 dives, state within 1e-9 (max 7.8e-15), nodes within 1e-5 (max 7.9e-6) |
| 892053a0 Joystick and landscape by default (#936) | Already in: `Settings.swift` has `joystick: true` with `joystickPicked`, `driveButton: false`; the app is landscape-only (`project.yml`). The turn-your-phone sheet is for a browser, not applicable. | Read against `settings.js`/`cleanSettings` |
| 6942d3ad thermal governor (#931) | Already ported: `Platform/Governor.swift` (its row was already this commit); not wired until [`native-quality`](#quality-antialiasing-and-the-governor-native-quality) | `node tools/audiotrace.mjs --all`: the governor's 4437 lines the same, max difference 0 |
| f1b5b198 Regular steps below 1.7x (#924) | Already ported in `Governor.swift` (`LOW_CAP_FLOOR`), wired since `native-quality`; the rest is perf tooling (`?bot&steer=free`, `?matdetail=off`, `gpuWall`): not applicable | The same run (`lowCapSteps` and `LOW_CAP_FLOOR` are in the scripted cases) |
| c9b4912d edge fog early-out (#935) | Already in: `fogDisplay` in `Shaders.metal` branches on the same `fogged` test (`edgeFlags.z`) | Read |
| 8f0ba470 fitted movers' map (#932) | Web renderer only: the port draws one 4096 map for the city and the movers, no second map to fit | — |
| 1c8c554f movers' map every other frame (#930) | Web renderer only (same reason) | — |
| 6f629360 both maps in one lookup | Web renderer only (one map, one lookup already) | — |
| 039a9a74 people's shadow proxy (#934) | Web renderer only: a draw-count saving in the movers' map | — |
| 49b048b2 movers' shadows on a wet road (#940) | Web renderer only: a three `autoUpdate` bookkeeping bug between the mirror and the movers' map; the port's mirror reads the one map as drawn that frame | — |
| 2ef0e832 Edit mode Save (#920) | Not applicable for the ledger rows it was listed against (`baseTuning`, `blast.styleName`: the Save button). Its look changes (roofs, materials, flower beds) reach the port through the kit and `ProcMat.h` | — |
| f18cf74e names for the crash's meshes | Already in: made for the port; `Blast`, `Ejection`, `Windshield`, `TaxiDamageRig`, `CrashWire` bind these names from the kit | Read (no behaviour; the web's draw is unchanged) |

## The traffic count ramp (`native-ramp`)

**The city starts at 12 vehicles (taxi included) and gains one as each step of the difficulty curve
is earned, up to 22**, as the web does. Traced against the web to zero: three runs of the fare loop
under real traffic, 6604 lines, every car and the drawn car and truck meshes the same (worst
difference 0; the float32 buffers within 3.3e-16, which is the printing).

**What the web does** (main.js, `game/difficulty.js`, `sim/traffic.js` `setCarCount`):

- **Construction** (main.js L1507-1523): `createTraffic(..., carCount(0), carCount(Infinity), ...)`,
  so the run opens at the bottom of the curve and the instanced pools are sized for its top. The
  day's floor is set only after (L1586), so this is 12 and 22 on every day and in every Difficulty
  mode (`carsStart`/`carsEnd` are the same in all three; `?city=big`'s 16/30 is not ported).
- **Every frame** (L9461, `applyWorldPressure`, before the opening and the traffic step, after the
  pause, the New Move card and the replay have had their early returns):
  `traffic.setCarCount(carCount(fares.state.delivered))` and the patrols'
  `setCooldownRange(policeCooldown(delivered))`. `carCount` is `round(lerp(12, 22, d))`, where `d`
  is `floor + (1 - floor) * delivered / rampFares`, clamped (12 fares on Easy, 10 Regular, 7 Hard).
- **`setCarCount`** only ever grows, adds at most one car a call (so a jump arrives one car a
  frame), and spawns it off the traffic's own rng with `spawnCars` on a lane that is not closed and
  at least `SPAWN_CLEARANCE` from the taxi, with a truck chance of 0. Its count is `cars.length`,
  **police included**, so while a patrol cruiser is on the map the density waits for it (the trace
  shows it). A car added while police are out takes the police block's first slot and the cop in it
  moves to the end, so the block stays at the tail of `ambient`.
- **Arcade's shifts** use `fitCarCount` instead ([traffic.md](traffic.md#making-room-for-a-shift)): the
  ordinary cars alone, to `ShiftPlan.cars` whatever the deliveries, up or down one a call. A wreck's shell is drawn in its
  own slot here, so when one fills the hole its whole slot is copied (`copySlot`). simtrace's `pacing`
  scenario holds it to the web, cops, a robo-taxi and two wrecks out: no difference on runs 7 and 11.
  `-shiftplan classic` is `?shiftplan=classic`.
- **Play again** (`rerun`, L8797-8835): the patrols reset, `clearPolice`, `fares.reset`, then
  `trimToStart` drops every car the ramp added, and the ramp grows the fleet back from the new
  run's floor.

**The paths checked** (rule zero: the default path only). The **title backdrop**, the **opening**
and **free drive** (Joystick mode) all run `applyWorldPressure` as any other frame: with no
deliveries the count is `carCount(0)` at the planned day's floor, so on Story Monday (floor 0.4) the
title's city grows from 12 to 16 in its first four frames, and Saturday's (0.15) to 14. **Story**
sets the floor per day (`planDay`, `chooseMode`); **Arcade** has no day, floor 0. The driving mode
does not enter into it. `?cars=N` (which pins the count and skips the ramp) and `?d=` (the pin) are
off the default path and not ported.

**What was ported.** `Sim/TrafficFleet.swift` already had `setCarCount` and `trimToStart` (and
RunFlow already called `trimToStart` on Play again); nothing called `setCarCount` and `Game` built
24 cars. Now `Game.init` builds `Difficulty.carCount(0)` sized for `carCount(.infinity)` (before
`RunFlow` sets the floor, as on the web), and `Game.tick` calls `applyCarRamp(traffic, delivered:)`
(`Game/WorldPressure.swift`, its own file so the trace calls the game's line) and
`story?.applyPressure()` just before `opening?.update`. `applyPressure` (the patrols' cooldown range)
used to run only on a delivery and at a reset; it now runs every frame as the web's does, which
also gives a later day's floor to the first patrol's range before the first delivery.

**The check**: `tools/storytrace/core.mjs`'s `ramp-fri` (floor 0, 420 s: nine deliveries, 12 to 21
cars), `ramp-mon` (floor 0.4, 300 s: the jump to 16 at once, then four deliveries) and `ramp-hard`
(Hard, floor 0.15, Play again at 200 s, which trims back to 12 and regrows; one car added with a
cop in the block). A run of the fare loop under the real traffic model, the harness driving to the
oldest rider as `play` does, one patrol on the map, and a line every 10 frames and on every frame
the fleet changes or a fare event fires: the curve, the pools, every car (index, instance slot,
paint, model, lane, pose) and the `cars`/`trucks` meshes as the render pass wrote them. The Swift
twin is `coreRamp` in `tools/storytrace/CoreTrace.swift`.

```
node tools/storytrace.mjs ramp-fri --out web.jsonl
sh native/RocketRides/tools/storytrace/build.sh core -O
native/RocketRides/build/story/storytrace-core ramp-fri native.jsonl 296 7 10
node tools/storytrace.mjs --diff web.jsonl native.jsonl
```

| Scenario | Lines | Deliveries | Cars | Worst |
|---|---|---|---|---|
| `ramp-fri` | 2572 | 9 | 12 → 21 | 0 |
| `ramp-mon` | 1833 | 4 | 12 → 19 | 0 |
| `ramp-hard` | 2199 | 2 + 2 (Play again) | 12 → 17, 12 → 16 | 0 |

The meshes are taken right after `traffic.update`, before the patrol steps: a cop the patrol
enlists has no matrix until the next render pass, and three's buffer reads the identity there where
the port's array has nothing yet. That is a one-frame difference in an undrawn-yet slot, not the
ramp's.

## The paint, the rim line and the glass (`native-gloss`)

**Every glossy thing the web draws now draws with the web's paint**: the taxi, every car, truck,
box, bumper and wheel, the cop car and the cruiser, the plane, the boats, the L train, the
bridge's steel joints, the bank's dome and the buildings' glass curtain walls with their rooms.
`shots/gloss.jpg`: web (WebGPU on the Mac's GPU, `--adapter hardware`) | the app before | the app
after, at the four standing stations and four new close-ups.

| station | MAD before | MAD after |
|---|---|---|
| city | 0.97 | 0.71 |
| river | 1.75 | 1.22 |
| depot | 1.76 | 1.02 |
| pond | 1.70 | 1.59 |
| taxi-close | 2.44 | 2.20 |
| car-close | 2.71 | 1.42 |
| truck-close | 1.87 | 1.12 |
| cop-close | 0.92 | 0.19 |

Mean absolute difference over the whole frame, /255, both rendered by `tools/macstill` on the
Mac's GPU. The close-ups are `tools/stations.mjs`'s `CLOSE_STATIONS`, which cut the camera onto the
nearest instance of a named mesh (`--only taxi-close,…`; they are left out of a plain run). The
taxi close-up keeps most of its difference for a reason that is not the paint: the app draws a
yellow outline all the way round the taxi (the seen-through outline's rim, at the station's frozen
frame) where the web draws none, before and after alike.

**What is ported, line for line** (`Render/Paint.h`, its seams in `Shaders.metal`):

- `PaintNodeMaterial.setupDiffuseColor` → `paintDiffuse`: the finish table lookup, the bent
  normals (the bulge as a varying, carried by the instance and the view), the flop and the flip
  colour, the flake cells and their discs, the sheen tint. The instance colour stays off metal
  (finish 3), in `vs_main`, which is what gives the wheels their dark tyres back: the app was
  tinting every wheel the car's colour.
- `PaintLighting.direct` → `paintDirect`, once for the sun (its shadow in the light's colour; the
  cloud light is the diffuse's alone, as on the web) and once for every point light, added to
  the lit colour.
- `PaintLighting.finish` → `paintFinish`, `windowRoom`, `windowStreaks`: the paint's streaks, the
  march up the reflected ray through the city's roofs and the mirror toward the sky, the rooms
  behind the building glass, the window streaks. The roofs are Data/fares.json's height field (the
  same field the web's `setGlossCity` gets), packed a byte a cell against the ceiling into an R8
  texture by `Renderer.makeGlossCity`.
- The rim line (game/gpuframe.js) in `fs_composite`: the paint writes its `rimShare` to the share
  target's g (now `rg8Unorm`), and the composite steps toward the sun and up-screen across the
  frame's depth. `aoUniforms` computes the steps as the web's `end` does.

**The bake.** `tools/rrsc.mjs` exports each geometry's `aFinish` and `aPane`, each PaintNodeMaterial's
gloss shape (`centre`, `invHalf`, `amount`, `mirror`, `room`), and `look.gloss` (the finish tables
and the rest of `GLOSS_UNIFORMS`, as the frame has them, plus whether the rim is on). `city.bin`
and `kit.bin` are re-baked: the same draws, nodes and geometries, a few more bytes each. A file
with no `look.gloss` (an older bake) draws without the paint.

**Only the paint's draws pay.** Two function constants, `useGloss` (4) and `useRoom` (5): every
other pipeline compiles exactly as before. Cost, by `macstill -gputime 300` at the station's
1704x786 (`-gloss 0` against the default, interleaved, the Mac's GPU): the city +0.01 to +0.05 ms
on about 3 ms, the taxi close-up 0 to +0.4 ms (the paint is half the frame there); the run-to-run
spread on the Mac is as large as either. The phone's number waits for the heat-soak pass.

**Approximations.**

- The game's paint sky follows the day (`Daylight`'s `glossTop`/`glossHorizon`, as `setGlossSky`);
  a station's is the header's.
- A mesh the game rewrites (`DynamicGeometry`) carries no finish and reads as tyre, as a missing
  attribute does on the web; none of them is glossy today.
- The startup screen's taxi keeps its own partial gloss (`Splash.metal`): it is its own renderer,
  and its file does not carry the bulge's shape. `Paint.h` is what it would include.
- `tools/macstill -station <dir>` now renders the station's frozen frame alone, which is what these
  stills are (another session held the simulator).

## The car ghosts, the race's looks and the cops' rubber (`native-ghosts`)

**Every car the city hides behind a building is outlined, the street racer burns a plume and lays
a purple route band, and the burnout, the loser's skid and a sliding cruiser lay rubber**, as the
web does by default.

- **The ghost outlines** (`Game/CarGhosts.swift`, game/carghosts.js; main.js L3912, ticked at
  L9683 after the traffic, `want = !taxi.crashed && !taxi.staged`): the 18 nearest traffic cars
  inside `RADIUS` (insertion-sorted, the web's order), each traced into its model's mask and rim
  pools by copying this frame's matrices out of `traffic.buffers` (body, wheels, and the
  convertible's interior or the truck's box), the rim tinted from `carBodyGhost` by the car's
  colour and faded by the envelope and the radius band. The kit's `carGhost*`, `truckGhost*`,
  `convertibleGhost*` and `westfaliaGhost*` draws are dynamic: `Game.liveVehicles()` hands them
  their sets every frame. Before this the renderer drew their *baked* instances, so three masks
  stamped stencil at the bake's positions all run. A guest (the racer, the garbage truck, the
  fire engine, the plow) is a skin: its own `ghostMask`/`ghostRim` nodes are shown at the skin's
  alpha (`CarGhosts.pose`, every frame, which also overrides the guest-wreck painter's hand-back).
- **Approximated**: the worn patrol cruiser is drawn in the traffic pools in the app
  (`GameStory`'s `writeAmbient`), not as a skin group, so it is outlined from the car pool in
  `policeGhost` blue: the hull and its wheels, but not the siren housing. A robo-taxi is
  outlined at any distance, as on the web.
- **The racer's plume** (`GameFx.racerFlame`, a second `LocoFlame` named `racer-flame`, back
  `CAR_LEN / 2 + 0.05`; main.js L3026, L10285): on while the racer is racing above
  `RACER_FLAME_SPEED` (12.75).
- **The rival's route band** (`Game.rivalLine`, main.js L4482-4486, L10266-10269): a second
  `RouteLine` at `racerBody` and opacity 0.22, over the racer's own route while the race is on.
  The kit carries one `route-line` node, so `Game.pose` clones it (`kit.clone`) and points the
  clone at its own dynamic geometry with `KitNode.geometryKey` ("rival-line"), the one renderer
  change (`Renderer.gather` reads the key before the node's name). It stays out of the rain's
  mirror (main.js `rain.hideInMirror(rivalLine.mesh)`) for free: the mirror skips every draw on the
  band's shader (flag 131072), the clone included.
- **The rubber and the smoke** (`Game/StreetRubber.swift`, main.js `copRubber` L8324, `raceRubber`
  L8235, `raceBurnout` L8273), stepped by `StoryWire.streetFx` after the effects: a sliding
  cruiser (`copLaysRubber`) and the race's loser (the `skid` event to `decided`/`void`) lay a pair
  of marks every 0.42 units off their back wheels (`COP_REAR`, times `TAXI_SCALE` on the taxi);
  the burnout puffs dust off both rear wheels every 0.07 s, lays rear rubber every 0.3 s and
  squats and shivers the taxi (`joltPitch`, `joltRoll`). Only the sounds were wired before.
- **Proof**: `tools/storytrace.mjs --only race` carries all of it as a `glue` section beside the
  race (every ghost pool's instances and alphas, the racer's skin outline, the plume's state and
  pose, the rival band's uniforms and triangles, every skid, puff and rear stamp, the taxi's
  jolts): won 4.83e-15, lost 2.22e-16, declined 1.97e-15, void 7.11e-15, float32 within 1.41e-9.
  The core set records every cruiser's marks (`copLaid`) through the robbery and patrol
  scenarios (up to 3608 marks a run): every scenario exact to 5.68e-14.
- **Looks**: `shots/ghosts-race.jpg`. Top: an outline through a roof on the web (live, seed 71624)
  and in the app (`tools/macstill -play story -warmup 70 -steps 120`), not the same car: shot mode
  freezes after one tick, before the outlines' envelope has opened, so the web has no pose that
  shows one. Bottom, app only: the racer's plume and band (`-race 1 -raceyes 2.5 -viaframe 1`)
  and the burnout (`-raceyes 1.2 -raceburn 1`); the web has no shot for a race.

## Quality, antialiasing and the governor (`native-quality`)

**The Settings sheet's Quality and Antialiasing rows now change the rendering, and the thermal
governor steps every frame.** Until this the rows were saved and did nothing (the app drew at 60 fps
and the screen's full scale whatever they said), and `Platform/Governor.swift` was ported and traced
but referenced nowhere. What each option does is what the web's does
(`Render/RenderQuality.swift`, `App.swift`):

| Option | Cap (px per pt) | Frame rate | Sharpen (RCAS) | Main pass | Governor's floor |
|---|---|---|---|---|---|
| Ultra (iPhone) | 2 | 60 | off | as before | 1.75, on late frames or serious heat |
| Ultra, `-scale3x 1` | 3, never above the screen's own | 60 | off | as before | 2 |
| Regular | 1.7 (`RENDER_SCALE`) | 30 | 0.5 | as before | 1.7 × 0.75 = 1.28 |
| Antialiasing on | (either) | (either) | (either) | 4x MSAA, resolved on tile memory; no occlusion target, so no AO, bloom or CRT (main.js L449: `gpuAo` needs `!msaa`) | (either) |

**Ultra on an iPhone is 2x, not the screen's 3x** (Tyler, 2026-12-30, for heat). In the heat test on an
iPhone 16 Pro, 3x took 22 ms of GPU a frame against about 12 at 2x on the same warm phone, so it could
not hold 60 and kept the GPU busy all the time; the governor had play at 2x within a couple of minutes
regardless. A cap of 2 on the old floor of 2 would leave the governor nothing to do, so its floor is
1.75x: 23% fewer pixels, and still above Regular's 1.7. It has that one step only, on late frames or
serious heat. Fair does not take it, since a phone reaches fair within minutes and would then never be seen at 2x.
The web's Ultra, `-scale` and the Apple TV are as they were.

**The app's default is Ultra; the web's is Regular** (Tyler, 2026-12-16). Regular is 30 fps at
1.7x; the app shipped at 60 and the screen's scale. `Game/Settings.swift` keeps the web's default (tools/modestrace diffs it against
settings.js) and the app moves it from outside before the store is first read
(`RenderQuality.useAppDefaults`). Once per install (`simTaxi.nativeQuality`), a saved Quality other
than Ultra is moved onto it too: the settings object is saved whole on any change, so a stored
`regular` from before this build is the web's default written down by a volume slider, not a choice.

**Measured in the simulator, while Ultra was 3x** (iPhone 17 Pro, 874 × 402 pt at 3x; `[quality]` and the per-second
`[native] t=… fps … drawable` lines):

| Option | Drawable | fps | MSAA samples | Sharpen |
|---|---|---|---|---|
| Ultra (default) | 2622 × 1206 | 60 | 1 | 0 |
| Regular | 1486 × 683 | 29-30 | 1 | 0.5 (in the composite) |
| Ultra + Antialiasing | 2622 × 1206 | 60 | 4 | 0 |
| Regular + Antialiasing | 1486 × 683 | 30-31 | 4 | 0.5 (its own pass) |
| Regular, `-heat fair` | 1300 × 598 (ratio 1.488) | 30 | 1 | 0.5 |
| then Ultra from Settings, still fair | 2294 × 1055 (ratio 2.625) | 60 | 1 | 0 |

The last two rows are one run: the thermal floor stays across a Quality change (`reset()` clears
the frame-time step only), as on the web. `tools/macstill -quality <q> [-msaa 1]` draws the same
frames at the same sizes for a look without the simulator; RCAS moves 1.1/255 of the mean pixel at
Regular (max 63-77), the same with MSAA on its own pass.

**How it is wired.**

- **The drawable is `ratio` times the view's points**; the layer stays at the screen's scale and
  Core Animation stretches the drawable over it, as the compositor stretches a canvas whose buffer
  is under `devicePixelRatio`. `ratio` is the governor's (`setPixelRatio`), from
  `min(nativeScale, cap)`, where `cap` is the row's resolution or `-scale`'s pin.
- **The frame rate is the display link's** `preferredFrameRateRange`, at 60 or 30. The web skips
  rAF callbacks to reach 30; a display link can simply be asked, which paces evenly on any refresh.
- **The governor** steps from the link's timestamps before each draw, on live frames only (not
  paused, not over, not under the startup screen: main.js L9103), with `targetMs` at
  `1000 / min(60, frame-rate cap)`. `ThermalSource` feeds it the phone's state.
- **Live from Settings:** a Quality change moves the cap, resets the governor and resizes the
  drawable, and re-paces the link (main.js L722-731). Antialiasing is the next launch's, as the web's
  is (a context attribute there, every pipeline's sample count here); the row already says so.
- **The sharpen** is RCAS restated in MSL (`rcas` in Shaders.metal): in the composite where the
  occlusion target is on (game/gpuframe.js `finish`), its own pass on the way to the drawable where
  it is not (game/gpusharpen.js). It runs while the cap is under 2.
- **MSAA** puts every main-pass pipeline at 4 samples (`pipe(…, mirror:)`: the wet ground's mirror
  stays at 1, and so its pipelines are keyed apart) and the weather's in-pass layers with them; the
  colour and depth samples are memoryless on a device and resolve into the drawable (or into the
  sharpen's source).

**The `[quality]` line**, for the heat check: one whenever the cap, the ratio, the frame rate or
the drawable moves, on stdout and in `Documents/perf-<tag>.log`:

```
[quality] regular cap 1.70 ratio 1.488 fps 30 drawable 1300x598 msaa 1 sharpen 0.50 (governor: dpr 1.49 (thermal fair))
```

The reason in brackets is `layout` (launch, rotation), `settings: <row> cap+fps`, or the governor's
own note (`governor: dpr … (N% late | clean for Ns | thermal <state>)`). `[native] thermal <state>`
marks each state the phone reports.

**Where it differs from the web.**

- The default (above).
- The sharpen follows the cap live; the web decides it at launch, so there a switch to Regular
  mid-run has no sharpen until the next load, and a switch to Ultra keeps one.
- The governor's "follow" (a cap lowered under the ratio) resizes without a `[quality]` line; only
  its steps and the Settings changes log.
- The New Move clip's layer (`ClipLayerUIView.scale`) follows the ratio, so the card is drawn at the
  city's own density.

## The painted drop-off line (port of #1054)

`RouteLine.setPaint` draws a ride's path as the web's one painted line: `bendTo`, `wigglePath` and `deckFacetAt` in
`Game/RouteLine.swift`, and a branch of the route band's fragment in Shaders.metal, on while `pond.w` (`uPaint`, half
the line's width) is over 0. `Renderer.additive` lays it down `normal`, on the twin the candy cane already had, so no new
pipeline is built. The robo-taxis' and the race rival's lines stay bands.

The line, the disc and the drop-off's arrow wear the rider's own colour in a timed shift (`FareSystem.tripHue`). Settings has
a **Drop-off path** row on the iPhone under Ink (Torn paper first since #1136, then Rider color, Yellow, Old band), kept in `simTaxi.pathStyle` and live, so a
ride on screen changes with the game paused behind the page. `-pathline paper|rider|yellow|band` holds one for a launch. The Apple TV
has no row.

**Proof**: the `line` of `tools/faretrace`'s `path` section is the drawn points and the deck's height under each.

## The torn paper route (port of #1136)

The default drop-off path: a strip of yellow paper that falls apart into scraps toward the drop-off (`PAPER` in
game/routeline.js). `RouteLine.setPaint(.paper)` lays the band's ribbon `PAPER_HALF` wide down the lane, unwiggled, bent to
the disc and over the decks like the line, and hands the shader `uPaint` (`pond.w`) as *minus* that half-width, since the
band's four uniform slots are full: over 0 is the painted line, under 0 the paper. The scraps are a branch of the band's
fragment in Shaders.metal, the web's `uPaper` branch line for line, with `PAPER`'s numbers written in. The row is
Torn paper, Rider color, Yellow, Old band, now kept in `simTaxi.pathStyle` so a phone that had stepped the old row lands
on the new default. `-pathline paper` holds it. The Apple TV has no row and draws the paper.

## The ink looks (`Render/Ink.h`, `Render/Ink.swift`, port of #1015)

On by default as **Yours** (Tyler, 2026-12-26). Settings has an **Ink** row on the iPhone (Off, Dots, Traffic, Yours, Quiet city,
Loco lines), kept in a key of its own (`simTaxi.ink`) and live, so it can be stepped through with the game
paused behind it. `-ink off|tone|heavy|yours|quiet|rush` for a still.

- **It is another version of the last pass.** `fs_composite_ink` is `fs_composite` with `inked` (Ink.h) on the
  end, so there is no second drawing of the city, and Off runs the pass the app always ran.
- **Whose each pixel is** rides in the share target's blue, which is why that target went from two 8-bit
  channels to four, looks on or off. `InkClass` names each draw's owner once, from its kit name.
- **Leaf cards and grass take no ink at all** (Tyler, 2026-12-26: "too noisy"): any alpha-cut mesh has a class of
  its own, and a pixel beside one skips that axis of the line test.
- **The donut is a silhouette only** (`InkClass.outline`, the roof's and the courier's): no creases or paint lines
  inside it, so its sprinkles are flecks of color.
- **Blended draws leave the blue alone** (their pipelines' write mask): half a puff of smoke over a bumper
  mixed traffic's half with the city's zero and landed on the police's number, so the car wore specks of red.
- **The share's alpha falls with the haze** once it has taken more than half of a surface, and the thin lines
  fade on it. The land past the island's rim is drawn in the sky's color but keeps its depth, so its outline
  hung in the air, and a boat's with it.
- **Police share the traffic's pools,** so a police car is marked in its instance matrices: the last row of the
  first column, zero in any transform, which `drawMatrix` drops again.
- **Not with Antialiasing on,** which has no share target and no last pass; the row sleeps and says so.
- **Not on the TV, any of them:** no row, no ink pipeline, and the share target stays two channels. The 2017 one only
  just holds 30 frames a second, and this pass takes about 60 more texture reads a pixel. Its build (`isLite`) also
  compiles out the per-pixel class (`useInk`).
- **The garage shop wears the same look** (`InkLook.indoors`), less the white ring, the faded color and the speed
  lines: one car in a room needs no telling apart, and the room's lamp is worth keeping. Its soft focus is off while it is
  inked, since the lines come off the depth and would lie sharp over the blur. `-garageroom 1 -ink quiet`.
- **The last pass measures depth with the camera it was drawn with.** It used the city's 1,399 units in the garage too,
  whose camera is 124 deep: every step read 11 times too large, for the ink and for the occlusion both.
- **Most of the frame skips the outline's search.** Telling whether a car is near takes 30 reads a pixel, and most of a
  city has none near. `fs_ink_near` first marks which 32-pixel tiles hold anything that drives, and only pixels within
  reach of one search. The steelwork test's four reads run only where there is a line. Neither changes a pixel. Before
  it, ink was 28% of the GPU's frame (2.3 of 8.4 ms, Mac M5 at 2622x1206, 2026-12-30).
- **Yours costs what Quiet city does:** the same branches and the same reads, with other numbers in them. In a Mac
  simulator at a 16 Pro's size, noisy, a frame took 10.4 ms with ink off, 12.0 with Dots and 14.9 with Quiet city.

## The graveyard wall comes down (port of #961)

In Joystick mode the graveyard's low wall breaks ([city.md](city.md#the-graveyard)), and the
headstones and the statue go over under the car. The collider half is `FreeCollider.swift`'s
`breakables` (the lengths as hard-edged boxes, `breakableAt`, the `wall` kind) and the smash branch
in `FreeDrive.swift`'s push-out loop, traced against the web by the `gravewall` and `gravewallslow`
scripts. The meshes are the bake's: `graveyard-wall`, `graveyard-stones` and `graffiti` are standing
city in `Data/city.bin`, and `GraveWall.swift` folds, stumps and clamps their vertices in a copy of
the bake's positions, handed to `Renderer.patchPositions` whenever a version moves (as the garage's
door is). The ranges, boxes and measurements come from `Data/game.json` (`graveWall`, written by
`tools/gamestate.mjs` off `__taxi.graveWall`), and the counts are checked against the bake before
anything is written. The rubble is `WallBreak.swift` on the kit's two pools; the wreck on the wall
is `CrashWire.wreckOnWall`.

Two things found on the way. The debris pools are baked hidden (`skipWhenEmpty` caught them
empty), so `Game.pose` shows them once, as `GameFx` does its own; the drawbridge arms' pieces from
#956's port were hidden the same way and are shown there too. And `tools/macstill` binds the
patched meshes before its steps, since a smash before the bind has nothing to write into.
Not ported: `?wallsmash=classic` (the lot as one solid box) and `?bot`'s immortality on the wall.

#962 made the two gates markers like the headstones (`kind: "gate"` in `graveWall.markers`, wider
reach, cut to a 0.3 stump) and took their piers out of the collider's boxes; a gate's lantern glass
is a range in the baked `graveyard-glow` mesh (`glowRange`, and `vertices.glow` to check the bake
against), folded under the lawn when the gate goes. A wall smash no longer fires the bump's
starburst, and a scrape or bump on the wall throws stone dust in `TaxiFx.freeWallSparks` instead of
sparks.

## The gas station's second pump and its pylon (port of #966)

The second pump and the deeper store and canopy are geometry, so they arrive with a re-bake of
`Data/city.bin` (`tools/bake.mjs`), and the collider loses the pylon's box with a re-bake of
`Data/game.json` (`tools/gamestate.mjs`). The pylon itself moves now, so the bake leaves its two
draws out by name (`MOVES_LATER_NAMES`: `gas-station-sign`, `gas-station-sign-neon`) and they land
in `Data/kit.bin` under `gas-station-sign-pivot` (`tools/kit.mjs`). `GasSign` in `Signs.swift` is
main.js `driveThroughSign` and city/gasstation.js's spring, posed on that pivot from `GameFx`; it
reads `signs.gasSign` in `Data/ambient.json` (where the pole stands and how thick it is).
The pump lane was turned round with it (in off the −Z road, out over the +Z kerb): the path is
`Data/opening.json`'s (`tools/openingstate.mjs`, re-baked), and `DriveThru.swift` and `BurgerRun.swift`
read which way the two roads run off `approach.d` and `merge.d` (`shortOfMouth`). `site.reverse`, the same lane for a free taxi in off the
front, is `LotSite.reverse` (a `LotWay`), and each car in the lot carries the `LotWay` it is on.
Not ported: `?signsway=classic`. The standing seam roof (#979) is `aMat` ids and a 0.1 fall on
the roof panel, so it is a re-bake of `city.bin` and of `street.json`'s height field, and no Swift.

## Speech on torn paper

`UI/PaperSpeech.swift` is the web's `paper` look ([gameplay.md](gameplay.md#speech-bubbles)): every line on a scrap standing on
its talker. `Paper.sheet` lays a line out whole (words, rows, where each marked phrase stands), `Paper.place` is `placePaper`, and
`Speech.placeSpeech` took the web's `gap` and `tail`. The scraps are `TornPaper.sheet`'s, the shift strips' own, torn off the same
seeds as the web's, so a line is torn alike on both. `SpeechBubbleView` keeps the typewriter and picks the look (`Paper.covers`): the backstory's radio cue
(`storyFloor`) and everything under `-bubblepaper classic` draw the glass card as before. A tap on the racer's or the garage's
scrap is found by `Paper.hit` (App.swift `tagAt`), there being no tag to press.

The VIP's red swearing scrap is the web's mesh in `kit.bin`: the three geometries of `curseBubble`, which every fare slot shares, were
rewritten in place with their colours. The next full `kit.mjs` bake carries the same thing. It has no classic on the app.

## The rider's hail stands on the rider (port of #965)

This is the glass card's path, under `-bubblepaper classic`; the paper scrap reads the same `beside` point.


The tutorial's "Hey! Taxi!" is perched rather than docked: `Tutorial` calls `bubble.perch(true)`
before the line (untitled), `CoachBubble.perched` carries it to `ShellBridge`, which also feeds the
lower aim point (`Tutorial.besidePoint`, the rider's shoulders at `RIDER_SIDE_Y`) into
`AnchorLive.beside`. `SpeechView`'s `PerchedCard` draws the card with its pointer, above the point
over the marker when it fits on the glass and otherwise beside the rider (`placeSpeech`'s
`beside`), and no tag. Its size is measured off `SpeechTextUIView` rather than the drawn card.
Not ported: `?hailbubble=classic`, and the web's "a tap on the card picks the rider" (a tap
anywhere still answers the line, as before).

## The first rider ahead of the taxi (port of the web's `FIRST_PICKUP_AHEAD`)

`FareSystem.pickAhead` draws the run's first pickup off the exits the taxi may legally take at its
next junction (straight, right, left), then one legal move further on, before the old one-block
draw; `FIRST_PICKUP_AHEAD` in `Fares.swift` turns it off. Written off the web in the cloud and not
compiled there. Not ported: `?firstpickup=classic`.

## tvOS: the Apple TV

A second target, `RocketRidesTV` in `project.yml`: the same sources and the same baked `Data/` as
the phone, tvOS 17. It ships as the phone does, on `Config/Base.xcconfig`: the App Store id, one
universal purchase, Game Center on, 2.0 ([TestFlight on the Apple TV](#testflight-on-the-apple-tv)).
Solo, played with a PS4 controller or a single Joy-Con; no multiplayer.

**Xcode's own Run button on `RocketRidesTV` installs the real id** (`com.twanlass.rocketrides`): over a
TestFlight copy, and its scores go to the real leaderboard. Every build made on the Mac passes
`-xcconfig Config/Dev.xcconfig`, as the phone's do, for the development app beside it. A command-line
device build needs a provisioning profile for the development id, which Xcode makes once from its GUI
(Xcode 27 keeps the account where `xcodebuild` cannot see it: "No Accounts").
Built on the Mac with:

```
xcodebuild -project RocketRides.xcodeproj -scheme RocketRidesTV -configuration Release \
  -xcconfig Config/Dev.xcconfig -sdk appletvsimulator -destination "generic/platform=tvOS Simulator" \
  -derivedDataPath build/tv CODE_SIGNING_ALLOWED=NO build
```

**What is guarded.** Everything phone-only is `#if os(iOS)`; the SwiftUI calls tvOS lacks are
wrapped once in `Platform/TVCompat.swift` (`hidesStatusBar`, `fingerDrag` for the Settings
sliders, `followsKeyboard` for the initials) rather than guarded inline. The touch stick and pedals
(`ControlsView`, `ControlsTouchLayer`) are not built on tvOS, and neither is multi-touch. `Haptics`
has a tvOS stand-in with the same surface that hands each buzz to the controller's rumble. Audio
(`AppAudio`, the `AVAudioSession` setup) and Game Center compile for both, unchanged.

**The controller** (`Platform/Gamepad.swift`, src/game/gamepad.js's mapping on `GCExtendedGamepad`):
polled at 60 Hz and fed through `GameUIActions`, the surface the touch controls drive, so it takes
the same guards they do.

| Pad | In a run | On a screen |
|---|---|---|
| Left stick | Steer: free driving's heading, in the touch knob's units (`STICK_TRAVEL`) past gamepad.js's 0.22 radial dead zone | Moves a menu's selection, as the d-pad does |
| ✕, R2 (over 0.35) | Gas (Loco's pedal) | ✕ picks in a menu, and is the tap elsewhere: the next backstory line, the day card, the iris, the run end, the New Move card |
| △ (a Joy-Con's top button) | The Shop button, off duty; otherwise uses [the item](gameplay.md#the-item-slot) | — |
| □, L2 | Brake (wins a tie with the gas) | — |
| L1, R1 | Slide: the brake again | — |
| ○, Options | Pause | Back; resume from pause |

**In the garage** the pad works the same deck the finger does (`GarageDeck.padMove`, `padPick`, `padBack`;
`byPad` lights one place). The stick or d-pad goes left and right through the cards (`previous` is the app's
own: a finger only goes forward), down to what is on the taxi and Buy, and up to Exit. ✕ tries a card on,
takes a worn one off, buys or leaves, and opens and flips a pack; ○ or Options takes the last part off, and with
nothing on leaves. What is lit is yellow, and a line under the cards says what ✕ and ○ do by the names on the pad
in hand (`Gamepad.sign`; `-padname ps4|xbox|switch|joycon|remote` pins them for a still).

**In a run** ✕ is also the tap that lands anywhere (`padTap`): past the crash replay, the robber's line, the opening
and the next shift's screen. The street racer has no finger to tap it, so pulling up beside it (`PAD_ASK`) asks,
and since the question stops the world it is answered as a screen is: ✕ Yep, ○ Nope, neither in its first 0.6 s.
Lunch, Santa and the bank rider are driven to.

Rumble: one transient on the controller's haptics engine per buzz, harder for crashes and bumps.

**Render.** The Apple TV is 1920×1080 points at a native scale of 2 on a 4K set; the spike caps
the render scale at `RenderQuality.TV_SCALE` = 1, so it draws 1080p and the compositor upscales
(`-scale` still pins it; the 2017 model draws less, [below](#frame-rate-on-the-2017-apple-tv)). The frame is 16:9 landscape already, which is what the phone's layout
assumes.

**Checked in the simulator** (Apple TV 4K, tvOS 27.2, with `-padscript`, not a real pad): title,
✕ to Arcade, the opening, the tutorial, driving with the gas, the stick and the brake, pause and
resume, a wreck (`-crash`), the run end's stats, initials and board, and ✕ into the next run.
`shots/tvos-spike/`. The simulator offers a virtual "Gamepad (MFi)" of its own, which the app
connects to. Its frame times measure the Mac's GPU, not an Apple TV's, so none are written down.

Two things that are the simulator's and not the game's: relaunching with
`simctl launch --terminate-running-process` races tvOS's own "app died, show Home" and can leave
Home in front of a running game (terminate, wait a few seconds, then launch); and the test sim's
copy of the app is muted through the game's own setting (`simctl spawn <sim> defaults write
com.twanlass.rocketrides.native simTaxi.muted -string 1`).

**What's left** (the estimate is in the PR):

- **A 10-foot HUD**: the phone's point sizes are kept on a 1920×1080-point screen, so the HUD and
  above all the run-end card and the speech bubbles read small from a couch. The HUD wants scaling up.
- **App Store bits**: `GCSupportsControllerUserInteraction` is set and the extended
  gamepad profile listed, but the App Store's "game controller required" listing needs checking
  against the Siri Remote requirement.
- **Performance on the 2021 and 2022 Apple TVs** is unmeasured (the 2017 one is below).

## The L train's columns are steered round (port of `nudgeRoundPosts`)

`FreeDrive.swift`'s `nudgeRoundPosts` is the web's line for line, run in the same place in the
sub-step loop (before the push-out) with the same drawn-only nose lean. The columns come from
`Data/game.json` `nudgePosts`, which `tools/gamestate.mjs` writes off `planLTrain`; the committed
bake had that one key added in place (seed 71624, 18 columns) rather than re-baked, so the rest of
the file is as stale or fresh as it was. Written off the web in the cloud and not compiled there.
Not ported: `?ltrainposts=classic`.

## Corners are steered round (port of `nudgeRoundCorners`)

`FreeDrive.swift`'s `nudgeRoundCorners` is the web's line for line, run right after the columns'
sidestep in the sub-step loop, against the same `FreeCollider` and feeding the same nose lean;
`FreeTuning.cornerReach` is the web's 🎛 Corner nudge. Nothing new in `Data/game.json`: it reads only
the collider. Written off the web in the cloud and not compiled there. Not ported: `?corners=classic`.

## The corner pilot and the steering port (port of #986)

The app steers as the web does since 2026-12-24 (PR 986): `FreeDrive.swift`'s `cornerPilot`,
`chooseOpening`, `ownPathOpen`, `favourCorner`, `followThrough` and the rest are the web's line for
line, run in the same places, and `FreeTuning`'s defaults are the web's. Traced: the freetrace scripts
above (`pilotturns`, `exitcar`, `bridges`, `skate`, `bends`, `bendseast`), and
`tools/errandtrace` still agrees (worst 1.4e-14). On by default, as on the web:

- **The corner pilot** (`pilot` 1, `PILOT_LESS`): it steps in only while the stick's own swing would
  hit a wall or a car, owns the turn it starts until it is within 10° of the street, never asks for
  more than the street's heading unless it is going round a car, finishes a let-go swing, and a new
  push takes over on the frame it lands.
- **The open lane** (`PILOT_RUN`): it flies its own lane, the centre gap or the oncoming lane,
  whichever is clear of the traffic run forward to the taxi's arrival (`nearby`: `Game` hands it the
  traffic's cars), and comes back once past. The web reads a road's `laneOffset` off its edge, which
  `Data/sim.json` does not keep; the port reads the lane's `klass`. The two agree because every
  arterial edge, and only those, is wider than `LANE`, and the generator makes no one-way street.
- **The 90° preference** (`reverseCone` 23): a push between a side street and straight behind is the
  side street unless it is within 23° of behind.
- **Lane assist through the Y and the V** (`laneThrough` 1, `throughTurn`): hands off, it follows
  the junction's own path onto the road that carries on. The web also counts a `skewed` node as bent;
  `Data/sim.json` does not keep `skewed`, and every skewed node in the generator's cities has a curved
  lane too, so the test is the same one.
- **No turn detent** (`turnDetent` 0).
- **The river's walls at the railings** (`bridgeWall` 1, `RAIL_WALL`): `FreeCollider` builds the
  channel and the decks from `River.waterEdges`/`bridgeSpan`, so `Data/game.json` gains no field for
  it. The drawbridge's pillars, and the walls that ease out to them, are capsules marked `wall` in
  `Data/game.json` (`drawbridgeWalls`).
- **The skate park ridden** (`skateRide` 1, `groundAt`): each wheel stands on `skateHeight`
  (`Game/PeopleState.swift`, city/skatepark.js), followed at `SKATE_RATE`; the park's three boxes are
  gone from `Data/game.json`, and its riders all get out of the taxi's way (`Skaters(ramps:)`).

Not ported: the `?<feature>=classic` switches for any of these (`pilotown`, `pilotless`, `pilotgap`,
`favourturn`, `lanethrough`, `turnassist`, `bridgewall`, `skateride`), the Drive panel's chips and
`?driveviz=pilot`. `tools/peopletrace` runs the skaters without `ramps`, as the web trace does.

## Ledger

Which web commit each ported file matches. A Swift file whose source has moved on since is
out of date.

**What has moved on: `node native/RocketRides/tools/websince.mjs`.** It reads this table and
lists, for each Swift file, the commits since its row's commit that touched the row's web sources
(`git log <commit>..HEAD -- <sources>`), with the date, the subject and which of the sources each
one touched, then a count:

```
Game/Fares.swift  (since 07397d63; 2 commits)
  039a9a74  2026-12-06  People cast one shadow draw instead of nine (rigid-skinned proxy in the movers' map) (#934)
      src/geometry/person.js
  05e03db3  2026-12-05  Court players and skaters scatter from the taxi (?scatter=classic drives through) (#923)
      src/geometry/person.js

1 of 1 ported Swift file have web commits to carry over: 2 distinct commits since their ledger entries, up to 5d983a5e (port commits left out).
```

`--file <name>` keeps the rows whose Swift names contain it, `--since <rev>` measures every file
from one commit instead of its own row's, `--to <rev>` stops there instead of HEAD, `--all`
lists the up-to-date files too, and `--web-only` drops `[port]` commits (ones that also touched
`native/`: the port's own trace hooks in `src/`, usually nothing to carry over). It warns on
a source that is not a file at `--to` (moved, removed, or misread) and on a commit that does
not resolve.

To keep it reading the table right, write rows the way they are written now. Put every file
in backticks. A bare name (`progress.js`) belongs to the folder of the name before it in the same
cell. A backticked word without a file extension (`applyWeather`) is ignored. A row whose source
is "the same" uses the row above's sources, and "`src/game/` files of the same names" means each
Swift name lower-cased as `.js`. A row with one commit per Swift file and per source pairs them
in order. Any other row with several commits is measured from its oldest. When a file is checked
again, update its commit here. That is what clears it from the list.

Two things about the answer. The commit range is git's, so a row's commit on a side branch
(91374738 is the procmat branch, which forked before some of `main`'s December commits) also lists
the `main` commits that branch didn't have. They are real differences from the source the row was
checked against, but they may already be in the Swift. And the tool is not part of `npm run check`:
its answer changes with every web commit, so as a check it would fail for no fault, and a shallow
clone could not resolve the older commits.

| Swift | Web source | Web commit |
|---|---|---|
| `Render/ProcMat.h` | `src/city/procmat.js` (lite tier) | 49b048b2 |
| `Render/Shaders.metal`: AO, bloom chain, CRT | `src/game/gpuframe.js`, `src/game/ssao.js`, `src/game/gpubloom.js`, `src/game/gpucrt.js` | 91374738 |
| `Render/Shaders.metal`: lighting, shadows | `src/util/gpumaterial.js`, `src/game/splitshadow.js` | f18cf74e |
| `Render/Shaders.metal`: haze, edge fog, grade, sky | `src/game/gpufog.js`, `src/game/colorgrade.js`, `src/game/scene.js` | f18cf74e |
| `Render/Shaders.metal`: painterly ground | `src/util/gpupaving.js` | 91374738 |
| `Render/Shaders.metal`: water | `src/city/gpuwater.js`, `src/city/riverwater.js` | 06361d3 |
| `Render/Paint.h`, `Render/Shaders.metal`: the paint, the glass, the rim line | `src/util/gpupaint.js`, `src/game/gpuframe.js` (the rim), `src/util/geo.js` (`GLOSS_*`, `WINDOW_*`, `ROOM_*`, `RIM_*`) | 92ee31b5 |
| `Render/Shaders.metal`: weather hooks, `Render/WeatherRender.swift` | `src/game/gpuwet.js`, `gpulit.js`, `gpurain.js`, `gpusnowfall.js`, `gpulens.js`, `rain.js` (the mirror), `src/util/gpuclouds.js`, `gpusnow.js`, `src/geometry/lights.js` (`coneMaterial`) | 91374738 |
| `Render/Weather/*.h`, `*.metal` | the same | 91374738 |
| `Game/LookState.swift`, `Squall.swift`, `Rain.swift`, `Snow.swift`, `Plow.swift`, `Lightning.swift`, `Weather.swift`, `Daylight.swift`, `CityLights.swift`, `HolidayLights.swift`, `Rink.swift` | `src/main.js` `applyWeather`, `src/game/squall.js`, `rain.js`, `snow.js`, `plow.js`, `lightning.js`, `weather.js`, `daylight.js`, `citylights.js`, `holidaylights.js`, `rink.js` | f18cf74e |
| `Game/Holiday.swift`, `Game/SnowDay.swift` (the four cities), `Game/LookState.swift` (`holiday`), `tools/kit.mjs` (`cityVariants`, `holiday-dressing`) | `src/util/shot.js` (`getHoliday`, `HOLIDAY_MONTHS`), `src/main.js` (`holiday`: `setHoliday`, `setSantaHat`, `frozenPond`, `santaOn`, the lights' twinkle) | 25b43a61 |
| `Game/SnowDay.swift`, `Game/Rink.swift` (the figures and dodgers), `tools/kit.mjs` (`snowday`) | `src/main.js` (the rink, the plow, the holiday lights, `santaOn`, the ducks off the ice), `src/game/rink.js`, `plow.js`, `src/geometry/plow.js` | 91374738 |
| `Game/SantaHat.swift`, `Game/TaxiMesh.swift` (the hat, the sign off), `tools/kit.mjs` (`taxi-santa-hat`) | `src/geometry/santahat.js`, `src/geometry/taxi.js` (`dressRoof`) | 91374738 |
| `Game/BreakEvents.swift`, `LunchRush.swift`, `SantaRun.swift`, `OffDuty.swift` | `src/game/breakevents.js`, `lunchrush.js`, `santarun.js`, `src/geometry/sleigh.js`, `src/main.js` (`offDutyBlocked`, `updateLunchRush`, `updateSantaRun`, `updateEventMark`, `offDutyPointer`) | b9ce1cb0 |
| `Sim/Rng.swift` | `src/util/rng.js`, `src/util/determinism.js` | b5753cb5 |
| `Sim/Grid.swift` | `src/city/grid.js` (defaults only) | 06361d3 |
| `Game/Sandbar.swift` | `src/city/sandbar.js`, `src/city/grid.js` (`riverBanks`, `riverRoadKerbs`) | 06361d3 |
| `Game/LetterHunt.swift`, `UI/LetterWordView.swift`, `Game/OffDuty.swift` (`letterEvent`), `UI/ShiftStripsView.swift` (`SmallPair`) | `src/game/letterhunt.js`, `letterword.js`, `shiftstrips.js` (`event`), `src/newspaper.css` (`#letter-word`), `src/main.js` (`updateLetterHunt`) | d8064a6 |
| `Game/Hydrants.swift`, `StreetProps.swift` (the benches), `tools/worldtrace` | `src/city/hydrants.js`, `src/game/hydrants.js`, `src/game/streetprops.js`, `src/city/riverwalk.js`, `src/main.js` (`hydrants.onSmash`) | 06361d3 |
| `Sim/Curves.swift` | `src/city/curves.js` | b5753cb5 |
| `Sim/RoadNet.swift` | `src/city/roadnet.js` (queries; the network is baked), `src/city/river.js` (`deckHeightAt`) | b5753cb5 |
| `Sim/Traffic.swift` | `src/sim/traffic.js`: constants, Loco tuning, signals, closures, the `Car`, the following and passing predicates | 72f5c5c7 |
| `Sim/Air.swift` | `src/sim/traffic.js`: hops, Big Air, Mega Air, the bridge jumps' `planJump`, the landing bounce | 72f5c5c7, 862fe1a2 |
| `Sim/TrafficMoves.swift` | `src/sim/traffic.js`: U-turn, handbrake spin, drift and chain, fishtail, slip, `placeCar`/`stageCar`/`releaseCar`, knocks | 72f5c5c7 |
| `Sim/TrafficFleet.swift` | `src/sim/traffic.js` `createTraffic`: spawning, car count, police, guests, skins, wrecks, sealing | 72f5c5c7 |
| `Game/WorldPressure.swift` | `src/main.js` (`applyWorldPressure`, the traffic's construction), `src/game/difficulty.js` (`carCount`) | 05efa9d0 |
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
| `Game/TaxiFx.swift` | `src/main.js`: `layRubber`, `stampRearRubber`, `stampAllRubber`, `freeWallSparks`, `wetTyres`, `pondSplash`, `kickDust`, `traffic.onTaxiLand` (effects); `src/city/pond.js` (`pondDist`) | f18cf74e |
| `Game/Clouds.swift`, `Flyover.swift`, `Chopper.swift`, `TubeMan.swift`, `ManholeSteam.swift`, `Leaves.swift`, `TreeSway.swift` | `src/game/` files of the same names | 8f2ea6a5 |
| `Game/Crane.swift` | `src/city/crane.js` (`update`) | 8f2ea6a5 |
| `Game/PigeonKeeper.swift`, `tools/ambienttrace/PigeonsTrace.swift` | `src/game/pigeonkeeper.js`, `src/city/pigeonloft.js` (`loftPerches`, by way of `tools/ambientstate/pigeons.mjs`) | 508b1ca5 |
| `Game/Signs.swift` | the `update`s of `src/city/burgerjoint.js`, `vetclinic.js`, `garage.js`, `graveyard.js`, `roadside.js` | 8f2ea6a5 |
| `Game/Foliage.swift` | `src/main.js`: `foliageHits`, `driveThroughFoliage` | f18cf74e |
| `Game/Route.swift`, `Difficulty.swift`, `ComboMeter.swift`, `Waves.swift`, `Sightline.swift`, `Urgency.swift`, `BoostMeter.swift`, `SelectPop.swift` | `src/game/route.js` (+ `routeline.js`'s path helpers), `difficulty.js`, `combometer.js`, `waves.js`, `sightline.js`, `urgency.js`, `boostmeter.js`, `selectpop.js` | f18cf74e |
| `Game/Fares.swift`, `FareSystem.swift`, `FareMarker.swift`, `TargetRing.swift`, `FarePerson.swift`, `TaxiDoor.swift`, `FaresPose.swift` | `src/game/fares.js`, `faremarker.js`, `src/geometry/targetring.js`, `person.js` (the rider's poses), `cursebubble.js`, `src/game/taxidoor.js` | f18cf74e |
| `Game/SpecialRiders.swift`, `RiderGlyph.swift`, `Paparazzi.swift` | `src/game/specialriders.js`, `src/geometry/riderglyph.js`, `src/game/paparazzi.js` | 6546aba4 |
| `Game/Pick.swift` (untraced) | `src/game/pick.js` (the fares' part) | 07397d63 |
| `Game/Days.swift`, `Progress.swift`, `ScoreTable.swift`, `Settings.swift`, `LocoStash.swift`, `RideShare.swift`, `GameCenter.swift`, `Recovery.swift`, `QuickTips.swift` | `src/game/days.js`, `progress.js`, `highscores.js`, `settings.js`, `locostash.js`, `rideshare.js`, `recovery.js`, `quicktips.js`, `src/util/gamecenter.js` | c148fa49 |
| `Game/ShiftBar.swift`, `DayCard.swift`, `Backstory.swift`, `Tutorial.swift`, `NewMove.swift`, `RunEnd.swift` | `src/game/shiftbar.js`, `daycard.js`, `backstory.js`, `tutorial.js`, `newmove.js`, `runend.js` | c148fa49 |
| `Game/MoveClip.swift` (traced: `tools/cliptrace.mjs`), `MoveClipFilm.swift`, `MoveClipWire.swift`, `RepairClip.swift` (traced: the same), `RepairClipFilm.swift` | `src/game/moveclip.js`, `driftclip.js`, `uturnclip.js`, `overtakeclip.js`, `repairclip.js`; `src/main.js` `clipSite`/`filmMove`/`moves`/`repairCard` (L8616-8700) | f18cf74e |
| `UI/NewMoveCombo.swift`, `UI/CargoSpin.swift` (looks) | `src/game/newmove.js` `comboOverlay`/`playCombo`, main.js `comboFlameSvg`/`updateComboTag`, `index.html` `.combo-meter`/`.nm-overlay`; `src/game/cargochip.js` `render` | f18cf74e |
| `Game/TitleScreen.swift`, `Game/TitleCam.swift` (traced: `tools/titletrace.mjs`), `UI/TitleView.swift` (the intro) | `src/game/titlescreen.js` (`panAt`, the slide's constants, `INTRO`, `playIntro`, `pan`/`reopen`); `src/main.js` `startBackstory`'s camera, `onPlay`, `storyCam`/`storyFrame`, `titleFramed`, the title's rungs (L8386-8523, L8941, L9782-9806), `quarterScale` (L9779); `index.html` `.title-intro` | 8adf26b7 |
| `Game/RunFlow.swift` (untraced) | `src/main.js`: the mode and day (L1562-1650), the mode HUD (L5627-5990), the run-end card (L6413-6562), the title and pause (L8358-8600), `playAgain`/`rerun`/`resetRun` (L8717-8945), New Move after a run (L8988-9058), the fare events (L9941-10124) | f18cf74e |
| `Audio/Sfx.swift`, `SfxRadio.swift`, `SfxTables.swift`, `SfxMix.swift`, `SfxGraph.swift` | `src/game/sfx.js`, `assets/audio/mix.json` | 33827121 |
| `Audio/GameAudio.swift`, `AppAudio.swift` | `src/main.js`: every `sfx.*` call and the haptic beside it, `placeAt`, `sirenLevel`, `ambientLevels`, `cityOneShots`, `driveThruSpeaker` | f18cf74e |
| `Audio/SfxEngine.swift`, `DashRadioUnit.swift` | the Web Audio graph `sfx.js` builds (the backend; no file of its own) | 33827121 |
| `Platform/Haptics.swift`, `HapticPatterns.swift` | `src/util/haptics.js`, `ios/SimTaxi/HapticsBridge.swift`, `ComboHaptics.swift` | b6ab0d89 |
| `Platform/GameCenter.swift`, `UI/GameBridge.swift` (`attachGameCenter`, `showScores`) | `src/util/gamecenter.js`, `src/game/titlescreen.js` (the Scores row), `src/main.js` (`submitArcadeRun`, `initGameCenter`), `ios/SimTaxi/GameCenterBridge.swift` | 275f61bb |
| `Platform/Governor.swift` | `src/game/governor.js` | 6942d3ad |
| `Render/RenderQuality.swift`, `App.swift` (`startGovernor`, `paceLink`, `setRatio`), `Render/Renderer.swift` (MSAA, `sharpen`), `Render/Shaders.metal` (`rcas`, `fs_sharpen`) | `src/game/settings.js` (`QUALITIES`), `src/main.js` (`resolutionOf`, the budget's `pixelRatioCap` and `msaa`, `sharpenOn`, the governor's wiring and `frameRateCap`: L405-517, L706-731, L9081-9103), `src/game/gpusharpen.js`, `src/game/gpuframe.js` (the sharpen in `finish`), `src/util/shot.js` (`RENDER_SCALE`, `SHARPEN`) | 8adf26b7 |
| `Game/StreetMath.swift` | three r0.180 (`Euler` to `Quaternion` on any order, `setFromAxisAngle`, `slerp`) | 07397d63 |
| `Game/Birds.swift`, `Ducks.swift`, `Gulls.swift` | `src/game/birds.js`, `ducks.js`, `gulls.js` (+ `src/geometry/bird.js`'s numbers) | 07397d63 |
| `Game/Roadwork.swift` | `src/game/roadwork.js`, `src/geometry/roadworks.js` | 07397d63 |
| `Game/RoadworkCrew.swift` | `src/game/roadwork.js` (`buildWorkers`), `src/geometry/person.js` | f18cf74e |
| `Game/People.swift`, `BlockMoves.swift`, `BlockPerson.swift`, `PeopleSkins.swift` (native only), `Person.swift` (`setLook`, the poses' block half), `tools/blocktrace` | `src/geometry/people.js`, `src/geometry/blockmoves.js`, `src/geometry/blockperson.js`, `src/geometry/person.js`, `tools/blocktrace.mjs` | e8a0e74a |
| `Game/Neighbors.swift`, `Scatter.swift` (`horizon`), `PeopleState.swift` (`neighbors`, from `tools/neighborsstate.mjs`), `tools/neighborstrace` | `src/game/neighbors.js`, `src/game/scatter.js`, `src/main.js` (`neighborClear`, `onBlock`, `NEIGHBOR_POINTS`, `NEIGHBOR_AREAS`), `tools/neighborstrace.mjs` | e8a0e74a |
| `Game/Flatbed.swift`, `Crate.swift`, `BoxSpill.swift` | `src/game/flatbed.js`, `src/geometry/crate.js`, `src/geometry/truckdoors.js`, `src/game/boxspill.js` | 07397d63 |
| `Game/ArmBreak.swift`, `Drawbridge.swift` | `src/game/armbreak.js`, `src/game/drawbridge.js` | fe5505e6 |
| `Game/FreeDrive.swift`, `FreeCollider.swift` (the steering port: the pilot, the opening, lane assist through the bends, the railings, the ridden park), `PeopleState.swift` (`skateHeight`), `Skaters.swift` (`ramps`), `Game.swift` (`nearby`, `groundAt`), `tools/freetrace` | `src/game/freedrive.js`, `src/city/skatepark.js` (`skateHeight`), `src/game/skaters.js` (`ramps`), `src/main.js` (`nearby`, `groundAt`, `drawbridgeHouses`), `tools/freetrace.mjs` | 7d6c9bd9 |
| `Game/GraveWall.swift`, `GraveSmash.swift`, `WallBreak.swift`, `FreeCollider.swift` and `FreeDrive.swift` (`breakables`, the smash), `CrashWire.swift` (`wreckOnWall`), `tools/gamestate.mjs` (`graveWall`) | `src/city/graveyard.js` (`createWall`, `createStanding`, `lotSolids`), `src/city/graffiti.js` (`hideGraffiti`), `src/game/wallbreak.js`, `src/game/freedrive.js`, `src/main.js` (`smashGraveWall`, `knockGraveMarkers`, `wreckOnWall`, the wall's part of `resetRun`, `freeWallSparks`'s `wall`) | 87f45ece |
| `Game/Fire.swift` | `src/game/fire.js`, `src/geometry/firetruck.js` (the ladder's numbers) | 07397d63 |
| `Game/Garbage.swift` | `src/game/garbage.js`, `src/geometry/garbage.js` (the truck's numbers) | 07397d63 |
| `Game/Blast.swift` | `src/game/blast.js` | f18cf74e |
| `Game/Wreckage.swift`, `Ejection.swift`, `Windshield.swift` | `src/game/wreckage.js`, `ejection.js`, `windshield.js` | f18cf74e |
| `Game/Replay.swift` | `src/game/replay.js` | 7451749b |
| `Game/Highlights.swift` | `src/game/highlights.js` | 7451749b |
| `UI/ReelView.swift` | `src/game/reelframe.js` | 7451749b |
| `Game/IrisOut.swift` | `src/game/iris.js` | c0e48ea1 |
| `Game/HitCue.swift` | `src/game/hitcue.js` | 7019369e |
| `Game/TaxiDamage.swift`, `TaxiDamageRig.swift` | `src/game/taxidamage.js`, `src/geometry/damage.js`, `src/geometry/taxi.js` (`buildDamage`) | f18cf74e |
| `Game/GarageRoom.swift`, `GarageVisit.swift`, `Render/GarageFocus.swift`, `GarageFocus.metal` | `src/geometry/garageroom.js`, `src/game/garageroom.js` | 8812dd71 |
| `Game/RepairStorm.swift` | `src/game/repairstorm.js`, `src/geometry/repairstorm.js` | b9ce1cb |
| `Game/GarageDeck.swift`, `PackOpening.swift`, `UI/GarageMenuView.swift` | `src/game/garagecards.js`, `src/game/packopening.js`, `src/game/cardback.js` | 8812dd71 |
| `Game/TaxiParts.swift`, `Game/TaxiMesh.swift` (`wear`), `tools/kit.mjs` (the fitted parts) | `src/geometry/taxiparts.js`, `src/geometry/streettaxi.js`, `src/geometry/taxi.js` (`setParts`) | f3dcb872 |
| `Game/Upgrades.swift`, `PartSprings.swift`, `Tumble.swift`, `StreetParts.swift`, `RiderFall.swift`, `Magnet.swift`, `Ejector.swift`, `Jet.swift`, `Goose.swift`, `OilSlick.swift`, `Squawk.swift`, `SlideSparks.swift`, `Disco.swift`, `FakeSiren.swift`, `Mohawk.swift`, `Fez.swift`, `Bobbles.swift`, `PaintTrail.swift`, `ExtraLife.swift`, `PartsRig.swift`, `PartsMesh.swift`, `PartsWire.swift`, `tools/partstrace` | `src/game/upgrades.js`, `src/game/streetparts.js`, `src/game/tumble.js`, `src/game/magnet.js`, `src/game/ejector.js`, `src/game/jet.js`, `src/game/riderfall.js`, `src/game/goose.js`, `src/game/oilslick.js`, `src/game/squawk.js`, `src/game/slidesparks.js`, `src/game/disco.js`, `src/game/mohawk.js`, `src/geometry/mohawk.js`, `src/game/sparkles.js`, `src/game/painttrail.js`, `src/util/gputrail.js`, `src/geometry/paintpipe.js`, `src/game/extralife.js`, `src/geometry/halo.js`, `src/geometry/taxi.js` (`buildUpgrades`), `src/geometry/flex.js`, `src/geometry/mirrorball.js`, `src/geometry/boxingglove.js`, `src/geometry/magnet.js`, `src/geometry/oilcan.js`, `src/geometry/bobbles.js`, `src/game/bobbles.js`, `src/geometry/rooftoys.js`, `src/geometry/ejectorseat.js`, `src/geometry/jetengine.js` | 9cf009d1 |
| `Game/CarDamage.swift` | `src/game/cardamage.js` | b6acc948 |
| `Game/RepairFx.swift` | `src/game/repairfx.js` | 4587615f |
| `Game/Errands.swift` | `src/main.js`: `routeTo`, `scriptedRouteTo`, `freeStops`, `canRepair`, `canFuel`, `resumeJob`, `divertToParcel`, the depot run's and the lots' hooks (L1669-1855), the picker's package branch, the `detoured` re-plan (L9597), the courier's events (L10148) | f18cf74e |
| `Game/SmashPay.swift` | `src/main.js`: `roadwork.onSmash` (L3365-3392), `streetProps.onSmash` (L3405-3414), the flatbed's `onSmash`/`onLand` and the box spill's `onLand`/`onPunt` (L3521-3541) | 8adf26b7 |
| `Game/TaxiFlash.swift` | `src/main.js` `flashTaxi`, `taxiFlashAge` (L1691, L10230); drawn by `TaxiMesh.setHighlight` (geometry/taxi.js `setHighlight`) | 275f61bb |
| `Game/MapPan.swift` | `src/game/camera.js` (`attachDragPan`, `PAN_SLOP`, `PAN_LIMIT_*`); `src/main.js` `cameraTakenOver`, `releaseCameraToPlayer`, the camera return, `panToTaxi`, `lookAtMark`, `lookAtTalker`, `rideHomeAfterPick`, the camera list from `updateCameraReturn` down and the Loco punch (L2432-2499, L5129-5370, L9758-9864); `src/game/pick.js` (the tap's slop); `src/game/farepointers.js` (the pointer's press) | f18cf74e |
| `Game/Hydraulics.swift`, `Vanish.swift`, `CrushSlowMo.swift` | `src/game/hydraulics.js`, `vanish.js`, `crushslowmo.js` | 820c970f, 0d6711e8, 5c415377 |
| `Game/Patrol.swift` | `src/game/patrol.js` (the cruiser's life, the pin) | 91374738 |
| `Game/Robbery.swift` | `src/game/robbery.js` (arrest.js as a protocol) | 6f2fd616 |
| `Game/BankJob.swift` | `src/game/bankjob.js` (+ main.js's `fares.setBankStop` inputs) | 91374738 |
| `Game/PoliceHeli.swift` | `src/game/policeheli.js`; main.js `heliTarget` (untraced) | 91374738 |
| `Game/GameShaders.swift`, `Render/Shaders.metal`: effects, L fade, tree sway | `src/game/gpultrain.js`, `policeheli.js`, `manholesteam.js`, `treesway.js`, `windshield.js`, `src/geometry/lights.js` (`coneNodes`) | 5228e06f |
| `Game/Race.swift`, `Hydraulics.swift` | `src/game/race.js`, `hydraulics.js` | 91374738 |
| `Game/GuestWreck.swift`, `GuestTape.swift`; the wreck and tape hooks in `Race`, `Garbage`, `Fire`, `SnowDay`, `CrashWire` | `src/game/race.js`, `garbage.js`, `fire.js`, `plow.js` (`wreck()`), `src/sim/traffic.js` (`drawnRoots`, `wearSkin`, `wreckShell`), `src/game/replay.js` (`roots`), `src/main.js` L3064-3075, L4372-4390 | 8adf26b7 |
| `Game/CashTrail.swift`, `CopLights.swift`, `SirenGlow.swift`, `RobberyGlow.swift`, `EffectsShared.swift` | `src/game/cashtrail.js`, `coplights.js`, `sirenglow.js`, `robberyglow.js` | 91374738 |
| `Game/Splash.swift`, `SplashPlayer.swift`, `Render/SplashRenderer.swift`, `Render/Splash.metal`, `UI/SplashHost.swift` | `src/game/splash.js`, `src/boot.js`, `src/game/loadbar.js` | 8adf26b7 |
| `Game/SplashLogo.swift` | `src/game/splashlogo.js`, `src/game/logoglyphs.js` | 8adf26b7 |
| `Audio/SplashSound.swift` | `src/game/splashsound.js` | 8adf26b7 |
| `UI/CreditEgg.swift`, `UI/CreditEggView.swift` | `src/game/creditegg.js`, `index.html` (`.title-credit-claude`, `.title-egg*`, `title-egg-flicker`) | 8adf26b7 |
| `Render/Ink.swift`, `Render/Ink.h` | `src/game/gpuink.js`, `src/game/inkclass.js` (PR #1015) | 8c13252c |
| `Game/CarGhosts.swift` | `src/game/carghosts.js`, `src/geometry/ghostoutline.js` (`set`), `src/main.js` L3912, L9683 | bb75883b |
| `Game/StreetRubber.swift`; `StoryWire.streetFx`, `Game.rivalLine`, `GameFx.racerFlame` | `src/main.js` `copRubber`, `raceRubber`, `raceBurnout`, `COP_REAR`, `racerFlame`, `rivalLine` (L3016-3031, L4482-4486, L8224-8340, L10266-10285) | bb75883b |

### A single Joy-Con

A lone Joy-Con has no `extendedGamepad`, so asking only for that left it connected and dead. It is
read by element name off `physicalInputProfile` instead. What a left one reports on tvOS 26.6.1:
A, B, X, Y, Menu (−), Left and Right Shoulder (SL and SR), and its stick as the **Direction Pad**,
which the Siri Remote also has: the four face buttons tell the two apart. Capture is not reported.
B is the button printed ◀ (the presses that left the app in Tyler's log), the bottom one held
sideways, so A is the right-hand one, printed ▼. A prompt draws that button as four dots with the
right one filled rather than naming it; with only the Siri Remote it says "Click".

**It drives as Mario Kart's does** (Tyler, 2026-12-22), held sideways: right face button gas, bottom
one brake, SL and SR slide, − pauses, and the other two face buttons do nothing. The slide *is* the
brake: with the stick over at speed that is already the handbrake drift. A joined pair follows it (A
gas, B brake, L and R slide); on a PS4 pad ✕ or R2 is gas, □ or L2 brakes, L1 and R1 slide.

### Menus on a controller

The menus keep their own selection (`PadMenu`, `.padMenu` in `Platform/TVCompat.swift`), drawn in the
taxi's yellow: stick or d-pad moves it, A or ✕ picks, B or ○ goes back. tvOS's focus is not used, and
nothing in the interface can take it: in a run the pause icon was the only thing to focus, so it wore
the white plate.

**tvOS reads a pad's B as "back", and back at the root leaves the app.** On a left Joy-Con held
sideways that is the ◀ button. `PadRoot`, a `GCEventViewController` over SwiftUI's own root, keeps
those presses. Only the title's menu lets one through, from − or the Siri Remote, never from a face
button. In a run − pauses; in a menu it goes back.

The run end is one press a step, but for the **initials**, which are dialled: up and down turn the
letter, left and right move along to OK. A saved name opens on OK, so keeping it is one press.

### The icon

`node tools/make-tv-icon.mjs` draws the layered icon and the Top Shelf pictures into
`native/RocketRides/TV/Assets.xcassets`, which only the TV target compiles. It is the phone icon's own
taxi render (`tools/icon/icon.js?layers=1`) laid out wide in three layers: the opaque sunburst, the
wordmark with the car's shadow and skids, and the taxi with its flames.

### Scanlines (TV only)

Settings has a sixth row on tvOS, **Scanlines** (Tyler, 2026-12-22), on by default and saved under
`simTaxi.scanlines`. It switches the whole CRT screen, not the lines alone: the glass's bend, the
red/blue split at the edges, the aperture grille, the vignette and the flicker go with it. The grade,
bloom, sharpening and occlusion stay. It is a uniform (`Renderer.crtOn`), so switching compiles
nothing. `-crt 0` starts with it off.

### The TV's camera

A phone on its side frames 0.48 of the upright city view (`landscapeFit`), but only under 600 points
of height, so the TV drew twice the city a phone does. Settings has a **Camera** row on tvOS for it:
Far (1, the old view), Close (0.8, the default) and Closest (0.65), saved under `simTaxi.camera`. It
moves at once, from the pause menu too: `Game.stepTVFit` eases to the pick on the wall clock, since
nothing steps while the game is paused. It is only a frustum, so switching compiles nothing.
`-tvfit` starts on any other value.
At 1440x810 pinned, on the 2017 Apple TV, last 10 s of each run:

| | 1 (before) | 0.8 | 0.65 |
|---|---|---|---|
| sun | 38 | 37 | 40 |
| busiest view | 28 | 30 | 32 |
| busiest view, rain | 21 | 22 | 24 |

### The picture froze and the game went on

Tyler, on the 2017 Apple TV, 2026-12-22, twice, in the run after a wreck: the city stood still while
the sound and the overlay's markers carried on. The TV had logged `gpuEvent` reports at both times,
each a "BIF0 page fault": the GPU read memory that is not mapped, in the vertex stage, at the same
page boundary (0x12b780000) in both sessions. `-gpufault <s>[,frames]` makes such a fault on purpose:
after two of them the system answers every further command buffer with
`kIOGPUCommandBufferCallbackErrorSubmissionsIgnored`, and says so only in the buffer's own `error`,
which nothing read.

- **Recovery.** `Renderer.faults` reads every frame's error and prints it with the pass that faulted
  (`[gpu] frame failed`); four in a row and `recover()` makes a new command queue. On the TV, 12
  frames of forced faults were over within a second.
- **The cause: the A10X loads a buffer ahead of the flag that guards it.** `vs_main` reads the
  per-instance alphas as `(flags & 16384) ? ialpha[iid] : 1`, and this GPU does the load either way.
  `encode` set slot 9 for a pool the game was filling and for a draw that is no pool, and not for a
  pool **nobody was filling**: the 39 `lampPools`, which then loaded 156 bytes from whichever pool was
  drawn last (24 bytes of a bird's wing, 40, 120). Past the end is nearly always the next pool's
  memory, and harmless; it faults only when that short buffer is the last in its block.
- **The fix:** `bindUnread` puts one long `spare` buffer in every slot a draw's flags leave unread.
  **An `if` in a shader is not a bounds check: whatever a slot holds must be long enough for the draw.**
- **Before and after, on the TV:** `-tightalphas 1` ends every pool's alphas at a page's end, so the
  overrun faults every time. With `-oldbind 1` as well (the old bindings), 1,487 frames failed in a row
  while the game played on; without it, none. The recovery cannot help there: the next frame faults too.
- **Which slots:** `-tightslots all|<slot>` puts 16 bytes at a page's end in the unread slots. 8, 9 and
  10 fault within seconds; 6, 11 and 13 do not, so the lamps' slot 11, the first theory, was never it.
  **It can take the whole Apple TV down:** the TV panicked and restarted once during these launches
  (an `AMCC Error`, 2026-12-23 16:23). It came back by itself; do not leave the switch running.
- **Soak with the fix**, 2026-12-23, same TV: 6 sessions of 7.4 minutes from the title, storms and snow
  at all three Camera distances, 31 wrecks. No failed frame, no recovery, no crash; 229-249 MB in play.
  Median fps: snow 34-36; storms 34 at Close, then 23 at Far and 27 at Closest with the TV hot
  (thermal serious).
- **What cost the time.** Two evenings could not reproduce it by playing: the layout differs from
  launch to launch, so a report's address names nothing in another one. And `-play arcade` skips the
  title, whose 370 MB moves every buffer. Move the suspect to a page's end instead of waiting for it.
- **`-treekick <s>`** and **`-armsnap <s>`** shake the crowns and break the drawbridge's arms on a timer.
- **Looking for others.** `-checkdraws 1` checks each draw's buffers against what it will read, and
  (`[early]`) against what it could load early;
  `-addrlog <s>` prints where every buffer lives, to match a report's address; `tools/macstill`
  `-soak <n>` drives the ring road, wrecks and restarts under validation, drawing every nth step
  (`-soakmoves 1` opens a New Move card in each run).

Those runs also turned up a crash in the wreck's replay (`Tape.applyTrack`): a pool's fade array is
empty until something in it dissolves, so a tape recorded before then was read past its end. Shared
code, so the phone had it as well.

### MetalFX is compiled out on tvOS

`MTLFXSpatialScaler` exists on tvOS only from 27.1, the TV target is 17, and the first real Apple TV
it ran on (a 2017 Apple TV 4K) is on 26.6.1, so the `-metalfx` experiment is `false` there and every
`canImport(MetalFX)` in `Renderer.swift` also says `!os(tvOS)`. **A simulator build cannot catch
this:** the tvOS *simulator* SDK ships no MetalFX at all, so `canImport` is false and the code
vanishes. Check a tvOS change with a device build, which compiles without a signing identity:
`-sdk appletvos -destination generic/platform=tvOS CODE_SIGNING_ALLOWED=NO`.

### The 2017 Apple TV 4K could not compile the city shader

Measured 2026-12-22 on a first-generation Apple TV 4K (A10X, Apple GPU family 3, tvOS 26.6.1). The
city reads in 1.7 s and the splash's shaders build at once, but the **first** `fs_main` pipeline
never builds: with the game's defaults Metal gives up after 10 s ("Compilation failed due to an
interrupted connection … after multiple retries"), and the device's JetsamEvent names
`MTLCompilerService` as the largest process, killed at its high-water limit (46,797 pages, about
750 MB). With the uber layer, AO, weather and shadows all off it still had not finished after 80 s.

The same pipelines built offline with `metal-tt` (a pipelines script specialising `vs_main` and
`fs_main`), one GPU architecture at a time:

| pipeline | A10X (`applegpu_g9g`) | A12 (`applegpu_g11p`) |
|---|---|---|
| mask 0, every constant off | 64 s, 4.6 GB peak | 0.5 s, 138 MB |
| mask 0, MRT + glow + weather (the game's default) | 305 s, 10.4 GB peak | 0.6 s, 144 MB |

So the problem belongs to that GPU generation's compiler backend, not to the shader's size alone:
the A12's compiles the same source about 500 times faster in a seventieth of the memory. The
2021 Apple TV 4K (A12) and 2022 (A15) are expected to be fine; that is inferred from the table, not
yet run on hardware.

**The fix is `lite`** (`Renderer.isLite`, GPU family 3 only; `-lite 1|0` forces it on or off). The
features that were uniform tests become function constants (Shaders.metal `isLite`, constants 7 to
10), so each draw compiles only what it wears: 58 pipelines where every other GPU builds 40, each
under 2 s and 135 MB then; 3.7 s at most, 70 s for all 39, and 388 MB, on 2026-12-26 (Xcode 27.2, the tool's own memory included). Every other device keeps its shaders: its stills differ from main's by 0 pixels.

A renderer that fails to load now says so on the loading screen ("This device couldn't build the
city's graphics.") instead of holding its last caption for good. Before this it reported the failure
only in the log, on any device.

### Frame rate on the 2017 Apple TV

Measured 2026-12-22 on the TV, from about 21 fps at 1440x810. All of this is `lite` only, but the tiles.

- **Tiles.** Static draws are cut into 10-unit tiles and culled in the main, mirror and shadow passes. On every
  device since 2026-12-30: a phone was sent the whole city each frame, 433k triangles downtown where 130k are in view,
  5% of the GPU's frame on a Mac M5. Where two surfaces tie, sorting into tiles can settle it the other way: 98 and 236
  of 3.2 million pixels in two stills.
- **No discard where nothing discards.** A pipeline holding a `discard` loses hidden-surface removal
  on this tile GPU, so opaque draws that never discard get one without it.
- **The value noise is a texture** (`latticeNoise`), not a sine hash per corner.
- **Work multiplied by zero is skipped**: the road's tone and grain, stones and cracks too small to
  show. About 2 ms of the busiest view, and no pixel changes.
- **Puddle reflections at a quarter of the frame each way**, not half.
- **No cloud shadows** (0.8 ms). A storm cell still darkens the ground.
- **An even 30 fps** ([below](#even-frames)); the table is from before it, when nothing capped the rate.
- **1440x810, and a governor that holds 30 fps** (`TV_SCALE_LITE`, `TV_TARGET_LITE`), stepping once
  to 1260x709.

| scene | fps |
|---|---|
| sun, 1440x810 | 34-42 |
| snow, 1440x810 | 37-40 |
| rain, 1440x810 | 31-34 |
| downtown with the river in view, pinned at 1440x810 | 28-29 |
| the same, governed | 30-34 |
| the same in rain, governed | 26-28 |

Two runs of one build differ by up to 15%. In the busiest view about 16 ms goes on geometry and
shadow whatever the resolution, so fewer pixels buy less than they should; rain there stayed at 26-28 even at 1080x608. A simpler edge fog was
built and dropped: it saved 0.5 ms.

#### Even frames

A 60 Hz screen can only keep a frame up for a whole number of refreshes, so 60, 30 and 20 fps are even
and nothing between them is. Until 2026-12-26 this TV's display link asked for 60 and the GPU made
29-42, so frames were up for one, two or three refreshes in no order. That is choppy at any average.
Now, on this TV only:

- **The link asks for 30** (`TV_FPS_LITE`), whatever the Quality row says.
- **A frame is up for two refreshes at least** (`holdFor`, `present(afterMinimumDuration:)`).
- **In dry weather each frame is given the refresh it goes up at** (`Render/FramePacer.swift`): three after
  its link callback, or the first it can make once the GPU is done, and never less than two after the frame
  before. That starts once a second of frames has averaged two refreshes and stops when one is lost, for 10 s
  at first and up to 60. In the wet and in snow no frame is paced, and it is the line above alone.
- **The sim takes whole steps.** The link's interval is rounded to whole refreshes, so a frame never
  runs one step and the next three.

The once-a-second log has `held 2x29 3x1`: frames by how many refreshes each was up for. One number is
smooth. On an Apple TV it comes from the drawable's `presentedTime`; on the phone and in a simulator,
whose SDK has neither that nor `afterMinimumDuration`, it is worked out from when the GPU finished.
`-fps 60` is the old behaviour, for a before and after. `-lite 1` gives a simulator this pacing, all
but the hold.

The least hold alone is nearly even where the GPU keeps up, and once was not: at the end of a storm the GPU
took 26 ms and frames were up for 1, 2 and 3 refreshes (42 / 210 / 46). Pacing every frame was tried on the TV
on 2026-12-29 (seed 296, downtown, the whole run's frames):

| | least hold alone (`-pace min`) | every frame paced |
|---|---|---|
| sun, frames up for 1 / 2 / 3 refreshes | 5 / 380 / 5 | 0 / 390 / 0 |
| sun, callback to screen | 100 ms | 67 |
| storm | 26.3 fps, 2x356 3x139 | 21.7 fps, 2x210 3x92 4x101 |

So it is right for sun and wrong for a storm. A storm takes the GPU about 37 ms a frame and leaves it no rest,
so no timing can make 30 there. A paced frame is handed over only once the GPU is done, and then needs more than a
refresh to go up: of 389 handed over 8-16 ms ahead none made it. With its present sent along with its commands
a frame goes up 6 ms after the GPU ends. Hence no pacing in the wet, `LEAD`, and stopping at the first loss.

`tools/pacetest/run.sh` replays that day's frame costs (`recorded.txt`) and made-up ones through the pacer,
with and without it, and fails if it does worse. With those two numbers it gives the TV's storm back: 2x356 3x141. It
shows no gain from pacing in sun, which the TV did: the TV's own unevenness there is not in the model.

The pacer as it is now, on the TV later that day at the same spot (`tools/tvfps.py <dir> verify`, one run each,
with the river's railings out of the puddles, below):

| | paced in dry weather only | `-pace min` |
|---|---|---|
| storm, parked | 26.6 fps, 2x377 3x125 9x1 | 26.6 fps, 2x377 3x124 10x1 |
| rain, driving | 29.4 fps, 1x4 2x526 3x25 6x1 | 29.8 fps, 1x2 2x552 3x8 8x1 |
| sun | 30.0 fps, 2x390 | 29.9 fps, 2x389 |
| sun, callback to screen | 67 ms | 84 |

In the wet the two do the same thing, so their difference in the rain drive is one run against another. In sun
both were even this time, and what pacing gave was one refresh less from callback to screen. **A parked storm
downtown still does not make 30:** 37 ms a frame, where 33 is the most that would. Once a second the log
has `[pace] paced|aside lag ... slips ... skips ... misses`, and `-pacelog 1` prints every frame's times at the end of a
run: submitted, GPU done, given, shown.

On the TV, 2026-12-26, taxi driving, 35 s a run (share of frames up for 1, 2 and 3 refreshes):

| scene | even 30 | `-fps 60` |
|---|---|---|
| sun | 0 / 100 / 0 | 42 / 58 / 0 |
| downtown with the river in view | 0 / 99 / 0 | 41 / 59 / 0 |
| rain | 0 / 83 / 17 | 1 / 83 / 16 |
| storm, downtown | 1 / 80 / 19 | 1 / 86 / 13 |

Rain and storms draw about 28 fps, so they miss 30 and stay uneven. `-passtime` downtown: main 30-32 ms
in sun and 37-38 in a storm, the puddles' mirror 6 on top, shadow 4.1 in both.

**What this TV no longer sends** (`lite` only, no pixel changed: 14 stills of rain, storm, sun and
snow, taxi parked and sliding, in three cities, before and after with `tools/macstill`):

- triangles turned away from the pass's eye, and in the puddles' mirror those under its clip plane
  (`faced`). The play camera and the sun never turn, so each tile's index list is made once, all of a
  view's on a background queue, and used from the frame after (`[native] trimmed lists ready`). They
  were made one a frame at first: 428 of them, so a 9 fps timing run ended with a third in use. A replay's camera, a moving node and a swaying tree get the whole tile;
- instances off the screen (`bodies`): a pool is the whole city's cars, and the shadow and the mirror
  drew it all too. Drawn as ranges from `baseInstance`, so the buffers are untouched;
- tyre marks that have faded out, and marks at all in the mirror where they face only up;
- rain nobody can see (`WeatherLayers.falling`): streaks off the screen or past the cell's edge, and
  splashes between two landings, which are 84% of them.

| triangles, downtown in the rain (seed 296, step 3000) | before | after |
|---|---|---|
| mirror | 89,517 | 29,921 |
| main, the city | 118,895 | 58,643 |
| main, streaks and splashes | 25,518 | 3,602 |
| shadow | 68,131 | 32,669 |

On the TV (2026-12-26, `tools/tvfps.py <dir> short`) they took the sun's GPU time from 30 to 24 ms for
twelve seconds, then it went back to 29, in the second the roadworks were placed. It was not the roadworks:
in `sun-works` and `sun-no-works` the GPU took 28.6 and 22.9 ms from the third second on, twelve seconds
before any were placed, and nothing moved when they were. Both held an even 30. The likely reason is the GPU
running at a lower clock when it has time to spare, so in sun read `held`, not `gpu med`. In rain they gave half a frame a
second (23.3 to 23.9): that is pixels, below. `-faces 0` and `-fewrain 0` turn the first three and the last off. `-tricount 1` prints the counts, by pass and draw,
with a still.

**The wet ground, in parts.** Rain downtown takes 42 ms a frame at 1260x709 with the cuts above, and 33
is the most an even 30 allows. `WeatherWetLite.h` is the wet ground's shader again with parts that swap one at
a time, under function constant 11, so `lite` only; every other device compiles `WeatherWet.h` as before
(nine phone stills, 0 pixels changed). `-rain <n>` adds them up:

| n | part | in play |
|---|---|---|
| 2 | the mirror's smear in 4 reads, not 9 | no |
| 4 | the smear drawn once at the mirror's own size, then one read (a second in puddles) | yes |
| 8 | the ripples drawn once a frame into a 256-texel tile, 16 cells a side, and read from it | yes |
| 16 | nothing worked out for walls, dry ground and ground too little wet to show it | yes |
| 32 | the noises off the lattice map, and a squall's edge only near its edge | yes |
| 64, 128 | to time only: no wet ground at all; no mirror drawn or read | |

On the TV (2026-12-26, overhead rain, worked out from `held` after the third second):

| | before (`-rain 0`) | 16 + 32 (`-rain 48`) | in play (`-rain 60`) |
|---|---|---|---|
| 1260x709, pinned, no 30 to round to | 40.1 ms | 36.1 | 33.9 |
| 1260x709, as played, rain / storm | 39.9 / 40.0 ms | | 34.1 / 33.6 |
| 1440x810, as played, rain / storm | 45.9 / 46.0 ms | | 37.6 / 37.9 |

Two runs of one build came within 0.1 ms. Told dry at run time the frame is 32.4 ms, so `all` has 6.1 of
the 7.7 ms this shader can give. No streaks and splashes saves nothing, no lens drops 1.0. Parts 2, 4 and 8
alone, 64 and 128 are not timed: that sitting ran out of time. A part's first launch may compile for more than a minute.
In the storm run's last six seconds the GPU took 26 ms and frames were still up for 1, 2 and 3 refreshes
in turn: that is pacing, not cost, and its cause is not known.

Parts 16 and 32 move some pixels by at most 7 levels of 255. The mirror and ripple parts look
a touch softer and fainter, and Tyler chose them from a side by side (2026-12-26). Only the ground's own draws compile
the block now, 5 pipelines of 43 downtown, so the largest pipeline fell from 389 to 350 MB in `metal-tt` for
`applegpu_g9g` (3.7 s either way; `metal-tt` itself is 100 MB of that). `-streaks 0`, `-splashes 0` and
`-lens 0` drop those draws, and `-raindry 1` tells every pixel at run time that it is dry: if that is as
fast as `-rain 64`, the GPU does skip a branch's work. `tools/tvfps.py <dir> rain` times them all, about 11 minutes.

**The same storm got 3 ms heavier with the new city.** 34.0 ms a frame on 2026-12-26 and 37.2 on 2026-12-29,
pinned at 1260x709 with nothing paced, thermal nominal both times. The city was baked again in between (wider sidewalks, the
sandbar river, hydrants, benches), so the same spot shows other things: 47k triangles in the main pass
were 63k. On a Mac's GPU, as `lite` (1.36 ms to 1.52), the older code with the newer city costs as much as the
newest code, the gap is the same at a quarter of the pixels, and hiding the river's shell, sandbar and walk
ramps takes away about half of it. That points at shapes and not at the shaders, but a Mac is not this TV: it is not proven there.

**Tried and left out: the city's shadows kept** from frame to frame, with the movers in a map of their own.
37.2 ms a frame with it and 37.2 without (2026-12-29, pinned), for 16 MB and one more shadow read a pixel.

`-mirrorevery 2` draws the mirror every second frame. **Off, and not worth turning on:** while the
taxi drives, the camera moves up to 25 pixels a frame (at 1440 wide), so on every other frame each
reflection stands that far off its building and then jumps back, 15 times a second.

**The governor waits four seconds** into a run on this TV (`SETTLE_LITE`). It judged the first two,
while textures and pipelines were still arriving, stepped down to 1260x709 and stayed there for the
30 s a step up takes.

**The river's walls, walks and railings are left out of the puddles' mirror** on this TV (`lite`; `-rivermirror 1`
puts them back). The sandbar river's shell is thousands of small triangles where the straight channel was hundreds, and at a
quarter of the frame's size all a puddle shows of them is a thin railing. On a Mac's GPU, as `lite`, they were over half of what the river
costs a storm. Without them it is 1.03 ms for 1.06 at 630x354, and about as much less at 1260x709. Six
stills along both banks changed by 22 levels of 255 at most, 616 pixels of 1.2 million by more than 8 in the worst;
other devices draw as before. The sandbar and the banks' trees still reflect. On
the TV, a pinned storm: 36.6 ms a frame without them and 37.0 with (2026-12-29, one run each).

`-passtime 1` prints GPU time per pass. It waits on each frame, which lets the GPU clock drop, so it
reads high: use it to compare passes, and a run without it for the frame rate. `-cull 0` and `-hsr 0`
turn off the tiles and the discard split. `-crash` with `-fixedstep 1` ends in the busiest view.

### The first launch on the 2017 Apple TV

Its first launch compiled for 134-136 s. The app now carries that GPU's compiled pipelines,
`a10x.binarchive`, and a fresh install reaches the game in about 2 s: 65 pipelines from the
archive, none compiled.

- **In git packed:** `Data/a10x.binarchive.tar.xz`, 1.4 MB for 45, with `Data/a10x.sums` beside it.
  The TV build's last phase copies it in packed, as `a10x.pipelines` (`tools/a10x.sh bundle`), so a
  clean clone has it. A file that is not its committed SHA-256 fails the build. The phone's app does
  not carry it.
- **Never bare in the app.** The app unpacks it into `Library/Caches` on its first launch
  (`unpackArchive`, `Renderer.swift`). Metal writes a Mach-O, and the codesign of an *export* takes any
  Mach-O in the bundle for code: "operation inapplicable or not supported for this type of code". The
  archive itself is green, so an unsigned or development build does not show it. Xcode Cloud's first TV
  builds all failed this way (build 537, 2026-12-26).
- **A stale one is slow, never wrong.** Metal matches a pipeline by its functions and state, so after
  a shader change the changed ones miss and compile. The log counts them:
  `[native] pipelines from the archive: 65, compiled: 0`. A tvOS update may also turn it away; that is untested.
  The build warns, `STALE a10x.binarchive`, when any `.metal` or `.h` under `Render/` differs from what
  it was harvested from, and separately when `default.metallib` does. It cannot see a change to the
  function constants or the pipeline state in Swift: the log line is the proof.
- **Another Xcode may miss.** The harvest is from Xcode 27.2 (27B52). A clean clone elsewhere on the same
  Mac compiles the same `default.metallib` to the byte. Xcode Cloud's workflow picks its own Xcode, and whether another version's functions
  still match is unproven. On the first TestFlight launch, look for `compiled: 0`.
- **To make one**, on the TV: launch with `-harvest 1 -archive 0`, wait for `harvested`, copy
  `Library/Caches/a10x.binarchive` off with `devicectl device copy from --domain-type
  appDataContainer`, keep only the GPU's slice (`xcrun metal-lipo -thin applegpu_g9g in -output
  a10x.binarchive`), then `tools/a10x.sh pack a10x.binarchive <the harvested app>/default.metallib` and
  commit the two files it writes. A harvesting launch leaves the system's own shader cache empty, so the next
  launch is a true cold one.

A launch with `-play` skips the startup screen, so on tvOS it shows "Mixing the paint" on black
until the city is up; it was plain white.

## Handoff (2026-12-15: every slice merged and running in the simulator)

Written for whoever picks the port up next. Slices 0–3 are done; slice 5's traffic, cops,
collisions, drawbridge, boats, L train, street props and people are merged; the effects and
ambient motion (`GameFx`) and the fare loop (slice 4's core) are merged, wired into `Game.tick`
and looked at in the simulator, with the crystal's pie, taps on riders, the route band and the
in-run HUD (slice 7's `UI/`, merged from `native-ui`). The opening, the sound (slice 6) and the
run flow (`native-modes`: the title, the backstory, Story days, Arcade waves, the run-end card,
pause) are merged and wired: the app opens on the title. The street life, the weather, the crash
(wreck, blast, thrown driver, replay, iris) and the story events (robbery, bank job, patrols,
helicopter, street race) are merged and wired too, each looked at in the simulator. All on `claude/project-thread-3h9ab3` (worktree
`~/Code/sim-taxi-metal`; leave the main checkout alone).

**Budget (Tyler, 2026-12-15, later the same day): relaxed.** Up to about four porting agents in
parallel, `npm run check` once per merge.

**Next, in order.**

1. The LOOKs left (see "The small looks" for the list and why each is still open). (The errands
   are wired: `Game/Errands.swift`.)
2. The Release build on Tyler's phone, then a frame-time pass there (`?perf`'s native twin).

When all eight slices are done: build Release (with `Config/Dev.xcconfig`) and install `com.twanlass.rocketrides.native` on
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
- **The simulator:** iPhone 17 Pro on iOS 26.5, `B656FF76-6644-46FC-913B-22E81FACDB01`.
- **Build:**
  `xcodebuild -project native/RocketRides/RocketRides.xcodeproj -scheme RocketRides -configuration Release -xcconfig native/RocketRides/Config/Dev.xcconfig -sdk iphonesimulator -destination 'platform=iOS Simulator,id=…' -derivedDataPath native/RocketRides/build/sim CODE_SIGNING_ALLOWED=NO build`. **Every build on the Mac passes `-xcconfig …/Config/Dev.xcconfig`** (the development id; [TestFlight](#testflight)), device installs included.
- **After adding a Swift file:** run `cd native/RocketRides && xcodegen generate`.
- **The generated inputs:** `node tools/bake.mjs --url http://localhost:5199`,
  `node tools/simstate.mjs`, `node tools/kit.mjs` and the rest regenerate `Data/`. Committed, as is
  the `.xcodeproj` ([TestFlight](#testflight)).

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

## The Y, the V and the square

Ported 2026-12-22, from the web's [Y](city.md#the-y-intersection), [V](city.md#the-v-intersection) and
[little flatiron](city.md#the-little-flatiron-and-its-square).

**The app's city changed for it.** The app ships one baked city. It was shot mode's (seed 71624), which
has room for a Y and none for a V, so it is now **seed 296**: the Y at 4,5, the V at 1,1 across the
river from it, and the same mix of districts otherwise. `tools/nativecity.mjs` holds the number and
every bake, state and trace tool takes its default from it; `Game.citySeed` has to say the same. A
measurement in this file that names city 71624 was taken on the old one.

- **What is baked.** The ground, the flatiron and the greens come with `city.bin`. `sim.json` carries
  the network with its arcs, and `bends`: where each moved junction stands, which arms are bent, which
  corners are no place for a pin, which junctions fork, and each skewed mouth's reach.
- **What Swift asks.** `nodeX`/`nodeZ`, `isBentSegment`, `isBendEnd` and `isCornerBent` (Sim/Grid.swift)
  mirror grid.js. Anything placed at a junction asks the first two; fares, parcels, the building fire,
  roadworks and the race keep off by the rest.
- **Joystick mode** follows the arc: `FreeDrive.streetYaw` and `LaneSeg.bent`, and `FreeCollider`
  takes its road edges as short straight pieces (`game.json` `edges`), so a bend is a run of them.
- **The square's furniture** is in `StreetProps.swift` with the post box and the hot dog cart. A café
  table is two meshes in the kit, with its stools and without (`streetprop-cafe-spent`), because the
  app shows and hides nodes where the web swaps a geometry.
- **Not needed.** The street tap (`streetAt`) is not ported at all: Joystick mode has no route taps.
- **The V's flower beds** came out on 2026-12-26 without a kit re-bake: their triangles in the kit's three
  `props` variants were made degenerate in place, so sizes, offsets and draw keys are as baked, and their
  three hits left `ambient.json`.
- **`city.bin` was re-baked the same day** for that and for the tufts on the junctions' lawns; `props` and
  `grass` were the only draws that changed. Its `props` draw keeps its **old key**, because the committed
  kit's `hides` name that mesh by it: with the new one a holiday or snow city would draw both. Bake the
  kit after the city, as ever, and the keys agree again. The kit's `treeSway.props` runs lost the beds' three
  (720 vertices) a few hours later: until then the app found the counts apart and no trunk or crown swayed.
  `tools/nativedata.mjs` (in `npm run check`) now holds the two files to each other. It also found the
  manholes' key out of date in all three `hides`, so those covers were drawn twice, one exactly on the other.

## The rink's free skaters (port of #973)

The holiday rink skates freely, as the web does since 2026-12-22 ([rendering.md](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs)):
three or four skaters, the first two girls, the first a show-off doing spirals, jumps and spins.
`Game/Rink.swift` carries both rinks, `createFreeRink` as `initFree`/`updateFree` with the rng drawn
in the web's order, and the lanes behind `classic: true` (`?skating=classic`), which
`tools/peopletrace` pins on both sides so its trace still compares. `Person.iceTrick` is the web's.
A girl is cloned from `rink-girl-<coat>-<hair>-<hairdo>-<muffs>`: `tools/kit.mjs` bakes all 100
(5 coats, 5 hairs, long or ponytail, white or pink muffs) beside the 25 plain specimens, which took
the kit from 45.2 to 49.7 MB. Ported and baked in the cloud, **uncompiled**: the re-bake of
`city.bin`, `kit.bin` and `game.json` also brings in #966's gas station (the only city draws that
changed), since re-baked again for [the Y and the V](#the-y-the-v-and-the-square).

## The taxi's suspension (port of #985)

Joystick mode's lean out of a turn and the road bumps in both modes
([traffic.md](traffic.md#the-taxis-suspension)): `FREE_ROLL`, `ROAD_BUMP_*`, `bumpHash` and
`suspensionOn` in `Sim/Traffic.swift`, the two blocks beside the corner spring in
`Sim/TrafficUpdate.swift`, `Car.leanYaw`/`bumpAt`/`bumpN`. Render-only, the same arithmetic as
the web. `Data/reels.json` re-written (`node tools/cliptrace.mjs --reels`), since the move-card reels
carry the body pose. Ported in the cloud, **uncompiled**.

## The kerb lean (port of the Joystick kerb lean)

`FreeDrive.swift` lifts each wheel on its own (`KERB_TRACK`, `wheelLift`) and writes `Car.kerbRoll`
/`kerbPitch` beside `kerbLift`; `TrafficUpdate.swift` puts them on the taxi's rotation after the
sagitta lift, as traffic.js does ([traffic.md](traffic.md#the-taxis-suspension)). Ported in the
cloud, **uncompiled**.

## The lawn under the tyres (port of #991)

`TaxiFx.turfTyres` is main.js `turfTyres`, called between the pond and the dust: ruts in a third
mark pool (`turf-tracks`, `TaxiFx.makeTurfTracks`; `SkidMarks.add` takes the mark's `y` now, so a
rut lies on the lawn a kerb up), clods and clippings in `Game/Turf.swift` (game/turf.js, the rng drawn
in the same order, `citySeed + 79`), the treads' mud printed on the road off a lawn (`onRoad` from
the free-drive collider), soil-coloured dust a kerb up, and `Car.rough`, which `TrafficUpdate.swift`
reads in the road-bump block as traffic.js does. Off in snow deeper than 0.3 (`snowLevel`).

**The lawns are a bake, not a port.** The web's `onGrass` rasterises every surface the lawn shader
paints out of the built scene (city/grass.js `lawnMask`) and ORs in the hand-listed lawns, which the
app cannot rebuild. `tools/lawnstate.mjs` samples the answer off the live game at the centre of every
cell of `lawnMask`'s own 0.25 grid and merges it into ambient.json as `turf` (row runs) with the
turf's palette colours; `LawnMap` reads it. Re-run it after a seed change.

**The kit was grafted, not re-baked.** A full `tools/kit.mjs` run would bring in every web change
since the last bake (#998's candy cane, #999's cash pile, #1002), which the app has no code to pose
and would draw standing. `tools/kitgraft.mjs --names turf,turf-tracks` loads the kit's own city and
run, dumps just those two pools and grafts them under a visible `graft-turf` group in the committed
kit; the next full bake carries them the ordinary way (`turf-tracks` is in bake.mjs `MOVES_LATER`).
`graft` moved from kit.mjs to rrsc.mjs for it. Ported in the cloud, **uncompiled**.

## The Joystick drift on ice (port of #1002)

`FreeDrive.swift` slides the way `driftIce` does ([gameplay.md](gameplay.md)): the course comes round to
the stick, the nose hangs inside it, a tap of the brake is only a brake, and a graze runs on along the
wall. The handbrake it replaced (`driftHoldGrip`) is gone rather than kept behind a switch, and `catchTop`
is not ported, being 1 by default. The web's `DRIFT_LEAD` is `BRAKE_LEAD` here: `TrafficMoves.swift`
already has a `DRIFT_LEAD` of its own. All 18 scripts of `tools/freetrace.mjs` match the web to 1e-8,
**compiled on Linux** (below), not yet on a phone.

Since: a tap is under 0.12s (`driftHoldMin`, was 0.2), and a drift kick flies off a bridge on the gas as well
as on Loco (`kickInHand`, `onPedal`), both as the web. And a drift ends by itself after 3.5 s, kicks as the brake is let go (`paidLetGo`) (`driftHoldMax`,
`pressSpent`) and kicks at one speed (`DRIFT_KICK`), the wheels' charge and the chain only holding it longer.

## Timed shifts and the one Play (port of #988)

`Waves(timed: true)` is the app's Arcade: `Waves.swift`, the buzzer in `FareSystem.update`, the clock and the
"2 more!" warning in `ShiftBar.label` (which the HUD draws from), the patrols by shift. `-wave N` opens on shift
N, unranked. The title has one Play (`Days.modeAtBoot`); launching with `-story classic` brings Story back.
`errand` holds the break's countdown while the garage has the taxi. What a break offers beside
the garage is [the off-duty events](#the-off-duty-events-port-of-997). A rider aboard at 0:00 is lost, quota in or not. `tools/faretrace.mjs` runs six timed
scenarios and they match, with the web's special riders off (no port of those here yet). Its driver had been stuck at the first junction since #964 (a lane shorter than its step
handed the car back one), so the older scenarios say something again too: they showed the app keeping
fractions of a second on Story's rider clocks, now whole seconds as the web's. What still differs is the
boarding figure by 0.006, which is the new taxi body's door.

## The end of a shift and the Shop button (port of #1011)

`Game/ShiftDone.swift` is the beats, the count and the rules (`shopOffered`, `jumpToShop`);
`UI/ShiftDoneView.swift` draws both. The screen's clock is stepped by `Game.frame` on wall time, which slows `tick` by
its scale and steps nothing while it is black, so it also holds under the pause, and the pause menu is
drawn in its place. A wreck or the run's end on the way down takes it off. The wave event carries the rider
lost with the shift as its `fare` (the web's `lost`), and the flow's compact card is off while the screen has the job
(`RunFlow.ownShiftScreen`).

The button is not a SwiftUI button. It is pressed with a third finger while the stick and a pedal are held, so
`ControlsInput` takes it with those two, on the lift, and `ShopButton` only draws; `-uipreview selftest` covers
the three-finger press. Both apps' buttons are the web's torn scrap (`ShopScrap`; `-shopbutton classic` is the pill). The jump is the web's: through black to the drive in (`Opening.ride`,
`-shopride classic` for none), then to black, `Opening.goInside()`, and the room's own
cut finds the screen already black. Every cut is stepped a frame at a time (`WipeBeat`), holds its black until
three smooth frames have been drawn behind it, and stops at 0.997 black: under a layer at a full 1 `nextDrawable()` waits
out its whole second. It needs what a visit needs (the kit's garage room and the deck), which the Apple TV has too: its
button (`PadShopButton`) prints the pad button that presses it. `-shiftdone classic` is the compact card. The rules compile and trace on Linux; the two UI files were
only parsed there, and are **uncompiled**.

## The start of a shift, and shift 1 at once (port of #1022)

`Game/ShiftStart.swift` is the beats, the count, the flight and the rules (`beginFirstShift`, `updateShiftStart`);
`UI/ShiftStartView.swift` draws it. It runs as [the end of a shift](#the-end-of-a-shift-and-the-shop-button-port-of-1011)
does, on `Game.frame`'s wall time, and `RunFlow` emits `.shiftStart` in place of the compact card (`ownShiftStart`).
The big bar is the HUD's own `ShiftBarView` drawn at `k` times its size (`Big`), not scaled up, which would blur it; the
HUD's is hidden while it stands in (`shiftBarAway`), and where it waits is arithmetic on set line heights. The tap that skips
to the flight is only listened for: `ControlsRecognizer` sees every touch on the window and reports it (`touchDown`).

Shift 1 starts as the taxi is handed over (`Waves.begin`), its first rider counts, and `Tutorial.skipRider` drops the
"Hey! Taxi!". A player who has never finished a ride (`simTaxi.firstRideDone`, or a saved score with a fare in it) keeps the untimed
one. From Play until that shift's strips are gone the controls are hidden and dead (`firstShiftComing`),
and as they go the nearest rider calls "Hey! Taxi!" (`Hail` in Tutorial.swift, web game/hail.js). `-shiftstart classic` and `-firstride classic` are the web's toggles; the stills aids get neither. On the Apple TV ✕ skips it.

The `timed-begin` run of `tools/faretrace.mjs` matches the web exactly, and the beats to 1e-16, on Linux. It builds
for iPhone and Apple TV, and in the simulator (`-wave 3`) the bar lands on the HUD's with no visible jump. Not yet checked: its pace on
a phone, the tap that skips it with a thumb on the stick, and a new player's shift 1.

## The torn strips and the front page

Both default screens of a timed run ([gameplay.md](gameplay.md#survival-waves), [the front page](gameplay.md#the-front-page)).
`Game/ShiftStrips.swift` is the strips' beats and their clock, stepped by `Game.frame` on wall time as the black screens
are, with the failed strip's wait (`holdForStrip`: the flow's banner is held until the strips leave).
`Game/Headlines.swift` is `headlineFor`. `UI/NewsprintViews.swift` is what the two views share: the faces (`Press`), the
torn sheet, the 844 x 390 or 390 x 760 stage. `UI/ShiftStripsView.swift` and `UI/FrontPageView.swift` draw them.

The page needs two pictures the web copies off its canvas: `App.askForPaper` draws one frame offscreen as the run-end
still does, keeps it as the city behind the page, and prints the ending's still. The reel's frames are printed on the GPU
as they are presented (`Render/Print.metal`, `Renderer.frame(layer:print:)`), and in colour when full screen. Once the
city is copied the main layer stops drawing. `-shiftstrips classic` and `-frontpage classic` are the web's toggles.

The garage's pages on what was just bought are `UI/ShopPageView.swift`, over the deck while `HUDModel.shopPage` names a part.
`GarageRoom.teach` says when, `GarageDeck.cover` holds the deck still and takes the tap or the pad's button, and
`PartsWire.shopLesson` is which: the chrome wheels' once a run, the oil slick's and the fake siren's once ever, in the app's
defaults. The clips are the web's own files in `hud/`, decoded a frame at a time. On Apple TV the item's first step says "Press".
`-driftpage classic` and `-itemhelp classic` are the web's toggles.

## The shift timer that turns into an alarm clock (port of #1067)

The default is print: `UI/ShiftPaperView.swift` draws the time and the count on a scrap of the front page, with the rules and the
clock below (`-shiftpaper classic` is the checkers).

`Game/ShiftClock.swift` is the rules (`ShiftMeter.mood`, `checkerWidth`) and the clock's motion (`ShiftClock.pose`, `frame`,
`faceMatrix`); `UI/ShiftMeterView.swift` draws the number, the checker strip and the clock. The clock is the web's own
flipbook, `assets/hud/shiftclock.webp`, bundled as the folder `hud/`, decoded off the main thread when the number goes red or the quota is in.
`HUDModel.shiftBar` still carries whole seconds; the fraction the clock moves on is in `ShiftMeterLive`, which publishes
nothing until half a second before the clock, so the rest of the HUD is not redrawn each frame. The start screen flies this
one in place of the notched bar. `-shiftclock classic` is the notched bar (`ShiftBarView`), which untimed waves keep.
Builds for iPhone and Apple TV and seen in the iPhone simulator through the buzzer; not yet run on a phone. The poses match
the web's to 1e-9 on Linux.

## The slow-motion miss

`Game/NearMiss.swift` holds the numbers and the shot, `UI/NearMissView.swift` the two lines. `FareSystem` decides at the
buzzer (`state.nearMiss`), `Game.frame` slows `tick` and rolls the taxi by hand (a crashed taxi is posed by neither the
traffic nor the damage rig), the ending's camera steps on wall time, and `CrashWire`'s end spot moves from the gap to
the ring when the iris starts. `-nearmiss classic` is the plain miss. `tools/faretrace` has two such misses in its timed
scenarios (64 and 78 ft) and matches the web. Compiled for the iPhone and the Apple TV and seen in
the iPhone simulator, with the fixes from its first run (the shift bar away, words after the camera, the card's reason on
two lines). Its run-end card is unseen on the Apple TV.

## The cash pile (port of #999) and the candy cane route (port of #998)

`CashStack.swift` is the pile's motion and projection, answering with flat strips; `CashStackView.swift` draws
them in a SwiftUI `Canvas`, once beside the counter and once over the whole screen for the notes in the air. It is
fed the game's clock from `GameBridge`, so it holds with the game. 2,404 frames of the motion match the web to 0.01 of
a pixel, **compiled on Linux**; the drawing has not been compiled. `=side` is not ported.

**The bill's print is baked, never drawn in Swift.** `src/game/billart.js` is the one drawing. The pile cuts it out
of `bill-sheet` in the asset catalog, and the robbery's notes and bundles (`CashTrail.swift`) wear the copy in the
kit, as their draws' `map`. After a change to it, run both: `tools/uiassets.mjs --only bill` and
`tools/kitgraft.mjs --swap cashtrail-notes,cashtrail-bundles --adapter swiftshader`.

The candy cane is `RouteLine.setCandy`, on while `fares.job()` is Santa: `uCandy` rides in `pond.z` to the band's
branch in Shaders.metal, and `Renderer.additive` swaps the band's draw to its `normal` twin, built with the others at
boot. Every band carries `pinch` in the colour's third channel now, so the arrowheads cross a bend unbroken too. The manhole
covers' drop under the band is geometry and arrives with the next bake. `-candycane classic` paints him the clock's
colour. The shader is **uncompiled**.

## The stick under the thumb

`Game/Joystick.swift` has the web's three ways of holding the stick (`StickMode`,
[gameplay.md](gameplay.md#the-touch-stick)): Float by default, and the Stick row among the hidden Settings
rows, live; `-stick float|follow|classic` pins one for a launch. The Drive panel's Throw and Dead zone
sliders are the web's alone. 1,200 moves of a scripted thumb, 400 in each mode, give the web's push, knob
and well to nine decimals.

The app also defers the system's bottom-edge gesture now (`defersSystemGestures` in `App.swift`), as the web
shell always has: the pedals stand 23 points off that edge, and the stick's press area comes within 7.

## Compiling the logic in the cloud

A cloud container has no Xcode, but everything without UIKit or Metal in it compiles there with Swift's own
Linux toolchain and a small stand-in for `simd` (`tools/linux/simd.swift`). The toolchain comes out of the
official `swift:6.0-noble` image on Docker's registry; `tools/linux/get-swift.py` fetches and unpacks it to
`/opt/swiftroot`, and `tools/linux/env.sh` builds the stand-in. Then a trace tool's `build.sh` command runs
with `-I /tmp/swx -L /tmp/swx -lsimd` added; `tools/linux/build-faretrace.sh` is the fare loop's, on all of
Sim/ and Game/ (with empty stand-ins for the UIKit and QuartzCore that Game/ names), so it is also the check
that `Game.swift` still compiles. About two and a half minutes. Delete the old binary first: a failed build
leaves it there, and it traces the old code.

## The bridge jumps, on physics (port of #1033)

The drawbridge in Joystick mode flies on the taxi's own speed and the leaf's own angle, and the flip is gone in
every mode ([river.md](river.md#the-bridge-jumps-on-physics)). `planJump`, `climbStep` and `clearsGap` are in
`Sim/Air.swift`, the pose and the landing in `Sim/TrafficUpdate.swift`, the climb, the runway and the arms that stop a
taxi too slow for the gap in `Game/FreeDrive.swift`, and the lighter slow-mo in `Game/CrashWire.swift`. The web keeps
one plan field with a `phys` flag; here the physics flight is a `JumpPlan` of its own, `Car.jumpPlan`.
`setBridgeAir("classic")` is the old flight. The arches flew on it for a day and are back on `planBigAir`, as on the web.

**Proof**: the `bridgejumps` script of `tools/freetrace.mjs`: sixteen jumps over the drawbridge (leaves rising, falling,
low, flat, and two too slow, stopped by the arms) and both arches, both ways, 4,800 frames, worst 8.5e-13. The rails'
jumps are in `simtrace`'s `stunts`, worst 6.8e-13. `CrashWire`'s slow-mo is compiled, not traced. Not seen on a phone.

`stunts` had named the drawbridge's street in the app's old city and crashed on both sides; it names seed 296's now.
**The barrel roll and its wind.** Big Air off an arch rolls (`rollPlan` and `airRollAt` in `Sim/Air.swift`, on
`AirPlan`). `Game/AirTrails.swift` is game/airtrails.js, the two streaks off the back corners: a mesh
the game rewrites, on a copy of the plane's streamers' node for the material, so no bake is owed. `-airtrails classic`
flies without. Traced: `ambienttrace airtrails`, 480 samples, the same to the last bit; the roll is in the pose `freetrace` compares.

`GasBoost` is in `Game/Upgrades.swift`, beside its `gear`, so that `tools/freetrace` builds again.

## The gas station's boost (port of game/gasboost.js)

`GAS_RUSH` is in `Game/DriveThru.swift`, `GasBoost` and what it does to the drive (`gear`) in
`Game/Upgrades.swift`, and `Game` owns the one clock (`gasBoost`), steps it beside `boost` and lays it over the
garage's parts. `LocoFlame` has the blue plume, and `GasBoostArc` in `UI/ControlsView.swift` is the fuel arc as its
clock: the app had never drawn that arc, its tank being bottomless. `?gasboost=classic` is not here.

**Proof**: `tools/errandtrace` from the gas station's kerb, compiled in the cloud: the lot, the traffic, the
charge and the events match the web to 1e-9 up to the depot's visit. That visit now starts 0.17 off the web's, which
it did before this: the start pose has moved on the web since the app's data was baked. **Uncompiled**: `Game.swift`
and the views. Not seen on screen.

## The robo-taxis in Arcade's shifts (port of #993)

The three bodies and what a ram does to them came with #1084 ([below](#the-three-robo-taxis-port-of-1084)).

`Game/RoboTaxis.swift` is game/robotaxi.js: as many are out as the shift plan says (`ShiftPlan`
in Game/Waves.swift, `shiftRobos`), from shift 4 on quicker and shorter at the kerb each shift. Each hunts a waiting rider by road distance,
claims them, boards, drives them to their drop-off and pays nobody. Nobody is taken off duty.

- **The ram**: `CrashWire` calls `disable` on a robo-taxi the taxi hits: it stands down ten seconds with
  its lamps blinking orange, and a rider aboard is thrown onto the pavement ahead of the taxi
  (`FareSystem.robotSpill`, `Fare.spilled`). A wreck spills them too. Picking that rider up is the
  `snatch` combo (one it had only claimed is not, as the web's default).
- **Drawn**: the body, the cyan pie over an occupied
  one, the sparks, the ghost outline.
- **The belly band's trace** is a shader effect of its own (`EFFECT_ROBO_BAND`). The web reads it off an
  `aTrace` attribute the kit does not carry, so the app derives it from the vertex's x and z, within 0.013
  of a lap of the web's.
- **Rationed street**: `ShiftPlan.street` is the web's `streetFor`, and `RoboTaxis.hailer` its `hailer`
  ([gameplay.md](gameplay.md#the-shift-plan)). The heads over a robo-taxi with somebody aboard slide to the edge of the
  frame with the riders' icons (`EdgeMark` in UI/GameBridge.swift). `-robokerb classic` is `?robokerb=classic`.
- **Debug**: `-robotaxi soon` brings them on from the start, and `-crashguest robo` stages a wreck with one.
- **Not ported**: the claim ring on the road (the rider race never draws it) and the first-lock
  follow-cam's half-a-block spawn (`?lockbeat=classic`, off by default).

**Proof**: `native/RocketRides/tools/streettrace/run.sh robotaxi`, the real traffic and the real fare
board through shifts 3 to 8 and back to 5. Over 385 seconds: 16 riders stolen, 5 delivered,
11 spilled, 17 rams and 3 wrecks; 899 394 lines, state 2.8e-13, nodes 3.8e-6 (the numbers from #993's pod).

**Uncompiled**: the shader, `GameBridge.swift` and the renderer's side; the logic is compiled and traced in
the cloud. Not seen on screen.

## The heat getaway (port of #1000)

The robbery's getaway is the web's ([gameplay.md](gameplay.md#losing-the-police)): no checkpoints, a heat meter
that only falls while no cop can see the taxi, a drop-off 3 to 5 blocks off once it is empty, and that drop-off
taken back when they spot the taxi again. `-getaway classic` is the four checkpoints; `-robbery now` opens the
run on the getaway.

- **`Game/Robbery.swift`** is `runHeat`, `steerBlind` and `search`; `FareSystem.reveal` and `rescind` put the
  drop-off on the map and take it off. A cop's `searching` lives in `CopNotes` like its other robbery fields.
- **The chameleon paint** (`Gear.slip`) empties the meter twice as fast, as it shortens a patrol's chase.
- **A robber still hot has nowhere to go**: no route band, no edge arrow, no ring, no arrival (`Fare.hot`).
- **The meter** (`HeatMeterView` in `UI/HUDView.swift`) takes the shift bar's place. In Story it hangs a row
  under the shift clock, which keeps running. `-uipreview heat` and `heatcool` show its two looks.
- **The helicopter** holds over the junction the taxi was last seen at while no cop can see it
  (`PoliceHeliSpotter.Inputs.lastSeen`).
- **Not ported**: the chase siren's cooling, because the siren itself is not.

**Proof**: `tools/storytrace.mjs --all --only robbery` with the core set: `robbery-heat`, `robbery-heat-respot`
(chameleon paint, four drop-offs taken back in one getaway) and `robbery-heat-crawl` match the web to 2.3e-13 over
274 000 numbers, and the checkpoint scenarios still match under `setGetawayMode('classic')`.

## The street taxi and its parts (port of #984)

The app draws the taxi from the kit by node name, so the new body itself is a **bake**: `src/geometry/taxi.js`
names every piece that moves (`taxi-hood-lid`, `taxi-boot-lid`, `taxi-door-left/right`), and `tools/kit.mjs`
fits the garage's parts once (`__taxi.traffic.setTaxiParts`) so their meshes are built, adds the bonnet with
the motor's hole in it as `taxi-bonnet-cut`, and takes them off again. The bake carries `taxi-part-bar`,
`taxi-part-motor` and the four `taxi-part-wheel-*` hidden. `KitNodeData.bodyCount` is where the painted
panels end and the grilles, rubbers and lamps begin in `taxi-shell`.

**One call fits them: `Game.setTaxiFit(TaxiFit(bar:engine:tyres:cham:))`.** It sets what the parts look like
and nothing about how the taxi drives:

- `Game/TaxiParts.swift` (`TaxiPartsRig`) shows and hides the nodes, folds the stock wheels away under the
  chrome ones, and rolls those with the road.
- Bumpers under a ram bar do not come loose, the bonnet that crumples is the cut one while the motor is in,
  and Loco burns out of both side pipes (`Car.sidePipes`, `Flames.bark`).
- **Chameleon paint is a colour rewrite on the CPU, not a shader.** The coat's facet normal and hue are read
  off the baked mesh once, and `Renderer.patchColors` replaces the vertex colours of the five painted meshes
  when the taxi has turned 0.06 rad, as the web does. Nothing in `Shaders.metal` changed, so the A10X
  pipeline archive is still good.
- The move cards' stand-in taxi (`TaxiMesh.wear`) and the repair clip wear the same parts.
- With the bar on the nose reaches 2.55 rather than 2.30 (`Car.noseReach`), and `standBack` parks the taxi
  that much further from the shut garage door.

The Loco kick's bark is felt at the press, the race's rocket start and the drift and spin kicks, as on the
web; the app used to bark at the race start alone.

**It needs a new `kit.bin`.** Against the old one the lids and doors are missing and the damage rig's hinges
sit where the new body has them. Checked in the cloud against the web's modules: `crashtrace taxidamage`,
`crashtrace taxipaint` (exact), `ambienttrace locoflame`, `ambienttrace flames` and the whole `openingtrace`
(12,743 frames). `App.swift` and `Renderer.swift` cannot be compiled there.

Not drawn in the app, before or after this: the paint chips (`TaxiDamageRig.wear`) and the hit flash.

## The garage shop (port of #984)

The garage is a room of the game's own renderer, with a deck of cards over it in UIKit, as the web's is
(`geometry/garageroom.js`, [gameplay.md](gameplay.md)). Until #1008 it was the web's old page in a web view.

- **The room** is `Game/GarageRoom.swift`: the lift, the taxi on it, the lights and the visit's timing, over the
  `garage-room-*` nodes of the kit. **A kit baked before them has no room, and a visit is then the flat repair**,
  as it is with `garageMenu` nil.
- **Its light** is the web's: a painted spotlight and beam in the kit's vertices, a shadow map 17 units across round
  the lift, and a bloom of its own on the neon and the door gap (`GarageShot.bloom`). A change to the room's shapes
  or paint on the web goes over with `tools/kitgraft.mjs --swap garage-room`.
- **The repair** is `Game/RepairStorm.swift` (`game/repairstorm.js`) over the kit's `garage-storm-*` nodes. A kit
  without them mends the taxi with no cloud. `tools/kitgraft.mjs --names garage-storm` puts them in one.
- **The cards** are two files with no UIKit in them: `Game/GarageDeck.swift` (the rules, springs and gestures of
  game/garagecards.js) and `Game/PackOpening.swift` (packopening.js). They speak a stage 390 units across the
  screen's short side. `UI/GarageMenuView.swift` draws them after each tick and hands them the finger.
- **The stack shifts with the gyroscope** (`GarageDeck.TILT`): the view reads CoreMotion's bias-corrected turning
  rate while it is on the screen, which asks the player nothing, and hands it over in the screen's own axes
  (`onScreen`). Nothing on tvOS, which has no gyroscope.
- **Smoke and dust in the room** are the street's `Dust` pool, and the taxi's own `TaxiDamage.smoke`. The kit's
  `garage-room-puffs` are only the chameleon's paint mist.
- **A card is painted once and then only moved**: one image a side, repainted when its wording changes. The foil on a
  Mystery Card's back (`FoilBack`) is gradient layers that turn, there only while the card is face down. The
  pictures are the web's own `assets/garage/card-*.webp`, bundled by reference as `garage/`.
- **`GameBridge.attach` is the switch**: it hands `Game.garageMenu` a deck, worked by a finger on iOS and by [the controller](#tvos-the-apple-tv) on tvOS.
- **The blur** behind the car is `Render/GarageFocus.{swift,metal}`, a half-size pass before the composite that
  exists only while the room does. Its library is its own file so that `Shaders.metal` stays as it is. Its two pipelines are in
  the 2017 Apple TV's stored ones (`focusPipes`), and are made with the rest at launch there.
- What the garage takes comes out of banked cash first and then the till, and `invested` counts it back into
  the day's target, the score and the card (`RunFares.earned`). While the player is inside, `Game.shopOpen`
  holds the sim, and the radio ducks.
- **The garage is shut until the shift is cleared** (`Errands.shopHours`), repairs included, on the Apple TV
  too. `-shophours classic` is open all run.
- `-garageroom 1` opens straight into it with $600 and a half wrecked taxi, and deals again on the way out.
  `tools/macstill -garageroom 1 -steps 300 -parts disco` draws the room without a simulator (no cards).

## The rest of the shop's parts (port of #995)

The glove, the rider magnet, the oil slick, the ejector seat, the rocket engine, the goose, the disco ball, the ski rack, the fake siren, the hats, the paint exhaust, the rear spoiler and the extra life, and what all twenty-one
parts do to the drive. The garage sells them (`PartsWire` sets `Game.shopStock`), and `-parts glove,goose` (or
`all`) puts them on without a visit, as `?parts=` does on the web.

| Web | App |
|---|---|
| `game/upgrades.js` | `Upgrades.swift` (`TaxiParts`, prices, the offer) |
| `geometry/taxi.js` `buildUpgrades`, `geometry/flex.js`, the parts' numbers | `PartsRig.swift` (the pose, no kit), `PartsMesh.swift` (onto the nodes) |
| `game/streetparts.js`, `game/tumble.js` | `StreetParts.swift`, `Tumble.swift` |
| `game/{magnet,ejector,jet,riderfall,goose,oilslick,squawk,slidesparks}.js`, `game/{disco,sparkles}.js` | a file each, `Disco.swift` for the last two |
| `game/fakesiren.js`, `sim/traffic.js` `sirenAsks` | `FakeSiren.swift`, `TrafficUpdate.swift` |
| `game/slobber.js` | `Slobber.swift` (the drops; the kit's `slobber` pool draws them) |
| `geometry/dogears.js`, `game/dog.js` | `Dog.swift` (the curves, no kit; `PartsMesh.swift` bends the meshes) |
| `geometry/fez.js`, `game/fez.js` | `Fez.swift` (the tassel's curve and its springs, no kit; `PartsMesh.swift` hands it over) |
| `geometry/mohawk.js`, `game/mohawk.js` | `Mohawk.swift` (the bend and its springs, no kit; `PartsMesh.swift` hands over the hair) |
| `geometry/mirrorball.js` | `MirrorBall` in `PartsMesh.swift` |
| `game/partloss.js`, `geometry/taxi.js` `trunkLoad` | `PartLoss.swift`, `TaxiDamageRig.trunkLoad` |
| `game/extralife.js`, `geometry/halo.js` | `ExtraLife.swift` (the ghost and its timetable), `CrashWire.spendLife` and `newTaxi`, the halo in `PartsMesh.swift` |
| `main.js`'s wiring | `PartsWire.swift` |

**The trunk's load has no node in the kit.** `TaxiDamageRig.trunkLoad` is a transform under the damage rig's group,
so the replay's tape has it, and `PartsRig` puts the magnet, its mount, the seat and the rocket through it. The seat's own
root (`taxi-eject`) is left alone, because the garage drops the seat onto the car by moving that. A part that has
been torn off is out of `fitted` at once and drawn (`PartsRig.drawn`) until it has landed. Checked in the cloud
against the web's modules: the magnet, the seat, the hood with the motor's hole and a whole tear agree to 1e-5.

**One call when a part changes: `game.parts?.wear()`,** after changing `game.parts!.owned` (a `TaxiParts`). It
calls `setTaxiFit` for the four looks above and hands the rest to the rig, the collisions and the drive.

- **The two coils, the goose's neck, and the dog's ears and tongue, the mohawk's hair and the fez's tassel are bent on the CPU.** The kit holds them straight, and each frame's shape
  goes to the renderer as a `TaxiPatch` with positions and normals.
- **The mirror ball is a color rewrite, not a shader.** A tile is flat and the camera never turns, so a tile is
  one color. A new case in `Shaders.metal` would also turn away the 2017 Apple TV's stored pipelines. The web
  writes those colors past the grade; here they go through it. The web's material says it has no vertex colors
  (its shader reads them itself), so `tools/rrsc.mjs` sets the flag for the ball on every bake and graft.
- **An arc is eight nodes.** The web draws a run of one geometry's index; `tools/kit.mjs` cuts each arc into
  `taxi-magnet-zap-0...7` and `taxi-magnet-beam-0...7`, one shown at a time.
- **There are four of each hat,** because a node cannot change parents: on the roof, the goose, the ball and
  the ejector seat. The beanie, the cowboy hat, the dog ears, the mohawk and the fez were grafted into the kit (`tools/kitgraft.mjs --worn beanie,cowboy`,
  `--worn mohawk`, `--worn fez`, and `--worn dog`, which brings the tongue as a node of its own), so `PartsMesh` puts them on the taxi itself; a full bake has them there already.
- **The monster wheels** are five nodes, `taxi-part-monster-*`, grafted the same way
  (`--worn monster-front-left,monster-front-right,monster-rear-left,monster-rear-right,monster-frame`). `TaxiPartsRig`
  hangs the front pair on the stock wheels so they steer. `Car.ride` stands the taxi up, `Game/Rollover.swift` is
  the climb and the flat cars, and `Collisions.rolls` picks the contact. In the cloud, six runs of the collisions, the getting up and the
  climb together agree with the web's to 1e-7 over 2520 frames. The drawing has not been run on a device.
- **Worn out parts** fall off in the garage as on the web (`Game/PartFall.swift`), with two differences. What falls are clones
  of the taxi's nodes under the room, made once. The rust is a `TaxiPatch` of the kit's own mesh, which the clone shares
  with the taxi, so trying a new set on while the old one lies there clears the floor first; and the rusty wheels keep their finish.
- **The rider in the ejector seat is posed in the world every frame,** where the web hangs them off the seat.
  The crash tape gets them as a node of their own (`SeatedRiderNode`, `GuestTape.swift`). The air behind an
  ejected rider is one node, `eject-stream`, whose every corner is rewritten as a `TaxiPatch`.
- **The fake siren is one group, `taxi-siren`,** grafted whole (`tools/kitgraft.mjs --worn siren`; after a change to its shape `--worn siren --over --swap fake-siren-spent`, then `splashbake.mjs`), and its
  beams draw with the L train's cone. Its cop paint is `Chameleon.setWash`, a `TaxiPatch` like the chameleon's. How high it stands on each hat is a table (`PartsRig.CROWN`), measured off the web's
  `crownOf`: a new hat needs a row. The cars pulling over are held to the web by `simtrace`'s `siren` scenario, four
  minutes with 1.8e-7 the worst difference.
- **The rocket engine is a group, grafted whole** (`kitgraft.mjs --worn jet`): `taxi-jet`, the engine and four flames, one
  shown at a time. The same graft brings its steel trunk (`taxi-part-jet-mount`) and the red hood
  (`taxi-part-hood-rocket`), which `TaxiDamageRig` shows and swings as it does the other hoods. Its shake and its fire are `PartsRig.jet`, which is on the crash tape as a node of its own
  (`JetTapeNode`), since on the web they are meshes on the taxi's tree.
- **The ski rack** is one node, grafted the same way (`--worn skis`), and only the startup screen moves it.
- **The rear spoiler** is one node, grafted the same way (`--worn spoiler`), and goes up with the trunk's load. Its kick is
  `landingKick` in `StreetParts.swift`, off `Traffic.onTaxiLand`.
- **The slicks are one mesh the app rewrites,** `oil-slicks`, as the tire marks are (`OilPuddles` in
  `OilSlick.swift`). It and the plate's works (`taxi-oil`) were grafted into the kit
  (`tools/kitgraft.mjs --names oil-slicks --worn oil`), and `PartsMesh` puts the works on the taxi.
- The ball's stars are clones of the fender's glint quad.
- **The paint exhaust's trail is a map read by the city shader** (`Game/PaintTrail.swift`, `trailPaint` in
  `Render/Weather/WeatherSnow.h`), handed over like the snow's tracks: a byte a texel, one texture per frame in
  flight, uploaded when its version moves, and nothing at all while the part has painted nothing. It draws on what the
  snow lies on, so `-weather off` has no paint. Its pipes and the blobs in the air were grafted into the kit
  (`tools/kitgraft.mjs --names paint-drops --worn paint`), and the paint in the pipes is a color rewrite.
  **It changes `Shaders.metal`, so the 2017 Apple TV's archive needs harvesting again**
  ([how](#the-first-launch-on-the-2017-apple-tv)).

A celebrity's photographers are chasers to the goose too, and a group walks on past the magnet and the
ejector seat, as on the web. The goose is silent on both until there are recordings.

- **The extra life belongs to the crash rather than to `PartsWire`,** since a wreck is what spends it. The ghost is
  cut on the spot from the drawn taxi's own meshes (`Renderer.bakedMesh(_: KitNode)`, handed over as `Game.bake`), so
  it wears whatever the taxi wore, and the shading is worked out a vertex at a time as on the web. The kit holds only
  two empty nodes for their materials, and the halo:
  `tools/kitgraft.mjs --names extra-life --worn life --adapter swiftshader`, then `tools/splashbake.mjs`. The arrays
  are taken out of the object while they are written: opening three of one property's at once is an exclusivity
  fault, which compiles clean and kills the app on the first ghost. 2026-12-27: the whole `Game` driven headless on
  Linux through a car wreck, a wall wreck and a second wreck with no life left; not yet run on a phone.
  **A tie in depth is hidden here and drawn on the web** (`depthRead` is `.less`, three's default is less or equal), so
  a body drawn over a depth-only copy of itself has to stand in front of it. The ghost did not, and the first phone
  build showed the ink's outline alone (Tyler, 2026-12-28).

- **The item slot** is `ItemSlotView` in `UI/HUDView.swift`, off `PartsWire.item`; an item calls `startItem` and `useItem` there,
  one the player taps has a case in `tapItem` ([gameplay.md](gameplay.md#the-item-slot)). `-uipreview item` and `itemused` show it. It is drawn by `ItemPage`, the
  web's front page in the same hundredths, with `UI/Fonts/Anton.ttf`; `-itempage classic` is the round button.

- **What is in the back** is `LoadDiscsView` (`UI/LoadDiscs.swift`), beside the rider: a hexagon for each thing to drop off, as
  the web's `game/loaddiscs.js`, whose numbers it repeats: change both. The load itself is the web's picture,
  72 frames of its turn to a sheet per kind (`load-disc*`, `node tools/uiassets.mjs --only discs` with a dev server up; bake again after any change to
  the meshes, `POSE` or the light), and the hop and the crop are SwiftUI's. `-uipreview cargo`,
  `cargofly` and `lunch` show it; `-cargochip classic` is `CargoDock`, the bare turning load.
- **Who is aboard** is `RideChipView`, beside the load: a live portrait of the riders
  ([gameplay.md](gameplay.md#what-the-taxi-is-carrying)). `UI/RidePortrait.swift` poses their own figures and draws them with
  `Render/RidePortrait.metal` into a small layer of its own, at 30 Hz (60 as they get in and out) and only with somebody aboard. The crop, the pose and the
  lights are the web's numbers (`src/game/ridechip.js`): change both. `-uipreview ride`, `ridetv`, `ridegroup` and `ridetrio`
  take one round the same corners, Loco and hit over and over; `-riderchip classic` is the flat glyph.

**It needs a new `kit.bin`.** Without one the log says which nodes are missing, and the parts work unseen.
`tools/partstrace.mjs` runs eleven scripted drives on both and compares every number the parts draw from; see
the head of that file for the two commands. 2026-12-25: 18,300 lines each, the same to the sixth decimal but
for a car the glove has sent rolling, which drifts apart by up to 0.003 units.
The oil slick's drive, 2026-12-28: tapped every second and a half: 2,456 lines, 126 spins and 39 slicks used up, the same to the ninth decimal.

## Special riders in Arcade's shifts (port of #994)

The web's section is [gameplay.md](gameplay.md#special-riders). The shift plan (`ShiftPlan`, Game/Waves.swift)
says which shifts have a group fare, a thrill seeker or a celebrity.

- **`Game/SpecialRiders.swift`** is game/specialriders.js: who turns up when, off a stream of its own
  (`runSeed + 59`), what each pays, and a group's friends (`FareParty`). `Fares.swift` and
  `FareSystem.swift` carry the fare's side: the veiled drop-off, the
  move asked for, the tips.
- **`Game/RiderGlyph.swift`** builds the five icons over the head in code (one head is an ordinary rider's
  in a timed shift, `PLAIN_MARK`; `-riderpin classic` keeps the pie). **Nothing new needs baking**:
  the glyph is a copy of the kit's question mark with its vertices swapped (`FaresPose`), and a group's
  friends are copies of the slot's own figure.
- **A bake can catch the web's own head** over the first rider (`glyph-group1` under `fareSlot0`, since the #1094
  re-bake). `FaresPose` hides it, or it hangs as a second icon over whoever has that slot. `faretrace Data/sim.json
  Data/fares.json Data/kit.bin` fails if one still shows; `... spill` in the kit's place checks that riders tipped out
  of rammed robo-taxis never share a corner.
- **`Game/Paparazzi.swift`** is the celebrity's four black cars (`-paparazzi classic` for two). They have no mesh of their own here: they
  are extra instances in the traffic's pools, past every slot traffic uses, painted black, and a wrecked
  one keeps a slot of its own so the crash replay's tape has it. The flashes are copies of the fender
  glint's quad with a fatter core, which `Shaders.metal` reads from the node's second parameter, and so are the
  pools of light they throw on the road. The photographer out of each side window (`Shooter`, same file) is a copy of a kit
  suitcase wearing vertices built in code, so nothing needs baking; the crash replay puts them away, as its tape has
  only the pools.
- **The band wears their hue** at pickup: a special rider is marked directed as they get in, as the web's
  `dispatchToDropoff` does for every rider. The app does not do that for ordinary riders (it never has).
- **The thrill seeker's three asks**: `THRILL_MOVES`, with main.js's `smashed` as `ShellWire.smashed` (through
  `SmashPay`, `GraveSmash`, `CrashWire` and the gate arms). `Options.chromies` lets a drift be asked for.
- **Debug**: `-special group|thrill|celeb` forces one kind from shift 1, `-specialriders classic` (or
  `-special off`) turns them off, and `-crashguest paparazzi` stages a wreck with one.

**Proof**: `tools/faretrace` has six more runs (`special*`: dealt by the shifts, then each kind forced, with
moves landing, patience running out and a crash). The board, clocks, pay, tips, glyphs and friends match
the web: 378 768 lines, none different. `native/RocketRides/tools/streettrace/run.sh paparazzi` runs twelve minutes of real
traffic: 8 celebrities, each waiting at a kerb first. With four cars (2027-01-01), `--run 7` and `--run 9` match (97 261 lines and
95 603, state 1.4e-12); 296 and 8 match for over nine minutes, until an ordinary car held at a junction sets off one frame
later in the app. The photographers and the taxi are the same on both sides at that frame, and the cause in the traffic is not found.

**Seen** in the simulator on 2026-12-26 (iPhone; Apple TV compiled only), which found what no trace can: the
cars' slots ran past the end of the renderer's buffer, so they were never drawn (`uploadInstances` now packs
any pool that does), the flashes were never posed, and `GameBridge` still pointed at a veiled drop-off.

## The off-duty events (port of #997)

Each break between Arcade's shifts offers one of five events, as on the web
([gameplay.md](gameplay.md#survival-waves)): the street race, the bank robbery, the lunch rush, the letter hunt, and over
the holidays Santa's sleigh. `Game/BreakEvents.swift` is the shuffle, `LunchRush.swift`, `SantaRun.swift` and
`LetterHunt.swift` the three events of their own, and `OffDuty.swift` main.js's wiring of them: who is blocked, the cash, the cards, the "!",
the arrow and the label on the shift bar. The race and the robbery are the story's own, let through by
`StoryWire.eventShut`; the bank rider spawns in `FareSystem.update` (`breakBank`) and goes as the next shift
starts, and an offer nobody took drives off (`Race.withdraw`). The robbery is the
[heat getaway](#the-heat-getaway-port-of-1000).

**The break ends once it has been used** (`OffDuty.callBreak`, port of the web's): 2.5 s after an event is
over, won or lost, or as the taxi leaves the garage with something bought (`Errands.Hooks.boughtOut`).
Out of the garage the next shift's strips come up over its shut door, before the drive out (`Game.leaveForShift`,
`Opening.Visit.holdDoor`), and the door goes up as they are sent off.
`-breakend classic` runs the full 20 s. A delivered robber's 2.5 s wait for the arrest while it is in frame
(`OffDuty.arrestWatch`), and every shift starts with the police called off (`Game.callOffPolice`), in the still
frame under its strips.

`OffDuty.active()` is true while the lunch rush, Santa or the letter hunt has the taxi: the break's countdown holds, and the Shop
button stays away (`Game.shopOffered`).

Launch arguments: `-breakevents classic`, `-lunchrush classic`, `-lunchdrive classic`, `-santaevent classic`, `-letterhunt classic`, `-raceoffer classic` as the web's toggles, and
`-breakevent race|bank|lunch|santa|letters` to make every break offer that one (`-wave 2` to reach a break sooner). Santa
follows the device's month; `-holiday on` brings him in any other.

**The lunch rush's visit.** `OffDuty.startLunch` cuts to the taxi in the lot (`BurgerRun.express`, `DriveThru.admit`),
from the "!" (`App.swift` `tagAt`), the order (`lunchHit`), the joint (`Game.tap`) or driving up. The speaker's clip
starts at the handing over (`SfxPlayOptions.from`), with no subtitles. `lunchHasBoard` conceals the packages.

**Meshes.** The lunch rush clones the courier's two pins (`Kit.clone`, under a top of their own: the courier's
board is hidden while the rush runs), a rider for whoever is waiting on each pad
(`FigureNodes`), and the courier's pickup again for each order in the air. Santa's are the web's `santa-run` group,
grafted: `tools/kitgraft.mjs --names santa-run --flags '&holiday=on'`, since the web builds it only over the
holidays. `tools/kit.mjs` grafts it from its first holiday city, so a full bake keeps it.

**The letter hunt.** Its five letters are the web's `letter-hunt` group, grafted (`tools/kitgraft.mjs --names letter-hunt`),
and the streets and bridges they may stand in are baked for the app's one city as `letters` in opening.json
(`tools/openingstate.mjs`): re-run that after moving anything that stands in the road, the parked ramp truck included.
The word at the bottom center is `UI/LetterWordView.swift`, fed by `OffDuty.letterRow`, and its time and count are
`OffDuty.timer` (`EventTimer`), on `UI/ShiftPaperView.swift` and its clock. `offdutytrace` runs the hunt on the
same three seeds: identical events, worst number 5e-13 apart (2026-12-30). Compiled for iPhone and Apple TV and played
in the iPhone simulator that day (offer, four letters); the bridge jump, the bonus and the time-out are not seen there.

**Checked in the cloud, not on a phone.** `tools/offdutytrace.mjs` drives the lunch rush and Santa, the shuffle and the snow
called in for Santa on three seeds, taken, left to run out, never taken and cut off by the run's end: 1.5 million
numbers, worst 2e-15 apart. The whole game was also run there with no
screen, one break per event. The UI files (`HUDView`, `GameBridge`, `StoryBridge`) are not compiled there.

## The highlight reel (port of #1006)

The run's best moves play in the run-end card's frame, over the still, as on the web
([gameplay.md](gameplay.md#the-highlight-reel)): same moves, same picks, same cameras. `-reel classic` keeps the
plain still.

- **`Game/Highlights.swift`** is game/highlights.js: the spotter, the shelf, the reel. `HighlightReel` is the web's
  `createReel`; `Reel` was taken by the New Move clips.
- **`Game/Replay.swift`** has the tape's `lift` and the drawing of a clip taken off it, 3.8 s long.
- **`Game/ReelWire.swift`** is main.js's part, and one thing the web does not need. There a clip is written straight
  into the scene. Here `Game.pose` poses the kit afresh every frame, so what the tape shows is worn over it just
  before the kit resolves its matrices and taken off just after.
- **`UI/ReelView.swift`** is game/reelframe.js. In the card the city is drawn into a Metal layer of the frame's own
  and the game's layer is left alone, as for a New Move clip. Full screen the card and the iris step aside. On the
  Apple TV up opens it and ✕ or ○ closes it.
- **The exhaust flames are on the tape** as `PlumeTapeNode`s (`Game/GuestTape.swift`): `LocoFlame` poses its kit nodes
  from its own state each frame, so the tape records and restores that state (`LocoFlame.drawn`).
- **A clip costs about 3 MB**: up to 20 MB for a full shelf of four and the wreck, dropped at Play Again.

- **The wreck's clip** is taped on after the replay as on the web (`CrashWire.keepWreck`, `tapeUntil`).
- **Sharing it** ([gameplay.md](gameplay.md#sharing-the-reel)) is `UI/ReelShare.swift`, iPhone and iPad only (the Apple TV has no share sheet). The same video: `ReelWire.filmStep` moves the reel a thirtieth of a second, `Renderer.film` draws it into a 1080 × 1920 texture and reads it back, the name is laid on with Core Graphics, and AVAssetWriter makes the H.264. One tap, not two: the sheet does not have to open inside one. `NSPhotoLibraryAddUsageDescription` is in the Info.plist for the sheet's Save Video, which ends the app without it. `-reelshare classic`.

**Proof**: `tools/crashtrace.mjs highlights replay` with `build.sh Highlights Replay`: 842 samples, 169 461 numbers,
1e-14 apart at most. The whole game short of the renderer and the screens also ran on Linux: a shift driven to
its end, the reel starting by itself, going round, opening, closing, and the wreck back in its place after it.

## The block people and the neighbors (port of #1030)

Everybody is the web's block figure ([city.md](city.md#the-people)): the cast, the dealt strangers, the rare
object heads, the hands, shoes and blinking eyes, on riders, hoopers, skaters, the road crew, the robber, the
wrecked driver and Santa. The neighbors ([city.md](city.md#the-neighbors)) walk, queue, sit and talk around them.

- **Special riders**: the thrill seeker is the toaster head and the celebrity the TV head, and a group's friends
  are each somebody of their own (`FareSystem.spawn`, `FareParty.show`).
- **No bake.** `Game/People.swift` builds every mesh from its look, as geometry/people.js does, so no re-bake is
  owed when a look changes. `kit.bin` keeps the old figures, for `-people classic`; the bake tools pin them
  (`tools/classicpeople.mjs`).
- **Posed on the CPU.** The web skins on the GPU. `Game/PeopleSkins.swift` lays the pose on the vertices and hands
  the mesh to the renderer as one the game rewrites, which already shades, fades, highlights and shadows it. No
  shader changed. A skin hangs under the kit's own figure, on a copy of its suitcase, for the material.
- **The crowd is one draw.** The web has nine batches of six so that a batch off the screen is not drawn. Here only
  the people in view are posed, into one mesh (`Neighbors.geometry`).
- **The plan is the app's own**, off its run seed, from the blocks, benches, doors and obstacles in
  `Data/people.json` `neighbors`. `tools/neighborsstate.mjs` writes that section; `tools/peoplestate.mjs` keeps it.
  Run it again when the city's furniture moves.

**Proof**: `tools/blocktrace.mjs` puts 86 people through 234 poses, 35 million numbers, worst 9e-7.
`tools/neighborstrace.mjs` runs 40 seconds of six crowds with a taxi driven at them, 233 people and 289 dodges, 2
million numbers, worst 1.6e-5. The older traces compare the old figure unless both sides are given `PEOPLE=block`.

## The sandbar river, the benches and the hydrants (port of #1094 and #1088)

The river with its curving banks and sandbar ([river.md](river.md#the-sandbar-and-the-curving-banks-sandbarclassic)),
everything on the banks that goes over, and [the fire hydrants](city.md#the-fire-hydrants). The straight river and a
kerb without hydrants (`?sandbar=classic`, `?hydrants=classic`) are not in the app.

- **`Game/Sandbar.swift`** is the half of city/sandbar.js that moving things ask about: the water's edge at a world x,
  the boats' swing round the bar, the rounded corners, the height of the bank. The land itself is baked.
- **`Game/Hydrants.swift`** is game/hydrants.js whole. The drops are the kit's `hydrant-water` pool, and the wet street
  is three meshes the game rewrites, under a key each since they share a name.
- **`Game/StreetProps.swift`** has benches. The web keeps a standing park bench inside the parks' own mesh and folds it
  out when it is hit. The app's city never changes once loaded, so `foldBenches` (tools/rrsc.mjs) folds them all out
  before a bake and each bench is a body in the kit, 14 draws over the whole island.
- **The water** (`Shaders.metal`) is city/gpuwater.js again: shelves, current, foam, the web of light at the margins
  only. Its numbers come with the kit's look, so a change of colour is a re-bake and no Swift.
- **`Data/world.json`** carries where the props and hydrants stand, read back off the kit by `tools/worldstate.mjs`,
  and what each prop is told of the ground under it.
- **`NOT_PORTED`** (tools/rrsc.mjs) is the flags every bake is made with: what the web has and the app does not.
  Only `clouds=classic` since the hand-shaped map was ported, so the kit keeps the clouds `-clouds classic` flies. A web
  feature the app has yet to get goes in, and comes out with its port.

**Proof**: `tools/worldtrace.mjs` drives a taxi through every kind of prop, a bench by the
railing, one in a park and three hydrants, parking on the last: matrices within 9e-6, state within 1e-6 (sums of float32).

## The three robo-taxis (port of #1084)

Blade, Arrow and Prism ([gameplay.md](gameplay.md#robo-taxis)) are the app's robo-taxis; the silver pod
(`?robolook=classic`) is not in the app.

- **`Game/RoboTaxis.swift`** has the driving styles, the Arrow's two seats, the Prism's groups, the sign on its spring and
  what a ram does (the pulse, the arcs, the static). `Game/SpillRun.swift` is game/spillrun.js, the somersault and the
  last steps to where they stand.
- **Baked**: `robofleet-blade`, `-arrow` and `-prism` in the kit, one hidden body a look, copied for each car out. The web
  swaps one mesh's geometry where the kit can only show and hide, so the other head counts, arcs and frames of static
  stand beside the first (`standRoboFleet`, tools/rrsc.mjs).
- **The static** is six frames of noise baked once, where the web rolls new ones each time.

**Proof**: `tools/streettrace/run.sh robotaxi`.

## The getaway's pill (port of #1073)

[The orb](gameplay.md#the-orb). `-spook classic` leaves it out.

- **`Game/Spook.swift`** is game/spook.js: where it floats, the eating and what it pays.
  **`Game/SpookFx.swift`** is game/spookfx.js. `Robbery.spook`, `calm`, `eat` and `beat` are the chase's side of it, and
  the nose going up is `chompPitch` in `Sim/`.
- **Baked**: `spook-orb` and six pools (`spook-shells`, `-faces`, `-gulp`, `-waves`, `-motes`, `-souls`).
- **No sound of its own**, as on the web: the bump plays.

**Proof**: `tools/storytrace.mjs --all --only robbery-spook`.

## The ramp trucks and the wooden fences (port of #1081 and #1082)

[The parked ramp trucks](traffic.md#the-parked-ramp-trucks) and [the wooden fences](city.md#the-wooden-fences).

- **The ramp**: `planRampAir`, `launchRamp` and `rampPose` in `Sim/Air.swift`, and the launch and the lining up in
  `Game/FreeDrive.swift`. Traffic slides round a parked truck by `parkedRigs` (`Sim/Traffic.swift` `skirtAt`), and the
  roadworks, the race and the fire keep off its lane.
- **Where the trucks stand** is baked, in `Data/game.json` `rampTrucks` (`tools/gamestate.mjs`). The web picks its spot
  off what its camera sees; the app has one city, so its one truck stands in the same place every run. Its collision capsule
  says whose it is (`rig`), and lined up behind it the taxi goes through.
- **Half up on the pavement**: a truck's `roll` and `skirt` are in `game.json` with its place. The kit's truck
  leans by the one, the ramp's surface leans with it (`rampLean`, `Sim/TrafficUpdate.swift`; `planRampAir`), and traffic
  moves over by the other (`ParkedRig.skirt`).
- **The beacon on each cab** is the kit's `ramp-truck-beacon`, shown and hidden by `RampTrucks.lit`. After a change to
  the trucks' shape: `node tools/kitgraft.mjs --swap ramp-trucks --adapter swiftshader`.
- **`Game/RampTrucks.swift`** has the cones and the beacon, `Game/FenceSmash.swift` the fences: every slat, post and rail an instance of
  the kit's `fence-*` pools, off the lines in `Data/world.json` `fences`. The pools' paint stays the kit's.
- **Not on the crash tape**, as on the web: a replay does not know about ramps.

**Proof**: `tools/freetrace.mjs --script ramptrucks` runs at both trucks eight ways (straight, slanting, kicked, too slow,
wide, into the flank) and matches to 5e-13. `tools/streettrace/fences.mjs` drives through every fence at five speeds, over one,
and through the cones, 95 hits: state within 1.2e-13, matrices within 2.9e-8.

**Still web only and on by default**: the taxi's chipped paint ([traffic.md](traffic.md), `?taxidamage=classic`). It is worked
out (`TaxiDamageRig.wear`) and nothing draws it, since it needs lines in `Shaders.metal`.

**The police car** ([traffic.md](traffic.md#cop-cars-in-ambient-traffic)): two pools of its own in the kit, `carPolice` and
`carPoliceWheels`, grafted with their ghost outline's (`policeGhostBodyMask`, `policeGhostWheelMask`, `policeGhostRim`), and
`Mesh.carPolice`/`.carPoliceWheels` in `Sim/Vehicles.swift`: `modelOf` answers `"police"` for a cop, `bodyMeshFor` and
`wheelMeshFor` pick the pair, the ordinary bumpers and the old `carPoliceCab` are written at nothing, and `countCops` draws the
pair to the whole fleet only while a cop is out, as the web's `copLive` does. The patrol cruiser wears a traffic car here, so it
is the same pool, and its outline is traced from the police pool. The kit's three `police-cruiser` shells and the siren pods
were rewritten in place (`kitgraft.mjs --swap ... --still`: a pool the traffic writes every frame has to be dumped with the
frames stopped). Sim and Game compile on Linux; nothing was drawn on a device. The donut shop's parked cruiser is in `city.bin`
and is still the old car until the next city bake.

## The burger joint's smoke, the second storey and no clouds

Four web changes of 2026-12-30, in the app the same night.

- **The vent's smoke** is `VentSmoke` (`Game/ManholeSteam.swift`): the manholes' own `Effect.steam` on a mesh of its own,
  `burger-smoke`, grafted into the kit (`tools/kitgraft.mjs --names burger-smoke`). Where its clock starts is
  `signs.burger.smokeClock` in `ambient.json`. The vent is in `city.bin`.
- **The crane's second storey** is in `city.bin` too. The crane on top is the kit's: `crane-slew` was lifted 2.4 in place,
  with `crane.jibY` and `crane.roof` in `ambient.json`.
- **The clouds are off** (`GameFx.cloudsFlown`). `-clouds classic` flies them, so they stay in the kit and in the bakes.
- **The donut shop and the helipad's block trade places** (`BLOCK_TRADES`, city/blockswaps.js). The headless bakes and
  traces plan it themselves (`nativeLayout`, tools/nativelayout.mjs). No road moves, so `sim.json` stands; everything read off the buildings was
  re-baked, the helicopter's pad, the donut order's pickup and the parked cruiser's capsule among them.

**The kit was not re-baked whole.** A full bake carries in web changes the app has no code for, so a scratch bake was made and
only what the trade moves was copied over from it with `swapSubtree`: the lit windows, the lamps, the trash, the hydrants, the
holiday lights and the snowy and holiday cities, with `litRuns` and `cityVariants`. `npm run bake:native` does this now
([Re-baking](#re-baking)). By hand it had missed that the crane's block moved: the mast went with the city and
`crane-slew` stayed 4.7 units away, until the first run of the command.

## The map shaped by hand (port of #1185)

The app's one city is seed 296, which is the one that was shaped by hand ([city.md](city.md#buildings-placed-by-hand)), so
almost all of it is baked: the curved street, the police station, the factory, the loading bay and the land round the bend
are in `city.bin`, and the roads in `sim.json`. The app has no switch back to the generated city.

- **`tools/nativelayout.mjs`** lays the city out for every headless bake and trace, with the trades, the swept street and
  the bend. A tool that calls `createLayout` itself gets the generated city, and its numbers match nothing.
- **`Sim/HandMap.swift`** holds what still has to be worked out as the game runs, off `sim.json`: `RiverBend` (its two arcs
  and the leg between), `LayBy` (the bay the taxi may drive into) and `FogLine` (the loop the fog keeps to).
- **The river**: `Sandbar.shoreAt` answers round the bend, so the walls, the railing, the boats and their wake follow it.
  The water shader (`Shaders.metal`) measures its gap to each bank as `waterBendGaps` does on the web.
- **The fog line** is a 128 by 128 map of distances, made once at load and read by `kerb` in `Shaders.metal`. The invisible
  wall (`FreeCollider`) reads the same map, 5 past the line.
- **The flag** on the police station (`Game/CityFlag.swift`) is waved on the CPU, as on the web. A bake stops it wherever
  the wave had it, so `layFlagFlat` (tools/rrsc.mjs) lays it flat for the kit and the app waves it from there.
- **The tight turn** at the foot of the swept street is `Grid.tight`, from `bends.tight` in `sim.json`.

**The kit was not re-baked whole**, for the reason above: a scratch bake was made and what the map moves was copied over
from it: the lamps, the lit windows, the trash, the hydrants, the stop bars, the holiday lights, the snowy and holiday
cities, the jump truck and the police station. The three with a new count (`streetProps`, `hydrants` and the
station) went in as grafts. `kit.mjs --nostill` skips the picture at the end of a bake, which hangs on a software renderer.

**Proof**: `freetrace` 4158 probes of the collider within 5e-13; `trace` 90 s of traffic exact, and one car one frame apart after five
minutes (it lands on its hold line to the last bit); `worldtrace` the boats round the bend within 4e-6. Drawn on a Mac, never on a phone.
`Shaders.metal` changed, so the 2017 Apple TV's packed pipelines want `tools/a10x.sh` run again.

## The pigeon keeper (port of #1205)

The roof with the shed, the keeper and the eleven birds ([city.md](city.md#the-pigeon-keeper)). `-pigeons classic` leaves the
shed empty and the roof without its water tower, since both are baked into `city.bin`.

- **The roof** is `ambient.json`'s `pigeons`. Who stands where and when they fly is the run's own, `Rng(runSeed + 971)`.
- **The birds** are three pools, and the pole and the rag two meshes, grafted into the kit as `pigeon-keeper`. Everything
  is placed in the world, so nothing about it needs carrying over when the map moves.
- **The keeper** is a mesh the app rewrites, as the neighbors are, and is posed only while the roof is in view. With
  `-people classic` there is no keeper and no flight: the old figure has no hands to hold a pole.
- **Graft it with `--still`.** The pools are written every frame, and a dump with the game running lost all three.

**Proof**: `tools/ambienttrace.mjs pigeons`, six minutes of every bird, the pole, the rag and the keeper's hands, within 2e-13.
Never drawn on a Mac or a phone.

## The north row, the hospital and the ambulance (port of #1204's map and #1211)

The north row of streets and lots came over in the bake, with the hospital, its bridge, glass and sign and the robo-taxi
depot's building standing in `city.bin`. What the code had to learn is that the map is taller than the rows it was written for:
`Sim/Grid.swift`, `Sim/RoadNet.swift`, `Sim/Traffic.swift` and the events that place things by row (`Game/LTrain.swift`,
`Race`, `Spook`, `Roadwork`). `Game/Arrest.swift` has #1204's fix for a cop driving into the one just taken out of traffic.

- **The robo-taxis do not use the ramp yet.** `game/roborun.js` and the scene on their first shift are web only: in the app
  they still come on off screen, and the depot is a building.
- **The ambulance** ([traffic.md](traffic.md#the-ambulance)) is `Game/Ambulance.swift`, and the skater's fall, the ride on the
  stretcher and the cast are the `care` in `Game/Skaters.swift`. `-ambulance soon` starts one near the park,
  `-ambulance classic` has none. It is on the fire engine's terms: a taped guest the taxi can wreck.
- **Its models are grafted, with `--still`.** Without it the van went in with no mesh: it moves between the dump's two
  passes, and the crew's fifty draws hid that from the count. `tools/kitgraft.mjs` now refuses a name that draws nothing.
- **The signs have no halo**, like the vet's and the donut shop's: the kit carries the city's bloom for billboards only.
- `tools/streettrace/ambulance.mjs` and `TraceAmbulance.swift` play the same 330 s on both sides, with the taxi driven through
  the stretcher and into the ambulance: state within 2e-11, nodes within 4e-6. The traffic, arrest and street traces
  match on the new map too. `Sim/` and `Game/` were compiled in the cloud, the drawing code was not, and it has
  not been seen running.
