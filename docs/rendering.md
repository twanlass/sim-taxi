# Rendering

Three.js r0.180. **Every visual is generated in code** — there is no loader, no texture file and no
model file. (The sound effects are the project's only loaded assets; see [audio.md](audio.md).)

This page describes the renderer as it is. How it got here — superseded designs, first attempts that
failed, removed features, and what each `?x=classic` flag brings back — is in
[rendering-history.md](rendering-history.md), section by section in the same order.

## The low-poly look

Three things produce it:

1. **Non-indexed geometry + `flatShading: true`.** Shared vertices would smooth normals across
   faces; keeping geometry non-indexed is what gives every facet its own hard edge.
2. **Baked vertex colours.** `bakeColor()` in `util/geo.js` writes a colour into a geometry's
   vertex attribute before merging. Hundreds of props with dozens of colours then collapse into
   **one mesh with one material**, because colour rides in the geometry rather than the material.
3. **Position-keyed jitter.** `jitterVertices()` displaces vertices keyed on their **position**,
   not their index.

> That last point was a real bug. `IcosahedronGeometry` is non-indexed, so a shared corner appears
> as several separate vertices. Jittering per-index pushed each copy a different way and tore the
> tree canopies open. Keying on position keeps the surface welded.

**The one deliberate exception is the tree crowns, which are soft.** The props and buildings meshes
are `propMaterial({ smooth: true })` — lit from the geometry's own normals rather than the
screen-space derivative — and that changes nothing for any facet, because `bakeColors` has already
given every non-indexed face its own normal. The crowns alone are handed the ellipsoid's normal at
each vertex (`softCrown` in `city/props.js`), so they light as one rounded mass while the walls,
trunks and benches around them stay faceted. A pixel diff of the city before and after differed
only on crowns, and `tools/probe.mjs` asserts that every bent normal in those two meshes belongs to
a crown. One cost: the crown's own shadow-map self-shadowing now draws a hard terminator across a
soft gradient, where on a faceted crown it fell along a facet edge and could not be seen.

`palette.js` holds every colour in the game by name, plus `jitterColor()` for per-instance
variation. New colours belong there, not inline.

### Flat shading does not mean flat colour

`bakeColor()` writes one colour to every vertex of a geometry, which is what almost everything
here wants. `bakeColors()` beside it takes a colour **per vertex**, and the gradient survives —
which looks like it shouldn't, given every mesh in the project is `flatShading: true`.

It survives because `FLAT_SHADED` only reaches the *normal*. Three derives that from a
screen-space derivative of the view position; `vColor` stays an ordinary interpolated varying
either way. So a gradient across a triangle costs nothing but the numbers: no extra vertices, no
second material, no texture, and it still merges into the same one-mesh-one-material pile as
everything else.

The windows' base colour is built out of that.

### Window glass — `city/buildings.js`

Building windows are **stylised, not reflected**: one flat `window` colour with two hard 45° light
streaks across each façade, a broad one and a thin one beside it, the way an illustrator draws
glass. The panes are taken out of the merged building mesh into glass meshes of their own
(`glassMeshes`), which wear [the cars' finish shader](#car-finishes--propmaterial-gloss--in-utilgeojs)
as `FINISH.WINDOW`, and the streaks are drawn on that finish only (`WINDOW_STREAKS` in util/geo.js).
`?windows=classic` is the faux gradient, below, with the panes back in the merged mesh.

Two real reflections came first and both failed the same way: under a camera that never rotates a
flat pane reflects one ray, so the most it can show is a ramp or a split, which on an eight-pixel
pane reads as a fake gradient, or as an unlit hole on a face in shadow (Tyler, 2026-10-24;
[history](rendering-history.md#window-glass--citybuildingsjs)).

- **The streaks are lit by the face they sit on.** Their colour is the light that actually reaches
  the fragment: three's direct plus indirect diffuse, divided back out of the pane's own colour,
  so the shadow map, the AO and the sun's warmth are already in it. On a sunlit face a streak is
  bright and warm, on a shaded face a dim cool sheen, and on a lit face under a tower's shadow it
  drops with the shadow. That is what keeps a fake reflection from looking pasted on.
- **A flat sheen covers the whole pane** (`WINDOW_SHEEN`) by the same rule, so glass between the
  streaks reads as glass on a lit face and still goes dark in shade. It is sky blue at the light's
  *brightness*, not in its colour: in the sun's warmth it turned the lit panes a muddy yellow-grey.
- **45°, every 6 units** (`WINDOW_STREAK_PITCH`) along each façade, in the face's own coordinates
  (its horizontal tangent and height) off the flat normal from the derivatives. Edges are feathered
  over `WINDOW_STREAK_BLUR` (0.07 of the pitch, ~3px at play zoom): hard-edged, they read as
  painted stripes. The two visible faces lean opposite ways, so a corner shows a chevron.
- **They drift as the camera pans** (`WINDOW_PAN`, a quarter of the pan; half read as too fast), sliding across a building as the
  camera follows the taxi. It is the only motion a reflection can have under this camera.
- **Masonry keeps under its wall** (`GLASS_MIRROR`, which the streaks read as their strength):
  curtain walls and shopfronts at 1, punched windows at 0.6, for the `wallCeiling` reason below.
- **No mirror, no glint.** The window finish's `reflect` is 0, so the city march never runs on
  glass. The sun's half-vector is 57° off a +X façade and 48° off a +Z one, so a vertical pane could
  never catch a glint anyway.
- **What it costs.** No new program (the glass compiles to the cars' `prop-gloss…`) and up to four
  more draws (curtain and punched, the island and the west edge). The glass casts no shadow and is
  not an AO occluder, since the wall a hair behind it is both. Measured with `tools/gpucost.mjs` (seed
  11, 390×844 at DPR 2, SwiftShader, so relative): within noise of `?windows=classic` (under 1%),
  where the reflecting builds before it cost 2–4%.
- **At night** the light reaching a façade is the moon's and the lamps', so the streaks go faint
  and Rain Mode's lit windows draw over them as before.

Under `?windows=classic` the glass is the faux gradient: lerped from `window` toward `windowSky` by
a weight computed per corner of every pane. Nothing is being reflected — it is two numbers and an
exponential — but it holds up because **the camera never moves**.

Three things go into the weight:

| | What it does |
|---|---|
| **Height** (`SKY_RISE`) | Higher panes catch more sky, lower ones more of the street. This is the part that reads at play zoom, where a façade is 40px and a pane is 8 — it gives a mass a soft vertical falloff instead of a flat patch |
| **A diagonal streak** (`STREAK_GAIN`) | A soft band crossing the façade, which is what actually says *glass* rather than *dark paint*. Placed in a diagonal coordinate rather than aimed at anything: the eye reads the diagonal, not the geometry behind it |
| **Which way the face points** (`FACING`) | +X and +Z are the faces the camera sees and the sun lights, so they get it at full strength; the pair behind get a third. Without this the backs of buildings glowed as brightly as their fronts and the city lost its light direction |

Four details worth keeping:

- **The two front faces are deliberately unequal, and +X is the stronger one even though the sun
  favours +Z** (azimuth 56°). Matching the reflection to the light makes a corner read as one
  surface wrapped around it; opposing them puts a value break on the corner, so a tower reads as
  two glazed elevations meeting.
- **The streak position comes from a noise field over the city, not from each building's rng.** It
  is one sky: rolled per building, neighbours on a block caught the light at unrelated places and a
  street read as a row of independently lit objects. Sampled from a field at 26 units — about a
  block and a half — a run of buildings shows one sweep passing across them. The field is fixed-seed
  (the sky does not reseed with the city), which also means the whole feature draws **no rng**, so
  it is geometry-neutral: asserted identical massing across 60 seeds, and a before/after screenshot
  differs only by the colour under review.
- **A quad's gradient must stay on one axis.** A quad is two triangles, so interpolation is exactly
  linear only when the weights vary along a single axis; a twisted set of four corners shows the
  diagonal seam between them. Diagonal streaks come from varying the weights *between* panes.
  Curtain-wall bands are cut into `RIBBON_SEGMENTS` for the same reason — a band is one quad and a
  quad has two ends, so left-to-right is the only gradient it can hold, which gives a ramp across
  the whole façade and never the band the streak is meant to be.
- **A punched window never outshines its own wall** (`wallCeiling`). `windowSky` is more luminous
  than brick (0.25 against 0.18) and slate (0.20), so a pane at full streak on either comes out
  brighter than the masonry. On a curtain wall that is correct and wanted — the glass *is* the wall
  there. On masonry it inverts figure and ground, turning dark holes in a light wall into light
  patches on a dark one, and takes the scale cue with it. So the punched path carries a ceiling
  (0.52 on brick, 1.0 on the pale envelopes) and the curtain-wall path does not.

### Rooms behind the glass — `WINDOW_ROOM` in util/geo.js

Every building window looks into a room (Tyler, 2026-12-06). It is **interior mapping**: the
fragment shader sends a ray from the eye through the pane into a box behind it, and whichever face
it reaches first (back wall, side wall, floor, ceiling) sets the shade. No geometry and no texture.
`?interiors=classic` turns it off.

**Doors are the exception** (`glaze(geo, { room: false })`: the garage's office door, the burger
joint's and the gas station's). Rooms sit on a world grid 3.2 wide along the façade, so a 1.3-wide
leaf nearly always has a room's side wall somewhere across it, and the pan parallax drags that
wall's edge from one side of the leaf to the other as the camera moves. On a window it is one edge
of several and reads as depth; on a door it is a lone vertical line crawling over the glass, and it
was reported as z-fighting (2026-12-21). A door keeps its glass and reflection and loses the room.

- **What the shader knows.** `stampPanes` (city/buildings.js) gives every corner of every pane an
  `aPane` attribute: its place on its own pane in world units and the pane's size. A pane is a
  connected, coplanar run of triangles; thin edges and anything not vertical get size 0 and draw as
  plain glass. Only the glass meshes carry it, and only they compile the room (`-room` in the WebGL
  key, `|room` in the WebGPU one), so a car's paint pays nothing for it.
- **Rooms are a grid along the façade**, `ROOM_W` (3.2) wide in the face's own world coordinate, so
  a shopfront's bays and a row of punched windows look into the same rooms. The first build gave
  every pane its own box and read as a row of cupboards, with a wall behind every mullion.
  Vertically they are storeys of `ROOM_H` (2.8) cut from the pane. A pane shorter than that is a
  hole in a room's wall, so the floor drops below the sill.
- **What is inside.** A card part way in, parallel to the glass, carries a near-black silhouette
  picked per room by a hash: a desk with someone at it, a shelf, a plant, or (one room in ten)
  nothing. The back wall carries a dark doorway or a picture by a second hash. The card is at a
  different depth from the back wall, so the two slide against each other as the angle changes.
- **The eye is fake.** Under an orthographic camera every ray is parallel, so a true interior would
  never move when the camera pans. It would be a perspective drawing painted on the glass. The ray
  leaves a virtual eye `ROOM_EYE` (70) units back along the view axis instead (the real camera is
  400 back), so a window at the left of the screen is seen from the right and its room swings as
  the taxi drives past.
- **Lit by the sky, not the sun.** The room is the sky light on the pane (its indirect irradiance)
  times `ROOM_LIGHT`, so the AO reaches it but a tower's shadow does not. The first build multiplied
  the room into the pane's own lit colour, and on a face in shade that put a dark over a dark: every
  edge in the room disappeared. `ROOM_GLASS` (0.1) of the plain lit pane goes back over it as the
  glass's tint. The streaks and sheen draw over that at `ROOM_REFLECT` (0.55) of their old strength,
  because at full strength they lit a sunlit pane so far past its room that the room was gone.
- **What reads where.** Close up (zoom 5–6) the rooms read clearly: floor, back wall, partitions and
  silhouettes, and the swing on a pan. At the Joystick view's play zoom (about 13 CSS px a unit on
  a landscape phone) it reads as darker glass with a floor line in the bigger panes. Most
  silhouettes are a few pixels.
- **What it costs.** One more program (the glass's), compiled at boot with the rest. The room runs
  only on glass pixels. `tools/gpucost.mjs` at the Joystick framing (`--view 0,-8,15`, WebGL,
  SwiftShader, so relative) measured it inside the run-to-run noise: 534–538 ms against 537–544 for
  the classic glass.

### Wall detail — `city/facade.js`

Every tower wall carries the structure a real one has, drawn as value changes on its own colour:
a darker plinth under a lit string course at the top of the ground storey, a lit belt course with a strip
of shadow under it at every floor line (on the slab, clear of the window frames' sills), a cornice band at the top of each tier, lighter
quoins at the corners. Curtain walls get the same. A tier with no storey above its first line,
which is most of the city, is plain wall: there the string course, the cornice and its shadow
all fell in the top unit of the wall under the roof's own lip, four stripes in about eight pixels
at play zoom, and the plinth (the whole ground storey, darker) left the strip above it reading as
one more band.

**Punched windows stand in real frames** (`windowFrames`): a head and two jambs 0.2 proud of the
wall and a deeper sill (0.28) running past them, in the wall's own colour. The colour is not the
point; the head's shadow across the top of the pane and the lit reveals are, and they are what
turn a dark rectangle on a wall into a hole in it. Hand-wound quads, one geometry per façade like
the panes, with each face checked against the way it must point as it is emitted and asserted
from the winding in `tools/probe.mjs`. 40 triangles a window, about 2k across a city (mean of
four seeds).

**Curtain-wall glass is set back into the wall** (`recessShell`). A tower tier with ribbon glass is
built as a shell rather than a box: a core inset by `GLASS_RECESS` (0.14) with the glass on its
face, a skin on the box's own planes with a hole per band, and four reveals per hole joining them.
The head throws a shadow line across the top of the glass and the sill catches the light, and the
silhouette is the box it replaced. A frame cannot do this, because a frame only adds: the slim trim
it replaced still read as glass glued on. The trim survives where a band leaves too narrow a pier
for the reveal (`RECESS_PIER`) and on courtyard wings, whose faces are only partly exposed.

**The frames are their own mesh, and receive AO without casting it** (`frameMesh`, not an
occluder). In the merged mesh they were occluders, and a 0.2-unit protrusion against the SSAO's
one-unit radius smudged a dark halo onto the wall round every window. Receiving, they read their
own wall's occlusion, which keeps them at the wall's brightness on its shaded side: with no AO at
all they came out lit there, because AO scales the indirect light that is all a shaded face gets.
They still cast and receive the sun's shadow.

**Shopfronts are framed too, and the ground storey's blank sides get windows.** A shopfront is
split into bays by mullions roughly every 1.4 units and framed like a window; on the door's side the glass parts round the door rather than running behind it
(`partRound`). The glass runs 1.1 to 2.5 off the kerb (`SHOP_SILL`, `SHOP_H`): a sill at a walker's
waist and a head just under the door's, with the blank sides' windows on the same two lines. The sides off the street, which used to be bare wall, get a row of punched windows
on the ground storey (`GROUND_ROW`, tiers of 2.5 or more). Most of the city is a single storey
under its roof, too short for `floorLines` to fit an upper row, so before this 135 of 166
buildings (four seeds) were a shopfront on one face and three blank walls; now 51 are, and those
are curtain walls or too narrow to take a window. Since the [scale pass](city.md#scale-what-is-oversized-on-purpose-and-what-was-not-scale2classic)
neighbouring shops stand 0.4 apart instead of 1.7, and those off-street sides are party walls: blind
on the bottom tier, because two rows of sills meeting in that gap are a coplanar fight.

- **Structure, not texture.** At play zoom a unit is ~7.7px, so brick coursing or stucco noise
  is a shimmer. A line per storey and a base and a top are a pixel or two each on a phone, and they
  are what was missing: each wall used to be one colour from kerb to parapet, a printed box.
- **One attribute, one patch.** `stampWall` writes `aWall` (style, first floor line, distance
  along the face, face width) and `aWallTop` on each tier's box; `patchWalls` reads them in the
  fragment shader on the merged mesh (`wallMaterial()`), multiplies `diffuseColor`, and composes
  its key onto the material's. Everything else in the mesh carries zeros (`fillWalls`). The ledges
  sit on the same floor lines `floorLines` lays the windows on, so the two agree by construction.
- **No rng, no colour.** Every term is a multiplier
  (`PLINTH`, `LEDGE_LIT` and the rest), so the city a seed builds is unchanged and there is nothing
  new in palette.js. Lines are anti-aliased with `fwidth`, half a pixel each side.
- **It reads the un-animated position,** so during the entrance wave the lines ride up with the
  wall rather than sliding over it.

`?walls=classic` leaves the walls flat and the windows unframed ([history](rendering-history.md#wall-detail--cityfacadejs)).

### Procedural surfaces — `city/procmat.js`

**A prototype, 2026-12-04.** Surface patterns drawn in the fragment shader, on every tower wall,
every flat roof, the pavements and the lawns. On the towers they are picked per vertex: `aMat` is
(top id, side id, seed, scale), so any merged mesh can wear any pattern with no second material
and no UVs, and an up-facing face can take a different id from its sides. Each envelope family
has one: `brick` is brick, `concrete` smooth render like `pale`; *cast concrete* (plain poured concrete: control joints, a cloudy pour, lift lines, bug holes) is what the bridges wear (board-formed concrete read wrong on a building and on the bridges, so that pattern is stamped on nothing now; it stays in the Edit mode picker and its ⚙️ section), `tan` dressed sandstone blocks
(ashlar, lighter joints), `pale` render with a trowel cloud and rain streaks hanging off each
storey, and the curtain-wall families (`slate`, `glass`) metal cladding panels with dark seams on
the piers between the glass. Every flat roof's sunk deck (`lippedCap`'s `deck` stamp, from the
towers, the courtyard wings and the garage; the bank and car wash keep theirs) is membrane laid in
sheets with light welded seams and gravel, and so is the ledge where a tower steps in. Some
landmarks are stamped by hand, each picked in Edit mode and baked into its builder: the burger
joint's deck (flat roof) and its drive-through canopy (standing seam), the gas station's grey roof
panel (standing seam, on a 0.1 fall the ribs run down) and its store's walls (plaster), the bank's stone body, plinth and steps
(sandstone), and the crane site's new storey (cast concrete on its columns, slab and stubs).
The ground wears it top-only (`groundMat` in city/ground.js and city/centralpark.js): paving slabs
on every pavement and park walk, mown lawn (stripes, patchiness, clumps; no blades, which are
sub-pixel) on the parks and medians, with `?matground=classic` turning just that half off. The
river walks, every bridge's footways and the shore and park walks are paving too, in slabs the full
width of the walk ([city.md](city.md#sidewalk-width-sidewalks)). The bridges'
decks and structure (soffit, edge beams, end caps, abutments) are cast concrete, the drawbridge's leaf
included: the pattern reads the geometry's own position, so it rides a lifting leaf.
The road slab (and its fade skirt, so nothing stops on a line at the coast) is asphalt: aggregate
specks in a darker binder, a Voronoi crack network (F2 − F1 on a noise-wobbled coordinate, ~2.5 px
wide at play zoom, some edges dropped) over only the old stretches a slow noise picks, and
rectangular repair patches, fresh tar or worn, each ringed by a dark seal. `?matroad=classic`
turns just the road off. The paved junction recognises asphalt by colour, so it now reads the
colour from *before* the surfaces multiplied it (`baseAlbedo` in util/gpumaterial.js) — a crack
is still asphalt and keeps the asphalt tint. Painted road replaces the albedo, so paint covers the
cracks; snow and the wet look go on after.
Pitched roofs (`pitchedRoof` in city/buildings.js) wear one of three, up-facing faces only so a
gable's end triangles keep the plain colour: a tile roof is clay tile (courses shadowed at the
foot where they lap the next, a barrel per tile, staggered), and a slate roof is standing seam
metal (a lit and a shadowed half to each rib) or shingles (staggered tabs, slots, a strong
per-tab tone), picked off the lot's position so the city's `rng` stream is unchanged. These are
mapped onto the roof's own plane rather than the dominant axis: x along the eaves, y down the
fall line in true slope length (`onPlane` in `procNodes`), so courses run level and seams run
straight down at any pitch, on every face of a hip.

- **A multiplier, like the wall courses.** The envelope colour is the brick; the mortar is that
  colour lifted. No new colours, no rng draw (the seed comes off the lot's position).
- **Storybook scale, and a fade by footprint.** At play zoom a unit is ~16 device px, so a real
  brick course is half a pixel. Courses are 0.3 units (~5 px) and anything under `fadePx` (0.25, Tyler's pick; 1.5 was softer)
  pixels fades to its own average. The camera is orthographic, so this is keyed on `fwidth` of the
  pattern coordinate, not on distance: every pixel of the city is the same distance from the eye.
- **Bold enough to read at play zoom.** The joints are sized to clear the fade at play zoom:
  mortar 0.15 units (~2.4 px), concrete seams 0.13. The first cut's 0.08 mortar and fixed 0.05
  seam were under it, faded to their averages, and the walls read as flat colour until pinched in
  (Tyler: "Go bold so we can see it!").
- **One shader per set of patterns** (`?matsplit=classic` to undo, 2026-12-05). The id test is free,
  but a GPU sizes a shader's registers for its heaviest branch on every pixel, so one shader holding
  every pattern made a brick wall pay for the asphalt's Voronoi search. Before the first draw
  `tagProcSets` reads each geometry's `aMat` and names the ids it wears in an attribute
  (`procset_3_4_9` on the ground, `procset_9` on the asphalt skirt, `procset_14_15` on the props):
  three keys a build on attribute names, so that name is what keeps two meshes with different sets
  apart, and meshes with the same set share one build. 17 meshes tagged, 193 → 205 pipelines at
  boot, pixel-identical in a still. An untagged geometry (made later, or touched in Edit mode,
  which calls `untagProcSet` before it writes an id) compiles the full shader.
- **Lighter on phones** (`?matlite`, 2026-12-05). On a touch screen the shader keeps every pattern,
  the asphalt cracks included, and sheds the noise that is mostly under a pixel at play zoom: the
  detail stain at one octave instead of three and no grain, one octave on the cast concrete and
  stucco clouds, and no fine leaf octave on the crowns. That is four value noises a pixel off every
  patterned surface. The phone round that day had the whole layer as the iPhone's biggest GPU cost
  (off: 28-33 fps to 56 at 3x in the landscape Joystick view). `=classic` is the full shader
  everywhere, `=on` the lite one with a mouse too.
- **One sample, not three.** Every face it touches is an axis-aligned box face, so triplanar
  weights are one-hot and the default projects on the dominant axis only. `?mattri=blend` compiles
  the real blend for comparing cost.
- **WebGPU only.** It is a `surfaces` entry on the wall material (util/gpumaterial.js); the WebGL
  renderer, and so the workshop, draws the walls as before.
- **On every plain prop material, used where stamped.** `propMaterial()` puts the layer on
  everything but the vehicles (`gloss`) and the alpha-cut cards (grass, leaves); water and the
  emissive bits come through too and are unaffected. What it draws is decided **per mesh**: a
  geometry with no `aMat` compiles the layer to a constant 1 (`procNodes` asks the builder, and three
  keys a build on the geometry's attribute names), and on a stamped one a part on id 0 skips the
  pattern *and* the detail noise behind the id test. Measured on desktop Metal (`tools/gputime.mjs`,
  shot 0, 3 rounds): 5.98 ms of GPU a frame without it against 5.53 with it, which is noise, and the
  same 97 shader modules and 86 render pipelines at boot either way, since an unstamped prop writes
  the same WGSL it always did. `?matprops=classic` leaves it on the stamping builders only.
- **Foliage** (`MAT.FOLIAGE`) is on every tree crown, fir tier and flower-bed mound, stamped by
  `foliageMat` inside `treeParts` and `flowerBedParts` (city/props.js), so a new planting site gets
  it for free (its merge needs `fillMat`, as every stamped merge does). It is the one pattern that is
  **not projected**: a crown is a sphere, and the dominant-axis pick seams a sphere in a cross
  wherever two axes tie, so it samples a 3D value noise off the surface position instead and takes
  its footprint from `fwidth` of that position rather than of the projected uv. Clumps (`leafSize`
  0.5, ~8px at play zoom, five or six over a crown) with lit tops and dark crevices, a finer leaf
  octave that fades in as you pinch, and an underside shade off the crown's own soft normal. Every
  lobe of a tree is seeded off its trunk, so lobes share one clump field and meet without a join. No
  weathering layer on top. `?matfoliage=classic` stamps the greenery `NONE` instead.
- **Flowers** (`MAT.FLOWER`) are the flower beds' blooms, painted rather than built: on WebGPU a
  bed is one smooth 80-triangle mound (`bedMound`, city/props.js) instead of a faceted one with
  ~25 octahedra on it (~220 triangles), and the city's ~1,300 bloom meshes go. The pattern is the
  one that returns a **colour** rather than a multiplier: a 3×3-neighbourhood cellular scatter on
  the plan (xz), each cell's disc in one of `PALETTE.bloom` (a uniform array), overlaps resolved to
  the head the pixel is deepest inside, the foliage pattern between them, and a leafy rim below
  `bloomSkirt` on the mound's normal. Planar rather than 3D because a 3D scatter only shows a bloom
  where the surface slices its sphere, which caps the cover at a few percent; unseeded so
  overlapping mounds share one field and meet without a seam. `flowerBedParts` still takes every
  rng draw the geometry bed took, so the median trees after it come out the same on both
  renderers. The WebGL renderer and every headless tool build the geometry beds (the probe's
  footprint checks run on those), and so does `?matflower=classic`.
- **Edit mode** (dev only): the ▶ Play / ✎ Edit switch at the top of the screen freezes the game
  in place for zoom and pan (the inspect freeze, keeping your framing), and a Cmd/Ctrl-click on a
  surface opens a card beside it: which material that part wears, a picker to swap it (rewriting
  that id on every vertex with the same seed in that mesh, so one building or one bridge changes as
  a whole, or with **This part** only the connected piece under the cursor, such as a cap box on a
  wall box, which also reaches parts never stamped), that material's colour (a picker plus how much
  of the baked vertex colour it replaces, one uniform per material, `tuneColor` in
  city/procmat.js) and its levers. Hovering lights up what a click would take; the card drags by
  its header and stays where it was put. A prop that wears the layer but was never stamped
  (most of them) goes straight to the picker: the card zero-fills its `aMat` on the first click, one
  rebuild of that mesh. A mesh with no layer at all (a vehicle, or anything under
  `?matprops=classic`) gets an **Add uber shader** button that puts both on. A part given a material
  takes scale 1 if it had none: a zero-filled `aMat` carries scale 0, and the shader's
  `max(scale, 1e-3)` drew the pattern 1000× too fine to see. Swaps and colours are live until
  saved; "Copy edits" still hands them back as JSON (game/matedit.js).
- **Save** (dev server only), top right while editing or whenever anything is unsaved: every value
  on screen that differs from the source is written into the literal it came from, and you read the
  `git diff` and commit it. That is the ⚙️ panel (light, shadow, haze, grade, bloom and its per-kind
  intensities, CRT, AO strength, car finish and rim, shaders and material colours, street texture,
  difficulty, route blend, wreck fire, Loco, clouds, the city entrance), the 🎛 Drive panel (touch
  steering into `FREE_TUNING`, what was changed on the pad into `PAD_STEER`, the ¾ camera, the dead
  zones), the audio mix (`assets/audio/mix.json`) and the map's bends
  ([city.md](city.md#shaping-the-bends-in-edit-mode)). game/tunesave.js keeps one entry per system —
  a baseline, the live value, and a route from each key to its literal — and tools/tune-save.mjs
  edits the files: it parses each one and replaces only the value's own span, so the comment beside
  a number stays put. A value that names a constant read nowhere else rewrites the constant; one
  that is also read elsewhere (`brake: BRAKE`, which `HARD_BRAKE` doubles) or imported (`cruise:
  SPEED`, every ambient car's cruise) gets the number written in its place, because that is all the
  slider changed. Systems with a localStorage stash are diffed against the source; the rest against
  a snapshot taken at boot, so a URL override (`?flip=`, `?pedals=classic`, `?grade=`) is never
  baked. The sun and fill save into the keyframe row at the current hour (16.4 unless scrubbed), and
  not while the weather is tinting the light. Not saved, because they are not looks: the time of day,
  the day cycle and sun pin, the difficulty pin, the fare clock, the car count and the CRT/AO
  switches. Vite is told not to reload over its own write. ⌘-click variant swaps are edits to
  particular meshes rather than numbers, so they go to `tools/matedit-pending.json` (with the city
  seed) for Claude to bake into the builders. Road paint and wear have their own Save to repo.
  Its ▾ caret opens **Reset all to source**, which takes a second click within 3s: it forgets every
  stash Save knows about (shaders, street texture, grade, Loco, the Drive panel, the audio mix) and
  reloads, so the page comes back on the source's values and anything unsaved is gone.
- ⚙️ **Shaders** is a tab of its own: one section per material (brick, concrete, sandstone, plaster,
  cladding, the three roof kinds, flat roofs, paving, lawn, asphalt) plus Weathering and Look & mapping,
  every lever live, a reset per section, and the look as JSON. `?materials=classic` turns it off.

### Roofs — `roofDeck` in `city/buildings.js`

A flat roof's lip is the body's own colour a stop darker, and the deck inside it is a neutral grey
off a seven-step ladder (`ROOF_GREYS`): the step nearest the middle that clears the walls by
`ROOF_MIN_CONTRAST`, so the city's roofs are a family of greys and only their value varies with
the building under them. The garage keeps its dark trim deck. Clearance is a lit score
(`roofContrast`): at 4:24 PM a deck takes about as much sun as the sunny wall beside it, so the old
deck, the body at 0.67, came out the same tone as that wall. The score is the OKLab distance to the
sunny wall and to the shaded one (lit by sky: per-channel factors measured off a render,
`DECK_LIGHT`/`SHADE_LIGHT`), whichever is nearer; the old deck scored 0.057 on slate. Two tries
came first and were dropped the same afternoon: roofing finishes of their own (charcoal tar, warm
gravel) read as random, and shades of the wall's own colour put pink and sage decks on top.

A pitched roof keeps its tile-or-slate draw unless that lands on its own wall (tile on brick, slate
on slate and glass), where it takes the other (`pitchedFinish`, decided on hue: a tilted roof
catches more sun than a deck, so the lit score undersells it).

The buildings carried a pixel grain from #800 until 2026-11-27; it was removed
([history](rendering-history.md#building-pixel-grain--removed-2026-11-27)).

### Wheel wells — `archedBodyGeometries` in `geometry/wheels.js`

Every road vehicle's lower body — the fleet's cars, truck chassis, the cop cars and cruiser (through
`carGeometry`), the fire engine and the taxi — is one shared slab with an arch cut over each axle and
a dark liner (`wheelWell`, on the tyre's matte finish) filling the middle of the car as the well's back
wall, so no steering angle has the flank cutting the tyre on a slant.

The arch is sized to the **swept** tyre, not the still one: `ARCH_R = WHEEL_R + ARCH_GAP` clears a
wheel at `STEER_MAX` fore and aft and over the top, and `tools/probe.mjs` samples a tyre at full lock
on a car and a truck and asserts nothing lands in the panel. Because the wheels are oversized for the
camera, a car's arches run off both ends of the body — the corners are open below 0.81 — and they rise
to 1.34 against a 1.50 roofline. That last number is why the taxi's flank chequer stripe (since removed) rode the
shoulder: cut at the waist, it would have kept about two of its six cells. Anything else laid on a flank (the taxi's
rear door, the fire engine's band) is cut with the same `archOutlines`.

History: [what the arches replaced](rendering-history.md#wheel-wells--archedbodygeometries-in-geometrywheelsjs).

### Car finishes — `propMaterial({ gloss })` in `util/geo.js`

Every vehicle body and every wheel — the fleet, truck cabs and boxes, the cop cars, the cruiser and
the taxi, and [every other vehicle](#every-other-vehicle) — is `MeshPhongMaterial` rather than the
Lambert everything else wears, with one more patch on top of `patchProp`. Wrecks stay plain Lambert.

**Six finishes, one program.** `setFinish()` bakes an `aFinish` attribute per part —
`FINISH.TYRE`, `PAINT`, `GLASS`, `METAL` (the hubcaps, `geometry/wheels.js`, and the chrome
bumpers, `geometry/bumpers.js`), `MATTE`, for what a vehicle carries rather than what it is
made of (below), and `PATINA`, oxidised copper (the bank's dome, [city.md](city.md#the-bank)):
a satin sheen in its own green with no flop, since `METAL` is too hard a mirror and `PAINT` is
shared with every car — and the shader
indexes three shared `vec4` uniform arrays with it, so each finish has its own full set of numbers
(`FINISH_DEFAULTS`: glint, glint sharpness, glint bend, sheen, sheen sharpness, flake, reflect,
reflect edge, reflect bend, base colour) while every glossy material still compiles to the same
source. A geometry with no `aFinish` reads 0, so anything untagged comes out as tyre — matte rather
than mirrored; `tools/probe.mjs` asserts the car and the taxi carry all four.

**Metal is never paint.** The fleet is tinted per car through `instanceColor`, which multiplies
every vertex; the gloss patch swaps three's `color_vertex` for one that leaves the tint off
`METAL`, so a red car's bumpers are chrome rather than red. The cruiser's baked repaint
(`sim/police.js`) skips metal to match.

**Tuning them.** `?debug` → **Car finish**: pick a finish and its ten sliders retarget to it, plus
flake size, façade darkness and **Show finishes**, which paints each finish a flat false colour
(tyre grey, paint red, glass cyan, metal yellow) to check what the geometry tagged as what —
`?finishes` turns the same view on from a URL, for screenshots. Everything is live. **Copy
settings JSON** exports it as `carFinish`, whose keys are `FINISH_DEFAULTS` and
`GLOSS_GLOBAL_DEFAULTS`. **Freeze & zoom** (or `I`) stops the world with nothing over it and hands
the camera to `game/inspect.js`: wheel or pinch to zoom down to a frustum half-height of 2.5, drag
to pan, **Next car** (`N`) to step outward from the taxi, `I` again to resume where you were.
Paint's reflection is also scaled per material (`amount`: the taxi 1.33, a
cargo box 0.55).

**The diffuse keeps the flat normal.** Bending three's `normal` itself, which the diffuse reads too,
smooths the facets that make this a low-poly game into one rounded lump. Instead two *extra* normals
are bent outward by how far the fragment sits from the body's centre, and only the specular and the
reflection read them:

- **The glint's bends up to 45° at a panel's corner** (`glintBend` ≈ 1). It has to: the sun's
  half-vector sits about 45° round from both axes the traffic drives on, so a box panel bent less
  never lines up with it — a 17° bend rendered no glint at all on an axis-aligned car. A real car
  catches the sun on its curved shoulders; bent this far, the corner of a panel is that shoulder,
  and with a lobe this tight only the corner shows it.
- **The reflection's bends separately** (`reflectBend`, about 1.2 as tuned), which is what slides a
  skyline across a panel. It never reaches the diffuse, so the facets stay hard however far it goes.

**The specular is swapped, not tuned.** Phong's own specular line is replaced
(`GLOSS_SPECULAR_FROM`/`TO`) with two lobes: the glint on the glint normal, the sheen on the reflection's. It stays inside three's light loop,
so the shadow map is already folded into the light: a car in a tower's shadow has nothing to glint
with, and the cop's lamps glint off the cars beside it.

**The sheen carries metal flake.** The sheen is what separates paint from glass when no glint is
lined up, and paint's carries the flake — see [the layered finish](#car-paint--the-layered-finish)
below for how, and for why at play zoom it is a glow rather than a sparkle.

**The reflection marches the city.** The reflected ray is stepped through the height field
`game/sightline.js` already builds for the fare board, uploaded once as a byte texture
(`setGlossCity`). Under a roofline it returns a dark façade, otherwise the sky gradient
(`setGlossSky`, fed by `game/daylight.js`). Why not an env map: the camera never rotates, so the
reflected ray off a facet only changes when the *car* turns — a cubemap would hand a car driving
straight the same picture every frame. What changes as it drives is where it is.

**The ray is folded up off the road.** The camera looks down at 33°, so the honest reflection off a
side panel is the asphalt a metre away — correct and invisible. `gR.y = max(abs(gR.y), 0.12)`
mirrors it upward so a flank sees the street wall opposite.

All glossy bodies share one program (`prop-gloss`, `-ssao` as it applies): the per-shape numbers
are per-material uniforms, not source. `tools/links.mjs` counts it at boot, not mid-run.

History: [the first bent normal](rendering-history.md#car-finishes--propmaterial-gloss--in-utilgeojs).

### Every other vehicle

The plane, the civil and police helicopters, the trash barge, the sailboat, the container ships and
the L train wear the same paint (Tyler, 2026-10-14). Each builder tags its parts by what they are
made of — liveries, hulls, wheelhouses and car bodies are `PAINT`, glazing is `GLASS`, rotors,
skids, masts, rigging and running gear are `METAL`, the barge's fender tyres `TYRE` — and hands
its mesh `propMaterial({ gloss })`. `?vehiclepaint=classic` puts them all back on the plain
material they wore before; the tags stay on the geometry either way, since a plain material
ignores them.

- **`MATTE` is for the cargo.** The barge's heap, its rust streaks and grime, the sailboat's sail
  cover, the gulls riding the barge and a ship's deck and containers share their vehicle's mesh and
  material but are not paint. Every number is zero and the diffuse is 1, so they draw exactly as a
  plain prop does. `TYRE` is no answer to "not shiny": its diffuse of 0.64 turned the barge's green
  wheelhouse black when it was tried as one. It keeps an instance's paint off, as `METAL` does: a traffic
  car's tail lenses and its rims' dish are `MATTE`, and a red lens under a green tint came out black.
  A car drawn on its own bakes its paint in by the same rule (`paintGeometry`, util/geo.js).
- **The aircraft keep their AO off** (`propMaterial({ ao: false, gloss })`): they are transparent
  for their fade, so they cannot be in the AO prepass, and a receiver outside it wears the occlusion
  of whatever is behind it. That is one more program than the fleet's, shared by the plane and both
  helicopters.
- **The ships' curve is centred on a whole ship**, hull to funnel cap, measured off a throwaway
  build (`shipBounds` in `game/harborships.js`), because one material covers both hulls and
  everything on deck.
- **The ships and the train reflect at 0.55**, the cargo box's `amount`: a long flat side bends to
  grazing along most of its length, and at full strength the toon coat's sky band covered the
  whole train and a ship's whole bow — a silver streak across the city at play zoom.
- **The L train's body gets its own material** with the deck's fade and intro patched on top, so
  the deck and the columns stay plain.
- **Not covered:** the depot's neon taxi is a sign, the flatbed's deck and crates ride on a
  traffic truck that already wears the paint, and the skaters' boards are props.

### Car paint — the layered finish

The shipped default is the `real` look built on this (see the end of this section); everything below
is the layered paint it starts from, still one `?paint=layered` away. `?paint=classic` keeps the
paint before the layered one — its own GLSL, not the new shader fed the old numbers; see
[history](rendering-history.md#car-paint--the-layered-finish).

Paint is built the way a real one is layered, base coat up, and each layer is one of the `paint`
numbers in `FINISH_DEFAULTS`. The other three finishes leave every one of these at 0 and render
exactly as they did.

- **Flop** (`flop`). The base colour darkens toward a grazing angle, off the reflection's bent
  normal — whose view-space z *is* N·V under this camera. It is what gives a box panel a curve
  without touching the facets.
- **A metallic sheen** (`tint`). The broad lobe takes the paint's own hue, scaled to a peak of 1 so a
  dark red still gets a full red highlight. A white broad lobe over a coloured base is precisely what
  plastic looks like.
- **Flake** (`flake`, `flakeTilt`, `flakeSharp`, and the global `flakeSize`). Round chips, one per
  cell of the body's own space, each at a random spot and size and leaning off the panel by up to
  `flakeTilt`, each a mirror with exponent `flakeSharp` — so only a few catch the sun at once, and
  they cluster around the highlight the way real metallic paint does.
- **A clear coat** (`coat`). Schlick's Fresnel at 4%, off the bent normal, mixing the city
  reflection (below) over everything else. About 6% in the middle of a roof or a flank under this
  camera; capped at about half at the bent corners, because every corner of a box body is "grazing"
  and at 100% a corner turned into a slab of façade-black or sky-white. The glint stays the coat's
  own reflection of the sun, white.

**The flake is filtered, and at play zoom it is the glow, not the sparkle.** A chip's cell is
1/14.5 of a unit; a phone at play zoom puts ~16 px on a unit (DPR 2, portrait), so a cell is ~1.1
px, and any one pixel's answer depends on which cell its centre happens to land in — which changes
every frame a car moves a fraction of a pixel. That is shimmer. So the shader measures how many cells a pixel spans (`gFoot`, the screen-space derivative of the very
coordinate the cells are cut from), fades the sparkle out across 0.4–0.85 cells a pixel, and hands
its energy to the flakes' **mean lobe**: what a field of tilted chips averages into, derived from
`flakeTilt` and `flakeSharp` (`flakeMeanSharp`, the two widths added in quadrature). Both lobes are
normalised Blinn-Phong, so the fade moves the light rather than losing it.

Where it lands, measured on a phone framing (390x844 at DPR 2): sparkle is fully on at the closest
the player can pinch (zoom 14, ~4 px a cell), half-faded at the wreck cam (zoom 26), and gone to
glow at play zoom. Moving the camera a third of a pixel a frame at play zoom, paint pixels jumping
more than 12 levels frame to frame went from 4.3% (classic) to 3.3% on the taxi and 3.7% to 2.9% on
a traffic car; what is left is edges, which the paint cannot help. The sparkle is skipped outright
where `gFlakeVis` is 0, a branch a whole car takes the same way.

**The reflected skyline is soft.** Under a clear coat the reflection reaches the paint, and taking
the first step under a roofline as façade draws a ragged black claw mark from 14 coarse steps on a
white panel, which reads as a scratch. So the layered paint counts a step by how far under the roof it is, against a depth that grows with the ray's
length (`GLOSS_HIT_SOFT`): the further the thing reflected, the blurrier its edge.

**Three explored looks** sit on the same source behind `?paint=`, each the layered numbers with a
few overridden (`PAINT_LOOK_NUMBERS`) and up to four GLSL slots filled (`PAINT_LOOKS`):
`chameleon` turns the base hue by up to 2.3 rad as a panel turns away, so edges flip colour;
`satin` is a wrap — almost no coat, a broad sheen and a velvet rim; `toon` makes the glint and
sheen hard shapes and the coat one band of sky past 0.6 graze.

**`rim`** (the default 2026-10-16 to 17, `?paint=rim`): toon's hard glint and sheen in the paint's full hue, plus the
rim line, which every look but classic now wears. Two things make it:

- **The sheen takes the paint's full hue** (`tint` 1, toon has 0.5). Toon's half-white sheen is what
  turned the taxi pale blue-grey from above: a hard shape over most of a sunlit flank, half of it
  white. At 1 the taxi stays yellow.
- **The highlights are small.** Toon's glint and sheen snap on at cos 1.001 and 1.01 of the half-angle
  (`uToonCut`, shared by toon and rim) — past 1, so both are gone for now (set from the workshop
  sliders, 2026-10-19). The first cuts, 0.982 and 0.86, drew a sun-sized oval across the
  windscreen and a lobe over half the roof (Tyler, 2026-10-17); 0.996 and 0.975 followed.
- **The rim is found on the screen, not on the surface.** The bodies are flat boxes, so no normal
  says where an edge is. Each light steps the fragment 4 half-res texels toward itself across the
  AO prepass's depth (`gRimEdge`); where the step lands more than 0.4 units further back — road, or
  nothing — the fragment is on that light's edge of the car and takes the light's colour, shadow
  map included. The sun lights the sun-side edges, a cop's bar lights the edges toward the bar, a
  car in a tower's shadow has none, and turning moves the line. A second step straight up-screen
  adds a fainter sky-coloured edge. It needs the AO depth pass, so the rim look asks for it even
  under `?ao=off`. The first build, a Fresnel on the ellipsoid fitted to the body, painted patches
  over whole corners instead of a line.

The line takes each car's own hue by default (`?rim=paint`; a yellow taxi gets a gold edge, a white
cop a white one), `?rim=magenta|cyan|gold|white` tints every car one colour (`RIM_COLORS`), and
`?rim=off` compiles it out. `RIM_STRENGTH` is 1 (was 3; 0 for a day from the workshop sliders, 2026-10-19; 1 from 2026-10-20), and `?rimtune=` overrides it. The ⚙️ panel has its width (in half-res texels), strength, sky share,
car-colour mix and depth gap live, and the two toon cuts (past 1, that highlight is gone). `?paint=toon` is the look before rim; `?paint=layered` the
realistic layered paint described above, and `?paint=satin&rim=off` any look without the line.

**Flip colour, realistic paint and smooth bodies** (2026-10-17, experiments from Tyler's car-paint
brief). The flip colour turns the paint toward a deeper shade of itself (its own colour squared,
so yellow goes amber and white stays white) as the bent normal turns away from the camera, at
`uFlip` strength: 0.7 on `rim`, 1 on `real` (was 0.8), `?flip=` to override, ⚙️ sliders for strength and
falloff (power 4 by default, was 1.6). `?paint=real` is the brief's stack on this source: a sharp clear-coat glint over a soft
sheen, flakes, the full Fresnel coat and the flip, with both bends cut to a quarter because the
bends are what smeared the layered look's reflection across a box. `?carbody=smooth` rounds the
bodies instead: the arched body's profile corners filleted (0.14) and its flanks bevelled (0.05,
because the arches reach to within 0.13 of the top), cabins and the cop's cab as rounded boxes,
normals softened across anything under 40 degrees (`softenNormals`), and the paint material
lit from those normals rather than flat-shaded. Smooth bodies are not a default.

**`real` is the default** (2026-10-17). It dropped its sky reflection (coat 0; it washed the taxi pale, Tyler 2026-10-17) for
**painted reflection streaks** (`STREAKS`): a box panel reflects one point of the sky edge to
edge, so instead each flank and end gets a horizon line, and every panel two diagonal bands,
keyed to the body's box and slid by the flank's facing so they move as the car turns. Their colour
is the sky's, lifted toward its own brightness, so they fade at night. `real` once doubled the rim
to 8 texels, capped at 0.5 world units (`RIM_MAX_WORLD`); it is now 1 texel (workshop sliders,
2026-10-19). The cap was there because, uncapped, 8 texels at play zoom on a phone is 1.1 units, the
whole flank of a car. The rim and the streaks only go on car- and truck-sized bodies
(`gCarSized`); the harbour's ships wear the same paint and came out white under both. And it only
draws on a fragment the AO prepass drew itself: the helicopter, the plane and the river boats are
not occluders, so the ground behind their own pixel read as an edge everywhere and they came out
white. The gap is measured against the fragment's own plane carried along the step, so a
receding bonnet or roof is not mistaken for an edge (it striped the taxi's panels at 2x). ⚙️ "Reflection streaks" sets their strength (0.25 on `real`, was Tyler's 0.6; 0 elsewhere).

**Cost.** Per glossy fragment: two hashes, the derivatives, and two more Blinn-Phong lobes per
light (one at play zoom, where the sparkle is skipped). Cars are a few percent of the frame, and
`?bench` has a `paint classic` row to put a number on it on a device; SwiftShader cannot.

## Camera

`src/game/camera.js`. A fixed 3/4 orthographic camera:

```js
VIEW_DIR = (1, 0.92, 1)   // looking down the +X+Z diagonal
DISTANCE = 400
zoom     = 52             // the *base* half-height
punch    = 1              // Loco Mode's push-in, a multiplier on it
viewZoom() = zoom * punch // what is drawn — vertical world span is exactly 2 * this
```

No player-facing zoom, and one fixed default framing — that's a gameplay decision, not a limitation.
A fixed frame is what makes every tap unambiguous. **On a desktop** (viewport at least
`NARROW_VIEWPORT` = 768px wide, `main.js`) the frustum is sized by height and the whole city fits, so
the camera never moves during play and drag-to-pan is off. **On a narrow viewport** — a phone, where
the city runs off both sides — the player can drag to pan (`attachDragPan`, below), and two
follow-cams trail the taxi: an ambient one from the first frame of a run and a faster one under
Loco Mode. What changes the zoom is cinematic and brief: a wreck or another ending pulls `zoom` in
(`focusOn`), and a held Loco Mode pushes `punch` in. (`attachCameraControls` — WASD and wheel zoom —
exists in `camera.js` but nothing in the game attaches it.)

**One thing turns it, and only during a cut scene.** `state.yaw` swings the view about world Y, and
it is zero for the whole of play. The crash replay ([traffic.md](traffic.md#the-replay)) sets it
with `cutTo` for its swung cuts and hands it back at zero. Everything that is the arithmetic of the
fixed view is wrong while it is off zero: `BILLBOARD`, `RIGHT`/`UP`, the sightline's `RISE`, and the
clouds' ring placement. That is acceptable only because the replay hides the HUD, freezes the world
and frames the crash too tightly for any of it to be in shot. Anything that wants a turned camera
during play has to redo all of that first. **Anything converting between world units and the frame reads `viewZoom()`**, not
`state.zoom` — the two differ for as long as the pill is held, which is exactly when the taxi is
moving fastest and a marker sized off the wrong one drifts furthest from what it is marking.

**Two things override the fixed framing**, both by smooth-following the taxi and both on narrow
viewports only. `controller.followXZ` in `camera.js` closes a fraction `1 - exp(-dt * rate)` of the
gap per frame toward its aim, so the chase is framerate-independent. That aim is a little *past* the
taxi rather than on it — see [leading the car](#leading-the-car), which also covers why the ease's own
trail is cancelled rather than left in. Neither follow has a gate on the way *out*: the camera is
left wherever it landed rather than snapping back.

- **The opening follow**, at rate **1.5**. A run starts with the camera trailing the taxi and keeps
  doing it until the player takes the framing over — a swipe past `PAN_SLOP`, or a tap on a
  rider-finder chip. A swipe keeps it for good; a chip tap only borrows it, and hands it back at
  the end of [the peek](#the-rider-peek). It exists for the same reason drag-to-pan does: in portrait the fixed framing
  has already given up, so a run otherwise opens with the taxi off-screen and the player's first job
  is hunting for their own car. Gentler than the boost chase because it is ambient and runs for as
  long as it is left alone — at 1.5 the camera drifts after the taxi rather than locking to it, and
  a turn at the edge of frame doesn't whip the city round.
- **Loco Mode**, at rate **3.2**, which outranks it. Active only while `boost.isActive()`, and it
  ignores the player's takeover: a drag during boost is quietly overridden on the next frame, because
  panning is a planning gesture and boost is the opposite. The press also clears the takeover, so the
  camera stays on the car after the button comes up: still at 3.2 through `boost.isEngaged()`'s
  one-second tail and any drift kick still being carried, then the opening follow, until the player
  swipes again — the release is the moment a drift's exit kick fires, and a follow that stopped
  there would let the kicked taxi drive straight out of frame.

Both aim [past the taxi rather than at it](#leading-the-car).

### Leading the car

A follow centred on the taxi spends half the frame on road already driven, and under Loco Mode that
is the expensive half — the mode exists to cover ground, and the player was paying for it by swiping
ahead by hand, mid-boost, which is the one moment panning is the wrong gesture. So the follows aim
*past* the car and the car settles into the trailing quadrant: heading north-west it sits south-east
of centre with the north-west of the map opened up in front of it. On a portrait phone at the Loco
Mode top that is **52 → 68 world units of road ahead**, about three quarters of a block.

`followXZ` takes an `aim` — `{ x, z, gain, speed }`, a ground heading and a strength — and
`followAim()` in `main.js` builds it from the taxi's yaw and speed. `gain` is the speed against the
Loco Mode cruise ceiling (`boostCruise()`, 22.1 u/s by default — a function rather than a
constant since the ⚙️ panel can move it), which is what lets one number serve both
follows: full offset at the boost top, about 45% of it at ordinary cruise, and **dead centre at a
standstill**, where there is no "ahead" to look down and the player is reading the junction they are
sitting in. A caller that says nothing — the tutorial, whose first bubble is *pointing* at the car —
gets the car centred, and a standing offset eased back to zero rather than merely frozen.

**The offset is stated in screen space and converted back**, which is the whole reason `frameLead`
isn't three lines. A fixed world-space lead — what the passing lab uses, where the road runs due east
and nothing else is possible — buys wildly different amounts of visibility per heading here, for two
compounding reasons: the view is a diagonal, so a ground step up-screen is foreshortened to
`VIEW_DIR.y` = 0.55 of one across it; and the frustum is sized by *height*, so a portrait frame is
roughly 2:1 the other way. Multiplied out, the same world lead is worth ~4× more of the frame going
one way than the other — so the world distance has to stretch from **7.2 units across-screen to 28.6
up-screen** to hold the picture still. `tools/probe.mjs` asserts that ratio, and asserts the framing
itself by projecting the taxi through a real portrait frustum at eight headings.

Two details carry the rest of it:

- **The follow's own trail is paid back.** An exponential ease settles `v / rate` behind whatever it
  chases — 5.8 units at the Loco Mode top on rate 3.2, pointing backwards along exactly the axis this
  is trying to open up; left in, the boosting taxi sits past centre and the follow shows less road
  ahead than a static frame would. And the two follows run
  at 1.5 and 3.2, so the same speed trailed them by different amounts and the framing shifted on the
  Loco Mode press — the one frame the player is certain to be watching. Cancelling it is what makes
  `LEAD_FRACTION` a fact about the picture rather than an opening bid.
- **The offset eases on its own clock** (`LEAD_RATE` 2.4), slower than either follow. It swings
  through 90° at every corner, and at the follow's own rate that lands as a shove sideways at the
  moment the player is reading a new street. At 2.4 the frame opens into the turn over about half a
  second and never overshoots — measured at 30.6% of a half-frame through a junction taken at the
  boost top, against a 30% steady state.

Near the map edge `followXZ`'s clamp to `±HALF_SPAN_X` / `±HALF_SPAN_Z` absorbs the lead, which is correct: there is
nothing further out to frame. And a peek's ride home still lands exactly on the car — the follow then
eases the frame back open ahead of it, which is a drift rather than the snap the tracked aim exists
to avoid.

`attachDragPan` reports the takeover through an `onPan` callback, fired once per gesture on the frame
it crosses the slop — the same boundary that separates a tap from a drag. Both halves are asserted
headless in `tools/probe.mjs` against a stub element: a few pixels of finger travel must leave the
camera alone, and a real swipe must report exactly once.

Desktop gets neither. The whole city is in frame at all times there, and drag-to-pan is switched off
above `NARROW_VIEWPORT` — so a follow would slide the map around under a player with no way to stop
it.

**Drag-to-pan is the one concession**, and a phone is what forced it: the frustum is sized by
*height*, so in portrait the city runs off both sides and half the fares spawn where you cannot
see them. `attachDragPan` only treats a press as a drag once it has moved `PAN_SLOP = 8px` — below
that it stays a tap, because on a phone every selection lands with a few pixels of finger travel
and a camera that answers all of it slides the map every time you pick a fare. It reports
`didPan()` so the picker can swallow the click that closes out a drag, and it clamps the target per
axis (`PAN_LIMIT_X`/`_Z`, the half-spans; east reaches a further `0.7 × HARBOR_REACH` so the harbor
can be panned to), so the map can never be pushed off screen with nothing left to steer back by.
Drag-to-pan is also on at any width in debug mode, so the audio panel's placed sounds can be
auditioned. History: [how the follows used to end](rendering-history.md#camera).

### Loco Mode's push-in

The frame tightens by **`LOCO_PUNCH = 0.76`** while Loco Mode is held, and eases back out on the
release. An orthographic camera has no field of view to widen, so the whole of "the lens reacts" is
the frustum: everything on screen grows by 1 / 0.76 and the city crowds in. It is a change to the
frame, not to the framing — the taxi stays at exactly the same place in the picture, because
[the lead](#leading-the-car) is stated as a fraction of a half-frame and scales with it.

**It answers a hold, never a tap.** Releasing mid-spend is a designed input — a short tap costs a
short slice of fuel, see [boost.js](../src/game/boost.js) — so the pill gets jabbed constantly, and
a push-in keyed on the press popped the frame on every one of them. `boost.heldSeconds()` is the
clock and `LOCO_PUNCH_HOLD = 0.25s` is the line between the two gestures: a jab is over before it
elapses and the frustum never moves at all. That threshold is also **dead time between the press and
the reaction**, which is why it is not larger: it is twice a touchscreen tap (80-120ms is typical,
200ms a slow one), and under about 0.2s it stops being a gesture test and becomes a race. Once earned it survives the [momentum
tail](traffic.md#boost-crazy-taxi-mode) (`isEngaged()`), so feathering the pill — letting go and
grabbing it again inside the second the taxi is still at full tilt — holds the frame still instead
of breathing it out and back in. Earning it always takes a hold, though: the latch can stay on through a tail,
never switch on during one.

**In hard, out on the car's own clock — 9 and 3.** The rate is half of whether this is visible at
all: the eye reads the *speed* of a scale change far more readily than its size. At 9 the push-in is
63% there in 0.11s and done inside 0.35s, so the whole move lands under the wheelie and the flame
rather than arriving after them.

What stops that being a **cut** is that it still spans frames: the steepest frame at 60fps covers
**14% of the move**, seven or so frames of travel. That fraction — not a percentage of the frame —
is what `tools/probe.mjs` asserts, because it is the claim that survives the next retune. The way
out is a third of the speed, and that one is not taste: it has to outlast the momentum window
(`BOOST_COOLDOWN`, 1s) the taxi spends coasting its speed cap down, so the width comes back as the
speed does. Any quicker and the frame is full-width with the car still doing 30, which reads as the
mode ending early.

The depth and the rate are one decision: 24% dribbled out over a second is a frame that drifts, and
24% in one frame is a cut. History: [the three settings it took](rendering-history.md#loco-modes-push-in).

**What bounds the depth is look-ahead**, since the lead is a fraction of the frame and shrinks with
it: at the Loco Mode top on a portrait phone the road ahead goes from **124 world units to 94**,
against the `GHOST_RADIUS = 46` at which a hidden car
[lights its outline](#nearby-traffic-ghost-outlines--gamecarghostsjs) and the `PITCH` of 20 between
junctions. Still twice the warning radius and four junctions of road — but this is the one constant
here with a **floor** under it rather than a preference: past about 0.6 the frame edge closes on the
distance the outlines are warning at, and the mode starts hiding what it is about to hit.

`punchZoom` sits **outside the priority list** below rather than in it: it decides how tight the
frame is, not where it points, so it composes with whichever claim owns the target that frame — the
same shape, and the same reason, as `updateShake`. It gives way only to the opening vignette and the
end-of-run focus, the two claims that set the zoom themselves.

**It is narrow-only**, like the follows, and for a sharper reason than theirs: the desktop framing is
*sideways*-tight, not vertically tight. Measured across 12 seeds, the city reaches **92.5% of the
half-frame across a 4:3 desktop** at `PLAY_ZOOM` and only 77% of it up-screen — so the push-in would
carry its edge to 122% and crop the map outright, permanently, since drag-to-pan is off above
`NARROW_VIEWPORT`.

`tools/probe.mjs` drives the gesture at 60fps against a real frustum, because neither half has a
tell in a still: a tap must leave the frustum bit-for-bit untouched, a hold must actually arrive at
the constant, the steepest frame must not read as a pop, and the release must give all of it back.

### The rider peek

A tap on a rider-finder chip (`?chips=on` only now — see [finding the next
rider](gameplay.md#finding-the-next-rider)) takes the camera to that rider — narrow viewports only, same rule as
everything else here — **holds them in frame for a beat, and then rides back to the taxi**. It
**pans rather than cutting**, and it is a different curve from either follow above:
`controller.glideTo(x, z)` starts a one-shot tween, `updateGlide(dt)` steps it from the frame loop,
and it retires itself on its own clock. `controller.peekAt(x, z, getReturn, onArrive)` is the whole
round trip, and it is what a chip tap actually calls.

A cut costs the player the one thing the fixed camera was chosen to give them. With the whole city
no longer in frame, a teleport leaves them re-reading a screen of near-identical blocks to work out
which way the map moved and whether the rider now under the chip is the one they tapped. Riding the
move across keeps the city continuous.

**And it comes back**, because showing the rider is a glance rather than a destination. The taxi is
already driving at them on the same tap; leaving the camera parked on the kerb means the player
watching an empty corner while their own car is off-screen somewhere, so every chip tap ended in a
drag back across the map by hand — the same distance the pan had just saved them, on a clock that is
draining. The three legs are one glide, so they all sit at the same rung of the priority list below:

| Leg | What it is |
|---|---|
| **Out** | The pan to the rider's kerb corner. Ordinary `glideTo` curve and duration. |
| **Hold** | `PEEK_HOLD = 0.9s` sitting dead still. Long enough to read who is waiting and where, short enough that it never feels like being *shown* something. Measured against the legs either side: much under this and the camera reads as arriving and immediately changing its mind. |
| **Home** | Back to the taxi — whose **destination is re-read every frame**, because it has been driving the whole time. A leg aimed once at the start lands on the patch of road the car left; over a typical peek that is about 5 units out. |

The tracked aim is also what makes the handover clean. At the end of a smootherstep the camera is
moving at exactly the tracked point's speed, so it lands *on* the taxi already travelling with it —
`panToRider`'s `onArrive` then clears `cameraTakenOver`, handing the framing to the opening
follow-cam with no gap to close and nothing to snap. Handing it back matters as much as the trip
does: park the camera on the car instead and the car simply drives out of the frame the peek just
spent a second putting it in.

`onArrive` fires **only if the whole sequence runs out**. Everything that outranks a pan drops the
peek where it stands — a finger on the map, a boost chase, a wreck — and the callback never comes,
so a player who swipes away mid-peek keeps the camera they took rather than having the follow-cam
tow the map off it.

**A tween, not the exponential ease the follows use.** `1 - exp(-dt * rate)` leaves at its highest
speed on the very first frame — right when you are closing a gap that keeps reopening, and most of
the way to a snap when you start from a dead stop. The easing is **smootherstep**
(`k³(6k² − 15k + 10)`), which zeroes acceleration as well as velocity at both ends; plain smoothstep
still shows its start as a flick over a move this short.

Duration is **distance / `GLIDE_SPEED` = 150 u/s, clamped to 0.32–0.75s** — so a hop to the next
block and a cross-town pan both travel at a legible speed, without a short pan degenerating back
into a snap or a long one leaving the player watching the camera with a clock draining. The clamp
ceiling binds past 112 units; the city's full diagonal is 141.

It sits at the **bottom of the camera priority list** — [the closing shot](#the-closing-shot), then the two follows, then this
— and it is *dropped*, not paused, by anything above it: `followXZ` and `focusOn` both clear it, as
does `panBy`, so a finger on the map wins on the frame it lands rather than fighting a tween that is
still writing the target. All three legs live in the one `glide` field for exactly that reason —
every existing handover drops a peek the way it always dropped a pan, with nothing left half
sequenced behind it. The tap that starts a peek also takes the camera over, so the opening follow is
out of the way for the whole flight. The **dispatch doesn't wait for the pan** — the fare's clock is
draining, so the taxi leaves on the tap.

`tools/probe.mjs` asserts the ease-in (first frame moves far less than a linear step), the exact
arrival and self-retirement, the distance-scaled duration and both clamps, and that a drag mid-pan
kills it. The peek is walked leg by leg against a stand-in taxi driving a straight line: that it
pans out first, that it then sits still for about a second, that it lands on the moving car to
within floating-point exactness rather than near it, and that a drag, a boost chase and a wreck
focus each cancel the ride home *without* reporting an arrival. `tools/smoke.mjs` covers the same
round trip in a real browser, on the gap between the camera and the taxi: how far it ever got is the
evidence it visited the rider, where it ends up is the evidence it came home.

### Getting back to the taxi

The camera is the player's the moment they swipe, and it comes home on its own once they leave it:
**1.5 seconds with no touch on the map** (`CAMERA_RETURN_IDLE`, `updateCameraReturn` in main.js) and
it rides back to the taxi through the same `panToTaxi` the chip below uses, flash included, and the
follow-cam picks it up from there. Any pointer activity on the canvas restarts the count, a finger
resting on the map holds it, and nothing counts while another claim has the camera (a glide, the
tutorial, the vignette, the end-of-run focus). It runs on phones only, where the follow-cam does.
The 1.5 is a feel pick (it shipped at 3) rather than a measurement, and the trade it makes is with
[the edge arrow's look](gameplay.md), which was left off any timer because a player who rode out to
a fare may be reading the board with their thumb off the glass. `?camreturn=classic` leaves the
camera wherever the player put it, as it was before
([history](rendering-history.md#camera)).

That return is the whole answer by default. **The taxi-finder chip is off** (Tyler, 2026-10-20:
"get rid of the taxi button"); `?taxifinder=classic` brings it back, and the rest of this section
describes it as it behaves under that flag.

`src/game/taxifinder.js` covers the gap before that. The taxi can still drive off the
frame entirely, which on a phone is one look across town away, and dragging the map until the
yellow car turns up is a hunt across near-identical blocks on a clock that is draining. So while
the taxi is **completely** off-frame a chip of it fades in at the opposite end of the bottom row
from the rider chips, and a tap rides the camera back. Same affordance as those, pointed the other
way: they answer *who is waiting*, this answers *where am I*.

**The test is the whole silhouette outside the frame**, the car's on-screen radius included (2.79
world units, measured off the built mesh, times the live pixels-per-unit so a zoom change can't
shift it) — not "mostly off" and not "near the edge", because a chip offering to find something the
player can still see is one they learn to ignore. Two things keep it off the boundary: **14px of
hysteresis**, so a taxi tracking the frame edge doesn't blink it on and off, and a **0.4s dwell**,
so a car clipping a corner never raises it at all. It is armed off the *raw* frame rather than the
safe-area insets, unlike [the drop-off arrow](#off-screen-drop-off-pointer) — the canvas draws under
the status bar, so a car up there is on screen even with hardware sitting over it.

The camera move is `controller.chaseTo(getTaxi, onArrive)` — **a peek's ride home with no trip out**,
sharing its code. Same smootherstep and the same distance-driven 0.32–0.75s, because it is the same
kind of move: the player asked to be taken there, not teleported. The aim is re-read every frame, so
it lands on a car that has been driving the whole time and is already travelling at its speed, and
`onArrive` clears `cameraTakenOver` — the framing goes back to the opening follow rather than being
parked on a car that would drive straight out of it again. As ever, anything outranking a pan drops
the ride and the callback never comes.

The chip is **the car and a disc, and no ring**: a rider chip's ring is a clock, and the taxi has
none. So the ring's 49px outer diameter becomes the disc itself, which is what keeps the two bottom
corners the same weight. Inside it is the real `createTaxiMesh` lit by the city's own sun
(`mirrorSceneLights` in `game/avatarlights.js`, shared with the rider chips and the cargo chip), parked at the same
front three-quarter the tutorial's still avatar uses — the best-lit pose, at 0.84 of full sun. It
does **not** turn to the taxi's heading: at 44px a yaw is noise, and three quarters of the compass
would put the car's lit flank away from that camera and leave the chip a dark smudge for most of a
run. Which way to look is what the camera move answers.

**The car flashes when the ride lands** — the same white emissive lift on the same envelope a courier
box landing in it fires (see [the accept flourish](#the-parcel--geometryparceljs)), because it is the
same claim about the car: *this one, here*. On arrival rather than on the tap, and that is the whole
timing: the flash is over in 0.29s where the ride takes up to 0.75s, so firing it at the press would
spend it on a car that is still off-frame. It rides `onArrive`, so a swipe away mid-ride cancels the
flash along with the trip.

Armed only when nothing else has the framing: a run that has ended, a tutorial pointing at the city,
or a pan already in flight — including its own, which is what drops the chip on the tap.

### The closing shot

Every ending gets the same beat: the camera eases into whatever ended the run, the sim drops into
slow motion, and the run-end screen waits for both. It is one claim at the **top** of the priority
list — `controller.focusOn(endSpot.x, endSpot.z, endZoom, dt)`, which moves the target and the zoom
together on one rate so they converge in step — and it runs on **every** viewport, not only narrow
ones, because it is a cut scene rather than a driving aid. Only three numbers differ:

| Ending | Where it looks | Zoom | Slow-mo floor | Banner waits |
|---|---|---|---|---|
| **Wrecked** | the impact point | 26 | 0.18 | 2600ms |
| **Busted** | the taxi, with the cop that caught it already alongside | 26 | 0.42 | 2000ms |
| **Too Slow** | `fares.state.failSpot` — wherever the rider gets out | 30 | 0.40 | 3000ms |

The timeout is the odd one out and it is what the third row is for: nothing happens *to the taxi*, so
there is no impact to point at. What it has instead is the **rider**, who gets out and goes — the
`beginBail` animation a missed VIP has always had, reused verbatim for the ending
([gameplay.md](gameplay.md#they-leave-and-they-let-you-know)): out of the cab, `%#&@!!` overhead, a
fast run and a fade. `fares.js` names where that happens (`state.failSpot`) rather than main.js
guessing, because it is the same call that starts the bail. A rider aboard gets out at the **taxi**;
one who gave up waiting walks off their own **pavement corner** — the corner, not the junction
centre, because that is where the pin and its ring actually stand, and at this zoom the difference is
the subject sitting several units off frame centre.

The drop-off ring at the far end is left standing (`keepDestination` on `beginBail`), so the usual
way this goes — a trip that died within sight of the corner it was owed — has both in
frame. The rest of the board still goes, and the expired fare still leaves `state.fares`, so nothing
keeps ticking.

**The banner delay is sized off that animation, in sim time rather than its own.** `BAIL_SECONDS` is
2.2 and the delay is wallclock, so the slow-mo ramp has to be integrated to compare them: its first
`SLOW_MO_DURATION` = 2100ms averages a scale of (0.4 + 1) / 2 and spends 1.47s of sim, and the
remaining 0.73s runs at 1.0 — so the bail is ~2830ms on the clock and 3000 clears it with a beat to
spare. `fares.update` also keeps
ticking `updateExits` past `gameOver` for this; without that the bail freezes on its first frame.

The taxi **stops** for it, exactly as it does for a bust (`crashed`, the flag every loop in
`traffic.js` already skips): the run is over, and a car still driving a route to a fare that no
longer exists — out from under the rider climbing out of it — argues with the ending being shown.

Shallower slow-mo than a wreck and a wider stop on the zoom, both for the same reason: there is no
blast to stretch out and nothing on its way in, so the beat is a *held look* rather than a replay. At
wreck depth the city around the marker crawls with nothing to justify it, and at wreck zoom the
marker fills the frame and the junction it stands on — half of what makes it a place — is cropped
away. All the delays are wallclock, so the slow-mo never stretches the wait for the retry screen.

The `VIEW_DIR` diagonal has consequences elsewhere: screen-up is world `(-1, 0, -1)`, which is why
riders are placed on the `-X-Z` kerb of a junction — the block on the `+X+Z` side sits between the
camera and anything standing on it.

Because the camera is orthographic, world-units-per-pixel falls straight out of the frustum
height: `(2 * zoom) / clientHeight`. Drag-panning converts pointer pixels into world units with it
(`camera.js`). At play zoom 1 unit ≈ 7.7px, so effects that need to *read* at play zoom must be
sized against the camera, not by eye in a close-up.

History: [the old drop-off aim, the 2400ms delay, the timer ring and the invisible skid mark](rendering-history.md#the-closing-shot).

## Lighting

`src/game/scene.js` returns `{ scene, sun, hemi, sky, fog }`:

- **`sun`** — a directional light with shadows. Under WebGPU they come from [two maps](#two-shadow-maps--gamesplitshadowjs),
  the standing city drawn once and what moves drawn every frame. Both cover the whole island, so three's own culling in the shadow pass passes every caster on the map. Before
  each frame `game/shadowcull.js` turns `castShadow` off for the casters whose shadow cannot reach
  the view (the caster and its shadow on the ground, as one capsule, tested against the camera), and
  turns it back on after. That took the 2048² shadow pass from 135 draws to 53 in a headless run
  (2026-11-22), and renders pixel-identical to drawing them all. The warm-up holds it off so every
  depth program still links at boot. `?shadowcull=classic` draws every caster.
- **`hemi`** — a hemisphere light for ambient fill
- **`sky`** — the *material* of a sky dome, whose `topColor` / `bottomColor` uniforms are the only
  handle on sky colour
- **`fog`** — the haze, [below](#atmospheric-perspective)

The default is golden hour: 16:24, sun 28.5° up, `#CFBD8C` at 3.55 intensity over a 1.20 fill. Both
are held down to leave the shadow tint below something to work against — a bright sun over a bright
fill lights the shade almost as well as the lit faces, and a tint on it has nothing to bite on.
History: [where they started](rendering-history.md#lighting).

The ⚙️ panel drives all four live — the sun's colour and strength, and the fill's **two** colours,
`Fill sky` and `Fill ground`. Two because `hemi` is a hemisphere light and one well would only tint
the half of the scene facing up; a single "ambient colour" would leave every underside the colour it
already was, which reads as a broken control. Touching any of them stops the day-cycle clock, which
would otherwise overwrite the change on the next frame.

### Aiming the sun — `aim` in `game/daylight.js`

The hour drives two separable things — where the sun *is* (`elevationAt`, `azimuthAt`) and what the
light *looks like* (the keyframe colours) — and one slider for both cannot say "golden hour, but with
the shadows coming from over there".

`Pin sun` splits them. Pinned, `apply()` takes the direction from `aim` and leaves everything else on
the clock: the sun's colour and power, the fill, the sky and the haze all keep cycling while the
shadows stay where they were put. `Sun bearing` runs the full 0–360° — the arc only ever sweeps 10°
to 175°, and reaching the three quarters of the compass a day in this city never visits is the whole
point of the control. `Sun height` runs `MIN_ELEVATION` to 90°.

**Pinning deliberately does not stop the day cycle**, unlike every other manual control on the panel.
Those all fight the clock for one value, so they have to take it away from it (`takeManualControl`);
this one takes a value the clock then has no further opinion about. A day running its colours through
a sun that stays put is the point of the pin, not a contradiction to resolve. Both sliders track the
arc live while unpinned, so they always read where the sun actually is, and moving either one pins it
— no ticking a box first to make the control do something. Unticking `Pin sun` snaps back to the arc
at the current hour.

Two bounds worth knowing:

- **`MIN_ELEVATION` (6°) is a floor on the pin as well as on the arc.** Below it the light is under
  the ground plane and throws its shadows *upward* through everything; at 0° exactly every building's
  shadow is infinitely long and the map goes solid dark.
- **A low sun throws shadows longer than the shadow camera's own extent** (`MAX_SPAN * 1.05` in
  `scene.js`), so the far end of one can be clipped. The arc has always had this at dawn and dusk;
  the pin just makes it reachable at any hour.

### Two shadow maps — `game/splitshadow.js`

The sun does not move during a run (`daylight.setCycling(false)` in `main.js`; only the ⚙️ panel's
cycle box moves it), so the city's shadows come out the same on every frame. The sun's shadow is
therefore two maps, combined with a `min` in a custom `shadowNode` on the sun:

- **The standing city**, 4096² (twice the budget's size, capped at 4096): every building, landmark,
  bridge, the river walls and the L track. Drawn once, and again only when something in it changes:
  the sun moves, a static caster is hidden or shown, or one turns out not to be static after all.
  0.066 units a texel, about half a pixel at play zoom.
- **Everything else**, 2048² (the budget's size), drawn every frame like the old single map, but
  only with what moves: traffic, the taxi, people, boats, the train, the turning signs, the
  drawbridge's leaves. `game/shadowcull.js` still culls this pass, and leaves the static casters
  alone, since culling one would bake its absence into a map that is not redrawn when the camera
  comes back round.

**On a touch screen the movers' map is drawn every other frame** (`MOVER_HALF`; same
`pointer: coarse` test as procmat lite), so its pass is paid on half the frames and a skipped frame
samples the map from the one before. A mover's shadow is then a frame behind it on alternate frames:
at the phone's 30 fps cap that is 0.28 units (2.2 px) at cruise, the top of ambient traffic, which
reads as nothing, but 0.74 units (5.7 px) at the boost top and 1.13 (8.7 px) in overdrive, a 15 Hz
buzz a fifth of the taxi long. So while the taxi is above 1.25 × cruise (10.6 u/s) the map is drawn
every frame. A mouse draws every frame; `?shadowrate=classic` draws every frame on a phone too and
`?shadowrate=half` turns it on with a mouse.

**What counts as static is classified, not listed:** a plain mesh that casts with an identity world
matrix. That is the shape of every merged city builder (geometry baked in world space, which the
entrance wave depends on too), and nothing that moves has it. The L train's structure, which sits
under a placed group, opts in with `userData.staticShadow`. The rule is checked every frame: a
static caster whose matrix changes or whose vertices are rewritten (the garage door) moves to the
per-frame map for good, and the static map is redrawn without it. So a wrong guess costs a redraw,
never a frozen or missing shadow. `__taxi.splitShadow.stats()` counts the static casters, the
demotions and the static map's redraws.

**The filter is four taps, not PCFSoft's sixteen.** Both depth textures are sampled through a
linear comparison sampler, so each tap is a hardware 2×2 bilinear compare, and four of them on a
rotated grid make a smooth edge (`tapFilter`) when the softness is above 0; at the default 0 it is
one tap a map (below). A hard edge would normally shimmer; these cannot, because neither map
moves with the camera. How soft the edge is is a look decision: ⚙️ `Shadow softness`, in world
units so both maps match. The default is 0, a single bilinear tap and a one-texel edge, the crispest
the maps can draw (Tyler, 2026-12-04; it was 0.066, one static texel; the old PCFSoft edge was about 0.4).

**One lookup for both maps.** The two maps share the sun's position, aim and frustum, so a surface's
coordinate in one is its coordinate in the other. Each lit pixel transforms into shadow space once,
tests the frustum once and takes one hardware-bilinear compare from each depth texture: 2 texture
reads. Until 2026-12-06 it ran two whole three `ShadowNode`s and took the `min`: two transforms, four
taps each even at softness 0 (they all landed on one spot, but the radius is a uniform the compiler
cannot fold) and each node's read of the map's colour attachment, a coloured-shadow mask nothing in
the game casts: 10 reads, inside every lit surface including the uber shader. The look is the same
(a still differs by at most 20/255 on ~250 silhouette-edge pixels, where the colour mask used to
fade the edge). The colour attachment three insists on is now one byte a texel. A softness above 0
builds the four-tap filter, and crossing zero recompiles. `?shadowrecv=classic` is the old lookup.

**The per-frame map is fitted to the view**, 1024² (half the budget's size). Its frustum is the
light-space rectangle round every receiver the camera can see up to rooftop height, which is enough
because a caster's shadow lands at its own light-space position. A portrait phone at play zoom
needs a half-width of 56 units and the landscape Joystick view 48, against the island's 149, so the
fitted 1024² map is *finer* than the island-wide 2048² was (0.109 and 0.094 units a texel against
0.142) for a quarter of the fill and memory traffic. The size steps on an 8-unit ladder and the
centre snaps to whole texels, so the edges do not crawl as the camera pans. Zoomed right out (the
title backdrop) the rectangle caps at the island and movers' shadows go coarser, 0.29 a texel.
This was once ruled out because a phone sees most of the island *down the view*; the rectangle
that matters is in light space, and it is far smaller. `?movershadow=classic` is the island-wide
map.

**A figure in pieces casts one draw, not nine** (`game/shadowproxy.js`). The default figure is one
mesh and needs none of this; `?people=classic`'s is nine (torso and eight limb halves) and a busy court of them was a third of the movers' map's draws. Each figure also
carries a proxy: the nine pieces merged into one rigid `SkinnedMesh` whose bones are the pieces
themselves, so it holds their pose with nothing to sync. It sits on a layer only the movers' map
draws, and around that pass the pieces stop casting and the proxy starts (taking its cue from the
torso, so the shadow cull's verdict and a fade carry over). Measured on the landscape Joystick view:
80 draws in the movers' pass down to 57, and a still is pixel-identical. Everywhere else (WebGL,
`?shadowsplit=classic`) the pieces cast as before. `?shadowproxy=classic` turns it off.

WebGL (`?renderer=classic`) keeps the single map. `?shadowsplit=classic` puts it back under WebGPU
too. History: [the single map](rendering-history.md#one-shadow-map-redrawn-every-frame).

### Thin casters — `sinkShadowCaster` in `game/scene.js`

`sun.shadow.bias` and `normalBias` are the *city's* numbers, and the city is boxes: a building's
shadow map records a far wall a long way behind the face being lit, so there is nothing for the
depth compare to get wrong. A **bridge** is the one caster in this game that is a thin shell which
also receives, and it self-shadowed — a band of blue acne smeared down the deck that reads exactly
like z-fighting, and got reported as it.

The arithmetic is in `scene.js` beside the constant. The short version: one shadow texel is 0.123
world units, the depth it records slides by `texel × tan(incidence)` across its own width, and a
soffit up to 70° off the light slides further than the 0.35 that separates it from the deck above.
An arch physically *cannot* shadow itself here — 16° of peak grade against a 28.6° sun — so all of
it is spurious.

The fix is per-mesh rather than another turn of the two light-wide knobs, because those would pay
for one bridge with peter-panning on every car in the city: bias −0.0026 clears the deck and
detaches a car's shadow from its wheels by 0.82 units, about 6px at play zoom. `sinkShadowCaster`
instead pushes the mesh's shadow geometry **back along the sun's own rays** — parallel rays, so
the silhouette it stamps on every receiver is pixel-identical and only the recorded depth moves.
The direction is free: the shadow camera is orthographic and looks down its own −Z, so in view
space the rays *are* the Z axis and one `mvPosition.z -=` needs no uniform to track the day cycle.

It applies to the three fixed spans (`main.js`) and the drawbridge's leaf (`game/drawbridge.js`).
Nothing else should reach for it without redoing the trade — see the note on the function.

### Light under walls — why the bias is as low as it is

Every unit of `sun.shadow.bias` is a strip of sunlight at the foot of a wall: the bias slides each
receiver toward the sun before the depth compare, so the ground right beside a building reads as lit
for as far as the bias reaches, and PCF smears that edge across its kernel. At the old −0.0006 every
building stood in a sunlit fringe on the pavement it should have been shading; the depot's pale
forecourt is where it got noticed. It is −0.0002 now (`normalBias` 0.045).

The bias was that high because flat roofs were thin shells as well. A lipped roof's deck floor is
0.04–0.12 deep over an underside buried on the walls, and the helipad was a 0.1 slab on the deck,
and below −0.0004 both acned in stripes. The shadow map records the faces turned *away* from the
sun, so the fix is to remove those undersides rather than to bias past them: `dropBottom` strips the
bottom face off the deck floor and the lip (city/buildings.js), and `PAD_ROOT` sinks the pad and its
H half a unit into the deck. Measured across the shot set at golden hour, 07:12 and 17:36:
−0.0002 closes the leak; a `normalBias` under 0.045 brings roof acne back and one over 0.06 widens
the leak again. What is left is the coping's outer face at a very low morning sun, which acned the
same way before.

### The shadow tint — `SHADOW_UNIFORMS` in `util/geo.js`

`Shadow colour` and `Shadow tint` push everything the sun doesn't reach toward one hue — a cool blue
against a warm sun by default (`PALETTE.shadowTint`), which is the colour contrast the hemisphere
fill alone cannot give you: the fill lights shade in the *sun's* family of hues, so sun and shade
differ only in brightness.

Applied at **0.65** out of the box (`SHADOW_TINT` in `util/geo.js`), not the full push: at 1.0 the
shade takes the tint's hue outright and the city reads as lit by two coloured lamps, which loses the
*material* of what is in shadow — a red brick wall and a grey one go the same blue. Two thirds keeps
each surface's own hue legible underneath while still opening a clear warm/cool split.

Two decisions worth keeping:

- **The shade factor is a ratio between the two light terms, not a shadow-map lookup.** Three only
  defines `getShadowMask()` for `ShadowMaterial`; pulling that chunk into a Lambert works and costs
  a second full PCF loop per fragment, on a game that runs on phones. Both halves of the lighting
  are already in scope at `lights_fragment_end`, and fill-over-total answers the question directly.
  It is scale-free, so nothing has to be told the sun's current power and it tracks the day cycle on
  its own — at midnight the sun is at 0 and the whole city reads as shade, which is correct.
- **It tints unlit faces as well as cast shadows, on purpose.** A cast shadow is not a different
  kind of dark from a wall the sun is behind; tinting one and not the other reads as a bug rather
  than as art direction. The knee (0.45) was measured off the parked lighting when the fill was 1.50
  — sun 3.55 against it put a fully lit face at 0.30 and anything the sun misses at 1.00. At today's
  1.20 fill a lit face sits at 0.25, still under the knee, so lit faces stay exactly where they were
  and only the shade travels.

This is the one patch in `patchProp` that is **not** behind a build-time flag — it is part of the
shipped look rather than an opt-in mode, so there is nothing to gate. It would not deserve a flag
either way: it costs a dot product and a mix rather than a texture fetch, and at amount 0 that mix is
against `1.0` and the frame comes out bit-identical to an unpatched one. Hence `propMaterial()`
patches unconditionally.
History: [when it only patched on request](rendering-history.md#the-shadow-tint--shadow_uniforms-in-utilgeojs).

## Atmospheric perspective

A soft haze over the back of the frame, so a block at the top of the screen sits behind some air and
the one under the taxi doesn't. Without it every façade is drawn at identical contrast however far
off it is — which is the one cue this projection cannot get any other way, since parallel lines stay
parallel and a distant block stays the same *size*, so nothing in the drawing says "further".

It is three's ordinary `THREE.Fog`, placed **around the 400-unit standoff** rather than from zero.
View-space depth here is `DISTANCE - (p - target)·VIEW_DIR`, which runs 335 at the near corner of the
map to 465 at the far one — a perfectly good gradient. Over that band `Fog(near = 0, far = 1000)`
varies by a few percent end to end and reads as a flat wash; put the near/far band around the
standoff and the ramp lands on the picture. History: [the note that said an ortho camera couldn't
have fog](rendering-history.md#atmospheric-perspective).

Two things fall out of the fixed camera and make this better behaved than fog usually is:

- **The gradient is vertical, exactly.** `RIGHT · VIEW_DIR` is zero — `(1,0,-1)·(1,0.92,1)` before
  either is normalised — so moving across the screen changes nothing about how far away a point is.
  Depth over the ground plane is a function of **screen height alone**, at
  `DEPTH_PER_SCREEN_UNIT` = 1.537 units of depth per unit of frame height (`camera.js`). The haze
  bands the picture rather than pooling around wherever the camera is aimed.
- **The frame carries its own depth band.** The camera and its target move together, so the bottom
  edge of the screen is always at depth `DISTANCE - zoom * DEPTH_PER_SCREEN_UNIT` — 320 at play
  zoom, whatever the player has panned to. Anchoring `near` there means the near edge of the picture
  is clear on every viewport and at any pan, and the haze can never creep forward onto the taxi.

`HAZE_TOP = 0.19` is the mix at the **top of the play frame**, and `hazeRange()` derives the two
planes from it by inverting smoothstep — `far` is a ramp length rather than a distance anything is
drawn at. Tuned against the city rather than by eye in a close-up: the top of the frame is at depth
480 and the far corner of the map at 465, so the frame edge is very nearly the haziest thing there
can ever be (the corners measured 0.132 against 0.17, 0.78 of it). Strength and colour trade
against each other: a wash with no chroma has to be laid on thickly before it says anything, while a
saturated sky blue says it at less. Past about 0.3 the back of the city starts reading as *weather*.

**Linear, not `FogExp2`.** Exponential fog is a distance from the eye and this eye is 400 units from
everything: any density strong enough to read across the city also puts a few percent of wash on the
nearest pixel — a flat whitening. Linear fog has a
hard zero, and smoothstep's ease-in spends most of the ramp on the far half of the frame, so the
near half stays untouched and the haze gathers behind it.

### The colour — `hazeColor()`

Derived from the sky on every keyframe change, never carried as a tint of its own: a haze that is a
*function* of the sky cannot drift away from it, and one picked at golden hour and left alone is a
pale blue wash over a midnight city — lighting the back of the board *brighter* than the front,
which is the cue running backwards.

**It is not the horizon.** `skyBottom` is #DCEDF7, a near-white — 27 points of spread between its
highest and lowest channel, deliberately so ("going paler, not white"). Mixed into `concrete`, the
commonest façade in the city, it lands on neutral grey. A haze with no chroma of its own can only
take chroma *away*: a value wash, which is half of atmospheric perspective with the recognisable
half missing. History: [the horizon haze it shipped as](rendering-history.md#the-colour--hazecolor).

Two steps, both about getting chroma back:

- **Sample the dome high.** `HAZE_SKY_H = 0.73` reads the sky dome's own gradient — the same
  `pow(h, SKY_EXPONENT)` curve the shader runs, which is why that exponent is exported — instead of
  taking its bottom colour flat. The horizon band is the *least* chromatic part of any sky, being
  where multiple scattering has washed the blue back out, and a column of air seen from 400 units up
  a 33° diagonal is not that band. (At 1.0 the sample would be the **zenith** exactly:
  `pow(1, exponent)` is 1, the lerp is a no-op, and the haze is `skyTop`.)
- **Give the chroma back.** Saturation lifted in the working space with the hue untouched, so a
  change here can only restate the sky's own colour more strongly. HSL→RGB cannot leave the cube for
  any saturation ≤ 1, so this can't clip a channel or bend a hue.

**×2.5 is past the clamp, deliberately.** `skyTop` measures 0.585 saturation at the parked hour where
`getHSL` measures, so anything from ×1.71 up pins it to fully saturated — 1.8, 2.0 and 2.5 all give
the same `#4AC6FF`. The effective rule is "take the sampled sky colour to full saturation", and the
number is a ceiling rather than a multiplier: to see it move you have to come *down* past 1.7, not up.

**The trade-off, stated plainly: the higher up the dome this samples, the less the haze tracks a
sunset.** At the zenith it does not track one at all — at 18:36 the dome runs orange at the bottom
and deep blue at the top, and the far city would go blue while the horizon behind it is still
orange. 0.73 is most of the way up: the parked hour still gets its blue (`#77CFFF`, against
`#4AC6FF` at the zenith — paler and a little greener, 136 points of blue-over-red rather than 181),
while a dusk sample comes off the part of the dome that is at least on its way toward the horizon.
Anyone who wants dusk back outright has one slider to move — Sky sample down to ~0.35 restores a warm
`#C17059` there, at the parked hour's expense.

The near/far separation was measured on a rendered shot, as mean blue-minus-red per band (the
*difference* is what atmospheric perspective is; raw chroma is the wrong metric because a warm city
mixed toward blue passes through neutral on the way). That table was taken at the earlier zenith
sample and 0.17 strength and wants re-taking — it is in the
[history](rendering-history.md#the-colour--hazecolor); the claim it makes, that the back of the city is a different
*colour* from the front and not just a lighter one, survives the move to a stronger but paler haze.

`PALETTE.fog` is the parked 16:24 answer, and what a scene built without a daylight module keeps.

### Unlit means unfogged

`propMaterial()` and `unlitMaterial()` (`util/geo.js`) are a pair, and the second one exists for
this: **anything that doesn't take the sun doesn't take the air either.** Every game marker, every
flat-colour effect, and the handful of lamps and rotor discs a light source has no say over.

It is the same argument that made those materials unlit in the first place. A fare's disc is painted
in that fare's clock, and a ring at the back of the board is the one the player is furthest from and
most needs to read; a wreck is meant to look identical at midnight and at golden hour. Both survive
the day/night cycle *because* nothing in the lighting reaches them — and fog is lighting. Hazed, a
marker across town would report a colour between its own and the sky's, which for a marker whose
whole content is its hue means reporting the wrong time remaining.

The **crystal is the one lit exception**: it is Lambert, it already carries an emissive so a dark
city can't take its hue away, and it sets `fog: false` for the same reason. The rider it floats over
is hazed like every other figure on a kerb — a person is scenery, the clock is not.

`tools/probe.mjs` asserts both halves: the disc, the pad, the crystal and the sky dome all refuse the
haze while `propMaterial()` takes it, and a **source scan** fails on any bare
`new THREE.MeshBasicMaterial` under `src/` that didn't come through the helper. The one exemption is
an invisible raycast box, which draws nothing there is anything to fog.

The rest of the probe's coverage is the placement, re-derived from a real frustum rather than read
back off the fog object: the bottom edge of the play frame at exactly zero and the top at exactly
`HAZE_TOP`, both unchanged by a pan to the map edge; no corner of the city hazier than the frame edge
it was tuned against; a wreck close-up spanning less haze than the play frame; and the colour
the colour built hue-for-hue from the sky at every keyframe, carrying real chroma wherever the
horizon is itself near-neutral, and staying *warm* at dusk. Getting the band wrong gives you either a
flat wash over everything or nothing at all, and both look like "the fog didn't work" in a
screenshot; getting the colour wrong looks like the game going black-and-white in the distance.

### Tuning it

The ⚙️ panel (`?debug`) has a **Haze** section with all three knobs live — two planes and a colour on
a fog object, so unlike the AO lookup there is nothing to recompile and they can be plain sliders.
All three want to be live: every one is a judgement about a whole frame that can't be made from the
numbers, and the only way to know whether the back of the city has separated from the front is to
watch the front stay put while the back moves.

| Control | Writes | Range |
|---|---|---|
| **Strength** | `HAZE_TOP` via `setHazeTop()` | 0 – 0.5, default 0.19 |
| **Sky sample** | `hazeTuning.skyH` | 0 (horizon) – 1 (overhead), default 0.73 |
| **Chroma** | `hazeTuning.saturation` | 1 – 2.5, default 2.5 (past the clamp) |
| **Haze colour** | *readout* | the derived hex, for pasting into `PALETTE.fog` |

The two colour knobs live on the exported `hazeTuning` object rather than as constants, which is
what lets `hazeColor()` pick them up on its next call — so a tweak survives a running day cycle
instead of being overwritten by it. The panel rebuilds the colour off the dome's **live uniforms**
rather than calling `daylight.apply()`: apply() rewrites the sun's colour and intensity too, so
tuning the haze would silently discard a sun picked by hand two rows up. The readout is refreshed
from `refresh()` so it keeps up while the cycle drives the sky underneath it.

At **Sky sample 1, Chroma 1** the colour comes out as `skyTop` exactly — the arithmetic stated in
one line, and what the probe pins the whole derivation against.

### Past the edge of the map — `city/horizon.js`

The island does not end any more; it fades. Past the west towers and past the north park the grid
carries on, block after block on the city's own pitch, and each block is more sky than the one
before it until there is only sky. Tyler, 2026-10-14: "fill in with some more buildings then some fog
to obscure the edge. Wanna create the illusion that the world goes on forever."
`?horizon=classic` puts the bare edge back.

- **Its own haze, not the scene's.** The scene's fog is a function of screen height (above), so it
  cannot thicken past the coast without thickening over the top of the playable city by the same
  amount. This one is a function of where a fragment stands on the ground: the distance outside the
  last street to the west (`lineX(-2)`) and the corner's last street to the north, ramped to opaque
  over `HORIZON_GONE` (92). Nothing on the island wears it. It feathers out over 14 units on the two
  sides that face the sea (south of the south shore's line, east of the north park).
- **It fades to the sky, exactly.** What the edge used to dissolve into was the dome, and the haze
  colour above is deliberately *not* the dome. So each fragment finds the point of the dome behind it
  — the camera is orthographic, so that is one ray along the view axis to the dome's sphere
  (`SKY_RADIUS`, `SKY_DROP` in `game/scene.js`) — and runs the dome's own gradient there, reading the
  dome's own uniform objects. The day cycle, Rain Mode's grade and the ⚙️ sky sliders move it with no
  wiring, and at full haze it is the sky's own pixel, at dusk as at noon.
- **Painted windows.** The towers are plain boxes (some with a set-back crown); the patch darkens a
  grid of storey-by-bay cells on every wall, found from the screen-space normal. That is the one
  detail that still says *building* through the haze, and it costs nothing in geometry.
- **Cheap on purpose.** One mesh, one draw, ~2.3k triangles, no shadow cast, no AO, not in the
  entrance wave (it is the world the island stands in, so it is already there while the island
  builds). It receives the sun's shadow where the map reaches. `?bench` has a "horizon off" row.
- **Every street stays open.** Blocks sit on the grid's pitch, so each street of the city runs on
  out through the haze as a clear corridor; `tools/check.mjs` holds that, and that no block stands
  on the island's own land. The river row is left as open ground.
- **Heights stay out of the aircraft's way.** West of the island the skyline carries on under
  `WEST_SKYLINE`, as the west towers do; north of the park it stays under 19, because the
  helicopters transit at 22 and nothing keeps them out of the north.

History: [the bare edge](rendering-history.md#past-the-edge-of-the-map).

## The render path — `game/renderpath.js`

The frame's shape, in one module so two pages can draw it: the game and the model workshop's
bench ([workshop.md](workshop.md#the-bench)). `renderBudget()` reads the URL's rendering flags,
`decideLooks()` takes every decision `propMaterial()` compiles in (AO, painterly, the paint look,
the rim, cloud shadows), and must run before any mesh exists. `createRenderPath()` builds the passes
below. Its `render(scene, cam)` runs one frame in order: empty-pool culling, the rain's mirror, the
AO prepass, the rim's depth, the bloom, the river's fog sync, then the frame, the rain on the
lens and the CRT screen over all of it. The game's weather and `?diag` ride in as optional extras. A change to how a frame is drawn
goes here, never into `main.js`'s `renderFrame`, or the bench stops showing what the game shows.

## The WebGPU port

**In progress, on a branch.** The game is moving from three's `WebGLRenderer` and hand-patched GLSL
to `WebGPURenderer` and TSL node materials. The reason is the iPhone: `?perf` captures put a frame
at about 34 ms for 300 draw calls and 50 ms for 900, nearly linear in the call count and nearly
blind to resolution, MSAA, AO and bloom. That is the cost of a WebGL call crossing into WebKit's
GPU process, and it is the thing WebGPU is expected to make cheaper.

`?renderer=classic` is the WebGL renderer, untouched, and it is also what any browser without
`navigator.gpu` gets. Everything below this section still describes that path.

What the WebGPU path draws today, and what it does not:

- **It boots and plays.** `main.js` builds a `WebGPURenderer`, awaits `init()`, and draws the same
  scene. three converts the built-in materials (Lambert, Phong, Basic) to node materials on the
  fly, so geometry, vertex colours, the sun and its shadow map all arrive.
- **Ported to TSL so far:** the shadow tint (`util/gpumaterial.js`, the lighting model's `finish`
  where the GLSL used `<lights_fragment_end>`), the distance haze, the fog of war and the colour
  grade (`game/gpufog.js`, one `scene.fogNode`), the sky dome (`game/scene.js`), and the water:
  river, sea, pond and lake (`city/gpuwater.js`, beside `city/riverwater.js` and line for line
  against it; the smooth surface only, `?water=classic` stays a WebGL look), and the car paint
  and building glass (`util/gpupaint.js`: finishes, bent normals, flop and flip, flakes, the two
  specular lobes, streaks, the march through the city's roof heights, window streaks; the default
  `real` look only, and without the rim line, which waits on the depth prepass), and the city's
  entrance wave (`game/cityentry.js`, as the material's `positionNode`, which three also hands
  to the shadow pass, so the two depth materials the WebGL path patches have no twin), and the
  paved junction (`util/gpupaving.js`), which is all of the painterly look that is on by default;
  `?roadstrokes=classic` and the dialled-off lawn strokes, wall-foot fade and terminator tint
  are not ported. The route band is the first of the hand-written `ShaderMaterial`s to get a
  twin (`routeNodeMaterial` in `game/routeline.js`); a twin keeps the GLSL material's `uniforms`
  bag and reads the same slots (`util/gpunodes.js`).
  `propMaterial()` returns a node material under WebGPU (`util/gpu.js` decides, at import).
  `/workshop/` and `/lab/` are always WebGL: each draws with a `WebGLRenderer` of its own, which
  cannot compile a node material (the workshop's taxi threw in its chip patch until `gpu.js` learned
  the two paths).
- **An `onBeforeCompile` patch is ignored**, silently. `__taxi.unported()` lists them, and since
  2026-12-26 that includes one chained onto a `propMaterial()` (a node material here), which it used
  to skip. The L train's fade and intro went missing that way, and so did the taxi's chipped paint
  (`geometry/taxiscratches.js`), for weeks each.
- **Patches on built-in materials are nodes set on the material itself**, made once and shared,
  with what differs read off the mesh being drawn (`uniform().onObjectUpdate(({ object }) => ...)`
  from a bag in `material.userData`): the fare marker's fill and the disc's beam
  (`geometry/gpumarker.js`), the robo-taxi's band, the L train's lamps. A set of nodes per pooled
  marker would be a shader per marker.
- **The L train's fade and intro** (`game/gpultrain.js`) are terms of `maskNode`, the dither an
  arithmetic 4x4 Bayer off `screenCoordinate` (mirrored top to bottom against WebGL's), and the
  intro's movement a `positionNode`. The shadow pass gets the movement and not the discard.
- **Pipelines built mid-run are the port's stutter, and the warm-up has to cover states, not just
  materials.** WebGPU builds a pipeline per (shader, transparent, depthWrite, side, winding, pass),
  so a flip that is free in WebGL is a synchronous build. On the phone that was ~4 frames over
  50 ms in a fares scene that WebGL ran clean; headless it counted as **36 pipelines built after
  the load**, and is **0 over four minutes of an untouched run** now. Five things did that:
  - three reads up to 1000 instance matrices from a uniform array whose *length is in the shader*,
    so every pool size was its own shader (15 of the 36 were garbage piles).
    `util/gpuinstances.js` always uses the instanced attribute; boot pipelines fell 203 to ~145.
  - `util/warmvariants.js`: a second warm-up draw with every state-flipping material in its other
    state (`alsoWarm`, `alsoWarmAs`): the entrance wave landed, riders and cargo fading, the glint
    shown. `alsoWarmAs` sets `needsUpdate` because the real flips do, and under WebGPU that
    rebuilds the nodes: `transparent` picks between alpha 1 and a discard, 34 characters of WGSL.
  - three **releases a pipeline when no object is wearing it**, so a warmed variant was thrown
    away as the warm-up restored the material (the garage door built the same key three times).
    `keepPipelines` makes both release hooks no-ops; the caches are keyed on content, so they are
    bounded by the game's variants.
  - three redraws a shadow map once per frame id, which only moves on its rAF tick, so the second
    draw skipped the shadow pass. `drawVariants` ticks the node frame first.
  - Things built mid-run (boats, gulls, roadworks) have hidden stand-ins at load. The shadow
    pass's shader is built from the state a mesh is *first drawn* in and kept through later
    flips, so a stand-in is born in the state the real thing is born in.

  - **A build the device never sees.** three caches a material's built nodes (the generated WGSL)
    per key, deletes the entry when no render object uses it, and puts an InstancedMesh's uuid
    in the key. So an instanced mesh rebuilds its WGSL in JavaScript on its first draw in every
    state and pass, and again on every flip back, with every pipeline already cached: on the phone
    the roadworks cost a 93 to 101 ms frame as they appeared (6 builds, 73 to 79 ms of JS) and
    72 to 75 ms as the fade ended (3 more). A look-alike cannot warm that. The works' three
    instanced pools are therefore the real meshes, made at load and adopted by `build`
    (`game/roadwork.js`), and `pinWarmedNodes` holds every build the warm-up made. `?perf`
    names these as `link nodes <object> (<material>)`.

  - **The wet road's mirror is a pass of its own, and a dry warm-up never drew it.** The mirror
    renders the whole city into a half-float copy of the frame's attachments, so every material
    has a pipeline for it that nothing else builds, and it is skipped while the streets are dry.
    The first squall's first wet frame built ~95 at once: a **3.2 s** freeze on an iPhone 16 Pro,
    then 250–380 ms each time the mirror met something new (2026-11-23, `?bot`). The warm-up now
    draws its frames with the mirror and the raindrop lens forced on (`warmMirror` in
    game/rain.js, `?mirrorwarm=classic` to compare). It has to run *inside* the frame: drawn after
    it, with the frame's attachments already cleared, it built one-output shaders that the first
    real wet frame then drew into the two-attachment layout, a validation error that switches
    occlusion off for the session.

    **Since 2026-11-26 the mirror is the frame's own format** (eight bits, the same attachments),
    so it draws with the frame's pipelines instead of a second set. A pipeline is keyed on its
    target's colour format, and the half-float mirror had been giving every material in the city a
    pipeline nothing else used: **153 of the boot's 344** (headless, seed 7), each one a Metal
    compile on a phone's first launch after an update. Half float was a WebGL precaution against
    banding in linear values; under WebGPU every node material writes display values, the same
    eight bits the screen gets, and the ground blurs what it samples. `?mirrorhalf=classic` is the
    half-float target, for an A/B.

  - **A node id in the shader source makes every build a new shader.** three names a
    `uniformArray`'s buffer `NodeBuffer_<node id>` unless it is given a name, and the id is new on
    every build, so two builds of the same material came out as two WGSL sources that no cache
    could match. The car paint's four finish tables (`util/gpupaint.js`) were built that way, and
    a Crushin' It shell (a fresh copy of the fleet's paint, faded out by `game/vanish.js`) built
    two pipelines on **every** crush, splash cars included: a freeze of about a second on a phone
    (Tyler, 2026-11-23). The tables are named now, which also took the boot from 370 pipelines to
    359, and the fleet's shell parts are warmed opaque and faded (`wreckShellWarm` in
    `sim/traffic.js`). Measured headless with `__taxi.crush`: 2 pipelines per crush before, 0 after.
    Anything new built from `uniformArray` or `buffer` per material wants `.setName()`.

  An untouched run has no cops, robbery, race or wreck in it; those are not measured. Count with
  `renderer._pipelines.caches.size` after `__taxi.warmedUp`.
- **The see-through canvas, again** (the trap in CLAUDE.md, WebGPU's edition). three folds a
  material's alpha map into its opacity, and the entrance wave builds every city material while
  `transparent`, so the grass and leaf cards went on writing their coverage as alpha after the
  city landed: 0.5 to 1 along every blade, with the page's sky colour showing through. Reported
  from the phone as grass that looked unlit or too bright. The entrance now writes the fade as
  those cards' alpha (`userData.finish`, `game/cityentry.js`). A headless still cannot show it
  (shot mode lands the entrance before the first build, and a PNG's alpha is 255);
  `__taxi.gpuCapture({ alpha: true })` paints the frame's alpha as grey and does.
- **Not ported, and since removed:** Crayon and Cartoon Mode and `?hdr` (Tyler, 2026-11-21, then
  deleted from both renderers on 2026-11-23 — [history](rendering-history.md#crayon-mode-cartoon-mode-and-hdr--removed-2026-11)).
- **Size.** three's WebGPU renderer and TSL add 589 kB to the vendor chunk (557 to 1,145 kB;
  142 to 304 kB gzipped). Both renderers ship, since WebGL is the fallback.
- **The shadow sink** (`sinkShadowCaster`) is `castShadowPositionNode`, pushed along the sun's ray
  in the mesh's own space. three r180 leaks a caster's `positionNode` onto every later caster
  when a material has both nodes, so a material with a `positionNode` (the L deck) takes the push
  inside it, scaled by a uniform that is nonzero only for the shadow pass's material. The node is
  the material's, so a sunk mesh needs a material of its own: the L deck and the ships' upper
  works each got one.
- **A `ShaderMaterial` cannot be converted at all** and loses the device if drawn, so
  `game/gpucompat.js` hides those meshes. Nothing is on that list now: the taxi's glints, the
  headlight cones, the L train's beam and the police helicopter's searchlight have twins (`unlitTwin`, `util/gpunodes.js`), and the
  manhole steam's puffs are nodes set on its Lambert (`steamNodes`, `game/manholesteam.js`).
  The entrance wave reaches the unlit glows and beams the same way.
- **The mote pools' per-instance alpha** (dust, flames, sparks, spray, the wake, the fire, the
  blast, the ghost rims, the cash notes) is `instanceAlpha()`: an `opacityNode` set on the built-in
  material, which three copies across when it converts one. The fireball's facet shading runs at
  `userData.finish`, a seam added to the output stage where a patch after `<dithering_fragment>`
  ran (`installNodeGrade`, `game/gpufog.js`).
- **The page's small WebGL canvases keep GLSL materials.** The startup splash, the taxi and rider
  finders and the cargo chip are plain `WebGLRenderer`s, which cannot draw a node material: the
  splash threw on the game's taxi before the game was imported and the page stayed black, on every
  URL but a `?shot`. They build their models inside `forWebGL()` (`util/gpu.js`).
- **A start that fails falls back.** Any error before `window.__taxi` exists, thrown or reported
  by the device, reloads the page on `?renderer=classic&gpuerror=<what>`. The strip along the top
  that says why (`gpuNote`) shows only under `?dev` and on the dev server; a player's page logs it
  to the console and nothing else. A device error counts because a shader that fails to compile
  does not throw, and its material then draws nothing on WebGPU: the first build left an iPhone
  with an empty sky, a lone fire truck and a red bar over the loading screen.
- **Safari caps a WGSL function's `var`s at 8,192 bytes, and three declares one per cached node.**
  WebKit enforces the spec's limit and Tint does not, so it never shows on a desktop or headless.
  The city's materials sat at ~6 KB and the busiest at 8.5 KB, which failed on an iPhone with "The
  combined byte size of all variables in this function exceeds 8192 bytes". `util/wgsllets.js`
  rewrites every var that is written once and read only after it, in the same block, as a `let`
  (not counted: it is not storage), on every shader three builds; the busiest is then 580 bytes and
  the frame is pixel-identical. Anything it cannot prove stays a var.
- **Most of a WebGPU boot is three writing WGSL, and most of that is one uncached question.**
  A CPU profile of a headless boot (2026-11-24) put ~70% of it inside `NodeBuilder.build`, ~310
  builds, and the hottest single function in the boot was `getTypeLength` — the leaf of
  `getNodeType`, which no node caches and which an operator answers by asking all its inputs, so a
  node deep in a lit material is asked once per path down to it. `util/nodememo.js` memoises it
  during `analyze` and `generate` (not `setup`, where a node's answer can still change), keyed on
  the stage, shader stage, node cache, context and sub-build, plus the pure type-name helpers; and
  `util/wgsllets.js` remembers each rewrite by its source. Measured with `tools/boottime.mjs`:
  12.6 s to 9.0 s headless, 247 modules byte-identical. `?nodememo=classic` turns it off.
- **On a real Mac the GPU is cheap until it has never seen the shaders.** Measured on an M5 in
  Chrome with the real Metal adapter (headless Chrome on a Mac gets it; 2026-11-24): a cached boot
  reaches `taxi:ready` in ~2.1 s, about 70% of it node building, with pipeline creation ~0.16 s.
  A boot of shaders the Mac has never compiled took ~10 s, and clearing the browser profile does
  not reproduce that: macOS keeps compiled Metal shaders per app, outside Chrome, in
  `$(getconf DARWIN_USER_CACHE_DIR)/<bundle>.helper/com.apple.metal`. Two things learned there:
  - A material must not grow an enumerable property while it builds. three's material cache key
    walks every own property not starting with `_`, so `PaintNodeMaterial` assigning
    `this.paintNodes` in setup re-keyed itself and every later draw of it built again — 28 builds
    and 10 shader modules a boot. It is `_paintNodes` now.
  - `createRenderPipelineAsync` for the warm-up's pipelines was tried and made a never-seen boot
    **slower** (7.5-11 s against 3.8-4.9 s, Chrome for Testing with its Metal cache cleared each
    run) with no change to a cached one, so the warm-up still builds them synchronously.
  - **A cold boot pays per distinct shader, not per byte.** `tools/shadercost.mjs` replays every
    pipeline a boot built, one at a time, on a blank page, against an empty Metal cache and then a
    warm one (2026-11-26, M5): 17.8 s of driver compile one by one, ~110 ms for a 5 KB fragment
    shader and ~340 ms for the biggest (126 KB), and close to nothing for a second pipeline on a
    module already compiled. So the lever is fewer modules, and three wrote near-duplicates:
    varying locations that skip a slot, identifiers off a per-build counter, instanced meshes with
    and without a per-instance colour (`util/shadertext.js`), a second shader for every material's
    faded state (`util/fadeshader.js`), and flat against smooth or front against back picked at
    build time rather than by a uniform (`util/normalshader.js`). 206 modules to 161 headless (116
    fragment shaders to 93), pixel-identical. `?shadertext=`, `?fadeshader=` and
    `?normalshader=classic` for A/B.

Things the WebGL renderer does without being asked, each of which showed up as a wrong
picture and each of which the node path now does by hand:

- **Fog and grade are mixed in display space.** three's fog chunk runs after its colour-space
  chunk, so every fog colour and the whole grade were tuned against sRGB-encoded pixels. A node
  material fogs in linear and encodes last. `gpufog.js` encodes, mixes, grades and decodes.
- **The haze colour is display-encoded.** three's WebGL renderer hands `fogColor` over in the
  output colour space when it draws to the screen, so the GLSL mixed display into display. Mixing
  the linear colour left the whole city 6/255 short of red and 4 of green. With it encoded the
  frame is within 0.5/255 of WebGL's (`?shot=9`, by luminance band).
- **The grade is not neutral.** `GRADE_DEFAULTS` carries about half a stop of exposure; without it
  the first WebGPU frames measured 1.7 times darker on lit faces (roof 133 against 184 of 255).
- **Blending happens on display values.** Every WebGL material encodes sRGB in its own shader, so
  a translucent surface is blended over an encoded frame. three's WebGPU renderer keeps the frame
  linear and encodes at the end, and blended that way the route band came out about a third more
  opaque and more yellow. So every node material ends in display space (`installNodeGrade` in
  `game/gpufog.js` patches the base class's output for the ones the haze does not reach) and the
  renderer is told the frame is linear. That also takes a pass out of every frame: asked to
  convert, three draws the scene to a target and copies it to the canvas through a full-screen
  quad; told there is nothing to convert, it draws straight to the canvas.
- **The grade reaches unlit materials.** On WebGL it rides the fog chunk outside `USE_FOG`, so a
  `fog: false` marker is graded. A node material only runs the scene's fog node when its own fog
  is on; the same patch grades the rest.
- **The shadow pass draws back faces.** WebGL's does for a front-sided material; WebGPU's draws
  `material.side`, and every roof came out striped and 8% dark until the node materials answered
  `shadowSide` the WebGL way.

Measured against WebGL with AO, bloom, CRT and painterly off, at the parked 16:24 light: shade
73/71/69 against 73/72/68, road 69/72/73 against 71/72/73, a lit roof 178/164/119 against
184/168/119. The lit faces' last 3% is not explained yet.
- **Ambient occlusion is one pass over the frame, not a second draw of the city**
  (`game/gpuframe.js`, where the reasoning is). The city renders once into a target with a depth
  texture and a second attachment holding each pixel's share of fill light; one triangle runs
  ssao.js's depth Laplacian on that depth and takes that share of the pixel down. No depth prepass,
  no per-mesh depth materials. Strength 0.45 against WebGL's 0.6 lands on the same measured
  darkening. Off under MSAA for now (so a `?shot` needs `&msaa=off` to show it) and with `?ao=off`.
  A device error after the game is up drops the path and logs why (`gpuNote`); one before it falls
  back to WebGL (above).
- **The bloom is a third attachment on that target, not a second draw of the lamps**
  (`game/gpubloom.js`). Every node material writes the light it sends to the bloom on its way out:
  its own linear colour times a per-object level, which is the mesh's `BLOOM_INTENSITY` if
  `markEmissive` named it and zero if not. An unmarked wall therefore writes black and hides the
  lamp behind it through the ordinary depth test, which replaces the layer, the material swap,
  `refreshEmissive` and the depth reject. The chain and the composite are the WebGL ones, and the
  spill is added in the frame's last pass. It rides the frame target, so it is off wherever the AO
  path is (MSAA, `?ao=off`). Three things found matching it against WebGL:
  - **WebGL grades its lamps, on linear values.** The grade is appended to three's fog chunk,
    which the emissive pass's materials include, so each lamp's light goes through the table as
    though it were a display colour. The shipped grade lifts the low end by about half a stop, and
    without it the whole emissive target summed to 0.47 of WebGL's. `writeGlow` does the same.
  - **A level arrives at its weight squared.** The WebGL upsample writes `sum * weight` in all
    four channels under a source-alpha additive blend. The port keeps the alpha for that reason.
  - **A lamp glows by what the camera sees of it, and on WebGL by more.** The WebGL reject is
    biased 0.28 world units, so a pod round a fender or a tube sunk in a sign writes its whole
    shape. Here the depth test is exact: the garage's roof trim matches to the 8-bit step, and a
    turn signal seen side-on writes a third of the light. Over the parked frame the spill adds
    65% of what WebGL's adds. Not compensated: turning the master up would overdrive every lamp
    that is in plain view.
  A node twin of a hand-written shader (`unlitTwin`) is skipped by `markEmissive`, as its source
  is on WebGL: the L train's beam has a `color` here and was swept into the bloom.
- **The CRT screen costs no pass** (`game/gpucrt.js`). On WebGL it is a copy of the canvas and a
  triangle. Here the frame already ends in a full-screen pass over a target, so the screen wraps
  that pass's fragment: it hands it a curved coordinate to work at and shades what comes back.
  The red and blue of the aberration are the frame's own, read at their offsets under the
  occlusion and spill worked out once at the centre tap (at the shipped 0.0002 the offset is under
  half a pixel in a phone's corner). While the lens is wet the lens is the last pass and draws the
  screen instead. Pixel-identical to WebGL wherever the frame under it is (`?shot=1&msaa=off`).
  Off wherever the frame target is (MSAA, `?ao=off`).
- **The manhole covers' metal** is `city/gpumanholes.js`: the albedo on the `surfaces` seam, the
  bent normal as `normalNode`, the sun's glint in a `lightingFactory`. Pixel for pixel WebGL's at
  play zoom, glints included.
- **`transformDirection(v, m)` is `v * m`**, the transpose's product, not `m * v`. So a world
  direction goes to view space through `cameraWorldMatrix` and a view direction to world through
  `cameraViewMatrix`, the reverse of how it reads. The paint's reflection had it backwards until
  the manholes' glint, which is three bright pixels or none, showed it: 15.2/255 of error against
  WebGL over the pixels it moved, 4.2 after.
- **The rim line is drawn by that last pass too.** The GLSL finds a body's silhouette by stepping
  each paint fragment across the AO prepass's depth, and there is no prepass: a fragment cannot
  read the depth buffer it is being drawn into. So the paint writes one number beside its fill
  share (`rimShare`: is this rim-wearing paint, and how much sun reaches it) and the last pass,
  which has the finished depth, does the stepping (`game/gpuframe.js`). What is not the GLSL's:
  the panel's slope is the difference to the tap one step back, the hue is the pixel's own
  colour at full strength, only the sun casts a line (a cop's bar lit the edges facing it), and
  anything that writes depth can be stepped onto (WebGL saw the enrolled occluders alone). On
  the parked frame the line covers 1,080 pixels against WebGL's 1,974 and carries 1.3 times the
  light: thinner and crisper, with no half-resolution buffer under it.
- **The weather is ported, all of it**: the grade, the cell's shade (`util/gpuclouds.js`), the
  falling rain, splashes, sun shafts and sun rays (`game/gpurain.js`), wet ground with puddles,
  ripples and the street's reflection (`game/gpuwet.js`), the lit windows and lamp pools that come
  on under the cell (`game/gpulit.js`) and drops on the lens (`game/gpulens.js`). Each file sits
  beside the GLSL it follows and says where its mechanics differ. Against WebGL at `?shot=1` the
  city under a pinned squall is within 1/255 on every patch measured (a roof, dry and wet road,
  grass); the rain itself is seeded off `Math.random` and does not repeat. What the mirror pass
  needed that the WebGL one does not:
  - **One set of lights for both cameras.** three keeps light nodes per scene and camera, and a
    shadow map per set, so the mirror camera got a second sun whose shadow map nothing drew into.
    `renderReflection` hands the mirror the main camera's set.
  - **The same attachments as the frame.** three builds a material's shader once for both
    cameras, with the outputs of whichever pass met it first, and MRT is not in the key. A mirror
    with one attachment under a frame with two is a validation error on every draw.
  - **Not on the first frame**, before the shadow map has been a render target.
  - **A projection for a 0..1 clip volume**, and a camera that claims the renderer's coordinate
    system so three does not rebuild it.
  The lens takes no frame copy: `copyFramebufferToTexture` cannot find the canvas between
  renders. While the glass is wet the AO pass lands in a target and the lens is the pass that puts
  the frame on the canvas. It follows that there are no drops without the frame target (MSAA on,
  or after a WebGPU error).
- **A WebGPU error must leave the renderer as it found it.** The error listener drops the frame
  target; it also has to clear `setMRT`, or every pipeline after it is built for two attachments
  and drawn into one, and the first error becomes one per draw.
- **`?diag` reads the adapter, not a GL context.** It used to throw under WebGPU, which the boot
  fallback turned into a silent reload on WebGL, so the frame rate on screen was the old
  renderer's. Its third line now says which renderer is drawing.

Traps in TSL itself, each of which drew a wrong picture with nothing logged:

- **A node shared between materials is not a value shared between meshes.** One `uniformArray`
  handed to every paint material reached only some of the meshes drawing with it: the punched
  windows read a `diffuse` of 0 from the finish table and drew black, while the curtain walls
  beside them, on the same shader, were fine. Array nodes are made per build (`row` in
  `gpupaint.js`). Plain `uniform()` nodes shared the same way have been fine.
- **One build of the nodes serves every material with the same cache key**, and the key for a
  plain mesh is the material's type, its parameters and the geometry's layout. Anything else a
  material decides while it builds has to be put in `customProgramCacheKey` (the ground's brush
  tag, a custom lighting model), or the material silently draws with another's nodes: the ground
  never built its own, and the paved junction was missing with nothing logged. For the same
  reason per-material numbers are read from the material being drawn (`onObjectUpdate`), never
  closed over.
- **A `select` is an if/else, and a temporary made in one arm is unset in the other.** three writes
  `select(c, a, b)` as a branch, and a `toVar()` reached from both arms (the noise inside
  `cellShade` has three) is assigned in the first arm only. `select(seed < share, on * flicker,
  on)` lit the quarter of the city's windows that flicker and left the other three quarters at
  zero. Put anything both arms need in a variable before the branch, or do without the branch
  (`game/gpulit.js`). The same goes for an `If`; a real function (`Fn`) has its own scope.
- **An `If` needs a stack.** Called while a material is being described, outside any `Fn`, it
  throws on a null stack (`game/gpulens.js`).
- **`pow(0, 0)` is NaN in WGSL**, and NaN times a strength of zero is still NaN. A finish with a
  sharpness of 0 turned whole panes black until the lobe's base got a floor.

`__taxi.unported()` is the worklist: what is hidden and what is drawing unpatched, by mesh name.
It is empty when the port is done, and `game/gpucompat.js` is deleted with it.

**Stills.** Headless Chromium can run WebGPU on SwiftShader but cannot present it: the canvas
comes out transparent and the device is destroyed half a second later, on a one-cube scene as much
as on the game. A render target is fine. So a tool sets `window.__gpuOffscreen` before load, every
frame goes to a target, and `__taxi.gpuCapture()` reads it back (`game/gpucapture.js`). The
existing headless tools do not pass `--enable-unsafe-webgpu`, find no `navigator.gpu`, and so keep
testing the WebGL path exactly as before.

## The CRT screen — `game/crt.js`

The finished frame goes out through a CRT: a slightly curved screen, scanlines, an RGB aperture
grille, a vignette, a little chromatic aberration toward the edges and a slow 1.3 Hz flicker. It is
Grog's post effect (twanlass/grog, `crtPostEffect.js`) at Grog's shipped mix, under a `Strength`
master over all six that Grog does not have, shipped at 0.6: at full strength the scanlines stripe
the white sky round the island grey at play zoom. The scanline make-up gain gives back all the light
the lines take (Grog's gives back half, which dimmed the whole frame 15%). `?crt=classic` turns it off; ⚙️ Visuals > CRT has it
live, with Grog's Subtle / Classic / Heavy presets.

- **A copy and one triangle, not a composer** — the rain lens's shape. The main render keeps the
  default framebuffer, its MSAA and its stencil, and the display-space seam the colour grade is
  built on does not move. It runs last, after the lens: the glass is in front of the
  drops.
- **Only the canvas wears it.** The HUD, speech cards and menus are DOM, so small type stays sharp.
  Taps are picked on the un-curved frame; at curvature 0.10 the warp is zero on both centre lines
  and 1% of the half-screen at a corner (~2pt on a phone).
- **Lines are in CSS pixels.** Grog keys them to the drawing buffer, which here moves under a
  running game (Quality's 2x/3x, the heat governor). One line pair every 2 CSS px is Grog's own
  pitch on a 2x screen, and stays put when the ratio steps.
- **It carries alpha through** rather than writing Grog's 1, because the canvas is see-through.
- Shot mode pins the flicker at its midpoint, so stills are repeatable.
- **Cost:** one full-frame copy and a full-frame pass with three texture reads a pixel. `?bench` has
  a `crt off` row for the number on a phone.

## Ambient occlusion — `game/ssao.js`

A soft darkening where geometry meets geometry: building bases on the pavement, kerbs against the
road, the crease under a tower's setback, tyres on the tarmac. **Off by default** since 2026-11-28
(against the phone's frame rate); `?ao=on` turns it on, and the ⚙️ panel has the strength live.

**It is not a sampled hemisphere and not a port of three's `SSAOPass`.** Two properties of this
project make a much cheaper estimator the right one:

1. **The camera is orthographic.** Depth is linear in view space, so a packed depth value times
   `far - near` *is* a distance in world units — no `linearizeDepth`, no perspective divide. And a
   screen offset is a constant world distance wherever it lands, so the sample radius is stated in
   world units and converted by dividing by the frustum width. That is the whole of the
   [size-against-the-camera rule](#camera) here, and it falls out for free.
2. **The scene is nine draw calls and 12,625 triangles.** The expensive half of a normal SSAO
   prepass is re-submitting the scene; there is barely a scene to re-submit.

### The estimator is a depth Laplacian

Opposed pairs of taps, and the signal is `centre - (near + far) / 2`. **On any plane, however
steeply it recedes from this camera, the two taps of a pair sit an equal distance either side of
the centre and cancel exactly** — which is what lets this run with no normal buffer at all. Only a
concave crease leaves the centre farther from the camera than the average of its neighbours.
Convex edges go negative and clamp to zero, so it only ever darkens.

That is the whole reason there is no G-buffer here. The usual no-normals SSAO shades every sloped
surface, because a receding plane has a depth gradient and a one-sided test reads it as occlusion;
at this camera the ground itself is a receding plane and would have gone uniformly grey.

Eight taps: two rings of two pairs. The broad ring at **1.0 world units** is what reads as
occlusion, the tight one at **0.4** puts a darker core in the crease so the contact survives the
upsample. The broad ring is turned 45° against the tight one — two orthogonal pairs are a
five-point Laplacian, and a crease running along one of their axes is caught by the other pair
alone, so between the rings all four screen orientations are covered.

**The taps are fixed, not jittered.** There is no noise, so there is no bilateral blur pass, and a
frozen shot renders the same frame every time. Upsampling from half resolution is the hardware's
bilinear filter, which is the only softening the signal needs.

**The AO texture is claimed every frame, not once.** The `tAmbientOcclusion` uniforms are
module-wide, so a second renderer on the page (the workshop's new-chat taxi builds its own pass)
points them at *its* target. A texture from another WebGL context samples as black, and everything
lit by the indirect term alone — the bench's shaded paint — went pure black. `render()` re-points
the uniforms at its own target each frame, and `dispose()` clears them only if they are still its own.

### `MAX_DEPTH_DIFF` is bounded on both sides, and that is what fixes the radius

Past some distance a tap is on the far side of a silhouette rather than across a crease, and the
pair says nothing about the surface under the centre pixel. Both bounds fall out of `VIEW_DIR`'s
33° elevation:

- it has to clear `cot(elevation)` = **1.54**, the depth a tap moves through on flat road, or open
  tarmac would reject itself and there would be no AO anywhere;
- times the broad radius it has to stay under `carHeight / sin(elevation)` = **2.93**, the depth
  jump across an ambient car's roofline, or every car would trail a second shadow up-screen that
  the sun never cast.

At radius 1.0 the window is 1.54 → 2.93 and `MAX_DEPTH_DIFF = 2.0` sits in the middle of it. A
bigger radius closes the window from the top, which is why 1.0 is not a free choice.
`tools/probe.mjs` recomputes both bounds from `VIEW_DIR` and the car's own bounding box rather than
trusting the numbers — re-angle the camera and it fails there rather than in a screenshot nobody
took.

### What it costs, and what it deliberately does not

The main render is **untouched**: still the default framebuffer, so MSAA survives, and still its own
stencil buffer, so the [ghost outlines](#taxi-ghost-outline--geometryghostoutlinejs) never see a
render target. Routing the frame through an `EffectComposer` would have cost both, and its
noise-then-blur output fights hard-edged flat shading anyway.

Per frame: a half-res depth prepass (9 draw calls, no colour), one half-res fullscreen pass of 8
taps — about 2.7M texture fetches at an iPhone 15's DPR-2 buffer — and one texture fetch per lit
fragment in the main render.

- **Depth is packed into RGBA8**, not kept as a half float: 24 bits over the 1399-unit frustum is
  sub-millimetre, where a half float's ten-bit mantissa quantises to 0.4 units — coarser than the
  creases this is looking for. The depth target is `NearestFilter` and must stay that way, because
  a bilinear blend of two packed depths unpacks to nothing meaningful.
- **The shadow map is switched off for the prepass.** Left on, three rebuilds all 2048×2048 of it a
  second time per frame for a render that never reads it.
- **Radius is clamped to 1–6 texels.** Below one texel both taps of a pair land on the same sample
  and the Laplacian is identically zero; above the ceiling the eight taps spread into a smudge. The
  floor binds only at the far end of the zoom range, past about zoom 100. The ceiling is a *texel*
  budget, though, not a world-unit one — held fixed while world-units-per-texel keeps growing as the
  player zooms in, so the world-space radius it clamps to grows right along with it. A wall standing
  behind a car cancels its own depth Laplacian far more weakly than flat ground does (see
  `MAX_DEPTH_DIFF` below), so once that clamped radius reached far enough up the wall, the broad
  ring's tap kept spilling from the car's roofline onto the wall behind it and painted a false crease
  climbing it — a shadow the sun never cast, worst right at `camera.js`'s `MIN_ZOOM` (14), the
  closest the player can actually scroll in. 6 keeps that climb to a couple of pixels there; 12 let
  it read as a shadow.
- **AO multiplies the indirect term only.** Occlusion is a statement about how much sky reaches a
  crease, not about whether the sun does, and this game's look is one lit face per building at
  golden hour. Folding it into the direct term greys those faces off and buys nothing the shadow
  map isn't already saying.

**A thin vertical post leaves a faint band beside it** at close zoom, strongest near its base where
the post-to-ground depth gap is still inside the rejection window. It is correct at the base and
overstays going up; at play zoom a lamp post is two pixels wide and it does not read. Rejecting it
properly would cost taps, which is the one thing this is built not to spend.

### The occluder rule

`markOccluder()` is what puts a mesh in the depth prepass, and it is **opt-in**: the prepass has to
contain the solid world and nothing else. Two halves to the rule, and both are asserted in
`tools/probe.mjs`:

- **An occluder is an opaque, colour-writing mesh.** Everything that fails that would corrupt the
  prepass rather than contribute to it. The prepass swaps a mesh's material out wholesale, which
  strips exactly the flags that keep the ghost outline out of a normal pass — its mask writes no
  colour and its rim is a hull inflated 0.3 units past the car — so an unfiltered traversal draws AO
  around a silhouette bigger than the taxi. The invisible raycast boxes are the same story.
- **Anything lit by `propMaterial()` has to be in there.** A mesh that *receives* AO without
  *casting* it samples the occlusion of whatever stands behind it: a rider in front of a building
  would wear that building's contact line across their chest. This is why the riders are marked
  even though a figure is 23px tall.

The stop bars are the one deliberate omission — 0.05-unit road paint, whose own outline is not a
contact.

`markOccluder()` also enrols the mesh in the prepass's **draw list**, which is what the pass walks
to pick each mesh's depth material. That is why it is a list and not a `scene.overrideMaterial`: an
override is all-or-nothing, and one occluder in this game doesn't hold still. The city's
[entrance](city.md) animates entirely in its vertex shader, so drawn through the *shared* depth
material it stands at its finished size in the depth buffer while the colour pass shows it a third
grown — and because AO is sampled in screen space, the resulting contact crease lands on whatever is
actually visible at those pixels: bare road, under the outline of a building that has not risen yet.
`setOccluderDepthMaterial()` is how a mesh names its own.

That material is deliberately **not** `mesh.customDepthMaterial`, even though the sun's pass wants
the identical patched shader. Three's shadow map assigns `side` on whatever depth material it is
handed, flipping FrontSide to BackSide through its `shadowSide` table
(`WebGLShadowMap.getDepthMaterial`) — every frame, before the next frame's AO pass reads it. Sharing
one instance would leave the prepass stamping the depth of each building's *far* wall, which is AO
that is wrong everywhere rather than wrong for two seconds. Two instances carrying the same patch
cost one extra program.

Because the list holds a hard reference and writes a material onto every entry each frame, anything
that *disposes* an occluder has to hand it back with `unmarkOccluder()`. The roadworks slab
(`game/roadwork.js`) is the only thing that does.

The lookup itself rides in `propMaterial()` (`util/geo.js`) as an `onBeforeCompile` patch on
three's `<aomap_fragment>` hook, keyed in screen space off `gl_FragCoord`. It carries a
`customProgramCacheKey`, for [the reason the pie's fill does](#the-pie--geometrydiamondjs)
— this city is nothing but flat-shaded Lambert, and a patched material with no key gets handed
whichever program compiled first. Whether the patch is installed at all is decided by
`setAmbientOcclusion()` *before any geometry is meshed*, which is why `?ao=` is a URL flag and not a
panel toggle: switching it live would mean recompiling every program in the city.

## Painted streets — `game/brushtiles.js`, `PAINT_*` in `util/geo.js`

The streets are plain asphalt by default: the painted strokes below were turned off on 2026-10-25
(`uRoadAmt` 0, `setRoadStrokes`), and `?roadstrokes=classic` brings them back. The painterly pass
itself stays on, because the paved junction is drawn in it; at 0 it skips the stroke path's noises
and tile reads. `?painterly=classic` drops the pass, plaza and all. What follows describes the
strokes as they draw under `?roadstrokes=classic`.

The road surface carries dry-brush strokes, each a little lighter or darker and a little red or
blue, so the asphalt reads as painted rather than flat grey.

- **The strokes** are a 256² tile painted in code at boot (`paintRoad`), every dab drawn at its
  eight wrapped neighbours so the tile is seamless, all on one heading. The ground's fragment
  shader (`PAINT_KIND` 2, set by `brush(mesh, 2)` in `main.js`) reads it in world space every 12
  units and only on dark, non-green pixels, so kerbs, paint and lawns are left alone.
- **Direction.** The tile is read as (x, z) on an east–west street and (z, x) on a north–south one.
  At a junction one road runs straight through and the other's strokes fade out over 3 units at its
  kerb: the arterial wins, and between two of a kind the east–west road does, so a main street keeps
  one heading across the map. The arterial lines reach the shader as two bitmasks
  (`uRoadArt`, filled in `setPaintBrushes` after the layout exists). Splitting each box along its
  diagonals was the first cut and drew a pinwheel in every junction.
- **Patches.** Two octaves of value noise at a ~16-unit cell fade the strokes in and out, so some
  stretches are brushed and some are bare, and the 12-unit repeat never lines up down a whole
  street. The ground brush tile read at a big scale was tried first and came out as streaks.
- **What was tried and is dialled to 0** (still in the source, behind uniforms): a reddened,
  saturated shadow terminator and cool shadow core after Valve's TF2 paper (read as a glowing
  outline), a darker wall foot, and strokes on walls, roofs and lawns (read as dirty). Baked colour
  blotches cost 1.2M extra vertices and were dropped outright.
- **Compiled per brush, not branched on.** The brush kind is a `#define` (`paintPlan` in
  `util/geo.js`), and the terminator and wall foot only compile while their uniforms are above 0,
  read when three compiles the material. As a uniform `if`, every prop in the city carried the road
  path's two noises and three tile reads; `tools/gpucost.mjs` put that at a third of a SwiftShader
  frame, and pulling it out took the frame down 16% with every pixel unchanged. Inside the road path
  the tile reads are skipped wherever the fade mask, the lawn hold or the lane-paint hold is 0. So
  a tuning panel that turns the terminator or the foot back on has to rebuild the materials.

## Roads, bridges and the paved junction

The street grid is split by **value** before hue. The asphalt is a darker, cooler `#4B525D` and the
pavement a paler, warmer `#CDBFA6`, because the old pair (`#636972` against `#9E9C94`) came out the
same khaki under the low warm sun and a block did not separate from its street. Against that, three
things break the run of tarmac. `?roads=classic` brings back the old road and drops all three.

The asphalt itself is not one grey either (`setRoadTexture`, util/geo.js; `?roadtex=classic` is the
flat road and `?roadtexamt=` scales it). It is albedo only, a ratio over the lit road in the
ground's paint pass, worked out from the grid arithmetic with no texture and no geometry:

- **Tone.** The broad light and dark, biased light so the street is not all at its darkest: value
  noise over world position alone (31 and 13 units, a 47-unit octave leaning it warm or cool), so
  it has no edge anywhere. It was resurfaced runs first (lengths of 22 to 48 units a street, each
  its own shade, seamed square across the road); every one of those straight edges read as a seam
  between street meshes, and the reasoning is beside `setRoadTexture`.
  It is pushed toward two plateaus, a pale warm one and a dark one with a soft shoulder between,
  so stretches read as concrete beside asphalt without either having an outline.
- **Mottle.** One octave of value noise at 11 units.
- **No lane wear.** Wheel tracks, a drip line and a gutter were drawn until 2026-11-23; through the
  pixel grid they did not read as made by tyres, and came out.
- **Oil stains.** At most one dark, faintly brown blot per 3.2-unit cell, 0.45 to 1.3 across, its
  edge chewed by the grain: about one cell in twelve anywhere on a road, one in three down
  a lane's drip line on the way up to a junction, where cars stand.
- **Grain.** Two finer octaves at 1.3 and 0.45 units. The finer is about ten device pixels on a
  phone; a world-locked noise much below that crawls as the camera pans.

**The pixel-art grid is off by default.** Tyler's panel tuning of 2026-11-27 set the texel to 0,
the smooth road, with no tone runs, sparse stains and the swing sat below the base grey
(`ROAD_TEX_DEFAULTS`). With a texel (`setRoadPixels`, `?roadpx=0.15` for the previous one) every layer above is read at the centre of a 0.15-unit
world texel, 60 to an ordinary street and landing on its kerb lines, and the value is rounded to a
ramp of greys a fiftieth apart. The stains get a hard edge, the grain becomes single light and dark
pixels (one texel in twenty-five each way; the 1.3-unit octave rounded to the ramp read as static
and is left out). The first cut was a 0.375 texel with three times the stains and speckle, which
Tyler found too big and overdone; then 0.25, 0.225 and 0.15. Cracks were tried and taken out
(Tyler, 2026-11-25: "they don't work yet"). The texels are square on the ground, so on screen they are a low-resolution texture's
diamonds, not screen pixels. Lane paint, kerbs and everything standing on the road stay smooth.

**Every number of it is a slider.** The ⚙️ panel's Visuals tab has a Street texture section (`?dev`
opens the panel): the light and dark swing and its bias, the patches' size, edge and warmth, the
mottle, the stains' and speckle's strength and count, the texel and the grey ramp's step.
They are all uniforms (`ROAD_TEX` and `tuneRoadTexture` in util/geo.js), so they move with the game
running on either renderer; the panel remembers the look across reloads, in debug mode only, and
its box holds the changed values as JSON to copy out or paste in. A look worth keeping goes into
`ROAD_TEX_DEFAULTS`. `__taxi.roadTex(key, value)` is the same lever for a headless tool.

Held off the lane paint, the lawns, the plaza and (like the plaza) a road that is already bright,
which is the wet road at night. The asphalt patches and manhole covers are their own meshes and
keep their own colour. It costs +8.3% of a SwiftShader WebGL frame at phone size as shipped (630 ms to 682 ms against main, 2026-11-25;
+6.2% before the pixel grid and the tone noise, +4.3% before the stains and grain); the same code
runs as nodes on WebGPU (util/gpupaving.js).

### The hand-painted road — `game/roadpaint.js`

On top of the street texture, the road can be painted by hand (Tyler, 2026-11-25: "Make me a vertex
paint tool for the road"). It is a **splat map, not vertex colour**: one RGBA texture laid over the
whole island in world space at `PAINT_TEXEL` = 0.15, the pixel street's own texel, snapped to the
same origin, so a painted texel is exactly one road pixel. The road's paint pass reads it at each
pixel's centre and multiplies it in *before* the grey ramp, so a stroke comes out in the street's
own pixels and greys. Four channels, because a texel is four bytes, and each
has a colour picked in the panel (`uRoadPaintC0..3`, display-space sRGB): a full-strength stroke
turns the road's albedo into that colour, keeping the road's own sun, shadow and AO, and the four
mix in order over one another. The colours and each channel's amount (`uRoadPaintAmt`) ride in the
bake beside the bytes, so a painted channel can be recoloured. More than four would be a second
texture (another 3.7 MB) and a second read. The panel's Street texture box switches the texture
off under the paint without losing its look (`setRoadTextureOn`); the paint and its pixel grid stay. Street texture opacity (0-2, saved in the bake as `texture`) fades
the whole texture toward plain asphalt or exaggerates it past 1, ahead of the paint and the grey ramp
(`setRoadTextureOpacity`, riding `uRoadTexDetail.y`). Asphalt colour moves the base colour live (`setAsphaltColor`): PALETTE.asphalt is baked
into vertex colours, so the ground shader multiplies every fragment whose albedo sits near it by the
ratio to the chosen colour (lane paint, pavement and lawns are too far off to follow). Saved in the
bake as `asphalt` only when changed; the settled colour belongs in palette.js.

**One city.** The paint is world-space, so it only lines up on the city it was painted on. City seed
loads another city (`?seed=N`, or Random); Lock game to this seed writes `seed` into the bake, and
`getSeed` (util/shot.js) then boots every game, shot mode included, on that city unless `?seed=` says
otherwise. The lock takes hold once saved to the repo. Vertex paint at that detail would have
meant cutting every road quad into 0.15-unit cells, millions of triangles where the ground is ~20k,
for the same picture; this is one texture read on fragments the road shader already shades.

- **Painting.** ⚙️ Visuals > Road paint (`?dev`). Tick Paint (or press **G**) and a left press on
  the road paints instead of panning or picking; hold **Shift** to pan (Space is boost and B the
  brake). **1-4** pick the channel, **E** or Alt erases, **[ ]** resize, **Cmd/Ctrl+Z** undoes
  (30 strokes, brush armed or not). Size, strength and hardness are sliders; a second Clear inside three seconds wipes it.
- **Seeing it.** Road only hides every drawable except the ground, manholes and asphalt patches
  (meshes only, never a group, so no light drops out of the count; a car spawned while it is on
  shows until it is toggled again). No lighting draws the ground as its bare colour times the paint
  (`uAlbedoView`, both renderers), with the colour grade bypassed and the haze pushed past
  everything (`setHazeOff` in scene.js); the edge fog and the CRT still draw. Freeze & zoom is the
  inspect freeze (`I`), and pressing it here turns the brush on too: wheel or pinch zooms to a half-height of 2.5, and painting keeps working,
  with Shift-drag panning. Both Road only and the freeze also take the game off the picture
  (game/cleanview.js): every page overlay but the canvas and the ⚙️ panel, and every effect built
  under `tagFx` in main.js — skid marks, spray, dust, sparks, flames, glass, the route band, the fare
  and courier markers. A new effect wants wrapping there to go with them.
- **Channel controls.** The panel shows only the selected channel's colour and amount; the
  dropdown or **1-4** swaps which.
- **Keeping it.** Every stroke and every look control autosaves to the browser (debug mode only, and it wins over the bake
  on load until Revert to repo). **Save to repo** posts the bake to the dev server
  (`tools/roadpaint-save.mjs`, loopback only), which writes `src/city/roadpaintbake.js` — commit that.
  Away from a dev server, **Download** gives the same file. The bake carries the whole section, not
  just the strokes: channel colours and amounts, the street texture's box and opacity, the wear's box
  and every wear slider, the asphalt colour and the seed lock. (The wear and the texture box were
  live-only until 2026-11-29, and a save of a re-tuned kerb band shipped none of it.)
- **The bake** is the painted rectangle's raw RGBA, deflated (`CompressionStream`) and base64'd, with
  its world corner, so it lands where it was painted on a city of any size. No PNG: a canvas
  premultiplies alpha and would lose every colour under a zero cool channel. An empty bake costs
  nothing: the texture stays 1x1 and the shader skips the read. A painted one is one texture of
  ~880 x 1040 (3.7 MB on the GPU on the default city) and decodes asynchronously; shot mode waits for it.
- **Procedural wear** (`game/roadwear.js`, Tyler 2026-11-27) is stamped into the same map at boot
  from the city itself, so it fits every seed: brown dirt (channel 3) in the gutter of every
  block, broken into patches, and round every median island, a dark stain (channel 1) round each manhole, and
  grit in both where each bridge deck lands on the road. It is never baked — it lives in its own
  buffer and the texture shows the per-byte max of it and the hand paint, so a stroke only adds and
  Save to repo writes the brush's bytes alone. Every band is a plain distance from an outline (the
  kerb's rounded rectangle, the median's stadium) with no mask, because the pavement at `KERB_H`
  is past the shader's ground test and the band stops at the kerb face on its own. The bridge deck
  is not ground and takes no paint, so only the road half of each joint gets grit. It means the
  texture is always allocated now (3.7 MB, one read per road fragment), bake or no bake; the panel
  has a box to hide it and sliders for each feature's strength and reach, saved in the bake's look
  (`wear`, over `WEAR_DEFAULTS` key by key; Reset wear goes back to the repo bake). `?roadwear=classic` leaves the road clean.
- It lives inside the street texture's branch, so `?roadtex=classic` shows no paint either, and it is
  held off the lawns, the lane paint and the plaza like the texture, but *not* off bright asphalt:
  sunlit road reads past the texture's 0.42 hold, and the first cut's strokes only showed in shadow. The paint is in
  world coordinates, and streets move between seeds (the arterial's line, the river row shifts
  everything south of it, closures and landmarks), which is why the game locks to the painted city.

- **Light bridge decks.** Every crossing, fixed or lifting, wears one light pavement grey
  (`bridgeDeck`, `drawbridgeDeck`), so the river row reads as a different material rather than as
  more street; `bridgeTrim` went paler with it so the parapets still outline the deck.
- **A steel finger joint where the road meets a bridge** (since 2026-11-25, Tyler: "a shiny dark
  metal"). `jointParts` (geometry/bridge.js): two dark steel plates with a row of interlocking fingers
  between them, 0.4 deep across the carriageway on the road side of each bank, on the gloss material
  with the paint finish. Metal and chrome were tried first and mirror the sky: on a flat plate under
  this camera they read as a pale blue line, not dark steel. The plates are mid steel (`bridgeSteel`) and the slots near black: plates as dark as the asphalt disappeared at whichever end stood in sun. Kept to three pixels at play zoom because
  the painted joints before it (a dark strip and a pale approach slab) read as a chunky crossing band
  and were turned off on 2026-10-25; `?bridgemarks=classic` brings those back, and `?markings=classic`
  takes the steel away ([history](rendering-history.md#bridge-expansion-joints)).
- **One paved plaza** (`setJunctionPaving`, util/geo.js): a random full signalised crossing of two
  side streets, drawn per city off its own stream and only where the camera sees the whole box
  (`placeJunctionPaving`, after the occluders exist). It was the one nearest the middle until
  2026-10-25, which put it beside the garage in most cities; `?plazaspot=classic` keeps that. Laid in charcoal setts (running bond, each unit its
  own shade, paler joints) inside a frame: a band of kerb stone on the outside, then a pale soldier
  course, one unit laid end-on to the edge it runs along, mitred at the corners. The frame is what
  makes it read as a laid square at play zoom; the field only has to be a different stone. `?plaza=`
  swaps the colours (`PLAZA_LOOKS`, palette.js): `granite` and `tan` are a light field in a dark
  frame, `classic` the first red brick. Found in the ground's paint pass with the same grid
  arithmetic the strokes use, and applied as a ratio over the lit asphalt so shadows, wet sheen and
  reflections stay the road's. The ratio is taken in display space, which is where `gl_FragColor`
  is by the paint pass. A ratio multiplies every light that lands there, so it is eased out where
  the asphalt is already bright (luma 0.42 to 0.7; sunlit dry road sits under 0.42): under `?rain`
  every look but the dark field came out as a glowing slab, and the pale frame as a lit outline.
- **Asphalt patches** (city/asphaltpatch.js): five to seven mended cuts per city, each inside one lane
  of a side street mid-block: a rounded rectangle with a slightly wobbled edge, a fill barely off the
  road, and a near-black crack-seal band round it that swells and thins as it goes. The contrast
  lives in the seal, after Tyler's reference photo: a darker fill made the outline vanish into it.
  **Only on the WebGL renderer and under `?matroad=classic` now:** the procedural asphalt draws its
  own repair patches in the road shader, so on WebGPU the mesh is not built (2026-12-04).
  The seal is a ring sharing the fill's edge, not a bigger shape under it, because two flat
  surfaces 0.006 apart shimmer under this camera. Gone under night rain, like the rest of the road
  detail. Each is placed only where the camera sees its whole outline (`sightlineClear`, after the
  city's occluders exist), with up to four placements tried per run. It shipped at one or two with
  no sightline filter and a 0.16-0.28 seal; the one in seed 71624 sat half behind the gas station's
  sign and Tyler read them as gone (2026-10-25). The seal is now 0.24-0.4, ~2-3 px on a phone.

**Tried and dropped:** paving *every* junction box, in plain setts and in terracotta. The boxes are
9 units square against 12-unit blocks, so a paved box at every crossing is a checkerboard; Tyler
read the setts as "a weird grid", not pavers, and far too many of them.

## Rain Mode — `game/rain.js`

`?rain`. An exploration and off by default: the city on a wet afternoon. Five layers, plus one
change to the physics:

- **The grade.** `daylight.setGrade(rain.grade)` grades every keyframe *before* anything reads it,
  so the haze and the clouds follow for free. The day's own colours are pulled toward the `rain*`
  palette entries, scaled by the day's own brightness so a rainy night is still night. How hard is
  the mood's (`MOODS` in `game/rain.js`, [below](#two-moods--the-sun-shower-and-the-night-storm)):
  the default sun shower keeps 115% of the sun and 105% of the fill with the haze at 0.26; the
  night mood drops the sun to 15% and the fill to 72%, with the haze at 0.34 against 0.19 dry —
  past the point where scene.js says the back of the city stops reading as air and starts reading
  as weather, which is the point there.
- **Wet ground.** The ground mesh's own `propMaterial`, patched on top of whatever AO or look mode
  is already there and keyed `…-wet`. It uses a screen-space face normal (`dFdx`/`dFdy` of world
  position, because the material is flat-shaded anyway) to find up-facing surfaces. The asphalt
  (y below 0.08) darkens to 58%. Pavement gets about 60% of that and grass half again. A
  two-octave noise field lays puddles on the road only.
- **Wet grass.** The parks' tufts are cards on end, so the ground patch's up-facing test would leave
  them dry, and under a squall they stayed the palest thing under the cell (Tyler, 2026-11-29: "grass
  looks too light in squall", the same on both renderers). `rain.wetFoliage` gives them the albedo
  half alone: wet the moment the cell's rain is on them (`cellRain`) or wherever the trail is, a
  touch more saturated, and down to 62% at full wet. No reflection and no glint — a blade is not a
  mirror.
- **The reflection.** The whole scene is drawn a second time at half resolution through the main
  camera mirrored about y = 0. Under an orthographic camera this is exact, with no reflector plane
  and no oblique clip: the ground reads the mirror back at its own `gl_FragCoord`. A mirror flips
  handedness, so the pass also flips x in the projection to keep front faces front-facing, and the
  ground samples at `1 − u` to undo that. A global clipping plane at `CLIP_Y` 0.03 removes the road
  and its paint, which lie *on* the mirror plane and would otherwise cover everything. The
  pavement survives and reflects as its own kerb. The pass reuses the frame's shadow map, binds a
  white AO texture (the real one is a map of the *main* view), and hides the sky dome, the rain
  and the bloom overlay. Its clear colour is `rainReflectSky`, a long way darker than the
  sky — mirroring the sky itself turns every street into a pale wash with its paint gone. The ground
  blurs the read over nine taps along screen y, the way lights smear on real wet
  asphalt, and wobbles it with procedural ripple rings. A puddle is the same read with almost no
  blur and 0.72 gloss, against 0.3 for bare asphalt.
- **Rain and splashes.** 14,000 instanced streaks and 2,600 point-sprite crowns. Both animate
  entirely in the vertex shader off one clock, wrapped in a box around the ground point under the
  middle of the frame, so a pan never runs out of weather and the CPU does nothing per drop.
  Depth-tested, so rain falls *behind* buildings.
- **The lens.** After the main render, the frame is copied to a `FramebufferTexture` and drawn back
  through drops on the glass: small beads that appear, sit and dry, a few large ones, and two
  sizes of drop that stick and slip down the screen, each trailing a tapering wet streak and
  stranded beads. Each is an inverted lens with a darker rim and a catch
  light. This is a copy plus one fullscreen triangle, not a composer, so the main render keeps its
  MSAA and its stencil. The copied frame is already display-space and the shader writes it back
  untouched.
- **Grip.** `setGrip(GRIP)` in `sim/traffic.js` scales `brake()` and `hardBrake()` by 0.6. Cars
  plan their stops against the same function they brake with, so the wet lengthens every stop
  instead of making anyone run a red. Measured with `tools/taxi.mjs 30` and `tools/signals.mjs` at
  grip 0.6: 0 red-light violations, minimum gap 5.30 (5.57 dry, `MIN_GAP` 5.3), throughput 6.97
  against 7.14.

History: [the first reflection and the first rain build](rendering-history.md#rain-mode--gamerainjs).

### The passing storm — `?storm`, `game/storm.js`

`?rain` is a still frame. `?storm` runs a storm across the ordinary afternoon on a 145-second loop:
30 s clear, 35 s clouding over, 45 s of storm, 35 s clearing. The clock is pure and gives three
levels, and `applyWeather` in `main.js` hands them out every frame:

| level | follows | drives |
|---|---|---|
| `dark` | the sky's envelope | the grade (`rain.grade` via `daylight.apply`), the haze (0.19 → 0.34), the city's lights (`setCityLights`), the headlights (`setRunningLights`, on over `dark` 0.25–0.42) |
| `rain` | the envelope read 7 s late going in and 7 s early going out, so it always trails the cloud | the streaks' opacity, the share of splash slots firing, the lens drops (which dry off over ~12 s) |
| `wet` | the rain, up with a 5 s time constant, down with 14 s | the ground's gloss and puddles, the mirror pass, the grip (1 → 0.6) |

Three things make a storm arriving read as weather rather than as a crossfade:

- **The sun goes first.** Its power falls at 1.4 times the rate of `dark`, so shadows soften and
  vanish while the sky is still only half grey.
- **The lights come on one at a time.** Every lit pane and every lamp carries an `aLitAt` threshold
  and fades on when `dark` passes it, over a ramp of 0.08 (about half a second under a squall's
  edge); a quarter of them, picked off a hash of their anchor, sputter for the first 0.14 past their
  threshold instead (`litOn` in game/citylights.js, timed off `dt` so shot mode freezes it). Shopfronts go at 0.08–0.5, street
  lamps close together at 0.28–0.5 (a photocell), and homes and offices across 0.2–0.95. It is one
  shared uniform, and it reaches the bloom's copies of those materials because `markEmissive` chains
  the source's `onBeforeCompile`.
- **The streets stay wet after the rain stops,** 20% as the sky finishes clearing, 7% halfway
  through the sunny stretch and 2% when the next storm comes.

The mirror pass and the lens copy are skipped while there is nothing for them to show. That is
most of the cost of the mode back during the clear stretch. The mirror still renders once on the
first frame, so its clipped programs compile before the first cloud rather than on the frame it
arrives. The streaks and splashes are faded rather than hidden for the same reason.
History: [streets that never dried](rendering-history.md#the-passing-storm--storm-gamestormjs).

#### Two moods — the sun shower and the night storm

The default peak is a **sun shower** (`MOODS.shower` in game/rain.js). `?storm=night` and
`?rain=night` pick the **night storm** instead — most of the way to night, the lamps doing the work,
too dark to play in as the default. History: [the first storm](rendering-history.md#two-moods--the-sun-shower-and-the-night-storm).

- **The clouds do the dimming, not the sun.** In the shower the sun keeps 115% of its power and
  most of its warmth. A drifting cloud field (`CLOUD_UNIFORMS`, `CLOUD_GLSL` in util/geo.js) dims
  only the sun's *direct* light, down to `uCloudFloor` 0.3 under cloud. It is compiled into every
  `propMaterial()` when a storm is on (`setCloudShadows`). The result is sunlit patches sliding
  across the city with the wind, with everything between them lit by the sky. It runs before the
  shadow tint, so cloud shade goes cool the way the sun's own shadows do.
- **The field had to be stretched.** Two octaves of value noise bunch tightly around 0.5, so at a
  cover of 0.56 only about a tenth of the city was in sun. It is stretched ×2 about its middle, and
  the threshold maps cover 0..1 over the stretched range (−0.65..1.65) so that 0 really is clear.
  The shower peaks at 0.46.
- **Shafts.** 40 additive quads ride the wind at exactly the field's own drift, so each one stays
  over the patch of ground it stands on. Each is lit only if the field says there is a gap at its
  foot, and only while there is cloud around it (cover > 0.08). They point at the sun.
- **Sunlit wet ground glints.** A warm lift on wet ground, in proportion to the direct light the
  fragment actually received, so building shadows inside a sunlit patch stay shadows (sampling the
  cloud field instead would light straight through them). It is not a specular highlight: the sun is
  behind this camera, so a true one could never face it.
- **The night mood:** sun to 15%, the cloud lid closed (cover 1.05), and no shafts or glint.

The mirror pass sets `uCloudViewInv` to the mirror camera for its render, because the field is
placed in world space through whichever camera is drawing.

`?storm=0.6` pins the storm at that level for screenshots. `__taxi.storm` exposes `pin(v)`,
`seek(t)` and `state`.

### A squall — the default weather, `game/squall.js`

**On in every run** (`getSquall` in util/shot.js), except in shot mode, safe mode, or under
`?rain`/`?storm`; `?squall=off` drops it. The crossings draw from the run seed (`runSeed + 733`).

The other kind of weather is one rain cell crossing a sunny city, not the whole sky changing. A
cell comes in over a corner and crosses to the one opposite in `CROSS` 75 s, with a sideways slip so
crossings take different lines. Then there are 25 s of quiet before the next one, from a different
corner. The first one starts `FIRST` 20 s after the taxi is the player's to drive: the crossing clock
(`state.clock`) is held until `squall.begin()`, called on the frame the pedals arrive, so the title
menu and the garage vignette do not spend it. `?squall=0.45` pins a cell that far along a crossing. It also fast-forwards the wet map from
the start of the crossing, so a still frame shows the trail.

Everything that was a level in the storm becomes a position here:

- **The cell's footprint** is a soft, ragged disc: core radius `CELL_R` 20, soft edge `CELL_EDGE`
  10, and its edge noised over time. It exists twice, as `cellFront`/`cellMask`/`cellShade` on the
  CPU and `cellFront`/`cellRain`/`cellShade` in `CLOUD_GLSL`, built from the same hash, so the grip
  under the taxi agrees with the rain on screen. Keep the two in step.
- **The front arrives in order** (`RAMP` in game/squall.js, passed to the shaders as `uCellShape`
  and `uCellLight`). At ~3.6 u/s an edge is about 4 s at one point, and the three things a storm
  does are laid out across ~12 s of it: the shade first, from 3.2 edges out to full at 0.6; the
  lights through the darkening; then a drizzle, a quarter of the rain from 1.6 edges in; then the
  downpour over the last edge. Leaving, it runs backwards. Each cell also comes up to strength over
  the first tenth of its crossing and dies away over the last, so its shade does not snap on over
  the corner it starts beside. `?squallramp=classic` puts all three back on the same ~6 s.
- **Cloud shade.** Under the cell, `CLOUD_LIGHT` cuts the sun's direct light by 88% and the sky's by
  30%, by `cellShade`, well past the rain itself, because the cloud is wider than what falls out of
  it.
- **Rain and splashes** follow `cellRain` at each drop's position. In the drizzle a streak either
  falls or does not, each against its own share, so the band is a quarter of the drops rather than
  every drop at a quarter of its alpha; a drop that is not falling is clipped in the vertex shader
  rather than drawn transparent. Their wrap box closes in around the cell out to the drizzle's edge,
  2 × (radius + 1.6 edges) + 20 across, and carries drops by its area, so the downpour is as dense
  as it was in the first front's 108-unit box.
- **The wet map** is a 96² grid over 170 units of island. It soaks toward the footprint with a
  3 s time constant and dries with 45 s — any faster and the trail is half gone by the time the cell
  is halfway across, so the rain reads as drying the ground behind itself. The grid is uploaded as an
  R8 texture each frame, and the ground multiplies its wetness by it (`tWetMap`). Every other mode
  binds a white texel, so the lookup is one code path. Ripples follow the *rain* and not the wet
  map: a drying street is still, and only the street being rained on moves.
- **The lights.** Windows, lamp heads and lamp pools take the larger of the city-wide level and
  the shade where they stand, read over 0.15–0.95 of it (`litLevelAt` in game/citylights.js;
  `squall.lightAt` on the CPU). Each one still has its own
  threshold, so a block lights up pane by pane as the cell arrives. The level is read at each
  light's **anchor** (`aLitXZ` — a pane's centre, a lamp's post), never per vertex: the footprint's
  22-unit edge varies across one pane by more than the ramp, and read per corner every window wiped
  on from one side as the edge went over it. Car headlights come from
  `setRunningLightsAt(fn)` in sim/traffic.js, per car from its own position, half way through the
  city's lights.
- **What stays global:** a faint grade (`SQUALL_GREY` 0.2), building as the cell comes within
  `SQUALL_NEAR` (60 units) of its shade's edge from the middle of the frame and full with it
  overhead (`squallNearness` in main.js), the grip
  (read under the *taxi*, so every car brakes as the player's patch of road does), and the lens
  drops (on while the *taxi* is under the rain — it is the taxi's windscreen — or within `LENS_REACH`
  (15 units) of its edge, easing in over 0.5s and clearing over 5s once it drives out,
  `LENS_WET`/`LENS_DRY_SQUALL` in main.js; the frame
  centre stands in only before the taxi exists).
- **Mirror pass.** It runs while any of the map is wet (`maxWet`) and is skipped when the whole
  island has dried.
- **Sun rays in its wake** (`SUN_RAYS` in game/rain.js, `?sunrays=classic` for none). 24 additive
  quads, the storm's shaft shape pointed at the sun, scattered 60° either side of straight behind
  the cell (the width of its wet track) across its shade's soft band. Each is lit only where the shade is partial and the wet map is over
  0.4 — the rain has already been there — so they appear behind the cell as it passes with no timer;
  ahead of it the drizzle wets the ground to a quarter at most. Each breathes on its own slow cycle,
  and an unlit one is collapsed in the vertex shader, so it costs no fill. They scale with the sun's
  power, so a squall at night has none. Quads rather than a screen-space radial blur because the sun
  is behind this camera, with no on-screen source to streak from, and a full-screen pass is the cost
  the colour grade was built to avoid. The storm's own shafts stand over gaps in the cloud field,
  whose cover follows the squall's faint 0.2 grey and so never opens them.

History: [the wet map's first drying rate, and windows that wiped on](rendering-history.md#a-squall--the-default-weather-gamesqualljs).

### Lightning in the squall — `game/lightning.js`

Some squalls are thunderstorms (Tyler, 2026-12-01: "Can you add lightning to the squall? Maybe
random chance it happens"). Each crossing rolls once, at `CHANCE` 0.4, on its own random stream; a
stormy one strikes every 3–9 s while its cell is at 70% strength or more, so never while it is
fading in or out past a corner. About ten strikes a storm.

A strike is a flash and a bolt, both well under a second, on a real stroke's envelope: the return
stroke at full light, then two weaker restrikes inside a quarter second (`STROKES`).

- **The flash** is in the shader. `uCellFlash` lifts the light inside the cell's own shade in
  `CLOUD_LIGHT` (and `gpuclouds.js`), so the patch of city under the storm blinks white past the
  sunny streets beside it, and nothing outside it changes. No light is added, since a light's
  arrival changes every lit program's key.
- **The bolt** is one jagged ribbon from the cloud base (46 units up) to a point in the core, with
  a fork a third of the way down. It is a few dozen vertices rebuilt per strike, additive and
  unfogged, and each quad's width is the segment crossed with the view, so it never shows edge on.
  The flash alone, seen from above, read as a flicker rather than as lightning.

No thunder: there is no recording of one, and stand-in sounds are not shipped. Off under a pinned
`?squall` (a still) and under `?lightning=classic`. `__taxi.lightning.strike()` strikes now.

### A snowstorm — the holiday weather, `game/snow.js`

**Story's Sunday is the Snow Day** (`snow: true` in game/days.js, read at boot by
`snowDayAtBoot` through `getSnow` in util/shot.js), in place of the squall; `?snow` forces it on
any run, `?snow=0.8` pins the cover, and `?snow=off` drops it. Arcade never snows unless asked. It
stands down where the squall does (shot mode, safe mode, demo, `?rain`/`?storm`) and for an explicit
`?squall`. It is compiled into the materials, so crossing into or out of Sunday (Play again, or
picking a mode on the title) reloads the page once and skips the title (`snowMismatch` in main.js).
The day card says "Snow Day" under the day's name. History:
[the date season](rendering-history.md#the-snow-season-by-the-devices-date-until-2026-11-26).

Three parts, none of them geometry on the city:

- **The cover** (`SNOW_UNIFORMS`/`SNOW_GLSL` in util/geo.js, `util/gpusnow.js` for WebGPU). One mix
  on the diffuse colour of every lit `propMaterial()`, after the facade's courses, by how far the
  screen-space face normal points up (absolute y, as the wet ground reads it): roofs, pavements,
  lawns, crowns, ledges and streets all go white off the same lines. `uSnow.x` is the depth: two
  octaves of noise make it patchy at half and solid past one. A run opens on 0.6 (it snowed
  overnight) and builds by one per 150 s of full snowfall, to 1.1. Out of it: the vehicles (`gloss`),
  which would wear the street's tracks on their roofs, and every body of water
  (`userData.snow = false`, set by each patch in city/riverwater.js), because a white river reads as
  a road.
  It is compiled into every prop shader on a dry run too, idle behind a uniform branch at
  `uSnow.x <= 0`, so weather can bring snow in mid-run without relinking the city's programs
  (`snowCompiledIn`; `?snowshader=classic` compiles it only on a snow day).
- **The tracks** (`stamp` in game/snow.js). A 640² byte map over 187 units, 0.29 a
  texel, out past the ring road and the apron to everywhere free drive lets a wheel go (`EDGE_REACH`), painted on the CPU where each car's four tyres rolled since the last frame (a 0.5-wide
  tread, max-blended, so a lane driven twice is no deeper than once) and uploaded at most 12 times a
  second. The cover reads it below y 0.3 to 0.6 and turns the snow there into dark slush: the street's
  own colour at 60%, three tenths of the way to grey. A CPU map rather than a GPU render target because
  it is one code path on both renderers, adds no render pass (the phone pays per draw call), and can
  be asked what it holds (`trackAt`, tools/snow.mjs). Snowfall fills a track back in linearly over
  `REFILL` 60 s, so the lanes in use stay carved and a quiet street goes white again. Crashed,
  parked and airborne cars leave nothing, and a wheel that moved more than 4 units in a frame (a
  respawn) draws no line. The map is read at street level, and on the bridge decks at any height
  (`userData.snowDeck` on each fixed bridge's material defines `SNOW_DECK`), so a car on a deck
  stamps like one on the street. The drawbridge's leaf stays clean. Slush is taken off a surface no
  brighter than the asphalt, so a plowed or tracked lane over the pale junction cobbles is as dark
  as anywhere else rather than a pale band.
- **The fall** (`flakes`). 9,000 soft round flakes, instanced quads placed wholly in the vertex
  shader in a 140 × 45 × 140 box that wraps round the ground under the middle of the frame (the
  rain's arrangement), falling at 3.4 u/s on a wind of (2.6, 1.3) and each swaying on its own cycle.
  Gusts thin the fall to a flurry and back on two slow, unrelated sines (`state.fall`, 0.3 to 1),
  dropping the flakes a gust does not need off the screen in the vertex shader. Display values like
  the rain, dimmed with the light so a dusk flake is not a white dot. `game/gpusnowfall.js` is the
  WebGPU twin.
- **The clearing round the taxi** (`CLEAR_IN`/`CLEAR_OUT`/`CLEAR_KEEP`). The flakes fade to 15% of
  their alpha within 0.3 of the frame's shorter half-side of the taxi and are back to full by 0.8, so
  the car and the streets right around it read through the storm (Tyler: "a snow safe region around
  the taxi to make seeing easier"). Measured in view space, where each flake is drawn, against the
  taxi at roof height: a flake high in the box lands on screen far from the street under it, and it
  is the screen the player reads. Sized off the frame rather than in world units, so it covers the
  same share of the screen at any zoom and in portrait or Joystick mode's landscape. One uniform and a
  smoothstep in the vertex shader.
- **Flakes sized to the screen.** A flake keeps the px it measures on a portrait phone at play
  zoom (`FLAKE_SIZE` at `PHONE_PX_PER_UNIT`) at any zoom. In world units they grew with every zoom
  in, and Joystick mode plays ~1.45x closer, where they read as blobs over the taxi (Tyler: "size to
  screen too"). A share of the frame's height was tried first and turned the flakes to specks on a
  phone held landscape, which is less than half as tall. `?snowclear=classic` turns this and the clearing off.

Around them: a pale, low overcast grade (`grade`, the `snow*` palette entries; the sun at 42% and
the fill at 95%, dimmed from a first 55% and 115% so the holiday lights have a frame to glow
against), the haze at 0.3, the city's lights at a level of 0.42 so most windows and every headlight
are on, and the trees summer green unless `?fall` is given (snow on gold leaves reads as a mistake).
The additive lamps on the ground (headlight cones, lamp pools, the L train's beam and the
helicopter's searchlight) are scaled to 0.3 over snow (`lampOverSnow`, util/geo.js): added light on
near-white clips, and at full strength a car's beams were two cream-white bars across a junction.

**Slippery.** Two parts. Everyone's brakes go to `GRIP` 0.55 at full cover, the rain's mechanism, so
traffic stays consistent and nobody runs a red. And the taxi alone oversteers (`setSlip` in
sim/traffic.js, driven off the cover): its body lags its heading through a corner, the nose turned
in and the tail swung wide, then catches and wobbles back once. A spring chasing
`SLIP_GAIN × turn rate × speed`, capped at 0.24 rad (0.3 with the overshoot) and pivoted about the nose like the race's
fishtail, so the lane and `car.s` carry on and nothing about routing changes.

**The plow** (`game/plow.js`, `geometry/plow.js`). An orange dump truck with an angled yellow
blade, an amber beacon, and an open ribbed bed in galvanised grey behind the cab with a cab guard and a heap of red
cinders in it. Off each end of the blade it throws snow (`SPRAY_STEP`: a puff per 0.3 units
travelled per side, the trailing end harder), in a dust pool of its own (`createDust`, one draw,
empty on a dry day). A guest in traffic like the garbage truck: it comes on 6 to 12 s into the run,
and not before there is a good cover to clear (`PLOW_COVER` 0.45 in main.js; Tyler: "let's not spawn
the snowplow until there's a good snow cover on the ground"). A Snow Day opens on 0.6 and never
waits; an Arcade snow spell holds it until the cover at the middle of the city reaches 0.45, ~115 s
in (every snow spell runs longer than that), when the snow has spread over half the map. It obeys the signals, can be wrecked (back 25 s later) and roams to a far junction each time its route
runs out, side streets costing it double so it keeps to the arterials and the ring. Its blade
clears a 2.5-wide swath into the track map (`snow.plow`), which draws as slush and refills over
`REFILL` like a tread. **The taxi has no slip on a plowed lane**: main.js samples the map at the
taxi's middle, which treads never reach, and `PLOWED` 0.5 or more there zeroes `setSlip`. It does
nothing for the player; a player who follows it gets a dry road. Measured: 158 units of lane in
40 s on seed 71624 (tools/snow.mjs).

**The route band** is painted over snow rather than added (`SNOW_ROUTE_OPACITY` 0.62, normal
blend): additive over white is white, and the band went to a glare. `?blend=` still wins.

### The paint exhaust's trail — `game/painttrail.js`

The shop part that paints the streets ([gameplay.md](gameplay.md#parts-on-the-street)). The paint is a map rather
than marks: 640² texels of a byte over the same 187 units as the snow's tracks, painted on the CPU and uploaded
at most 15 times a second. So a whole shift of driving costs what one stripe does. There is no pool to run out,
no overdraw, and road, curb, lawn and bridge deck wear one coat. The only new draws are the pipes and the blobs in the air.

- **A texel holds how far inside the paint it is**, 0.5 at the edge and 1 from `SOFT` 0.6 units in, and the shader cuts
  it at 0.5. That draws a clean curve at any zoom off texels 0.29 of a unit wide, and the slope beside the edge is what is lit: a
  second read a step toward the light gives a dark side and a thin white line just inside the other. Paint goes
  down by `max`, so a street driven twice is no thicker.
- **It is read by every surface that wears the snow** (`TRAIL_GLSL` in util/geo.js, `util/gputrail.js` for WebGPU),
  after the snow, so it lies on top of it. Vehicles and water stay out for the snow's reasons. Below y 0.75 only, except on
  the bridge decks (`SNOW_DECK`). Idle behind a uniform branch until something is painted. `?snowshader=classic` compiles it
  out along with the snow, and the part then paints nothing.
- **One shift's paint at a time**, wiped while the screen is black between them. The last shift's used to stay in a second
  channel and break up over 40 s under the new color, and two colors at once was too much to read the street through.
- **Three colors, `trailInks` in palette.js**: pink, violet, orange. Blue and turquoise were tried and dropped: a city
  painted blue reads as flooded, and turquoise and lime sit too near the green of a waiting rider.

### The holidays — `game/holidaylights.js`, the fir in `city/props.js`

In December and January, by the device's date (`HOLIDAY_MONTHS`/`getHoliday` in util/shot.js,
`setHoliday`), in every mode and whatever the weather, so a dry Friday is dressed too and Sunday's
snow lands on a city already dressed; outside those months the Snow Day is snow alone.
The **Xmas mode** row in Settings overrides the date (`xmas`, game/settings.js; [gameplay.md](gameplay.md#the-title-screen)).
`?holiday=on|off` decides for a load over both, `?snow` dresses it too, and shot mode stays undressed unless
pinned. The statue's plaza holds a 10-unit fir instead of the figure
(`treeParts(..., { fir: true })`: four stacked cones with soft normals and a leaf-card lobe each,
so it is drawn the way every tree is; built off a stream of its own so the rest of the park is the
same park), and its clearing grows to fit. String lights swag along the rooflines of 85% of
the flat roofs (picked by a hash of the roof), just out past the cornice, sagging between hooks
every 2.2 units. Half of the strung roofs wind the string through fir garland (squashed
icosahedron tufts in two greens, just under the bulbs), and 40% hang a wreath with a red bow in the
middle of each face 0.75 under the parapet (faces 3 or longer); both are lit props kept out of the
snow cover, one instanced draw each. More than half of those also run a string down each corner, stopping on whatever
roof or pavement is under it, and some ring the string course over the shops at 3.8 (`STOREY_Y`, clear of the shop windows' frames); about half the trees carry
bulbs over the outer face of their crowns. Another string spirals the fir six times, with a gold star turning on top. Two
instanced meshes deal the bulbs alternately, so the city's lights are two draws and the twinkle is
one colour per mesh per frame; all of it is in the bloom. A tree's bulbs go with the tree when the
taxi shakes it ([gameplay.md](gameplay.md#steering), game/treesway.js): each bulb carries its trunk
in an instanced `aSway`, the anchor the crown's own vertices carry, and the star is moved by the
same offset on the CPU (`treeSway.offsetAt`). A bulb on a building carries `NO_ANCHOR`.

**The pond freezes into a rink** (the rink-shaped default, [city.md](city.md#a-duck-pond)). The
water's fan is kept in `rinkIce`/`rinkIceEdge` under a plain lit material out of the snow cover
(`rinkIceMesh`), a clear step bluer and darker than the snow round it or the rink is a patch of the
same white; white boards half a unit high with a red cap stand just inside the shore. The ducks are
gone and three or four people skate on it (`game/rink.js`), each where they like: mostly round the
way a rink goes, anticlockwise, but each on a line of their own, marks picked on round the rink
at a random depth in from the boards and one in five straight across the middle. They steer round
each other by where each pair will be at its *closest* (two skaters level and converging look
clear on distance alone until they are shoulder to shoulder), ease off behind a skater ahead, turn
in off the boards, and lean into every turn by speed times turn rate; under all that, a guard holds
everyone 0.95 apart and 0.55 in from the boards (it acts on about 0.4% of pair-frames). The first two
are girls and the last a boy: a girl wears a skating dress over pale tights, long hair or a
ponytail and earmuffs, white or pink (`createPerson`'s `hairdo`, `skirt`, `earmuffs`). The first girl
is the show-off. Every 3–6s she finds room (1.0 in from the boards, 1.8 from anyone, clear ice
ahead for a jump) and throws the next of three moves: a **spiral**, a two-second glide with the free
leg up behind and the arms out; a **jump**, a turn and a half 0.75 up and 0.6s in the air, tucked,
landing into a spiral on one foot; a **spin**, curling to a stop and spinning upright, winding up from
1 to 2.6 turns a second as the arms come up overhead, then skating off the way the spin leaves her
facing (`person.iceTrick`). The taxi coming at her drops the move and she scatters like everybody else.
About a third of the others are children, at three-quarter size. `?skating=classic` is the lanes
([history](rendering-history.md#the-rink-skaters-in-lanes-until-2026-12-22)).

**The taxi wears a Santa hat** (`geometry/santahat.js`, `setSantaHat` from main.js beside
`setHoliday`): an oversized one, ~14px tall at play zoom over a ~31px car, in the middle of the roof
with its tip and pom-pom flopping back over the boot. The roof sign comes off for it, as for any
hat on the roof: until 2026-12-28 the sign stood in front of it instead, over the windshield. Fur band, bent red cone (a hand-wound tube the probe checks face by face)
and pom in Santa's own `santaRed`/`santaFur`, matte. Smooth normals. The band stays put and the cone leans on an
underdamped spring off the car's acceleration, back under a boost and forward under a brake, with a
slow idle sway; a hard speed change (Loco's kick, a brake) also knocks the whole hat into a squash
that springs back tall and rings out, once per press. Two draws. `?santahat=classic` leaves it off.

It costs less than the squall it replaces, which brings a second full render of the city for the
mirror: the cover is a few ALU and one texture fetch per lit fragment, the flakes are one draw, and
the map is ~0.3 ms of JS a few times a second to fill in (not yet timed on a phone).

### An Arcade run's weather — a chain of rolled spells, `game/weather.js`

An Arcade run's weather is a chain of spells (Tyler, 2026-11-29: "roll dice to choose which weather
you start with, roll dice to choose if there will be a change in weather ... transition if so and so
on"). The first spell is sun, the squall or snow, a third each; each lasts 70–130 s (a snow 180–240), then the next is
rolled off `NEXT[kind]`, the same kind again included. A sun spell mostly stays or clouds over, a
squall mostly breaks to sun and a fifth of the time turns to snow, a snow mostly clears (untuned).
One clock, started with the squall's on the frame the pedals arrive (and on Play again, once the taxi
is out of the garage), and only in Arcade: Story keeps its squall and its Snow Day.

- **Sun**: the squall is closed (`squall.close`). A cell already crossing finishes.
- **Squall**: the squall opened again with its clock restarted (`state.opened` counts the openings
  and `turnWeather` restarts the squall on each), so the first cell sets off from outside a corner
  20 s later rather than appearing mid-map.
- **Snow**: the squall closed, and the snow travels like the squall (Tyler: "start snowing in a
  certain area and accumulating and then moving its way across the map"). It starts at a point 0.7
  of the way out toward one corner and spreads from it at `SPREAD` 2.4 u/s. It is slow enough to watch
  (Tyler, 2026-12-29: "more fun if you actually watched it build up as you played"): a street takes about
  two minutes, a whole shift, from its first patches to white. Where it starts that is 26 s to ~145 s into
  the spell, at the far corner a minute later. The depth at the start opens on `LAID` 0.15, which shows
  nothing yet, and builds at `RATE` 0.0035 a second, and the cover at distance d is that less
  `RATE / SPREAD · d`, capped at 1.1. One line serves the shader and the CPU: depth =
  `min(1.1, uSnow.x − uSnowFront.z · distance)` (`coverAt`). When the snow moves on, the depth drains
  at `MELT` 0.012 (about a minute to bare ground), which pulls the same edge back in toward the start; a snow spell that
  comes while some is still lying builds on it from the same start, and only bare ground picks a new
  corner. The flakes fall only within ~80 units ahead of the edge and behind it, and stop over 12 s
  when the snow moves on. The grip and the taxi's slide come off the cover under the taxi, as the
  squall's come off the wet under it. The storm's sky (`snow.grade(look, mix)`), haze, city lights
  and headlights come in city-wide over `SNOW_IN` (30 s); the tracks press wherever snow is lying,
  the plow comes once the cover at the middle of the city is good (~115 s in), and the route band and the ground lamps take their snow
  looks (`setLampSnow`) as it arrives.

The depth is integrated, since it has to melt, so `?weatherat=` steps the clock forward to the
moment rather than landing on it. The Snow Day's dressing — the roof lights, the fir, the frozen
rink, Santa — is not part of it and stays Story's (Tyler: "we could save that for story mode").
Nothing recompiles: the cover is in every prop shader already, idle at 0 (`snowCompiledIn`), and the
flakes stay drawn at density 0 so their program is linked at boot. `?weather=sun|squall|snow` pins
the first spell and leaves the rolls after it alone; `?weather=classic` keeps the squall every run;
the Settings page's hidden **Fast weather** row (or `?weatherfast`) runs the clock at 4× (`FAST`).
What came before is in [history](rendering-history.md#every-arcade-run-turning-squall-into-snow-2026-11-29-one-day).

### Autumn, and the leaves a squall strips — `autumnBase` in `city/props.js`, `game/leaves.js`

The city is in autumn: about two thirds of the broadleaves have turned gold, orange or red, the
rest stay green. Which colour is a hash of each trunk's position, so it moves no tree and spends
no draw; `?fall=off` puts the summer back. The three turned colours are held to a narrow band
(luma 96–148, saturation 0.50–0.55, and the "red" is a rust at hue 15°) so no turned tree reads as
too extreme beside everything else. `?foliage=classic` brings back the first, stronger set; see
[history](rendering-history.md#autumn-and-the-leaves-a-squall-strips--autumnbase-in-citypropsjs-gameleavesjs).
Parks, medians and courtyards all grow the same tree, so
the season is set once on the module (`setAutumn`) before the city is built.

When the squall's cell reaches a park, its crown lobes shed leaves: most at the cell's **edge**
(the gust front strips the trees), a trickle under the core, a quarter as many off a tree that is
still green. A leaf drifts downwind along the cell's heading, swings side to side as it drops,
lies on the lawn for 5–8s and shrinks away. Park trees only. One `InstancedMesh` pool of 448
lit, double-sided cards behind `skipWhenEmpty`, so a sunny frame draws nothing; no shadow casting.
Leaves are drawn larger than life (0.75 units, ~6px at play zoom) because a 4px leaf read as rain.

### The city's lights — `game/citylights.js`, plus `setRunningLights` in `sim/traffic.js`

A wet street is mostly a mirror for *lamps*, and a daytime city has almost none — grey buildings
reflected into grey asphalt read as a filter. So the rain switches the city on:

- **Lit windows.** `collectPanes()` installs a sink in `city/buildings.js` (`setPaneSink`) for one
  `createBuildings` call and keeps every façade's openings exactly as they went to `facadeQuads`.
  About a third of the punched and ribbon panes get a glowing quad (warm, pale or a cool
  "screen"), as do three quarters of the shopfronts. Each quad sits `LIT_OUT` 0.045 off the wall:
  in front of the glass at 0.03, behind a door's surround at 0.06. The sink draws no rng, so the
  city is identical with it installed or not.
- **Street lamps.** Two per block on random edges: a post on the pavement, an arm out over the
  kerb, a glowing head (bloom `bay`), and an additive pool on the road. Posts and heads are stamped
  for the entrance wave and rise with their block. A post keeps 1.2 units clear of every doorway
  along the kerb, and off the bank's whole flight of steps (`entrances`: the building generator
  reports its doors through the pane sink as `kind: 'door'`); an edge with no clear spot in six
  tries gets no lamp. Placed blind, one landed on the bank's steps.
- **Headlights and tail lights.** `setRunningLights(1)` puts two white pods inboard of each
  vehicle's front indicators, which own the corners. The front indicator is narrower than the rear
  one (`turnSignalShapes`) so the headlight beside it still reads while it blinks; at full width the
  amber swallowed the lamp next to it. Each pod throws a cone of light (`coneGeometry`): open,
  additive, toed out and tilted down, hung off the lamp through the body matrix (on the taxi, its
  group, via `createTaxiHeadlights`) and cut by the road's depth where it meets it. It also gives
  every car a 0.6 floor on its brake pods, so it shows dim tail lights with a real brake still
  reading as a change. All of it is hidden while a car is a wreck. There is no pool on the road
  under the cones ([why](rendering-history.md#the-citys-lights--gamecitylightsjs-plus-setrunninglights-in-simtrafficjs)).

The lamp pools sit at 0.025, under the mirror's clip, so they do not reflect themselves. The
windows and lamp pools stay dark until the entrance wave finishes, so the city arrives and then
switches its lights on.

### What it is not doing yet

- **Nothing lights anything else.** The pools are additive decals, not lights, and the lamps cast
  no light on the cars passing under them.
- **Lamps are placed without asking what else is on the pavement,** so one can stand in a bus
  stop, a crossing's kerb ramp or the drive-through's apron.
- **Cost.** The mirror is a second full scene render: about 88 more draws and 120k more triangles
  a frame, at a quarter of the pixels. It clips with an oblique near plane and draws into a target
  flagged to take the screen's sRGB encode, so it runs the screen's own programs rather than a
  clipped variant of each (a clipping plane or an ordinary render target would each compile a
  different program from the screen's, and three re-resolves every lit material twice a frame):
  headless JS under `?squall=0.5` is 9.0 ms a frame against 7.7 dry. See `renderReflection`, and
  [history](rendering-history.md#what-it-is-not-doing-yet) for the iPhone numbers that forced it (#474).
- **No wet sheen on roofs or car bodies, and no ripples on the river.** (Tyres do throw spray now —
  see [wet tyres](#wet-tyres--gamesprayjs-plus-a-second-gameskidmarksjs-pool).)
- **Unlit markers on the road** (the route band, the target discs) are clipped out of the mirror
  with the road they sit on, so they do not reflect.

## Colour grade — `game/colorgrade.js`

A 3D lookup table and a saturation knob over the whole game view. **It ships a look**: Tyler's,
made in the editor below and pasted back as its look code (`GRADE_DEFAULTS` in `game/colorgrade.js`)
— half a stop brighter, a touch cooler and more magenta, blue in the shadows, a lowered blue mid.
`?grade=classic` draws the neutral frame the game shipped before it. Everything is tuned in the ⚙️
panel's **Colour grade** section (Visuals tab), a small photo editor built so a look can be made
without a grading app:

- **Look**: a LUT dropdown (six bundled looks built in code, plus whatever `.cube` was loaded with
  **Load .cube file…**) and **LUT strength** (0–1).
- **Light**: Exposure (±2 stops, in linear light), Contrast (a power curve about mid grey, so it never
  clips), Warmth and Tint (white-balance gains normalised to keep luminance).
- **Tone**: Shadows, Midtones, Highlights — lift, gamma and gain.
- **Colour**: Saturation (0–2, in the shader), Vibrance, and a split tone: a shadow colour and a
  highlight colour, each a hue and an amount.
- **Curves**: five knots per channel (RGB, R, G, B) at inputs 0, ¼, ½, ¾, 1, through a monotone cubic
  so a steep drag cannot ripple. A knot is picked by its column, so the target is a quarter of the
  canvas wide.
- **Share**: **Copy look** puts the grade on the clipboard as a short JSON code (only the knobs off
  rest), and **Apply pasted look** takes one back. That code is how a look becomes the shipped default:
  it goes into `GRADE_DEFAULTS` as it stands, rather than a 36k-line `.cube` in the repo. A loaded
  file cannot travel in a code; **Download baked .cube** writes everything folded into one table.

Everything but saturation is **baked into the LUT on the CPU** — the shader stays one texture read
however many knobs move. A bake is ~12 ms on a desktop core and a drag gets at most one a frame.

For a phone, where the panel covers most of what it grades: while a finger is on any grade control
the rest of the panel goes invisible (`#dbg-panel.dbg-scrub`), **Hold to compare** draws the ungraded
frame, and a double-tap on a slider puts it back at rest.

The choice is remembered in localStorage across reloads; `?grade=` and `?gradesat=` pick one for a
single load without remembering it, and shot mode draws the shipped look unless they are given.
**Reset grade** goes back to the shipped look; **Reset sliders and curves** zeroes the knobs.

What shipping a look costs: the grade used to be off, one uniform branch a fragment. On, every
fragment of every built-in material does one 3D texture read and a mix — small next to the lighting
it follows, but it is paid across the whole frame including overdraw.

### A fragment tail, not a pass

There is no composite pass in this game to fold a grade into — the frame is drawn straight to the
canvas — and adding one costs what an `EffectComposer` costs: a full-size target, MSAA bought back as `samples`, a resolve and a full-screen draw every
frame. Instead the grade is appended to three's `fog_fragment` chunk, the way the edge fog is, so
every built-in material looks its own fragment up as its last step: after the haze and the edge fog,
in display space, which is the space a `.cube` is authored in. Off, it is one uniform branch per
fragment. It is installed from `decideLooks()` rather than at import so that it lands *after* the
edge fog's term in that chunk.

What that trades: translucent surfaces are graded before they blend rather than after (identical for
saturation, which is linear; a LUT bends a little between the two colours mixed), a fragment drawn
twice is graded twice, and a hand-written `ShaderMaterial` is graded only if it includes
`colorgrade_fragment` — the sky dome and the route band do; the small additive glows (window lights,
headlamp cones, rain) and the bloom's spill do not.

Every LUT is resampled to one fixed 33³ half-float texture, because three allocates a 3D texture's
storage once and a table of a different size would not fit. The texture is a `Data3DTexture` whose
`clone()` returns itself: built-in materials clone ShaderLib's uniforms, and a cloned texture never
uploads.

## Ink — `game/gpuink.js`

Black outlines, flatter color and halftone dots in the shadows, over the finished frame. **On by default as
`yours`** (Tyler, 2026-12-26), WebGPU only. The Ink row in Settings steps through Off and the five looks, live
(`ink` in `game/settings.js`; a look is a row of numbers in `INK_LOOKS`), and `?ink=<look>` outranks it.
`?ink=classic` builds none of it. Antialiasing takes away the pass it is drawn in, so the row sleeps then and
says why. The garage wears the same look, less its white ring, its faded color and its speed lines
(`inkLookFor`): it keeps its lamp and the taxi only its heavy outline.

It is another version of the frame's last pass (`inkQuad` in `game/gpuframe.js`), so there is no second
drawing of the city, and Off runs exactly the pass the game always ran. It reads the depth texture the
occlusion already needs (leaf cards and grass, `INK.card`, are left out: their edges were all noise): a step in depth is an outline and a change of slope is a crease. The garage's soft
focus is off while it is inked.

**The weight of a line says something** in the four looks built on `tone` (Dots). The frame's second attachment had
a channel free, and it carries whose each pixel is (`game/inkclass.js`): scenery, ground, rider, police, traffic,
taxi. Transparent things that write no depth (a headlight's pool, a disc on the road) stay scenery.
A thing too faint to see that still writes depth is the opposite case, because the ink outlines the depth: the garage's
repair keeps an invisible ball in its dust, and it came out as a glass bubble round the taxi. The class blends by alpha
like the rest of the frame, so such a mesh has to write it whole (`inkStamp`, and `InkClass.stamps` in the app).
The app leaves the class out of a blend altogether, so it writes the taxi's roof sign whole too: that is blended for
good, to fade, and without a class of its own the outline of the roof behind ran straight across it.

- `heavy`: a 2 px outline round everything that drives, thinner lines on the city, and no dots or black on car paint.
- `yours`: a white ring outside the black on the taxi and waiting riders, a red one on police.
- `quiet`: the city's lines print in a darker shade of what they stand on, and the dots leave the road, and
  the city's color fades (`wash`) while cars, riders and anything strongly colored, the route included, keep theirs.
- `rush`: `quiet`, plus speed lines from the picture's edges in Loco Mode.

The outline is a ring of taps outside the car, so it covers road and never the car's paint. Whether a car is
police this minute rides in the unused last row of its instance matrix, so traffic needs no new attribute. Off (`?ink=classic`), that row stays zero.

Five things it has to get right:

- **Depth taps land on whole texels.** The CRT screen bends the coordinate, and a tap at a fraction of a
  texel rounded differently on either side, which drew the flat road as creased, in black rings.
- **Steelwork takes less line.** The train tracks, the crane and the railings closed up into solid black
  until gaps with something nearer on both sides, and bars with nothing either side, took a fraction of it.
- **The depth is read before the rim's `If`.** Three declares a texture's size at its first use, and that
  was inside the branch.
- **Land gone into the sky draws no line.** It keeps its depth, so the island's rim hung in the air as a thin curve.
  Past half gone the frame's layout writes `INK.haze` for its class. The class and not the attachment's alpha:
  three leaves blending on for opaque materials, so an alpha of zero wrote nothing at all.
- **Police and riders are matched to the 8-bit step.** A car under half a puff of smoke blends down through both
  numbers, and a wider match gave it specks of red.

Cost: up to 8 more color and 16 more depth reads a pixel, plus 4 color reads for paint edges. The outline adds up to 30 reads of the
class channel a pixel. In software (SwiftShader, 852x393 at 1.7x) `tone` took the whole frame about 18% longer. No web
build has been timed on a phone; the native app's numbers are in native.md.

## Bloom — `game/bloom.js`

Spill around every self-lit thing in the game: brake pods and indicators on every vehicle, a
cruiser's light bar, the drive-through's lit windows and menu board, the depot's strip light. On by
default; `?bloom=off` takes it away, and the ⚙️ panel has every one of its numbers live.

### There is no HDR in this game to threshold

The obvious bloom is a bright-pass over the finished frame. Measured on a shipped frame at golden
hour, here is what a threshold would actually have to work with:

| | max channel |
|---|---|
| Sunlit building faces, kerbs, road paint | ~180–200 |
| The drive-through's lit windows | 255 |
| The fare ring, the route band, the taxi's roof sign | 250–255 |

Two things fall out of that. The first is that **the read-outs are exactly as bright as the lamps** —
a fare's ring is a clock and its hue is the time remaining ([gameplay.md](gameplay.md)), and a
threshold cannot tell it from a brake light. The second is that there is no headroom at all:
`renderer.toneMapping` is `NoToneMapping` and a white face in full sun computes to about 0.9 in
linear (sun intensity 3.55 through Lambert's `1/π`), so the whole picture lives inside 0..1 and only
0.08% of pixels ever reach 254. There is nothing above the frame to extract.

And it moves. `game/daylight.js` swings `sun.intensity` from 0 to 3.84 across a day, so every
surface in that first row walks up and down under whatever threshold was picked.

### So selection is a draw list, not a number

`markEmissive()`, opt-in, exactly the shape [`markOccluder()`](#the-occluder-rule) already has for
the AO prepass. A mesh is in the bloom because something said so.

That is also what makes it cheap, and the reason is a happy accident of how the lamps were already
built: **every emissive thing in this game is already its own mesh.** The light pods have to be, so
they can be switched by scale (`instanceColor` is paint and cannot carry an on/off — see
[traffic.md](traffic.md)) — and one pod per mesh rather than a pair, because a scale is about its
carrier's origin and a merged pair could only shrink toward the car's centre, which is a lamp that
*travels* as it dims rather than one that dims (`lightPodGeometry` in geometry/lights.js). The
lamps have to be, so they can be unlit. So the pass is a dozen draw
calls with no material surgery anywhere, and the instanced pods need no per-frame bookkeeping at
all — a pod that is off has already had its instance matrix collapsed to a zero scale, and a
degenerate triangle rasterises nothing whatever material it is wearing.

Marking happens in `main.js`, because `sim/` may not import from `game/` and the two vehicle modules
own most of the lamps; each hands its light meshes back the way the AO occluders are handed back.

### Adding something to it

**Nothing needs a special material.** There are only two ways a thing in this game is self-lit and
the pass reads both off the mesh it is handed:

| The mesh's material | What the pass takes as light |
|---|---|
| `unlitMaterial()` — flat or `vertexColors` | its `color` (times `vColor`) |
| A Lambert carrying an emissive | `emissive × emissiveIntensity` |

So if it is unlit it already qualifies, and if it is lit it qualifies to the extent it has an
emissive. What it needs is to be **named**:

```js
markEmissive(locoFlame.group, 'flame');
```

`kind` is a key into `BLOOM_INTENSITY` rather than a number, which is what gives the whole class one
slider in the ⚙️ panel instead of six sites answering "how bright is a brake light" separately. It
**traverses**, so a group is fine — most of what is worth glowing is one (the plume is three
coplanar tongues, a fare's disc is a rim, a fill and a sweep).

Three things it handles that a naive copy would not, each of which was a real thing in the way:

- **Materials that move.** The pass re-derives colour and opacity from the *live* material every
  frame. Without that the plume blooms while it is out (its opacity is animated: `material.opacity
  = heat`), and a fare's crystal blooms the urgency it was built with rather than the one on the
  clock — **its hue is the time remaining**, so a snapshot is not a small error.
- **Effects with a shader of their own.** The Loco kickoff burst multiplies a per-instance `aAlpha`
  into its alpha in an `onBeforeCompile` patch, and nearly every particle in the pool is dead at any
  moment. The pass inherits a source's patch and runs its own after it; without that the burst
  blooms as a solid disc of fire parked on the road.
- **Outlines hung off a lamp.** Every vehicle part wears a ghost outline — a mask and an inflated
  rim, attached as *children* — so the taxi's six light pods carry twelve between them. A traversal
  that took them blooms a hull three times the size of the lamp inside it. `isOutline` drops them:
  the mask by `colorWrite === false` (it has no colour to be light), the rim by name, the way
  `setGhostOutlines` already identifies them.

And one it handles by doing nothing, which is worth knowing because it looks like it should need
work: **a hue that lives in `instanceColor` rather than in the material.** The wreck's fireball
leaves its material white and writes its colour ramp per puff, so "what colour is this lamp" has no
answer in the material at all. `USE_INSTANCING_COLOR` is derived from the *mesh*, not the material,
so the pass's own material picks the ramp up on the same `InstancedMesh` — and the white it reads
off the source is exactly the identity that ramp multiplies. "Fixing" that is how every explosion in
the game ends up blooming white.

Where to call it from is the same split `markOccluder` has. Anything `sim/` or `city/` owns is
marked from `main.js`, because neither may import from `game/`; anything already in `game/` marks
itself, the way `game/roadwork.js` marks its own slab.

**`setEmissiveScale(root, 0..1)`** turns a marked object's glow down without unmarking it — for a
lamp that is still a lamp but should not be spilling right now. The one caller today is the fare
marker stepping back behind the rider in the car
([gameplay.md](gameplay.md#the-board-steps-back-while-the-seat-is-full)), and both of its properties
are the reason it exists rather than an `unmarkEmissive`/`markEmissive` pair: the markers are
**pooled** and switch several times a run, so a pair would dispose and rebuild a material per
transition; and it is a *scalar*, so the halo can be eased out rather than vanishing on one frame,
which reads as the marker being switched off rather than turned down. It folds into the pass's
intensity, so a scale of 0 leaves the draw list through `material.visible` exactly the way a kind
dialled to zero does — never by skipping the swap, which is the trap the next paragraph is about.

**What is in it today** (the calls are in `main.js` and the `game/` modules that mark themselves):
every vehicle's brake pods and indicators and the taxi's headlights, the cop cars' and the cruiser's
light bars, the city's lit windows (`window`) and street-lamp heads (`bay`) from
`game/citylights.js`, the drive-through's lit windows and menu board, the graveyard's glow, the
depot's strip light and neon, the L train's and the drawbridge's lamps, the Loco plume and its
kickoff burst, landing sparks, the building fire's flames, the wreck's fireball, and — quietly — a
fare's crystal and the disc under it.

**And one that is wired but ships at zero: the route band.** It is the third member of the
one-trip-one-hue trio and looks odd as the only one not lifted, so it was tried at 0.6 — already the
lowest number in the table. It fails on *area*, which is what this pass is least forgiving of,
because spill is a total rather than a peak. Isolated on shot 10 (`path` 0.6 against `path` 0, so
the band and nothing else) it lifted **4.1% of the frame by a mean of 52/255**, where every lamp in
the city together moves a fraction of one percent. The band stops being a wash you can read the road
markings through and becomes an opaque green swathe. It also fails the read-out test in its purest
form: **the band's alpha encodes distance along the route** — the head gap, the end fades, the
reveal sweep — and an additive accumulate saturates exactly where that alpha is highest, flattening
the gradient that says "this end is where you are" into one blown-out patch. Left wired so the
judgement is one drag of the **Path** slider rather than a paragraph.

It is also the one emitter that goes through `setEmissiveMaterial` rather than `markEmissive`, and
the reason that hatch exists: a hand-written `ShaderMaterial` has neither a `color` nor an
`emissive`, so nothing generic can say what it contributes as light. The owner supplies a clone of
its own material and a `sync` callback that carries the uniforms across each frame.

The fireball is the one place in this game where blowing the frame out is the *point* rather than a
cost, so it carries the highest intensity in the table. It also demonstrates the whole of the pass
in one object: its hue is per-instance, its alpha is a shader patch, and it is pooled — so it is
marked once at construction and everything else follows the frame. The **shockwave ring** beside it
is deliberately left out: it is a thin annulus, and a thin line is the first thing a blur destroys.

Those last two are the ones to be careful with rather than the ones to turn up. Bloom desaturates
toward white as it saturates, and a fare's ring is a clock whose hue *is* the answer. `crystal` and
`ring` are therefore the two lowest intensities in the table: a lift on their own facets rather than
a halo around them. They are in the list because that is a judgement to make with the game running,
not because they want to be loud.

### The pass

1. **The lamps into a half-res half-float target.** One `MeshBasicMaterial` per marked mesh, built
   from the mesh's own: an `unlitMaterial()`'s colour *is* the light (flat or per-vertex), and a
   Lambert's `emissive × emissiveIntensity` is what it actually adds. Times an intensity from
   `BLOOM_INTENSITY` — **this is the entire HDR pipeline.** `THREE.Color` does not clamp and
   `diffuse` is a plain `vec3`, so a value over 1 survives to the target untouched.
2. **Reject what the world is standing in front of.** A patch on each material discards against
   `game/ssao.js`'s packed depth — the solid world, already drawn, at exactly this resolution.
   Sharing it is why the bloom needs no prepass of its own; the price is a `depth` flag on the AO
   module so the prepass runs when only the bloom wants it.
3. **Three downsamples and three tent upsamples**, each adding into the level above.
4. **Composite additively as one more object in the main scene**, at `renderOrder` 0, hoisted out
   of a render target and into the transparent queue. **This is the whole reason the frame keeps its MSAA and the
   ghost outlines keep their stencil.** Additive on colour only (`blendSrcAlpha` zero): the
   composite's alpha is 1 across the quad, so plain `AdditiveBlending` made every pixel opaque and
   blacked out a canvas with a see-through background (the workshop's new-chat taxi).

The intensities are per *kind* of lamp because spill is a total rather than a peak: a brake pod is
four pixels and a menu board forty times that, so equal intensities put a wash over the
drive-through and a hint on a car.

The ⚙️ panel has all of it live: three masters — **Lamps** (how far past 1 a light is written, which
sets the shape of the falloff), **Spill** (how much of the blurred result reaches the frame) and
**Reach** (how the chain's levels are weighted against each other, from a tight hot core at 0 to a
flat fog at 1) — and then one row per kind, generated off `BLOOM_KINDS` so anything marked with a
new kind arrives with its own slider.

Where the three masters settled, tuned with the panel open on the running game rather than against a
still: **Lamps 0.35, Spill 0.25, Reach 0.55** (`BLOOM_DEFAULTS`). The first two are low, and the
direction is the point ([they opened at 1.0 and 0.7](rendering-history.md#the-pass)) — a brake pod is written at
3.4 x 0.35 = 1.19, which the intensity table's own note calls the faint-smudge end, below the ~2 it
calls the start of the useful range. At the opening numbers the bloom was a thing you looked at, and
this is a game you look *past*: what wants to survive is the read — a brake pod ahead, a siren two
blocks over — with the tarmac still tarmac around it. Note which knob did the work: `Lamps` moves the
whole intensity table at once and leaves its ratios (a siren over a pod, a menu board over both)
alone, so turning the effect down never became a renegotiation of nine entries. `Reach` did not move,
because it decides tight-against-wide and not how much, and 0.55 was already the tight end.

### Two numbers that were wrong first

**Summing the chain at equal weight is a fog, not a glow.** A box downsample preserves the *average*
of what it reads, so every level carries the same average as the one above it — and adding three of
them lifts the whole frame by three times the mean brightness of the lamps. On screen that is a pink
haze over the road around a police car rather than a light on its roof. `LEVEL_WEIGHT` brings each
level in at a fraction of the one below, so the finest stays dominant and the widest is a tail. It
is the same thing `UnrealBloomPass` spells as its `radius` lerp.

**A lit panel wants a fraction of a pod's intensity.** At the pod's 3.4 the drive-through's two
window panels washed out the entire building they are set into. 1.15 puts the same total spill into
forty times the area.

### What it costs

Half-res emissive target plus a 1/4, 1/8, 1/16 chain: about **1.3MB** at DPR 2 on a phone, against
the ~10.7MB an RGBA16F *frame* would cost. A dozen half-res draw calls and five small fullscreen
blits. `EXT_color_buffer_half_float` is what makes the target renderable and a device without it
falls back to RGBA8 — a bloom whose cores are flat rather than no bloom, and the ⚙️ panel says which
one is running.

### What neither is doing yet

- **Only the windows `game/citylights.js` lights glow.** The rest of a building's glass is baked
  vertex colour on one merged mesh; the lit panes are a separate mesh generated alongside it.
- **Nothing glows harder for being in shadow**, where a real light reads far stronger.
- **No lens dirt, no anamorphic streak, no chromatic separation** in the spill — it is radially
  symmetric and colourless beyond the lamp's own hue.

History: [what this list used to say](rendering-history.md#what-neither-is-doing-yet).

## The renderer budget — `?safe` and friends

Four things on this page cost GPU memory that a plain three.js scene doesn't, and each has a URL
flag that drops it: the multisampled back buffer (`?msaa=off`), the sun's 2048² shadow map
(`?shadows=off`, or a size), the drawing buffer's pixel ratio (`?dpr=1`), and the AO pass above
(`?ao=off`). `?safe` is all four at their cheapest at once, and any single flag still overrides it.

**Android defaults to `?safe`**, and that is a holding measure rather than a conclusion: one
device — a Pixel on a PowerVR D-Series (Tensor G5) — lost the WebGL context in a loop on the full
budget and holds on the reduced one, and which single flag is responsible is not yet known. It is
wider than the evidence and it costs real quality on Android phones that were fine, taken because
the failure it avoids is a black screen rather than a soft one. `?safe=off` restores the full
budget there, which is how the narrowing gets done; replace the default with the one flag as soon
as it is known. Desktop and iOS are untouched, so screenshots and the shot list do not move.

They live in `util/shot.js` beside `?seed` and `?cars`, and every getter takes its **fallback from
safe mode rather than from a literal**, evaluated per call — so one flag moves all of them, and a
module that opens a renderer of its own reads the effective value without anyone threading it
through. Three do: each rider-finder chip, the courier
[cargo chip](gameplay.md#the-load-is-carried-into-the-hud) and the
[taxi finder](#getting-back-to-the-taxi). They are 38px, 42px and 44px square, and all three light
their one object with `mirrorSceneLights` (`game/avatarlights.js`): a fresh sun and hemisphere fill
copying the city's live colours, intensities and sun position each frame, so a chip is lit by the
same hour as the street. Their own cost is nothing,
but each is a **WebGL context this page is holding**, and that is part of what `?safe` is asking
about.

The flags exist because of a failure a desktop cannot see and a phone cannot report — see
[testing.md](testing.md#when-a-device-renders-nothing) for the whole picture. `stencil: true` is
deliberately *not* among them: MSAA and the stencil buffer ride in the same back buffer but they
are separate requests, and a run with multisampling off should still get its ghost outlines.

History: [the speech-bubble avatars that were contexts too](rendering-history.md#the-renderer-budget--safe-and-friends).

### Losing the context — `game/recovery.js`

A GPU can take the context away, and one did: a PowerVR D-Series (Tensor G5) rendered the city
correctly for about a second, reset, restored, and did it again. Draw calls and triangle counts
were normal right up to each loss, so the scene was never the problem — the device would not keep
giving us a context on the budget being asked for.

Three handles the mechanics already: it calls `preventDefault()` on the loss, which is what lets
the browser restore at all, no-ops every `render()` in between, and re-initialises on restore.
What it cannot do is conclude that **the budget was the problem**, so left alone that loop is a
black screen for as long as the player will look at one.

Two steps, split by what a live renderer can change:

1. **First loss — in place.** Pixel ratio to 1 and the shadow map to 1024. Both are plain
   properties, so no material is touched and **the run survives** — which matters, because the
   player is mid-fare with a clock draining and a reload is a lost run. It is a visibly softer
   picture and is not pretended otherwise; a context loss is not a routine event on a healthy
   page, and the cheapest thing that might stop a second one is worth more than the sharpness.
2. **Second loss — reload into `?safe`.** MSAA is a context attribute and AO is baked into every
   shader before any geometry is meshed, so neither can be given up without starting over. By then
   the run is going either way, and a playable game is worth more than the fare in progress.

Already in safe mode and still losing it? It stops, and leaves the mirrored `Context Lost.` on
screen saying so. A reload loop is worse than a black screen, because it also takes away the panel
that would have explained it.

### Switching apps mid-load — `game/loadguard.js`

iOS does not let a backgrounded app put work on the GPU: a Metal command buffer committed after
the app leaves the foreground is aborted, and to the page the submit looks fine. The load is the
one stretch of this game that does its GPU work *once* — the warm-up draws everything so three
uploads every buffer and texture and builds every pipeline then, and the static shadow map is drawn
once and kept — so whatever the OS threw away stayed thrown away. Switching apps during the shader
build brought the title screen up over a city with flat buildings and black wedges across the ground
(Tyler, 2026-11-30), and the warm-up's background timer (`yieldFrame` falls back to `setTimeout`
because a hidden tab runs no frames) put most of the load inside that window.

On a phone (the iOS app, iOS Safari, Android) a hide before the load has finished **taints** it:
the warm-up stops drawing, and coming back reloads. There is no telling from the page which uploads
were dropped, and a reload at that point is a warm boot with no run to lose. A desktop browser
finishes a hidden tab's GPU work, so there the guard is off and a hidden load carries on.

Two things ride along. A **lost WebGPU device** reloads too, once the page is visible, because three
cannot bring one back and every render after it is a no-op (`destroyed` is the page's own teardown
and is ignored). And every return from hidden, load or not, **redraws the static shadow map**, in
case the frame in flight as the app left was its one draw.

### Heat — `game/governor.js`, and the paused still

The first iPhone `?bench` (2026-10-10, [testing.md](testing.md#what-a-frame-costs-on-a-phone--bench))
held 59.4 fps on 3.1 ms of CPU from cool, and the same baseline four minutes later read **52 fps
with 16.6% of frames late** on an unchanged scene. The phone had throttled. What answers it:

- **The governor** steps the pixel ratio down a notch (×0.875 of the cap each step) when a
  two-second window has 8% or more of its frames late, and back up after thirty seconds clean. A
  step up that slips straight back doubles that wait, up to four minutes. **Ultra never goes
  below 2x**, so it walks 3 → 2.625 → 2.25 → 2. **Regular, at 1.7x, steps to 0.75 of itself**
  (1.7 → 1.49 → 1.28, sharpen on), and only while frames slip (2026-12-05: until then its cap sat
  under the 2x floor and it could never move, so a hot phone held 1.7x and dropped frames; the phone
  round that day measured the landscape frame as fill-bound). `?govfloor=classic` makes a cap under 2
  its own floor again. **In the iOS app it also steps on heat** (2026-12-05): the shell reports
  `ProcessInfo.thermalState` ([util/thermal.js](../src/util/thermal.js),
  [ios.md](ios.md#what-the-shell-adds)) and the state sets a floor on the step — fair one step down
  (Regular 1.49x, Ultra 2.625x), serious two (1.28x, 2.25x), critical the governor's own floor. An
  iPhone 16 Pro held 60 fps in every run until it reached serious, 70–100 s in, then fell to
  35–45; a run that stayed fair averaged 56 fps against 46–48 for the runs that went serious, so
  shedding pixels at fair is meant to put serious off or avoid it. Hotter applies at the next
  two-second window of live play (never while paused); cooler has to hold for a minute before the
  floor lifts, and frame slips still step below it. `?thermalgov=classic` ignores the state; a
  browser never reports one. Ratio is the only lever
  that moves on a live renderer; every target behind the drawing buffer already follows it, the
  same path recovery uses. Paused and finished runs don't count toward it, and neither does a gap
  over two seconds (the page was away). `?governor=off` holds the ratio, and `?bench` turns it off
  so its rows stay one setting each. Its moves show up in `?diag`. Why the floor is 2:
  [rendering-history.md](rendering-history.md#heat--gamegovernorjs-and-the-paused-still).
- **Regular draws at 1.7x, not 2x** (`?scale`, 2026-11-29): 28% fewer pixels for every pass that
  follows the drawing buffer. An iPhone is 3x, so the compositor was already stretching Regular's 2x
  canvas by 1.5; at 1.7 the stretch is 1.76, and an RCAS sharpen (game/gpusharpen.js, `?sharpen`)
  puts back some of the edge contrast on the way to the canvas. It sharpens at the canvas's size
  rather than upscaling to 3x, because a 3x canvas would write 2.25 times 2x's pixels in that pass
  alone. With AO on (the game's default again since this change) the filter runs inside the
  occlusion's last pass for four extra taps a pixel; without it, as a pass of its own. The governor's
  floor follows the scale (1.7 under Regular), which is the "budget already below 2" case above;
  Ultra keeps 3x. `?scale=classic` is 2x.
- **Antialiasing is a Settings switch** (`antialias`, game/settings.js), off by default since
  2026-10-26 (Tyler; it had been on). A player with a saved settings object keeps theirs. Off drops
  MSAA, which `tools/gpucost.mjs` put at 23% of a headless frame at 2x; at Ultra's 3x the stair
  steps it leaves on thin diagonals are hard to see at phone size. MSAA is a context attribute, so
  the switch applies at the next launch and its row says "(next launch)" until then. `?msaa=` beats
  it, and shot mode ignores it.
- **The pause draws one still**, not sixty a second. A canvas that is not drawn keeps showing its
  last frame, so the only thing that has to redraw under the veil is a resize.

`?soak` (testing.md) is how either gets judged: one setting for twenty minutes, a row a minute.

### The renderer readout — `game/diag.js`

`?diag` puts a six-line panel in the bottom-left corner. It is `pointer-events: none`, so the Loco
Mode pill underneath it still takes taps, and it wraps rather than truncating — the GPU string is
the longest line and also the one most likely to name the culprit, so an ellipsis would clip away
the reason the panel was opened.

Two of its lines decide what kind of failure is being looked at:

- **`ctx LOST`** — the GPU took the context away. Three catches that itself, sets a flag, and every
  later `render()` returns immediately; nothing throws and the rest of the page carries on.
- **`calls 0`** with a live context — the scene submitted nothing. A camera or culling problem, the
  opposite end of the codebase from a driver one.
- **`calls ~40`** and a black screen — the pipeline ran and the pixels came out wrong. A shader, a
  blend state, or a driver bug; the mirrored `THREE.WebGLProgram` error usually names it.

**`mid` is the tiebreak on that last case**, and it is the one line here that reads the frame
rather than the API: a single `readPixels` from the centre of the default framebuffer, taken in
the same task as the render that filled it. Black there and black on screen agree — the frame
really is black, and the bug is in the drawing. **Sky blue there with a black screen is the whole
answer**: the city was drawn and never presented, which is a compositing bug and a completely
different half of the browser from everything else this panel reports. It costs a pipeline stall,
which is why it is behind the flag and runs twice a second rather than sixty times.
`readRenderTargetPixels` cannot do it — it takes a render target, and the framebuffer actually on
screen, with the MSAA resolve this is asking about, is not one.

The limits on the fourth line — `vary`, `funif`, `tex` — are there because a phone's are close to
the spec minimums where a desktop's have headroom, and this city's materials are not plain: every
prop carries the AO patch's extra sampler and uniforms on top of a flat-shaded Lambert with a
shadow map. When a mirrored error says a program would not link, those numbers say whether it was
ever going to.

The rest is the device describing itself, and the part worth reading twice is what the context was
**granted** rather than asked for. `getContextAttributes()` and `SAMPLES` report the truth, and a
driver is free to decline multisampling or a stencil buffer and say nothing — the latter being a
trap this project has already paid for once
([the ghost outline](#taxi-ghost-outline--geometryghostoutlinejs) fills in solid without it).

GL parameters are read **once**, at construction: the device does not change under us, and
re-querying the driver every frame is a pipeline stall for text nobody is watching change. The live
half is averaged over half a second, because a number that changes sixty times a second is
unreadable on a screen held in one hand — and the question here is "is this drawing at all", not
"how long did this frame take".

## Day/night cycle

`src/game/daylight.js` owns the hour → lighting curve. **Currently switched off by default** —
`main.js` calls `setCycling(false)`, so the game sits at the fixed golden hour above. The ⚙️ panel
turns it on.

`createDaylight({ sun, hemi, sky })` gives you `apply(hour)`, `update(dt)`, `setCycling`,
`setDayLength`. One full day takes `DAY_SECONDS = 180` by default.

**Eight keyframes** (midnight, pre-dawn, sunrise, morning, noon, golden, sunset, dusk) are lerped
for sun colour, intensity, ambient fill, hemisphere sky/ground and both sky uniforms. Keyframes
rather than a formula because a smooth analytic curve spends most of its range on a flat blue
afternoon and rushes the two minutes that actually look like something.

Sun elevation follows a day arc and azimuth swings 10° → 175°, so shadows sweep across the city.
**Elevation clamps at 6°** — at night intensity is 0 anyway, and a light below the ground plane
throws shadows up through everything.

Night is genuinely dark (sun 0.00, fill 0.34, deep navy) but stays playable because every game
marker — fare rings, target discs, route band — is unlit (`MeshBasicMaterial`, or in the band's
case a plain `ShaderMaterial` that never reads a light). The rider's diamond is the exception: it is
Lambert, and carries an emissive at 0.35 of its own colour to hold its hue after dark.

Screenshot mode freezes the cycle: a rendered shot has to be reproducible.

## The island edge — `game/edgefog.js`, `city/ground.js`

The island sits in a **bank of soft white fog**, the way an RTS hides the map you have not explored:
the ring road runs along its inner edge, and past it there is no coast and no sky, only fog, slowly
billowing. Tyler, 2026-10-17: "helps us hide the city ends at the edges but
gives the illusion you could unlock more city later". `?edgefog=classic` (`EDGEFOG=classic` headless)
puts back the island feathering into the sky, which is the skirt described further down — still
there under the fog, and what `?city=big` shows, since the fog is island-only.

### The fog of war — `game/edgefog.js`

- **A fog term, not a fog mesh.** A stack of translucent sheets is the obvious build and costs the
  one thing a phone has least of: full-screen overdraw, once per sheet, every frame. Instead the
  module appends to three's own fog chunks (`ShaderChunk.fog_*`) at import, before anything
  compiles, so every material that already wears the [haze](#atmospheric-perspective) also mixes
  toward the fog by where it stands on the *map*. No per-material patch to forget and no
  `customProgramCacheKey` to keep honest: every program has it. It lives inside three's `USE_FOG`
  guard, so [unlit markers](#unlit-means-unfogged) and the sky dome refuse it exactly as they refuse
  the haze. `main.js` imports it first for that reason.
- **One shared uniform, deliberately a plain object.** `edgeFog` is rgb (the colour) plus w (time).
  Three clones each material's uniforms, deep-copying vectors and colours but passing any other
  object by reference, so a plain `{ x, y, z, w }` is one object shared by every material — moving it
  once a frame moves them all. A material that never got it reads vec4(0), which the shader takes as
  "not wired" rather than painting black fog.
- **The line.** The bank is measured from a line round the city: a rounded rectangle on the ring road's outer
  kerbs (`ringFogDist`: `FOG_HALF_X/Z`, `FOG_RADIUS`), or on seed 296 a loop drawn by hand
  ([city.md](city.md#the-fog-line)), which stands 6 out (`FOG_LINE_AT`), where the bank looks to begin. The
  shaders read the distance from a 128 × 128 half-float map of it (`fogMap`, `game/fogline.js`), within 0.2 of a unit
  and worked out in 11 ms. It replaced a rectangle and three clearings, each a formula in GLSL and again in TSL.
- **The shape.** That distance, ramped from 1 unit inside the kerb to opaque 7 outside it, with
  value noise pushing the edge **outward only**, up to 8 units. Outward only is a gameplay rule: the
  first cut billowed both ways, and on the near (south and east) side a hollow rolled the bank right
  across the ring road. `tools/check.mjs` holds `FOG_START` short of the outer lane. The same rule
  makes an early-out exact: a fragment whose distance is inside `FOG_START` is fog-free whatever the
  noise says, so its five noise reads are skipped. That is most of the screen at play zoom (a real
  GPU skips a branch a whole region fails; SwiftShader does not, so `tools/gpucost.mjs` cannot see
  this one). **Both renderers have it.** The WebGPU port (`game/gpufog.js`) first wrote the term as a
  straight run of nodes ending in a `select`, so on the phone every fogged fragment in the city ran
  the noise and multiplied it by zero — turning the bank off took a fill-bound iPhone 16 Pro frame
  from ~36 ms to 27 ms (2026-12-05). It is a TSL `If` now, around the same test, and the pixels are
  unchanged (at most 1/255, from the classic path's colour round trip). On an Apple M5 it took the
  bank from 0.53 ms of GPU a frame to 0.14 ms (`tools/gputime.mjs`). `?fogcost=classic` puts the
  unconditional version back (`FOG_COST`).
- **The motion.** Two noise layers drift on headings about 100° apart at different speeds
  (`FOG_DRIFT`, `FOG_DRIFT_FINE`), and both are read through a slowly drifting warp field
  (`FOG_WARP`, up to 16 units of bend). The first cut slid one layer along one heading, which reads as
  a texture on a conveyor; the warp is what makes a billow swell, curl and pinch off instead. All of it
  stays outward-only, so the motion never brings the fog onto the road.
- **The billows are read along the sightline, at y = 0.** Each fragment slides down its view ray
  to the ground plane before it reads the noise, so the pattern belongs to the screen pixel rather
  than to the fragment's own x and z. Read under the fragment, two surfaces at different heights
  side by side each showed the pattern at their own spot, and the seam between them drew whatever
  was buried: the river mouth stayed in the clouds as a pale rectangle of channel, walls and
  railings, fully fogged and still visible (Tyler, 2026-11-27). Ground at y = 0 reads what it
  always did and the floor a translation of it. **Below the ground the distance to the kerb is
  read there too, and the weather's fade-in is read there for everything** (`FOG_BURIED`): left on
  the fragment's own x and z, the channel (2 down) and the floor (6 down) measured themselves 2.2
  and 6.5 units further out than the ground beside them on screen, so they fogged harder and wore
  the full lit-and-shaded weather where the bank next to them still wore the plain rim — a white
  band down the west mouth into the clouds, and a hard pale edge along the end of the road where the
  floor shows past the asphalt's skirt (Tyler, 2026-11-29). Above the ground the amount keeps the
  true position and the height slope, so the outermost roofs still stand out of the bank.
- **Mixed in linear light, with an unshaded rim.** Tyler, 2026-11-25: an "awkward seam between
  the end of the pavement road and the clouds" — the south coast read as the road casting a blurred
  shadow onto the bank. Two causes, both fixed. The bank's own mix ran on display values, so the
  ramp from asphalt to fog spent most of its width in a dark olive grey (155/255 half way across,
  against 190 mixed in linear); it now converts both ends to linear, mixes, and converts back (the
  haze above it does not, since every haze colour was picked against display values). And the edge
  is an iso-line of the same noise the [weather](#the-fog-of-war--gameedgefogjs) shading reads, so
  stepping from it toward a northern sun always climbs the field: the whole near rim sat on a
  shaded flank, a lavender band hugging the coast. The shading now fades in over `FOG_SHADE_IN`
  units past `FOG_END`, and the rim sits at `FOG_RIM_LIT`, a touch on the lit side.
- **A sloped top.** The distance is taken minus 1.1 × the fragment's height, so the outermost
  buildings' roofs stand up out of the bank rather than being washed flat with their own pavement.
- **A floor for it to swallow.** Past the coast there is nothing to fog, so a plain plane sits at
  `FLOOR_Y` (−6, below the river's bed so it can never cover the channel) and is forced to full fog.
  It is what stands in for the sky everywhere past the island.
- **Colour follows the sky.** `daylight.js` calls `setEdgeFogSky` on every keyframe: the dome's
  horizon colour lifted 45% toward white, so it greys under rain and darkens at night with no wiring
  of its own.
- **Weather in the bank.** Tyler, 2026-11-24: the fog "reads as just pure white". The bank is lit
  like a cloud layer: the coarse billow field is read a second time a step toward the sun
  (`FOG_LIGHT_STEP`), and where it climbs that way the fragment is on a billow's shadowed flank,
  the one-sample version of how a cloud renderer lights a density field. Lit sides go a touch cream
  and shaded ones blue-lavender (`FOG_SHADE_LIT/DARK`), crests stay brighter than hollows
  (`FOG_BODY`), and the warp field, already computed to bend the billows, tints whole stretches
  warmer or cooler (`FOG_REGION_*`). Every tint *multiplies* the fog's own colour, so dusk, rain and
  night keep their hue. The sun direction and strength come from `daylight.js` through a second
  shared plain-object uniform, `edgeFogSun` (`setEdgeFogSun`), so the lit sides agree with the
  city's shadows, swing round with the day and fade out at night. Cost: one extra value-noise read,
  on fogged fragments only. `?fogshade=classic` (`FOGSHADE=classic` headless) puts back the flat
  bank ([history](rendering-history.md#the-flat-white-fog-bank-557-until-2026-11-24-fogshadeclassic)).
  The marketing site's page colour is this fog's, and the bank's mean now sits a few levels
  bluer at the frame edges than the flat colour did.
- **Sim time** drives it (`tickEdgeFog`), so a paused game holds its fog still and shots repeat;
  `__taxi.edgeFogAt(seconds)` sets the clock and redraws, for filming the drift from a frozen shot.
- **No city in the fog.** A ring of pale towers standing in the bank to the west and north was
  tried and dropped (Tyler, 2026-10-17: "let's not add the buildings in the distance then and just
  keep the fog"); towers can only go up-screen, so seen whole they bunched into one corner.

### The feathered skirt — `city/ground.js`

The asphalt doesn't end on a line. A **fade skirt** hangs off the slab — `EDGE_FADE = 16` units of
asphalt stepping outward from the slab's own outline, alpha 1 → 0 — so the city feathers into the
sky rather than being cut out of it. At play zoom that is about 22% of the frame height, which is
what makes it read as a gradient instead of as a slightly blurry edge.

It is an *edge* cue rather than a depth cue, and the two now sit on top of each other: the skirt is
keyed on distance from the middle of the map, so it fades the last 16 units of ground wherever they
are on screen, while [the haze](#atmospheric-perspective) is keyed on distance from the camera and
fades the whole back of the frame. The skirt hides where the island stops; the haze says how far
away it is. (This section once repeated the claim that distance fog could not do the
second job here — [history](rendering-history.md#atmospheric-perspective).)

**The skirt is added outside the slab, never eaten out of it.** Fading inward would mean shrinking
the solid part, and there is only 2.2 units of clearance at the corners before the arc bites into the
ring road junction at `(±54, ±54)` — the same ceiling that caps
[`SLAB_RADIUS`](city.md#the-slab-has-rounded-corners). So the silhouette that was there before is
still fully opaque; the fade is all new ground beyond it.

**Alpha rides in a 4-component vertex colour**, as it does on the skid marks, so the skirt needs no
shader of its own — and it wears `propMaterial()`'s recipe unchanged. A flat plane at the same
height, with the same normal and the same `asphalt` colour, is lit *identically* to the slab it
continues, and stays that way across the whole day cycle. A baked sky-coloured gradient would match
at golden hour and part company with the asphalt by dusk.

**The inner ring is the slab's outline rather than a copy of it.** Both come from `extractPoints` on
the same `Shape`, so there is no seam for the sky to leak through at the corner arcs — which is
exactly where a hand-sampled ring would drift from Three's own tessellation. Two flags on the
material: `renderOrder = -1` puts the skirt first in the transparent queue, because everything else
translucent in this game is paint *on* the road and centroid sorting would otherwise let a skid mark
at the far corner of the city draw before the plane it is stamped on; `depthWrite: false` for the
usual reason translucent paint doesn't write depth.

The falloff is a **smoothstep**, sampled over `FADE_RINGS = 4` rings. A linear ramp has a kink where
it meets the solid slab, and against a flat sky that kink is visible as the very edge the fade
exists to remove.

`tools/probe.mjs` asserts all of it: the alpha-1 ring lands on the slab boundary to **2.3e-6 units**
(float32 attribute storage, not slop in the construction), the ramp reaches alpha 0 exactly
`EDGE_FADE` out, and no part of the skirt reaches back over the road — translucent asphalt over the
ring road would show sky through the tarmac.

## Effects

### Skid marks — `game/skidmarks.js`

A ring buffer of flat quads stamped onto the road while boosting **through a corner**, and for the
first `LAUNCH_SKID_TIME = 0.5s` **off the line** when Loco Mode is first pressed. Alpha lives in a
4-component vertex colour attribute. `MARK_LENGTH = 1.5`, `MARK_WIDTH = 0.58`, spaced 0.42 apart so
stamps overlap into a streak, in `skidRubber` — a warm near-black, because pure black over the
blue-grey asphalt read as a hole in the road.

**Each mark is a feathered patch, not a quad**: a 4 × 4 vertex grid whose alpha is zero at both ends
and 0.25 at the sides, ramping to full over the outer 30% / 27%, so a streak has no hard edge every
0.42 units and no hard rectangle at each end ([the first version did](rendering-history.md#skid-marks--gameskidmarksjs)).
Per stamp alpha is `STAMP_ALPHA = 0.5`; stamps overlap ~2.6 deep at full weight, so the middle of a
streak still composites to ≈ 0.84. Vertex alpha rather than a fragment patch, so there is no shader
to keep in step with the look modes or the program cache.

**Streaks fade in and out.** A stamp joins the streak of the nearest mark younger than
`CHAIN_WINDOW` (0.3s) within `CHAIN_REACH` (1.1 — past the overdrive stamp spacing, inside the gap
between left and right tracks), so no caller says which wheel it is and the taxi, the brake and the
cops all get it. The first three stamps of a streak are drawn at 0.3 / 0.55 / 0.8. The tail can't be
known until the streak stops, so once a mark has gone `CHAIN_WINDOW` without a successor it and the
two before it **ease** down to the same ramp at `TAIL_EASE` per second — eased, so the end lightens
rather than pops. Each stamp is also drawn up to 20% lighter at random and varies ±8% in width, so a streak isn't a
flat band. `tools/probe.mjs` asserts the feathering, both ramps, the easing and the winding.

> `car.state === 'turn'` covers **every** junction crossing including going straight on, which is
> why rubber first appeared on the straights. A real turn is `car.dOut !== car.d`, and only after
> the straight run-up (`leadIn`) is done.

> The launch streak is **time**-boxed while the spacing between stamps is **distance**-boxed.
> Distance-boxing the window too would let a press at a red light bank the streak and spend it
> whenever the light changed. `kickLocoMode` also stamps one pair directly, so a standing start
> leaves a patch under the wheels before the car has travelled far enough to trigger the next
> stamp. Releasing mid-launch cuts it short — `car.boost` gates it exactly as it gates the corners.

### Dust — `game/dust.js`

An `InstancedMesh` of **squashed low-poly spheres** (`IcosahedronGeometry(0.5, 0)` — 20 faces, so
the facets show), scaled `(w, 0.55, 1)` so a puff spreads over the road rather than balling up, with
per-puff aspect and a slow tumble. Lit with `MeshLambertMaterial` + `flatShading`, so it picks up
the same sun as the cars.

Emitted whenever the taxi is boosting *and moving* — not only in corners like the rubber, since the
point is to make speed itself read.

**Two plumes, one per rear tyre.** Each spawns at the contact patch that wheel actually stands on:
`TAXI_REAR_AXLE_BACK` (1.11) behind the origin and `TAXI_REAR_TRACK` (0.76) out to its own side,
both exported from `geometry/taxi.js` and read off the same `wheelAnchors` the wheels are *built*
at, through the group's 1.09 scale — so resizing a wheel or rescaling the car takes the dust with
it. Off the tyres, the pair separates on a straight and
swings apart through a corner, because the outside wheel travels further than the inside one. They
still merge behind the car — a puff swells to `END_SIZE` 2.3 against a 1.65 track — so the wide shot
keeps a single (wider) wake and the close shot gains two sources.

> **The pool is 200.** The trail spends a slot *per wheel* every 0.47 units travelled, so at the
> 34 u/s overdrive top it is **~145 a second and ~152 alive** across `LIFE`, which leaves 48 of the
> 200 for everything else against a barricade smash's 26 plus 14 for its landing. That fits, with
> 8 to spare: the next raise to the ceiling wants this pool checked before anything else, because a
> lapped ring buffer recycles a burst's own puffs out from under it. The probe's ring-buffer check
> laps the pool off `mesh.count` rather than a typed number for the same reason. History:
> [90 → 140 → 200](rendering-history.md#dust--gamedustjs).

> Per-puff alpha needs a custom `aAlpha` instanced attribute plus a three-line `onBeforeCompile`
> patch multiplying it into `gl_FragColor.a`. `instanceColor` cannot carry it: it is RGB only, and
> a 4-component colour attribute triggers `USE_COLOR_ALPHA` and a different code path.

Faceted volumes rather than camera-facing billboards, which sit in the same plane as the road and
read as flat stickers next to the faceted cars.

**Three effects come out of this one pool** — the boost trail, the wall a barricade throws
(`burst`, [below](#roadworks--gameroadworkjs-geometryroadworksjs)) and the smoke collar around a
wreck (`wreckSmoke`, [below](#wreck--gameblastjs-gamewreckagejs)) — plus the rotor wash off a helipad
and the puff under a landing — and the differences between them
are options on `burst` rather than three sets of hand-picked numbers: `tint`, `ring` (start each
puff that far out along its own bearing), `linger` (stretch the life) and `startSize` (begin as a
cloud rather than at a point). `instanceColor` *is* used for the tint, and it is allocated at build
time by painting every slot white, not left to be created by the first tinted puff — `setColorAt`
adds `USE_INSTANCING_COLOR` to the material, so a lazy first call would put a shader compile on the
frame of a crash. **The tint is rewritten on every spawn**, including the untinted ones: the pool is
a ring buffer shared with the boost trail, and a slot the collar painted grey comes back round half
a lap later.

### Wet tyres — `game/spray.js`, plus a second `game/skidmarks.js` pool

On a wet road the taxi's tyres throw water instead of dust (`wetTyres` in `main.js`). "Wet" is the
ground under the car — the squall's wet map (`squall.wetAt`) or the storm's one city-wide level — so
it follows the cell's trail rather than the rain itself. `?wet=spray|tracks|both|off` picks the
parts; `both` is the default.

**Spray** comes off the two rear contact patches the dust uses, but at any speed over 3 u/s rather
than only under boost: a car on a wet street throws water whether or not it is in a hurry. How much
scales with speed and wetness, from a dribble to a rooster tail. Two particles out of one pool: soft
**mist** puffs (the dust's squashed icosahedron, so it lights with the same facets) that read at play
zoom, and a few small **droplets** thrown high and pulled down hard, which are what make it water
rather than steam. The material is Lambert with an emissive lift (`waterSprayGlow`): under the cell's
shade a plain lit white came out the grey-brown of the dust.

**Tracks** are the rubber's streak machinery in a second pool, repainted per stamp: a pale sheen
(`wetSheen`) on wet asphalt, where the darkened, mirrored road made a dark mark vanish, and a dark
print (`wetTrack`) on dry road. The treads hold water (`tyreWet`), wrung out over `TREAD_DRY` = 14
units of dry road, so the taxi prints a short fading trail out past the edge of the wet patch.

While either is on and the ground is wetter than `WET_DUST_OFF` (0.25), the boost and brake dust
stand down.

### Landing sparks — `game/sparks.js`

The taxi lands a jump twice in a run at most — off a roadworks barricade, and off the crest of an
arched bridge under Loco Mode — and both landings throw this. Fired from the one `traffic.onTaxiLand`
handler in `main.js` alongside a camera shake and a dust burst, four to six per wheel off **all
four** contact patches: the boost trail comes off the driven wheels because that is where traction breaks,
but a landing lands on everything at once, and two streaks under the back of a car read as a
wheelspin. Same argument the brake's four-wheel skid is made from.

It is a **streak** pool rather than a puff pool, and every difference from `dust.js` follows from
that:

- **Thin boxes aligned to their own velocity**, stretched along the direction of travel and
  shortening as they slow (`SPARK_LEN` is 0.055 units per u/s, clamped to 0.35–1.15 — a 2.7px dash
  on a spent spark, 9px on a fresh one). A spark is seen as the line it draws, not the point it is;
  a round mote at this size is a dot of grit.
- **Additive and unlit**, like the tailpipe flame: a spark is a light source, so it brightens the
  road under it rather than sitting on it as an opaque fleck — which is also what keeps a night
  landing as bright as a golden-hour one. It blooms on the `flame` intensity rather than a kind of
  its own; the two are the same thing to that pass, small and hot and gone in half a second.
- **They bounce.** One skitter off the tarmac is what separates hot metal from thrown debris, and it
  costs a sign flip. The floor is passed in per burst rather than assumed to be the road — a landing
  on the hump of a span skitters along the **deck**, and a spark that fell through it would still be
  drawn, additive and depth-write-off, as a bright dash hanging over open water.
- **Hue is rolled once and kept**, spread across the shower rather than walked over each spark's
  life the way the fireball's ramp is. A spark is fading the whole time it is on screen, so a ramp
  buys nothing the alpha is not already saying; what the spread buys is metal at several
  temperatures at once.

`SPARK_CARRY` is 0.45 of the car's speed, well under a shard's 0.70 in `blast.js` and for the
opposite reason: a shard is a piece of the car and goes with it, a spark is separating *from* it. At
0.45 an overdrive landing throws sparks that creep forward for a tenth of a second and are then left
behind as the taxi drives out from under them.

### The getaway's cash trail — `game/cashtrail.js`

Banknotes off the back of the taxi while it boosts with a robber aboard
([the bank robbery](gameplay.md#the-bank-robbery)). The gate is the robbery and not the boost:
money off the back of any boosting taxi is a fun effect with nothing behind it, and the game already
has a flying `$20` that means something precise.

It is a **flutter** pool, and every difference from the three above follows from paper being light:

- **Low gravity, heavy drag on *both* axes.** A note thrown back at 9 u/s is doing 2 by the time it
  has left the bumper and travels 2.6 units of its own — most of a car length and no more. What
  makes the *trail* long is the car, not the note: measured at the Loco top, the live notes run
  from the tailpipe back some 36 units, the better part of two blocks of streamer. The sideways
  throw is 4.2, because a narrow one stacks the notes into a single line down the middle of the
  lane; at a lane's width it reads as a mess being
  left behind rather than a rope being paid out. The drag on the *fall* is what makes a note
  flutter rather than rain: without it they reached terminal speed and dropped straight down.
- **It falls like a leaf, not a flake.** The throw flips a note over its long axis a whole number
  of *half* turns in its first 0.5s, easing out, so it always comes out lying flat — face up or
  back up, never edge-on. After that it **swings**: displaced side to side across its own width
  (0.22–0.45 units, about once a second), tilting its leading edge up at each end and scooping down
  through the middle. That motion is what says "paper"; a random-axis tumble says "flake", and a
  0.02 plate tumbling freely spends a third of its frames edge-on, which is nothing.
- **It is the counter's own banknote.** `game/billart.js` is the one drawing of the bill, and
  [the pile beside the counter](gameplay.md#the-cash-stack) and the street's notes and bundles all wear
  it (Tyler, 2026-12-28: "reuse the same cash bills that we're using in the HUD in the top left so they
  match"). The street's copy is one 288 x 384 sheet (`game/billtexture.js`): the portrait side, the back,
  the cut edges of a stack, and a blank white row for whatever wears its vertex colour alone.
- **It is a shallow V, two-sided.** Two quads meeting along the long axis, each wing rising 0.09,
  so the outline changes as it rocks rather than being a rectangle at every angle. The back is a
  second set of triangles facing down with its own row of the sheet, so neither renderer nor the native app
  needs a shader patch for it. `tools/probe.mjs` asserts from the winding that the portrait is up.
- **Lit, not additive, not bloomed.** Money reflects light rather than emitting it. Additive over
  dark asphalt comes out as a glowing sliver, and a glowing banknote is a firefly; *unlit* is the
  same mistake in a quieter form — a note drawn at its full palette value whatever the sun is doing
  reads as emissive at golden hour. It is a Lambert with real per-face normals on both sides.
- **It settles rather than bounces**, and onto a floor passed in per note the way a spark's is, so a
  getaway over a bridge drops its notes on the **deck**. It is recovered from what main.js passes
  (`y − TAXI_TAILPIPE_HEIGHT + ROAD_Y`), and the probe checks every settled note and bundle is on it.

**And a few wrapped bundles go with it.** Three with each press and one at the start of about a
third of the gusts: a brick of notes the note's footprint and 0.26 deep, a printed bill on top and cut edges down the sides, with a white `cashBand`
0.32 wide round its middle standing 0.015 proud so it never shares a plane with the brick. They are the other
weight — gravity 24 against the notes' 7, one bounce at 0.32, then they slide to a stop and flop onto
their broad face — and they are there because a single note at 7px can only ever be a green fleck,
where a banded brick reads as money at any zoom. Lit like the notes:
they are solid props lying on the road. They **cast no shadow**, which was tried —
a 0.26-tall caster at golden hour lands its shadow most of two units off its own base, detached by
the sun's `normalBias`, and reads as a dark smudge with nothing above it. They shrink away after
3.4s on the road rather than fading, because a translucent brick would be the one see-through
thing on the tarmac.

**The numbers**, each set against the effect being impossible to miss on a road already painted
with lane dashes (how they got here is in the
[history](rendering-history.md#the-getaways-cash-trail--gamecashtrailjs) — the first cut was a scattering you had to
go looking for):

| | now | why |
|---|---|---|
| Size | **0.96 × 0.44** (7.4 × 3.4px) from the robber's sack, 1.25 times that (`TRAIL_SCALE`) behind the taxi | The counter's note's own proportions, so the print is not squashed. The sack is filmed close; the getaway is seen from further back, where the same note was a plain green slip. Much bigger and the notes stop reading as a shower of small things and start reading as a few large ones; density and alpha are what make it visible, and with those right a note can look like paper. |
| Rate | **a gust clock**: 39/s for 0.16–0.44s, then 3.5/s for 0.14–0.42s, each drawn fresh (~22/s mean) | A flat rate is a rope paid out of the back of the car, and a constant anything reads as a machine. The lull is a trickle rather than silence — at zero the stream visibly stops, which reads as the effect switching off. |
| Pool | 160 | the gust peak, the kick, and the notes lying on the road. |
| Life | 2.4s in the air, fading from 74% | Money should hang. Fading earlier spends most of the effect half-transparent. |
| On the road | half the notes that come down stay down (`GROUND_STAY`) ~7s, fading over the last 1.5s; a landed bundle lies 7s | A getaway leaves a line of cash across town behind it rather than a cloud that follows the car. |
| Tumble | **a flip, then a leaf swing** | A note is a 0.02 plate and is **invisible edge-on**. The flip lands on a whole number of half turns; the swing never goes past 0.7 rad of tilt. |
| Colour | the printed bill, times `billLight` × `BILL_LIFT` (2.6), each up to 20% darker (`WORN`) | See below. |
| The press | a 12-note, 2-bundle kick; a gust throws a bundle 15% of the time | An effect that only ramps up says nothing on the frame the button went down, and that is the frame the player is looking at. |

The **colour** is the bill's own, times `billLight` and `BILL_LIFT`. The city's golden sun takes the pale
sage paper to olive, so `billLight` is that sun's complement, a pale blue, and the lift puts back the
brightness a lit card loses against the counter's unlit one: float instance and vertex colours carry a
multiplier past 1. Together they land sunlit paper on the counter's pale mint. A green tint with no lift was
the first cut, and left the notes a much stronger green than the counter's. It is tuned at the parked golden
hour; with the cycle switched on, noon runs it toward white. Each note is then up to 20% darker than that, so
160 notes are not 160 copies of one card. They were plain mint cards until 2026-12-28
([history](rendering-history.md#the-getaways-cash-trail--gamecashtrailjs)).

**Fed before it is ticked**, which is the one ordering that matters here. The pool writes an
instance matrix only in its update pass, so a stream fed after it draws every note one frame late —
0.57 units of road at the Loco top, which reads as the trail starting a car length back from the
bumper.

### Cop cars' sirens — `geometry/lights.js`, `game/coplights.js`

A cop car in ambient traffic ([the police](gameplay.md#the-police)) gets its siren from three
places, and the split is worth knowing because the first two alone were not enough.

The **bar** is two instanced emissive pods on the roof, off the same machinery every brake light in
the game uses — one fixed material per colour, and on/off as a scale about each pod's own origin.
Red sits over the left lens and blue over the right, and they light alternately; the painted lenses
mean the dark side still shows its colour, so a split bar reads as red-and-blue rather than as two
flickering specks. History: [the whole-bar strobe](rendering-history.md#cop-cars-sirens--geometrylightsjs-gamecoplightsjs).

The **bloom** carries it the rest of the way at distance. `main.js` marks every lamp
`sim/traffic.js` owns in a single loop, and the kind rides on the mesh (`userData.bloomKind`) — a cop
car's bar is `siren`, at the cruiser's 4.2, not a brake light's 3.4 — so a new lamp arrives at the
right strength by being built rather than by being remembered in a second list.

And the **wash on the road** is `game/coplights.js`, which is the part neither of the other two can
do. The cruiser has had a real `PointLight` per colour since it existed, for the reason stated
there: the bar alone is a couple of pixels, and what sells a siren is the colour washing across the
tarmac and the fronts of nearby buildings as it goes past.

**Both read `car.siren`, not `car.police`.** The two flags differ for exactly one stretch — the
stand-down after a drop-off, when the cars are still on the road driving themselves off the map. The
paint is what a cop car *is* and does not switch off; the bar is what it was *doing*. Keying the bar
on the paint sent the whole fleet away with its lights still going, which reads as an event that has
not actually ended, and a wash still playing on the tarmac under a dark bar is the one place the two
would visibly disagree on the same vehicle. See
[standing down](traffic.md#standing-down).

**Two lights against four cars in livery**, and that asymmetry is the design. A point light is a
uniform slot and a per-fragment term on every lit material in the scene, paid every frame whether or
not a robbery is running — so the count is fixed at construction and small, and two is exactly what
the cruiser already costs. Which two is re-picked every frame: the nearest to the taxi, so the wash
is always on the cars the player can see while the further ones still flash their bars. `?safe`
builds none of them.

`PEAK` is 62 against the cruiser's 90, because there can be two of these at once and the cruiser is
one car: at 90 apiece a pair of cop cars a block apart washed the road between them into a flat
purple, which reads as a lighting bug rather than as two sirens. The off colour holds the cruiser's
own 14/90 floor rather than going dark, for the reason stated there — a hard on/off strobe reads as
flicker.

### Loco Mode kickoff — `game/flames.js`, plus a wheelie in `sim/traffic.js`

Two effects on the press that first engages Loco Mode — as against
[the plume](#the-tailpipe-plume--gamelocoflamejs) below, which burns for the whole of the hold that
follows. Fired from `kickLocoMode()` in `main.js`
only when `boost.press()` returns true — the ready→active transition — so a re-press during a
running boost doesn't re-fire either.

- **Tailpipe flame.** One-shot `InstancedMesh` burst of additive-blended orange motes, emitted
  from the taxi's rear bumper (`TAXI_TAILPIPE_BACK` / `TAXI_TAILPIPE_HEIGHT` exported from
  `geometry/taxi.js`) shooting backwards along `-yaw`. Short-lived (~0.38s), grows fast, air-brakes
  quickly; alpha snaps to 1 then eases out. Additive blend so it *brightens* the road behind it
  rather than reading as an opaque decal. The crash owns its own module (`game/blast.js`), so this
  is a tailpipe and nothing else.

- **Wheelie pop.** A hand-shaped bump on `car.pitch` — sine ease-out to peak by t=0.28,
  smoothstep back to zero — layered on top of the pitch spring. Handled outside the spring
  because the spring is calibrated for tiny suspension travel; a 15°+ pop through it would either
  be swallowed by damping or need a wildly out-of-scale impulse. Lift compensation reuses the
  same `Math.abs(Math.sin(pitch)) * (CAR_LEN / 2)` so the rear stays on the road as the nose
  comes up.

History: [when this pool was also the crash fireball](rendering-history.md#loco-mode-kickoff--gameflamesjs-plus-a-wheelie-in-simtrafficjs).

### The tailpipe plume — `game/locoflame.js`

The burst above is the *bark* on the press. This is the flame that burns for as long as the button
is held, and it is the only thing on screen that says Loco Mode is still on other than the pill
draining in the corner.

**A stylized drawing, not a particle system** — the same argument [the wreck](#wreck--gameblastjs-gamewreckagejs)
makes at length. Three nested tongues of flat unlit colour — `locoFlameOuter` outside,
`locoFlameMid` under it, `locoFlameCore` at the pipe — and it flickers by cycling **four hand-shaped
silhouettes at 16fps**, which is a flipbook and reads as drawn fire rather than as a blob being
scaled. Everything is built once at module load; nothing is allocated per frame and nothing is
integrated. `update(dt, car, on)` is the whole interface, called from `main.js` (and from the lab)
with `boost.isActive()`.

**Each tongue is a round body** (`tongueGeometry`: 12 points round, 240 triangles) pointing along the
car's own backward direction. Unlit colour hides the roundness, so it still reads as a flat drawing: its
outline from the side is the tongue's outline, and from behind it is as wide as it is tall, with the
core showing inside the other two because the three are ordered by `renderOrder`. It replaced a flat
sheet that vanished edge-on whenever Joystick mode pointed the taxi straight up or down the screen
([history](rendering-history.md#the-tailpipe-plume--gamelocoflamejs)). It is not a billboard either: one
turned to the projected backward direction points down-screen on half the compass, and a 3-unit plume
sinks 0.97 units through a road only `TAXI_TAILPIPE_HEIGHT` = 0.74 below the pipe. This one never
reaches lower than its own half-width.

With the garage's hot rod motor on, `car.sidePipes` moves the plume to the side pipes, one flame a side,
for the hold and the drift kick alike. The pipes are a pair a side, laid out as on the garage's close-up
taxi (`SIDE_PIPE`, geometry/streettaxi.js), and turn out 20° to end just ahead of the rear tire. The
flame follows the same line, which takes it past the tire's outer face before it reaches the axle.

Two numbers were set by the road rather than by eye, and both are asserted in `tools/probe.mjs`
rather than eyeballed:

- **`HALF_W = 0.50`.** The widest point of the tongue is the lowest thing it draws, so half-width ×
  the ruffle × the fattest beat of the pulse has to clear 0.74 — a width picked against the car's
  2.0 instead clears the tarmac by a coincidence rather than a margin. At 0.50 the worst frame of the pulse clears it by **0.095**, measured by the probe off the
  vertices actually drawn.
- **The taper exponent, 0.55.** At 0.85 the tongue has spent most of its girth by halfway and the
  back two-thirds is a spike: rendered, that is a dart stuck in the bumper rather than a flame.
  0.55 holds the body out to the midpoint and puts the taper in the last third, where a drawn flame
  has it.

**The drift kick burns two plumes, parallel.** While the kick's surge is on, the one plume
splits into a pair of longer violet barrels (blue and teal up a chain) that run straight back,
`BARREL_OFFSET` = 0.65 either side of the pipe — 1.3 apart on the 2.36-wide bumper, where a real
pair of twin pipes would sit. The spacing is a narrow window: each tongue is a unit
tall, so pulled in too far the diagonal view lays the two on top of each other and the kick
reads as one fat flame (0.5 already starts to on the heading that faces up-screen), and pushed out
to the bumper's corners (0.95) they stop looking like tailpipes. `tools/probe.mjs` holds the tips
more than 1.2 apart. `?flames=classic` splays them into the V they burned in before (history).

**Ticked after `traffic.update`,** down with the rubber and the dust rather than up with the burst's
own pool, and for the same reason both of those are: it is pinned to the car's position *this*
frame rather than emitted and left behind. At the Loco Mode top the taxi covers 0.57 units in a
frame, so a plume ticked before the sim would ride visibly off the back of the bumper the whole time
it burned.

Its envelope is 0.05s up and 0.16s down — the attack answers a button press, and the release is out
well inside `BOOST_COOLDOWN` so the flame never outlasts the mode. A wrecked taxi drops it
immediately, the same bail `traffic.taxi.boost` gets.

**It is on the replay's tape** (`tapeRoots`), so the highlight reel and the crash replay burn it where the run did.
The tape records nodes and not materials, so each layer's color and opacity ride along as an off-scene node's
position and scale, and `fromTape` puts them back on the material after every write.

History: [the first `HALF_W`](rendering-history.md#the-tailpipe-plume--gamelocoflamejs).

### The wind off Big Air — `game/airtrails.js`

Two white streaks off the taxi's back corners through [the barrel roll](river.md#the-barrel-roll) (Tyler,
2026-12-26: "can we add some wind tips (like the plane) to the taxi when doing a max air barrel roll"). They
are the aeroplane's streamers in colour and taper, but those are a rigid pair that travels with the wing. These
are left in the air where each corner has been, so the roll winds them into a helix along the arc.

- **The path is kept and the ribbon is drawn from it.** A point every 0.4 units flown, stamped with sim time;
  the ribbon is the last 0.6 s of them, about 18 units, through a Catmull-Rom curve. Straight from point to point
  it had corners in it at 30 fps, where a frame is 20° of roll.
- **The highlight reel shows them too**, from its own angles: it asks for the clip's second (`onFrame`) and the
  ribbon is turned to that camera. The last few flights' points are held, and older ones only where a reel clip
  covers them (`keeps`), as the best jump of a run can be its first. The crash replay leaves them out.
- **The corner is worked out from the arc, the pitch and the roll**, and not read off the drawn body, which has
  Loco's shiver on top: a quarter of a unit up and down a frame, and a kink in the line for each.
- **Strength goes with height**, in from 0.4 off the road to full at 1.6, so they fade in at the ramp and out
  before the slam. An ordinary hop has none, nor has Mega Air, which flies level.
- One mesh, one draw, on screen only while there is wind. `?airtrails=classic` flies without.

### Wreck — `game/blast.js`, `game/wreckage.js`

The crash is **one call per car** — `blast.fire(x, z, tint, yaw, speed)` — and everything *it* puts on the road
lives in one module: a fireball, a flash of firelight on the tarmac, a scatter of shards in that car's
paint, and two tyres that bounce out and roll away. Then **one `blast.burn(shell)` per wreck** keeps
it alight through the run-end hold: flame tongues licking off the shell, a dark column of smoke rising
from it, and a flickering pool of orange light on the road under it, all read off the shell's
position every frame so the fire slides with the car. Five `InstancedMesh`es; about seventy live
instances at the peak.

This is the `burn` style, the default since 2026-10-20, and it exists because the fire it replaced
was **unlit flat colour** — twelve one-colour hexagons and a white ring — which read as stickers once
the cars took real paint and the street a real sun ("flat and cartoony"). What changed, and what did
not:

- **Shaded, still faceted.** Each fireball facet is lit by how squarely it faces the camera — the
  facets square to the eye are the pale hot heart of a puff and the ones turning away its deep
  skin — and the silhouette facets fade out on the *sine* of that angle, the clouds' rim rule
  (CLAUDE.md, *A rim fade on `dot(normal, view)`*). The normal comes off a screen-space derivative,
  as `flatShading`'s does. Smoke is shaded the other way: sky on top, firelight underneath while it
  is still low over the wreck. A second per-instance attribute, `aFire` (shade, heat, underglow),
  carries it, and `shade` 0 leaves a puff in the older styles' flat fill.
- **Light on the road, without a light.** A real `PointLight` that appears only during a wreck
  changes every lit material's light count and relinks the city's shaders on the crash frame
  (CLAUDE.md); one kept in the scene at zero is a cost every frame of every run. So the glow is an
  additive radial quad, the headlight cones' trade. In daylight it barely registers; at night it is
  most of the picture.
- **No shockwave ring, and no [smoke collar](#the-smoke-collar).** The glow's flash gives the bang
  its size on the first frame, and the burning wreck's smoke column carries the beat after it. The
  pale translucent collar, laid over that, read as panes of tinted glass round the cars
  (`blast.wantsCollar()` keeps it for the older styles).
- **The cars stay readable.** The fireball keeps flat's shape — a skirt starting 1.4 units out from
  each car, no core puff — a little taller (squash 0.65) because the rim fade lets the eye through a
  puff's edge. The flame tongues are under a unit and a half across.

Everything below is common to all four styles. What makes a crash read at a fixed 3/4 camera is
**shape and timing**, not a physics packet, so the vocabulary is graphic rather than physical
(history: [the four-effect stack it replaced, and the unlit fire](rendering-history.md#wreck--gameblastjs-gamewreckagejs)):

- **Colour is the animation.** Every puff walks one ramp — core → gold → flame → ember → smoke —
  keyed on its own life *plus a fixed shade bias*, so the cluster is spread across the ramp rather
  than marching through it together. That internal structure is what a flat fill would otherwise
  cost, and it retires the separate grey smoke plume: the fireball *becomes* the smoke.
- **Position is a curve, not an integration.** Puffs and rings are `origin + direction × ease(t)`
  evaluated from scratch each frame; the shards' ballistic arc is closed-form too, floored at the
  tarmac rather than bounced off it. Nothing accumulates, so nothing has a drag constant to tune,
  and a slow-mo frame is the same shape as a full-speed one.

> **The shade bias is what stops it reading mono.** Keyed on life alone the fireball rendered as one
> flat orange however many colours were in the ramp, because the puffs still alive at any instant
> are the long-lived ones and they all sit at the same stop. The bias is correlated with how far a
> puff is thrown — the outer ones run *ahead* of the ramp, the core runs behind it — so the fireball
> has a pale-gold heart and deepens towards its edge, rather than being noisy.

> The ember stop is load-bearing, not decoration. Lerped straight from flame to smoke a puff spends
> its whole tail around `#9A603D` — which is `brick` in the building palette, so the fireball dies
> the colour of the wall behind it. And the ramp has to be allowed to *reach* smoke before any alpha
> comes off, or a still-orange puff fading out leaves translucent pink hexagons over the road.

Under the older styles a shockwave ring reads first, because a flat ring at this camera projects as
an ellipse spreading out from under the wreck. Fourteen segments, so the flat sides show at the
wreck zoom. The big-air landing still fires it on its own (`blast.shock`).

**Four cuts of the fireball** (`WRECK_STYLES`, picked with `?wreck=classic|quick|flat|burn` or the ⚙️
panel's *Wreck fire*, read at detonation). **burn is the default**, above; flat was Tyler's pick
before it. `classic` is the
original full fireball, which hides the two cars the run ended on for most of a second — see
[history](rendering-history.md#wreck--gameblastjs-gamewreckagejs). `quick` is
the same fire smaller and over in ~55% of the time. `flat` squashes each puff to
0.42 of its height, starts it on a ring 1.6 units out from the car instead of on it, drops the core
puff and keeps the whole skirt under ~1.4 units, so the fire rolls outward along the road and the
bodywork stays visible in the middle; `tools/probe.mjs` asserts both of those claims.

Shards: seven per car, one tetrahedron squashed
per instance into plates and chunks, tinted with that car's paint so a two-car wreck comes apart in
two colours. They no longer bounce, settle or come to rest: a shard is a piece of the *moment* of
coming apart, and the thing that is left on the tarmac afterwards is the two cars themselves —
[below](#the-wrecks-that-stay).

#### The wrecks that stay

The two cars do not go anywhere. `traffic.wreckShell(car)` takes each one off the road for good and
hands its bodywork to `game/wreckage.js` — the taxi's own group for the taxi, and for an ambient car
a standalone copy wearing one tinted material, since `instanceColor` is RGB and an `InstancedMesh`
has nowhere to put the rest of this. Each shell slides out of the impact, crumples, scorches, and is
still lying there when the retry card slides over it. The run-end hold is `CRASH_BANNER_DELAY` =
2.6 seconds and the fireball is out after one, so without the shells more than half the beat would
be a held close-up of bare tarmac — and the one question a crash has to answer is **what did I just
hit**. (`game/vanish.js`, the shrink-and-fade the game [used before](rendering-history.md#the-wrecks-that-stay), is
now only the [passing lab's](lab.md) ending.)

Three things happen at once, on two clocks, and all of them are the same **closed form** the rest of
the wreck is built on — evaluated from scratch off the shell's age, so a frame under the crash
slow-mo, a full-speed frame and a shot-mode frame stepped by hand at 1/60 are all the same shape.

- **The carry**, on `util/carry.js`'s drag, exactly as the fade had it: the taxi hit something and
  keeps less of its speed, the car it hit is shoved and keeps more. See [Momentum](#momentum) below
  for the numbers.
- **The crumple**, a non-uniform scale in the *body* frame — 0.86 along its own long axis, 1.07
  across and 0.9 tall, plus a lean and a nose-down settle. This is the whole of what says wrecked
  rather than parked: a drawn car is 3.71 units long, 51 pixels at the wreck's zoom of 26, so 0.86
  takes nearly eight pixels out of its silhouette. The wheels are inside the same group and squash
  with it; that is a pixel and a half on an 11-pixel black disc, which is cheaper than carrying a
  list of which children are bodywork through two very different hierarchies.
- **The scorch**, a **multiply** on each material's colour rather than a lerp to a soot grey, with
  only a fifth of a pull toward `wreckChar` on top. A multiply preserves hue exactly, which is the
  property the whole feature rests on — the red car ends at L 0.18 from 0.32 with its hue moved by
  three thousandths, so it is a burnt red car and not a dark shape. Lerped far enough to read as
  charred, both wrecks come out the same grey and the crash stops answering its own question.

Two smaller things travel with it. The settle is **lifted by the sagitta of its own tilt**, because
roll and pitch pivot on an origin at road level and a tilt with nothing done about it drives a
corner underground — the same arithmetic as the `lift` beside `taxiGroup.position` in
`sim/traffic.js`, and worth 0.21 of a unit here, three pixels of a wheel. And a **smoulder**: one
wisp into the dust pool every 0.3s for six and a half seconds, because a completely static object at
the middle of a held close-up reads as a prop rather than as something that just happened.

Nothing is restored, and nothing needs to be: a wreck ends the run and Retry reloads the page. It
also costs no shader recompile — nothing flips `transparent`, which is part of the program cache key
and needs `needsUpdate` at runtime.

#### Momentum

A crash is not stationary. Launched from a fixed origin, nothing in the picture remembers that a car
arrived there at 22 u/s, and the beat reads as *car stops, then explodes* — which the crash slow-mo
makes worse rather than better, since it stretches exactly those opening frames out to five times
their length. History: [the stationary first version](rendering-history.md#momentum).

So `fire()` takes the speed the impact happened at, and each piece of the wreck is carried along the
heading by its own share of it. The shared arithmetic is in `util/carry.js`: a **closed form** of an
exponential drag, `origin + velocity × (1 − e^−k·age) / k`, in the same spirit as the puffs' fan and
the tyre roll. Nothing accumulates, so a slow-motion frame is the same shape as a full-speed one —
which matters here more than anywhere, given the whole beat is played back at 0.18×.

Two constants are shared. `CARRY_DRAG = 1.7` fixes the reach at `speed / 1.7` — 12.9 units for a
boost-speed impact, 44% of it spent in the first third of a second, so a wreck slides roughly its
own length through the fireball's opening frames. `CARRY_CAP = 26` saturates it: Loco Mode tops out
at 22.1 u/s and overdrive takes it to 34, and at 34 the shards left frame — worse, the two wrecks
looked like different *events* rather than the same one at different speeds.

What is per-effect is the fraction, and the ordering is about weight rather than taste:

| | keeps | measured drift at 22.1 u/s |
|---|---|---|
| Shards | 0.70 | 7.8 units, on top of their own 6–12 of fan |
| Shells (`wreckage`) | 0.26, ×0.8 taxi / ×1.25 struck | 2.7 units for the taxi, 4.2 for the car it shunted, both to rest |
| Smoke collar (`dust`) | 0.50 | 3.2 units |
| Fireball | 0.42 | 4.5 units |
| Shockwave ring | 0.30 | 2.0 units |
| Tyres | 0.28, on the bearing | 2.5–5.8 units of extra roll |

- **Shards keep the most.** They are bits of the car, and bodywork that separates from a car at
  22 u/s is still doing 22 u/s a moment later. Much under this and the shower fans out symmetrically
  around a point the taxi has already left.
- **The fireball keeps rather less.** Burning fuel is buoyant gas: it goes with the wreck, but the
  air the bodywork punches through drags it back. At the shards' fraction the flame front outran the
  wreckage it came out of, which reads as a fireball being *fired* downfield.
- **The ring keeps least of the three**, because what it wants is to stay under the fireball rather
  than to travel. At 0.30 the two stay concentric for the 0.45s the ring is alive.
- **The collar's 0.50 is not out of order** — it is spent against the dust pool's own drag of 3.4
  rather than `CARRY_DRAG`'s 1.7, so the same fraction buys less than half the ground. It lands a
  little behind the fireball, which is right for the thing that is meant to be trailing.
- **The tyres are the odd one out.** Theirs is not a drift at all: see below.

> **The fan is keyed on `t`, the carry on `age`.** Puff lives are rolled over a wide range (×0.6 to
> ×1.4) to stagger the colour ramp, so a puff keyed on its own fraction-of-life finishes its
> downfield travel early and hangs back while its longer-lived neighbours go on past it. Keyed that
> way the fireball **shears** rather than moving. Two terms, two clocks, on purpose.

> **The shards could not simply have the carry added to their velocity.** Their fan is a straight
> line at constant speed — there is no drag on a shard — so at 0.70 of 22 u/s one would still be
> gaining ground when its life ran out, 19 units downfield and off the top of the frame. It rides
> its own drag curve on top of the ballistic arc instead, which is bounded.

#### The tyres

Two per car bounce out of the wreck and roll off down the street. They are the one piece of it that
is **recognisable**: everything else here is an abstraction — a ring, a sphere, a squashed
tetrahedron — so the eye is told a car came apart without being shown a single part of one. A wheel
is the part that survives a real wreck intact and the only one small enough to keep moving after it.

It is `wheelGeometry()` out of `geometry/wheels.js` unchanged, not a torus of its own: the wheel
that rolls away has to be the wheel that was on the car. It arrives with its tyre colour baked into
the vertex attribute, so this is the one pool here that wants `vertexColors` and doesn't want
`instanceColor` — a tyre is black on every car in the city.

- **The bounce is a sequence of parabolas, not one.** Each hop launches at `TYRE_BOUNCE` = 0.5 of
  the last, so the hop times fall away geometrically (0.64s, 0.32s, 0.16s) and the tyre reads as
  landing, skipping, and settling into a roll. The walk down the hops is **bounded** at
  `TYRE_HOPS` = 5, past which the hop is under 4cm and the tyre is simply rolling — an unbounded
  walk would subdivide parabolas forever as the tyre asymptotes onto the road.
- **It is a curve of `age`, never an integrated velocity**, like the roadworks cones and unlike a
  physics packet: nothing accumulates, and a slow-motion frame is the same shape as a full-speed
  one. That matters here more than usual, because a wreck is *seen* in slow motion.
- **Horizontal travel is closed-form exponential drag**, so the reach is finite and known —
  `v / TYRE_DRAG`. It has to outrun the smoke collar, whose own front reaches about 8; a tyre still
  inside the smoke when it fades never rolled anywhere. And it is spent slowly enough that the tyre
  is *still moving* when it fades, because one that stops and then disappears is a thing being
  deleted.
- **The impact's momentum is folded into that launch rather than carried beside it.** This is the
  one piece of the wreck that does not get a drift vector, and the spin is why: it is read straight
  off the distance covered, so a carry added alongside would be ground the wheel crossed without
  turning — the exact "disc being spun and slid" the roll exists to avoid. `TYRE_CARRY` = 0.28 of
  the taxi's speed is projected onto each tyre's own bearing instead (`cos` of the fan offset, 0.94
  down to 0.41), so it is simply a harder launch, and the tyres thrown most nearly downfield get
  most of it — which is also what should happen. Over 400 seeds the furthest tyre is 18.9 units out
  at 2.5s against 12.4 without it, still inside the 26-unit half-height the camera pulls into.
- **The spin is the distance covered over the radius** — rolling without slipping, taken from the
  travel rather than picked to look right, which is the difference between a wheel rolling and a
  disc being spun and slid along. It costs nothing: the distance is already in hand.
- **The shadow is half of what sells the bounce.** A hop is about a unit of altitude, which at this
  camera is a couple of dozen pixels of gap opening between the tyre and its own shadow and closing
  again. Without it the arc reads as a tyre sliding up-screen.

`fire()` takes the **taxi's** heading for both cars and fans one tyre either side of it. The
momentum that throws anything downfield is the taxi's — the car it hit is doing 8 u/s to the taxi's
~19 and may not even be pointing the same way. Fanned evenly instead, half the tyres roll back up
the road the taxi came down, which reads as an explosion rather than as a collision. Note that the
heading is a **sim yaw**, not a bearing: `sim/traffic.js` builds it as `atan2(-tz, tx)`, so forward
is `(cos yaw, −sin yaw)` and the bearing the fan is taken about is `−yaw`.

They fade rather than shrinking. A tyre that shrinks is a tyre being taken away; one that thins out
while it is still moving is one that got away down the street.

#### The smoke collar

Everything above is unlit flat colour, which is what makes it read at this camera — and it is also
why a fireball on its own is a bright shape that appears and goes away again. The construction
zone already had the other half: **lit, faceted, billowing puffs**, the one effect in the game that
looks like something is still happening after the impact is over. `dust.wreckSmoke(x, z)` is that
burst, tinted and opened out into a ring, fired **once for the pair of cars at the point between
them**. Two collars, one per fire, would have packed grey into the seam where the two fireballs
meet, which is the middle of the blast.

It is `renderOrder` 3 against the fireball's 6, so the fire always keeps its own pixels and the
collar can only ever be *behind* the flame front — which is what lets it start at a radius of 3,
tucked against the core, and be pushed clear by its own throw. A collar that starts already clear
of the fire reads as a second, later event.

Five numbers, and none of them is free:

- **`WRECK_START_SIZE = 1.2`**, against the trail's 0.5. The size curve is tuned for dust coming off
  a tyre, which begins at a point and swells; at the frame the fireball peaks the collar was still
  at 29% of its size, and two dozen small hard-edged lumps ringing a blast read as **thrown rubble**,
  not smoke. The end of the curve is unchanged, so only the early frames move.
- **`WRECK_LINGER = 1.5`**, measured against the fire rather than picked. A fireball puff gets
  `PUFF_LIFE` 0.95 × up to 1.4 = 1.33s and a burst puff was already on 1.58s — a tenth of a second
  past the flame, spent at 4% opacity. At 2.4s the last thing on the road after a wreck is smoke
  rather than orange, which is the whole point of the effect.
- **The start radius is rolled per puff** (0.55–1.15 × the ring). At one fixed radius the collar is
  a torus, and once the fire inside it goes out a torus reads as a smoke *ring* — a shape with a
  deliberate hole in it — rather than as a cloud around a wreck.
- **`WRECK_CARRY = 0.5`** is what stops the collar giving the game away. Without it the fire, the
  shards and both shells slide downfield out of a grey ring left standing on the impact point —
  which reads *worse* than nothing having moved, because now there is a stationary thing in
  frame for the moving ones to be measured against. The fraction is high against the fireball's 0.42
  only because these puffs are spent against this pool's drag of 3.4 rather than `CARRY_DRAG`'s 1.7.
- **`wreckSmoke` in the palette is set against the road, not against `blastSmoke`.** The fireball is
  unlit, so its smoke stop can be `#4B4B55` and still read; this pool is Lambert and is lying on
  `asphalt` `#636972`. A sensible smoke grey by eye (`#6E6259`) came out at the same value as the
  tarmac and vanished for the entire duration of the fire, leaving smoke that only appeared once the
  flame had gone — the exact opposite of the brief. It ended up at `#C9C2BB`: roughly 1.8× the
  road's value, and still well short of the dust's pure white, because white here is a dust cloud
  and this is what is burning.

`wreckage.js` owns [the two cars themselves](#the-wrecks-that-stay). It steps on the frame's
already-slowed `dt`, so the crumple and the slide run at the same rate as the blast through the
crash slow-mo — as does the collar, which is stepped by the same `dust.update(dt)` the boost trail
is.

`take()` accepts a **drift and a slew** ([above](#momentum)), and this is where the momentum reads
hardest: the shells are the only recognisable objects in the wreck, and a car that freezes on the
spot reads as a car that stopped however much its explosion is moving. The two are given
deliberately different shares — the taxi keeps 0.8 of the base for having hit something, the car it
hit 1.25 — and are slewed in opposite directions (run to rest, about 20° and 64°) off which side of
the taxi's line it was sitting on. Matched, the pair travels as a rigid unit, which reads as a wreck
being panned across rather than as one car hitting another.

The slew is applied by **premultiplying** a world-Y rotation onto the pose the shell was caught in,
not by writing `rotation.y`; the crumple's lean and nose-down are **post**-multiplied onto the same
pose, so they land in the body's own frame. Neither can be an Euler component: a shell arrives
holding a quaternion decomposed out of a car's body matrix — corner lean, pitch rock and all — and
that already has both a roll and a pitch in it. See the note on `BODY_EULER_ORDER` in `util/geo.js`
for the shape of the trap.

Everything defaults to nothing, which is what keeps [the passing lab](lab.md) detonating its wrecks
on the spot and clearing them away with the older `vanish.js` fade: there the useful thing about a
wreck is *where it happened*, and a crumpled shell left in the way of the next staged approach is
not. See [traffic.md](traffic.md#the-wreck) for the rest of the staging, and
[testing.md](testing.md#screenshots) for `?shot=12`, `?shot=17` and `?shot=37`, which stage a real
crash and freeze it at the fire, at the smoke, and at the two wrecks left in the road.

### Roadworks — `game/roadwork.js`, `geometry/roadworks.js`

A closed street: two striped trestles, a plywood ramp propped against each, a dozen cones, a spoil
heap and its hole, and two hi-viz workers. Five draw calls — one merged static mesh for the ramps
and the spoil, one trestle mesh per barricade so it can be thrown, one `InstancedMesh` for the
cones and a second for the plank splinters a smash throws off, plus the two figures. The sim side
is in [traffic.md](traffic.md#roadworks-a-street-closed-at-both-ends).

**Orange had to be found rather than picked.** The warm end of the wheel is spoken for twice over:
the taxi owns yellow outright and the urgency scale owns the ambers below it. Measured in the
working colour space `getHSL` reports in — linear-sRGB, so these are not the numbers a colour
picker shows for the same hex — `taxiBody` sits at 34° and `urgency[2]` at 20°. The cone is at
**6°**, 28° clear of the taxi and 14° clear of "this fare is half out of time". That gap is what
stops a prop on the road reading as the player's car at play zoom, and `tools/probe.mjs` asserts
it the same way it asserts the ghost paints'.

The ramp gets its own `plywood` rather than borrowing the spoil's brown, which is the one colour
change a screenshot forced: at the spoil colour it read as a mud patch on the tarmac instead of a
board propped against something, and the taxi launching off it made no sense.

**The ramp's winding is asserted.** `rampWedge` writes its triangles by hand, and a reversed wedge
shows the camera its *bottom* — a flat quad on the road that `flatShading` still lights like a
surface, and that reads as z-fighting. So `probe.mjs` asserts the sign of `normal.y` on both faces,
computed from the winding rather than from `computeVertexNormals` — which would happily launder a
reversed triangle into whatever its neighbours claimed. History: [the ramp that shipped inside
out](rendering-history.md#roadworks--gameroadworkjs-geometryroadworksjs).

**Heights on the carriageway are a stack, and it is written down** because "a hair above the road"
was how the trench ended up sitting at exactly `MARK_Y`, coplanar with every lane dash it crossed:

```
road slab 0  ·  lane paint MARK_Y 0.02  ·  TRENCH_Y 0.024  ·  route band 0.03  ·  WORKS_Y 0.035  ·  cars ROAD_Y 0.04
```

A solid prop therefore draws over the route band and under a car; the painted hole draws over the
lane dashes but still lets the band run across it. Props with a flat *downward* face — a cone's
base slab, a trestle's foot — are deliberately left sitting on y = 0 rather than lifted: with
correct winding those faces are culled and cannot fight anything, and lifting them would buy a
visible gap under the prop for nothing. Winding is the fix; clearance is the belt.

**The cones stand in two rows** at ±2.6 from the road centreline, six a side, with ±0.12 of jitter:
the order has to be legible — a lane coned off — before the imperfection on top of it means
anything. The offset is set against the car rather than by eye: the taxi tracks
a lane centre at `LANE` = 2.0 and is `CAR_W` = 1.7 wide, so its flank sweeps to 2.85. At 2.6 the
near row is squarely in the way and goes flying while the far row survives, which is what makes
driving through read as damage instead of as a clean corridor.

**Going through throws a burst of dust, not a puff** — two ordinary trail puffs is what a boosting
taxi lays down in two frames, and would render the one impact in the run as exhaust. `dust.burst`
fires **twenty-six** at once, thrown **radially out of
the impact point** rather than trailing off the back of the car, and stopped against a per-puff
drag: dust off a road impact punches outward and then halts, and the halt is the half that reads as
an impact rather than as a plume. The pool is 200 slots, so a burst plus its landing costs a fifth
and leaves the boost trail intact. The landing reuses the same call at `count 14, power 0.7`
rather than carrying a second set of hand-picked numbers that would drift away from these.

Each puff carries its own `span` (so a longer-lived burst puff's age is normalised against its own
life, not the trail's `LIFE`) and a `grow` multiplier on the whole size curve (not just the x
aspect). The probe compares a burst against a single trail puff rather than against a magic number.
History: [the two `dust.js` bugs behind those](rendering-history.md#roadworks--gameroadworkjs-geometryroadworksjs).

**Knocked cones come to rest, and they are the first effect here that does.** Position is closed
form, like the blast's shards — a curve of `age` rather than an integrated velocity, so nothing
accumulates and a slow-motion frame is the same shape as a full-speed one — and the flight's
*duration* is derived from its own launch velocity (`2·vy / g`) rather than picked, so the settle
lands exactly when the cone does. The lying-down pose is reached by **slerp**, not by blending
Eulers: Euler blending gimbals through the flat pose and snaps the cone ninety degrees in the last
frame. The wreck's shards get away with never settling because the camera cuts to the retry screen;
this one stays.

A cone caught by a *trestle going over* is thrown harder than one the taxi merely clipped —
`SMASH_POWER 1.5` on top of the speed term, and 12–26 rad/s of tumble, which is three to five turns on the way up rather than one and a half. The tumble is what the eye reads,
not the height. **`CONE_VY_MAX 13` is the ceiling**, and it is load-bearing: the speed term alone
reaches 2.15 at the overdrive top, so power × speed would launch a cone eleven units up and clean
out of frame on `?shot=15`. 13 tops out at 3.25 — about a car length of air, high enough to read as
flipped and low enough to stay in the picture with the thing that flipped it.

The trestle cartwheels rather than shattering — it flies 4.6 units downfield on a 1.25-unit arc and
lands past flat, which reads as slammed rather than laid down. It is animated inside the group that
carries its placement, so the flight is written in *across / up / downfield* rather than in world
axes, and works unchanged on a diagonal street.

**It also sheds wood.** `splinterGeometry` is a chip of plank — one box in `barrier` orange, one in
`barrierBand` white, split down the middle so a piece spinning past is legible as the *trestle* it
came off rather than as a cone fragment. Sixteen of them come out of a smash, from a pool built
with the zone (the smash is the one frame in a run where compiling a material is unaffordable),
thrown in the trestle's own local frame in a forward fan: a plank pushed aside goes aside at
crowbar speed, but what sends it down the street is the car. Their flight is the cones' closed form
with one difference — a chip starts a metre up on the plank line and lands at zero, so its rise and
fall are different lengths and `dur` comes out of the full quadratic rather than the cone's
symmetric `2·vy / g`. Dormant slots are scaled to zero: an `InstancedMesh` has no per-instance
visibility, so "absent" has to be spelled as "no size".

`?shot=14` frames a zone and `?shot=15` drives the taxi into one and freezes it mid-arc — the same
argument as the wreck's shot, since the smash is over in three quarters of a second and needs the
player to have driven at it.

### The flyover — `game/flyover.js`, `geometry/plane.js`

A light aircraft crossing the city every 45–90 seconds, at 30 units of altitude. Pure scenery:
nothing routes it, nothing can hit it, nothing can tap it, and neither the fare loop nor the
difficulty curve knows it exists. `geometry/plane.js` is the model; `game/flyover.js` is the flight.

It lives in `game/` beside the dust, the flames and the blast rather than in `sim/` beside the
traffic, because that is the line those two directories actually draw — `sim/` is the cars, the
signals and the things the player can hit, and this is an effect. It is also what lets it read
`VIEW_DIR` out of the camera, which the streamers need.

**The heading is skewed off the grid on purpose.** Screen right is world `(1, 0, -1)` here, so a
plane flying down a world axis already crosses the screen on a 45° diagonal — *the same diagonal
every street and every car is on*. Each flight takes an axis and turns it 15–35°, which puts the
path at a slant that matches nothing on the ground, and the flight line is pushed up to 30 units
sideways off the middle of the map so consecutive flights don't all bisect it.

**Both ends of the run are off the edge of every framing**, `RUN_MARGIN = 190` units either side of
the middle, so the aeroplane is always seen arriving rather than appearing. `tools/probe.mjs`
projects both ends through real cameras — portrait phone to ultrawide desktop, panned into each
corner — rather than trusting a hand-derived reach. The fade over the last 45 units is then belt and
braces, for a viewport shape nobody anticipated.

**It is not `propMaterial()`.** That recipe carries the screen-space AO lookup, and a mesh that
receives occlusion without being in the depth prepass wears the occlusion of whatever stands behind
it — [the occluder rule](#the-occluder-rule). Behind this one is the entire skyline. It cannot go
into the prepass either, being translucent. It casts no shadow for a separate reason: the sun is
28.5° up, so a shadow thrown from 30 units of altitude lands 55 units from the aeroplane that threw
it, which reads as a dark blob crossing a street with nothing above it.

**The wingtip streamers are ribbons rolled to face the camera.** Two tapered quads trailing 6.5
units off each tip, alpha in a four-component vertex colour, the same recipe the skid marks and the
fade skirt use. A ribbon is invisible edge-on and a streamer lying in the wing plane is very nearly
edge-on to a camera 33° above the horizon — so each is rolled about its own long axis until its
*normal* points as close to `VIEW_DIR` as a ribbon fixed to that axis can. The camera never rotates,
so that angle is a constant per heading resolved once at launch, not a per-frame billboard.

> Rolling it to point the ribbon's **width** at the camera instead — the same expression with two
> terms swapped — leaves every formula self-consistent and the streamers edge-on, which renders as a
> faint dotted line and nothing else. The probe now reads the normal back off the built quads rather
> than recomputing it, because a check written from the same formula agrees with the bug.

The bob, the bank and the pitch are three channels off two sine waves at different rates: pitch is
not its own wave but the *climb rate*, so the nose comes up as the aeroplane rises. The propeller is
one bar rather than a cross — a Cessna has two blades, and two blades is 180° of symmetry, so at
13 rad/s it turns 12.4° a frame at 60fps and reads as rotation rather than strobing backwards. The
faint disc behind it is what makes it read as a propeller at all; a spinning bar on its own reads as
a bar being rotated.

Four draw calls while one is up — airframe, blade, prop disc, streamers — and none at all the rest
of the time. `?shot=13` stages one; see [testing.md](testing.md#screenshots).

### Clouds — `game/clouds.js`, `geometry/cloud.js`

**Off by default since 2026-12-30** (Tyler: "I think we can remove the geo 3d clouds from the map"): the sky past the
island is the fog of war's. `?clouds=classic` flies them, the ⚙️ panel's Clouds section comes with them, and the native
app still has them. The rest of this section is what they are with it on.

Low-poly cumulus drifting past the city on one wind. Scenery on the same terms as the flyover and
the flocks — nothing routes around them, nothing collides with them, nothing can be tapped — with
one rule of their own: **a cloud must never come over the map you drive on.** The camera is fixed
and looks down a 33° diagonal, so anything in the air is drawn over whatever ground is up-screen of
it, and a cloud over the middle of the map sits on the taxi.

So they ride the island's coastline, which is also where the sky is. At play zoom the island is
221 × 120 units on screen against a frame 104 tall: what the player ever sees of the sky is the
wedge between the map's edge and the corner of the frame, and **91% of it is within 30 units of that
edge**. A band pushed generously clear of the city is a band nobody ever sees.

They come **in** over that edge rather than standing off it — `OVERLAP`, 20 units of a cloud's
bounding box sunk below the island's silhouette. The box is a long way outside the drawn shape,
since the fade has dissolved the lower rim before the box ends, so 20 units of box is about 14 units
of visible veil: at the map's far corner that reaches the outer half of the ring road and stops.
The line it stops at is the one thing here that is not a preference — `INNER_KEEP_OUT`, the ground
out to the ring road's centreline, asserted in the probe. Note what that box is *not*: it is at
ground level, not skyline height, because at this camera the top of a tall tower on the ring road
projects to 55.8 against the island's outer edge at 60.2 — any veil over the coast at all is a veil
over the roofs behind it, and nothing is played on a roof.

#### Authored on the screen, solved in the world

"Over the city" is a fact about the picture, not about the world. A world-Y lift buys 0.838 of a
unit up the screen (`SCREEN_PER_WORLD_Y`) and nothing else — no parallax, no perspective, nothing
that moves when the player pans — so a cloud at altitude 60 over the middle of the map is *drawn* 50
units up-screen of it, on the far edge's skyline.

`RIGHT`, `VIEW_UP` and `VIEW_DIR` ([camera](#camera)) are an orthonormal basis, so a cloud is
authored as `(sx, sy)` on the frame and `worldAt()` sums the three axes to get the world position
back. The third coordinate — how far the cloud floats *towards* the camera — is invisible under an
orthographic projection, and is therefore where the altitude goes: `standoffFor()` solves for
whatever standoff puts the cloud at the altitude it wants to be flying at.

That axis is not free, though: **view-space depth is measured from the camera's target**, which
follows the taxi. A cloud drawn *below* the island has to be a long way towards the camera to be up
in the air at all — the island is 120 units tall on screen and getting under it costs 1.54 units of
standoff per unit of drop — and a cloud placed with the camera at the origin can be **behind the
camera** once the player drives to the far corner ([it happened](rendering-history.md#authored-on-the-screen-solved-in-the-world)).
`STANDOFF_MAX` leaves 60 units of depth in hand after the worst pan and the price is paid where nothing can see it:
a cloud that wanted to fly at 80 and is drawn low ends up at 46 instead.

#### They ride the outline, not a lane

A straight lane clears the city only if the *whole line* does, and the set of lines that do covers
exactly **half** the map's perimeter: every line that could reach the sky beside the two edges the
wind is not parallel to crosses the city on its way. History: [the straight-lane
build](rendering-history.md#they-ride-the-outline-not-a-lane), measured at 0.13 clouds in frame on a portrait phone.

So a cloud holds a fixed height **above the city's silhouette** and tracks it as it drifts across.
The silhouette is the convex hull of the keep-out's projected corners, split into an upper and a
lower chain (Andrew's monotone chain), evaluated as a smooth-min over the chain's infinite lines and
clamped past the map's shoulders so a cloud carries straight on past its side rather than following
the outline down to a point. Every cloud still travels the same way across the screen, which is what
the straight lane was bought for in the first place.

The keep-out is **two boxes** — the ground out to its fade skirt, and the built city standing on the
middle of it — because one box costs 17 units of sky: built as a single 20.5-tall box out to the
skirt it claims a skyline standing on the very edge of the island, where there is nothing but empty
asphalt, and pushes the whole band up-screen off ground 28 units further out than any building.

`tools/probe.mjs` asserts the lot over eight simulated minutes on each of four seeds: the deepest a
cloud's screen box comes in past the island's edge, that no cloud's box ever reaches the ground
inside the ring road, that none is ever behind the camera across twenty framings from portrait phone
to ultrawide panned into each corner, and that a cloud is in frame 66% of the time on the tightest
framing the game has.

#### The one unlit thing in the sky

The scene's key is warm over a warm hemisphere fill at both ends, and a white lump under it comes
back as a **sandstone boulder** — every upward face cream, every downward face the colour of the
sidewalk, and the cool underside the palette asks for multiplied out of existence. That lighting is
right for a city at golden hour and wrong for the only white object in the sky, and no base colour
undoes it: a warm key cannot be cancelled without going past white in the blue channel.

So the material is `unlitMaterial()` and the light is **baked into the vertices** in
`geometry/cloud.js`, off the same sun direction the scene uses, leaving the colour exactly as
authored: `cloudLit` white on top, `cloudShade` blue underneath, over an ambient floor of 0.88 so
the unlit side of a cloud stays one of the brightest things in the sky.

That floor leaves the shading a *scalar*, though, and a scalar can only make a white cloud a darker
white, which reads as a paper cut-out. `SUN_WARMTH` is the other
half of what a light does: the lit surface is lerped halfway toward `PALETTE.sun`'s own hue, scaled
so its brightest channel is 1 so it shifts the colour without dimming it. The lit face lands on
#F4EED9 against the underside's #A9C0DA. It has to be that strong because of where the sun is —
`LIGHT · VIEW_DIR` is 0.98, so the sun sits almost directly behind the camera and *nearly every face
the player can see is a lit one*. There is no warm side and cool side to be had; the warmth is a
cast over the whole drawn surface, and the cool comes from the vertical gradient underneath it.

#### Soft, out of hard geometry

Everything else in this game wants its facets — `flatShading` and a hard silhouette are the whole
look. A cloud is the exception, and it takes three things to get there, all of them baked at build
time and all of them possible only because **the camera never rotates**.

**Smooth normals.** The shading normal is the direction from the lobe's own centre to the vertex,
as an ellipsoid so the vertical squash is accounted for, rather than the triangle's winding. The
light then runs across each face instead of stepping at every edge. Nothing is welded and no
vertices are shared: the normal is computed, used and thrown away, because the material is unlit and
the shading it produces is already in the colour. The per-lobe jitter is half the tree canopies' —
every unit of it is a unit of disagreement between the shading and the shape, which is free on a
flat-shaded canopy and a mottle here.

**A fade at the edges**, in the alpha of a 4-component vertex colour — the same trick the island's
own [edge fade](#the-feathered-skirt--citygroundjs) uses, so it needs no shader. This is what actually
stops a cloud reading as low-poly: the silhouette is the one place a polygon can still be *seen* as
a polygon, and dissolving it costs nothing but the numbers.

The fade is measured across the lobe's **drawn disc** — `sin` of the angle off the view axis — and
not off `dot(normal, VIEW_DIR)` directly. That is the difference between a soft cloud and a cloud
with a slightly blurred edge: the dot product is `cos` of that angle, which stays near 1 across most
of a disc and then collapses, so fading on it spends the whole ramp in the last tenth of the radius,
about four pixels at play zoom, and still reads as an edge.

Two corrections come with it. The lobes are grown 28% (`EDGE_GAIN`), because a fade eats the outside
of every one of them and a cloud built to the size it should look comes out small and thin. And a
vertex buried in a *neighbouring* lobe has its alpha put back to 1 (`BURY`): the fade is a statement
about the outside of a cloud, and applied blindly it fades every lobe against its own neighbours —
each intersection curve draws an arc, because that is exactly where one lobe's surface is turning
away from the camera while the next one's is still solid, and the cloud comes back as a row of
overlapping discs.

**No depth write, and the lobes pre-sorted back to front.** Every lobe is translucent around its
edge, so one that stamped depth would punch a hole in whatever is drawn behind it — including the
rest of its own cloud. Blending them in depth order is what makes the overlaps read as one body, and
sorting per frame is what an engine normally has to do here: this camera never rotates, so the order
is a property of the model and is settled once, at build time. Per lobe is enough because a lobe is
convex — its own front faces cannot overlap each other on screen.

History: [the first soft build](rendering-history.md#the-one-unlit-thing-in-the-sky--soft-out-of-hard-geometry).

About 960 triangles a cloud and five in the sky, against 34k for the city.

What it gives up is the shading turning with the day. The *tint* still does: `cloudTint()` is a
function of the sky the same way `hazeColor()` is, and `game/daylight.js` drives it on every
keyframe change — the sky sampled halfway up, most of its chroma taken out, its lightness pulled up
a gamma curve. That curve is the trick: a cloud is brighter than the sky at every hour, so the parked
afternoon barely moves (it is already light) while midnight lands at 0.14 lightness against the sky's
0.04 — a shape you can still make out rather than a hole in the stars. Sampled halfway up rather than
at the zenith, unlike the haze, because a cloud at dusk is the one thing in the frame still catching
the sun.

#### The model

A row of jittered icosahedra sitting on a common base plane, merged into one geometry — the tree
canopy's construction at four times the size, laid along a line rather than clustered on a trunk.
Each lobe is squashed to 0.8 and its centre put at exactly that height, which lands every lobe's
underside on `y = 0` whatever its size: one flat base, the way a cartoon cloud is drawn, with the
top broken up by the lobes themselves.

**How many lobes is derived from the span, not drawn.** At four lobes over a 46-unit span the
spacing came out at 11.5 against a radius of 7.7 and the cloud arrived as a string of separate
balls; spacing them at 0.82 radii always closes, and closes hard enough that no single circle
carries the outline. Puffs ride the shoulders over the middle 60%, lifted by less than the lobe under
them is tall so they always break its surface.

The long axis lies down the wind, which is **+45°** and not −45°: the project's convention takes +X
to `(cos, 0, −sin)`, so `RIGHT` — world (1, 0, −1), the direction screen `sx` runs in — is a positive
quarter turn. The other sign aims the model down (1, 0, 1), the horizontal part of the *view*
direction: the cloud points straight into the screen, projects to nothing across the frame, and every
one of them came out as a lumpy potato standing on end. The probe checks each cloud is at least 1.3×
wider than tall on screen, which is the shape of that mistake.

**Five** up out of a pool of 28, drifting at 0.5-0.9 screen units a second. Both numbers are about
the frame rather than about the sky: a cloud has no scale of its own, so the eye reads its speed
against a frame that is 140 units wide on a desktop and 48 on a phone — much faster and a cloud
crosses a phone's frame in under half a minute and reads as scudding. Five puts about two in frame
at a time on a 16:9 desktop; twice that is a sky with weather all over it. History:
[what it shipped with](rendering-history.md#the-model). `?shot=24` frames the band against the
map's far corner; the ⚙️ panel has the four knobs that decide how it reads — how many, how far in
over the coast, how deep the band, how fast — plus one for the other reading of the brief, **Over the
city**, which puts that many of them across the map instead of round it. It is 0 by default: a cloud
over the play area hides the taxi, which is the whole reason for everything above.

### The park flock — `game/birds.js`, `geometry/bird.js`

Birds living in the city's parks. They walk about on the grass, pecking and pausing; something puts
them up; they climb out on a shared heading and fade into the distance; a while later they come back
in from somewhere else, descend onto a park — often a different one — and land. Scenery on the same
terms as the flyover: nothing routes around them, nothing collides with them, nothing can be tapped.

**A city runs two of them, in two different parks.** A city has between two and five green areas
big enough to hold a flock, and one flock meant the rest of them were lawns with nothing on them;
the second is what makes the map feel inhabited rather than the one park you happen to be near.
They are built on separate offsets of the run seed, so they lead separate lives — one is on the
grass while the other is halfway across the city — and each is handed an `avoid` callback naming
the greens the others are on. `pickArea` treats *keeping off another flock's lawn* as outranking
*getting a change of scene*, and that order is the whole of the function: half of all cities have
exactly two usable parks, so asking those two wants the other way round makes every return leg in
such a city land on the other flock's grass. The probe drives the pair for ten minutes and asserts
they never share, on the seed whose city has only the two.

**A few rooftops are roosts too.** `chooseRoosts` picks three flat decks (`createBuildings(...).decks`,
minus the helipad's) at least 4 × 4 with 40% of their interior clear of furniture, off the *city*
seed — which roofs the pigeons use is part of the map. They join the parks in `pickArea`'s pool, so
a flock coming back can land on one; the two flocks share the same roost objects so `avoid` keeps
them apart by identity, as it does for lawns. Three things change on a roof. The deck's furniture
footprint (recorded by `roofFurniture` as `keep`, without touching the city's rng) is padded by half
a bird and walked round like the court, and a spot drawn inside it is redrawn rather than pushed,
because a cramped deck can leave the push no edge that stays on the roof. The taxi cannot startle a
rooftop flock — it is a dozen storeys down, and a plan-distance range would launch a corner tower's
roost every lap of the block — so it leaves on its timer. And heights are measured off the area's
own ground (`groundOf`): the stand height, the shadow gate (`shadowCeiling`), and a departure's
climb, which is held at least 3 units above the deck since `ALT` is measured off the grass. The run
always *opens* in a park: the entrance grows every building out of the ground, and a flock settled
on a roof would hang over a hole while it did.

**The whole flock is three draw calls.** One `InstancedMesh` for the bodies and one per wing side,
however many birds there are. A wing beat is a rotation about the shoulder, and a rotation about a
fixed point in the body's own frame goes straight into the instance matrix — so articulating six to
ten birds costs no more than instancing six to ten static props would. Per-bird variety is an
`instanceColor` grey multiplier over the baked vertex colours, drawn once and shared by all three
meshes so a bird can't wear one shade on its body and another on each wing. All three set
`frustumCulled = false`, for the reason the ambient traffic has to: a moving `InstancedMesh` latches
its bounding sphere on the first frame it is culled and never recomputes it, and a flock that
crosses the map would latch a bubble around one park and vanish the moment it left.

**Each wing is its own geometry, not one mirrored by a negative scale.** A mirror flips the winding
on every triangle, and `flatShading` then lights the whole wing as if the sun were behind it. The
probe reads both wingtips back off the instance matrices the flock actually wrote and asserts they
rise together on an upstroke, because the two sign flips involved (flap about X, sweep about Y) are
the kind that leave every formula self-consistent and one wing beating the wrong way.

**The taxi coming past is what puts them up**, and that one thread is the only contact between the
flock and the game — it runs one way, so a run plays identically whether or not it ever happens.
Two numbers keep it from swamping the effect: a park sits one block off two streets, so the taxi is
within the 8-unit startle range several times a minute, and an 11-second settle after landing is
what makes a take-off *the answer to a car going past* rather than the flock's default state. They
leave away from the car. Failing a startle they go anyway on a 26–52 second timer, and stay away for
11–22.

**The fade is what ends a departure, not the altitude.** They climb at 2.8 units/s toward a 17–23
ceiling and are still climbing when the fade runs out over 25 units of travel, so the ceiling is a
cap they rarely reach. A return leg begins 62 units out — past the far end of the fade-in — so the
flock is already invisible when it is placed and the first thing the player can see is a smudge that
resolves into birds. It is `transparent` for both fades and therefore, like the aeroplane, not
`propMaterial()`: it would otherwise receive AO without being in the depth prepass and wear the
occlusion of the trees and towers behind it — [the occluder rule](#the-occluder-rule).

**The flock stamps the ghost mask** (`stampGhostMask` in `geometry/ghostoutline.js`, which the
aeroplane and the helicopter use too). Transparent but still writing depth, a bird between the
camera and the taxi reads to the ghost rim's reversed depth test as an occluder, and the rim traced a
bird-shaped stroke of yellow across the hull — most take-offs, since the taxi is what usually
launches the flock. Stamping the stencil where a flyer draws knocks the rim out under it instead.
Drawing the flyers after the ghost tiers would also have worked, at the cost of taking them out of
the depth buffer the rims read.

**Shadows are on only while the whole flock is on the deck.** The shadow pass ignores a material's
opacity, so a faded-out flock that kept casting would drag hard shadows across the city with nothing
visible above them — and the sun is 28.5° up, so a shadow from any real altitude lands two units
away per unit of height and reads as a smudge crossing a street with nothing over it. The gate is
0.9 units, which a bird clears about a fifth of a second into its leap.

Two things the camera decided. The pale patch is on the **head**, not the breast: on the chest,
correct for a pigeon, it is invisible from 33° up and every bird is a featureless dark pebble on the
grass. On the head it says both "this is an animal" and which way it is facing. And the folded wing
is swept 1.45 rad: a rigid panel can't fold at the wrist, so the only way out of the silhouette is
to lay it along the body — swept less, a standing bird has wing sticking out past its tail on both
sides and reads as one that has hurt itself. History: [the first bird](rendering-history.md#the-park-flock--gamebirdsjs-geometrybirdjs).

Scale is a deliberate lie, as it is for the riders. A pigeon beside a 4-unit car is a quarter of a
unit long — two pixels at play zoom, which is a speck of dirt on the lawn. This is 1.30 units nose
to tail on a 1.73 span, so a bird is about 10px at play zoom against a rider's 23. `BIRD_SCALE` is
the one number that sets it: the model's boxes are written as proportions and every offset and
exported measurement runs through it, so the bird grows without the shape moving.

**The size is doing work the palette can't.** Birds are the one thing in the game with no chroma at
all — a couple of pixels of moving colour is the description of a fare marker, and the way to
guarantee a take-off never reads as something the player has to act on is to give it nothing to
read. That leaves value as the only channel they have, and the lawn caps it: the grass is luma 134,
so a body much past 118 stops separating from the ground it stands on and is left telling itself
apart by hue. The bodies sit at 118 (much darker reads as gravel) with the head patch at 221,
and the visibility that couldn't be bought there was bought with the extra fifth of a unit instead.
`?shot=18` stages a take-off; `?shot=0` has both flocks at play zoom, which is the framing that
decides whether any of this worked.

### The duck pond — `city/pond.js`, `game/ducks.js`

One pond, in one park, with two or three birds sitting on it. They paddle from one end to the other,
sit a while, tip forward to dabble, and never leave — which is the whole difference between these
and the flock above. That one has a life; this is scenery that moves. Where the pond goes is
[in city.md](city.md#a-duck-pond); this is what it looks like.

**The water is drawn as a fan about its own centre**, not as a `ShapeGeometry` like every other flat
surface in the city, and the reason is the one vertex earcut would not give it: the middle. The open
water is `pondWater` and the rim `pondShallow`, 17 luma darker, so the pond has depth for the price
of a vertex colour — [a gradient across a flat-shaded triangle](#window-glass--citybuildingsjs)
costs nothing but the numbers. One flat blue read as a painted disc. The shore is the other half of
it: a ring of damp earth cut with the water as a hole in it, the same construction the walk round a
park uses, which is also what removes the seam — both rims come off one point list, so there is no
pair of outlines to disagree. Hand-wound geometry means the probe computes the normal *from the
winding* on every triangle of both pieces, the roadworks-ramp rule.

**The surface is the river's** (`patchPondWater`, `city/riverwater.js`): the same per-pixel
ripples, glint, caustics and absorption, over a bed that shelves radially off the lobed outline, and
the river's Fresnel lip running round the whole shore. Three things are the pond's own. The lip is
narrower (0.3 rather than 0.55), because at the river's width it was a third of the pond's radius.
It is also dimmer (0.18 of sky at the waterline rather than 0.55, its sheen 0.02 rather than 0.06):
at the river's strength it drew a pale blue outline brighter than the lawn and the shore round it.
And the open-water sky reflection is cut to 45%, because at full strength it lifted the middle of the
pond from luma 80 to 98, over the lawn round it, and the pond stopped reading as a hole in the green.
That puts the water in a mesh of its own (`pondWaterMesh`) outside the props merge. `?water=classic`
keeps the old flat fan; see [history](rendering-history.md#the-duck-pond--citypondjs-gameducksjs).

**Value, not hue, is what makes it read.** A mid blue near the lawn's luma 140 is the same trap the
bird bodies document, and worse, because a pond is a 45-pixel area rather than a moving speck. At 101
it is a hole in the lawn from across the map. The
hue is 216°, in the window between the courier cyan and the VIP purple, on the clearance rule the
blooms and the roadworks orange are held to.

**The ducks are the flock's own bird, unscaled**, floating with the waterline a third of the way up
the torso. The water is opaque, so everything below it is simply hidden — which is what takes the
legs out of the silhouette, and the legs are the part that says *standing*. That only holds while
the sightline out of a foot crosses the surface over the pond, and at 33° a submerged 0.31 needs
0.48 of water beyond it, so a duck is held a bird's half-length plus that off its own shoreline. It
is also why the pond has a floor on its size: shrinking the birds to fit was tried and reads as a
different animal standing two seconds away from the full-sized flock.

**More than half of them wear the pale morph**, against a fifth of a flock. Those morphs were
balanced against the lawn, where the base bird at luma 118 is the dark shape; on 101 of water it is
the same value as what it is sitting on. `birdTint` takes the pale share as an argument for that
reason — the ducks are the same birds under different light, not a second palette. It is also what a
municipal pond actually has on it.

Everything else is the flock's vocabulary at a quarter speed: one `InstancedMesh` with
`frustumCulled = false`, a Lambert that skips `propMaterial` for [the occluder rule](#the-occluder-rule),
a bob and a rock on one slow clock per bird, and the peck slowed and deepened into a dabble. They
are posed the instant they are built, so shot mode — which ticks once and freezes — has birds on the
water rather than a pond of default poses. `?shot=25` is the pond close up and `?shot=26` the same
water at play zoom, which is the framing that decides whether it is a landmark or a smudge.

### Boat wake — `game/wake.js`

One `InstancedMesh` of flattened motes lying on the water, shared by every hull on the river — the
[dust](#dust--gamedustjs) recipe with a wake's tuning. Unlit through `unlitMaterial`, so foam reads
the same at noon and at dusk and takes no haze; `depthWrite: false` at `renderOrder = -1`, so it
sorts after the water at -2 and lies over it without fighting; per-mote alpha in the same three-line
`aAlpha` patch, because `instanceColor` is RGB only.

**Foam is left behind.** A shape welded to the stern travels *with* the boat, at exactly hull speed,
which contradicts the one thing a wake exists to say ([the triangle this
replaced](rendering-history.md#boat-wake--gamewakejs) did that). Every mote is spawned into the world and then stays where the
water is, so what the eye reads is the hull pulling away from its own trail, and a wake that is
still lying there a couple of seconds after the boat has gone.

**Three parts, and the middle one is the shape.** Two arms opening astern, a churn boiling out of
the stern between them, and a tail that comes apart rather than ending on a line drawn across open
water. The arms open at `KELVIN` = `tan(19.47°)` = 0.354 of the boat's **own speed**, which is the
Kelvin half-angle a displacement hull actually makes at any speed — so the tug and the barge throw
the same shape at different lengths, which is what makes the barge read as heavy rather than as a
tug with a slow wake. They start at `ARM_OFF` 1.0 off the centreline, just inboard of the hull's own
`BEAM / 2` = 1.1: at 0.85 the pair was 1.7 apart against motes growing to 1.05 and closed into a
single column before it had opened, and the V went missing at every framing.

Emission is keyed to **distance travelled** — a spawn every `SPAWN_STEP` = 0.5 units, with a churn
mote on every other one — which is what makes a boat holding station lay nothing, and is the
[river doc's](river.md#fading-in-and-the-wake) point rather than this one's. What belongs here is
what it costs: 2.5 motes per 0.5 units is 41 alive behind a tug and 31 behind a barge, and with the
five barges the spawner's `BARGE_WAIT` floor can actually put on 176 units of river at once that is
196 against a pool of **256**. The probe measures the peak over a five-minute soak (166 on the seed
it runs) and fails if it reaches the ceiling, for the reason the dust pool has twice been grown: a
lapped ring buffer recycles a mote out from under a wake that is still on screen, and what that
looks like is a bite out of the middle of a trail rather than an error.

`HEAD_ALPHA` is 0.36 because **motes overlap**: astern of the boil an arm mote has grown to 1.05
against a 0.5 spacing, so two or three cover any given patch and a pair alone stacks to 0.59. Much
higher and the river has a solid white stripe down the middle of it.

Each mote's whole state is evaluated from its **age** rather than integrated frame to frame, which
is unusual for this project and is there to buy one thing: shot mode ticks the world once and
freezes, so a pool that fills over two seconds of travel is photographed empty. With a closed form,
`prime` lays a finished trail in a single call by spawning each mote already the age it would have
been — the same wake the running game makes, not a posed one — and ends on `update(0)` so the
matrices are actually written. Without that last line every mote is at the scale 0 the pool was
built with: a wake laid down correctly and photographed invisible.

### The rooftop helicopter — `game/chopper.js`, `geometry/helicopter.js`

A helicopter that visits the city's helipad every couple of minutes: in over the skyline on a curve,
banking through the turn onto final, a hover over the circle, down into its own dust, a few seconds
sitting with the rotor idling, and then up and away the way it came. Scenery on the same terms as
the aeroplane and the flocks — nothing routes it, nothing collides with it, nothing can be tapped —
and about half a minute door to door against the plane's six seconds, which is why the gaps between
visits are 95–165 seconds rather than 45–90.

**Every city gets exactly one helipad, and that is this vignette's doing** (a per-roof coin flip
left most cities without one — [history](rendering-history.md#the-rooftop-helicopter--gamechopperjs-geometryhelicopterjs)).
`choosePad` in `city/buildings.js` picks the roof after every deck in the city
is known, which is the same shape as the courtyard's "exactly one a city": a rate that has to be
exactly one cannot be decided lot by lot. The hard requirement is *width* rather than height — the
tallest masses are the ones that have set back twice, so the widest deck over 8.5 units is typically
3 to 5 across and demanding 4.2 of it left two thirds of cities with no candidate. Decks 2.9 and
wider qualify, the tall ones are preferred, and the roomier half of those is drawn from at random.

The chosen deck's roof furniture is **spliced back out** of the geometry list before the circle goes
down. A plant room in the middle of a landing pad is the one thing a roof like that cannot have, and
building the furniture and then dropping it costs one roof's worth of boxes a city — which is the
price of taking the decision *after* every deck exists rather than as a roll before the next tower
is built. The probe checks the circle is clear by reading vertices back out of the built mesh.

**The transit is level and the descent is vertical, and that is a clearance rule rather than a
style.** The machine cruises at 22 units: above `SKYLINE_CEILING` (20.5), which nothing on a roof
may reach, and below the aeroplane's belly at its lowest (24.9) once the 1.35 to the top of the
rotor is counted. That is the only altitude in the city which is safe by construction: the pad is on
a tall roof but never the tallest, and the block next door is one street away, so a glide slope onto
it can fly through a neighbouring tower. So it arrives over the circle at cruise, comes
down the hole at 5 units/s easing to 1.6 for the last four, and on the way out climbs vertically all
the way back to 22 before a single unit of forward travel. `tools/probe.mjs` re-runs that sweep on
every check.

**The bank has to be spent over the city, not on the way to it.** A leg enters 34 units to one side
of the final approach line and steers at an aim point that slides onto the pad between 52 and 14
units out, so it flies a base leg, banks through the turn onto final and rolls level lined up — a
real approach, and one whose lean lands where a camera can see it. Pure pursuit from an offset
heading would do the turn too early — it converges fastest when the bearing moves fastest, which is
when the target is *near* — and spend it off the edge of the map.

**Bank is scaled by speed, and that one term is what keeps the attitude honest.** A helicopter turns
by tipping its rotor disc — the disc is the wing — and a *stationary* one turns on its pedals
instead, so the lean is `turn rate × gain`, clamped at 29°, times how fast it is going. It earns its
place on the way out: the departure turns hardest in the second it spends going nowhere, and without
the term it rolled 29° over a hover, which is the single thing that would give the whole model away.
It also lets the departure be one manoeuvre instead of two. The pedal turn on the climb stops 72°
short of the departure heading and holds there; the rest is flown, banked, as the machine
accelerates, so it leaves on a sweeping turn rather than pivoting on the spot and then setting off
in a straight line.

**And nothing in the flight model is unsteady, so the pose adds a wobble.** The transit is a
straight line at a fixed height and the hover is a lerp onto a point — between the turn onto final
and the touchdown the machine held a perfectly rigid attitude for several seconds and read as a
model being slid along a wire. Two sines per channel at rates that don't share a period, on roll,
pitch **and yaw** (a helicopter in the cruise sits slightly crabbed and hunts about it), faded in
over the first 1.6 units off the deck so a parked one is dead still. It is applied at pose time
only: the attitude jitters, the flight path does not, and the probe asserts both halves — never
rigid in the air, never twitching on the skids.

Two smaller things the roof decides. The approach lines up with the deck's **long axis**, because
these roofs are 3 to 8 units wide and the machine is nearly 7 long — arriving across one leaves the
tail hanging over the parapet — and the settle pedal-turns onto that line before touching down,
since the last fourteen units are flown straight at the pad from wherever the base leg left it. And
it parks its **skids** on the H rather than its origin: the model's centre is 0.575 forward of the
middle of its skids, so putting the origin on the circle sits the machine back on its tail with its
toes over the far edge.

**The rotor wash is the dust pool, eleven storeys up.** `game/dust.js` grew a `y` for it — every
other caller comes off the road, and a puff spawned at the road's own height would go up on a street
under the machine making it. It starts at 3.6 units above the deck rather than on touchdown, since
ground effect is what a helicopter kicks up on the way *down*, and it is metered through a
fractional debt rather than rolled per frame so the rate is per second and not per display refresh.
Two heavier bursts bracket the visit, one as the skids take the weight and one as they leave it.
The puff size took a rendered close-up to settle: at 0.42 power they were under a unit across, and a
dozen hard little lit icosahedra ringing the pad read as gravel scattered on the roof. Dust has to
be bigger than the thing kicking it up.

**The discs are much fainter than the propeller's**, and the reason is the angle. A prop disc is
edge-on to this camera; a main rotor is flat-on, so the same alpha covers eighty times the pixels —
a 5.4-unit disc under a camera 33° up projects an ellipse the size of the roof, and at the plane's
0.11 it read as a grey lens laid over the block behind it. Their strength also tracks the rotor's
own rate, so the blur fades as the machine spools down to idle on the deck and comes back before it
lifts: an idling rotor whose blades you can count still wearing a full-strength disc is the single
thing that makes a parked helicopter look like a decal.

**The paint is chosen against the deck, not against the sky.** Half of a visit is spent parked on
`roof`/`rooftop`, so a dark machine reads as a smudge on the deck. Near-white with a warm cast is 6.03
and 4.39 contrast against those two greys, and the warmth is what keeps it off the cold grey everything else on
a roof is made of. The two aircraft separate by paint instead: the plane's single red cheatline
against this one's **orange-over-gold** pair, in the same 0.17 of flank the one band had, repeated
on the fin cap. A pair rather than a single band because a lone stripe on a white body reads as a
stray line — an edge of its own between two saturated bands is what reads as paint at 40 pixels.
And the outboard sixth of each rotor blade is **red**, which a real machine wears for the reason
this one needs it: a dark bar over a near-white fuselage loses its ends exactly when it swings over
them, and a mark that stays visible all the way round is what makes the blade read as *turning*
rather than as a line drawn across the roof.

**Shadows are on only near the deck.** Same argument as the flock's: the sun is 28.5° up, so a
shadow from transit altitude lands 40 units from the machine that threw it. Close in, the surface
catching it *is* the roof it is landing on, and the shadow sliding onto the pad is the best cue in
the vignette for how far off the deck it still is. The beacon on the fin blinks 0.2s in every 1.4
off the visit's own clock, so a frozen shot renders the same state every time — and it is
`MeshBasicMaterial`, since a lamp lit by a light source is not a lamp.

Scale is the aeroplane's lie again. True to size a Jet Ranger would be a 9-unit rotor over a 12-unit
machine, which is wider than the roof it lands on. At 5.4 across the rotor it overhangs the circle a
little, which is what a helicopter on a city pad actually looks like. `?shot=20` puts it on the pad
in its own dust and `?shot=21` catches the turn onto final at play zoom — the two halves of the same
question the flyover's shot asks.

### Route band — `game/routeline.js`

A band of paint down the **lane the taxi will drive**, from just ahead of the car to its
destination: lane width (0.85 of it), the taxi's yellow at 0.38 alpha. Shown only while the taxi
has a pending target — the route is a property of the *selection*, not of the world. Once planned
it does **not** re-path as the taxi drives; a line that keeps changing under you is unreadable.

It is on the **lane**, not the centreline, because a route between the two lanes never says which
side of the road the taxi is on — the one thing a driving line is for. And nothing in its shape is
measured from the car's position, because a corner that re-shapes as the taxi closes on it is the
squirm the band exists to remove. History: [the hairline and the selection pool it
replaced](rendering-history.md#route-band--gameroutelinejs).

`routePath(car, route)` walks the same lane centrelines and the same junction Béziers the car
itself drives — `entryPoint` → `turnControl` → `exitPoint` from `city/grid.js`, and for a car
already mid-junction it picks its own arc up at `car.turnT`. **Nothing ahead of the car depends on
where the car is**, so the band only ever gets shorter from behind. `tools/probe.mjs` asserts
exactly that: every point of every later path still lies on the path drawn when the route was
planned, measured at a max drift of **0.021 units** over 2,175 frames of a cross-town route — and
that drift is bezier re-sampling, not motion.

The start point is the **lane** position rather than `car.x/car.z`: the taxi weaves inside its lane
in Loco Mode, and the band belongs to the lane, not to that manoeuvre.

**Width is 0.85 of a lane, not a full one,** which reads as *in* the lane rather than *instead of*
it.

**The inside of a right turn has its fold cut out.** The turn is the car's quadratic, not a circle,
and it is tightest at its apex at `L/√2` — 1.59 on a side street, against a band half-width of 1.91
(2.49 with a finger on it). So the inside edge loops back over itself at every right turn, and the
band is additive, so the loop painted twice: a speckled seam down the corner that was reported as
z-fighting. Narrowing the band to clear it would have cost most of its width, so `cutLoops`
(game/routeline.js) moves every point inside the loop onto the spot where the edge crosses itself,
which is the edge a stroke of paint that wide would really leave. `tools/zfight.mjs` drives every
legal turn in six cities at both widths and fails on any area of the band painted twice.

**The head end holds off, then fades in; the tail just fades.** A hard end at the taxi reads as a
second object butted against the car; a hard end at the destination reads as a wall across the
road. But a fade alone still starts *under* the car, and paint emerging from under the bumper reads
as something the taxi is dragging rather than something it is about to drive over — so nothing is
drawn for the first `HEAD_GAP` = 4 units, then it fades up over 6. The taxi's nose is
`(CAR_LEN / 2) * TAXI_SCALE` ≈ 1.85 units ahead of the point the path measures from, so that leaves
a clear couple of units of bare road in front of the car. Tail fade is 10 — half a block.

On a hop shorter than the gap and the two fades together (one block is 20 units, they total 20)
all three scale down in proportion, rather than overlapping into a band that never reaches full
opacity anywhere — or one the gap swallows whole.

The fade is a **`ShaderMaterial` with a distance-along-the-path attribute**, evaluated per fragment.
Per-vertex alpha would mean re-tessellating the path at both fade boundaries every frame (and, as
with `instanceColor`, a 4-component colour attribute takes a different code path); one float per
vertex interpolates the length of a 20-unit straight for free. The fragment shader has to
`#include <colorspace_fragment>` by hand — a `ShaderMaterial` gets none of the built-in chunks, and
without it the yellow renders linear and lands visibly darker than every `MeshBasicMaterial` marker
beside it. It runs *before* the premultiply below, because premultiplied colour is not in a colour
space any more and converting it is wrong by however much alpha isn't 1.

**Blend mode is switchable** — `additive` (the default), `normal`, `screen`, `multiply` — from the
⚙️ panel live, or pinned for a screenshot with `?blend=<name>`. The road is dark, and a flat
`normal` wash over it flattens the markings, crosswalks and kerbs the band crosses; the other three
let what is underneath come through to different degrees, `additive` by brightening rather than
covering. Which one is right is a judgement call about the whole frame, which is why it is a
control rather than a constant.

The shader writes **premultiplied** colour so `additive` and `screen` are alpha-weighted rather
than blowing out at full strength. `multiply` is the exception and shapes its own output —
`mix(white, colour, alpha)` against a `dst * src` blend — because premultiplied black at low alpha
would paint a hole rather than tint the road.

Unlike the fare rings the band is **depth-tested**, at y = 0.03: above the road paint (0.02), below
the cars (0.04), and so *under* passing traffic: at lane width a band drawn over the cars would
paint yellow across every car it passes.

The band still offsets each *point* along its mitre rather than offsetting each segment
independently. Independent segments leave a wedge of bare road on the outside of every join —
invisible when the corner *was* the notch, obvious across a ten-step arc.

### The taxi's roof — `geometry/taxi.js`

The cabin is a band of dark windows under a **yellow roof** (`taxiBody`, painted), not one glass
box. The camera looks down on the car, so the roof is most of what it sees: as an all-glass cabin
the empty taxi read from above as dark glass and an unlit sign with yellow trim, and got lost in a
busy frame. The glass runs from the body's top to `ROOF_BASE` (1.62) and the roof from there to the
cabin's old top (1.75), overhanging the glass by 0.03 each way so it reads as a lid; the roof sign
and the broken windscreen's plates follow the screen's foot. The taxi's cabin front stands
`CABIN_GROW` (0.25) ahead of the ambient cars' (x = 0.65), so the cab reads longer and the
screen's foot lands just behind the front axle (x = 1.02); the tail stays put, and the chequer
runs on the bonnet and roof move to match. The depot's sign is built from the
same parts, so it wears the roof too. `?taxiroof=classic` puts the glass box back.

The nose carries a small **grill**: a dark recess (`carGlass`) with three chrome bars (`bumperChrome`)
across it, 0.7 wide and kept to the middle so the headlights and indicators (centres 0.66 off the
centreline, inner edge ~0.53) keep the corners. It stands 0.03 proud of the nose face, the bars
0.015 further, so neither lies flush with it.

A **chrome divider** (`bumperChrome`, `FINISH.METAL`) stands on each flank at x = -0.27, splitting
the side glass into front and back windows. It is a 0.09 × 0.04 box running from the glass's foot
(1.15) up to `ROOF_BASE`, so it reads as a pillar rather than a stripe, and it sits 0.012 proud of
the glass at `CAR_W * 0.43` so it never shares its plane.

Still open: in low sun the bonnet and boot come out pale silver, because the paint's sky reflection
washes the yellow out of every face that points up — which costs the car more of its yellow from
above than the glass ever did.

### Wing mirrors — `geometry/mirrors.js`

Every car, the taxi and the box trucks wear a wing mirror each side: a housing in the body's paint
on a short stalk off the foot of the A-pillar, with a dark glass face on its back, the housing
swept 25° about the vertical so its outer end rakes toward the tail (`MIRROR_SWEEP`; square to the
flank it read as a peg sticking out of the door). They are sized
for the camera rather than for a real car, standing 0.28 clear of the flank (~2.2px at play zoom on a
fleet car, ~2.6 on the taxi), because a true-scale mirror is a pixel and a half and flickers as the
car turns. The fleet's and the trucks' are merged into the shared body geometry and baked white for
the instance tint. The taxi's are a mesh each, and a hit that lands on the flank rather than an end
snaps that side's off with a few sparks (`game/taxidamage.js`); a repair puts it back.
`?mirrors=classic` takes them off everything.

### The taxi's chequer — `geometry/taxi.js`

The chequer lives on the bonnet, the roof and the boot lid; **the flanks are plain yellow**. The side
band (one row of six cells, `CAR_LEN * 0.82` long, alternating `taxiTrim` and `taxiSign`) was taken
off by request, and `geometry/taxi.js` keeps a comment where it was. Its zoom reasoning still
governs the deck strip: at play zoom a cell wants ~4px to read as *chequer*, and finer pitches alias
into a flicker as the car turns.

**The bonnet, roof and boot lid carry a second chequer: a strip two cells wide down their middle**, four
rows on the bonnet, four on the roof and two on the boot, in the same two colours, one stripe over the
whole car. The roof run starts 0.2 in from its front edge (the flat top runs -0.78 to 0.23: the front
edge leans back 0.45 over the rake and the back edge forward 0.3 over `BACK_RAKE`, the rear window's
opposite lean, 0.5 per unit of height against the screen's 0.75) and works back, at the roof's own height. These cells are square (0.24, `DECK_CELL`) so the strip still reads as chequer from any
heading, each run is whole rows so none is cut short at a bumper, and the plates sit `DECK_LIFT`
(0.012) over the body's top plane so they never share it.

**Both colours are painted.** Letting the light cells fall through to the body makes a
yellow-and-black strip, which is a hazard stripe, not a taxi. The white is the roof sign's own off-white rather than a new entry, so the livery keeps the
car to two colours.

The white cells clip under the accept flourish's 0.32 emissive lift, and that is fine — the roof sign
is the same off-white and has always taken the same lift. The *dark* cells have the whole of the lift
to climb, so the chequer stays legible as chequer while the car is lit.

History: [the app icon's chequer](rendering-history.md#the-taxis-chequer--geometrytaxijs).

### Taxi ghost outline — `geometry/ghostoutline.js`

The taxi's silhouette, traced as a yellow rim (`taxiGhost` in the palette) drawn **only on pixels
where the taxi is hidden** behind other geometry — so the player can always see where their car
is, and a half-hidden car gets exactly a half outline. The pin's inverted hull turned inside out,
in two passes, both hung as children of every opaque part of the car — shell, roof sign and both
steered wheels — so they inherit steering, bounce and roll for free:

1. **A mask pass** re-draws the taxi's own geometry with `colorWrite: false` and no depth test,
   stamping the car's full screen footprint into the **stencil buffer**. This is what keeps the
   interior hollow — a traced outline rather than a filled ghost.
2. **A rim pass** draws the geometry inflated by 0.3 units (≈2.7px at play zoom), back faces
   only, with `depthFunc: GreaterDepth` — the reverse of the usual test, so a fragment renders
   only where something already in the depth buffer sits *in front of* it — plus a stencil test
   of "not the mask", so the rim never paints over the car's own visible pixels.

Where the taxi is visible the reversed test fails everywhere and the whole thing costs nothing;
where a tower covers part of the car, exactly those rim fragments pass. No render targets and no
post pass, but three things it cannot live without, all asserted headlessly in `tools/probe.mjs`:

- **The renderer must be created with `stencil: true`** — three defaults it *off* since r163, and
  without the buffer the stencil test silently passes everywhere and the outline fills in solid.
- **The hull must not inflate downward.** Scaled uniformly it dipped below the road, the road
  became an "occluder", and a fully visible taxi wore a permanent yellow smear at its bumper —
  so the hull's underside is clamped just above the car's own base.
- **Every opaque part of the car must be in the mask.** The rim's rule is "draw where something
  sits in front of the hull", and a taxi part missing from the mask *is* something in front of
  the hull. The steered front wheels are separate meshes, outside the merged shell, and have to be
  added by hand ([the streak when they weren't](rendering-history.md#taxi-ghost-outline--geometryghostoutlinejs)).
- **Anything that is not a tower but stands in front of the car stamps the mask too**
  (`stampGhostMask`). The birds, the aeroplane, the helicopter and every person (`createPerson`:
  riders at the door, the cabbie thrown through the windscreen) write the mask ref where they
  draw, so the rim leaves a gap under them rather than tracing their silhouette in yellow.

Both passes are flagged `transparent` purely to land in the transparent queue, which draws after
every opaque object — the depth buffer has to be complete before the mask stamps. `addGhostOutline`
is per-mesh and reusable (the police cruiser could wear one as-is); the ambient traffic is
instanced and takes the variant below, which shares this file's geometry inflation and both of its
material recipes so the two paths cannot drift apart.

### Nearby-traffic ghost outlines — `game/carghosts.js`

The same outline, worn by the handful of ambient vehicles nearest the taxi. It exists because
`sim/collisions.js` only charges a contact while boosting: the one moment a car hidden behind a tower is a
crash rather than a surprise is the one moment the player cannot see it. The taxi's outline says
where the player is; this says what they are about to drive into. It lives in `game/` rather than
`sim/` because it is a readout of a player-layer concept — the boost — and because `main.js` is the
only place allowed to know about both.

It runs whether or not the taxi is currently boosting, and deliberately so: gating it on
`taxi.boost` would only ever confirm a decision already made, since the collision test it is
warning about only starts charging once the button is down. Showing it beforehand is what lets the player spot
the hidden car and choose *not* to press the button — see `update()`'s `want` in `carghosts.js`,
which only drops to 0 once the taxi is `crashed`.

Each ghost wears **its own vehicle's paint** rather than the taxi's yellow (`carBodyGhost`,
index-aligned with `carBody`). Seven instanced meshes across two pools, and none of them drawing
once the run ends in a crash.

**Two pools, because a box truck is not a car.** A truck lives in its own instance space
([why](traffic.md#box-trucks)), so `car.instanceIndex` addresses a car in `mesh` and a truck in
`truckMesh`, and a truck is the vehicle that most needs outlining: the biggest thing on the road, the
obstacle that most fills a lane, and at `TRUCK_SPEED` the one most likely to still be sitting in the
junction the taxi is arriving at. `createPool` builds one pool per
vehicle class — a mask per opaque instanced mesh the class draws (car: body + steered wheels; truck:
cab + cargo box + steered wheels) plus one rim — and selection runs across both arrays into one
shared cap.

Two things a truck's rim has to answer that a car's did not:

- **One hull for the vehicle, merged before inflation.** The cab and the cargo box are two meshes,
  so two hulls is the obvious build and it is wrong twice over. The rim blends, so wherever two
  hulls overlap the fragment is drawn twice and comes out at 0.86 instead of `GHOST_OPACITY`'s 0.62
  — and inflating the two separately drives them 0.7 units into each other at the chassis line: a
  doubled band down the flank from y 1.65 to 2.95, about 10px at play zoom, which reads as a lit
  stripe rather than an outline. Merged first, chassis and box still only *touch* at y 1.5 (one
  affine scale preserves that), so the whole truck traces at one opacity.
- **The merge costs the cab roof some rim.** `inflatedGeometry` scales about the bounding box, so
  each offset is proportional to the part's distance from the centre and only the outer silhouette
  gets the full 0.35. Measured on the hull it builds: nose +0.35, tail +0.35 off the chassis, box
  roof +0.35, flank +0.35 — but the **cab roof only +0.17**, ≈1.3px against 2.7px, since it sits
  well inside a bounding box the box roof defines. That is the one soft edge, it faces the cargo box
  rather than open sky, and a truck's silhouette is legible from the box alone.

Four things here that the taxi's own outline never had to answer:

- **Four render-order tiers, not two.** The stencil buffer is never cleared mid-frame, so a mask
  stamped earlier still hollows a rim resolved later, and the order decides who may take a bite out
  of whom: taxi masks (9990) → taxi rim (9991) → traffic masks (9992) → traffic rims (9993). A car
  sliding past the taxi is hollowed by the taxi, because it really is behind it; the player's own
  outline can never be eaten by traffic. Squeezed into two tiers, a near miss would punch a hole in
  the player's ghost on exactly the frame they need it — and with a 33° camera, a near miss is the
  *only* time two cars at road level overlap on screen at all.
- **One shared stencil ref, deliberately.** Within a tier, one traced car's mask is what stops
  another's rim painting across its visible bodywork. Per-car refs are only recoverable with
  per-bit stencil masks, and stencil state is per-material — so that would mean one draw call per
  ghost, which is the whole thing instancing is here to avoid.
- **The rim is body-only, the mask is not.** The wheel *masks* are mandatory for the reason above:
  a part left out of the mask is an occluder of the rim behind it — which is also why a truck's
  cargo box carries a mask of its own, or the cab's rim would resolve straight across it. A wheel
  *rim* is not — a front
  wheel reaches x 1.66 against the body hull's 2.0, so it is inside the body's outline everywhere
  but a ~0.4-unit sliver under the valance, about 3px at play zoom against a rim that is 2.3px wide.
  The taxi wears wheel rims because its outline is a find-my-car signal that has to be complete;
  this one is a don't-hit-that signal, and the body box is the whole message.
- **Off means gone, not transparent.** A mask writes no colour at all, so fading its rim to zero
  leaves it stamping the stencil every frame regardless. The pool drops its instance counts to zero
  instead, which is also what makes it free for the majority of a run.

Rim thickness is 0.35 against the taxi's 0.3, both before `CAR_SCALE`: the traces are 2.9px and 2.5px
at play zoom, from when the taxi alone was scaled and the two matched. A truck takes the same 0.35
rather than a rim scaled to the vehicle — the line is a signal to the player, and a signal reads at
one weight.

Selection is a plain radius — `GHOST_RADIUS = 46`, reaching past the junction the taxi is committed
to and covering the one after it, measured from vehicle centre for both classes.

**The radius is a time written down as a distance.** The figure that matters is the *fully lit*
one, `GHOST_RADIUS - FADE_BAND` = 40 — a ghost inside the 6-unit fade band is nearly transparent,
which is not a warning — and that is 1.81s at the boost cruise of 22.1 u/s. `tools/probe.mjs` asserts
it in seconds rather than as a bare number, against a 1.8s floor, so when the speed it warns against
moves, the check fails and the radius has to move with it. Measured over 150 headless boost crashes
(taking the vehicle the taxi went on to hit and resolving occlusion against the city's own building
and tree geometry), a radius that gives only ~1.3s of warning leaves a quarter of the hidden crash
partners with no outline at all 1.5s before impact; at 42 that was 0 of 17.

A wider radius does not turn the skyline into a wireframe. A rim only rasterises where something in
the depth buffer sits *in front of* it, so a vehicle standing in the open costs fill and paints
**nothing** — what the player sees is only the hidden ones, measured at 0.77 a frame at a radius of
30 against 1.28 at 42: half an extra outline on screen, for two thirds more warning.

`MAX_GHOSTS = 18` sits deliberately *above* the 6.1 vehicles the radius holds on average, so the cap
is a rail against a queue at a red rather than the real filter: eviction drops the *farthest*
vehicle, and farthest is not safest — the car two junctions out is the whole point of the horizon.
Swept over 24 city seeds × 60s of boosting (86,400 frames), the count in range peaks at 16 and a cap
of 16 binds on 0.00% of frames, so 18 clears it with two spare. Raising the radius from 42 to 46 did
not move that peak: the city holds 22 vehicles at the top of the density ramp, strung along roads,
so the taxi's neighbourhood saturates well below what the area implies. History: [30 → 42 → 46, and
the caps 8 → 12 → 18](rendering-history.md#nearby-traffic-ghost-outlines--gamecarghostsjs).

**The horizon has a ceiling: `SPAWN_CLEARANCE`.** A mid-run arrival appears at least 50 units from
the taxi ([why](traffic.md)), so 46 sits under it with 4 units to spare — the next raise needs the
clearance to move first.
If the radius ever reached the clearance, a car would materialise *already wearing an outline*: a
ghost blinking into existence beside the taxi with no vehicle having driven into view, which is
indistinguishable from the bug this module exists to prevent. `tools/probe.mjs` asserts the two stay
apart. Measured over 40 runs: no spawn lands inside the radius, the nearest 52.6 units out.

What the clearance does *not* buy is a car you saw arrive. About a quarter of spawn points are
hidden behind a building at the moment they are used, and the nearest measured arrival was inside
the ghost radius 0.7s later. No warning horizon can cover a vehicle that did not exist a second
ago — that is a property of growing the traffic mid-run, not of the outlines.

**The cap is shared across the two pools; the pools are not.** What the cap bounds is how much of
the frame this may paint, which is a fact about the player's screen and not about which buffer a
vehicle is drawn from — so one nearest-N list feeds both. Each pool is nevertheless sized for the
full cap, since three trucks and five cars in range is legal at `TRUCK_CHANCE` and a pool that ran
out of slots would drop the nearest vehicle on a technicality. The spare slots cost a matrix each
and draw nothing.

Nothing in the module recomputes a transform. `traffic.update()` has composed every ambient matrix
by the time it runs, so it reads those matrices straight back out — the same read-back `wreckShell`
does — which is what keeps the bob, corner lean, pitch rock, wheelie, Loco weave and panic wobble
exactly in step with the car being traced. It is called last in the frame, after `collisions.update()`,
for two reasons: a frame's lag is 0.31 units ≈ 2.4px of rim sliding off its own car at boost speed,
and a car wrecked on this frame must not wear a ghost over its own fireball.

### Special-vehicle ghost outlines — `outlineVehicle` in `geometry/ghostoutline.js`

Every vehicle drawn as ordinary meshes rather than an instance (a `skin` in `sim/traffic.js`: the
street racer, the patrol cruiser, the fire engine, the garbage truck, the robo-taxis) wears the
taxi's per-mesh outline instead of a pool slot. The pool above reads instances, and these have
none (a guest never had one, and the cruiser's is collapsed under it), so until each was given its
own outline it went behind a building and vanished.

`outlineVehicle(root, { rims, tint })` puts a hull on the parts listed (body, wheels, and anything
that swings out past the body: the engine's ladder, the garbage truck's lid) and a mask on every
other opaque, depth-writing mesh it finds by walking the group, so a part added later cannot be
left out of the stencil. Each wears its own paint lifted by the `carBodyGhost` rule
(`racerGhost`, `policeGhost`, `fireTruckGhost`, `garbageGhost`, `roboGhost`).

They follow the street traffic's rules: `carghosts.js` sets each one's strength every frame from
the same envelope, `GHOST_RADIUS` and fade band, and off means hidden, mask included. They are
outside `MAX_GHOSTS`, since a skin costs no pool slot. The racer follows the same rules: an
`always`-on racer outline was tried and dropped (Tyler: it "should behave like all others"). Wreck copies have their outlines stripped
(`stripGhostOutlines`), so a wreck doesn't keep tracing itself.

### The pie — `geometry/diamond.js`

The marker a waiting rider floats: a **pie**, a thick disc, bouncing, in a thin black outline, cut into
eight slices, two per urgency level, the whole pie in the one [urgency](gameplay.md#urgency-is-one-scale)
colour of the level the fare is at. The clock eats it clockwise from twelve o'clock, so each pair
of slices that goes is a quarter of the clock, and the colour steps (with the kick) at that moment.
What is left is solid and one even shade; eaten slices stay as a flat black tint at 30%
(`PIE_EATEN_ALPHA`), not the pale glass of the hue the other vessels empty into: without an outline,
pale glass vanished into the road at play zoom and a half-eaten pie read as a semicircle. A fresh pie already has a sixteenth missing at twelve o'clock (`PIE_STARTER_SLIVER`), so it reads as a timer before anything has drained. After that the clock takes a **whole slice at a time**, so the cut always lands on a
slice's own radial wall, and a drained pie shows that wall as a solid edge of thickness where the
missing slices were. Every wall is drawn before every cap (`pieWedgeOf` maps faces back to slices
for the probe): the wall sits behind an eaten slice's glass face, and drawn after it the wall
failed the depth test and the cut came out flat. An eaten slice's walls are discarded rather than
drawn as glass, or they would stand in it as spokes. The walls on the vertical cut (twelve and six)
are edge-on under this tilt, so it is the horizontal cuts that show the most depth.
The marker sits `MARKER_CLEARANCE` (0.8) higher than the taller shapes, for air over the head.

**The geometry** is eight touching wedges (`pieGeometry`), 2.4 across (~18px at play zoom) and
0.55 thick, built face-on in their own XY plane and turned (`PIE_TURN`) toward the camera and
tilted back to a 60° normal, 27° past face-on, so the face reads as a disc with depth and the near
edge shows its thickness. The fill shader picks the cut and the alternate shading from the angle
of the untilted `fillXY` attribute.

**The outline** is one solid 32-sided drum around the whole disc (`pieHullGeometry`), drawn as the
usual inverted hull, so it traces the silhouette of the full pie, eaten slices included. Its weight
is the [off-screen arrow's](#off-screen-fare-pointers), by construction: `MARKER_OUTLINE_PX` in
`game/camera.js` (1.5) is the one number for both. The arrow draws it as a `non-scaling-stroke`
in CSS px; the pie converts it to world units at `PHONE_PX_PER_UNIT` (844px over `2 * PLAY_ZOOM`,
8.1px a unit), giving `PIE_RIM` 0.185. It started at 3.3, the arrow's old stroke, and came down
to 1.5 because at that weight the ring was the loudest thing on an 18px pie. So the two match at phone play zoom, and a pinch grows the
pie's line with the pie, as it does everything in the world. The pie went without an outline for
a round (Tyler, 2026-10-18: "try without the black outline") and has it back at the arrow's weight
(2026-10-20); `?pieoutline=classic` hides it again.

History of this round: the first pie was four slices of the one current hue, 3.1 across, cut apart
by black gaps. Tyler: "More slices (8). Map to existing urgency colors. Smaller over all. Tilt
back to give it some depth. No black internal lines." The next build painted each slice its own
level's colour, so a fresh rider showed all four at once; Tyler: "Keep it a single color until it
reaches the next tier then change." A translucent build (0.7 alpha, walls removed because they
showed through as spokes) followed "let's try with less opacity", and was turned back: "Let's try
solid, no opacity. Bring back the internal walls so it looks 3d in its drained states."

`?plumbob=hourglass` brings back the hourglass below and `?plumbob=classic` the [plumbob before
it](rendering-history.md#the-plumbob--geometrydiamondjs).

#### The hourglass — `?plumbob=hourglass`

An **hourglass**, outlined in black. The hue is the sand: a fresh rider's top bulb is full
of it, it drains through the neck as their clock runs, and it piles up in the bottom bulb, with a
thin stream of it falling between the two while the clock is running. It is the rider's shape alone; it is its own module because the shape, the outline and the bounce are a vocabulary the next marker should
inherit rather than re-derive. (The file is still `diamond.js`: it is the crystal over a fare
whatever silhouette it wears, and the rename would have cost a hundred references to buy nothing.)

**The geometry** is a six-sided lathe: a profile (`GLASS_PROFILE`) from a 0.16 neck out to a bulb
of radius 1.2 and back in to 1.0 under each plate, then a walnut plate (`PALETTE.hourglassFrame`)
1.45 in radius and 0.3 thick on each end. 2.9 × 4.4 world units, within a tenth of the plumbob's
2.8 × 4.5, so it takes the same room on the board and `LIFT` barely moves. The plates overhang the
glass, and at 22px that overhang is what turns "two cones" into "an hourglass".

A **corner faces the camera**, turned to 45° for the plumbob's reason: `VIEW_DIR` looks down the
diagonal, and a corner rather than a flat runs a ridge down the middle of the silhouette and splits
the front into two facets the sun lights differently. The camera never rotates, so this is baked
into the geometry rather than maintained per frame.

**Each bulb has its own level.** The fill shader picks the top bulb's surface (falling from the
plate to the neck) above the neck and the bottom bulb's (rising from its plate to just under the
neck) below it, both linear in height and both overshooting by one meniscus band so a fresh fare
has a full top and a spotless bottom. The plates are frame rather than vessel: opaque, walnut, and
lit by 0.3 of their own colour instead of the hue's. The stream is a separate thin box, a child of
the mesh in the hue, hidden at either end of the clock — so a VIP's hourglass, whose clock never
drains, never runs.

Written as **non-indexed triangles wound counter-clockwise from outside**, and `tools/probe.mjs`
computes every face normal *from the winding* — not from the normal attribute, which
`computeVertexNormals` would launder — because a flipped triangle would both light as if the sun
were behind it (`flatShading` reads the screen-space derivative) and punch a hole in the
back-faces-only rim. See the trap in [CLAUDE.md](../CLAUDE.md).

One geometry serves every hourglass on the board, and one more serves every outline hull. Colour and emissive are per instance, so a repaint is a `Color.set`
on one material.

The outline is an **inverted hull**: the same geometry drawn a little larger with `side: BackSide`
and a black basic material, so the enlarged back faces sit behind the real surface everywhere except
around the silhouette. Cheaper than a post-processing edge pass and it needs no render targets —
these are small objects, not a whole-scene effect. Each hull is a *child* of the mesh it wraps, so
it inherits animation for free.

**The rim is a distance, not a factor**: `RIM_OFFSET` is 0.22 world units (≈1.7px at play zoom),
and the hull is the profile pushed out along its own normals by that much (`offsetProfile`) rather
than the body scaled. An hourglass is not convex, and a scale about the origin moves the neck out
by its own tiny radius times the factor — about a hundredth of a unit, so the rim pinched to nothing
at the waist. `tools/probe.mjs` measures every hull vertex against the body vertex it came from. Crystal and hull sit at `renderOrder` **8** and **9** in the
transparent queue — after the ground layers (route band 4, target discs 3–4) and well before the
ghost outlines at 9990+.

Each diamond carries an **emissive** at 0.35 of its colour. The fixed camera sees the face turned
*away* from the sun, and pure Lambert on its own shades that face a long way down — the lift keeps
the crystal reading as its own hue rather than as a dark facet. It is also what keeps the urgency
colour legible after dark, this being the one lit marker in a game whose markers are otherwise all
unlit.

The surface is **split in the fragment shader** into opaque liquid below the fare's clock and
see-through glass above it, with a pale band on the line between — one mesh, one draw call, and the
shadow, the kick and the pulse all untouched by it. The cut is in the geometry's local Y, so the
liquid rides in the vessel rather than sloshing when the marker hops.

That transparency is what forces the **renderOrder pair** above: the crystal (8) is `transparent`
but keeps `depthWrite` on, so the hull (9) fails the depth test everywhere inside the silhouette and
survives only as the ring around it. Drawn the other way round — the usual `depthWrite: false` for a
transparent material — the hull's far faces are what you see through the empty half, and the marker
reads as a black void. Why the empty half is see-through rather than merely dark, why the level is
linear in height, what the far-wall pass cost, and the numbers that had to be measured are all in
[gameplay.md](gameplay.md#the-crystal-is-a-glass-of-time).

It bounces on `Math.abs(Math.sin(t * 3.4)) * 0.45`: never below the rest position, with a sharp cusp
at the bottom that reads as a landing rather than a float; 0.45 is taste. It freezes while hidden, which
keeps screenshots deterministic.

**The kick** is the one-shot on top of it, fired when the urgency level steps:
`kickEnvelope(t) = sin(π · (t / 0.36)^0.65)`, driving scale to `1 + 0.1 · env` and an extra
`0.55 · env` of lift. The exponent is what makes it a knock rather than a throb — it pushes the peak
early, so the crystal snaps up and eases down; a plain half-sine swells as slowly as it settles.
Both channels ride one envelope so the swell and the hop are the same gesture.

The kick is **retired on the clock, not on its value**: the envelope reads 0 at both ends, so
clearing the animation whenever it reads 0 kills every kick on its own first frame — invisible in the
browser, since nothing moving is also what "no kick" looks like; the headless assertion guards it.

Both the bounce and the kick are driven off **sim time**, not an accumulated `dt`: a frozen shot has
to render the same frame every time. The kick's start is stamped inside `update()` rather than at
the moment the level changes, so the animation doesn't depend on the order `setUrgency` and `update`
are called in. Each slot gets a fixed phase offset on the bounce, so two riders don't pulse in
lockstep.

### The target disc — `geometry/targetring.js`

A filled circle inside a solid rim, lying flat on a kerb corner. **Both ends of a trip wear one** —
under the waiting rider and on the corner they are going to — in that fare's urgency colour either
way, and never both at once for the same fare: the kerb disc goes dark on the frame the drop-off's
lights (see [gameplay.md](gameplay.md#the-disc-says-it-again-on-the-ground)). One rim shape and one
fill shape serve every disc on the board — only the colour differs, and `setColor` moves all three
layers together, since they are one mark at three weights rather than different colours.

`RING_Y = 0.2` above the surface it marks, on all three, so they read as the same object. The fill
is at the route band's own `ROUTE_OPACITY` — a disc and the band running into it are one weight of
paint.

All three layers are **depth-tested**, with `depthWrite: false` so they don't fight each other for
the plane. The depth test is load-bearing under a rider: the far half of a flat circle projects
*upward on screen* at this camera angle, and without the test it would paint a band across the
figure standing in the middle of it. Keeping the test on costs occlusion by towers. History: [the
countdown ring that drew without it](rendering-history.md#the-target-disc--geometrytargetringjs).

**It grows out of its own centre and pulls back into it.** Both ends of a pickup change on the same
frame — the kerb disc going dark as the drop-off's lights — and two discs switching on and off read
as two unrelated events rather than as one clock changing hands. `appear()` / `vanish()`
drive a back-eased 0 → 1 (peaking ~1.045, `RING_GROW_TIME` 0.30s) and an accelerating 1 → 0
(`RING_SHRINK_TIME` 0.20s). The exit is deliberately *not* the mirror of the entrance: arriving is
news and wants the beat, leaving is a thing getting out of the way, and an eased exit spends its last
frames as a barely-moving object — the same argument the select pop's undershoot rests on. Both
envelopes are exported and the courier pad imports them, so the two shapes differ and the gesture
cannot.

> **Trap, and it fired.** Shot mode ticks the fare loop **once** and then freezes, so an entrance
> driven off sim time never gets past its first frame — and `appear()` starts at scale 0. Every
> rider's kerb disc disappeared from every screenshot. Hence `settle()`, called via `fares.settleMarkers()` / `parcels.settleMarkers()` right
> before the shot renders, next to the route band's `routeLine.update(..., 999)` — which exists for
> exactly the same reason.

**The sweep** is the third layer: a bright head with a fading tail, circling the outer edge of the
rim once every 3.2s. It is a `MeshBasicMaterial` on the same torus radius as the rim (a little
fatter), patched with `onBeforeCompile` to read a per-vertex angle attribute and fade each fragment
by how far behind a moving `uHead` uniform it sits — `ring.update(elapsed)` only ever touches that
one uniform, so nothing re-tessellates or re-uploads per frame. Additive blending is what makes a
beam of the same hue as the rim beneath it read as brighter rather than merely thicker.

Because the patch changes what the material draws without changing its constructor parameters, it
carries its own `customProgramCacheKey` — see the trap in [CLAUDE.md](../CLAUDE.md) about
`onBeforeCompile` and three's program cache. `setColor` paints it the same colour as the rim and
fill; `tools/probe.mjs` reads all three back together and expects one hex, repeated three times.

The beam has to be told to spin: `ring.update(elapsed)` is called from `game/faremarker.js`'s own
per-frame `update` while the rider's disc is visible, and from `game/fares.js`'s fare loop while a
fare is `riding`, for the drop-off's. Neither ring ticks while hidden.

**`setAway(0..1)` puts a disc away behind the fare in the car.** A waiting rider cannot be picked up
while the seat is full, so their disc goes for as long as that holds, see
[gameplay.md](gameplay.md#the-board-steps-back-while-the-seat-is-full). It is a size multiplied onto
the arrival and exit, down the exit's own curve, and the rim, fill and sweep leave the draw list once
it reaches 1. It is a state rather than a `vanish()`, so it can reverse halfway and `group.visible`
still means "this disc has a rider". The caller (`game/faremarker.js`) owns the easing.

**`pulse()` swells a disc once and settles**, borrowing the select pop's own envelope at
`PULSE_SCALE = 0.16` — about +4px of radius on a 27px disc, half the crystal's 0.34 because the two
are wildly different sizes on screen and the gesture has to read as the same one. It is fired on the
**drop-off's** disc when a tap on a kerbside rider is refused, as the "that one first" half of the
answer. The swell *multiplies* whatever the arrival/exit animation has got to rather than replacing
it, so a disc pulsed mid-grow swells out of where it is instead of jumping to full size.

### The courier pad — `geometry/parcelpad.js`

A **rounded square** lying flat on the pavement corner, in the courier's fixed cyan: one rim shape
with the inner square punched out of it as a hole, and one fill shape at the route band's own
`ROUTE_OPACITY`. Both ends of a package's trip wear one. Same `RING_Y`, same depth-tested /
`depthWrite: false` pair, and the same load-bearing reason as [the target
disc](#the-target-disc--geometrytargetringjs): the far half of a flat shape projects *upward on
screen* at this camera angle, so without the depth test the pad would paint a band across the box
standing in the middle of it.

**The shape is the whole point.** A courier job is not a fare and is not reached the way one is, so
it gets a silhouette of its own rather than a second hue on a disc — see
[gameplay.md](gameplay.md#a-package-has-no-clock-and-so-has-no-diamond). `tools/probe.mjs` asserts
the corners reach further from the centre than the edge midpoints do, which is true of a square and
false of every circle: if the pad ever silently becomes a disc, a package and a fare destination
stop being distinguishable at zoom, and no other check would notice.

**It arrives and leaves the same way a fare disc does** — `appear()` / `vanish()` off the very
envelopes exported from `targetring.js`, rather than a second implementation. The shapes are meant to
differ; the gesture is not, or a courier pad and a drop-off disc landing on the same board would be
two different kinds of event.

**It wears the fare disc's beam** — same shader, same speed, same tail, off the shared
`createSweepFor` in `targetring.js`. On a board where the fare discs glint and the pads sit dead, the
pads look like road paint somebody forgot to clean up ([it was left off at
first](rendering-history.md#the-courier-pad--geometryparcelpadjs)). The beam is what says a mark belongs to the
game, and both marks do.

The **path** is the only part that differs, which is why the geometry is the only thing `createSweepFor`
takes — two copies of that shader patch would be two beams free to drift apart in speed, tail or
falloff, and a board carrying a disc and a pad would show two subtly different kinds of "live". The
band is built by hand round the rounded square, and each vertex carries its **normalised arc length**
as `aAngle`, not its angle from the centre: on a rounded square those disagree badly — the centre angle
races through the corners and crawls along the flats — so a beam keyed to the wrong one visibly changes
speed four times a lap. `tools/probe.mjs` asserts radians-per-world-unit is near-constant round the
path, and walks all 882 triangles of the three layers for their winding: a hand-wound band facing away
from this camera is indistinguishable from a beam nobody added.

Nothing calls `setColor`: a package has no clock to repaint for.

> **Trap, and it fired.** The contour is hand-written, so its winding is **asserted, not eyeballed**
> — see the roadworks ramp below. The
> check went red on the first run, and for a third reason worth recording: `ShapeGeometry` is
> **indexed**, so `attributes.position` items 0/1/2 are not a triangle. Reading the attribute in
> order tests a triangle that does not exist, and reported a perfectly good pad as face-down. The
> check walks the index buffer and computes the normal from the winding across all 106 triangles.

### The parcel — `geometry/parcel.js`

A kraft box with a darker lid slab, one tape strip over the top and a white label, merged into one mesh with one material
the way every prop here is. Scale is the same deliberate lie [the
figure](gameplay.md#the-taxis-roof-sign) tells: a real parcel beside a 3.4-unit car would be half a
unit, which is four pixels at play zoom, so this is a crate two units across — squat and wide where
the figure is tall and thin.

**It is sized by area, not by height.** Matching the rider's 3.3-unit *height* measures nothing the
eye does: a box is mass in all three dimensions where the figure is a tall thin sliver, so a crate
that tall reads as a shipping container beside a person. At 1.35 the two have roughly the same
apparent area, with the box a shade under — which is what "the same size" means for shapes this
different. History: [the 2.4-unit box](rendering-history.md#the-parcel--geometryparceljs).

**Every number in the two load modules is a proportion, and `CARGO_SCALE` is the one that turns them
into a size.** It multiplies the finished geometry in `geometry/parcel.js` and `geometry/food.js`
alike, and it is the only knob for how large cargo reads on the board. A factor rather than new
literals because those literals argue one part against another — the label against the tape strip, the
burger against the cup, the straw against the lid — and multiplying twenty tuned numbers by hand would
leave every one of those arguments quoting a size that no longer exists.

It is **set by the food order, not by the box**. At 1.0 a load stands 1.38 across, ~11px at play zoom,
and the box clears the floor because it spends that width on solid card with a white label on it. The
order spends most of it on air between two halves, and on a phone it read as a smudge on a 6.4-unit
pad — reported as exactly that. At 1.45 a load is 2.0 across (~15px), which puts the burger back over
the floor the box was tuned to and still stops a third of the way short of the 2.4 that failed. Both
kinds move together because that is what the shared envelope *is*: a factor on one kind alone would be
the three bugs below.

The HUD chip's frustum carries the same factor (`FIT` in `game/cargochip.js`), so the readout is
pixel-identical whatever the board does — 42px is 42px, and the chip's job is to show the whole of
what is aboard rather than to report how big it is. The deck scale divides it back out, so the size a
flight opens at is unchanged at 0.53.

The tape crosses the **top** face because the camera looks down the +X+Z diagonal, which makes the
top the largest face on screen; a band around the girth would be mostly hidden. It is what says
*parcel* rather than *crate*.

**A courier job carries one of two loads**, this box or the [food order](#the-food-order--geometryfoodjs)
below, and `geometry/cargo.js` is the rig that holds both and switches between them. Both are built
once per slot and one is shown, because a slot is built once and reused for the whole run.

`idle(t)` is a slow Y spin plus a gentle bob, off sim time, and it lives on that rig rather than in
either geometry module — two loads turning at two rates would be two answers to the one thing the
motion says. The rider's answer to "come and get me" is a raised waving arm; a load has no arm, so the
motion carries all of it — and it is deliberately slower than the wave, because a courier job is not
impatient, it has no clock. The box's footprint is square so the spin never changes the silhouette's
width, which is what makes it read as turning rather than as pulsing.

**It is built to read as 📦**, and each of the four parts is doing one job at ~15px: a kraft body; a
darker lid slab so the top seam is a plane rather than a stripe; **one** semi-white tape strip; and a
white shipping label. The strip wraps over the top and down both Z faces as a *single* box — narrow in
X, proud in Y and Z — which is one part doing what three would.

One strip rather than a cross: two strips leave four small squares of card and read as a hot cross
bun. Off-white rather than brown: a dark strip at 15px on dark card is a shadow rather than a strip.

**The label is mirrored onto both Z faces**, which is not decoration. The camera sees exactly two faces
of a box at this angle and they are always one X face and one Z face, so a label on both Z faces is a
label that is *always* visible however far the spin has turned — and the visible Z face then carries
the strip and the label together, which is the pair 📦 shows. With one label it read at half the
rotation, and the half where it was edge-on was a white sliver that looked like a lighting artefact.

**The outbound flight.** A *third* copy crosses from the taxi to the pad on a delivery
(`game/parcels.js`), and it is a separate mesh rather than the kerb one reparented, for the reason the
fare crystal is scene-level: the kerb box lives two transforms deep inside a marker's `postGroup` on a
corner it must not leave, and a flight has to own its world position. Two nested groups, also the
crystal's arrangement — the outer one carries the travel and the scale, the inner box goes on spinning
and bobbing in local space, so the two concerns never fight over one transform.

It grows from `PARCEL_DECK_SCALE` and fades in from `FLIGHT_MIN_ALPHA` over `FLIGHT_TIME` (0.55s, a shade
under the crystal's 0.65 — that one is tuned against the rider's run-and-jump, and the two flights should
not look like the same object anyway). Scale and alpha run *with* the travel rather than on their own
curve, so the box reads as coming out of the car rather than as fading in while it happens to move.

Two numbers were measured, both in service of the departure being a **hand-off** rather than a spawn:

- **The arc is 2.6, up from 1.4.** A world unit is about 7.7px at play zoom, so the first number bought
  roughly eleven pixels of rise over half a second — technically an arc and, on a box that had just been
  halved in size, not one anybody could see. It is a lob now, which is also what makes the *direction* of
  the hand-off legible: up and over out of the car rather than sliding across the tarmac.
- **It leaves from the deck, not from the road.** Launched at the taxi's XZ at pavement height it starts
  under the car's own sills, which reads as the box being posted out through the tarmac. `TAXI_DECK_Y` is
  exported from `geometry/taxi.js` for this.
- **The fade starts at 0.25**, not at zero. From nothing the box is *invisible for the frames it leaves
  in*, so the moment the player reads as the load departing happens later and vaguer than the delivery it
  belongs to.

`tools/probe.mjs` asserts the airborne frames, the growth, and the faintest opacity across the whole
flight — the last deliberately as a floor rather than a reading at either end, because `updateFlights`
calls `rest()` on the same frame it lands and a read taken after `update` returns reports the resting
state. It did exactly that, and passed while printing "opacity 1.00 on contact".

**The pickup's lift.** A collected box does not arrive anywhere in the city — it **leaves**. The kerb
copy is hidden and the flying copy takes over from the same spot, standing at the corner at
`PARCEL_PAD_LIFT` and running the same `idle` off the same clock, so the two are one pose by
construction rather than by a reading taken on the hand-off frame. Over `LIFT_TIME` (0.45s) it climbs
3.6, swells to 1.35, slides 5.5 along `TOWARD_HUD` and fades to nothing.

- **Two curves, and the difference is the read.** The rise eases *out* — the box leaves the pad smartly
  and settles, which is a thing being picked up. The drift eases *in*, accelerating away, which is a
  thing leaving. One shared curve gives a box that either jumps sideways or floats up and stops.
- **It gets bigger, not smaller.** It is not going into anything, and what it becomes is more than twice
  its size, so shrinking would point at the wrong end of the journey.
- **`TOWARD_HUD` is derived, not typed.** It is `UP − RIGHT` from `game/camera.js`, normalised —
  screen-up-and-left across the ground plane, which is where the chip sits. The answer comes out as
  exactly −X and that is not a licence to write −X: the view never rotates, so one world direction is
  one screen direction, and this is the arithmetic that would have to be redone if the azimuth moved.
- **The hand-off fires at 78%, not at the end**, carrying the point the box had reached (its middle,
  which is what the chip's picture is centred on). At the end there is nothing left to cross-fade with
  and the chip reads as a separate pop.

`tools/probe.mjs` asserts the lift starts on the kerb to within 0.01 in all three axes, that it climbs,
swells, fades and moves −X, that the kerb is empty from that frame, and that the hand-off fires **once**,
late, with the box still visible and clearly on its way out (measured: 81% along, alpha 0.30).

> **Trap.** `material.transparent` and `depthWrite` are shader-define switches, so changing `opacity`
> alone does nothing until `needsUpdate` forces a recompile — the rider figure shipped that bug once
> and never faded, it just popped when `visible` flipped. `setOpacity` tracks the last state and only
> invalidates on a transition, because this runs every frame of a flight and a per-frame recompile is
> a stall rather than a fade. `tools/probe.mjs` asserts both halves: transparent *while* fading, and
> opaque with `depthWrite` back on once landed — a box left transparent z-sorts wrong for the rest of
> the run, and the slot gets reused.

**The third copy is in the HUD, and it is where a collected box goes.** It stands in a disc drawn as the rider's is
(`game/loaddiscs.js`, [the courier doc](gameplay.md#the-load-is-carried-into-the-hud)). Under `?cargochip=classic`,
`game/cargochip.js` draws the same box into a 42px square, bare — a parcel on the taxi's
rear deck was about four pixels at play zoom, which is why that one is gone and the
[courier doc](gameplay.md#the-load-is-carried-into-the-hud) covers the argument. It is the box alone,
with no disc behind it and no rim around it; `#hud`'s own drop shadow is what lifts it off a pale road,
the same one the digits above it wear. Three things about the view:

- **The camera keeps `VIEW_DIR`'s elevation and mirrors its azimuth in x**, so the vector is
  `(−VIEW_DIR.x, VIEW_DIR.y, VIEW_DIR.z)` — still unit length, since negating one component of a unit
  vector leaves it one. The elevation is what makes the silhouette in the corner the silhouette on the
  deck. The azimuth turns for the reason [the tutorial avatar's does](gameplay.md#the-opening-tutorial):
  at the hour the game parks at, the sun's horizontal direction is (−0.78, +0.40), so the +X faces the
  city camera looks at sit at n·L = −0.78. Out in the world that is what makes the shadows read; in a
  42px square with no ground under it, half a black box is a smudge. From the −X +Z quadrant the visible
  X face is at +0.78 and the Z face stays at +0.40, and the visible Z face is the one carrying the strip
  and a label — the pair 📦 shows.
- **The frustum is computed, not eyeballed — once, for both loads.** The box stands 1.16 tall and 1.384 across at the lid, so
  at 45° its half-diagonal is 0.979 and its screen half-height is 1.16·cos33/2 + 0.979·sin33 = 1.02 —
  near enough the same number as the half-width, so one square frustum covers both. `FIT` is 1.15, that
  plus 13% for the drop shadow and nothing else, because a *square* canvas has no corner for the box to
  foul. It measures 52% of the canvas drawn, which is
  what `tools/smoke.mjs` asserts a floor under: a camera pointed slightly wrong frames the box off the
  side of an element that still passes every DOM check.
- **The arrival quotes the box's direction rather than tracking it.** The chip grows from 0.45, fades
  up (opaque by 45% of the way, so the arrival is the growth settling rather than a fade finishing),
  and slides in from a **fraction** of the way toward where the world box faded out — 26% of the gap,
  capped at 120px, scaled along the line so the cap shortens the slide without bending it off the
  direction the box left in. It inherits that box's spin and eases it to the nearest quarter turn: a
  square box a quarter turn from square is the same picture, so the longest settle is 45° rather than
  180°. Tracking it exactly — the box's screen point and apparent size, the whole distance in one move
  — reads as **too fast**: a hand-off with no overlap gives the eye nothing to follow. History:
  [the pixel-exact first cut](rendering-history.md#the-parcel--geometryparceljs).

**The accept flourish.** When a package is collected, every opaque part of the car takes a white
emissive lift together — shell, roof sign and both steered wheels — on the select pop's own envelope,
so an accepted package reads as the same *kind* of acknowledgement a tapped rider gets rather than as a
new effect to learn. 0.32 rather than the rider's measured 0.3: the taxi's yellow is already
the brightest thing on the road, so it has less headroom before the chequer stripe washes into the
body, and the lift has to register on a car that is moving. The chequer's white cells clip at it and
its dark ones do not, which is what keeps the band readable through the flash — see
[The taxi's chequer](#the-taxis-chequer--geometrytaxijs). The brake light and indicators are left
alone — they are lamps with their own state, and lifting them would read as the taxi braking at the
moment it accepted a package.

**Two things fire it**, and they make the same claim about the car: *this one, here*. The other is
[the ride back to the taxi](#getting-back-to-the-taxi) landing, where it answers a player who had
lost the car rather than a box arriving in it. One flourish rather than two, so the gesture is
learned once.

**Two numbers are exported from the mesh** rather than restated wherever they are wanted, because both
are facts about *this box* and both have to agree across a seam. `PARCEL_DECK_SCALE` is "the size this
car handles a box at", derived from `BOX_W` — it is what the outbound flight grows from.
`PARCEL_CENTRE_Y` is half the standing height, and it is both the point the chip's
camera is centred on and the point the pickup hand-off is measured from: the two ends of that line have
to be the same point on the box, or it moves on the frame it changes renderers.

The taxi carries no box on its deck, so the ghost-outline stencil mask is seven parts
(`tools/probe.mjs` counts them, because a part left *out* of the mask counts as an occluder of the
rim behind it).

### The food order — `geometry/food.js`

The courier's other load: an oversized burger with a soda cup standing behind it. Same pad, same
cyan, same money — it differs in what it *is*, and in one thing that is not cosmetic: it is collected
at the [burger joint](gameplay.md#two-kinds-of-load-and-one-of-them-has-an-address) and nowhere else.

**Two objects and no container, and that is the whole design.** A takeaway bag would be a squat
tapered block that reads at ten pixels as *another box*, and cargo on this board is already a box
([the first cut had one](rendering-history.md#the-food-order--geometryfoodjs)). What is worth having here is the pair of shapes nothing else in the game has,
at the size they can be recognised at — so both are several sizes too big, the same deliberate lie
[the figure](gameplay.md#the-taxis-roof-sign) and the parcel both tell. The burger is 1.24 of the
envelope's 1.35, nearly the box's own width, and the finished pair is multiplied by `CARGO_SCALE` like
the box — **the order is what set that factor**, because the proportions here were right and the drawn
size was not.

**A different silhouette, not a different colour.** Hue on this board is spent: shape says what a
thing is and hue says whose clock is paying for it, and a courier job has no clock — so a second load
arriving as a second cyan would be saying something the board cannot mean. What is left is the
outline: a round stack and a tall tapered cup against a squat square, plus the **straw**, which is the
only part of any load in the game that breaks the outline at the top and is what makes the spin
legible the way the tape strip is for the box.

**The burger is the drive-through's own mesh**, `burgerGeometry()` from
[city/burgerjoint.js](city.md#the-burger-joint-and-its-drive-through), shrunk — not a second recipe
for one. That sign is fourteen pixels on a pole and solved this exact problem once already: which
slices read at that size, how much of each has to stand out past the crown, why the cheese is a square
turned 45°. Rebuilding it here would put two burgers in one city, tuned twice, drifting apart on the
first change to either. It is scaled and stood on the ground **by its own measured bounding box**
rather than by arithmetic off `BURGER_R`, so it follows any re-tune of the sign.

**It shares the box's envelope, and that is a hard constraint.** Three things measure a load without
asking which kind it is: the chip frames one square frustum around whatever is aboard, a pickup hands
the chip a point on the load's own middle, and the outbound flight opens at "cargo, at the scale the
car handles cargo at". A taller second load overflows the first, sits off-centre in the second and
opens at the wrong size in the third — three bugs out of one dimension. So the straw's tip lands on
the box's 1.16 and the pair stays inside its sweep, and `tools/probe.mjs` asserts that against the two
meshes that actually get built rather than against the numbers meant to produce them. The width there
is measured as the **furthest vertex from the spin axis**, not off a bounding box: a box's corners are
real vertices, a burger and a cup on a diagonal have nothing at the corners of theirs, and what both
the chip's frustum and the spin care about is the radius.

Three things were measured rather than guessed:

- **The tall one goes up-screen, and the pair sits on the diagonal.** −X−Z is away from the eye and up
  the frame, so cup behind and burger in front is the one arrangement where the burger cannot cover
  the cup's body. On the diagonal rather than side by side for a second reason: two objects strung out
  along one axis swing between their full width and nothing as the order turns.
- **The pair is centred on its own plan extents, after the fact.** The offsets are chosen to balance,
  but the burger carries a scatter of sesame seeds that is deliberately *not* symmetric, so the pair
  as built leans a few hundredths — and the idle spin is about this mesh's Y axis, where a lopsided
  plan reads as an orbit rather than a turn.
- **The cup's body stops well short of the lid line.** Drawn up to it, the straw gets a tenth of a
  unit of air and is a nub; at 0.78 the body is still half again as tall as it is wide, which is all a
  cup needs to be a cup, and the straw gets a third of a unit to stand up in. The lid is **red** for
  the other half of the same read: paper and bun are near neighbours under this sun, so an off-white
  cap on an off-white cup was one shade of one colour.

> **Trap.** `BufferGeometry.scale` goes through `applyMatrix4`, which **recomputes a bounding box that
> already exists**. So a box read off the sign before the scale and held by reference has silently had
> the scale applied to it by the time it is used, and standing the mesh on the ground with it applies
> the scale twice — it sank the burger a quarter of a unit into the pavement. `.clone()` the reading.

Everything is a cylinder, a box or a squashed hemisphere — nothing here is hand-wound, which is what
keeps it clear of [the winding trap](#the-courier-pad--geometryparcelpadjs) the pad next door fell
into.

### The donut order — `geometry/donutorder.js`

The food order's twin, collected at the [donut shop](gameplay.md#two-kinds-of-load-and-one-of-them-has-an-address):
the roof's own cake donut (`donutGeometry()` from city/donutshop.js, frosting, fried band and
sprinkles) shrunk to the burger's width, propped against a coffee cup. Built on every rule the burger
order above is built on — two objects and no container, tall one up-screen on the diagonal, centred on
its own plan, stood by its own bounding box, and inside the box's envelope (asserted in
`tools/probe.mjs` beside the burger's).

**Propped, not lying flat.** Flat, the donut is a pink ellipse a quarter of a unit tall beside a cup
four times its height, and the cup is all that reads. Leaned back 0.62 rad onto the cup it stands about
half the envelope, shows the frosted face and the hole at once, and the spin swings it side-on for a
beat each turn, which shows the tube.

**The coffee reaches the envelope's top itself,** having no straw: a cup the soda's off-white under a
kraft sleeve (`coffeeSleeve`), the sleeve being what says hot drink, and a dark-roast lid with a raised
rim (`coffeeLid`) — dark rather than the soda's red so the two orders never share a read at 10px.

The mesh is `propMaterial({ smooth: true })` for the donut's tube, as the roof sign is; the cup's
faces come through `bakeColor` with face normals and light flat regardless.

### The drop-off ring — `geometry/marker.js`

The drop-off is a **filled disc on the kerb corner and nothing else** — no head, no post, so the
board never carries two identical silhouettes of which only one reports anything. See
[gameplay.md](gameplay.md#the-drop-off-is-a-ring-and-it-wears-the-riders-clock), and
[history](rendering-history.md#the-drop-off-ring--geometrymarkerjs) for the crystal-on-a-post and the four colours it
has worn.

**It wears the clock of the rider in the car**, rim, fill and sweep alike: built on the top of the
urgency scale and repainted by `game/fares.js` (`paintDropoff`) whenever that clock steps a level, so
the disc and the crystal riding over the taxi are never seen a level apart. A VIP's stays its fixed
purple. The gate is on the level, not the frame — three materials, four steps in a whole clock.

The clock the drive is spending belongs on the thing being driven at. Band and disc are the same
paint as a result — both are that fare's colour — and they meet on the same tarmac at the same
opacity, so the band running into the disc reads as one mark from the car to the kerb.

The taxi's roof sign no longer wears a fare colour either — it just lights on and off with whether
someone is aboard — see [gameplay.md](gameplay.md#the-taxis-roof-sign). `?shot=10` frames the
drop-off on its kerb corner, the only framing that shows the ring close up.

### Off-screen fare pointers

`game/farepointers.js`, styled under `.fare-pointer` in `index.html`. Arrows that clamp to the
viewport edge and rotate to point at a mark that has slipped off the frame. Each wears the colour of
the fare it stands in for, which is that rider's clock: the colour is written from JS onto the
wrapper's `color` and the polygon fills with `currentColor`, so a level change is one style write.
The value in the stylesheet is only what one opens on before its first write.
The black outline is `MARKER_OUTLINE_PX` (1.5, `game/camera.js`), written onto the host as
`--marker-outline` and drawn as a `non-scaling-stroke`, so it is the same screen width on the
drop-off's bigger arrow and through the press dip, and the same number [the pie](#the-pie--geometrydiamondjs)
is outlined by.

**They nudge.** Each arrow swells 6% and leans 3px toward its mark and back, once every 1.3s, on an
ease-in-out (`fare-pointer-nudge` in `index.html`) — enough for an arrow at the edge to catch the eye
in peripheral vision, small enough that it reads as a glance and not an alarm; urgency is the colour's
job. It lives on the svg, under the press dip and the JS-written clamp and rotation, and because the
div is rotated the svg's own +x is the pointing direction. Pooled slots are staggered by
`1.3 × 0.618` s so several arrows never throb in step. Off under `prefers-reduced-motion` and
`?arrowpulse=classic`.

**The drop-off's arrow keeps clear of the thumbs** (`controlCuts`, web and native). Joystick mode's 72px
band clears the glass, not the gas, brake and stick, which stand 100px deep in the bottom corners, so an
iPhone parked the arrow under the pedals. Each bottom corner of the band is cut off by a straight line
and the arrow stops where its ray from the middle meets it: it slides along the line, never jumps, and
still points true. Whoever and whatever is aboard, right of the stick, is kept clear of the same way: a cut of two
lines, level over the row and then down past its end, or level all the way for a row that ends past the middle of the screen,
as five lunch orders do. Along the sides and the middle of the bottom it stands where it always did.

**An arrow beside a pie knocks with it** (`?edgearrow=classic`). When the rider's pie loses a slice, its arrow swells by the same
`sliceKnockScale` on the same 0.36s beat (`followKnocks`). It is a Web Animation on the svg with its
first and last keyframes left implicit, so for its length it *replaces* the nudge rather than adding
to it, lifting off and handing back wherever the nudge is. A pooled arrow that has just changed
fares, or just come back on screen, takes the count without knocking.

**A waiting rider's mark is their own 3D icon, on the edge** (2026-12-23; `?edgepie=classic` brings
back the pin described below): the head, bolt, star or pie over them, in its own colour. The icon over the rider's head is
projected each frame, clamped into the pointers' band, and the difference unprojected into a world
offset (`setShift` in `game/faremarker.js`), so it slides along the frame edge while the rider is
out of frame and glides back over their head as they come in, with no hand-over between two clocks.
The same offset brings it toward the camera (`edgePieLift`: invisible under the orthographic
projection, and what keeps it in front of the building at that pixel) and resizes it to 32px across,
both ramped over the first 36px so neither steps. The lift is 60 units over the ground *at that
pixel*, not over the rider's own: ground lower on the screen is nearer the camera
(`DEPTH_PER_SCREEN_UNIT`), so a flat 60 left every rider across the map parked under the street
whenever the taxi was at the near corner.

**There is no arrow beside it** (Tyler, 2026-12-26: "use the icon + color; prob doesn't need to arrow
either"). The icon parks on the side of the frame nearest its rider and slides along it, so where it
sits is the direction. It parks 30px from the glass (`EDGE_ICON_MARGIN`; 64px at the top, under the
cash and the shift bar) rather than in the arrows' 72px Joystick band: that far in, with no arrow, it
read as a rider standing on the street under it. The sides are measured from the glass and not the safe
area, because a phone held sideways insets both by the cutout's 62px and that put the icon out over the
fog (Tyler, 2026-12-26: "More rogue markers"); on the side that has the cutout it steps in round it
(`cutoutStep`). Its pooled div stays, empty (`.is-bare`), as the pad
a tap lands on. The bank's rider keeps a small arrow, because nothing stands over them in the
world to slide (`marker.hasIcon`); it stands exactly where their icon would, so it clears the shift bar and
the cutout as well. `?edgearrow=classic` puts the arrow (`.is-edge`, 32px, at the icon's rim,
fading over 24px as the disc comes into frame) and the old band back.

Two riders off in nearly the same direction would clamp to the same spot, so the parked pies are
spread along the band (`spreadAlongBand`): any run closer than 48px round the band's perimeter is
laid out at exactly 48px about its own middle. It is continuous, so a pair eases apart rather than
jumping, and two pies crossing swap through a point where neither moves (Tyler, 2026-12-24).

**The farther the rider, the smaller the edge mark** (`edgeSizeFor`, Tyler, 2026-12-26). The icon is
full size, 32px, within 40 units of the taxi and shrink linearly to 60% at 120, fading
to 55% opacity on the same distance (`edgeFadeFor`), so the biggest, most solid one on the frame is
the nearest rider. Draining the colour instead was tried: the black outline stayed at full strength,
and the hue it dulled is the clock. Distance is |dx| + |dz|, the streets' own measure,
and it is absolute rather than a ranking, so two riders about as far off look about the same. The
tap pad keeps its size. It never appears beside the 75% pie of
[a rider you can't take yet](gameplay.md#the-board-steps-back-while-the-seat-is-full): with the seat
full no rider has an edge mark at all. `?edgesize=classic` draws them all at full size and solid.

**Two kinds, two shapes, and they are exclusive.** The drop-off is an arrow; a waiting rider is a
**pin** (`PIN_SVG`, `.is-pin`, 40px): a round head with a nub aimed at their corner, and in the head a
dark well holding a small copy of the rider's pie, stepping down slice by slice with the one over
their head (`paintPie`, `pieWedge`). The head sits on the div's centre, so the rotation swings the
nub round it, and the pie is counter-rotated so it stays upright with its first slice at twelve
o'clock. The point of two shapes is that the frame says *what* is off it, not only where: an arrow
is "go here", a pin is "someone is waiting here", and the pie inside is the thing the player will be
looking for when they pan there. A rider whose mark is not a pie (the bank robber's "!") gets a full
one. `?markers=classic` puts every rider back on the arrow (Tyler, 2026-12-05).

**A pin comes down as soon as its rider is on screen** — the disc 16px inside the frame
(`RIDER_SEEN_INSET`), not inside the band the arrows are parked in. That band is 72px in under
Joystick mode, to clear the thumbs, and testing visibility against it left a pin beside a rider
standing in plain view at the top edge or next to the stick (Tyler, 2026-12-23). The drop-off keeps
the band. The cost is a rider at the very top whose pie is cut off by the frame: their disc's colour
is then the only clock on screen. `?pinhide=classic` measures riders against the band again.

With the seat free, *every rider still on a kerb*
gets one — which replaced the [rider-finder chips](gameplay.md#finding-the-next-rider). With a rider
aboard there is exactly **one** arrow on the whole frame and it is the drop-off's.

That exclusivity is the [step-back](gameplay.md#the-board-steps-back-while-the-seat-is-full) reaching
the frame edge. An arrow is a *go here*, and a kerbside rider is the one thing on the board a player
carrying someone may not go to — so a ring of three or four of them is that many invitations to do
the thing the game refuses, spent on the only channel that has no room for nuance: an arrow has a
direction and a hue and nothing else to say "not yet" with. The rule lives in `update` rather than in
the caller passing an empty list, because it is one rule about arrows.

It costs something real. A waiting rider off the side of the frame now has *no* mark at all while you
are carrying — their disc is still on the tarmac at their corner, and the arrow returns the instant
the seat empties, but on a phone mid-trip "off frame" and "invisible" are the same thing, so the
board's ordering puzzle is readable only by panning. That is the deliberate price of the frame saying
one thing at a time.

#### Off-screen drop-off pointer

The drop-off's arrow is drawn a size up (`.is-dropoff`, 42px against 35px) even though it is alone
while carrying: the sizes have to keep meaning what they mean across the transition, and a lone arrow
that shrank when the seat filled would read as the trip mattering less. It aims at `y = 0.1` — the
mark on the road — and it is the only cue for an *off-frame* drop-off, which is the case the map
being bigger than the viewport actually creates. History: [the pin it used to aim at](rendering-history.md#off-screen-fare-pointers).

#### The rest of the pool

The pool grows on demand and is never shrunk: `maxFares` riders plus one drop-off, so it tops out at
five divs. `tools/smoke.mjs` asserts the bookkeeping — as many arrows up as there are marks *eligible*
to raise one and outside the band, each coloured and each inside the frame — through
`__taxi.projectToScreen` and `__taxi.cornerFor`, which are the same functions the HUD itself aims
with. It mirrors the exclusivity rule rather than reading it off the module, so the two have to agree
rather than agreeing by construction, and it reports whether the sample it passed on actually
*reached* a board with someone aboard and a kerbside rider off-frame — the state is a fact about
where the taxi has driven by then, and a pass that never met it says so rather than looking like
proof.

The third thing the map outgrowing the frame can lose is the **taxi itself**, and that one gets a
chip rather than an arrow: a direction is enough when you already know what is over there, and not
enough when what is missing is your own car. See [getting back to the taxi](#getting-back-to-the-taxi).

#### Tapping an edge arrow

On a narrow viewport a press on an arrow glides the camera onto the mark it is pointing at, and the
arrow then takes itself down because the thing it stood in for is in frame. `onTap` in
`game/farepointers.js`, `lookAtMark` in `main.js`, and it is a two-line handler on top of the same
`glideTo` [the rider peek](#the-rider-peek) travels on — the interesting part is all in what it
deliberately does not do.

**It moves the camera and nothing else.** Dispatching in the same tap is exactly what the
[rider-finder chips](gameplay.md#finding-the-next-rider) did, and what the board was rebuilt without:
the player still has to read the corner, judge whether the fare is worth the drive, and tap the
rider. What the arrow hands over is the *pan* — dragging the map in a direction it was already
naming, guessing when to stop, on a clock that is draining — which was never the decision.

**It keeps the camera.** A [chip tap](#the-rider-peek) peeked and rode home, because it was a glance
at a rider the taxi was already driving at. This is the player asking to *look* somewhere and then
act there, so it takes the camera the way a swipe does (`releaseCameraToPlayer`) and stays.

**Until the player acts.** The arrow sets `arrowLookOut`, and the next tap that dispatches the taxi
at a *waiting* rider (`rideHomeAfterPick`) brings the camera home: a zero-length `peekAt` on where
the camera already stands, so it holds the peek's 0.9s beat — long enough to see the crystal flip and
the route band draw — then rides back onto the car and hands it to the follow-cam, with the same
`flashTaxi` as the finder chip. Without it every arrow-then-pick ended in a drag back across the map
to watch the trip the player had just started. One pick consumes it; a drop-off tap or a refused
pickup does not (neither started a trip), and the taxi-finder chip clears it. A swipe mid-beat drops
the ride home like any peek. The other way back remains the taxi-finder chip, which comes up 0.4s
after the car goes fully off-frame.

**Narrow only,** for the reason drag-to-pan and both follow-cams are: above `NARROW_VIEWPORT` the
whole city is in frame, so nothing is ever off it and there is no pan to save. The gate is a
`can-tap` class on the host, set from `isNarrow` every frame so a resize flips it without a reload,
and while it is off the arrows keep `pointer-events: none` — which matters for more than tidiness:
an arrow that answered a pointer on a desktop would be an invisible hole in the map at each point
around the frame, eating clicks meant for the city.

Three details that are each a bug if they go the other way:

- **The hit area is a pad, not the shape.** The art is 35px, under the 44 a thumb wants, so
  `.fare-pointer::before` runs `inset: -8px` for a 51px square about the same centre. A pad rather
  than a bigger box, so `EDGE_MARGIN`'s clamp arithmetic and the drop-off's size step keep meaning
  what they say.
- **The destination is read at press time**, off `atX`/`atZ` on the pool slot. One pooled div
  answers for a different fare from one frame to the next, so a listener closed over whoever held
  the slot when it was created would ride the camera to a rider who was picked up two blocks ago.
  `aimed` is cleared whenever an arrow goes down, so a hidden slot cannot answer with a stale mark.
- **A `pointerdown`/`pointerup` pair, not a `click`.** WebKit only synthesises a click on a bare div
  that passes its own "is this clickable" test, and the pair also has to reject two things a naive
  handler accepts: a drag that began on the map and merely *finished* over an arrow (hence pairing at
  all), and a press that slid away to mean *no* — a touch pointer is implicitly captured to the
  element it landed on, so the `pointerup` arrives here regardless and only a `TAP_SLOP` travel test
  tells the two apart. The press dip is an `is-held` class for the same reason `:active` fails on
  [the pedals](gameplay.md#the-pedal-slide), arriving by a different route: `:active` would stay lit
  on an arrow the finger had already abandoned.

What it costs is that an arrow outranks the canvas under it. A press within ~25px of one belongs to
the arrow, so the [route band](#route-band--gameroutelinejs) is that much harder to grab out at the frame edge,
and a swipe that *starts* on an arrow does not pan the map at all — the capture means the canvas
never sees the rest of the gesture. Four 51px squares against a whole frame of map, and the swipe is
still there one thumb-width away. It sits at z-index 18, under the pedals (20) and the pause button
(24), so a thumb sliding onto the brake still gets the brake.

`tools/smoke.mjs` presses one with a real `Input.dispatchTouchEvent` rather than a synthesised click
— for the reason the initials check does (see the caret trap in `CLAUDE.md`): a
`dispatchEvent(new MouseEvent)` runs the
handler whatever the hit-testing says, so it passes just as happily against an arrow that is
`pointer-events: none`, buried under the HUD, or too small for a thumb, and every one of those is the
bug. It asserts the camera *landed on a mark* — compared against the corners the board was offering,
read in the same task as the arrow's rect — that the taxi was **not** dispatched, and that the host
carries no `can-tap` at 900px wide.

### Off-screen police warning

`game/sirenglow.js`, styled under `#siren-glow` in `index.html`. Red and blue washing in over the
viewport edge a chasing patrol cruiser is coming from, strobing in step with its own light bar and
gone by the time the car is properly in frame.

Same problem as the pointer above and aimed the other way. The drop-off is somewhere the player is
driving *to*, and a pointer is navigation; the siren is something driving *at* them, and this is a
threat they cannot see yet: a patrol that spotted the taxi and is coming for it from wherever it was.

**It is on exactly when the light bar is on, and does what the bar does.** `state.lit` gates both.
On patrol ([the patrol cruiser](traffic.md#the-patrol-cruiser)) the bar swings slowly between red
and blue and so does the wash, eased and at `PATROL_WASH` (0.6) of a chase's strength — *a cop is on
the board*. Once it gives chase both strobe hard — *it is after you*. Driving off after losing you,
both are dark. The probe asserts it directly: nothing with a dark bar ever lights the edge, nothing
lit and off-frame ever fails to, and the patrol wash changes side twice a second against the hunt's
eleven, never in a step.

The strobe comes off `sirenOn()` in `geometry/lights.js` rather than a clock of its own, which is
the only reason the two stay in step. The off colour holds the same low
glow the lamps do (14/90 of the lit one): a hard on/off alternation reads as flicker rather than as
a siren.

Two numbers decide how hard it burns, multiplied:

| | | |
|---|---|---|
| off-frame | `FADE_ON` 0.88 → `FADE_FULL` 1.30 | as a fraction of the half-frame, so 1.0 is the edge exactly. Ramped rather than switched: the cruiser crosses the band in about half a second, so "you can see it" hands over to "it is behind the edge" as a fade. |
| proximity | `GLOW_NEAR` 40 → `GLOW_FAR` 120 | world units, so the wash is a distance read and not just a bearing — full inside two blocks, easing back to a `GLOW_FLOOR` of 0.35 at six. Never to zero: a siren on the far side of the city is still worth knowing about, it just isn't the thing about to happen. |

`q` is the **max** of the two axes' offsets rather than their length, which is what makes 1.0 mean
"on the frame edge" for every bearing — a viewport is a rectangle, and a radial measure calls the
corners off-screen while they are plainly in shot.

Drawn as one fixed full-screen div carrying two radial gradients, centred *on* the point where the
cruiser crosses the frame edge, so a side approach shows half a bloom and a corner shows a quarter
with no per-side special cases. `mix-blend-mode: screen`, because an emergency light adds rather
than tints and over a daylit city an alpha red reads as a muddy filter. That blend is a full-frame
compositing pass, which is why the element is `hidden` outright whenever the wash is off — a siren
is up for a few seconds a minute. Not a three.js light: a real one would mean lighting a city built
for a single global key off a car that is by definition outside the frustum.

Under the HUD at `z-index: 8`, over the canvas and below everything else — this is light in the
world, and washing it across the money counter would read as a UI effect.

**The getaway's frame — `game/robberyglow.js`**, styled under `#robbery-glow` in `index.html`. The
same light put to the opposite use: during a robbery four cop cars hunt the taxi from every side, so
a bearing would be noise, and what the player needs told is *which mode the game is in*. Six soft
blooms of red and blue sit round the frame edge for as long as the getaway runs — each the siren
wash's own radial gradient centred on the edge, `screen`-blended, the same dim floor on the off
colour — alternating colours with their neighbours and swapping on the patrol beat (`sirenOn(time)`)
like the two halves of a light bar. Spots rather than a band round the whole perimeter, which crept
into the play view from every side at once. Peak alpha 0.5 (between the wash's floor and its full
strength, since six are up at once), radius 0.8 of the wash's; the envelope rises over 0.8s when the
robber gets in and falls over 1.2s after the drop-off. `stepLevel` and `frameWash` are pure so
`tools/probe.mjs` can check them.

**The hit cue — `game/hitcue.js`, off by default.** A prototype behind `?hitcue=chip|edge|both`
that says what a bump cost, then goes away (the car itself is the damage gauge,
`game/taxidamage.js`). `chip` is a short bar over the taxi's roof whose lost chunk flashes red and
drains, with ticks at the two damage tiers; `edge` is a red vignette in from the frame edge
(`#hit-edge`), harder for a bigger hit and an emptier car, drawn as a plain multiply-style wash
rather than another screen-blended bloom since the siren and robbery glows already own that edge.
Both run on game time, so a pause holds them.

### The fare marker — `game/faremarker.js`

Where the fare's diamond is, and how it gets there. What its colour *means* is in
[gameplay.md](gameplay.md#the-fares-clock-travels).

It is **scene-level**, not parented to the rider's kerb group: it has to leave that corner and fly
to a moving car, so it owns its own world position for its whole life. The group carries that
position; the crystal inside it only ever bounces, kicks and pulses in local space, which keeps the
two concerns from fighting over one transform.

The **ground disc** ([above](#the-target-disc--geometrytargetringjs)) is a second scene-level group,
separate for the same reason inverted: the crystal's group flies to the taxi and this one has to
*stay* on the pavement until it is switched off, which happens on `beginTransfer`. `setUrgency`
paints both, so the two can never disagree about a level — `tools/probe.mjs` reads the disc's rim,
fill and sweep back alongside the crystal at every step of a drain. The drop-off's disc is painted
from the same level by `game/fares.js`, one module further out, because that one has to survive this
marker flying away from it.

`LIFT` is 7.05 on both ends of the trip, measured from the crystal's **bottom point** rather than
from its middle — which is what kept the headroom fixed when the shape became a plumbob and grew a
longer taper. Over a rider (topping out a little over 3.3) that leaves the point 1.3 units — about
10px at play zoom — of air above their head. Over the taxi (which tops out at ~2.85 including its roof sign) it
leaves ~1.85, and being a little further off is right anyway: the taxi is wide, and a marker tight
to the roof reads as part of the vehicle. One altitude for both is what makes the transfer read as
sliding sideways instead of climbing.

The **flight** is `TRANSFER_TIME = 0.65s` on a cubic ease-out, lofted by `sin(eased · π) · 1.6` so it
arcs across rather than sliding along the pavement. Both endpoints are anchors without the bounce
folded in, so the crystal doesn't jump at either end of the flight.

Four animations share the crystal's local transform and simply add:

| Channel | Driven by |
|---|---|
| `position.y` | the resting bounce, plus `KICK_HOP` × the kick envelope |
| `scale` | the larger of `KICK_SCALE` × the kick envelope and the slice knock (below), plus the panic pulse's `0.15 × (0.5 + 0.5 sin)`, plus `POP_SCALE_DIAMOND` × the [select pop](gameplay.md#the-tap-pops) |
| `emissiveIntensity` | the select pop's light, `EMISSIVE` (0.35) → `HIGHLIGHT_EMISSIVE` (1.05) and back |

Adding rather than switching is deliberate: a level change landing inside the last five seconds
should read as a knock on top of a beating marker, not replace it — and a tap on that same rider has
to answer over both. The pop is the one that touches `scale` and *not* `position.y`: the hop is the
kick's signature, and a pop that left the ground would read as the clock having stepped.

**Each slice the pie loses knocks it.** When the pie steps down an eighth (`pieShown`), the crystal
swells on the kick's envelope with no hop, at a strength set by how many slices are left
(`SLICE_KNOCK`): 8% for the first four steps, then 12%, 17% and 24% as it goes to three, two and the
last slice. Quiet early because the rider rush keeps two or more pies up and seven equal knocks per
clock would keep the board twitching; loud late because those are the steps a player must act on.
Every second step is also a level change, and there the knock and the kick take the larger rather
than adding. The first fill after a spawn only seeds the count. Pie only, off under
`prefers-reduced-motion`, and `?slicepulse=classic` turns it off. The off-screen arrow standing in for
the rider knocks with it — see [Off-screen fare pointers](#off-screen-fare-pointers).

**Everything is a function of sim time**, including the flight and the pulse — no accumulated `dt`
anywhere — because a frozen shot has to render the same frame every time. Both the kick's and the
flight's start times are stamped inside `update()` rather than at the call site, so neither animation
depends on the order `setUrgency`, `beginTransfer` and `update` happen to be called in. `pop()` is
deferred the same way, and there it buys something extra: the rider figure's half of the pop stamps
in the same tick, so both take their zero from one `state.elapsed` and stay on one curve. Each slot
gets a fixed phase offset on the bounce so two fares don't pulse in lockstep.

**It is depth-tested**, because an inverted-hull crystal has to be: with the depth test off it paints
its own back faces over its front ones. So a fare behind a tower is hidden with the tower, on
the kerb and in the car alike. Nothing covers that now: the rider-finder chips used to, with a
countdown of their own per rider, and they were taken out on purpose — see [finding the next
rider](gameplay.md#finding-the-next-rider). What is left is the
[edge arrow](#off-screen-fare-pointers), which says the direction and the clock but not where along
that direction the rider is standing. In the car nothing does either;
the taxi's ghost outline says where the car is, but not how long is left.

The crystal and its hull both have `raycast` stubbed out. The rider's marker and the taxi both carry
an oversized invisible tap target that already covers this airspace — the rider's
[reaches to the crystal's top point](gameplay.md#the-tap-target) for exactly this reason — so
intersecting the crystal would only cost work on every tap.

History: [the markers it replaced](rendering-history.md#the-fare-marker--gamefaremarkerjs).

### The outburst bubble — `geometry/cursebubble.js`

What a [VIP](gameplay.md#vip-pickups) says on their way out of a cab that didn't make it: a red scrap of torn
paper with `%#&@!!` on it, riding over the rider for the two seconds of their bail. It is the shape everyone's
[speech](gameplay.md#speech-bubbles) is on, in the world instead of on the glass (`scrapOutline`).

**It is drawn in the screen plane, by a constant.** The camera never rotates, so facing it is one
quaternion built once out of `RIGHT` and `VIEW_DIR` — `BILLBOARD`, which lives in `game/camera.js`
beside the view direction it comes from and is shared with the markers' tap targets
([gameplay.md](gameplay.md#the-tap-target)). Same property the flyover's streamers use for their
roll, and the reason nothing here needs a per-frame `lookAt`. Everything in the module is
then authored in that plane: local +X is screen right, +Y is screen up, +Z is straight at the
viewer. It also makes the bubble's position trivial — a pure world-Y offset has no component along
`RIGHT`, so lifting it in world Y moves it straight up the *screen* and the tail stays pointed at
the head under it wherever the rider is standing.

**Every mark is geometry.** There is no font in this project and no texture loader, and a
canvas-drawn label would be the one thing on the board that is a picture of writing rather than a
built object. So the six glyphs are strokes: a rotated rectangle helper, a square-blob helper for
the dots, and one annulus for the `@`. The `&` is an asterisk and the `@` a ring with a pip, which
is how a grawlix is lettered rather than typeset — at ~7px per glyph an ampersand's loops are a
smudge and a five-armed star is a mark. The whole thing is ~57px wide at play zoom, which is
comfortably the largest thing the game ever puts over a rider, and it is meant to be: it is on
screen for two seconds and it is the only notice a player gets that a fare has just walked.

Three flat layers back to front — the paper's white fibres, its red face, then
the grawlix in the same white — each `unlitMaterial`, `depthWrite: false`, ordered by `renderOrder` above the
crystal's own pair. **The red is the mass, not the border**: at this size a rim is 2px, and a light mark on a saturated field is
the higher-contrast way round at 7px a glyph. The
strokes are 0.24, because light marks on a saturated field need more body than
dark ones on a pale one to read at the same weight.

The fibres are a bigger scrap with a tear of its own (`scrapOutline(FIBRE)`) rather than an inverted hull: a hull is a
*volume* trick, and on a flat shape its back faces point away from the camera and draw nothing at all.

**The tail is a rim point, not a triangle stuck on the bottom.** The silhouette is one closed
polygon, the torn edge with one long spike pointing down, and it is drawn as
one fan from its middle — so no two triangles overlap. Two overlapping translucent triangles are
invisible at full opacity and then paint a bright seam across the shape as it fades out, which is
exactly when someone is looking at it. Every triangle is hand-wound counter-clockwise seen from +Z
and `tools/probe.mjs` checks the sign of the normal computed *from that winding*, on every face of
all three layers — the lesson the [roadworks ramp](#roadworks--gameroadworkjs-geometryroadworksjs)
paid for, and the one the courier pad's first winding check learned one layer further down.

The spike's tip is where it always was (`TAIL_DROP`), so the lift over the rider's head did not change; the sheet hangs `SCRAP_DOWN` lower
to keep the tail short.

History: [the purple comic bubble](rendering-history.md#the-outburst-bubble--geometrycursebubblejs) (`?bubblepaper=classic`).

### Car motion

Cars get a subtle vertical bounce while driving and **roll into corners** for weight. The roll is
applied with a compensating lift:

```js
lift = Math.abs(Math.sin(roll)) * (CAR_W / 2)
```

Without it, leaning pushes the outer wheels underground. Nothing flat on the road is rolled with the
body — tilting a ground disc into the road z-fights.

**Every body poses with `BODY_EULER_ORDER` (`'YXZ'`, in `util/geo.js`), and the default order is
wrong here.** Three composes `'XYZ'` as Rx·Ry·Rz, which puts the roll *outside* the yaw and so turns
it about the **world** X axis — the body's own long axis only when the body happens to be heading
east. On a north or south street the same number renders as pitch and the lean disappears entirely;
heading west it leans the opposite way. `'YXZ'` is Ry·Rx·Rz: yaw first, roll about the body, the
same lean at every heading.

The two orders agree *exactly* at yaw 0 — which is why [the passing lab](lab.md), whose road runs
due east, cannot show the difference. `tools/probe.mjs` measures the lean at all four headings and
asserts the constant reaches every body that leans. History: [the taxi that leaned on two streets
of four](rendering-history.md#car-motion).

### The city entrance — `game/cityentry.js`

**Off by default** (Tyler, 2026-11-25): the city is standing from the first frame and the run opens
on the garage door. `?entry=classic` brings the wave back, along with the L's own intro (bents
rising, track laid), which rides its levers. Off, no material is patched at all: measured headless
under WebGPU (seed 7, 3 runs each) that is 25 fewer shader modules (247 to 222) and ~0.8 s off
`taxi:ready` (11.0 to 10.2 s median). The ⚙️ panel's City entrance sliders do nothing without it.
Everything below describes the wave as it runs under `?entry=classic`.

When a run opens, the streets and ground are already in place and the buildings and
trees grow out of them in a wave that spreads from the taxi's spawn — the run starts where the
player's car is, and the city builds itself outward from them. Each object rises from the kerb
while it fades in, overshoots its full size (easeOutBack, peak +37%) and settles, with a puff of
dust off each building's footprint as it breaks ground. About two seconds end to end — the
defaults were tuned in the panel below toward quick-and-snappy: a brisk sweep, a 0.3s grow, zero
delay jitter (clean distance rings read as one wavefront at this speed) and a deliberately
cartoon-loud pop, which at 0.3s is over before a subtler one would register. Replay it from the
console with `__taxi.cityEntry.replay()`, or re-aim the wave with
`__taxi.cityEntry.replay(__taxi.traffic.taxi)`.

On iOS in a browser tab — where [the "Add to Home Screen" screen](#the-add-to-home-screen-screen)
parks the run behind its veil — the entrance is skipped outright rather than deferred: a city
that hasn't built yet is a bare street grid under the overlay, which reads as a broken load. The
skip lands before the first frame (see the frame loop in main.js), so that screen always dims a
finished city.

The levers — wave speed, per-object grow time, delay jitter, overshoot, dust strength — are live
uniforms with a **City entrance** section in the ⚙️ panel (`?debug`): every slider replays the
entrance on release, and the panel's settings-JSON export captures the values under
`cityEntrance`, keyed to the module's constants for pasting a keeper back in.

The interesting constraint is that the city is **two merged meshes** — that's the whole rendering
strategy above — so there are no per-building objects to animate. Instead every vertex is stamped
at build time with its building's ground anchor in an `aEntry` attribute (`stampEntry` in
`util/geo.js`), and a vertex-shader patch scales each vertex about its own anchor off one shared
clock uniform. The merge never comes apart; the whole animation is one uniform write per frame.
The per-object delay jitter is a **hash** of the anchor, not an rng draw, so stamping is
geometry-neutral: the city a seed builds is byte-for-byte the same city.

Things the module already accounts for (details in its header comment): composed
`customProgramCacheKey`s so the patch coexists with the SSAO patch; a patched
`customDepthMaterial` so shadows grow with their buildings; a fragment discard while an object is
unrevealed, because a scale-0 building is a flat depth-writing sheet at kerb height rather than
nothing; and `settle()` on the shot path, since a frozen shot would otherwise render an empty
street grid — the same class of bug as the fare discs' `settleMarkers()`.

The dust rides the boost trail's pool in `game/dust.js`. That's a deliberate borrow: the entrance
runs out in the opening seconds, before anything else can be spending slots. One burst per
building (7 puffs, power ~0.9–1.25 by footprint, started most of the way up the size curve) — much
less is invisible at play zoom, where a two-unit cloud is a couple of pixels of haze.

History: [the first dust pass](rendering-history.md#the-city-entrance--gamecityentryjs).

## The "Add to Home Screen" screen

`src/game/homescreen.js`, styled under `#home-tip` in `index.html`. A numbered list of the taps that
install the game, over a city sunk into black, waiting for one tap to start the run. **iOS only, and
only in a browser tab.**

It exists because the icons and the web-app meta tags in `index.html` are already there — launching
from the Home Screen drops the browser's chrome and hands the fixed 3/4 camera the whole screen. In
a tab the bottom toolbar slides in and out as the page is touched, which resizes the viewport
*mid-run* and moves the framing under the player. Every other platform's browser offers installation
itself (Chrome and Edge fire `beforeinstallprompt` and put an affordance in the address bar), so a
screen drawn by the page would be a worse second copy of it; iOS fires nothing and buries the action
in the share sheet, which is why it has to be described in words.

**Detecting it is two questions, each with a trap.** *Is this iOS* — iPadOS 13+ sends a desktop
user-agent, so the UA test has to fall through to `MacIntel` + a touch screen (a real Mac reports
`maxTouchPoints === 0`, since a trackpad is a pointer and not a digitiser). *Is it already
installed* — `navigator.standalone` is the iOS-only flag and the only one older Safari sets;
`display-mode: standalone` is the standard query and covers Safari 16.4+. Either being true means
there is nothing to suggest.

**One list, for every iOS browser.** Current Safari collapses the toolbar behind its own ⋯, so Share
is a menu item there exactly as it is in Chrome and Edge (verified on a device). A second,
UA-sniffed list would be a guess about someone else's iOS version, and naming a first tap that isn't
on screen is the failure it would cause. History: [the per-browser list](rendering-history.md#the-add-to-home-screen-screen). Only the **first** step carries a glyph, because only the first step is a hunt;
everything after it is a labelled row in a sheet the player is already looking at.

**It does not hide the city, it sinks it.** The backdrop is a gradient, transparent at the top so
the skyline and the two HUD counters stay readable, solid black by the time the text starts. Reading
the game through it is what makes the screen a step on the way in rather than a different place —
and it means the black behind the list is genuinely black, with no skyline competing with the one
thing that has to be read.

**It holds the run.** `state.holding` is true from the moment the module decides to show — before
the screen is visible, because it appears a beat after load and a fare spawned inside that beat is
exactly the bug. `main.js` skips `fares.update` while it is set, so nothing spawns and no clock
drains; the traffic keeps driving, which is the point of sinking the city rather than freezing it.
Without the hold a rider would appear behind the black with a 60-second deadline already running,
and a player who read the screen slowly would lose a run they had not started.

**One size drives the block, and it is measured rather than guessed.** The steps are `1em` and every
other size and gap is a ratio of them. `"3. Add to Home Screen"` is eighteen characters of heavy
type that has to hold one line — wrapping it under its own number breaks the second straight edge
the grid exists for — on a 320px phone as well as a 430px one, in a font we do not control
(`ui-rounded` is SF Pro Rounded on iOS and something else wherever this is being developed, and
rounded faces run wide). So the CSS clamp is the *ideal* and `fitToWidth` only ever scales down from
it, against the widest line actually rendered. Measured: on a 390px viewport it leaves the ideal
28px alone under a narrow face and pulls it to 25.5px under a wide one.

**It shows on every load until the game is installed.** Nothing is remembered between loads and
there is no dismissal to persist — the thing it asks for *is* the thing that switches it off,
because installing the game is exactly what makes `isInstalled()` true. A player who taps past it
ten times and then adds it to their Home Screen never sees it again; one who never installs is being
told something that is still true — a show count with a give-up would expire the advice while the
reason for it did not.

`?hometip` forces it up on any platform, which is the only way to lay it out without a phone in
hand; `tools/smoke.mjs` checks both directions of the detection, the step list, the run hold, and
that it returns after a reload, under an emulated iPhone.

## Debug panel

`src/game/debugpanel.js`, behind the ⚙️ button bottom right — only built when the URL carries
`?debug`, `?settings` or `?audio` (or in dev mode, and never in shot mode — `debugMode` in
`main.js`). At small widths the button would sit where the streak counter lives, and it's a tool
almost no player needs to see. Split by cost:

- **Live** — day cycle on/off, day length, time of day, sun colour/strength, ambient fill, fare
  clock, route blend, occlusion strength, the city-entrance levers, the
  [Loco Mode ramp](traffic.md#the-ramp-is-live-tuning)
- **Restart to apply** — car count, written as a URL parameter before a reload

Pretending a rebuild-only value is live would just show a slider that silently does nothing.

Those flags are **debug mode**, and debug mode also plays differently so the game can sit open
behind the panel untouched: the tutorial is skipped, and every fare clock is held for the session
(the same `fares.setPaused` hold the tutorial uses, via `holdFareClocks` in main.js), so no rider
expires and the run never ends on a missed fare. The title screen's tips setting is not touched.

Every section starts **collapsed**, with a search box pinned above them. The code still builds the
panel flat — `heading()` then rows — and `organise()` folds it into sections at the end, so a new
section only has to start with `heading()`. Search matches section titles plus row labels and
button text (every word has to land somewhere, so "loco brake" finds one slider), forces matching
sections open and hides the rest. Which sections the user opened is kept in `sessionStorage` and is
never written while a search is narrowing the panel, so clearing the search restores it. The look
is deliberately a neutral tool style rather than the game's. The sound designer's mix controls
are sections here too ([audio.md](audio.md)); `?audio` opens the same panel.

Touching any lighting control stops the day cycle, rather than letting the next frame overwrite the
change. **Copy settings JSON** exports the live values (not the slider positions, so manual
overrides are captured) for pasting back as new defaults.

Nothing here persists across a reload **except** the Loco Mode tuning, which is stashed in
`localStorage` and restored on the next `?debug` load — see
[traffic.md](traffic.md#the-tuning-survives-a-crash) for why that one is worth keeping and why the
gate matters.

History: [when the button was always on](rendering-history.md#debug-panel).
