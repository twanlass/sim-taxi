# Render/Weather

The weather's shaders, ported from the web's TSL node code to MSL, with the web source cited line
for line. **Wired in (slice 8, docs/native.md):** `Shaders.metal`'s `fs_main`/`vs_main` include the
three hook headers behind function constant 3 (`useWeather`), and `Render/WeatherRender.swift` draws
the layers and the lens and packs `WeatherU` from the frame's `LookState`. What follows is the plan
those were built from, kept for its reasoning; where the wiring departs from it (the lamp pools
and the lit windows are the kit's own draws with `aLitAt`/`aLitXZ` rebuilt on the CPU, so
`weather_pool_*` and `weather_lit_*` are unused; the helpers take `constant WeatherU &`), the code
and docs/native.md are right. The values that drive them come from
`Game/LookState.swift` (`WeatherGlue.update` returns one `LookState` a frame), traced against the
web to 1.4e-11 (`tools/weathertrace.mjs --all`).

| File | Web source | What it is |
|---|---|---|
| `WeatherU.h` | uniforms of all the below | one uniform block, `WeatherU`; `LookState` carries every field |
| `WeatherCell.h` | `src/util/gpuclouds.js` | `cellFront` / `cellRain` / `cellShade` / `cloudSun` / `cloudLight` |
| `WeatherLit.h` | `src/game/gpulit.js` | `litOn`, `litSwitch`, `lampPool` |
| `WeatherWet.h` | `src/game/gpuwet.js` | `wetAlbedo`, `wetFinish` (reflection, ripples, sheen, glint), `wetFoliage` |
| `WeatherSnow.h` | `src/util/gpusnow.js` | `snowCover` |
| `WeatherLayers.metal` | `src/game/gpurain.js`, `gpusnowfall.js`, `gpulit.js`, `lightning.js` | entry points `weather_*`: streaks, splashes, shafts, sun rays, flakes, lamp pools, lit windows, the bolt, and `weather_hook_order_example` |
| `WeatherLens.metal` | `src/game/gpulens.js` | `weather_lens_vertex` / `weather_lens_fragment` |

Compile check (both pass, and both link into one library with `Shaders.metal`):

```sh
cd native/RocketRides/RocketRides/Render/Weather
xcrun -sdk iphonesimulator metal -Wall -c WeatherLayers.metal -o /tmp/WeatherLayers.air
xcrun -sdk iphonesimulator metal -Wall -c WeatherLens.metal   -o /tmp/WeatherLens.air
```

The two `.metal` files sit under `RocketRides/`, which `project.yml` takes whole, so the app's
default library will contain the `weather_*` functions as soon as the project is regenerated. Every
helper is `static inline` and every entry point is prefixed, so nothing collides.

## What matters on a default run

Story on a weekday: one squall cell crosses the city every 100 s (75 crossing, 25 clear), the first
20 s after the pedals arrive. In order of how much of the picture each is:

1. **The cell's shade on every lit surface** (`cloudLight`): the sun term drops by up to 88% and
   the sky term by 30% under the cell, and the lightning's flash lifts both.
2. **The wet ground** (`wetAlbedo` + `wetFinish`): roads darken where the cell has passed, and
   mirror the city.
3. **Streaks and splashes** under the cell only.
4. **Lit windows, lamp heads and lamp pools** come on under the cell's shade (`litOn`).
5. The look grade (sun, hemisphere, sky, haze greyed by `SQUALL_GREY` 0.2 x how near the cell is):
   all in `LookState`, already the fields `Renderer.frameUniforms` reads from the bake header.
6. Sun rays at the cell's trailing edge, drops on the lens, the lightning bolt (40% of crossings).

Snow (cover, tracks, flakes) is Arcade's weather turn and Story's Sunday only.

## Where each hooks into the frame

Pass order, from `src/game/renderpath.js` L136-160:

