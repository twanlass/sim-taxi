# Rocket Rides native port: rules for a porting agent

You are porting part of a three.js web game (repo `twanlass/sim-taxi`) to Swift + Metal. Read
`docs/native.md` in your worktree first (the plan, what is done, the handoff/gotchas), and skim
`/private/tmp/claude-501/s/587412335818/scratchpad/mainjs-map.md` (a map of `src/main.js`: boot order,
frame loop order, default-path flags, events, which modules are live). Sections of that map are
referenced below by number.

## Hard rules

- Work ONLY in the git worktree and branch you were given. Never touch `/Users/tyler/Code/sim-taxi`
  (the main checkout), the `main` branch, or `ios/`. Never push. Commit to your branch as you reach
  each milestone (message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`).
- Edit only the files your brief says you own. If you need a change elsewhere (a field on `Car`, a
  helper in Sim/), make the smallest additive change, and list it in your final report.
- Bash cwd resets after every command: always start with `cd <your worktree> &&`.
- No blind `sed`/replace edits: a scripted edit must assert its match.
- Do not run xcodebuild or the simulator (another process owns them). Build and test your Swift as a
  Mac command-line tool with `swiftc` (see `native/RocketRides/tools/simtrace/build.sh`), into a build
  folder of your own (`native/RocketRides/build/<yourname>/`).
- The web game stays the lead and must keep working: after any edit under `src/` or `tools/`, run
  `npm run check` (about 2 s) and keep it green. Web edits should be additive test hooks or `.name`s.

## How to port

- File for file, name for name. `src/game/foo.js` becomes `native/RocketRides/RocketRides/Game/Foo.swift`
  (sim/ → Sim/). Keep the web's function names, constant names and values, state field names and
  the order of operations, so the two can be read side by side and so floating-point results match.
  Carry the comments that explain *why* (shortened is fine); drop none of the measured numbers.
- Read the JS with its comments stripped when you only need the code:
  `node /private/tmp/claude-501/s/587412335818/scratchpad/strip.mjs src/game/foo.js [from] [to]`
  (esbuild; never grep comments away).
- Port the DEFAULT path only: a touch phone, landscape, Joystick mode (free driving), small city
  (5x6), WebGPU look, no URL params. `?x=classic` branches, debug panels, desktop/keyboard/gamepad,
  big city, rails-only steering are NOT ported (map section 0 lists every flag's default). When a
  branch is dead on the default path, leave a one-line comment saying so instead of porting it.
- Logic files are pure Foundation + simd (no UIKit, Metal, SwiftUI) so they compile in a CLI tool.
- Doubles everywhere the JS has numbers; `Int` only for real integers (indices, counts).
- JS semantics that bite (see existing Sim/*.swift for the helpers already there): `Math.round` is
  `jsRound`; `%` on negatives is `jsMod`; `Array.sort` is stable (sort on (key, index)); Map/Set
  iterate in insertion order (use arrays or ordered structures); `Math.random` after
  `?seedrandom=1` is seeded (util/determinism.js), but game logic should draw from `makeRng` streams
  (`Rng` in Sim/Rng.swift: `next, range, int, gauss, pick, chance, jitter`), with the same seed
  offsets as the web (map section 1 tables).
- Swift global names clash across files: keep file-local helpers `private` or prefixed.
- Callbacks/events: where the web module calls back into main.js (`onEvent`, returns an events
  array, `sfx.play(...)`, `haptic(...)`), keep the same shape: return events / call closures the
  owner passes in. Do not port main.js glue yourself unless your brief says so; list in your report
  exactly what glue main.js does with your module (line refs), so the integrator can wire it.

## Meshes: the kit

The app draws a baked city plus "the kit" (`native/RocketRides/Data/kit.bin`, written by
`tools/kit.mjs`): every non-static object of the web scene as a tree of named nodes with local
transforms (three.js Object3D: position, quaternion, scale, visible), each mesh's geometry and
material baked. Swift poses those nodes; it does not build geometry. API: `Render/Kit.swift`
(`Kit.node(name)`, `node(_:under:)`, `children(of:)`, `KitNode.position/quaternion/scale/visible`,
`setEuler(x,y,z,order:)`, and `Kit.clone(_:)` for pooled things when present).

- Print the tree: `NODE_PATH=$HOME/Code/draw-ui/node_modules node tools/kit.mjs --list` (needs the
  dev server on :5199, which is already running against the integrator's worktree, so names you
  add in YOUR worktree will not show until merged; reason from the source instead).
- If the web builds a mesh/group you need to pose and it has no `.name`, add one in the web source
  (`mesh.name = 'thing-part'`), unique within its parent, and list every name you added.
- If the web creates meshes at runtime (pools, per-event objects), make sure a prototype exists in
  the scene at load (hidden is fine) with a name, and say so in your report; the kit bakes hidden
  meshes too.
- Split each module: logic/state first (traceable), then a `pose(kit:)`-style function that writes
  node transforms/visibility from state, mirroring what the web does to its meshes each frame.
  Things done in web shaders/uniforms (opacity fades, colours, emissive levels) cannot be posed
  yet: keep the value in state and mark the spot `// LOOK:` so the integrator can wire a uniform.

## Proof

Parity is by numbers. For logic: a seeded scenario run in the web code under node (see
`tools/trace.mjs` and `tools/simstate.mjs` for how slice 2 does it headless) and the same scenario in a
Swift CLI (`native/RocketRides/tools/simtrace/`), printing the state every step, diffed to 1e-9.
Write your own trace tools as NEW files (`tools/<name>trace.mjs`, `native/RocketRides/tools/<name>trace/`)
rather than editing the existing ones. Cover the branches that matter (not only the idle path), and
say in your report what is traced, what the max diff is, and what is NOT covered.

## Final report (keep it short and factual)

Files created/changed; what is traced and the max diff; names added to web meshes; main.js glue the
integrator must wire (with line refs); anything approximated, skipped or unverified.

## Renderer contract (what a posed thing can use today)

- A node: `position`, `quaternion`/`setEuler`, `scale`, `visible`, plus paint the web does through a
  material: `tint` (rgb multiplier), `opacity` (multiplier on a transparent material's alpha; 0 skips
  the draw) and `glow` (emissive multiplier).
- An instanced pool (a web `InstancedMesh`): give it a `.name` in the web source; the app fills it by
  that name each frame with an `InstanceSet` (Sim/Vehicles.swift: `count`, `matrices` 16 floats each
  column-major, `colors` rgb each, `alphas` one float each for the web's per-instance `aAlpha`).
  Your module should expose `func instances() -> [String: InstanceSet]` for its pools. Additive
  blending and depthWrite off come from the baked material.
- Not available yet (mark `// LOOK:` and describe exactly what the web shader does, with the
  uniforms and their values over time, so the integrator can add it): custom shader effects
  (onBeforeCompile / node-material patches), geometry rewritten per frame (ribbons, bands), uniforms
  animated on a material, stencil masks, depthTest-off overlays, sprites/text textures made at run time.
  For geometry rewritten per frame, produce the arrays (positions, colours, indices) from a function
  so they can be uploaded.
- Update: geometry rewritten per frame IS available: `DynamicGeometry` (Sim/Vehicles.swift:
  `positions`, `normals`, `colors` 3 floats a vertex, `alphas` one, `indices`), handed to the
  renderer by the mesh's node name. Expose `func geometries() -> [String: DynamicGeometry]`.
  Stencil outlines and depthTest-off overlays from the baked material are also drawn now.
