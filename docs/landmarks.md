# Building a landmark

What a landmark building should be, written down after a long run of getting it wrong in
instructive ways (the 4x city thread, December 2026). Read this before modelling any new building
that is meant to be noticed: a set piece for a neighbourhood, a venue, a shop with a job in the game.

![The reference landmarks and blocks](landmarks-reference.jpg)

## The references

> The models, the helpers and the render tool named on this page are **not on main yet**. They live on
> the 4x city branch (PR #1079, `claude/project-thread-ppeflm`). The rules below stand on their own.

These are the ones Tyler picked as the standard. When a new model is in doubt, put it beside these.

| | Model | What makes it work |
|---|---|---|
| Art deco movie theater | `STRUCTURES.cinema` | A plain stucco box that is *all front*: stepped piers rising to a fin, one red blade, a marquee. The side wall is nearly bare and that is right. Pairs well with ordinary neighbours |
| 50's diner | `STRUCTURES.diner` | The whole building is the idea: a chrome capsule with round ends, one red band, one strip of window, one sign. Three colours and a shape nobody mistakes |
| Cantina | `STRUCTURES.hacienda` | Low stucco hall, clay tile roof, a tiled porch on posts, a stepped bell gable. The roof and the porch carry it |
| Spanish church | `mission-church` in `src/city/hoods/mission.js` | Two domed bell towers, a round window, an arched door, a tiled nave. The most detailed of the six, and still every part is large |
| College hall | `STRUCTURES.hall` | Brick hall with stone bands and a slate hip roof, plus a clock tower with a copper cap. One vertical against one horizontal |
| Works | `STRUCTURES.factory` | Brick shed under a sawtooth roof with a banded chimney. The roofline is the whole silhouette |
| Works block | `rowBlock(b, 'industrial', rng, 'factory', 2)` | The whole lesson of rule 6 and 7 in one block: the works on its lot, and beside it a two-storey brick row in the same brick, with the same sawtooth skylights and a second chimney. You cannot tell where the landmark stops |
| College hall block | `rowBlock(b, 'campus', rng, 'hall', 2)` | The hall with two brick houses under slate gables. The neighbours repeat its wall and roof and leave the tower as the one tall thing |

`STRUCTURES` is `src/lab/riverbend/structures.js` and `rowBlock` is in `kits.js` beside it. Regenerate the sheet with
`tools/landmarksheet/shoot.mjs` (below).

## The rules

Each of these was a correction, and the quote is what prompted it.

**1. Embody the building. Don't put a hat on a box.** The first set of sixteen were ordinary
generator shops with one oversized icon on the roof (a steamer, a crab, a top hat), after the donut
shop. The verdict was "very one-dimensional": they "all read like sort of dirty New York buildings"
with a prop on top. What works is the recipe behind the **bank** and the **gas station**: the
structure itself is purpose-built and you know what it is from its outline. A roof icon is still a
fine idea now and then (the donut shop, the vet's dog), as the minority.

**2. Build it in the neighbourhood's own architecture.** A landmark is the strongest statement of
what its district is made of: stucco and clay tile in La Misión, brick and slate on Campus,
half-timber in Old Town, chrome on the highway strip. If you could move it to another neighbourhood
and nobody would notice, it is not finished.

**3. One big idea.** Each reference can be described in one clause: capsule with round ends,
sawtooth roof and a chimney, two domed towers. Before modelling, write that clause. If it takes two
sentences, cut.

**4. Few colours, large parts.** The complaint about the first neighbourhood kits was that they
were "way more detailed" than the island's own landmarks. Triangles were not the difference: the
donut shop and the fish market were within 20% of each other. **Colour count** was: the old fish
market baked 48 distinct colours and most kit pieces 35 to 60, against the island's landmarks at
around 20, plus dozens of tiny props. A pared-down fish market (a closed hall, one crab, one sign)
came to 9 colours and 2.1k triangles and read better. So: about twenty colours or fewer, and drop
any part that is under about a unit across. At play zoom one world unit is 7.7 pixels, so a
half-unit prop is four pixels of noise.

**5. True scale, or leave it out.** An airport and an arena "scaled to fit within a single block"
read as toys: "those things would never be a single block". A thing is drawn at its real size
relative to a house, or it is implied (a gate, a kerb, a sign at the fog's edge), or it is not in
the city. Never shrink a big thing to fit a lot.

**6. One lot, inside an ordinary block.** When every block was its own set piece, the city felt
"weird and uncanny": this block is a bank, this one is an ice business. A landmark takes one lot
(about 6 wide by 9 deep) and shares its block with ordinary buildings. Landmarks are rare, one
every few blocks at most. The ordinary buildings are most of what the player sees.

**7. The neighbours have to match.** A good landmark beside the island generator's flat-roofed
boxes still looked wrong (the guildhall's neighbour "doesn't really work at all"). Each
neighbourhood needs its own *ordinary* building types in the same vocabulary as its landmark
(`KITS` in `src/lab/riverbend/kits.js`: casa, balcón and tienda for La Misión; brick house, stone
lodge and dorm for Campus; and so on). **Roofs are the biggest signal** of a neighbourhood at this
camera, ahead of wall colour: the view looks down, and the roof is most of what it sees.

**8. Blend at the border by mixing whole buildings.** Where two neighbourhoods meet, the border
blocks draw their lots from both styles, about 75/25 on each side. That is "a way to blend between
hoods so it's not so stark". A 50/50 mix or three styles in one block reads as random, and a hybrid
building that is half one style and half another was never the ask.

**9. Keep it low enough to see the taxi.** The view is a fixed 33 degree diagonal and a sightline
climbs 0.92 of a unit for every unit it travels, so a four-storey street wall hides the car behind
it. Two to three storeys for a street; let a tower, a chimney or a dome be the one tall thing.
Detached one-storey houses everywhere read as a village, so a street still wants attached rows.

**10. Standing house rules still apply.** The roof differs visibly from the body. Geometry we model
has smooth normals unless a corner is meant to be sharp. Colours live in `palette.js` (or a kit's
`.colors.js`) once a model is in the game: the hexes written inline in `structures.js` are a debt
of the mock stage, to be paid when a piece is promoted. Trees are `treeParts`, water is the shared
water shader.

## Building one

`structures.js` has the handful of helpers the references are made from. Each returns a geometry
already coloured and stamped for the procedural surface shader, so a model is an array of calls:

| | |
|---|---|
| `B(w, h, d, x, y, z, col, top, side)` | A box standing on `y` |
| `F(wt, wb, h, x, y, z, col)` | A square frustum: a hipped roof, or a pyramid when `wt` is near 0 |
| `G(w, h, d, x, y, z, col, axis)` | A gable roof, its ridge along `axis` |
| `CY(r0, r1, h, x, y, z, col, n)` | A cylinder or cone |
| `S(r, x, y, z, col)` | A sphere |
| `convex(pts, faces, col)` | Any convex solid. It winds every face outward whatever order it was written in, which is the answer to the reversed-triangle traps in CLAUDE.md |

The lot is centred on the origin, about 6.2 wide in x and 9 deep in z. **+X and +Z are the two
faces the camera sees**, so the door, the sign and the detail go there and the other two walls can
be bare. Openings are thin dark boxes in `INK`, standing 0.05 to 0.1 proud of the wall; never
coplanar with it (`npm run check` scans for that). Surface materials are `MAT.STUCCO`, `MAT.BRICK`,
`MAT.TILE` and the rest in `city/procmat.js`.

The order that worked:

1. Write the one clause (rule 3) and name the neighbourhood's wall and roof (rule 2).
2. Block the silhouette in three or four solids. Shoot it. If the outline does not say what it is
   yet, more parts will not fix it.
3. Add the one accent colour and the openings on the two seen faces.
4. Count the colours. Shoot it beside two ordinary neighbours at play zoom (17 on a phone).
5. Only then move it into a kit, with its colours in the palette.

## Looking at one

**Mock before building, and show it rough.** Every useful correction in that thread came from a
picture, and the expensive mistakes were things built for hours before anyone looked.

```bash
npx vite --port 5199 &
NODE_PATH=$(npm root -g) W=1000 H=800 VIEW="0,0,10" OPTS='{"only":0}' \
  node tools/landmarksheet/shoot.mjs stage.js /tmp/cinema.png
```

`tools/landmarksheet/shoot.mjs` boots the real game in shot mode on headless WebGPU, hides the
city, and calls a stage module's `build()` to stand models in the game's own light, shadows, ink
and surface shader. That matters: a model judged on a bare three.js page was judged in the wrong
light every time. `tools/landmarksheet/stage.js` is the stage for the six references and the
template for a new one. `VIEW` is `x,z,zoom`: 10 fills a frame with one lot, 17 is phone play zoom,
and play zoom is where a model is judged. A kit piece with a workshop entry can use
`node tools/hoodshot.mjs --ids <id>` instead ([workshop.md](workshop.md#the-bench)).

## What is still open

- Street walls against detached houses: the recommendation on the table is attached rows of two to
  three storeys with detached lots only at the outer edge. Not decided.
- `tools/landmarksheet/civic.js` holds four mocks built to these rules (police station, fire station,
  hospital, center fountain). They are first drafts for a look, not references.
- The references other than the church live in a lab folder with inline colours. None is in
  the game's city yet.
