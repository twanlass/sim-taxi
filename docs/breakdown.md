# Breakdown videos

Short technical breakdowns of one piece of the game's tech, made for posting: the real game at real
speed, slow motion on the approach, a cut to a near-black **render view** that turns once round the
taxi and rises to a plan, and the payoff back in the game. `tools/breakdown/` films, captions, scores
and encodes one from two files.

| File | What it does |
|---|---|
| `tools/breakdown/studio.mjs` | A patched copy of the game in `/tmp/breakdown`, a dev server on it, headless browsers on a clock the tool owns |
| `tools/breakdown/film.mjs` | Films a video's shots to JPEG plates, several browsers at once |
| `tools/breakdown/cut.mjs` | Captions, sound and the MP4, or single captioned stills |
| `tools/breakdown/probe.mjs` | Runs a script in the filming copy: scouting a street, or sweeping test cases for a number |
| `tools/breakdown/page/` | The kit a shot is written with: `kit.js` cameras and clock, `render.js` the render view, `drive.js` putting the taxi on a line and driving it |
| `tools/breakdown/films/` | One `.js` (shots) and one `.json` (order, captions, extra sounds) per video. `steering` is the worked example |

```bash
node tools/breakdown/probe.mjs scout.js                          # find the road
node tools/breakdown/film.mjs steering --every 60                # a rough look at every shot, ~4 min
node tools/breakdown/film.mjs steering                           # every frame, ~15 min
node tools/breakdown/film.mjs steering fan pay --keep            # just these shots again
node tools/breakdown/cut.mjs steering --stills phero:200,fan:200 # captioned stills
node tools/breakdown/cut.mjs steering out.mp4
```

Plates and captions are separate on purpose: a caption or a sound changes with a re-cut in about two
minutes, and only a changed shot is filmed again.

## Writing a shot

A film sets `K.film = { seed, extra, shots }`. A shot is `{ n, setup(), f(i) }`: `n` frames at 60 a
second, and `f` returns what frame `i` looks like.

| Field | Meaning |
|---|---|
| `cam` | `K.gcam(x, z, height, { az, el })`: the game's own camera, `az` degrees round from it, `el` 33.05 by default and 89.9 for a plan |
| `v` | How fast time runs after this frame: 1 is real speed, 0.012 all but frozen |
| `min` | Draw the render view instead of the game |
| `foc`, `hide` | Render view only: where the grid is brightest, and leaving the taxi out |
| `hit` | From the frame of an impact on. The cut puts the crash there |

`K.put({ x, z, yaw, v, tune })` puts the taxi on a line at speed with every setting back to the
shipped one and `tune` on top, which is how a "without it" take is made: the same approach with that
one feature's switch off. `K.push(yaw)` holds the stick at a heading and `K.push(null)` lets go.
`K.run({...})` drives the same model without drawing, for sweeps and for a fan of real traces.
`K.show({ blocks, columns })` stands up the collision shapes, and `K.ribbon`, `K.dash`, `K.ring`,
`K.disc`, `K.cross` and `K.target` draw on the ground.

## Decisions behind it

**The patches go into a copy.** The camera override, the held draw and the stick override are three
lines each and have no business in the shipped game. Each one asserts its match, so a rename in
`main.js` stops the tool with the line it could not find.

**A shot gets a freshly opened game.** In a long session the taxi picks a rider up, and the pin, the
route band and the discs all turn up in frame. Long shots are cut into pieces for different browsers;
each piece simulates from the shot's first frame and draws only its own, so they join exactly.

**Three things quietly ruin a frame.** The quality governor drops the canvas to 1680 wide with nothing
logged (`governor=off`, and the cut refuses a plate that isn't 1920). MSAA is off by default, so
edges are jagged unless the copy forces it on. And `freeDrive.place` leaves `taxi.x` and `taxi.z`
where they were until the next update, so a trigger written on the taxi's position fires on frame 0.

**The taxi and the walls in the render view are the real ones.** The car is the game's mesh, and the
grey blocks are the boxes the collider tests, which is why they are a little smaller than the
buildings drawn over them.
