# Old Town (`oldtown`)

The metro's medieval quarter: crooked gabled houses, stone and slate, a clock tower over a cobbled
square. Built to the contract in [src/city/hoods/README.md](../../src/city/hoods/README.md).

| File | Holds |
|---|---|
| `src/city/hoods/oldtown.js` | `HOOD`, `LANDMARKS`, the four filler looks, `dress` |
| `src/city/hoods/oldtown-landmarks.js` | the seven set pieces (`LANDMARK_PIECES`) |
| `src/city/hoods/oldtown-parts.js` | geometry helpers, `c(name)`, `assemble`, `lampPost` |
| `src/city/hoods/oldtown.colors.js` | every colour (`COLORS`); to be folded into `palette.js` |

Everything builds in block-local coordinates and `assemble` moves it to the block: one lit mesh
(`propMaterial({ smooth: true })`, so drums and cones are round and boxes stay crisp), one unlit glow
mesh, and one mesh a mover, each mover on a pivot of its own. Pieces return `{ group, update?,
anchors? }` and leave `meshes`/`entrySite` for `hoods/index.js` to work out. Every piece's `glow`
answers its unlit meshes as `'window'`.

Triangles and meshes are measured with seed 7 (`census` in oldtown-parts.js); they move a little
with the seed.

## Fillers (the looks)

| id | Look | Triangles | Meshes |
|---|---|---|---|
| `oldtown-merchants` | Two rows of crooked gabled houses back to back: plaster and half-timber, each a different width, height and colour, leaning, jettied, with shop windows, awnings, hanging signs and window boxes. | 1600 | 2 |
| `oldtown-canalrow` | Tall narrow brick houses under stepped and necked gables capped in white stone, stoops and hoist beams, wrapping the +X+Z corner round a warehouse. | 2124 | 2 |
| `oldtown-arcades` | Two or three deep houses over a stone arcade (round arches, lit shopfronts set back under it), shuttered plaster floors, a tiled mansard with a dormer a bay. | 1984 | 2 |
| `oldtown-court` | Two stone terraces in an L with a stair turret in the corner, and a cobbled court open to the street: well, tree, bench, washing line, railings and a gate. Returns `anchors.court`. | 1800 | 2 |

Each varies with `rng`: house count and widths, heights, wall and roof colours, which windows are
lit, shops, leans, gable types, chimneys.

## Landmarks

In `HOOD.landmarks` order, so the first four are what a city with four slots gets.

| id | What | Moves | Gameplay hook, and the `anchors` for it | Triangles | Meshes |
|---|---|---|---|---|---|
| `oldtown-clocktower` | Stone belfry on a cobbled square with stalls, lamps and benches; lit clock on +X and +Z, copper spire. 17.3 tall. | Clock hands (a lap of the minute hand a minute), the bell swings. | The square is open paving: a diagonal short cut past the tower. `tower {x,z,w}`, `square {x,z,w}`, `stalls [{x,z,r}]` to knock over. | 2878 | 7 |
| `oldtown-market` | Iron-and-glass market hall, lit lantern roof, stalls inside and out, MART in lights. | No. | **A lane straight through the hall**, −X street to +X street, 3.4 wide and 3.3 clear under the portal. `lane {x,z,x0,x1,w,clear,axis}`, `stalls`. | 3674 | 2 |
| `oldtown-gate` | Gate tower astride a lane, four turrets, portcullis, curtain wall and bastions. 12.2 tall. | Two banners sway. | **Drive through the arch**: lane 3.8 wide, 2.9 clear under the portcullis. `gate {x,z,x0,x1,w,clear,axis}`. | 2436 | 4 |
| `oldtown-cathedral` | Nave, aisles, flying buttresses, apse, rose window, stained glass (all lit), tower with a slate spire. 15.5 tall. | No. | A fare stop on the steps (weddings, a getaway). `steps`, `door`, `stones [{x,z,r}]` (churchyard headstones, smashable like the graveyard's). | 1742 | 2 |
| `oldtown-windmill` | Whitewashed tower mill on a mound, thatched cottage, paddock. | The sails turn. | Hay bales to plough through. `bales [{x,z,r}]`, `mill {x,z,r}`. | 2178 | 3 |
| `oldtown-brewery` | Brick brewhouse, tall stack, kiln with a cowl, TAPROOM in lights, beer garden. | String lights chase (three unlit meshes taking turns, like the cinema's bulbs). | Barrels and tables to scatter; a fare stop at the door. `barrels`, `tables`, `door`. | 4656 | 5 |
| `oldtown-keep` | Ruined keep on a two-tier mound, one round tower standing. 12.9 tall. | The flag flies. | **A jump**: an earth ramp along the +Z side climbing from the −X kerb to a 1.47 lip, heading +X, with a sett landing strip. `ramp {z,w,x0,x1,lip,dir,axis}`, `keep {x,z,r}`. | 1515 | 3 |

The lanes, the ramp and everything "smashable" are geometry and anchors only: nothing here adds a
road-network edge, a solid exemption or a collision. `hoods/index.js` treats every static mesh over
1.2 tall as a free-drive solid, so the market, the gate and the ramp need the lead to carve their
lanes out before a taxi can use them.

## Street dressing

`HOOD.dress({ blocks, rng })` returns `{ group, lamps, glow }`: iron lamps on the +X+Z corner and
some seen edges of every block, a tub of flowers, and (between two Old Town blocks that are
neighbours by `bi`/`bj`) a string of bunting across the street at 5.2 with a 2.6 band of cobble
setts on the road under it. Three meshes for the whole hood. About 700 triangles a block.

`oldtown-street` is a **bench-only** entry in `LANDMARKS` (not in `HOOD`): the dressing on a 2 × 2 of
bare slabs, so it can be photographed. 2844 triangles, 4 meshes.

## Unfinished, and known flaws

- **The dressing has only been seen on the bench.** The setts are a decal on the asphalt at
  y = 0.012 (under road paint at 0.02) with `polygonOffset`; whether they sit well against the
  city's road shader, crosswalks and the route band is unchecked. `dress` returns `glow` but
  `hoods/index.js` does not yet pass a dressing's glow to the bloom.
- Bunting is boxes (12 triangles a pennant); it is the dressing's whole cost and could be quads.
- The hood's shop signs are plain coloured boards: the pixel font has no K or B, so only MART and
  TAPROOM are spelled out.
- The procedural surfaces (`aMat`: ashlar, brick, stucco, tile, shingle, paving, lawn) are stamped
  but were not visible on the bench, so how they read in the city is unseen.
- At the bench's hour (16.4) every +X face is in shade, so the gate's arch and the cathedral's rose
  front read darker than their +Z sides. The windmill's sails were turned 22.5° off +Z for that reason.
- The windmill's sail cloth and the keep's flag are thin shells that cast and receive shadow; no
  self-shadow blotching showed on the bench, but it is the case CLAUDE.md warns about.
- Lit windows are unlit geometry, so they are as bright at noon as at night.
- The keep's ramp is one-way (a kicker toward +X); nothing marks its back as a wall.
- A town hall (balcony, flags, steps) from the brief's ideas was not built.
