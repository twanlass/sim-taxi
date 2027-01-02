# The city

> The grid described here is still what the shipped city is built from, but it is no longer the
> only shape a city can be. `roadnet.js` generalises all of it — see [roadnet.md](roadnet.md) —
> and reproduces this layout exactly, which is asserted rather than assumed.

Everything geometric derives from `src/city/grid.js`. Nothing else is allowed to invent a road
width or a lane offset — the layout stays consistent by construction rather than by three files
happening to agree on the same magic number.

## Coordinates

```js
GRID_I = 5    // block columns → i runs 0..5   (6 under ?city=big)
GRID_J = 6    // block rows    → j runs 0..6, and 6 × 7 = 42 intersections   (7 big)
ROAD_W = 9    // full road width (two lanes): 8 under ?streets=classic
BLOCK = 12    // the buildable footprint between two ordinary streets, on every width
PITCH = 23.3  // BLOCK + ROAD_W + 2 * SIDEWALK_EXTRA, the distance between road centrelines
LANE  = 2.25  // ROAD_W / 4, lane centre offset from the centreline
SPAN_X = 116.5 // GRID_I * PITCH
SPAN_Z        // GRID_J * PITCH, plus what the river's row adds

ARTERIAL_ROAD_W = 11.667   // ROAD_W + 8/3 — a main street is divided, see below
LANE_TO_KERB    = 2.25     // ROAD_W / 8, lane centre to its own kerb, the same on every road
MEDIAN_W        = 2.4      // the planted island between an arterial's carriageways
```

### Street width (`?streets=`)

Streets are 9 units across, a unit wider than the 8 they were for most of the game's life (Tyler,
2026-10-17: "I want to see if it helps gameplay feel less cramped"). `?streets=classic` puts them back to
8; headless tools take `STREETS=`. A 10-unit option, half a lane wider, was tried alongside and
judged too wide.
Two choices travel with the number:

- **The lanes widen with the road.** `LANE` is a quarter of `ROAD_W`, so the extra width lands on
  both sides of every car rather than as a stripe down the middle. The overtake, the weave room, the
  swerve's kerb jink and every turn radius grow with it.
- **The blocks keep their size and the map grows.** `BLOCK` is fixed at 12 and `PITCH` is `BLOCK +
  ROAD_W`, so the island is 5 units wider a side than on `classic`. Taking the width out
  of the blocks instead was tried first and broke 28 probe checks, nearly all for one reason: a
  lane between two junctions is `BLOCK` long, and the roadworks launch, the L train's spans, the
  pond, the helipad and the bank's sightline band were all sized against 12 of it.

The arterial's median gap stays a fixed 8/3 (`ARTERIAL_EXTRA`), so a main street is `ROAD_W + 8/3`
rather than a third wider than whatever a side street is. The New Move cards play a recording per
width (`game/*reel-<width>.js`); `STREETS=classic node tools/uturnreel.mjs --write` films one.

### Sidewalk width (`?sidewalks=`)