```
rain.update(0, cam)            Game/Rain.swift update        (uniforms follow the camera)
mirror pass                    while glue.rain.mirrorWanted()
AO prepass                     (existing)
bloom                          (existing)
main pass                      lit surfaces + the layers below
lens                           while glue.rain.lensWanted(), over the finished frame
```

### The lit surface (Shaders.metal's fragment)

`weather_hook_order_example` compiles the three hooks in the web's order
(`src/util/gpumaterial.js` `setupDiffuseColor` L126-139, `PropLightingModel.finish` L60-90):

1. Diffuse colour: vertex colour x pattern (ProcMat), then **`wetAlbedo`** on wet-ground materials
   (a factor), then **`snowCover`** on every material that is `snowy()`.
2. Lighting: multiply the direct sun term (after the shadow) by **`cloudLight().sun`** and the
   hemisphere term by **`cloudLight().sky`**. On the web this is every `propMaterial`, whenever the
   rain is enabled (`setCloudShadows`, `src/game/renderpath.js` L87).
3. After the shadow tint and the paving, before haze and grade: **`wetFinish`** on wet-ground
   materials. It needs the sun term from step 2 (`sunlit`) and the terms `wetAlbedo` worked out.
4. Foliage (the grass tufts, `main.js` L1260): **`wetFoliage`**, a factor on the diffuse colour.

Which materials: the web wraps these meshes with `rain.wetGround` — the ground (`main.js` L1073),
the manholes (L1080), each bridge deck `bridge-<line>` with `deck` (L1118; these also set
`userData.snowDeck`), the bridge joints (L1137), the asphalt patches (L1500). Snow is on every
`propMaterial` except gloss ones and those with `userData.snow === false` (the water patches in
`city/riverwater.js`, the rink's ice `city/pond.js` L401, the holiday bulbs).

Inputs: `WeatherU` (one buffer), the squall's wet map (`Squall.texData`, 96x96 R8, linear, clamp;
re-upload each frame the squall is running), the mirror's colour target, the snow's track map
(`Snow.data`, 512x512 R8; re-upload when `Snow.uploadVersion` moves), a linear clamp sampler.

### The mirror pass (`src/game/rain.js` L315-400)

- When: `Rain.mirrorWanted()` (wet >= 0.002, and never on the first frame).
- Target: half the drawing buffer each way (`REFLECT_SCALE` 0.5), the frame's own colour format,
  cleared to the sky tint. It holds display-space colour; `wetFinish` linearises each tap.
- Camera: `Rain.mirrorCamera(cameraWorld:projection:)` returns the view and projection (the scene
  mirrored in y = 0, flipped back in x so the winding is unchanged, the near plane made the plane
  y = 0.03 so nothing below the road is drawn). Traced against three's matrices.
- Draw the whole lit scene as the main pass does, with: the frame's shadow map reused, no AO, the
  wet level forced to 0 (`uRainWet = 0`, so the mirror has no mirror in it), and the streaks,
  splashes and shafts left out (`hidden`, rain.js L759).

### The layers (main pass, after the opaque city, `renderOrder` in brackets)

| Entry points | Blend | Depth | Instances | Draw while |
|---|---|---|---|---|
| `weather_pool_*` [1] | additive | test, no write | one per lamp | rain enabled (never on a Snow Day) |
| `weather_lit_*` | opaque, discards where off | test + write | the baked `litWindows`, `lampHeads`, `depotWindows` meshes | rain enabled |
| `weather_streak_*` [2] | normal alpha | test, no write | `look.streaks.instanceCount` of 14000 (`DROPS`) | rain enabled |
| `weather_splash_*` [2] | normal alpha | test, no write | 2600 (`SPLASHES`) | rain enabled |
| `weather_shaft_*` [2] | additive | test, no write | 40 (`SHAFTS`) | rain enabled |
| `weather_sunray_*` [2] | additive | test, no write | 24 (`SUN_RAYS`) | `look.sunRays.visible` |
| `weather_flake_*` [2] | normal alpha | test, no write | 9000 | `glue.snow` exists (the shader hides each flake past `uDensity`) |
| `weather_bolt_*` [5] | additive, double sided | test, no write | 120 vertices from `Lightning.positions` | `look.boltVisible` |

All of these write display colour straight to the frame: no lighting, no haze, no grade, no tone
mapping. If the native frame grades in a later pass, they go after it.

Instance data is `Rain.seeds()` (vec4 `seed` for streaks, shafts and rays; vec3 `slot` for
splashes) and, for the flakes, 9000 vec4s uniform in 0..1. The web draws all of these from
`Math.random`, so there is nothing to match.

### The lens (`weather_lens_*`)

A full-screen draw over the finished frame while `Rain.lensWanted()`. The frame has to end in a
texture the pass can sample (the web ends the frame in a target of the lens's own while the glass is
wet, `main.js` L809-817). `u.lens.z` is that texture's width / height.

## What the bake has to carry (`tools/rrsc.mjs`, not edited)

1. **Bake with the squall on.** The bake runs in shot mode, where `getSquall()` stands down
   (`src/game/shot.js`), so `rain.enabled` is false and `litWindows`, the street lamps (heads,
   pools) and `depotWindows` are never built. Without this, items 2-4 have nothing to carry.
2. **`aLitAt` (float) and `aLitXZ` (vec2)**: per vertex on `litWindows`, `lampHeads` and
   `depotWindows`; **per instance** on `lampPools` (an `InstancedBufferAttribute` each). The
   exporter keeps only position / normal / color / uv / aMat / index and the instance matrix and
   colour today. `weather_lit_vertex` expects them at attributes 4 and 5; `weather_pool_vertex`
   expects them in the instance record beside the matrix.
3. **`rainDeck` (float, per vertex)** on the bridge deck meshes: the deck's height under the
   vertex, which keeps a humped deck reading as road (`wetAlbedo`'s `lift`).
4. **Per-mesh flags**: wet ground, wet deck, wet foliage, snowy, snow deck. On the web these are
   the material's `surfaces` keys (`wet`, `wet-deck`, `wetleaf`) and `userData.snow` /
   `userData.snowDeck`; the scene format's draw flags have room for them.
5. Nothing for the rain, splash, shaft, ray or flake geometry: they are quads the renderer builds.

## Uncertain, and not verified

- **None of the shaders has been run.** They compile and link; no pixel has been compared with the
  web. The CPU twins of `cellShade` and `litOn` are traced, but the shader's float32
  `sin(x) * 43758.5453` hash does not reproduce a double's digits (true of the web's own CPU/GPU
  pair too), so the ragged edge of the cell and which lamps flicker will differ in detail from
  what `Squall.lightAt` reports on the CPU.
- `weather_splash_vertex`: the web negates `corner.y` because its GLSL ancestor read
  `gl_PointCoord`. Kept as written; if the crown of a splash appears below its ring, that sign is
  why.
- `screenUV` in `wetFinish` and the lens: three's is 0..1 with y down, which is Metal's
  `position.xy / size` unchanged. The mirror target is assumed to be sampled the same way up as it
  was drawn; if the reflection comes out upside down, flip `ruv.y` (WeatherWet.h), not the camera.
- `wetAlbedo` and `snowCover` take the surface normal from screen derivatives of the world
  position, as the web does. Under MSAA that is per sample-centre and fine; in the half-resolution
  mirror it is coarser, also as on the web.
- `litSwitch` assumes the windows' colour is an unlit display colour. Check the bake's material for
  those meshes says the same once item 1 above makes them exist.
- The lamp pools' `uStrength` should be `LAMP_POOL_STRENGTH x lampOverSnow()`; `LookState` carries
  `lampOverSnow` and `CityLights.swift` the constant. The headlight cones on traffic and the taxi
  (`citylights.js` L440-520) are posed geometry, not a shader here.
- The CRT hook in the lens (`gpulens.js` L124) is a URL-parameter look and is left out.