A sidewalk is 2.0 units from kerb to wall: the 0.85 every building sets back inside its block
(`INSET`) and `SIDEWALK_EXTRA`, 1.15, added outside it. The extra was 0.75 from 2026-11-29 (room for a
hot dog stand) until 2026-12-28, when there were people out on it (Tyler: "With people now the
sidewalks look pretty narrow. Could we increase their width a tiny bit?"). The blocks keep their 12
units and the pitch grows by twice the extra, as it does for the streets. `?sidewalks=classic` is the
bare 0.85, and any number (`?sidewalks=0.75`) tries that extra. Headless tools take `SIDEWALKS=`.

The walk round a park is its own number, `PARK_WALK` (1.6, and 1.0 at an extra of 0.75 or less),
because a park has no `INSET`: its width comes out of the lawn.

What stands on the walk or is measured in blocks follows these constants: the neighbors' line
(`WALK_IN`), the drawbridge's ramp fill, how far off a cop turns in for the arrest and how far a
photographer shoots from. The donut shop's cruiser stops following at 0.75, or all four of its wheels
would be up on the pavement.

**One slab spans the walk.** Every joint runs across it and none along it (Tyler, 2026-12-28: "Can you
adjust the sidewalk texture tiling so there isn't this vertical joint?"). `city/walkslabs.js` cuts the
walk into sides and corner squares and says in each vertex's paving seed which way the joints go:
`paveWalk` for the ring round a block, `paveRun` for a straight strip (a bank walk, a bridge's
footway). The pattern itself is `paving` in `city/procmat.js`. A new piece of sidewalk goes through one
of the two, or it draws the old square grid with a joint down its middle.

Intersections are indexed `(i, j)` from `0..GRID_I` and `0..GRID_J`, and `lineX(i)` / `lineZ(j)`
convert an index to a world coordinate. The city is centred on the origin **on both axes**, which is
why those are two functions rather than one: the half-spans no longer agree, so `x` and `z` are
genuinely different arithmetic and a single `lineCoord` would silently answer for the wrong one.

**The two counts are named after the index rather than the axis**, and that is not a coin flip.
Every other name in this file already means "runs along X" — `arterialX` is a set of `j` values and
`halfRoadX(j)` is a road's extent in z — so a `GRID_X` would have read as the opposite of what it is.

The size is a gameplay constant, not an aesthetic one. On a desktop the whole city fits in frame,
which is what allows a fixed camera and unambiguous tap-to-select; on a phone in portrait it cannot,
so the camera follows the taxi and the map can be dragged (`attachDragPan` in `game/camera.js`, see
[rendering.md](rendering.md#camera)). The city is 5 × 5 land blocks on an island that feathers into
the sky on every side. It grew to 6 × 6 in #483, with a 2 × 2 central park, the harbor, the north
park, the shores, the west edge's high rises and the horizon filler round it; Tyler took that back
on 2026-10-16 ("The bigger map is bugging me"), and `?city=big` (`CITY=big` headless) builds it.
Every feature that only makes sense on it — those, plus the L's turn west — is off on the 5 × 5.

The extra row is the one asymmetry, and it is **water** — see [river.md](river.md). Land is still a
square (25 blocks); the extra row is what stops the river costing the map a street or a landmark.

## Buildings placed by hand

`BLOCK_SWAPS` in `city/blockswaps.js` puts a chosen structure on a chosen block of one city: on seed
296, E3 is the mission church. Blocks are named by column A to E (`bi`) and row 1 to 6 (`bj`). The
block's own lots are still drawn and then thrown away, the way the roadside block's are, so a swap
moves nothing else. Only an ordinary built block can take one; `planSwaps` throws on any other.

E5, across from the skatepark, has a pair of **brownstones** (`homes` in `BLOCK_SWAPS`, `city/brownstones.js`; Tyler,
2027-01-01: "Place once by the skate park to start"). They are background buildings, so the windows, frames and roof are
the generator's own (`facadeQuads`, `windowFrames`, `lippedCap`), about 300 triangles a house, and the row adds a stoop, a
deep cornice and a brown a house (`PALETTE.brownstone`). `planRow` fits the row to the block's **drawn** kerb (`kerbOf`) and keeps
the walk every building keeps: E5's corner is cut by the Y's curve, and a row fitted to `bounds` stood 1.4 out over
it. A square block holds three, E5 two. The pigeon keeper has the end house's roof ([below](#the-pigeon-keeper)).

Two blocks can trade buildings (`BLOCK_TRADES`; Tyler, 2026-12-30: "Swap these two buildings (this way the cop car at
the donut shop is visible)"). On 296 B3 and C3 do: the donut shop was behind the L train on C3, with its cruiser out of
sight, and the three buildings with the helipad were on B3. Each lot is still built where it was, into the scratch
array, and then again on the other block off a copy of the same draws (`rng.fork`), stretched to fit it (`tradedLot`), so
nothing else in the city moves. `DONUT_BLOCKS` names the block the donut shop is on, since the pick by hash went
elsewhere once the buildings had moved.

A street can be bent by hand too. `ROAD_SWEEPS` in the same file names it, and `city/sweep.js` builds it:
on 296 the street between A6 and B6 leaves its line and sweeps 45° (`angle`) into the south ring road, 9.65 units
further along than it was. A6's park grows out to the new kerb, and B6 is rebuilt as two smaller lots. The
grid indices are the ones they always were, as at the Y. The tight turn round the park's point is no turn
(`tight` in `legalExits`), so coming down the curve is left only; by 30° or less there is room for the right as well. It has to go to `createLayout` as
`sweeps`, since the road network is baked in there. Its mouth has a zebra and a stop line of its own
(`streetMarkings`, city/markings.js).

The river can be bent by hand as well (`RIVER_BENDS`, [river.md](river.md#the-bend-past-the-west-ring-road-handmapclassic)).

A loading bay is cut into the land beside the same road, south of the river (`LAY_BYS`; `city/layby.js`; Tyler, 2026-12-30:
"lets add a little loading zone here"): the kerb swings 5 units out and back over 37, painted green along the straight,
and the walk goes round behind it and straight on south into the fog. Its asphalt is the slab's own (`bendNotch`, ground.js),
the fog has a clearing round it (`FOG_LINES`), and the taxi drives in at road height (`inBay`). No lane goes in, so
the traffic drives past.

Two lots stand outside the west ring road on 296 (`EDGE_LOTS`; Tyler, 2026-12-30): the police station
(`city/policestation.js`) across from the gas station, at the end of the bend's land, which stops on the line of A2's
kerb (`bendLand`, grid.js), and the factory with three sheds round it across from A1 and A2, on a kerbed yard of its
own with pavements 2 deep, as the city's are. An alley runs between the two, shut off by a chain link fence
(`city/chainlink.js`; Tyler, 2026-12-30: "add a lil chainlink fence between the buildings") that the taxi cannot get through. The station is an old New York precinct house, brick over
three stone arches with Cloud City's flag flying on its roof (`city/cityflag.js`), and a stone garage beside it with two tall blue doors; its lamps glow, its flag moves and its two parked cruisers are models of their own, so those are not in the
city's mesh (`createPoliceYard`). The sheds come from the industrial kit (`city/lots/kits.js`). The buildings are merged into the city's mesh, so they
rise with it and the taxi hits them. No road reaches them, so nobody hails or is dropped off there. The fog of war
comes in to the backs of both (`FOG_LINES`, [below](#the-fog-line)), and their roofs stand up out of it.

A row of five lots stands past the north ring road on 296 (`north` in `EDGE_LOTS`; Tyler, 2027-01-01: "extend the grid one
row here"), one over each of A1 to E1. The robo-taxis' depot is on the first
(`city/robodepot.js`): a car's nose lifted like a hood over a ramp down to the fleet, in a real hole in the ground (the lot's
`pit`) that opens through the kerb onto the street, which the taxi cannot drive into. The robo-taxis come and go by it ([gameplay.md](gameplay.md#robo-taxis)). The hospital
(`city/hospital.js`; the same day) is on the last two: a white building with a tall coral sign on the one, a round-cornered wing with a helipad
on the other, and a glass bridge over the street between them. The bridge is a mesh of its own, out of the city's, because the
taxi's walls come off a height field of that and would close the street under it. [The ambulance](traffic.md#the-ambulance) is parked under it. The glass is one
unbroken strip a floor, on the skyline's window shader with its streaks of sky and no rooms behind. The two lots between are bare kerbs so far. The streets between them carry the city's own on, with one more
behind (`northRowGround`, ground.js). They are road row -1 of the
[network](roadnet.md#the-north-row), so traffic runs on them and the taxi can be sent there, but nobody hails and no race or roadworks is staged
there while the lots are empty. The L and the fog line run on north past them (`coastNorth`, `FOG_LINES`).

`?handmap=classic` turns off everything placed by hand; `?handmap=trades` keeps only the traded blocks. The
[native app](native.md#the-map-shaped-by-hand-port-of-1185) has all of it, baked.

### Shaping the bends in Edit mode

`?dev`, Edit (`I`), **Shape the map** (Tyler, 2026-12-30: "can you give me a tool to adjust the bend /
curve?"; `game/mapshape.js`, dev server only). The river has three handles, for where it starts to turn, how
steeply its middle runs and how far down it goes, a pair of small white ones on the banks at each of those
for how wide it is there, and the street has one, for where it meets the ring. The
sliders say the same things and one more: how round the river's turns are.

A drag moves an outline. **Rebuild** reloads the page to build the city in that shape and puts the camera
back: the roads, the trees, the collision and the boats are all made from these numbers at boot. The unsaved
numbers wait in localStorage (`SHAPE_STASH`), read only under `?dev` on the dev server. **Save** writes them
into `city/blockswaps.js` and "Reset all to source" drops them.

The river is held clear of the ring road, wide enough for a barge (9.5 at least) and round enough for both
its turns (`fitBend`, sandbar.js), so moving one slider can move another. The street goes from 10° to 46°: at 48 cars cut 1.7 units across the
junction to the next corner (`SWEEP_LIMITS`).

### The fog line

**Fog line**, beside Shape the map (Tyler, 2026-12-30: "can you make a tool so I can edit the fog boundary line?";
`game/fogshape.js`, dev server only). The fog of war keeps to a loop of points round the whole city (`FOG_LINES`,
`city/blockswaps.js`) and the tool drags them: press on the line to put one in, right-click or Alt-click to take one
out, ⌘Z to undo, **Whole map** to fit it on screen. The fog moves under the drag. The trees and the grass keep out of
the fog as it was when the city was built, so **Rebuild** replants them. Every drop is kept in `SHAPE_STASH`, and
**Save** writes the loop into the source. How the bank is measured from it is in
[rendering.md](rendering.md#the-fog-of-war--gameedgefogjs).

**The taxi's wall goes with the line**, 5 units past it (`FOG_PAST`, game/freedrive.js; Tyler, 2026-12-30: "does
collision follow the fog line?"), read off the same map as the shaders, so it moves under the drag too. The roads are open
whatever the line does, and nothing stops it being dragged in over one: the first wisps are 7 units inside it.

### Placing destructibles

**Destructibles**, beside the Fog line (Tyler, 2026-12-31: "Add support to our ?dev editor to place destructibles";
`game/propplace.js`, dev server only). Pick a hydrant, a wood fence, a mailbox, a hot dog cart, a newspaper box, a sandwich
board, a café table or a bench and click the map: the thing itself is there at once, and Play drives into it. The white
dots are the ones the generator stood and the orange ones were put down by hand. Drag a dot to move it, **R** turns it (not a mailbox or a newspaper box, below),
right-click or Delete takes it away, ⌘Z undoes, and a dashed dot is one taken away, which a click puts back. A
fence has a white grip at each end for its length.

A hydrant, a mailbox, a newspaper box and a cart let go near a kerb stand at it and face the road (`kerbSpot`; Shift
holds that off). The kerb is read off the road itself, so a curved one works like a straight one. A mailbox and a newspaper
box have no Turn: wherever they are put, Shift or not, they stand parallel to the nearest kerb (Tyler, 2026-12-31: "instead of
a turn option, can we simply have newspaper + mailbox auto paralell w/ the curb?"). Nothing goes on a road, since the traffic would drive through it, or in the water or a wall. The
outline goes amber where a building or a tree is in front of the spot.

**Save** writes `PLACED_PROPS` (`city/blockswaps.js`): `add` is what was put down and `gone` what the generator stood and
a hand took away, so moving one of its own is a row in each. Both go over the planners' answers (`createPlacedProps`,
`city/placedprops.js`) and not into them, so one hydrant put down moves none of the others. The numbers wait in
`SHAPE_STASH` until then. **Rebuild** is only for the people on the pavement, whose walks are planned round everything at boot.
Opening the tool stands up whatever the run had knocked over.

The [native app](native.md) has what is saved once `npm run bake:native` has run ([Re-baking](native.md#re-baking)). `tools/worldstate.mjs` reads the first three street props
off the kit as the generator's cart and two mailboxes, and stops if one of those was moved or taken away.

### The collision view

**Collision**, beside Destructibles (Tyler, 2026-12-31: "can we add a collision view to the editor?";
`game/collisionview.js`, dev server only), paints what stops the taxi over the city, by colour: buildings, the breakable
graveyard wall, trees, what is parked, water, and the edge of the map. It is the free-driving collider's own field, so paint
over nothing is an invisible wall and a wall with no paint is one the taxi drives through. Paint lies on the ground: a
building's is at its foot. The destructibles are outlined in yellow where they stand, and the L's columns are dashed, since the taxi
is steered round those.

The circle on the taxi is what walls stop, and the faint white line is as far as its middle gets. The dashed box is what
smashes things. It stays on under the other tools and in Play, and follows the drawbridge's arms, the graveyard wall and the fog line.
Other traffic is not in it. `?driveviz=walls` ([testing.md](testing.md)) is the same field as lines.

## Direction encoding

Directions are `0..3` meaning `+X, +Z, -X, -Z`. The ordering is chosen so that:

```js
rightOf(d)   = (d + 1) % 4
leftOf(d)    = (d + 3) % 4
opposite(d)  = (d + 2) % 4
isXAxis(d)   = d === 0 || d === 2
dirSign(d)   = (d === 0 || d === 1) ? 1 : -1
```

Every turn lookup table this would otherwise need disappears. If you add a direction-dependent
behaviour, express it in this arithmetic rather than a `switch`.

`laneOffsetCoord` places a car on the right-hand side of its travel direction (right-hand
traffic), and `entryPoint` / `exitPoint` / `turnControl` give the three points of the quadratic
Bézier a car follows through a junction.

## Legal moves

`legalExits(dIn, i, j)` is the single authority on where a car may go. It enforces three things:

- **no U-turns** — which is why routing has to plan over *directed* states; see
  [gameplay.md](gameplay.md#routing)
- **the map edge** — you cannot leave the grid
- **closed segments** — a road inside a park district genuinely does not exist

Because it is the only source of truth, closing a road automatically affects ambient traffic,
route planning, and the connectivity assertions in the probe, with no extra plumbing.

## Divided arterials, and the planted median

An arterial is **a third wider** than an ordinary street — 10.67 kerb to kerb against 8 — and every
bit of the extra width goes into the middle. The two carriageways sit exactly where they would on an
8-unit street *relative to their own kerb*, and what opens up between them is a 2.67-unit centre
strip with nothing driving on it.

**Measuring from the kerb rather than from the centreline is what makes this cheap.** Every tuned
number in the sim that involves the edge of the road is a distance from the lane centre outward —
the pull-over that rides a car up onto the kerb at 1.15, the 2 units of weave room, the façade line
a pulled-over car must not reach — and all of them survive untouched. `LANE_TO_KERB` is the invariant,
and `tools/roadnet.mjs` asserts it on every edge in the network. What did have to move are the
numbers measured *across* the middle: the overtake
([traffic.md](traffic.md#on-a-divided-arterial-it-is-a-wider-swing)) and the police dodge.

It also gives the map a hierarchy you can read at a glance from a fixed camera, which is what the
arterials were always for and which a 64% green share alone could never show.

Four functions in `grid.js` carry it, all keyed on the line index:

| | |
|---|---|
| `halfRoadX(j)` / `halfRoadZ(i)` | how wide that road is |
| `laneOffX(j)` / `laneOffZ(i)` | how far its lanes sit off the centreline |
| `junctionReach(d, i, j)` | how far the junction box reaches along d — the **crossing** road's half-width, not this road's |
| `medianRuns()` | every stretch of planted island in the city |

`junctionReach` is the one with a trap in it. Where nothing crosses — a park closure can leave a
junction with only the road you are on — the box is this road's own half-width, because there is no
carriageway to clear. That case used to be invisible: with every street 8 wide the two answers were
the same number. `roadnet.js` reaches the identical conclusion from the arms it can see, which is
what keeps the two models equal at 1e-9 instead of adding a third documented difference to
[roadnet.md](roadnet.md#two-differences-on-purpose).

### The island

`medianRuns()` returns one run per gap between junctions, skipping any road a park district built
over, stopping `MEDIAN_END_GAP` (1.8) short of each junction box — that is where the turns cross,
and where the double-line paint takes over from the island. A run comes out 8.4 units long between
two ordinary streets and 7.07 where the two arterials cross each other.

It lives in `grid.js` rather than in `ground.js` because two systems have to agree on it exactly:
`ground.js` lays the kerb and the grass, and `props.js` plants the trees standing on it.

`MEDIAN_W` is sized off what has to stay clear, not off the 2.67 the widening opens up. A car in its
lane has its inner flank at `laneOff − CAR_W/2` = 2.48 from the centreline, so 2.4 of island leaves
1.28 of asphalt shoulder either side — enough that the strip reads as an island *in* a road rather
than as two roads with a gap. Widen it and the police dodge has to come down with it; the probe
asserts that nothing but a passing taxi is ever over one.

The ends are **stadium caps**, not square corners. At 2.4 across and eight long, a square-ended
planter reads as a kerbstone dropped in the road.

### Flowers, not park trees

The *park* tree was the first thing planted there and the camera is why it is not there now. It
looks down at 33°, so anything of height h hides the ground within `1.54h` behind it — and what
sits behind a median is the far carriageway of the road the player is most likely to be driving
down. That lane centre is 3.33 across, which is 4.71 along the view diagonal; even a stunted
2.9-unit tree with a 0.9 crown reaches about 5.7, so it passed in front of cars over there for
roughly half of every block.

A flower bed tops out **0.54 above the island**, 0.89 above the road, which casts 1.4 of occlusion
against the 4.71 it would have to reach to touch the far lane. The question stops being "how often
does this hide a car" and simply goes away. It also suits the strip better: a median is a planter,
not a verge, and bedding is what a city puts in one.

### And a small tree in some of the bedding

Sixty per cent of islands carry one or two small ornamentals standing in the flowers — two on an
8.4-unit run, one on a 7.07 — planted on the island's **spine** rather than at their host bed's own
centre, because a bed may wander up to `BED_ROOM - footprint` off the middle and every unit of that
spent toward the far carriageway comes straight off the sightline budget below. They are the park's
tree (`treeParts`), on a leggier `0.5` trunk so the canopy clears the mound it grows out of, at
`MEDIAN_TREE_H` = **1.65–1.95** against the park's 3.4–5.6.

That height range is the whole feature. It is set off a measurement of the *built geometry* rather
than off `treeShape`, because two things reach further than `crownReach` reports — the crown's
extra lobes sit up to `0.5r` out with a radius of their own, and `jitterVertices` throws every
corner another `0.1r` — and together they are worth about a fifth of the clearance.

**A jitter tail has to be found by sampling the generator, not by looking at a city.** The lobe
offsets and the vertex jitter are three independent draws deep, so the furthest vertex the
generator *can* produce sits a long way out from the furthest one twelve cities happen to contain:
116 real trees reach 2.98, a thousand at the top of the range reach 3.20, twenty thousand reach
3.23. The first cut took the 12-city figure for the worst case and set the range at 2.1 — where the
tail casts **3.45** and crosses the lane, on a city nobody had generated yet. `tools/probe.mjs`
therefore checks both: the real planting over 12 cities, and a thousand trees built at the top of
the range.

What it holds to is better than the lane centre anyway. The bar the range was picked against is
ground at 3.33; the number that matters is that nothing a whole unit above the road is shaded past
**2.15**, while the far lane's near flank is **2.48** out. No part of a car above knee height is
ever behind one of these. The crown stays over the island too — 0.75 off the spine at its widest
against 1.05 of grass — so it never hangs over a passing truck.

The trees are drawn in a **second pass**, after every bed in the city has been planned. Not for
readability: a draw taken inside the bed loop would have reshuffled every bed downstream of the
first island to grow one, and this way the bedding a seed already had stayed exactly where it was.
Same argument the beds themselves are planted after the parks for.

**A single flower is not a thing this game can draw.** At play zoom 1 world unit is 7.7px, so even
a scaled-up bloom is three or four pixels and a stem is nothing at all. What has to read is the
*bed* — a 1.1–1.6 unit patch of colour against the island's grass — so `flowerBedParts` spends its
geometry on a foliage mound wide enough to see and packs blooms over it, rather than on stems
nobody resolves. Twenty to thirty of them per bed, which at radius 0.16 comes to **twice the
mound's own plan area**: they pile over each other and the green survives only where the mound
shows past them.

It took three passes to get there and the direction was the same each time. The first was two beds
an island of 7–11 blooms at radius 0.10, and at play zoom that is a shrub with dots on it. Density
and size are what this reads by; the mound is only the thing holding them up.

Four to six beds an island, spaced rather than scattered, for the same reason the park benches are
([above](#benches-and-one-statue)) — but at a 1.0 pitch against beds 1.1–1.6 across, so every one
of them overlaps its neighbours. That is the point. The "bed" stops being a discrete object and the
island reads as planted end to end, which is what a central reservation looks like; overlapping
mounds get it with no second kind of geometry, and the wasted interior faces are a one-off merge
cost rather than a per-frame one.

A bloom is an **octahedron**, not the icosahedron the mound uses: 8 triangles against 20, and at
three pixels the two are indistinguishable. The city carries ~1,300 of them, so the choice is most
of the props mesh — measured at this density, 118ms and 16.4k triangles against 166ms and 31.8k.

`planMedianBeds` is split out and exported the way `planParkFurniture` is: placement is the part
with a rule in it, and the rule — no bed may overhang its island's kerb into the carriageway — is
invisible once the props are merged into one mesh. The probe sweeps it over seeds, because the bed
that would escape is specifically the widest one on the narrowest island.

**Two different things can be a bed's outermost point, and which one wins changes with its size.**
The mound reaches `radius · 1.14` once `jitterVertices` has thrown its corners about; the rim
blooms reach `0.82 · radius + BLOOM_R`. The mound is wider on a big bed and the blooms are wider on
a small one — scaling the flowers up put them 0.016 past it at the bottom of the size range — so a
footprint taken from the mound alone lets a small bed's flowers hang over the kerb, which is the
exact thing the bound exists to prevent. `footprint` is the max of the two.

### The bloom palette is the free space on the wheel

Blooms are drawn per *flower*, not per bed, so one bed carries four or five colours. A bed used to
be one species, which is the tidier thing for a city to plant and the duller thing to look at: at
this size the whole payload of a flower bed is that it is many colours at once, and a monochrome
one is a coloured lump.

Which colours is not a taste question here. Measured where `getHSL` measures, the urgency ramp runs
1° → 126°, the taxi sits at 34°, the route yellow at 46°, the courier cyan at 192° and the VIP
purple at 260°. Requiring 20° of clearance either side leaves exactly four windows — 71–106°,
146–172°, 212–240° and 280–341° — and the first two are unusable for a different reason: they are
greens, and a green flower on a green mound on green grass is a flower nobody sees.

So the planting lives in the other two: blue at 223–230°, then violet, magenta and pink from 287°
round to 331°. Nearest approach to anything the player acts on is **27°**, and the loudest bloom is
0.66 saturated against the 0.86–1.00 of every marker on the board. `tools/probe.mjs` asserts both,
the same way it asserts the roadworks orange. That the range comes out cool and slightly wild is a
consequence of the constraint rather than a choice, and it happens to suit municipal bedding.

### The elevated train (on by default, `?ltrain=classic` to compare)

`game/ltrain.js` stands a Chicago-style L over the city's two arterials: in off the north park
down the **north-south** one's median, a quarter turn right at the **east-west** one, and out west
along its median, through the [west edge](#the-west-edge-high-rises-default-westedgeclassic-to-drop-them)'s
high rises and off the island. A steel deck on a column at each nose of every planted island, one
track, and one four-car train that crosses the city, waits off the end, and comes back the other
way. `?ltrain=classic` takes it out; shots `ltrain` and `ltrain-far` turn it on even then, framed on
the corner. Tyler, 2026-10-14: "make a right turn and head out of town through the west side high
rises. Doesn't make sense fading off into the ocean." `?ltrainwest=classic` keeps the straight
north-south line it replaced, and `?lroute=classic` the east-west one before that
([rendering-history.md](rendering-history.md#the-l-trains-route)).

- **Built along a path.** The geometry, the train and the timetable all work in `a`, distance along
  the line (0 at the middle of the curve, growing towards the north end), and `o`, the offset across
  it towards the camera. `planLTrain` turns the line into straight pieces and one quarter circle;
  `plan.world(a, o)`, `plan.frame(a)` and `plan.alongOf(x, z)` convert. Lengthwise members are swept
  along it (`sweepBox`, every triangle's winding checked against its face), cross members and bents
  are turned square to it, and each car stands on the chord between its two trucks.
- **The corner is a quarter circle across the junction, on no columns of its own.** Nothing stands
  in a junction box, so the curve runs from the far nose of the island on one leg to the far nose on
  the other: radius 13.65, a 21.4 span, the near noses dropped because they would stand under the
  curve off its centreline. 5.2-unit cars on 13.65 is the ratio of the Loop's tightest curves; a
  car's middle bows 0.11 in and its ends swing 0.13 out, and the probe walks every car round it
  (worst corner 1.00 off the line against the deck's 1.35). The inner edge comes about 0.5 over the
  corner of the block inside the curve, 6.4 up. Where a park district has closed the road next to
  the junction (about 1 city in 12), a bent stands on its lawn at the curve's end instead.
- **Out west it keeps the city's rhythm.** The west edge's streets have no islands, but the line
  stands a bent where each nose would be, so the spacing does not change at the ring road. The first
  stands on the centreline just behind the barricade, which leaves its middle cone out
  (`RAIL_CLEAR` in city/westedge.js). Past the far column it carries on at `OFFSHORE_PITCH` and
  dithers out with the coast. The coast fade tests all four coasts (`uLCoast`), since the line
  leaves over two of them.
- **The river.** The east-west arterial is always north of the river, so the turning line never
  crosses it and has no truss. Under `?ltrainwest=classic` it does: the bents either side stand 34
  apart, and any straight span past `TRUSS_FROM` (20) gets a through Warren truss standing up past
  the train's roof, its own mesh on a plain material that never fades (Tyler: "don't do any truss
  fading"). Wherever a truss stands it casts **no shadow**: its web's diagonal bars striped the
  garage's yellow wall in half the cities and read as z-fighting on a phone (2026-12-12). The deck and
  columns still cast. `planRiver` still keeps the drawbridge's leaf off the north-south arterial's line
  ([river.md](river.md#which-crossings-bridge)), so the bridges are where they were.
- **Off the north end** it runs on over the north park (`NORTH_PARK_DEPTH`, `coastNorth()`) and
  fades past it; off the west end it fades between the far column's towers.

- **The median is why it is on the arterial.** It is the one strip running the width of the city
  that no car drives on, so the columns need no clearance rule of their own: `planLTrain` reads
  `medianRuns()` and stands a bent `COLUMN_NOSE` in from each end. A park built over the arterial
  leaves a gap with no island, and the deck spans it on the bents either side.
- **One track over the median**, deck 1.35 off the centreline, on a T cap with knee braces. A
  double-track deck spanning both carriageways read well but covered three times the road. It is
  open steel (girders, stringers, floor beams and ties, no slab). The probe still holds the cap's
  underside (5.35) above the box trucks and the street lamps, so it can be widened again safely.
- **It is high (deck top 6.4) on purpose.** The first cut was low (3.3) and over the median only,
  because anything `h` tall hides about `1.09h` of ground behind it on each axis. At play zoom it
  read as a railway cut through the city at street level. What hides more now is paid for by the
  fade: every visible fare pin is projected up its sightline to the deck and the deck dithers out
  there (`FADE_*`), measured from the kerb corner the pin stands on: from the middle of its junction, as it
  once was, the hole opened beside the ring and left the ring covered. The taxi is not one of them: it has its ghost outline, which traces it through
  the deck as it does through a building, so the deck stays solid over it (`?trainfade=classic`
  thins it over the taxi too, as it used to). Off the island it dithers out the same way, a little ahead of
  the ground's own fade, which reads as gone sooner than its alpha says.
- **Wheel sparks** every few seconds off one truck, through the shared spark pool with its floor
  set to the road, so they fall through the open deck. Only at speed and only over the island.
- **Lamps** (`?trainlights=classic` for the unlit train): two headlights low on the leading end,
  two red tail lamps on the outer corners of the trailing one. Always lit and in the bloom, like
  the cars' pods. The two pairs are one group turned half round when the train runs west, since
  the train is symmetric. In the rain or after dark the headlights throw the cars' additive cone at
  1.5x, faded off the island from the nose's x because a cone has no dither.
- **Its own intro** (`?trainintro=classic` for the old one, which grew the whole line from its
  middle with the city's wave). The bents rise like the buildings, on the city entry's wave and
  levers. Once every bent on the island is up, the spans drop `DROP_H` into place one at a time
  from the end nearer the taxi, dithering in. It is a vertex patch on the deck and column meshes
  (`aLIntro`), carried into the shadow and AO depth passes, and the timetable holds the train
  until the line is built. The spans come from `deckSpans`, so a rerouted line keeps the stagger.
  For a still of it, `?shot=ltrain-far&introAt=2` freezes the intro two seconds in.
- **Not done:** no stations, and no sound (the rumble hook is commented in `ambientLevels`).

### The north park (default, `?northpark=classic` to drop it)

`city/northpark.js`: past the north ring road the apron gives way to a stone wall with gates, a lawn
with a lake and a loop of gravel paths, and trees thickening north into a wood that the lawn fades
out behind (`lawnFade`), so the map ends in green. Tyler, 2026-10-13: "a big park (think Central
Park). From game view will just look like map ends there at a park."

- **Scenery only**, the harbor's terms: outside the ring road, so no street, block or junction moves;
  its own rng stream (`seed + 53`). Trees are the shared `treeParts`, and their crowns go to the
  canopy fuzz with the rest.
- **The lake is the river's water** (`patchLakeWater`, `city/riverwater.js`): the duck pond's
  compose, with its shelf measured off the lake's lobed ellipse and the river's own reflection and
  lip (the pond's darker tuning left a lake this size a flat sheet). It shipped as a flat disc and read
  as paint beside the canal; every body of water wears the one shader (CLAUDE.md, checked in the
  probe). `?water=classic` keeps the flat disc.
- **Nothing in it hides the city.** The camera looks north-west, so everything planted there is
  up-screen of the streets.
- **The L's line runs over it.** Trees and the lake keep `TREE_CLEAR_RAIL` off the line and the wall
  breaks for its columns. `NORTH_PARK_DEPTH` lives in `grid.js` because the map's north edge
  (`coastNorth()`) moves with it.
- **The drives** (`?parkdrive=classic` to drop them): a rainbow of asphalt off the ring road through a
  break in the wall, round a statue on a lawn island, with three yellow pylons shutting each mouth.
  Tyler, 2026-10-14: "purely decorative and shouldn't be part of the traffic map", so it is not in
  the road network and no fare stands on it. `placeDrive` squares it on to a street meeting the
  ring road, so that street ends on the statue and its junction box falls between the two mouths.
  There is one each side of the L ("Add one to either side of the train"): on each side, the
  street nearest the line that is clear of it and of the lake's loop. Where the loop covers every
  street on a side, the lake slides along the wall the least distance that frees one; when the L
  runs down the middle street that can't be done and that city gets one drive (3 seeds in 40).
  Gates and trees keep off the drives, and they are built last.
- Hand-written triangles (paths, lake, shore, fade, drive) go through `upTriangles`, which computes each
  normal from the winding and flips any that face down.

### The west edge high rises (default, `?westedge=classic` to drop them)

`city/westedge.js`: past the west ring road the island carries on for two more columns of blocks on
the grid's own pitch (`WEST_COLUMNS`, `WEST_REACH` in `grid.js`, which moves `coastWest()` out by
40). Every street running along X carries on west to the coast with its own paint, and is shut where
it leaves the ring road by the roadworks' trestle (`barricadeParts`) and a row of cones. Tyler,
2026-10-14: "start some high rises and sky scrapers. Have through streets visually continue but
block them off from the game grid with construction barriers."

- **Scenery only**, the north park's terms: no lane, junction, fare or car is out there and the road
  network never hears of it; its own rng stream (`seed + 59`). The towers are `buildHighRise` in
  `city/buildings.js`, the city's own tower with a height handed in, so the setbacks, façades and
  shopfronts match. They rise in the entrance wave and Rain Mode lights their windows.
- **Two heights.** The near column stays under the city's `SKYLINE_CEILING`; the far one is the
  skyline, 22–33 to the parapet, glass and slate mostly, some with a mast. Nothing reaches past
  `WEST_SKYLINE` (38).
- **Nothing out there can hide the city, at any height.** The sightline off any point climbs toward
  +x+z, away from the west edge, so a tower west of the ring road's kerb is always drawn *behind*
  the streets. `tools/probe.mjs` fires rays from the ring road at taxi height to hold it.
- **The aircraft go round or over.** The aeroplane cruises at 48 rather than 30, so its belly clears
  `WEST_SKYLINE` by 4.6 at the bottom of its jitter. The two helicopters fly at 22, under the far
  column, so neither starts a leg west of `WEST_CLEAR_X` (its east kerb) plus `WEST_MARGIN`: the
  rooftop chopper flips its approach end for end, the police helicopter swings a westerly entry
  round to the north and never leaves westward. The clouds' keep-out takes the far column as a
  third box (`KEEP_OUT` in `game/clouds.js`).
- **The river runs through it.** The channel's walls, walk and railing run on to the new coast
  (`channelWest` in `city/river.js`) and the water shoals and fades there, so boats sail out between
  towers. The new north-south streets stop at the embankment; there are no bridges out there.
- **The camera can pan a little further west** (`PAN_LIMIT_WEST`, half the reach), to look up at the
  skyline.
- **The northwest corner** (`?westcorner=classic` leaves it open ground): the two columns carry on
  north of the north ring road for two rows of blocks (`cornerBlocks`), with mid-rises only (7–15,
  under `SKYLINE_CEILING`, so the helicopters need nothing new). The west ring road carries on north
  between them and the park, shut where it leaves the ring by a trestle and cones (`northClosure`).
  The park gives up its west strip to that street and starts at its far kerb, behind a pavement and
  a wall of its own, and its lawn feather no longer runs west: that feather is what spilled green
  across the asphalt. The ground there is an asphalt patch laid 0.03 under the slab, filling the
  slab's rounded corner, with its own feather off the west and north (`patchFade`). Tyler,
  2026-10-14: "fill in this corner with another some mid rise buildings and smooth out the park
  transition."
- **Past all of it the city carries on into the haze** (`city/horizon.js`, `?horizon=classic` for the
  bare edge): plain towers on the grid's pitch past the west towers and past the north park, fading
  into the sky. See [rendering.md](rendering.md#past-the-edge-of-the-map--cityhorizonjs).

## Layout: what a block *is*

`layout.js` decides each block's identity before anything is built, so ground, buildings and props
all read one decision rather than each rolling their own dice and disagreeing.

**Density falls off from the centre.** That's what produces a downtown instead of a uniform mat of
identical towers, and it makes parks more likely out in the cheap suburbs.

**Arterials.** One road per axis is marked as an arterial and handed to `configureSignals()`. They
take a larger green share, which gives the map a fast/slow grain worth learning, and they are
[wider](#divided-arterials-and-the-planted-median). See [traffic.md](traffic.md#arterials).

They are decided **first**, before anything else in `createLayout`, because a wide road takes its
extra width out of the blocks either side of it and `blockBounds` cannot answer until
`setArterialLines` has been told.

### Scale: what is oversized on purpose and what was not (`?scale2=classic`)

The vehicles are drawn big and that is the design: a car is 3.68 long and 2.07 tall, the taxi 4.07
by 2.47, and lanes, collision envelopes, the Loco moves and every tap target are built around those
numbers. The scale pass (2026-11-30) measured everything against them and moved only what had been
sized for a much smaller car:

| | Before | Now |
|---|---|---|
| People (`PERSON_SCALE`, geometry/person.js) | 3.32 tall, 1.34× the taxi | 2.72, 1.10× |
| Ground storey / shop door (`GROUND_H`) | 2.4 / 1.95, door 0.59 of a rider | 3.4 / 2.95, rider plus a tenth |
| Least one-storey building (`ONE_STOREY_MIN`) | 3.1 (73 of 291 under the box truck's 3.5) | 4.3 |
| Gap between neighbouring shops (`PARTY_INSET`) | 1.7, median front 3.6 against a 4.07 taxi | 0.4, party walls blind |

Real-world ratios were not the target: a real shop storey is ~2.5 car heights, and every unit a
one-storey shop gains hides 1.54 more units of street behind it from this camera. The pass goes about
halfway, and the street-side `INSET` did not move, so every sightline measured off a street face
(the kerb marks, the bank's band, the garage door) holds. The courtyard's front wings (the `?courtyard=classic`
ring) and trees rose with the ground storey so the probe's bare-trunk check still holds.

## The courtyard block

One block a city is hollowed out (`buildCourtyard` in `city/buildings.js`). Since 2026-12-04 it is
an **L of the two back wings** (-X and -Z) round an open yard, with the two camera-facing sides
closed by a railing on a low plinth, brick piers, and a gate on the longer run. Inside: a cooler
grey paving (`courtPaving`), a raised lawn bed with a stone edge holding three to five trees, and a
bench on the front walk of each open side, looking out toward the gate and the camera. The wings'
inner faces are the building's front now, so each gets its own shopfronts and door onto the yard.

Why it changed: a wing of height h hides 1.54h behind its inner face from this camera, so the old
ring's front pair, even stepped down to one storey, hid the lawn and most of every trunk, and the
block read as a lumpy box with a shrub on the roof (Tyler: "remove the camera facing buildings and
just expose the courtyard"). With nothing in front of it the yard can take thicker wings
(2.3–2.9, against the ring's 1.6–2.1 that were thin only to buy width between two pairs) and still
be wider than the ring's ever got.

The railing's top rail is at 1.29 on purpose: Joystick mode treats anything over `FREE_SOLID_H`
(1.2, `main.js`) as a wall, so a free-driving taxi stops at the fence rather than driving into the
flower bed. `?courtyard=classic` keeps the ring.

## The depot block

`city/garage.js`. One block per city is `type: 'garage'` instead of `'built'`, which takes it out
of the tower generator's hands (`createBuildings` only walks `'built'` blocks) and leaves it for the
taxi's own depot: a single-storey shed at the back of the block with a roller door on the street, a
3-unit forecourt that is simply the block's own pavement, which the taxi drives off over the plain kerb in
[the opening vignette](gameplay.md#the-opening-vignette). It is painted in the cab company's own
colours and carries a neon taxi sign on its roof — see [the livery](#the-livery) and
[the sign](#the-roof-sign-and-what-is-derived-from-it) below.

**A whole block, not a lot.** The depot needs a forecourt to pull out of, and the generated city
only leaves 0.85 units of pavement between a façade and the kerb — a car pulling out of a door that
close is over the lip before it has straightened up. Reserving a footprint *inside* a block also
does not work, because `splitLot` divides the block afterwards and will happily put a tower on the
sliver left over.

**Chosen at the end of `createLayout`**, after every other draw in that function. That is what makes
it free: nothing in layout.js reads `rng` after it, and every generator downstream runs its own
offset stream — so adding the depot moved no park, no arterial and no building. `blocks.garageBlock`
is the answer, and it may be **null**: a city with nowhere to put one opens without the vignette
rather than not opening.

**Never behind the L.** The block whose +X street is the L's north-south arterial is off the list
(`behindLTrain`): its door faces the median across one carriageway, so the sightline to the camera
meets the deck and any train on it, and the forecourt the taxi drives out over (in the vignette and
on every repair) went 55% behind the deck. It took the depot on 23% of seeds. One block further west
is clear. The pick spends the same single draw on both lists, so a seed that was already clear keeps
its depot where it was; `?garageplace=classic` (`GARAGEPLACE=classic` headless) lets it land there
again. A fade on the deck near the door was the alternative and was passed over: a chunk of track
dissolving in the hero shot, with the train and every repair visit needing the same treatment.

### The livery

The depot is the one building the player owns, and it is painted like it. **The envelope itself is
yellow** — `garageWall`, the biggest exception in `palette.js` to "yellow is reserved for the taxi",
and the note there carries the audit. The short version is that the rule protects the read of a
*yellow car on a road*, which is a small moving rectangle at play zoom; this is a static mass on a
block, and every seed puts it somewhere different, so there is no learned "the yellow thing is the
taxi" to break.

What it does have to survive is the opening vignette, where a yellow car drives out of this
building. Which is why it is **#DDA62F rather than `taxiBody`'s #F5C130** — ten points of lightness
and four degrees of hue below the car, enough for the taxi to read as a separate object against its
own depot. The bay behind the door stays `garageBay` dark for the reason it always did: the reveal
is a bright thing coming out of a dark hole, and the wall's colour must not become the hole.

The roof is two colours: the parapet coping is `garageTrim`, the dark ironwork, and the deck inside it is
`garageRoof`, lighter and bluer, so the flat lid reads as a surface of its own rather than the trim shaded down.

Under the parapet runs one **black-and-white chequer course**, on the two elevations this camera can
ever see. Four shapes of the same trap here, each worth knowing before moving any of it:

- **The course is boxes standing `PAINT_PROUD` off the wall**, not a colour baked into the wall's
  own vertices. A stripe painted onto a face is two front-facing surfaces on one plane, and an exact
  tie resolves differently on different hardware — see [the coplanar note in CLAUDE.md](../CLAUDE.md).
  The paint is proud of the wall and the coping is proud of the paint, so the parapet still reads as
  a lid; `tools/probe.mjs` measures both.
- **It hangs `CHECK_DROP` below the coping rather than flush against it,** and the gap is the
  building's own yellow doing a job. The coping is dark and every other square is nearly as dark, so
  a flush course loses half of itself into the parapet. (That gap used to be a *yellow band*, back
  when the wall was grey. On a yellow wall a yellow band is not a band, so the wall does it
  directly.) **0.17 of the drop is spent before it shows**: the coping overhangs by 0.18 and this
  camera looks down at 0.92 of rise per unit of x, so its lip hides the top 0.17 of everything under
  it. The probe asserts the *visible* remainder, not the nominal drop.
- **The squares are wider than they are tall,** and that is the difference between square on the
  wall and square in the frame. A face running along z is seen at 45° to the view, so its horizontal
  extent is foreshortened by about 1/√2 while its height is not: at 0.46 square the course drew as a
  row of narrow vertical bars.
- **Each elevation is sized to a whole number of squares**, not to a fixed pitch. The two faces are
  different lengths and neither divides by anything, so a fixed pitch ends a run on half a square at
  the corner. The probe walks the squares and demands the colour flips at every step, because a
  course that stopped alternating is still a course of squares from far enough away.

**A blue neon tube runs round the roofline** in that reveal, under the coping, on the same two
elevations: the burger joint's roofline neon in the sign's `depotNeon` blue, mitred the same way
(the +X arm carries the corner, the +Z arm stops on its inner face). It stands 0.14 proud of the
wall, inside the coping's 0.18 overhang so their outer faces are never coplanar, and hangs 0.06
under the coping's underside, which is more than the 0.04 the lip hides. It is now the separator
between the dark coping and the course, a job the sliver of yellow wall used to do. Unlit and in
the bloom (kind `window`), like the sign. `?depotneon=classic` leaves it off.

**An amber exit lamp flashes beside the door while it is open** — the light an underground garage
shows the pavement while a car comes up the ramp. It sits on the street face in the run of wall
between the door's +Z post and the corner, 0.7 off the post where there is room and centred in the
run on a block narrowed by arterials (the run is about one unit between two). The lens is
`garageExitLamp`, pushed toward orange because the wall is nearly amber already, and it stands in a
trim-grey housing with a hood, which is what makes it read as a lamp at play zoom. `setDoor` records
the open fraction and `update` flashes the lens (0.45s lit in 0.9s) whenever the curtain is off the
ground at all, so it covers the opening vignette, the repair trip and the clip that borrows the door.
Unlit and in the bloom as a `pod`; dark, its colour drops to 22% and its `bloomScale` to 0, so a shut
door spills nothing. `?garagelight=classic` leaves it off.

**The office window lights up after dark**, on the same switch as the city's lit windows
(`switchedLights` in game/citylights.js): night or a squall's shade passes the pane's threshold and
it fades on. The office has one window, 4.2 wide (`officeWindows`; it had two until the second was
deleted at the workshop bench, and the one left was then widened from 1.6). Its threshold sits at 0.1–0.22, early, with the shops. Only a city with weather has
the switch, so they exist only when `rain.enabled`. `?depotwindows=classic` leaves them dark.

**The office door is the burger joint's** ([its door](#the-burger-joint-and-its-drive-through)): an
aluminium frame (`burgerDoorFrame`), a reflective leaf in `burgerDoorGlass` that goes through
`glaze` so it draws the city's sky streaks (it rides the group as its own glass mesh, listed in
`meshes` so it still takes the entrance wave), a push bar (`burgerPushBar`) on two standoffs, and a
trim-coloured canopy 0.75 deep over the head. Each layer is 0.02 or more proud of the one beneath, so
nothing is coplanar. It replaced a flat `door`-coloured slab.

**The office window wears the door's glass too**: a `burgerDoorGlass` pane through `glaze` (it was a
flat `shopfront` box), in a `trim` surround 0.1 wide and 0.1 proud of the wall, with a deeper sill
(0.2 proud). The head and jambs butt the pane's edges and sit on the sill's top rather than
overlapping either, so nothing is coplanar.

The forecourt is the block's own pavement, with no slab of its own: a slab a centimetre proud in
`sidewalk` still drew its edges as seams. There is **no dropped-kerb
ramp**: the pavement is a solid 0.36 block, so a slope from its top to the road was buried in it for
its whole run and all that ever surfaced was a hairline across the drive, then just its lip. It was
deleted (2026-11-28) and the kerb face meets the road plain; `createGarage` still draws the ramp's
jitter colour and discards it so the depot's rng stream stays put. `?driveway=classic` is the asphalt forecourt, with the **two guide lines** out of the bay in
`garageSign`, `taxiBody`'s own hex. The levels are a third
storey on the block: `PAVEMENT_Y` is the paving, `APRON_Y` the forecourt slab on it, `PAINT_Y` the
classic lines on that, named off each other the
way [the burger joint](#the-burger-joint-and-its-drive-through) names its apron. They also stop
`KERB_RUN` short of the lip, a margin left from when a ramp fell away there.

### The roof sign, and what is derived from it

On the roof, **a taxi cut out of board, with a pink neon tube round its edge**, swaying on a pole.
The player's eye is already scanning the map for a yellow taxi, so a taxi is the fastest thing on
the roof to find; being *flat* is what stops it reading as their car, because a car on the road
never is, and the neon says "sign" a second time. It is `cutoutGeometry()`: one extruded outline
(body, a cartoon-tall cabin, the roof light), with the windows, chequer, roof-light face and wheels
each a solid running through the board so they show on both faces without a hand-wound triangle.

Three things about it are measured rather than chosen:

- **It sways rather than turns** (`CUT_SWAY` either side of the camera's diagonal). A flat board
  that turned would go edge-on twice a revolution, which is the problem the wrench had.
- **The board is self-lit** (`BOARD_LIFT`, an emissive share of its own yellow, on its own mesh so
  the glass and tyres stay dark). Facing the camera, its face is in shade for much of the day, and
  under the shadow tint the taxi's yellow went lilac.
- **The neon is unlit and in the bloom** (`depotNeon`, kind `window`), so by day it is a line of
  full colour against a sunlit roof and at night it glows. Blue, leaning cyan so it is not the
  police lamps' blue; amber, red and green all mean a fare's clock. The tube is flattened, thin in the board's plane and deep across it, so it
  stands proud of both faces without drawing a fat band (a round one had to be 0.4 across to clear
  them). A brighter spot chases round it and now and then it stutters, both written as vertex
  colour each frame, which the bloom's copy of the material reads as well. The tyres are wider
  than the tube is deep so the length of it along the sill is buried in them.

**Flames out of the tailpipe, painted on.** A chrome stub pokes out of the tail (`PIPE_*`) and a
hot-rod flame cut from board runs back off it: three licks curling up and back, red round orange
round lemon (`signFlame*` in palette.js), the inner two as solids through the outer each
`FLAME_PROUD` prouder. It is static and unlit and stays out of the bloom — sign paint, not fire. An
animated backfire in the Loco plume's own tongue was tried first and read as the player's boost
going off on the roof. It is in the sweep the pole is placed from but not in the centring, so the
pole stays under the taxi. `?signflames=classic` has no pipe and no flame.

`?depot=model` keeps the first cut of this sign: the real taxi's 3D model (`taxiSignGeometry()` in
geometry/taxi.js), banked on the pole and turning. It read as a car parked on the roof rather than
as a sign. `?depot=classic` brings back the sign before that, described below:
an **oversized wrench turning on a pole** — the depot is where the taxi comes back for
repairs and upgrades, and the building has to say so from play zoom before anybody has learned it.
It is a sign in the burger joint's sense: one big object, canted 45° off vertical, turning about
once every sixteen seconds (`DEPOT_SPIN`, shared by both signs). It replaced a radio mast and dish, which said
"dispatch" — true, and nothing a player can act on.

It is **one extruded `Shape`**: a combination spanner, open jaw up, hexagon ring down. One outline
rather than a handle and two heads merged, because three winds an extrusion itself (no hand-written
triangle to get backwards) and because separate solids would share their flat faces on one plane
where the handle runs into each head — coplanar overlap, which shimmers. A single-segment bevel puts
a chamfer round every edge, and that is most of what reads as metal: under `flatShading` a flat slab
lit by one sun is a cut-out, and the chamfer is a ring of 45° faces that catches the glint as it
turns. The material is the vehicles' **metal** finish (`propMaterial({ gloss })` with every vertex
on `FINISH.METAL`) — a darkened base with a tight glint and some sky and skyline reflected in it.

The pole is static and rides in the shell's merge. The wrench cannot: the city's entrance wave is a
vertex shader whose anchor is a *world* coordinate, and a world coordinate in a turning object's
local space is not a coordinate, so it grows on the CPU through `createCityEntry`'s `objects` list
exactly as the burger does. Its pivot stands at the **pole's foot, on the kerb**, not at the
wrench's centre: the CPU path owns nothing but `object.scale`, and the shader scales the shell about
`KERB_H`, so a uniform scale about a point on that plane is the same arithmetic and the wrench rides
up the pole as the pole grows. It is out of the AO lookup as well as the prepass — the dish before
it, left receiving, wore a dark blotch of its own roof's crease that moved with the camera.

**Almost nothing else up here is a literal** — a habit carried over from the dish, which was
resized twice, and both times what broke was a hand-tuned number *around* it:

- **The pole's height** is wherever the sign's measured underside clears the roof plant by
  `WRENCH_CLEAR` (or `TAXI_SIGN_CLEAR` for both taxis). The pole stops at the sign's centre —
  inside the wrench's handle, or inside the taxi's body.
- **The pole's standoff from the roof corner** is the radius the sign actually sweeps (the
  cutout's included, neon and all, as if it turned rather than swayed) — the
  furthest any vertex gets from the pivot *axis*, which is not `boundingBox.max.x`, because the box
  measures a pose the wrench holds for an instant — plus a margin. One number answers both things it
  must not reach: the +Z parapet it could swing out over, and the **curtain plane**, since every
  sightline out of the door starts there and runs +X, so anything wholly behind it cannot occlude
  the door at any height.

One thing that is *not* derived and cost a probe failure to find: the rooftop plant. Its two boxes
were placed one offset from the back of the roof in x and one from the front in z, which only ever
stayed clear of the old radio mast because an ordinary block is 12 wide. A block squeezed between
two arterials is 9.33, and the mast walked into a box with nothing in the geometry to say so. Both are
measured off the back corner now, and the probe measures the gap.

### The site filter is a sightline

The three constraints on which block it lands on are all about being *seen*. Two are obvious — the
block must be built rather than park, and the road its door faces must exist (a park district closes
the road between its two blocks). The third is the interesting one.

The door always faces **+X**. The camera never rotates, so only two of a building's four faces are
ever visible, and of those two, +X is the one whose sightline to the camera leaves the block over
the *road*. The door also sits near the block's **−Z** end, and that is what buys it: the line to
the camera gains a unit of z for every unit of x, so a door 4.5 units from the −Z edge crosses the
block's far edge after 7.5 units of x — inside the 8-unit road. The block straight across the street
can therefore never occlude it.

What can is the **diagonal** block, and only if it is tall: the line reaches that block's façade
16.35 units out, by which point it is 15.4 units up, against `buildTower`'s 16-unit ceiling. So the
filter is a height one, and height here comes from centrality — `5 + centrality * 11` clears the
line whenever centrality is under 0.945, and `occlusionClear` demands 0.75.

That is the arithmetic; `tools/probe.mjs` does not trust it. It fires nine real rays through the
real merged city, across ten seeds, and asserts every one of them reaches the camera. Getting this
wrong is a run that opens with a two-second close-up of a wall.

## The burger joint, and its drive-through

`city/burgerjoint.js` for the building and the lane, `game/drivethru.js` for the cars that use it.

One block per city is `type: 'burger'`, which — exactly like the depot above it — takes it out of
the tower generator's hands and leaves it for a single-storey roadside restaurant: a pale box under
a coloured mansard band, a lot of asphalt, a drive-through lane down its street side with an
illuminated menu board and a wide pickup hatch (a trimmed frame and sill around a lit `burgerGlow` pane, 0.02 proud of the surround) under a canopy that runs on past the window to the end of the wall, over the exit turn, its slab sloping 0.3 down away from the building (the outer soffit stays at the 3.45 height the sightline was measured against; the wall end rises into the roof band, where it is buried), held at the pickup window by one post and at the far end by another, 0.12 in from the canopy's tip (3.45 up against a 1.86 car roof, and the end post clears the turn's car envelope by a quarter unit), and **a burger turning on a pole above
the roof**.

Beside the lane stands the classic **order stand**: a menu board on a post with a speaker pod under
it, on the kerb side where a driver pulls up (`ORDER_OFF` = 2.05 off the lane centre, clear of the
lane's edge by a hand's width). It tops out at 1.9 because the view's sightline climbs 0.92 per
unit of x, so over the 1.9 between it and a car's centreline it clears the stand and the car at the
speaker stays visible. The lit menu panel is on **both** faces — the camera only ever sees the back
of a board facing the lane, and a blank back reads as a billboard with nothing on it. The whole
stand (post, board, cap, pod and both panels) is yawed 10° about its post (`ORDER_YAW`, `turnOrder`
in `createBurgerJoint`) so the menu angles a little toward cars arriving from +Z rather than facing
straight across the lane; the board's lane-side corner then stands 1.83 off the lane centre against
a car's half-width of 0.85.

Its front door and the one shopfront window beside it (the other was deleted at the workshop bench, leaving bare wall; the one left has a 0.1 frame of the building's own colour up both sides and across the top, standing 0.1 proud, over the sill) are `glaze`d (from `buildings.js`) like every other pane in
the city: `glassMeshes` moves them onto a glass mesh whose shader draws the sky-reflection streaks,
and the joint hands those meshes back in `meshes` (so they ride the entrance wave) but not in
`occluders`. They were once flat `shopfront` and `burgerDoorGlass` boxes with two painted sheen
strips on the door; the strips are gone, since the shader draws the reflection itself.

It is a whole block for the depot's reasons, drawn at the very end of `createLayout` for the depot's
reasons, and `blocks.burgerBlock` may be **null** for the depot's reasons. What is different is
everything about the lane.

### Why the lot faces the way it does

None of the orientation is a free choice, and each constraint removes one degree of freedom.

The camera never rotates, so only the **+X and +Z** faces of a building are ever visible — and only
the +X and +Z *strips* of a block are ever in front of the building rather than behind it. A
drive-through nobody can see may as well not run. So the building sits against the block's −X−Z
corner, the lane runs down the +X strip in front of it, and both openings are on the +X face
pointing straight at the camera.

The **direction** the lane runs is fixed by the same right-hand traffic that decides which side of
the road a car drives on. The driver sits on the left; a drive-through window is on the driver's
side; the left-hand side of a car running −Z is the west, which is where the building is. Run it +Z
instead — which reads just as well on paper and puts every car nose-on to the camera — and every
driver is served through their passenger's window.

That fixes both ends of the lane, because a car may only leave a road by turning **right** off the
kerbside lane and may only join one by turning **right** into it. (A left turn across oncoming
traffic is a yielding problem, and the lane has no business inventing one.) Of the four roads round
a block that leaves exactly one pair:

| | road | what the car does |
|---|---|---|
| **in** | the +Z edge, kerbside lane runs −X | right turn into −Z, onto the lane |
| **out** | the +X edge, kerbside lane runs +Z | right off the lane onto a short +X run over the near kerb, then right again onto the road |

The driveway is its own mesh (`burger-driveway`, `joint.driveway`): the apron and the chevrons. There
are **no kerb ramps** at either end of the lane: dropped kerbs over the +Z and +X kerbs were tried on
the workshop bench and removed (2026-11-28), so the apron simply stops at the kerb. It rides the
entrance wave and the AO occluders but casts no shadow. The path, not the mesh, is what `EXIT_LIFT`
and the two quarter turns are measured against.

That one-way-in is a fact the *router* has to know as well, now that the player can send the taxi in
here: `site.approach` names the mouth's lane — direction and the junction it runs to — because a
route planned to a junction arrives from whichever of four sides is cheapest, and three of them
drive past the driveway. See [the burger run](gameplay.md#the-burger-run).

All three quarter turns share one radius, and it is not chosen either: each is tangent to a lane
centre at one end and to a kerbside lane at the other, so the radius is the gap between a kerb and
the lane nearest it — `LANE_TO_KERB`, which is 2 on an arterial and on a side street alike. It is
also the radius every right turn in the city already uses, so a car pulling into the lot corners
like a car pulling round a junction.

### Why the exit takes two turns instead of one

The obvious exit runs the lane down to the −Z kerb and turns right onto *that* road, which is one
quarter turn rather than two and reads fine until it is measured. That exit lands on the −Z road
**0.7 units short of the junction** at the block's own corner — inside its own stop line, so a car
released there is past the hold line before it can see the light. It runs the red, and since
`sim/collisions.js` only ever tests the taxi, it does not crash into the cross traffic. It drives
*through* it.

Going out through the +X kerb instead puts the merge on the road running along Z, where the distance
back to the junction is the whole depth of the block less `EXIT_LIFT` — eight units on the narrowest
block there is, against a `STOP_SETBACK` of 3.4. The joint keeps the −Z end of its block for the
building, and `tools/probe.mjs` asserts the clearance rather than trusting it.

### Three flat surfaces, at three different heights

The lot stacks the block's own pavement, the joint's apron (paved in the same `sidewalk` concrete,
its lane marked by three chevrons in `drivewayPaint` amber, each a pair of flat bars mitred on the chevron's centre line so they meet in one clean point (two overlapping rotated boxes left a blunt blob with both square ends showing; no edge line beside the lane — it read as a yellow strip down the lot and was deleted) since white `laneMark` is the pavement's own value;
`?driveway=classic` is the old asphalt and white), and the paint on that apron —
and each has to sit at a *different* height from the one under it. Coplanar is not "just touching":
it is two polygons the depth buffer cannot separate, and it ships as the ground shimmering when the
camera moves. The first cut of the apron put its top face at `KERB_H + 0.01`, which is exactly where
`createGround` lays the pavement, and the lot flickered.

So the three are named constants measured off each other (`PAVEMENT_Y`, `APRON_Y`, `PAINT_Y`) rather
than a set of nudged literals, `game/drivethru.js` takes the height its cars ride at from `APRON_Y`
instead of recomputing it, and `tools/probe.mjs` gathers every up-facing triangle either mesh puts
on the block and asserts no two of them land within 5mm of each other.

Vertical faces are exempt and so are down-facing ones: a wall cannot fight a floor, and a
down-facing surface is culled before it can fight anything — which is why the awning sitting exactly
on top of the door is fine.

### The neon on the roofline

A tube of it traces the roof, tucked under the parapet cap on the mansard band's own face. (The cap
is a 0.3-tall, 0.3-thick ring round a roof deck recessed `DECK_DROP` (0.18) below its top, like the
other buildings' parapets, and the deck is `burgerRoof`, a cooler blue-grey and a shade lighter than the `burgerTrim` ring so
the inset reads. The sign's pole and plinth and the rooftop plant stand on the deck, not on the
cap's top, so the pole is lengthened by the drop and the sign's height is still measured off `ROOF_Y`. The plant's two boxes sit at the back of the +X side, clear of the
sign's pole at the front.) It is
part of the same unlit mesh as the menu panel, because it is the same kind of
thing: a light. That is what makes it read as neon rather than as a painted stripe — it holds full
brightness on whichever flank the sun has left, where the fascia around it has gone to shadow — and
it is why the joint stays lit in one colour after dark.

Three of its numbers are settled rather than picked.

**Under the cap, not on it.** Both read as "the roof line", and this camera is 33° above the
horizon: a vertical face projects at cos 33° = 0.84 of its height where a horizontal one projects at
sin 33° = 0.54, so the same tube laid flat along the parapet is two thirds the line it is standing
on the fascia. The cap oversails the band by 0.1 and the tube spends 0.08 of that — enough to stand
off the wall under the drip edge, with 0.02 left so its outer face is not *coplanar* with the cap's,
which is a z-fight rather than a flush detail. `tools/probe.mjs` measures that clearance off the cap
the shell actually drew and holds it to the same 5mm the coplanar check above uses.

**0.2 tall**, which is about a pixel and a half at play zoom, and that thinness is the budget rather
than a compromise: the band under it is a whole unit, and a tube eating a third of that stops being
a line on a red band and starts being a two-tone band. Being unlit is what buys the read back.

**Two arms, not four**, mitred round the one corner that faces the camera. The other two are not
merely facing away — they are *behind the cap*: a sightline off a tube on the −X face climbs 0.92
per unit of x and meets the cap's underside 0.17 of a unit in, well inside the 0.3 it oversails by.

The mitre is the fiddly part, and it is fiddly for a reason worth repeating: two boxes butted
end-on at an outside corner share a coplanar pair of faces and one of that pair is front-facing,
which puts an eighth of a unit of z-fight on the corner the camera is aimed at. So one arm carries
the corner rather than both meeting in it — the +X arm runs the full depth of its face and on past
the +Z arm to the outside corner, and the +Z arm stops on that arm's *inner* face, where its end cap
is a culled face with solid tube in front of it. Both arms run out to the band's own far corners,
where their end caps face away and are culled, so what the tube does at the two corners it cannot be
seen turning is carry on.

### The site filter is a sightline, along a whole lane

The depot's filter asks whether the camera can see one door. This one asks the same question of
every point on the lane, and it has to, because **the answer is routinely no**: every block in this
city is eight units of road from the next, so a sightline leaving the ground has climbed only 7.4
units by the time it reaches the far façade, and a downtown tower goes to 16. That is the same
arithmetic [game/sightline.js](../src/game/sightline.js) records about courier pads, and the reason
two junctions in a typical city cannot hold one.

`laneSeen` samples nine points along the lane and marches each one's sightline through the blocks
it crosses. The march is the cheap kind — the ray climbs monotonically, so the lowest it ever is
inside a block's footprint is where it *enters*, and one height comparison per block settles it.
Heights are predicted rather than measured, because the block has to be chosen before anything
stands on it: `5 + centrality * 11` for a built block (`buildTower`'s own ceiling) and 6 for a park's
tallest tree. Twenty-five blocks by nine samples, once per city.

There is a second preference on top of it. The joint avoids the top of the density curve, and it
earns that twice: a drive-through is a roadside building and downtown is where it least belongs, and
the block is one the tower generator no longer gets — so taking a *downtown* one costs the skyline
its tallest deck. That is measured rather than assumed. The helicopter's pad is chosen from every
flat deck in the city, and its low tail moved 5.79 → 5.14 over 192 cities when this module started
taking a block at all; `tools/probe.mjs` carries the numbers next to the check that watches it.

### The sign, and why it is not in the entrance wave

The burger is six slices and a scatter of seeds, every one of them a cylinder or a box, which under
`flatShading` at twelve radial segments is what makes it read as a *toy* burger rather than a small
photograph of lunch. The cheese is the only piece that is not round: a square turned 45°, so its
corners come out past the patty and its flats tuck inside, which is the one detail that says
*cheeseburger* rather than *bap*. The tomato is a thin red slice between the cheese and the lettuce,
its edge (1.14 R) between the patty's and the lettuce's so a ring of red shows under the green frill.
Every thickness in it is a fraction of `BURGER_R`, so that one
constant is the sign's whole size — it went 0.95 → 1.9 in one edit, from a warm dot at play zoom to
**five units across, about forty pixels**, which is a car and a half.

Three things about it are consequences of **this camera looking down at 33°**, and all three were
settled by a screenshot rather than on paper.

It mostly sees the *top* of anything on a pole, and the top of a burger is a bun, which identifies
nothing — so the stack is bottom-heavy and each filling is wider than the piece under it, leaving a
ring of cheese, tomato and lettuce showing all the way round. A first pass with a taller crown and narrower
fillings photographed as a tan blob with a green edge.

For the same reason the sign **leans away from the viewer**, which reads backwards and is not: at
33° of elevation the angle between a level burger's top face and the line to the eye is already 57°,
so tilting the top *toward* the camera closes that angle and shows more bun. Leaning it away opens
it to 79°, turns the stack side-on, and puts the patty, the cheese and the lettuce square in front
of the lens. 22° is where that stops helping — at 15° the dome takes the frame back, and much past
22° the underside of the bottom bun becomes a third of the silhouette in shade.

The lean rides on a **pivot**, with the mesh turning inside it. `rotation.y` on a tilted mesh turns
it about the *world* vertical, which sweeps the burger round a cone; turning it about the pivot's
own tilted axis holds one three-quarter attitude all the way round.

And it **turns at all**, which is why it is an object of its own rather than part of the merged
shell. The
city's entrance animation ([cityentry.js](../src/game/cityentry.js)) grows every building in a vertex
shader, scaling each vertex about a ground anchor **stamped into the geometry in world
coordinates** — and a world coordinate in a rotating object's local space is not a coordinate at
all. So `createCityEntry` grew an `objects` list: a handful of transforms scaled on the CPU, on the
same easeOutBack over the same delay, so the sign comes up with the building under it instead of
hanging in the air over a hole in the ground.

### The kitchen vent

A square steel shaft at the roof's back corner with a duct running into it (`ventParts`; Tyler, 2026-12-30: "burger shop
needs a little metal vent shaft w/ some burger smoke coming out the top"). It is part of the shell. The smoke is the
manholes' [steam](#manhole-covers) on a smaller quad stood on the shaft's mouth, `burgerSmoke` instead of white, leaning on the
same wind (`createVentSmoke`, `game/manholesteam.js`): the same shader program and one more draw call. It grows with
the building in the entrance, on the CPU. The native app draws it too (`VentSmoke`, [native.md](native.md#the-burger-joints-smoke-the-second-storey-and-no-clouds)).

## The graveyard

`city/graveyard.js`. **A double block** since 2026-10-13: two blocks side by side along X and the
north-south road between them closed, built the way a [park district](#park-districts-close-roads) is — one
kerb, one lawn and one fence over the lot. `?graveyard=single` (or `GRAVEYARD=single` for the
headless tools) brings back the first cut, one block drawn **last** in `createLayout` like the depot
and the burger joint; `?graveyard=classic` leaves the city without one.

The double lot cannot be drawn last, because the road it closes has to be closed before the network
is baked. So `planGraveyardPair` runs straight after the park districts, beside them, and picks
**without a draw**: the candidate is hashed off the districts' positions the way the pocket park
picks its block, so planning it moves no park, tree or tower. Every city gets one (24 of 24 in the
probe's sweep), never downtown, and never across an arterial — closing a main street breaks its
green wave.

It is scenery only. Nothing routes into it, nothing on it can be tapped, and the fare loop doesn't
know it exists. A low stone wall with a coping runs round the lawn, with an iron gate in the middle
of the +Z fence, in concrete a shade darker and a touch bluer than the sidewalk (`graveWall`). It replaced an iron railing on a stone plinth (`?fence=classic`) whose 0.07 pickets
every 0.3 put a one-pixel picket every 4.6 pixels on a phone at play zoom: MSAA cannot resolve a
pattern that fine, and the run crawled whenever the camera moved. `?fence=railing` is the middle
road that was tried beside it — the same railing at 0.14 on a 0.6 pitch — which still carries a
regular pattern a few pixels apart; the wall has nothing fine enough to alias.

**The wall breaks** (Tyler, 2026-12-22). In Joystick mode a taxi that drives into it at `smashV`
(9 u/s straight in, past cruise and short of the gas's top) knocks a car-wide hole in it and goes on
through at `smashKeep` (60%) of its speed; slower, or at a glance along it, the wall stops it like a
building and throws sparks. Each pier-to-pier run is built as ~0.75 lengths in a mesh of its own
(`createWall`), each with its own collision box (`breakables` in game/freedrive.js); a hit folds the
lengths in its reach under the lawn, cuts the one standing either side to a ragged stump, throws
the stone on as rubble (game/wallbreak.js) and takes down any graffiti that was on them. The hole
stays for the run and Play again rebuilds the wall. The hit costs a fifth of what a car hit at the
same speed into it does (`WALL_HIT_SHARE` in main.js, ~6 HP at the gas's top, ~8 on Loco) and stacks
like any other, so a smoking taxi can wreck on it. The corners' piers break like the rest, and since each ends
two runs a hit on one opens both (Tyler, 2026-12-31: "do it"; they were the last of the lot to stop a taxi dead). The gates, the headstones and the statue go over under the car like a post box — cut to a
stump (`createStanding`; a gate's lanterns go with it), stone and dust thrown on, nothing off its
speed or its HP. A wall hit throws no comic starburst: the rubble and the dust are the hit. Before this the whole lot was one solid box to a
free-driven taxi by accident — the coping stands 1.21 against the 1.2 `FREE_SOLID_H`, and the
3-unit merge in `buildingBoxes` joined its four sides — which `?wallsmash=classic` puts back.

Headstones stand in rows either side of a gravel path that runs gate to gate (one gate in each
end), one of the parks' statues (`statueParts`) stands on its plaza in the −X half for some
asymmetry, and long grass grows between the rows (see [Long grass](#long-grass)). The fence's piers
stand every 6.4 units in a brownish stone (`gravePier`): at half that pitch and in the graves' own
grey they read from across the map as one more row of headstones. The big plum-crowned tree that
stood in the back corner is off since 2026-10-17; `?gravetree=classic` brings it back. The ground mist that used to drift across is off
since 2026-10-15; `?gravemist=classic` brings it back, thickening after dark on the same measure of
darkness as the helicopter's searchlight.

- **It faces the camera, like the burger joint.** Only +X and +Z faces are ever seen, so the gate is
  in the +Z fence and every stone faces +Z. A first cut had an above-ground crypt and bare spooky trees; Tyler cut
  both.
- **The stones are drawn 1.4× life size** (`STONE_SCALE`). At life size they were four pixels at play
  zoom, and the lot read as a fenced lawn with grit on it.
- **Out of downtown.** Both cuts keep it at centrality ≤ 0.5: a low lot among towers is one the
  camera cannot see into. In practice that is the outer ring of blocks. Each filter falls back to
  the pool it narrows. The single cut also keeps off any block touching the depot or the joint; the
  double lot is planned before either exists, and they are placed round it.
- **Side by side, because of which road it closes.** A pair stacked along Z closes an east-west
  street, and east-west side streets are the scarce kind: the U-turn's tip card films on three
  straight open blocks of one (`pickStreet` in game/uturnclip.js), and the north-south streets
  nearly all cross the river and never qualify. Stacked, 20 cities in 200 had nowhere to film;
  side by side it is 2 in 200, the same as with no graveyard at all.
- **What the double block costs.** One road segment and two blocks of kerb, so fewer riders' corners
  and one fewer way through at the edge of town. Measured on the robbery getaway over seven cities ×
  12 getaways: cops brake-check a third less (60 to 40) and pass a little less (33 to 28), with
  roadblocks unchanged (86 to 90). Why is not established; the getaway runs for a corner of the map
  and the lot sits out by the edge. Losing a cop round corners is unchanged (14 in 32 against 12).
- **It moves the probe's city.** Taking blocks and a road reshuffles the pinned seed's traffic, and
  several scenario checks there were calibrated on one draw. The first cut moved the bank (the arrest
  check's drive-to-drop-off window went from 10s to 25s); the double block widened the getaway
  sample, and fixed checks that were measuring the wrong thing — a watching taxi that
  braked to a stop *inside* the next junction and gridlocked the cops, a robber measured against
  after they had got into the car, a drive-through visit that waited on traffic held to the clip's length (the last two are #483's fixes, taken verbatim).

## The bank

`src/city/bank.js`. One per city: a low, wide stone building with a colonnade under a pediment and a
patinated-copper dome behind it. It is the third building the tower generator does not draw, and the first
of the three that is **a lot rather than a whole block** — the depot needs a forecourt to pull out of
and the burger joint needs a drive-through lane, both of which are ground `splitLot` would divide out
from under them. A bank is a building with a door on the street.

It is placed from `createBuildings` alongside the courtyard rather than from `createLayout`
alongside the other two, because which *lot* it takes is a fact about the tower generator's own
draw. Same discipline either way: it is drawn last, with the courtyard's lot already excluded, so
adding it cannot reshuffle a park, an arterial, a tower or the depot. `null` is a real answer —
**38 cities in 40 have somewhere to put one**, and the two that do not simply never have a bank
robbery ([gameplay.md](gameplay.md#the-bank-robbery)).

### The silhouette is the feature

A [robbery](gameplay.md#the-bank-robbery) starts when the empty taxi drives past this building, on a
trigger the player never presses. So a player who has had one happen has to be able to find the thing
that caused it, from across a five-block city, at play zoom, on a phone — which is a tighter brief
than "a distinctive building" and is the whole of why it is shaped the way it is.

| | |
|---|---|
| **Low and wide** | Roofline a flat 6.95, dome to 9.59 on average (9.39–9.73 over 40 seeds), against neighbours that run 5 to 16. The bank is a gap in the skyline before it is anything else — and the roofline is [derived rather than drawn](#the-roofline-is-derived-not-drawn). |
| **A colonnade** | The one vertical rhythm in a city of plain boxes. `bankColumn` is a paler stone than `bankStone` for this: at play zoom a column is about three pixels, and what reads is the column against the wall rather than the shadow between them. |
| **Three side windows** | On the +u flank (+Z for a +X-facing bank, +X for a +Z-facing one), the one side wall the camera can see either way: three panes taller than wide (0.95 × 2.0), close together on a 1.75 pitch (`WIN_PITCH`, 0.8 of stone between panes) about the middle of the mass, each over a `columnStone` sill. Panes stand 0.03 proud of the wall and sills 0.1, so nothing is coplanar with it. They are `glaze`d (exported from `buildings.js`) like every other pane in the city, so `glassMeshes` mirrors them onto the glass mesh and its shader draws the reflection streaks; the workshop bench calls `glassMeshes` too and adds the glass beside the bank. |
| **A pediment** | The one triangle at street level. Pitched roofs exist (`pitchedRoof`) but they sit on low-rise and never at the front. |
| **A dome** | The one curved mass in the city, in the one colour nothing else wears: verdigris (`bankDome`) on `FINISH.PATINA` (a broad green satin sheen, a faint clear shine, fine mottled sparkle) with soft normals. Each pane (a gore of a ring) gets a hash-jittered lightness and hue, darker the lower it runs and lighter on the top ring, so it streaks like weathered copper; coloured per triangle in `bank.js`. It is **not in `parts`**: `buildBank` hands it back as `site.domeGeometry` and `createBuildings` returns it as `domeMesh` (`bankDomeMesh`: a glossy `propMaterial` of its own, stamped with the lot's entry anchor so it rises with the building), which `main.js` adds, marks an occluder and puts in the entrance wave. The workshop bench draws it the same way. |

The envelope stays **inside** the muted building family, unlike the depot's and the joint's. A bank
is a bank among offices rather than a shed or a roadside box, and painting it to shout would have
taken the shape's job away from it.

**The front is not a choice**, for the same reason the drive-through's orientation is not: the camera
looks down the +X+Z diagonal and never rotates, so of a building's four faces only +X and +Z are ever
visible. `chooseBankLot` only offers lots with a +X or +Z street side, and the portico faces whichever
of the two the lot has. The frontage measures 10.19 across on a 40-seed sweep, which is very nearly a
whole block: the minimums (7.0 across, 5.5 back) are met by an undivided block and by essentially
nothing else.

### The roofline is derived, not drawn

The one number on this building that was measured. A bank takes a whole block, so its **back wall** is
a single flat 10-unit occluder standing directly up-screen of a kerb corner — and that corner is one a
rider or a courier pad can be placed on ([the visible-corner filter](gameplay.md#corners-the-camera-cannot-see)).

The geometry is fixed. A kerb corner stands `HALF_ROAD + 0.5` out from its junction, the block starts
`HALF_ROAD` the other side of it, and the buildable rectangle is `INSET` inside that — so the back
wall is **9.35 units away** on an ordinary street. The sightline climbs 0.92 per unit travelled, so it
is 7.64 up when it reaches the nearest part of the mark and 10.86 by the furthest.

Anything between those two **cuts the mark in half**, which is the one outcome `cornerSeen` cannot
express: it scores six samples and a half-hidden corner comes out at three of six, on the wrong side
of a threshold calibrated against towers that hide a mark outright or not at all. Measured over 840
corners in 20 cities against real rays:

| Bank roofline | Corners left on the board with <60% of their mark visible |
|---|---|
| 7.75 (the first draw) | **3**, and the score-4 bucket's worst case at 0.56 |
| 6.95 (shipped) | **0**, worst corner kept 0.64 — where every other city already sat |

So the mass ducks **under** 7.64 with margin rather than clearing 10.86: a taller bank would hide the
corner honestly and cost the board a junction, and a low wide bank is what the silhouette wanted
anyway. Everything at the front is then sized down to stay under the roof behind it, because a
pediment poking above its own roofline is a gable rather than a portico.

## The vet clinic

One ordinary corner shop per city is a vet's (`city/vetclinic.js`): a giant cartoon dog's head on a
pole over its roof — golden fur, brown floppy ears, a big pink tongue that pants, a blue collar —
and a small neon OPEN sign in its shop window. The building itself is untouched. `buildTower`
hands back a record of every tower it built, and once the whole skyline exists `chooseVetSite`
picks one by hash, so no draw moves and the city a seed builds is the city it always built.
`?vet=classic` leaves the two additions off.

**Which shop.** A one-tier masonry shop with a flat roof (not the helipad's), on the **+X+Z corner
lot** of its block — the corner that faces this camera, with its shopfront on both visible faces.
Then a sightline: rays towards the camera from the OPEN sign and from under the head, marched
through every other tower's box (taken 2.6 taller than its walls, for what stands on its roof).
That is what keeps the clinic off the downtown corners, where a tower across the street hides the
window. 30 seeds out of 30 get one.

**Which of those.** Never a roof with a water tower on it: the tank is 3.3 tall and the head went
straight through one. Among the rest, the kind of building Tyler picked off a contact sheet of 24
candidates (2026-11-27) wins — `landmarkShop`: a shop **sharing its block** with other buildings and
no taller than `SHOP_MAX_TOP` (5). He struck every whole-block box (a sign on a lone box reads as a
warehouse with a mascot) and the two-storey walk-ups. It is a preference, not a filter: about one
city in fifteen has no such shop, and then any shop that fits will do, so the city keeps its
landmark. The donut shop follows both rules the same way. `?landmarks=classic` drops the preference
and keeps the water-tower rule, which is a bug fix.

**The head** (`dogHeadGeometry`, `HEAD_R = 1.75`, about 32px across at play zoom) is squashed
spheres at twelve segments, a toy the way the burger is, turned 0.5 rad off the camera's bearing
so the muzzle and tongue show in profile — square on, the snout foreshortens away. It cocks slowly
side to side and the tongue (its own mesh, scaled about its root) pants. The head moves, so it is
grown by `createCityEntry`'s `objects` list like the burger, not the shader wave. The pole stands
in the middle of the deck unless the plant room is there, and its footprint goes into the deck's
`keep` so the roosting birds walk round it.

**The OPEN sign** is unlit (it is a light), blooms as a `window`, and sits in the middle pane of the
shopfront 0.065 off the wall: in front of the glass (0.03), behind the mullions' face (0.1). The
default is a blue rounded frame with **one red bar** in it; `?vetopen=word` spells OPEN in the
roadside pixel font instead. The bar is the default because at play zoom a letter pixel is 0.06
units, under half a screen pixel, so the word lands as the same red smudge the bar does.

The model workshop has it as **Vet clinic**: the city's own tower generator building a shop on
the bench block, with the sign on it.

## The donut shop

Another ordinary corner shop per city is a donut shop (`city/donutshop.js`): a giant cake donut
stood on edge on its roof — pink frosting with a drippy edge, sprinkles, the paler fried band round
the outside — and a police cruiser parked out front, bar dark, two wheels up on the kerb. Picked
exactly the way the vet is (`chooseDonutSite`, after `chooseVetSite`, by hash, never the vet's own
tower), so it moves nothing in the skyline. The billboards are chosen after it and skip its roof.
`?donut=classic` leaves both additions off. 40 seeds out of 40 get one.

**Which shop.** A one-tier flat roof (any wall style) on a block's **+X+Z corner lot**, with these
things true: its generated door and a shopfront pane are on faces the camera sees, the donut's two feet land on the deck clear of the plant room, a ray towards the camera
from the donut gets out past every other tower (`clearOf`, shared with the vet), and the cruiser has
somewhere to park that the camera can also see.

**The donut** (`donutGeometry`, ring 1.35, tube 0.8 — 4.3 units across, the dog's head's size) is
one indexed torus at 44 × 18, smooth-normalled, with its colour put on per face afterwards. The
frosting is the *same surface* lifted 0.07 where it is frosted, not a second shell, so nothing is
coplanar and the step between the two radii is the frosting's edge; `frostReach` makes that edge
wavy and lets it drip in a few places. A face with *any* frosted corner wears the frosting colour, so
the riser from cake up to icing is pink too (painted cake, it read as brown notches bitten into the
icing). The paler fried band rings the outside of the donut: it is the two faces on from the
frosting's outer edge, found column by column from the front of the tube outward (`BAND_ROWS`), so it
runs unbroken all the way round. Pinned to the equator instead, the drips reached past it and chopped
it into scattered patches. The 14 sprinkles are small boxes half sunk into the frosting,
in the same mesh: 168 triangles and no extra draw, where a shader fleck would cost a lookup on every
pixel of the donut. They are fewer and fatter (0.7 x 0.2) than the first 64 at 0.26 x 0.065, which
were a 2px stroke at play zoom and read as noise from afar; these are ~5px by ~1.5px, and are kept
0.55 clear of the frosting's edge. It faces the camera's bearing swung 0.3 rad towards
+Z — towards the golden-hour sun, so the frosting is lit rather than mauve — so the tube's flank shows, tipped back 0.28, and stands 1.75 up on two steel legs — high enough
to clear any plant room, so only its feet need room on the roof. It is static, so unlike the dog and
the burger it rides the entrance wave's shader as one stamped mesh, and it goes in the sightline
field like the vet's pole.

**The shopfront.** The shop also gets the vet's neon OPEN sign in a shopfront pane (`signSpot`,
blooms as a `window`), and a glass door over the dark one `groundFloor` drew (`glassDoorGeometry`):
an aluminium frame, a glass pane and a push bar, layered 0.11, 0.15 and 0.245 off the wall so no
two faces share a plane. That is why the shop has to be one whose generated door is on a face the
camera sees. Under the donut, **DONUTS** in smooth white bubble letters on no board (`bubbleWordGeometry`):
each stroke is a tube of 0.16 through a centripetal spline, so corners come out round, with a ball
on each open end. The letters are 1.0 tall and set nearly touching, each bobbed and tipped a little,
alternately. The word is 2,864 triangles, lit, and goes in the donut's mesh. The letters overlap the
bottom of the ring and hang 1.0 in front of the legs. The ring's tilt brings its bottom forward, so
letters level with the legs had the tube in front of the middle ones. The first cut was pixel
letters on a chocolate board.

**The cruiser** is the patrol cruiser's own body, housing and steered wheels (`parkedCruiser`,
sim/police.js), no lamps, front wheels turned in to the kerb. It parks the way traffic beside that
kerb drives (+Z on a +X face, −X on a +Z face), nose 3 back from the block corner — riders stand on
the corner — and **up on the kerb** for an arithmetic reason as well as a comic one: the lane is
2.25 from the kerb, so a car parked *at* the kerb overlaps a passing car by 0.35, and ambient cars do
not collide with scenery. At 0.35 out, its kerb-side wheels are on the pavement and its road-side
flank leaves 0.2 to a passing car's. Kerb side up by `KERB_H` over the 1.4 track is a 14° lean. It is
not in the traffic model. The lamps, the post boxes, the bag piles and the roadworks all keep off it
(`carRect`, `carPoints`).

The model workshop has it as **Donut shop**: the donut and the parked cruiser side by side (the site
picking needs the city's road network, which the bench does not have).

## The rooftop billboard

Up to two flat roofs per city carry an advertising hoarding (`city/billboard.js`), one per ad: the
robo-taxi company's, **AUTO MATE**, and an action movie's, **NO BRAKES 2**. Each stands on dark bottle-green steel
(galvanised grey matched the roof and vanished) with raking braces, and lights itself. The building is untouched; `chooseBillboardSite` picks roofs after the
vet clinic, by rule and hash, so no draw moves. `?billboard=classic` leaves both off.

**AUTO MATE** (`city/roboboard.js`) has one of the company's own cars parked on the word: the street's
Blade (`fleetParts`, geometry/robofleet.js) at 1.7 its size and 0.42 its depth, its roof out over the
top of the board and its nose past the right end, lit by the sun like any car. The face is dark, since a glow does
not read off white paper at noon, with a cyan tube round it (blooms as `pod`, with the car's lamps), the face and word blooming as
`window`, and an additive pool of the same cyan on the roof. `?robotaxiad=classic` brings back the
paper poster it replaced: MONDAY under a teal band, from when Story mode opened the game and the robo-taxis arrived on a Monday.

**NO BRAKES 2** (`city/movieboard.js`), "Only in theaters," has its hero standing on the top edge in front of
an explosion, not looking back at it. The blast is four layers of lobes: the two red ones are baked-shaded
unlit colour with the hero (the board faces away from the sun, and lit by it they went grey), the orange and the
core glow with the tube as `pod`. It keeps inside the board's width with nothing flying out, Tyler's
call. `?moviead=classic` brings back **Dub Burger**, the poster it replaced: the drive-through already
advertises itself from its own roof.

The two share a face, a tube and a roof glow (`city/glowboard.js`), all geometry and vertex colour, five meshes a
board and no canvas, so the headless tools and the native bake see the whole of them.

**The old posters**, one behind each classic toggle, have a catwalk and three lamps, which bloom as `window` and throw a faint additive
beam each up onto the paper. They are vector art painted on a canvas in Space Grotesk 700 (`city/billboardart.js`),
used as the paper's map and, at 0.22, its emissive map, so a poster reads a step brighter than its
roof. The lamps' light on the paper is painted into the canvas (a warm fan under each lamp) rather
than lit, because a real light would re-resolve every program in the city. At play zoom a world
unit is ~7.7px and the poster is ~23px tall, so each layout is built round one headline that fills
most of it; everything smaller is for pinching in. With no canvas (the headless tools) the paper is
plain.

**Which roofs.** A board stands across its deck's *diagonal*, face square to the camera; along a
street it would be read at 45° and lose a third of its width. The widest decks win (up to 8 units
of board, never under 5.6), the posts draw in where a deck is narrow and the ends cantilever up to
0.5 past the lip, and a ray from each corner of the face has to reach the camera past every other
tower (`clearOf`, shared with the vet). The second board has to stand 30 units from the first, so
the two never share a view. Over 30 seeds every city gets the robo-taxi board and 19 get the movie
as well. The steel and what stands on the board go into the sightline field, so no fare is placed on a corner a
board hides. Shots `billboard`/`billboard-far` frame the first, `billboard-movie`/`billboard-movie-far`
the second.

## Graffiti

Flat vector graffiti on walls the camera can see (`city/graffiti.js`): six or seven pieces per city,
never more than seven, at least 14 units apart (except inside the skatepark) and no piece twice. Tyler asked for
"really simple vector graffiti on a few of the walls. Not a lot" (2026-11-30). `?graffiti=classic`
leaves the walls bare.

**Where.** Only walls facing +X or +Z, since those are the only faces this camera sees, and only
walls a writer would pick:

- **The skatepark**, up to three: a throw-up across the back of the +u quarter pipe, which always
  faces the camera (the park is a rotation, so +u is +X or +Z, see `makeSkatepark`), and a small one
  low on each quarter pipe's camera-facing side, at the outer end where the transition is tall
  enough to hold it. Spacing does not apply between these three. Tyler, 2026-11-30: "any in the
  skate park?"
- **The river's south channel wall**, two pieces (three in a city that has nothing else to offer),
  8 units in from each end of the island. Neither the channel nor the bridges nor the L are in the
  sightline field, so a river piece is tested by hand: its sightline walked across the channel
  against each deck and against the L's viaduct (`viaductOpen`), then handed to the field from the
  far bank. The first piece painted landed straight behind the L's through truss.
- **The graveyard's wall**, on its +Z or +X side between two piers: the **roll**, all three names as
  one 6:1 production as tall as the wall and its coping together, stood just proud of the coping's
  overhang. The wall is knee-high, so longer was the only way to make it bigger (Tyler asked for
  bigger). A stretch too short for it takes one small throw-up. On the wall
  rather than a headstone: a tagged grave reads as desecration, not as a lived-in city.
- **One of the L's columns**, a small throw-up turned to read bottom to top, the way a tag goes up
  a pole (`vertical` on the site rotates the UVs). Only columns on a straight piece of the line,
  inside the island.
- **A building's blind party wall where it stands up over its neighbour** (#870 made those walls
  blind). Rare: since the scale pass most of the city is one storey at one height, so about one city
  in three has one. The piece goes as low on the wall as the sightline allows, which is just over
  the neighbour's roof.

Every piece is sightline-checked at five points through the city's height field
(`game/sightline.js`), each stood 0.6 off its wall, because a point *on* the wall marches along its
own building in the other axis.

**What.** Eight pieces in one canvas atlas, drawn as vector shapes in Space Grotesk the way the
billboard posters are: four throw-ups (bubble letters in a fat outline with a drop shadow and a
split fill, the lower half a deeper shade) and four tags (a leaning condensed handstyle with a
swoosh, a crown or a star), plus the roll in a long cell of its own on a third row. Three of the writers are the family that designed the game, TDUB, NIA
and ISLA, each as a throw-up and a tag (Tyler, 2026-11-30); SKRT and ZAP are the city's own. The
small spots (the skatepark, the L) take throw-ups first: at that size a tag's strokes are under a
pixel and it reads as a dark speck, where a throw-up still lands as a dot of colour. The colours are `graffiti*` in `palette.js`: a notch under full
saturation, and a cream rather than white light outline, with nothing drawn as a highlight. At
play zoom a throw-up is ~25 screen pixels wide, which reads as a blob of colour in a dark outline;
the letters are for a player who pinches in.

**Which.** By hash of where each wall is, salted with the skyline, never by a draw: the same city
paints the same pieces in the same places, and no other stream moved when this went in.

**How it draws.** One mesh, one draw call. Each piece is a quad 0.02 proud of its wall (two
surfaces on one plane would fight), cut out of the atlas at half alpha so nothing sorts. It receives
the sun's shadow and the wall's AO and casts neither. It rises with its building in the entrance
wave. Two things it does not do: the river's reflection mirrors the bare wall (the water shader draws
the wall from its colour, not its geometry), and the headless tools have no canvas, so they get
the quads with no art on them.

## The construction crane

One mid-rise per city is adding floors (`city/crane.js`): its flat roof grows two bare concrete storeys (`STOREYS`; one
until 2026-12-30), each columns and a slab in raw grey concrete a step darker than any finished wall, with the next
storey's column stubs and rebar on top. A dusty-mustard tower crane stands up through the middle swinging a
red-oxide steel beam about. Pure background; not tappable. `?crane=classic` leaves the roof a roof.

**Four bars and a few struts.** The mast and the jib are each four main bars (0.17) tied by a ring of
cross struts every 1.7, with one diagonal per face per bay. The jib tapers to 55% at its tip. Two
earlier looks were rejected. A full lattice of 0.07–0.12 members was one or two pixels of shimmer at
play zoom ("too spindly"), and solid banded boxes read as "just blocks". The operator's cab is a blue
steel box with glass all round, on the slewing platform where the mast meets the jib. There are two
0.34 red lamps, on the tower head's apex and the jib tip. There are no pendant ties or slings,
because black hairlines read as scratches. Only the hoist rope is left, one 0.1 grey line.

**It uses a roof rather than a lot.** A fenced pit would mean `createLayout` taking a block and every
draw after it moving; instead `chooseCraneSite` picks a tower after the billboards, by rule and hash,
like the vet and the boards, so no draw moves. A real city crane climbs up the building's own core,
so the mast going down through the slab is the true arrangement.

**Which roof.** A deck at least 3.6 wide on a building 3.2 to 8.5 tall, nowhere near the helipad.
The jib's underside sits 3.4 over the tallest thing in the circle it sweeps: every tower's roof
plus 2.6 for its furniture, the bank's dome, the billboards, and the L train's car roofs (8.35).
The lowest crane wins, because under this camera every unit of height hides 1.09 units of ground
up-screen. The outer ring of blocks is penalised, since that is where the neighbours are lowest and the
first cut kept choosing the fog. Every one of 40 seeds gets a crane. The roof is chosen as if one storey were going on
it, so the second moved no crane; the jib goes up with it only where the building itself is the tallest thing under the jib.
The mast and jib stay out of the sightline field: a member under a unit across can cover a slice of a 3.5-unit kerb mark, never the whole of one.
The storeys go in (`solid`), because a slab is as wide as the roof: the second one hid a corner outright on one city in 41.

**The motion is transforms, not geometry.** The storey and mast are one static mesh, stamped into
the entrance wave. The slewing top (jib, counter-jib, head, cab), the trolley, the rope (a unit box
scaled to the drop) and the hook with its beam are four meshes under two groups, grown on the CPU
by the wave (`entryObject`) because they turn. The crane holds a big I-beam (4 units) out near the tip and
slews it slowly between headings, 6–9s a move, pausing between moves to let it dangle. The run's
seed picks the headings. A crane within reach of the L only swings through a 120° arc turned away
from the line (`ARC`), because a jib over the train read as clipping it even though it cleared it
in height. The beam hangs on a damped pendulum driven by
the trolley's radial and tangential acceleration plus a faint breeze, so it swings when the crane starts and stops and never hangs dead still.
While it is out over the neighbours, its underside stays a unit above the tallest roof in reach.
The moving parts use `propMaterial({ ao: false })` and stay out of the AO prepass. By default they
cast no shadow (`?crane=shadow` turns that on). The two red aircraft lamps bloom as `window` and blink (0.6s lit in every 1.5s) by dimming their colour, which the bloom copy follows. Shots
`crane`/`crane-far` frame it, and `window.__craneStep(dt)` steps it for filming.

## The pigeon keeper

One flat roof a city holds a weathered shed of racing pigeons and the person who looks after them
(`city/pigeonloft.js` for the roof and the shed, `game/pigeonkeeper.js` for everything that moves).
It is scenery: nothing about it can be tapped, hit or scored. `?pigeons=classic` leaves it out.

**The roof is picked after the city is built**, by rule and `hash01` like the crane's, so no
generator's draws move. The deck has to hold the shed, the keeper and the birds clear of whatever the
building already put up there, and it can't be the helipad's, the crane's or a billboard's. A city with
brownstones has it on theirs (`prefer`; Tyler, 2027-01-02), as seed 296 does, the app's included. About
nine cities in ten have one, the app's included. A water tower on the chosen roof comes down (`cleared`,
split out of the building's parts before they are merged): one beside the keeper reads as one clump with them. The whole deck then goes in `deck.keep`, so the
park flocks don't roost on it.

**The loop is about a minute.** Eleven mostly white birds strut and peck while the keeper scatters
seed. Then the long pole with the rag goes up, the birds burst off the roof, and they fly three or
four banked laps over the block, all wheeling the same way. The pole comes down and they land in ones and
twos. The flight is closed form (a blend from the roof to a point on a turning ring and back), so a
bird can't get lost and every one is home before the next flight.

Two things in the flight are there because their absence showed. A bird's take-off point is read on
the frame it leaves, because it keeps walking after the pole goes up. And a path that crosses the
keeper is lifted over them instead of pushed aside: a push has to choose a side, and a path straight
over the middle changed its mind in one frame.

The flock casts a shadow only while it is on the roof, as the park's birds do. It is heard in the same two
recordings, `birdsUp` as the first bird leaves and `birdsDown` when the last is down.
`tools/pigeons.mjs` checks the roofs and the flights; shots 84 and 85 (`pigeons`, `pigeons-far`)
frame it close and at play zoom.

## The roadside lot, and its tube man

The fourth block taken from the tower generator (`city/roadside.js`, `?roadside=classic` to give it
back) is a roadside business. It is always the gas
station now that the taxi can fill up there ([gameplay.md](gameplay.md#the-gas-station)): its pump
island and columns stand along the canopy's outer (+X) edge, the +X side of a lane that runs
straight through the block, in off the −Z road and out onto the +Z one, and the inflatable tube man stays with the car wash (Tyler, 2026-11-29).
`chooseRoadsideBlock`
prefers blocks where both of that lane's roads are open. Under `?gas=classic` it is a car wash or a
gas station, a coin flip off the city seed (`roadsideKind`, on a stream of its own so the flip moves
nothing else), with the old centred island. Both stand on the same block. `?roadside=carwash` or
`?roadside=gas` pins one. Tyler had the two built side by side to compare and then picked both
(2026-10-17).

**The car wash** (`city/carwash.js`) is a wash tunnel against the block's −Z edge, with its long +Z side open on posts (a pane of
translucent reflective glass, the buildings' curtain glaze at 0.35 opacity, fills each bay between them, so the
brushes turning inside still show through it), a plain cream fascia on three sides (`carWashBlue`, `#F0EACC` — the name outlived the colour; no box along the back, whose inside face was a cream strip across the top of the roof as the camera sees it; the back band is a single quad facing −Z, culled from the game's view and solid when the workshop orbits round behind, where its absence showed a gap under the cap ring), with a trim cap on top that is a ring rather than a lid so the roof deck shows sunk inside the parapet (a `carWashFloor` deck raised to 0.3 under the cap, since the full 0.9 of fascia made the inset too deep; it fills the band's inside faces edge to edge; the 0.3 slot between deck and cap at the back is closed by a thin `carWashFloor`-coloured parapet wall, since with no back band the game's own view looked through it at sky, and the band's blue would have brought back the strip the camera saw across the roof; it butts the cap's underside and the side bands' inner faces and stops short of the deck's back face) (the white soap-bubble discs that once ran round it are gone) with two AC units standing on that deck toward the back, so the front parapet does not hide them (wall-coloured cabinets, 1.5 and 1.1 wide, each with a dark fan grille proud of its top), a concrete lot out front (the darker tunnel floor and its two yellow guide rails run the whole width of the lot to the kerb at both ends, not just under the tunnel (the +X end stops 0.02 short, since flush its end faces shared a plane with the lot slab's), with the way-in chevrons painted on top of the floor: three of the burger's drive-through chevrons, each a pair of flat bars mitred on the centre line so the apex is a clean point, scaled to fit between the guide rails (two overlapping rotated boxes left a gap or a blunt blob at the point)) with two
vacuum bays (their parking lines painted yellow, `carWashBayLine`; just the painted bay lines now; the two vacuum canisters that stood between them, each a round drum on a plinth with a dome and a looped hose, were taken off on the workshop bench, 2026-11-28) and a pay kiosk (a trash can that stood by the corner a step in from the tube man was taken off on the workshop bench, 2026-11-28). The round parts, now just the pylon sign's, are their own smooth-shaded `car-wash-sign` mesh (it was `car-wash-canisters`, after the vacuum canisters and trash can that shared it) since the shell's flat shading facets a drum into slabs (normals re-derived with `toCreasedNormals` at 69° because `bakeColor` gives every face its own normal). The way in is the +X end, the one the camera faces: the chevrons (pointing −X into the tunnel) and the hanging curtain stand at that mouth, while the kiosk has moved off it to stand on the lot in front of the tunnel's middle, just clear of the posts (8.9 in from the block's −X edge, 0.6 out from the open side; workshop bench, 2026-11-28), so a car runs +X to −X. A hot-pink neon strip (`carWashNeon`, 0.18 tall) runs round the roof on the same three visible faces as the fascia, 0.04 proud of the cream band so it never shares its plane; it is part of the unlit glow mesh, so it blooms (added at the workshop bench, 2026-11-28). They were at −X until the workshop bench flipped them (2026-11-28) so the entrance reads from the lot. And a pylon sign (from Tyler's picture, workshop bench, 2026-11-28): a blue banner (`carWashSignBlue`, a rounded extruded slab whose top and bottom edges sag in the middle) reading **CAR WASH** in cream bubble letters (`carWashSignText`; `bubbleWordGeometry` from the donut shop, which grew a C, R, W, H and a space for it), a happy blue car (`carWashSignCar`: a squashed sphere with eyes, a smile, cream headlamps and two wheels) sitting on it with an orange scrub brush on its roof (`carWashSignWood`, yellow `carWashSignBristle` bristles). The banner, letters and car are built in a local frame about the pole's top and sit in the smooth `roundParts` mesh, which is positioned there and starts turned 45° to face the camera (where a frozen shot-mode frame lands). The sign turns slowly about its own y axis at the burger joint's `SIGN_SPIN`, driven from the car wash's `update` (workshop bench, 2026-11-28); a turning object cannot carry the world-coordinate entrance anchor, so it is not stamped and grows through `entryObjects` on the CPU. The sign once had soap bubbles round it (ten of them in their own `car-wash-bubbles` mesh under a soap-film `ShaderMaterial`, before that a stream of five, and before that three, on a bare pole); they are gone, and `entryObjects` holds the brushes, the curtain and the sign. It is scenery only for
now: no car goes through, and nothing routes into it. Chosen last in `createLayout`, after the
graveyard, so adding it moves nothing above; it avoids touching the other landmarks and prefers
quiet, inner blocks, as the burger joint does.

**Taking the block moves no other building.** The towers on it are still split, drawn and built,
into a scratch array that is thrown away (`ghost` in `city/buildings.js`), because skipping them the
way the depot's and the joint's blocks are skipped shifts every draw after them and rebuilds the
skyline. That is what turned the probe's corner sweep red the first time: a reshuffled tower three
blocks away halving a kerb mark. A courtyard, the bank or the helipad drawn onto the roadside block
moves to another lot, picked by hash so nothing else moves with it; the probe holds every other
vertex in place.

**The roof is as tall as it is so the brushes show.** A sightline into the open side climbs 0.92
per unit of z on its way out under the eaves, and the top brush sits 2 up and 1.7 in, so the eaves
have to clear 3.56. At 3.0 the roof hid it.

**The gas station** (`city/gasstation.js`) is a convenience store with a glazed store window on its +X face, another on the front and a plain
green band (no lettering; the skeleton-text bars it once carried are gone) on the block's −X half, and a green canopy over one pump island (along the canopy's outer edge and `ISLAND_END` 0.8 short of it at each end, a post at each end and two pumps `PUMP_SPREAD` 1.7 off its middle) on its +X half, resting on the store's +X parapet at its inner end (no columns, no inner pump), level with the store front to back
and so well back from the +Z kerb, which keeps the tube man's corner open, plus a pylon (its own `gas-station-sign` mesh on a pivot at the pole's foot, out of the shell so the free-drive taxi goes through it and it leans away on a damped spring, `kickSign`; see [gameplay.md](gameplay.md#steering)) with GAS in the donut shop's smooth white bubble letters (`bubbleWordGeometry('GAS', white)`, which carries a G and an A for it, scaled 0.8 to fit the green above the stripe; the panel boxes drop their uvs to merge with the letters, which have none) over a dark price board whose two rows are red neon (`gasNeon`), drawn like the vet clinic's OPEN sign: a rounded-rectangle tube frame round the digits, a capsule bar for the grade and a capsule per digit. The neon is its own unlit mesh (`signNeon` on the pylon, the window's OPEN sign in `neon`, both in the `LANDMARK` glow list at kind `window`) so it blooms apart from the windows. The store's door is the burger joint's at store scale: a glass leaf (`glaze`d onto the sky-streaked glass mesh via `glassMeshes`, so the group carries those panes beside `shell`) in an aluminium frame (`burgerDoorFrame`, `burgerDoorGlass`), with a push bar on two standoffs at hand height (`burgerPushBar`), kept under the green band. The +Z store window is the burger joint's too: a `glaze`d pane (sky streaks), a trim sill and a surround in the wall colour standing 0.1 proud, with the vet clinic's neon OPEN sign (`openSignParts('bar', 1.1)`, uvs dropped) hung in front of the pane and added to the `neon` mesh so it blooms. The pane and the sign share one span (`winX0..winX1`); the flat `gasGlow` panel that used to fill it is gone. The +X window (`sideZ0..sideZ1`) is dressed the same way (a `glaze`d pane, trim sill and 0.1-proud surround, no sign), and the lit `gasGlow` strip that stood there is gone too. The pumps' screens are lit too: each is a thin slab on the pump's face in `gasPumpGlow` (a pale lime, so it reads apart from the warm store windows), added to the unlit `glow` mesh rather than the shell, so it blooms. The
canopy runs the store's own Z span, front to back (`store.z0`..`store.z1`, so 6.8 deep: 1.4 more than the 5.4 it was, for two pumps; before that 4.5 deep and pulled back), so its roof lines up with the mart's. The two roofs also share a height: the store is `STORE_H` = 3.9 with a 0.7 fascia (`PARAPET`), and the canopy's `CAN_H`/`CAN_T` are defined as those two, so the green bands read as one continuous roofline (the store was 3.0 with a 0.9 band, a step below the canopy). Its height is a sightline: the island stands under the canopy's outer +X edge, so a line
from each pump's top leaves across that edge within a unit and clears the 3.9 underside with room to spare (when the pumps sat 2.25 in from the +Z edge it needed 3.72). Lower and the
pumps vanish under their own roof; the probe fires a ray from each pump to check.
The store and the canopy share **one roof**: a single green block from the store's back wall to the canopy's far end (`rx0`..`c.x1`), sunken `CAN_DIP` (0.15) with a `CAN_LIP` (0.35) wide lip of four boxes round the whole edge, and one gray `gasTrim` panel running unbroken across the mart and the pump station, with no parapet standing between them. The dip leaves the overall height unchanged, so the pump sightline above is too. The canopy's own part is only its white soffit.
Out front of the store there are no painted bay lines (the yellow stripes in `gasParkingLine`, the bollards' `#FFDF3D`, before that four white `laneMark` stripes, were taken off by request); two yellow curb blocks stand in their place, one per stall (1.4 × 0.18 × 0.3, in `gasParkingLine`, 1.1 off the store's +Z face), centred between where the lines were so the stalls still read as two bays.
The roof's green lip runs all the way round the one roof block (front, back, −X and the canopy's +X end), so the roofline is one unbroken edge. The yellow stripe runs the whole front and the far end at one height, and the store's two white name bars sit above it.

The small unit on the store roof is `gasRoofUnit`, not `gasTrim`: a darker blue-grey (`#666E7A` against the trim's light `#7B818A`), in its own palette entry so it can be recoloured apart from the trim it used to share. It began a one-step difference off the trim (`#3F4349`, when the trim was `#3E4248`) because the workshop's colour swatch groups surfaces by exact hex and an identical value made the unit and the roof a single swatch; it is now visibly different, and must still never equal `gasTrim`.

**The movie theater** (`city/movietheater.js`) is a **workshop-only** bench model for now: nothing in
the city places it, but it exports a `LANDMARK`, so the workshop catalog finds it on its own. A deep teal
(`cinemaWall`, the complement of the red board, marquee and carpet) brick fly tower with CINEMA lit across a red board on its face, framed in gold, a low cream lobby in front, a marquee over the doors on two posts (a plain red slab: no light strip, no gold trim), poster frames
either side, a red carpet (`cinemaCarpet`) running from the doors across the forecourt to the kerb, and a ticket booth in the forecourt. The plant room on the tower roof is a muted teal-grey
(`cinemaRoofUnit`, only a step lighter than the wall so it blends with the roof rather than glaring), not the coping's dark `cinemaTrim`.
Bulbs run round the sign's frame only, and they chase: every third bulb shares one of three meshes, and the model's `update(dt)` darkens
one mesh at a time, 0.14s per phase, so a dark gap travels round the loop like a marquee's. Whole
meshes taking turns being `visible`, not a colour per bulb, because the glow is unlit vertex colour.
The entrance and the name are on +Z, since only +X and +Z faces are ever seen. The name is lettered
with `wordParts` from `city/roadside.js`, which gained C, I, N and E for it. Colours are the
`cinema*` entries in `palette.js`. Tyler asked for it at the bench (2026-10-20).

**The tube man** (`game/tubeman.js`) flails on the lot's +X+Z corner, the one the camera faces: a
red tube on a blower box, yellow streamers for hair and cuffs, a cartoon face. He is a chain of
capsules jointed end to end, bent by two travelling waves so the S runs up the tube, and every few
seconds he folds over and whips back up with an overshoot. The sway is across the screen, since a
bend toward or away from a camera that never rotates barely shows; the fold goes back over the lot,
because the two other ways out of that corner are roads. He is not tappable: a tall thin hit target
steals taps from markers up-screen of it.

**Which block is a sightline.** `chooseRoadsideBlock` only takes a block where the tube man's corner
and the middle of the block can both be seen over every block up-camera of them, using
the burger joint's height predictions. He stood on the burger joint's apron first, beside its
drive-through lane; Tyler wanted him on a business of his own (2026-10-17).

## The Y intersection

One junction a city where three streets meet 120° apart instead of square (`city/yjunction.js`; on by
default, `?yjunction=classic` or headless `YJUNCTION=classic` for the plain grid; never on
`?city=big`).

**It is still the grid's junction.** It starts as a T, keeps its `(i, j)`, its three neighbours and its
direction codes, and only the ground moves: the junction slides 6 units down its stem and
the two side arms become arcs that leave their far junctions dead straight. So routing, fares and the
traffic model plan through it unchanged, and anything that needs to know where it *stands* asks
`nodeX(i, j)`/`nodeZ(i, j)` (grid.js) instead of `lineX(i)`/`lineZ(j)`. `isBentSegment` and `isYStem`
name its three streets for whatever cannot work on them: roadworks, the building fire and riders keep
off.

**30°, because less does not read.** At 25° it looked like a T somebody had leaned on. 30° makes the
three gaps equal, and it is also the limit: the stem is left 6.8 units of lane where a block has 13.

**Two kinds.** Where a park district has already closed the fourth arm, the park grows a point out to
the junction. Otherwise the street opposite the stem is closed and its two blocks are joined by a small
green with three trees. `planBends` takes the best site by distance from the garage, so it is met
early, with a penalty for closing a street and one for a stem that runs toward the camera, which puts a
row of buildings in front of the bend. It takes no draw, and a site that would cut the city in two is
passed over.

**Not every city has room.** 73% of 400 seeds do. An unpinned game rerolls until it gets one, and a V
with it (main.js, below); a pinned seed keeps the city it names.

**What it costs.** The bent street loses its long straight, so there is no 40-unit run for the overtake
on it, and the short stem queues about one car. Three phases share the
16-second cycle, so each arm gets 3.7 seconds of green where a crossroads gives 6.4. That is why there is one.

Everything drawn round it comes off one circle: kerbs, pavement, dashes and the depth each lot is set
back (`fitLot`). Buildings stay rectangles and step back along the curve one at a time. Free driving
follows the arc (`streetYaw` in game/freedrive.js); rounding the heading to a quarter turn there steered
the car at the kerb. `tools/yjunction.mjs` checks all of it. The native port has it
([native.md](native.md#the-y-the-v-and-the-square)).

## The V intersection

One long street that splits in two round a pointed block, catty-corner from the Y: across the river and
on the other side of town (`city/yjunction.js` again; on by default, `?vjunction=classic` or headless
`VJUNCTION=classic` for the Y alone).

**It is the Y's geometry with a slant at the start.** The Y's arms leave their far junctions straight and
turn 30°. The V's leave at 28° and arrive at 65° (`V_SHAPE`), so there is 50° between them where they
meet and the block between comes to a point. 28° is the limit: past 30° the network stops reading an arm
as the same street carrying on through its far junction, which would cost that junction a third phase.

**It takes six blocks.** The junction slides 24 units down its stem, past where the next one was, so:

- the two blocks behind it are joined, as in the Y's plaza, and the wedge of ground in front of them gets
  the flatiron (`city/flatiron.js`) and the square round it, [below](#the-little-flatiron-and-its-square);
- the two beside the stem are cut to triangles and become greens (block type `green`, which nothing
  builds on or furnishes);
- the street across the stem closes on both sides, and that junction stays only as a point half way down a
  stem two blocks long (`isParkwayMid`, 0.25 of a unit of box, no light, no riders);
- the two at the foot keep everything but the street that closed, so the garage or the burger joint can
  stand there when their own streets are still open.

#### The little flatiron and its square

Two storeys of brick over a café on about half the wedge, its door on the point, and pavement all round
the front of it with three trees, three café tables, a sandwich board and two newspaper boxes (`SQUARE` in
yjunction.js). The first flatiron filled the wedge to the kerb at three storeys and was the largest,
plainest thing on the island ("too big and domineering and one note", Tyler, 2026-12-22). In Joystick mode
the furniture is there to be driven through: [it goes over](#the-post-box-and-the-hot-dog-cart) and the
trees are passed under like any other. The building stops the taxi at its own walls (`flatironWall`, handed to
`buildingBoxes` as an outline), the one building that does: every other is a box, and this one's box was half pavement and café
tables (Tyler, 2026-12-31: "should the tri building have collision that's not a box?").

No flower beds here or on the two greens: each had one lone mound, on the point's bare pavement or half
over a lawn's edge, and they read as dropped there ("Rogue flower pots", Tyler, 2026-12-26). The trees are
drawn from the same stream after them, so `spentBeds` still spends the beds' draws (city/props.js).

**The point always faces the camera.** With the stem running the other way the building stood in front of
the junction and hid it.

**No turn round the point.** From one arm into the other is a 130° hairpin on a 2-unit radius, so
`legalExits` and the network both leave it out (`HAIRPIN` in roadnet.js). Free driving can still do it.

**The drawbridge keeps its runway.** Mega Air flies over the far bank's junction and comes down on the
street straight on from it, so neither the V nor the Y it is paired with may close or bend that street.
Without the rule the V took the stunt out of a third of its cities.

**One seed in 70 has room for the pair.** main.js rolls for one, up to 300 tries, turning a city down
before its network is baked (`accept` in `createLayout`): 25 ms in the middle and 160 at the 99th
percentile over 300 loads, in Node on a desktop core. One load in 75 runs out and settles for the Y
alone. The bank turned up in 15 of 17 such cities against 27 of the first 30 seeds, and every other
landmark as often as ever.

## Park districts close roads

A park district is **two adjacent blocks plus the road that used to separate them**, merged into
one solid green mass.

The first version left the road in place, which produced two parks either side of a street — still
the same repeating grid, just greener. Closing the segment is what actually breaks the rhythm.

The closure is real, not cosmetic. `setClosedSegments()` removes the segment from `legalExits`, so
traffic routes around it and the router plans around it for free.

**Which blocks are green is registered the same way** — `setParkBlocks()` beside the closures, read
back through `isParkBlock(bi, bj)`. A park is a fact about the ground that anything placing a marker
on a kerb has to be able to ask about without holding the layout array: the courier board is the
caller, and it keeps both ends of a package off the grass
([gameplay.md](gameplay.md#the-package-courier)). Registered as blocks rather than as junctions,
because a junction has four corners and a marker only ever uses one of them — which one is
`cornerFor`'s business, in `game/fares.js`.

### One pocket park is guaranteed

Besides the two districts and the 2–5% roll for a lone pocket park on each block, `createLayout`
always hands **one more built block back to the grass**, because the districts now hold the statue,
the pond, the court and the skatepark between them and the open lawn had all been built on. It must
be off downtown (`centrality < 0.6`) and touch no other park on any side or corner, so it reads as a
separate green. It takes **no draw**: the candidate is hashed off the districts' positions, so the
depot and the burger joint downstream keep their stream. Over 80 seeds the share of cities with no
lone pocket park went from 32 to 0.

The probe's pond checks used to plan the statue and the pond off two separate `parkPlots` calls.
`planPond` keeps out of the statue's park by *identity*, so it never saw the statue's plot and could
put the probe's pond in it. It passed only because no seed had drawn that until this block moved the
stream. All three now share one plots array.

### A park has a frontage

A park is a block on a street, so it presents the same pavement to the street that a built block
does: `ground.js` lays a **1.6-unit walk** (`PARK_WALK`) around the inside of the kerb and cuts the lawn out of
it (one `ShapeGeometry` with a hole, rather than grass laid over paving — two coplanar opaque
surfaces cost the overlap twice). Without it, a park was the one block in the city with no frontage
at all: the 0.15 of kerb a block's platform leaves showing is about a pixel at play zoom, so against
grass the edge vanished and the green read as a rug dropped on the asphalt.

`PARK_EDGE` — the kerb plus that walk — is where the green starts, and it is **exported because two
other systems stand things on the grass**: `props.js` plants trunks clear of it and `birds.js` keeps
the flock off the paving. Both derived their margin from the bare 0.15 before the walk existed, so
both would have been left standing on it. The probe measures the inset off the mesh rather than
trusting the constant, and checks the winding of the ring while it is there — a hole is triangulated
by earcut, not laid out in rows.

### Benches, and one statue

The walk is also what the benches are placed against — **on the lawn, a step inside the paving**
rather than on it. A bench on the walk's centreline is where a bench in the street goes, but a
park's walk is a thing you go *round* the park on, and furniture parked in the middle of it reads
as an obstacle rather than as somewhere to sit. `planParkFurniture()` in `props.js` spreads slots
evenly along each side of a plot — random points on a 32-unit district side put two benches back to
back about as often as they put them anywhere useful, and a park is the one place in this city where
evenly spaced furniture is more truthful than scattered furniture — then takes about half of them,
which comes out at two or three round a pocket park and five or six round a district. Every bench
faces **into** the park.

**The taxi can take one out** (`planParkBenches` in `game/streetprops.js`; Tyler, 2026-12-28: "make all benches
smash able"): the slats fly, the iron goes over, and a new one comes up as the
[post boxes](#the-post-box-and-the-hot-dog-cart) do. It lands no combo. A standing bench stays in the props mesh, at no
draw call of its own; the hit folds its vertices away (`standBench`) and shows a body in its place. Anybody sitting on
it jumps clear and stands in front of where it was until there is a bench again and nobody is looking
(`stepSeat`, `game/neighbors.js`). The [courtyard's](#the-courtyard-block) two are behind a railing the taxi
cannot pass, so they stay put.

**Exactly one statue in a city**, the same shape of decision as the courtyard block and the helipad
and taken for the same reason: rolled per park it came out two or three times on most seeds, and the
third statue in a five-block city is a municipal habit rather than a landmark. It prefers a district,
because a district's centre is *the road that used to run between its two blocks* — the one spot in a
park that was never anything else. It brings its own square of paving with it (`city/ground.js` is
built before anything has decided where the statue goes, so a plaza planned in one file and drawn in
another would be two things to keep in step), and the trees are planted afterwards and keep out of
its clearing.

The figure is hand-built from boxes rather than taken from `geometry/person.js`: that one is a rig,
a Group of separately-pivoting limbs with materials of their own, and what a merged props mesh needs
is geometry that never moves again.

The placement rules are swept over seeds in `tools/probe.mjs` rather than looked at on one — a bench
half on the grass and a city with three statues in it are both perfectly plausible on the seed you
happen to be looking at.

The districts and the lone pocket parks are also the only thing in the city with any wildlife in it:
`game/birds.js` reads the same bounds `city/props.js` plants trees inside, and puts a flock down on
one of them. **Two flocks, in two different parks** — every seed produces between two and five green
areas big enough to hold one, and one flock left the other four empty. See
[rendering.md](rendering.md#the-park-flock--gamebirdsjs-geometrybirdjs).

This is the one generation step that can silently break the game, so the probe asserts two things:
no vehicle is ever inside a park's bounds, **and** all 5,184 `(approach, destination)` pairs remain
routable. Closing the wrong pair of roads could strand a corner of the city with no error at all.

Because a city seed can be rolled (`?seed=random`, [architecture.md](architecture.md#seeding)),
`main.js` runs `isCityConnected()` (grid.js) after every `createLayout` and rerolls the seed if
the directed state graph isn't strongly connected. Two BFS passes on 144 nodes — cheap, and it
never gets to spend time meshing a broken city.

> A known limitation: districts are pairs of blocks only. Larger ones would close more roads and
> need a connectivity guarantee stronger than the current all-pairs check.

### A duck pond

**A rounded rectangle, up to 17 by 7.4, laid along a park district's long axis** (Tyler, 2026-11-25:
"a larger pond that maybe more rectangular with rounded edges"). `planRink` prefers a district the
statue did not take and fills its 12-unit short side to the same `POND_SET` from the walk the round
pond kept; on a single block the plot clamps it back to about a square. Its shape is what lets it
freeze into a believable ice rink at the holidays ([rendering.md](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs)).
Everything that keeps off the water — the trees, the grass, the court, the skatepark, the lamps, the
walking birds — asks `pondDist`, `pondNear` or `pondKeepOut`, which answer for either shape, rather
than reading a radius. `?pond=classic` keeps the lobed round pond the rest of this section describes.

**Exactly one a city, and never in the statue's park.** Those are the two things a municipality puts
in the middle of a green, and standing them in the same one leaves every other park with nothing —
the same argument that keeps the two flocks off one lawn. `planPond` (`city/pond.js`) takes a plot
the statue did not, and it is a plain draw rather than the statue's preference for a district: a
statue wants the one spot in a park that was never anything else, and a pond wants nothing in
particular.

It is a **shore ring with the water as a hole in it**, both cut from one list of rim points so the
two can't disagree, and the outline is a circle bent by two low-frequency lobes rather than jittered
per point — 20 independent radii make a star, and smoothing them costs more code than not making the
mistake. What that buys is a guarantee rather than a look: the outline never comes in by more than
the lobes' own amplitudes, so `pond.water` is a radius the water certainly covers and `game/ducks.js`
can bound its birds by a number instead of re-evaluating the shape. See
[rendering.md](rendering.md#the-duck-pond--citypondjs-gameducksjs) for the water itself.

**The size floor is the birds, not the water.** A duck is drawn at the flock's own 1.3 units (the
same deliberate lie every animal in this game is drawn at) and loses a third of that to the
waterline, so a pond has to be several of them across before it stops being a puddle with three
birds jammed into it. 2.9 of radius is the floor; the setback that holds it inside the lawn is
`PARK_EDGE + 1.15`, which clears the bench band with a quarter-unit to spare and — the reason it is
not more — is what lets a block with an arterial down one side still hold one. At the wider setback
a quarter of all cities had nowhere to put a pond.

Three things then have to keep out of the water, and they are handled in three different places
because they arrive at three different times. The **benches** are the setback above, decided before
either exists. The **trees** are a rejection in `createProps`, at the pond's radius plus a crown's
own reach — a tree leaning over a bench is shade, and a tree leaning over a pond is a tree growing
out of it. And the **flock** is handed the pond as a keep-out circle, which is not the same job as
the other two: a bird has a *path*, and a target pushed to the far shore is a perfectly dry
destination with a pond in the way of it. `stopAtShore` clips the walk at the water's edge instead.

### A basketball court

**Exactly one a city**, on the pond's terms: scenery, nothing routes round it, nothing on it can be
tapped. `planCourt` (`city/blacktop.js`) draws after the pond on the same stream and places the
slab *around* the statue's plaza and the pond rather than instead of them, so it can share a
district with either — which is what gets every city one. It tries every length from 13 down to 9
at nine slide positions along each plot's long axis and prefers a district at the longest length
that fits; a full 13 cannot clear the statue's plaza from either half of a district, so in the
statue's district it comes out at 12.

- **The court has its own frame** (`u` along, `v` across) and `toWorld` maps it onto whichever axis
  it lies along. The mapping is a reflection on a Z-axis court, which is harmless only because
  nothing is built by rotating: boxes are sized through `boxAt` and every flat surface goes through
  `ShapeGeometry`, which rewinds itself to face up. The probe computes every triangle's normal from
  its winding.
- **No fence.** The first build ran a translucent chain-link panel down the far side and across the
  far end; it came out because the court reads better open to the lawn.
- **Two meshes, not one.** The slab and its paint merge into the props mesh. The hoops are a mesh of
  their own, because the props mesh is handed to the fare board's sightline field
  (`game/sightline.js`), which stamps each triangle's peak across its whole footprint, so thin
  furniture stamps as a solid column or wall. The fence showed what that costs: its 3.1-high top
  rail stamped as a wall with no gap under it and threw away a kerb corner a real ray could see 85%
  of.
- Benches the slab would stand on are filtered out after the plan (a filter, so no other bench
  moves); the ones left beside the court face it. Trees keep a crown's reach off it, grass a card's,
  and both flocks treat it as a rectangular keep-out (`offRect`/`stopAtRect` in `game/birds.js`).
- The single extra draw lands ahead of the trees in the props stream, so **every seed's park trees
  moved** when the court arrived, the same trade the pond made.

The players are `game/hoopers.js`, on the run seed (`+313`): one most of the time, two in 60% of
runs, each with a ball and a hoop of their own and kept on their own half. Dribble out to a spot in
range, settle, jump shot, watch it, chase the rebound, repeat. The arc is solved for a flight time
rather than an angle so it always arrives where it was aimed, and make or miss is decided at the
release as an aim point (dead centre, or a point on the ring). The poses live in
`geometry/person.js` as pure functions of phase (`dribblePose`, `shotPose`, `handAt`) so the ball
can be put in the hands that are holding it rather than in a second copy of the arm's geometry.
The probe runs five minutes of it: the ball never sinks into or leaves the slab, and every miss is
fetched. `?shot=court` and `?shot=court-far` frame it.

A **boom box** sits beside the court, playing to them (`planBoombox` in `city/blacktop.js`, drawn by
`game/boombox.js`). Where it goes takes no draw from the props stream: it faces the court, and the
spots round the court are ranked by how squarely that face turns to the camera — the speakers are
the read, so the far sideline first, then the **far sideline's apron** (set down on the blacktop
outside the lines), the far baseline after that, the near ones last — then the first on the lawn
and clear of benches, statue, pond and skatepark wins. The apron used to rank *behind* the far
baseline, and a court with no lawn up-screen of it put the box beside a hoop's pole with the park's
trees between it and the camera (9 boxes in 40 seeds); in practice the box now always stands at the
far sideline, on the lawn or the apron (13 in 40 on the apron), and on the half of it further from
the camera — the near hoop's backboard is thrown up-screen onto the other half. On each beat it hops, squashes as it lands, its woofers pump, and an orange quaver or beamed pair floats up over
it; the notes are opaque and go out by shrinking, because a translucent one blends twice where its
head, stem and flag overlap. Only the box is in the city's entrance wave; the notes follow its scale
and visibility, because the wave also owns `visible` on what it is handed and once switched the
pool's never-emitted spares on at the world origin. It is silent for now — see [audio.md](audio.md#the-boom-box) for the
hook.

### A skatepark

**Exactly one a city**, the court's neighbour and on the court's terms: scenery, nothing routes
round it, nothing on it can be tapped. `planSkatepark` (`city/skatepark.js`) plans after the court
and keeps clear of the statue's plaza, the pond *and the court*. It takes **no draw** from the props
stream: the winner is the longest slab in a district, then the one furthest from the court, so the
only trees it moves are the ones its keep-out turns away. Over 80 seeds every city got one, mostly
11 or 12 long in half of the statue's district.

- Two quarter pipes across the ends (radius 2.3, cut off at 72° so the lip is 1.57, about shoulder
  height on a figure), a deck behind each, and one feature per lane down the flat between them: a
  grind rail on the −v lane and a funbox on the +v.
- **Its frame is a rotation, not the court's swap.** A ramp is an `ExtrudeGeometry`, and a reflected
  extrusion is wound inside out, so a Z-axis park is the X-axis one turned a quarter about Y,
  (x, z) = (−v, u). The probe sums every piece's signed volume to hold the winding to account.
- Two meshes, the court's split: the concrete (slab, ramps, funbox) merges into the props mesh and
  *is* a sightline occluder, because a 1.57 quarter pipe does hide things; the coping and the rail
  are thin metal and get a mesh of their own (`skatepark-frame`).
- Benches go through the court's `clearBenches`, grass through `onCourt` and birds get a keep-out
  rectangle; all three only read a slab's centre, axis and size, which the two share.

The riders are `game/skaters.js`, on the run seed (`+349`): **two of them taking turns**,
one on the ramp at a time, which is how a mini ramp is actually skated and what keeps them out of
each other's way by construction.

- **The session.** The ones not riding wait on the decks, out past the lanes (`WAIT_OUT`) and back
  from the coping (`WAIT_IN`), board stood on its tail on the side away from the middle, watching
  whoever is up and throwing an arm up when they land something. A turn ends in a rest on the deck
  (`handover`): the rider steps off, kicks the board up into a hand and walks to a free spot; the
  next one lays theirs down, hops on and drops in. Whoever is standing on the spot the rider is
  walking to goes first, so nobody walks into anybody; otherwise the longest waiter goes once the
  deck is clear (`stepSession`). Each rider has a style of their own (`makeStyle`) — how low they
  ride, how deep they load a pop, how long a turn lasts, which tricks they like.
- **Grinds throw sparks.** A 50-50, a 5-0 (back truck, nose up) and a nosegrind on the rail, and a
  50-50 along the coping from one lane to the other. Steel on steel only — a boardslide throws none.
  The sparks go through the taxi's own pool (`game/sparks.js`, grown 64 → 96 for it) at about a
  third of its throw, so a grind costs no draw call of its own.
- **Bails.** About one kickflip or shove-it over the funbox in five (per rider, 12–26%) does not come
  back under the feet: the board is late and the rider has jumped clear of it. They land running,
  the board rolls on up the transition alone and back down, and they trap it with a foot and hop
  on — or walk to it if it stopped short — then push off toward the near end.
- **Knees.** Every beat goes deeper than the solo rider's: a pop is loaded lower and for longer
  (`POP_LOAD`, `POP_WINDOW`), including on the way up to the lip for an air, and leaves with the
  legs snapping straight (`POP_SNAP`); every landing sinks further (`LAND_SINK`); manuals (and now
  nose manuals) ride in the deep crouch.
- **What reads at play zoom.** The figure is ~25px tall there. The turn-taking, the walk with the
  board, the drop-ins, a bail's runaway board and the bigger crouch-and-pop all read. The grind
  sparks read as a flicker of orange off the rail or the coping — the bloom does most of that work.
  The 5-0/nosegrind tilt, the nose manual and the board stood beside a waiter are close-up details.

- **Now and then one is hurt** and [the ambulance](traffic.md#the-ambulance) fetches them (`care`). Nobody else drops in while the crew is there.

`?skaters=classic` is the solo rider below, as it was before the session. Each rider is still a
pendulum on the lane's surface (`surfaceAt`), pumped on entering the flat so the far end peaks
where its trick wants it, but now with its energy kept (`E`) so a hop or a grind can take it off the
surface and hand it back at the budgeted speed. Between passes it carves across the transition to
the other lane about half the time, spread over the path it covers up there so it is finished by
the flat. The ends draw from kickturns, airs (grabbed, kickflipped, a full 360), a rock to fakie, a
180 on the deck and a rest; the middle from ollies, kickflips and shove-its over the funbox, a
manual across its top, and 50-50s and boardslides down the rail. Stance is not stored: fakie is
travelling toward the tail, and a rock or a 360 is what toggles it.

- **The board is a rigid stick on two trucks.** Its pitch is the slope of the surface's upper hull
  under the wheelbase, and its height the lowest it can sit at that pitch without a wheel in the
  concrete (`restSlope` / `restHeight`). The first cut oriented the board off the slope under its
  middle, which on the funbox's piecewise-flat kickers flipped it 24° in one frame — the "snap".
  Now only the *jumps* in the hull's slope are eased (`TIP_STEP`, `TIP_W`), so the board tips over
  an edge in about a sixth of a second while still following a transition exactly.
- **The body is springs**, driven by what the rider feels: the load into a transition sinks the
  knees, deceleration pitches the body over the nose and the arms come up against it, a landing
  compresses. Underdamped on purpose — the overshoot is most of what reads as alive.
  `person.ride()` takes the dials; a lean folds the front knee so the feet stay on the deck.
- **It rides bent.** The figure has a waist now (`chest` in `geometry/person.js`, identity for every
  pose but `ride`), and the stance is a real one: knees well bent all the time, the chest folded
  over them, arms low and loose until a grind or an air needs them out. #461's set points (a 0.1
  crouch, an upright back, arms a radian out) read as a frozen T-pose and are kept behind
  `?skater=stiff`.

- **It pushes.** Half the forward passes end in a lazy kickturn low on the transition, and the
  pass back comes down the clear middle of the flat with the back foot off the board, kicking
  one to three times before it goes back on for the glide into the far end. The speed for that end
  is earned on the ground — each kick adds its share of the energy while the foot is planted — so
  the rider visibly comes in slow and leaves fast. The foot is planted in the world and the board
  rolls past it, the leg is a two-bone solve (`plantFoot` in `geometry/person.js`), and the front
  knee folds to `PUSH_DROP` so the back leg can reach the floor 0.255 under the deck. Only passes
  that come back with the toes toward the camera push: the foot goes down on the toe side, and the
  other way round it is hidden behind the rider's back for the whole pass.
  `?skatepush=classic` leaves the rider pumping only.

The probe runs the session for five minutes over four runs: two riders, never two on the
ramp at once, every one of them getting turns, coping grinds and sparks thrown, bails that end
back on the board, and no two figures ever closer than 0.9. Then the solo rider, the same
way: one rider, no wheel ever under the concrete, the board
never more than 0.12 rad of pitch in a frame, both lanes and at least ten tricks, and pushes whose
foot sits on the floor without sliding and leave the rider at least 1.4× faster. `?skater=classic`
is the first cut (`game/skatersclassic.js`): two riders in 75% of runs, each in its own lane, airs
and kickturns only, and it keeps its own probe check. `?shot=skatepark` and `?shot=skatepark-far` frame it.

### The people

Everybody in the game is one figure: the rider hailing you, the road crew, the hoopers, Santa. It is
still made of blocks, and since 2026-12-26 it has hands with thumbs, shoes, tall eyes that blink, and
a build of its own (Tyler: "blocky characters are fun, but lacking detail and movement feels
stilted", then "let's go w/ these new block people and all the fun variations").

- **Who.** `geometry/people.js` holds seventeen named people (`CAST`) and a dealer for strangers
  (`dealLook`): height, width, belly, leg length, skin, hair, hijab, turban, skirt, suit, and a
  temperament that changes how they move. `createLookDeck` deals a run's riders so the same person
  does not turn up twice.
- **Object heads are rare on purpose.** A television, a toaster, a cactus and a traffic light. The
  first two are the celebrity and the thrill seeker, so the head says what the ride is; the other
  two turn up twice in a deck of fifty. A fish tank and a coffee cup were drawn and dropped: at 24
  pixels they were a pale smudge.
- **How they move.** `geometry/blockmoves.js` is poses as pure functions of time, with the hips,
  shoulders and head out of step with each other. `geometry/blockperson.js` solves the limbs, so a
  foot that is down stays down. The older poses (the skaters', the hoopers', the dive) are written
  for the old joints; `createPoses` in `geometry/person.js` drives either figure with them.
- **A temper.** With a quarter of the clock left a rider stops waving and starts to stamp
  (`TEMPER_FROM` in game/fares.js). Neighboring riders wave out of step (`WAVE_STAGGER`).
- **One draw each.** One rigid skinned mesh to a person, against nine meshes and a shadow proxy
  before. Luggage is still a mesh of its own.

`?people=classic` has the figure from before.

### The neighbors

Fifty or so people who do not want a taxi (`game/neighbors.js`; Tyler, 2026-12-26: "add some filler
people to the city? on the sidewalks, waiting at shops, sitting in the park etc"). Walkers going
round their block, lines of two and three at shop doors, people on the park benches and twos talking
on the grass, planned off the run seed by `planNeighbors`.

- **They never raise an arm.** That is a rider's gesture and the thing you scan the city for.
  `tools/neighbors.mjs` holds them to it. People standing still keep off the corners, and a walker
  who comes up to a waiting rider turns round.
- **The taxi never goes through one.** They carry the parks' dodger (below), on 0.55 s of warning
  rather than 1.2, or the whole sidewalk would jump whenever the taxi turned a corner. A taxi keeping
  to its lanes is ignored unless it is up on a block.
- **Six to a draw.** A batch is six people near each other on one skinned mesh, nine batches at most.
  A person off the screen is walked but not posed, and a batch nobody of which is in view is not
  drawn. The figures are not in the scene graph.
- **What is clear** comes from the sightline's height field, which rounds shopfronts out by up to
  half a unit, so walkers test a radius of 0.2 rather than their own 0.42.

### Out of the taxi's way

**The hoopers, the skaters and a Snow Day's rink skaters scatter when the taxi comes at them**
(default; `?scatter=classic` drives through them as it always did). They are scenery with no
collisions, and in Joystick mode the taxi drives anywhere a building is not standing — onto the
court, across the skatepark's flat, over the ice — so it used to go straight through them. Tyler:
"make sure ... a player can never run over a block person". Each figure carries a dodger
(`game/scatter.js`) fed one shared watch on the taxi, measured once a frame off its change in
position, so it is right in every mode — the lanes, free driving, a drift, reversing, a Big Air —
without knowing any of them.

- **Run.** The taxi's path is projected 1.2 s ahead along its velocity and along its nose (a drift
  goes one way and points another), with the strip as wide as the body *sweeps* along that line —
  a car sliding at 40° sweeps a strip as wide as it is long, which the first cut missed and the
  guard below had to cover on one drift pass in three. Anyone inside it runs square to the line,
  the shortest way out, and 1.3 past its edge.
- **Dive.** Where a sprint (5.2 u/s) cannot clear the strip before the bumper arrives — a drift
  kick at ~28 u/s, or a car coming down out of the sky — they throw themselves flat out sideways
  (9 u/s, `person.dive`), lie a beat, and scramble up.
- **The guard.** Every frame, whatever the first two did, a figure whose feet are inside the drawn
  taxi's footprint (one frame extrapolated, since the scenery steps on last frame's taxi) is put on
  its edge and sent into a dive from there. It is what makes "never" a guarantee rather than a
  tuning claim. `tools/scatter.mjs` drives 192 passes each through the court and the flat — four
  speeds from a crawl to a drift kick, eight headings, dead on and offset, plain, drifting and Big
  Air — and checks nobody is ever drawn under the car, that the guard acted on at most 5% of
  passes (it is typically 0–2), and that everyone is back at play within 15 s. Under
  `scatter=classic` the same passes go through them, which is the control.
- **Back to play once it has gone.** Clear, they turn to watch it, hands to the head for a beat,
  and stay put while it is within 5.5 of them or of where they want to be — a taxi parked on the
  court is stared at, not walked into — then walk back and hand over to their own simulation. A
  hooper drops the ball, walks back onto the court and goes after it. A skater on the flat bails —
  the board rolls on, the session's own bail — and walks back to it and gets on; nobody drops in
  with the taxi on or within 4 of the slab, and a rider resting on a deck stays up there. Riders up
  a quarter pipe or on a deck are left alone: free driving meets the ramps as walls
  (`skateSolids`), so they are out of reach — which is also why `?skatewall=classic` and the first
  cut's skaters (`?skater=classic`) do not scatter.

### Long grass

`city/grass.js` scatters tufts over every lawn: one alpha-cut card per tuft, cut from a small atlas
of blade drawings built in code (`util/cutout.js`: a `DataTexture` with its mip chain drawn level by level, so a blade
thins to a texel rather than averaging away under the 0.5 cut). Clumped by value noise rather than
spread evenly, because an even scatter reads as a texture laid over the park.

- **Every card faces the camera.** The view never turns, so a crossed pair would leave one card
  edge-on for the whole game. Each spans the screen's horizontal with ±0.6 rad of yaw; the probe
  asserts the winding.
- **Lit as the lawn.** Every vertex carries the ground's up normal and the material
  (`propMaterial({ cutout })`) is smooth-shaded so that normal is the one used — a flat-shaded card
  lights as its own camera-facing face and every tuft came out as a pale chip. The root is the
  lawn's colour, so only the tip (`grassTip`) shows.
- **Receives shadows, casts none, and is not an AO occluder.** The prepass would draw each card as
  a solid quad. It still *receives* AO, deliberately: what sits behind a tuft on screen is the lawn
  it grows from.
- Kept off the walk (both card ends, not just the root), the statue's plaza, the pond and the
  benches — swept over seeds in the probe. Its own stream (`seed + 122`), so retuning it moves no tree.
- Up to 0.9 tall — level with a bench's backrest — because that is the height at which a clump
  reads as a volume the tree shadows lie *across*. It does hide the lower half of a bird walking
  through it, which is meadow behaviour rather than a bug.
- **The edge lawns grow it too** (default; `?edgegrass=classic` leaves them flat green): the north
  park, the park shore beside it and the south shore's strip. Each module hands `createGrass` its
  lawn as an area (`grass` on what `createNorthPark`, `createParkShore` and `createSouthShore`
  return: bounds, an outline test, what stands on it, a density), scattered by the same rule off
  its own stream (`seed + 123`) and appended to the same mesh, so the edges cost triangles and no
  draw call. Kept off the park's paths, lake bank, drives and wall, the shore's walkway and cart,
  and the L's footings. The north park thins north (`NORTH_THIN`: gone by ~70% of the depth, where
  the wood stands — at full density it was ~7,200 tufts, four times every other park together) and
  every edge thins to nothing over the last 8 units before its lawn feathers out, so the grass
  never stops on a line the lawn runs past. Measured headless (`tools/perf.mjs`, seed 7): ~2,950
  tufts north and ~3,450 south, 308 draws either way, 651.1k → 664.0k triangles a frame (+2%). The
  `?bench` row `edge grass off` is there for the alpha-tested overdraw, which only a phone measures.
- **The graveyard grows it too** (default; `?gravegrass=classic` leaves the lawn flat): the lot
  inside the fence hands `createGrass` an area (`grass` on what `createGraveyard` returns) off its
  own stream (`seed + 124`), appended last. Rooted in `graveGrass` rather than the parks' green, at
  0.75 of a park tuft's height so no clump tops a headstone, and kept off the plinth, the path, the
  open gate leaves, the tree's trunk, the statue's square and each stone with the grave in front of
  it — the front reach matters most, since a tuft on the grave stands between the camera and the
  stone's face. About 90 tufts a lot, so ~180 triangles in the same draw. The probe checks the
  built cards against the fence, the path and the stones the graveyard reports.

- **The lawns round the Y and the V grow it too** (`planJunctionGrass`). They are outlines, not a park's
  rectangle, so nothing planted them until 2026-12-26 (Tyler: "we're not putting grass cards on all the
  grass areas"). `lawns` on each junction's plan (city/yjunction.js) is both what `yJunctionGround` lays
  and what the tufts are kept inside; a Y against a park plants only the stretch past the park's own
  rectangle. Off a stream per junction, appended last to the same mesh: ~700 tufts round seed 296's V
  and Y, and no draw call.

### Leaf fuzz on the crowns

`city/canopyfuzz.js` is the same card technique on the trees: leaf-cluster cards scattered over
every canopy lobe, half sunk into it, so a crown's silhouette goes ragged while its facets still
read through the middle. `treeParts` records each lobe as it builds it (`crowns`) — a record, not
a draw, so the probe asserts a tree grown with it is identical to one grown without. Each card
carries the **lobe's outward normal** where it stands, so the fuzz lights with the crown's own
light direction rather than as a pale crust; cards on the far side of a lobe, which the fixed
camera never sees, are dropped after the draw. Covers the parks', the medians' and the courtyard's
trees; `seed + 144`. The atlas builder both share is `util/cutout.js`.

## The 6 × 7 city and the central park

`?city=big` (`CITY=big` for a headless tool) is 6 × 7 blocks, 36 of them land, with a **2 × 2
central park** and a curving road through it (`city/centralpark.js`). The default 5 × 6 city has
straight roads only. Ambient traffic scales with the street: 16 to 30 cars on the big city against
the default's 12 to 22 ([difficulty.md](difficulty.md)).

The park road is a trick worth knowing before extending it. Every grid road round the park's middle
junction is **closed**, so the road markings, the junction paint, the depot and drive-through
filters and `isCityConnected` all see one solid green. The road is then put back **in the network
only**, as two arcs, W → middle → E, with opposite bulge so they meet tangent. Keeping the middle
junction as a node is what keeps every lane between grid-adjacent nodes, which the sim's grid view
(`car.i`, `car.j`, `car.d`, `laneByGrid`) still needs; a single arc spanning the park would hand ~20
callers a `null`. The middle node has two arms and nothing crossing, so it bakes as uncontrolled,
and it is kept off the fare board (`isParkwayMid`) because its kerb corner is lawn.

The bulge, 0.25, bends the road 28° into the junctions at each end, inside the 30° at which the
network still calls it the same street as the road it continues — one signal phase, driven straight
on. That needed two network fixes the grid never exercised: a road carrying on through at an angle
is not a crossing road (it was holding both arms 8.5 back), and `planeCrossing` never trimmed a
curved lane at its far end. The lawns are built by offsetting the centreline further for each layer
(kerb, walk, grass) rather than by insetting the kerb polygon, whose clipped ends fold.

The park road is one-way in a direction the seed picks: one lane down the centreline of a 6-wide
road, with chevrons a quarter, half and three quarters of the way along and no centre line. `?parkway=twoway`
(`PARKWAY=twoway` headless) gives it two lanes.

The park road is the one road the grid has no opinion about, so `tools/roadnet.mjs` leaves its lanes
out of the grid comparisons. It also skips the trim checks at the road's two end junctions: the road
leaves them 28° off square, so its kerb holds the cross street ~0.6 further back than
`junctionReach` (which knows only square crossings) says. Several probe sweeps skip the park's
middle junction facing against the one-way, which no car can be in. `npm run check` covers the
default city; `CITY=big npm run check` is the big one's suite.

## Ground, buildings, props

| File | Produces | Notes |
|---|---|---|
| `ground.js` | asphalt slab, road surface, kerbs (`KERB_H = 0.35`), block tops — a park's is a walk around a lawn, [above](#a-park-has-a-frontage) — crosswalks | One merged mesh, plus the edge fade as a child — alpha can't ride in the merge's 3-component colour. Crosswalks are omitted at unsignalised junctions — a crosswalk implies a signal. |
| `buildings.js` | towers, courtyard blocks, façades, roof furniture | One merged mesh. Height ceiling is deliberately low; tall towers hid the taxi. See [what a building is made of](#what-a-building-is-made-of). |
| `props.js` | trees, park benches, the statue | Merged per material via `bakeColor`, so hundreds of props cost one draw call. Placement is [above](#benches-and-one-statue). |
| `markings.js` | worn paint: zebras at three junctions, two STOPs, bike lanes (one street, both river banks), a bike box, a hatched box junction, a TAXI rank | Merged into the ground mesh, so no draw call of its own. [Below](#street-markings). |
| `manholes.js` | seven or eight manhole covers, three of them venting steam (`game/manholesteam.js`) | Its own mesh, wet in the rain, not brushed. [Below](#manhole-covers). |
| `game/streetprops.js`, `geometry/streetprops.js` | two blue post boxes and a hot dog cart on the kerb | Their own meshes, since they fall over. [Below](#the-post-box-and-the-hot-dog-cart). |

### Street markings

`city/markings.js`. The rule (Tyler, 2026-11-25) is **a few of each, and none of it fresh**: the
first cut put a zebra, a stop line and a STOP on every all-way-stop approach, and at the city's
framing that was a wallpaper of white rather than a street. Now, off the ground's seed:

- **Zebra crossings at three junctions** (`CROSSING_JUNCTIONS`, at least 30 apart), across ordinary
  streets only, with a **stop line** on each approach — 1.55..1.85 off the box edge, under the nose
  of a car holding at `STOP_SETBACK`, so it reads as pulled up to the line.
- **STOP on two approaches** elsewhere (`STOP_WORDS`), each with its line, chosen to read the right
  way up from this camera. 3×5 pixel letters stretched 1.75× along the lane. Nothing checks they are
  in clear view, so one can land behind a building.
- **Bike lanes** on one ordinary street running along Z (never the garage's), and down the river side
  of both bank roads for their whole length (Tyler, 2026-11-25). A white edge line 1.3 in from the kerb
  (3.2 off an ordinary street's centreline; measured from the kerb so it lands right on a bank road
  that is a main road), a dull red lane running up to each junction box (or to a zebra) and a bicycle
  past each junction. On a bank road the lane runs straight on through every junction with nothing
  on its river side, and stops only at the bridges, `BANK_CORNER` short of them, where the bank's kerb
  starts to curve ([river.md](river.md)). At the west ring road it carries on past the last
  junction to the coast, so it runs off into the edge fog rather than ending in view (not east, where
  the harbor's quays begin). A brighter red band across each junction mouth
  was cut (Tyler, 2026-11-25).
- **Three one-offs**: a **green bike box** ahead of the stop line on one bike-lane approach, never
  beside a rounded bank corner, where the lane has already ended (the car
  line moves back 2.2), an **amber hatched keep-clear box** across the road in front of the garage door,
  as a landmark for the depot (stripes one way only: a cross-hatch overlaps itself, and two worn cells
  on one plane are a z-fight; the centre dashes stop either side of it), and a **TAXI rank** on the
  garage's kerb past the door.
- **Cobbled median strips**: a main road's planted islands are joined across a junction by a flush
  strip of setts the island's width (running bond, each sett its own shade, a pale soldier course down
  both edges), so the median reads as one line rather than a row of planters. Only where the crossing
  road leaves one side (a T, which is every bank junction without a bridge): at a four-way the islands
  just end (Tyler, 2026-11-25: "no cobble stone at 4-way intersections"). At the fill level so a manhole
  lies on top; it runs under each island's nose so the rounded cap hides its square end; and where two
  main roads cross, the z strip is cut round the x one so the two never share a plane.
- **Kerbs**: the kerb stone is a cooler grey a step darker than the warm pavement (`kerb`), so a block
  reads as an edge and a top rather than one tan slab, and five lengths of it are painted (Tyler,
  2026-11-25): three red no-parking runs just past a corner and two green loading runs mid-block, only
  on ordinary built blocks and only on the +x/+z faces the camera sees; yellow all the way round the
  cemetery; and red down one camera-facing side of one park. Each is a row of short boxes 0.012 proud
  of the stone, worn piece by piece, stopping short of the rounded corners.
- **No median stubs.** The double line between an arterial island's nose and the junction (1.8..3.7
  units) read as stray dashes, so outside `?markings=classic` the island's nose is the only divider there.

**Everything is worn**, baked into vertex colour rather than a shader (the road-texture shader is on
an unmerged branch, and this way it is the same on both renderers for no fragment cost): each mark is
cut into 0.25-unit cells (the road texture's texel and an art pixel) faded toward `asphalt` by its own
amount plus a per-cell speckle, with 7% of cells worn through. A narrow mark is one cell across —
cut both ways, a lost cell halved a zebra stripe and the crossing read as scattered blocks. The centre
dashes and double lines get the same through `wornPaint`.

Heights: paint at `MARK_Y`; the two fills (bike lane, amber hatch) at `MARK_Y − 0.005`, because a
bicycle and a manhole sit on them and 0.01 is the asphalt patches' level (`PATCH_Y`). One triangle
soup merged into the ground: ground mesh 11.6k → 20.1k triangles on seed 1, no draw call or shader.
`?markings=classic` is the first pass: four 0.72 bars at every signalised crossing, clean paint.

### Manhole covers

Seven or eight cast-iron covers per city (`city/manholes.js`), three of them venting steam, placed
off the city seed in **junctions**: one per chosen junction, set off the box's centre on both axes,
at least 1.1 blocks apart (so never in neighbouring junctions, diagonals allowed), inner junctions
only and only ones with three or more open roads. `?manholes=classic` is the city before the steam:
four or five, 1.6 apart, none venting, in exactly the spots they had. 1.6 was let down because it
packs six at most into the island's 4 × 5 inner junctions; the plan reshuffles up to eight times to
reach its count. The junction box is the one piece of road with no paint in
it — crosswalks start just past its edge — and `BOX_CLEAR` keeps the disc half a unit inside it.
(The first cut put them mid-block in a lane; Tyler asked for intersections.) Flat, at the paint's
height, with no collision and no say in the traffic.

They are drawn bigger than life (`COVER_R` 0.72, so ~11 px across at play zoom on a phone) because at
true size they are four pixels. What reads at that distance is albedo — a lid darker than the
asphalt inside a frame lighter than it — and that is also what still reads at night, when the glint
has gone with the sun. Close up the lid's diamond tread and the frame's bevel are a height field in
the fragment shader, bending the normal; a Blinn glint added inside three's own direct-light loop
(`RE_Direct` wrapped) is what makes it metal, and being in that loop is what keeps it out of
shadows. The tread fades out by `fwidth` before it can crawl. Their own mesh rather than part of the
ground, because the ground wears the painterly road strokes and iron under a stroke reads as road;
`rain.wetGround` still patches it, so the covers shine in a squall like the street round them.

A cover lies at `COVER_Y`, half a step over the paint and half a step under the taxi's route band, so
the path draws over it. It is placed by height, never by `polygonOffset`: that lifted the iron through
the band.

**The steam** (`game/manholesteam.js`). Three vents a city, picked first, from junctions of two
side streets only, because the L train's deck runs over the arterials at 6.4 and a plume is 6.5
tall. Each plume is **one quad and a fragment shader**: the quad stands on the lid's near edge in
the plane of `RIGHT` and world up (fixed, since the view never turns), and the shader draws twelve
soft wisps inside it on a staggered loop — born on the lid, rising only about 3.4 units, spreading
and flattening into streaks as they drift off downwind and fade, with torn edges — over a faint
puff that sits on the lid. Each time a slot comes round it draws its own strength and sideways
drift, so the vent gusts rather than marching puffs up one line. A
continuous fbm column was tried first and read as a cone of light at the foot and grey smoke at the
top; the first puffs (#689) climbed 6 units, opaque, and read as a chimney; a thick billowing
column (#702, never merged) read as one blown-out white blob. The vent breathes on two slow sines so the three are never in step. Mostly self-lit white
(Lambert alone came out road-grey), dimmed after dark; transparent, so it casts no shadow and stays
out of the AO prepass. The wind is the city's (one sign for all three, `seed + 194`). **The taxi parts
it**: through a vent above 2 u/s, the foot tears open and the column is thrown across the screen the
way the car was going, healing over 1.5s. Ambient cars don't, or the three would never be whole.
Shots `steam` and `steam-far`.

### The post box and the hot dog cart

(And, in a city with a V, the café tables, sandwich board and newspaper boxes on
[its square](#the-little-flatiron-and-its-square): `planSquareProps`, the same props in every other way. No
overtake reaches that far in, so only Joystick mode knocks them over. A table throws its three stools, a
newspaper box its papers, and each goes over the way the taxi is going. The
[riverwalk](river.md#the-sandbar-and-the-curving-banks-sandbarclassic) has more of all but the board.)

Two blue post boxes and one hot dog cart under a red-and-yellow umbrella stand on the kerb near a
corner (`game/streetprops.js`, geometry in `geometry/streetprops.js`, `?streetprops=classic` for
none), and an **overtake that carries the taxi up onto the pavement** takes them out: dust, the
prop goes over, and a spray of letters or hot dogs. The letters flutter down (paper has a terminal velocity), the hot
dogs drop and bounce once. Everything lies there for a few seconds and sinks away, and a fresh prop
comes back up 35s later once the taxi is out of the way.

**A big hit** (Tyler, 2026-12-31: "throw up more mail, more dust"; game/bighits.js, `?bighits=classic` for
the old one). The prop is knocked clear over the taxi: up, tumbling, down ahead of it, one more hop, and it
stops at the front of a building rather than on top of one (`solidAt`). A post box throws 64 letters off the
hit and pours 26 more along its flight, both 1.7 times life size, because at play zoom real ones were lost in the dust;
a cart does the same with 30 and 10 hot dogs, a newspaper box with 40 and 16 papers. There is a burst of dust off the hit, a slow cloud that hangs over the
spot, and a puff at each landing with the bump sound. The steel ones, post box and newspaper box, strike sparks on both bounces (`onLand`, game/sparks.js). All of it scales with `hitForce`, the taxi's speed over 16 u/s
held between 0.35 and 1.25. The mail has to go up: the taxi covers the box within a tenth of a second.
The same switch covers the trees ([gameplay.md](gameplay.md#steering)), the fences, the hydrants, the
graveyard and the roadworks, and costs no speed or HP anywhere. No new sounds or models.

**Where.** City seed (`seed + 211`). The cart works a **park's walk** and the post boxes stand on
**built blocks** (Tyler: "place the hot dog cart around a park, and then the mailbox can be near
anywhere"); the cart is placed first, since parks are few, and falls back to a built block in a
city with no park spot that qualifies (none in 20 seeds swept). Only on the **+X face**, 0.5 in from
the kerb, 4.2 units along the lane that runs +Z past it. Both halves are forced. The camera sits off
+X+Z, so a prop on a −X or −Z face has its own block's building in front of it. And on the +Z face
the passing lane starts at the block's +X+Z corner, which is where `cornerFor` stands every rider,
so a prop near that lane's start would stand beside the rider pins. The spot also has to clear the
sightline field (`sightlineClear`), stay off lanes shorter than 11.5 (the ones beside an arterial),
keep 1.6 from a rain street lamp, and keep 30 from the other props.

**The hit.** Only an overtake can reach one (Tyler: "a special occurrence that if you overtake a
car and you end up popping up on the sidewalk and hit them"). The taxi's lane centre is 2.25 off
the kerb and the drawn body is 1.0 across from it, so ordinary driving leaves 1.25 of road between
flank and kerb. The overtake that goes kerbward is the peek round a car signalling left, 2.61 off
the lane centre, and a prop stands 2.75 off it, so a peek past one runs through it. The test is a
plain overlap of the drawn taxi (2.0 by 1.0 half-extents) with the prop's footprint, asked only
while the pass offset has the taxi more than 0.5 kerbward. Nothing steers the taxi at a prop. The
probe slides a taxi at peek depth up each prop's lane (3/3 hit) and drives a boosting taxi past
each without a pass (none hit). It is rare by design: it wants a left-turner ahead of you on one
of three lanes.

**The swipe (`?propsmash=classic`).** What it replaced, from #656. The taxi can't reach the kerb on its own. Its lane centre is 2.25 off the kerb and
the drawn body is 1.0 across from it, so there's 1.25 of road between flank and kerb at every speed.
A hit radius big enough to cross that gap would blow up a box the car visibly missed. So under Loco
Mode, on the lane beside a prop, the taxi veers onto the kerb at it (`swipeOffset`/`swipeSlope`, a
render-only lateral like the weave and the overtake in `sim/traffic.js`). The veer is 1.75 at full
depth, reached 1.2 before the prop so the flank is already at the kerb when the nose arrives, and it
is back to zero 7.9 along the lane. That's short of the 8.6 hold line on the shortest lane allowed,
where the turn takes over. The probe drives every planned prop: 3/3 hit with the car's centre 1.28
across from the prop's at the hit (drawn half-width 1.0 plus the prop's own), and at cruise none
are touched.

### The wooden fences

Low board fences the taxi drives straight through, placed by `city/fences.js` and drawn and broken by
`game/fencesmash.js` (`?fences=classic` for none). Tyler, 2026-12-27: "simple wood fencing ... visually
is just fun to smash through", and then, on having them open shortcuts, the V's café, where "you can kind
of sneak between the buildings".

**Where.** Across every way through the alley behind the
[little flatiron](#the-little-flatiron-and-its-square): one past each of its two back corners and one at
the far end, so cutting through takes two. And down the basketball court's far sideline, so the court is
in front of it and no player is behind it; a run breaks for the boom box, a bench or a trunk. No draw, so
nothing else in the city moves for them. The two trees at the alley's mouths were brought in from 7.6 to
6.5 off the middle, because they stood dead in front of the fences.

**Board by board.** A run is one InstancedMesh of a unit box: posts, rails, boards, stubs and splinters.
What the taxi's box touches flies, half of it off the bumper and half out to the side it was struck on
(thrown at the car's own speed they passed through its doors all the way across); 45% of the boards snap
and leave a stub. Boards within 1.35 of the gap are pulled over and stay leaning. They lie where they
land for the run, except in the road, where they shrink away after 5s. Since the big hits (2026-12-31,
`?bighits=classic`) they go higher and wider with a wall of dust. Play again rebuilds it.

**What it costs and pays.** No speed and no HP, the post box's terms: a fence that slowed the car would be
a wall to go round. The first hit on each run lands **Knock Knock** (+0.5). Joystick mode only, like
everything off the road.

**Lighter than it looks.** The sun is behind every fence, so the side the camera sees is always in
shade. Cedar (#B57C48) came out purple brown; `fenceWood` is a bright pine for that reason.

### The fire hydrants

Red hydrants on the kerb that the taxi takes off at the bolts, placed by `city/hydrants.js` and run by
`game/hydrants.js` (`?hydrants=classic` for none). Tyler, 2026-12-28: "When hit, water shoots into the air
for a bit until turned off".

**Where.** City seed (`seed + 827`), up to 14 of them, one to a side of a built block and 13 apart. 0.5 in
from the kerb like the post box, 4 off the corners because that is where riders stand, and only where the
camera has a clear line. Off the lamps, the bags, the street props and the parked ramp trucks, one of which
hid a hydrant completely in the first build. Neighbors walk round them. Up to three more stand on the
[river's banks](river.md#the-sandbar-and-the-curving-banks-sandbarclassic).

**The hit.** Any touch of the drawn taxi above 1 u/s, so an overtake that peeks up on to the pavement counts
as well as Joystick mode. No speed and no HP. **Water Works** (+0.5). The hydrant goes up over the roof (higher, with
dust and a first surge of water above the column, unless `?bighits=classic`) and bowls off up the street; one that stops in the road shrinks away after 6s. Neighbors within 4.5 run from it
(`startle` in `game/scatter.js`, the same run they make from the taxi).

**The water.** 9s at full pressure, then 2.6s of coughing down to nothing. Every drop is ballistic from the
pipe and stretched along the way it is going, so the ones going up overlap into a column 6.6 high and the
ones coming down come apart into rain. The first cut's drops were bigger and rounder and read as pebbles. A
taxi standing on the pipe turns the column into a skirt from under its sills. The street under it goes dark
from the kerb out, a puddle fills the gutter, and it dries over 9s. Driving through it does nothing to the car.

**Until the shift is over.** The flange stays, dry, until the black screen between shifts, which puts every
hydrant back along with wiping the paint. Play again does too. The water has no sound: there is no recording.

### The bag piles and the garbage truck

Five piles of black bags stand on the kerb at street corners, and a green garbage truck drives round
town collecting them (`game/garbage.js`, geometry in `geometry/garbage.js`, `?garbage=classic` for
neither, `?garbage=soon` to bring the truck on a second in). Each bag carries a white streak of
sheen at 35% so it reads as plastic: its own translucent ribbon (`bagStreakGeometry`), drawn without
the bag's yaw so it's on the seen side of every bag. Painted into the vertex colours first, the
lumps broke it into blotches. It stops in its lane beside a pile, the
amber beacon on its cab starts flashing, the hopper's lid swings up, the bags lob in over the side one at a time, the lid slams with a jolt, and
it drives on to the next. About three seconds parked for five bags. A cleared corner fills again
35-70s later, bag by bag, once the taxi is 26 away.

**The truck is a car in traffic**, built the way the fire engine is (`enterGuest`, `wearSkin`, and
the `roadblock` pedal to stop; see [traffic.md](traffic.md)). It obeys the signals, queues and can
be bumped, and when it stops everything behind it stops. While it's parked the lane is shut to
newcomers (`setClosedLanes(…, 'garbage')`) and priced up for the taxi's router
(`setHazardLanes(…, 'garbage')`, now keyed by source so it and the fire engine don't clear each
other's). It's routed pile to pile with `findRouteOnto`, not left to the ambient dice, which almost
never put it on the one lane beside a pile. The next pile is the nearest full one, weighted toward
the taxi so the player sees it work. With nothing to collect it drives to a random junction and asks
again.

**It puffs diesel smoke.** A small dark puff out of the cab's exhaust stack every 2.4-5.5s, driving
or parked, and a three-puff cough the moment it pulls away from a stop (its speed crossing 0.6 on the
way up), which catches it leaving a pile and leaving a red alike. The puffs come out of the shared
dust pool (`game/dust.js`) in `PALETTE.dieselSmoke`, so they cost no draw call of their own, and they
time off their own run-seed stream (`runSeed + 737`) so the bags still draw what they did.
`?truckpuff=classic` for a clean stack.

**Green is the garbage truck's.** No box truck's cab is painted green (`PALETTE.truckCabBarred`,
`truckPaint` in `sim/traffic.js`): a truck that rolls it steps on to the next paint rather than
re-rolling, so the traffic stream is unchanged.

**The bags are scenery.** The taxi never touches them: they stand on the pavement, which nothing in
the traffic model drives onto. The post box and the cart are smashed by a swipe that's rare on
purpose, and bags every few blocks that burst when clipped would undo that.

**Where.** City seed (`seed + 733`). Only on a built block's **+X kerb**, at its −Z end, beside the
lane running +Z, for the post box's reasons plus one more: on the +Z kerb the passing lane runs −X,
which would park the hopper (at the truck's tail) on the block's +X+Z corner, where `cornerFor`
stands every rider. The truck stops with its centre 4.5 along the lane (the fire engine's window:
its length of lane behind it, a metre of slack before the hold line), so the lane has to be at least
11.7 long and the pile goes 2.15 behind that, level with the hopper. The pile and the parked truck
both have to clear the sightline field, and the pile keeps 6 from a street prop, 1.6 from a lamp,
18 from the other piles and 4.5 from every rider pin. That last one only bites on the map's first
row, where `cornerFor` flips the pin inward onto exactly this corner.

**The hopper opens at the top.** A real rear-loader's mouth is in its tail, and this camera never
sees a tail: the truck at a pile is heading +Z, so its back faces away from the view. The same
geometry puts the truck between the camera and the pile while it works, so the pile is out of sight
for those three seconds and what reads is the bags arcing up over the body and the lid coming down.

### What a building is made of

A lot is subdivided (`splitLot`), and each parcel gets either a **tower** or, rarely, a
**courtyard block**. Both are built from the same four pieces.

**Massing.** Up to three setback tiers, each shrunk 62–82% off the one below with a ledge where it
steps in. Height comes from the block's centrality, capped low on purpose — see the note above.

**Façades.** Two treatments, and which one a building gets is decided by its envelope colour
rather than by a roll: `glass` and `slate` get a **curtain wall** (one continuous ribbon per
floor), everything masonry gets **punched openings** (a window per bay per floor). A glass tower
with holes cut in it and a brick walk-up glazed floor to ceiling are both wrong, and tying the two
together means the city never builds either.

Every face that sits on the **block edge** — i.e. that meets a street — also gets a glazed
shopfront at pavement level, and one of them gets a door with a light surround and, half the time,
a canopy over it. Interior lot lines get none of that: the difference between a building with a
front and one glazed on all four sides is most of what makes a row of them read as a street.

Glass carries a faux reflection: a vertex-colour gradient from `window` toward `windowSky`, with a
diagonal streak across each façade taken from a noise field over the city. It costs no geometry and
no rng — see [rendering.md](rendering.md#window-glass--citybuildingsjs).

Openings are hand-wound quads batched one geometry per face, not `PlaneGeometry` each. A mid-rise
carries forty windows and the city carries a few thousand; emitted individually they cost more to
merge than the whole rest of the city. Hand-wound means `tools/probe.mjs` asserts the **sign of the
face normal computed from the winding** — see the roadworks ramp in [CLAUDE.md](../CLAUDE.md).

**Roofs.** Flat by default: a cornice cut from the building's own colour darkened rather than from
a shared grey (a flat grey cap on everything drained the tan/brick/concrete families of any way to
tell each other apart at play zoom), then a plant room, up to two AC units, and — one roof in
eight, mid-rise only — a **water tower**: tank, hoop, conical cap and four legs.

Every flat cap is hollowed into a **lip**: `lippedCap` in `city/buildings.js` builds it as a floor
slab and a `LIP_W` (0.28) rim, with the deck sunk `ROOF_SINK` (0.22) inside, and the floor a stop
darker than the rim so the two-pixel sink still reads at play zoom. The towers, the courtyard
wings, the depot, the bank and the car wash's tunnel roof all go through it. The sink is cut *down* into the cap rather than
built up off it, so the roofline every occlusion measurement in the city was taken against does not
move; only the deck drops, and everything on a roof stands on `deck` — the furniture, the helipad,
the depot's sign pole, the bank's drum and the roosting pigeons go down with it. Five boxes merged
into the building's own geometry, so no draw calls. `?roofs=classic` keeps the solid cap
([history](rendering-history.md#flat-roofs)).

Two exceptions to the flat deck, which together are most of what gives the map a suburb-to-downtown
gradient:

| | Where | Rate |
|---|---|---|
| **Pitched roof** — a hip (four-sided pyramid) or a gable (triangular prism, ridge along the long axis), in slate or clay tile | Low masonry buildings only: single-tier, ≤ 8 units tall. A pitch on a ten-storey tower is a folly and on a curtain wall a contradiction | ~14 a city, about a quarter of all buildings |
| **Helipad** — a dark circle with an `H` in the street's own `laneMark` paint | Tall towers with a clear deck. It claims the whole roof: no plant room, no water tower, no mast | 2 cities in 5 get one |

Both roof shapes come out of Three's own generators — a hip is `ConeGeometry` with four radial
segments, a gable is `CylinderGeometry` with three, rotated onto its side — rather than being hand
built. That is deliberate: a roof is nothing but sloped faces, which is exactly the shape the
roadworks ramp shipped inside out, and a generated geometry cannot be wound backwards. Rotation
and positive non-uniform scale both preserve handedness, so neither step can undo it.

The winding is still asserted, on the shape itself rather than on the merged city — courtyard trees
ride in the same mesh and half of every canopy points downward, so a whole-mesh sweep reported 8,847
downward faces on a city whose roofs were all correct.

> **Nothing on a roof may reach `SKYLINE_CEILING` (20.5).** The ambient aeroplane's belly is at
> 24.9 on the low side of its jitter and the probe asserts four units of clearance under it. The
> water tower and the mast are built *conditional on fitting*, and the probe checks the tallest
> thing across 24 seeds rather than trusting the one city the flyover check happens to fly over.

### The helipad

**Exactly one a city, and it is chosen after every roof is built** — the same shape as the courtyard
below, and for the same reason: "exactly one" cannot be decided lot by lot. It used to be a coin
flip on any deck over 8.5 units with 16 square units of roof, which gave a pad to 23 cities in 60
and none at all to the other 37. That was fine while it was scenery. It stopped being fine when a
[helicopter started landing on it](rendering.md#the-rooftop-helicopter--gamechopperjs-geometryhelicopterjs),
because a city with no pad is a city with no vignette.

So `roofKit` records every flat deck it builds, and `choosePad` takes one once they all exist. The
hard requirement is **width**, not height, which reads backwards until you look at the numbers: the
tallest masses are the ones that have set back twice, so the widest deck over 8.5 units is typically
3 to 5 across and demanding 4.2 of it left two thirds of all cities with nothing to choose. Any deck
2.9 or wider can take the circle; the tall ones are preferred, and among them the roomier half is
drawn from at random so the pad is a landmark rather than a rule. Seven cities in eight put it above
8.5 units and the rest land between 6 and 8.

The winner's roof furniture is then **spliced back out** of the parts list — a plant room in the
middle of a landing circle is the one thing a deck like that cannot have, and the one unit that
stays is moved into a corner only if the corner is genuinely clear of the paint. Building that
furniture and dropping it costs one roof's worth of boxes a city, which is the price of taking the
decision after every deck exists. `createBuildings` hands back `pad` — where the paint is, how wide
the circle came out, and the deck's own dimensions, which is how the helicopter knows to line its
approach up with the long axis of the roof.

### Courtyard blocks

A hollow perimeter block — four wings round a planted yard. **Exactly one a city**, which is why
`createBuildings` walks the lots twice: "exactly one" cannot be decided lot by lot. Rolled per lot
it came out at two or three with the tail running to five, and a distinctive massing repeated five
times across a 5×5 grid stops being distinctive — it just becomes the shape a block is.

Only an *undivided* block is wide enough to hollow out and still leave wings with rooms in them, so
the candidate list is short to begin with. A city whose blocks all happened to split gets no
courtyard rather than a cramped one; over 200 seeds that has not yet happened.

It only works because of a measurement. The camera looks down `VIEW_DIR (1, 0.92, 1)`, **33° above
horizontal**, so a wing of height `h` hides everything within `1.54h` of its inner face. The first
version had 2.3–3.1-unit wings at 3.2–4.6 tall around a 4.9-unit yard: 6.9 units on the view
diagonal against 4.9–7.1 of occlusion, and the yard was never once visible — the trees read as
sitting on the roof of a lumpy box rather than standing in a hole in it.

Two things fix it, and both are ordinary things for a building to do:

- The two wings **facing the camera** (+X and +Z, which are also the two the sun lights) are built
  from a lower range than the pair behind them. A perimeter block that steps down toward its front
  is normal architecture, and the camera never rotates, so "the front" is a fixed pair of sides.
- The wings are thinner. At 2.0–2.7 the yard averaged 4.96 across over 24 seeds; at 1.6–2.1, with
  the front pair capped at 3.1 rather than 3.6, it is 5.98 — 8.5 on the view diagonal against
  4.0–4.8 of occlusion, so a couple of units of the far corner is always in shot.

#### The trees have to show a trunk

The trees come from `treeParts()` in `props.js`, the same generator the parks use, and are grown
from the tall end of its range so a crown always clears a front wing. Sizing them off the *back*
wings instead produced one ten-unit tree filling a downtown yard like a cauliflower.

Widening the yard is only half of it, though, and the other half is what the massing actually gets
judged on. Measured across 24 seeds, the version before this one had **69 of its 91 trees showing
no bare trunk at all** — 11 of the 24 cities had not one — and **71 of the 91 with a wing through
the crown**, which is what a green blob half sunk into a roof is. Three changes, all of them things
a real courtyard tree does:

| | |
|---|---|
| **A trunk stands off the yard's edge by its own crown's reach** | So no part of a canopy is inside a wall. It may hang *over* a front wing, which is what a tree does to a low wall; the back pair are 5.2 and up and would swallow it. A yard too narrow to give a tree that room grows a **smaller tree** rather than planting one into a wall. |
| **The crown rides at 0.55 of the height, not the parks' 0.42** | What a wing hides is measured from the crown's *underside*, and at 0.42 that sits at 0.37 of the height — below the 2.6–3.1 the wing in front of it is tall. The wider yard alone got the average bare trunk to 0.41 of a unit; the raised stem takes it to 0.90, which is six pixels at play zoom. |
| **One tree to a band down the yard's long axis** | What is left of the yard after the margin is ~1.5 × 2.8, and three to five crowns 3.5 across drawn independently in that are one crown with four trunks under it. |

`tools/probe.mjs` holds all of it, and holds it by **casting the rays** rather than by redoing the
arithmetic above: the sightline maths knows nothing about the tree in front of this one, so it reads
1.61 where the rays measure 0.90 and calls every hidden tree visible. 2,275 rays is 0.7s.

Wings meet edge to edge rather than crossing, and each one declares how much of each of its four
sides is actually exposed. Two sides of a short wing are buried inside the long wing beside it and
a long wing's inner face only shows across the gap between them; glazing those produced two
coplanar window grids fighting over the same depth at all four corners.

### The slab has rounded corners

The asphalt base is a `Shape` with true circular corner arcs rather than a plane, so the city reads
as an island instead of a sheet cut out with scissors.

`SLAB_RADIUS` has a hard ceiling around **27**: any larger and the arc bites into the corner where
the two outermost roads meet, leaving the ring road hanging over nothing. It is set to 22, which
leaves 2.2 units of clearance at the tightest point — the diagonal through a road corner at
`(±54, ±54)`. Change it and re-check that clearance.

That outline is also where the asphalt stops being solid: a 16-unit skirt fades outward from it into
the sky, so the island has no hard edge at all. It is added *outside* the slab precisely because of
the 2.2 units above — see [rendering.md](rendering.md#the-feathered-skirt--citygroundjs).

All three use the same technique: generate small geometries, bake colour into vertex attributes
with `bakeColor()` from `util/geo.js`, then merge into a single non-indexed mesh with
`flatShading: true`. See [rendering.md](rendering.md).
