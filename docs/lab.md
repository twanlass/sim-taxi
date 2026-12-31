# The passing lab

**`/lab/` — a workbench, not part of the game.** Nothing in the game links to it and the game does
not import a line of it.

One straight road with no traffic lights, a taxi, and a car in front of it. Loco Mode is held down
and the tank never empties, so [the overtake](traffic.md#overtaking) can be watched over and over
without playing a run to earn the fuel, hunting for a straightaway, and hoping a car turns up on it
at the right distance.

```
npm run dev            # then open http://localhost:5173/lab/
```

| File | What it owns |
|---|---|
| `lab/index.html` | the page — the knobs, the pill, the readout |
| `src/lab/passing.js` | the app: staging, the frame loop, the camera, the reset |
| `src/lab/labroad.js` | the road, as a network, and the ground under it |
| `tools/lab.mjs` | the headless checks, in `npm run check` |

## The road

Ten blocks at the city's own `PITCH`, so 200 units end to end: twelve-unit lanes with eight-unit
junction boxes between them, which is the shipped ring road's geometry to the decimal.

It is a **real road network**, baked through `bakeNetwork` exactly as the city is. That matters more
than it sounds: the point of the lab is to watch the shipped traffic model, and a hand-faked lane
would be watching something else. [`city/roadnet.js`](roadnet.md) was written to take nodes and
edges at arbitrary positions and *derive* lanes, turns and signal phases from them, so a straight
chain of nodes is a legal city — just a very boring one.

**There are no traffic lights, and that is not a special case.** `bakeSignals` gives a node a signal
only when it has more than one *street* to arbitrate between, and a street is a pair of arms that
carry on through the junction. Every interior node here has exactly two arms pointing exactly
opposite each other, so they pair into one street and the node comes out `signal === null` — the
same branch a park closure leaves an interior junction on in the real city. Nothing asks for the
lights to be switched off; there is simply never anything to arbitrate.

The east end is a dead end: its last lane has no legal exit, so the sim holds cars at the line
there, which is correct and dull. The lab re-stages sixteen units short of it instead, so holding
the button just runs the scenario again.

**Why 200 units and not more.** A pass is ~27 units of road on its own, the run-up from cruise to
`PASS_TRIGGER` behind a cruising leader is another ~40, and the [overdrive
band](traffic.md#overdrive-only-on-a-straightaway) wants 40 units of unbroken straight before it is
reachable at all. 200 fits all three with room to watch the taxi settle back into lane afterwards —
and stays inside the sun's shadow frustum, which covers ±`SPAN * 1.05` = ±105 (`game/scene.js`). A
longer road would lose its shadows at the ends, which is a strange thing for a lab about how
something *looks* to give up.

The verges are 150 units of grass either side and the asphalt runs 160 past each end. Those numbers
are derived, not eyeballed, and the first pass eyeballed 60 and put the edge of the world in the
corner of the very first screenshot: the 3/4 camera maps *both* screen axes onto world z (see
`game/camera.js`), so the corner of the frame is the worst case — at `LAB_MAX_ZOOM` on a wide
monitor that is ~110 units off the road. Being reliably off-screen is what lets the lab ground skip
the city's `asphaltFade` skirt entirely.

Trees come from `city/props.js` unchanged, planted on verge strips shaped as blocks. They are not
decoration: on bare asphalt a car at cruise and a car in overdrive look about the same, and roadside
parallax is the only thing in frame that says how fast the taxi is actually going.

## What is not the game

Three departures, all so a scenario can be run twice.

- **The tank is bottomless.** `boost.state.fuel` is pinned full every frame rather than topped up
  through `topUp()`, which queues fuel to *pour* in over ~0.7s and lights the pill's
  delivery-reward flutter while it does — right in the game, a strobe here.
- **A wreck doesn't consume the taxi.** The game leaves both cars lying in the road
  (`game/wreckage.js`); the lab hands the car it hit to `game/vanish.js` instead — the older
  shrink-and-fade, which the lab is now the only caller of — and leaves the taxi standing where it
  stopped, because in a lab the useful thing about a wreck is *where it happened* and a crumpled
  shell in the way of the next staged approach is not. That one is re-staged from the pool a beat
  later anyway. For the same reason the lab passes no impact speed to
  `blast.fire` or `dust.wreckSmoke`, so its wrecks detonate on the spot rather than carrying
  downfield the way the game's do (see [rendering.md](rendering.md#momentum)) — a blast that slid
  away from a taxi standing still would separate the one thing this view is for from the mark it
  left.
- **The taxi is handed a route.** The overtake is only offered where the taxi's route carries
  straight on through the junction ahead — `room` in `traffic.js` reads `route[0] === car.d`, which
  is what stops the game pulling out on the approach to a corner it is about to take. A lab taxi has
  no fares to route it, so the road's only exit is fed back as a route each frame. On this network
  "straight on" is the sole legal move anyway, so that asserts what the sim would have rolled rather
  than steering it.

Everything else — the pass, the weave, the scatter, the tailgate at `BOOST_GAP`, the rule on when
pulling out is allowed — is `sim/traffic.js` driving `traffic.taxi` exactly as `main.js` does. **If
the taxi behaves differently here than it does in the game, that is a bug in the lab.**

## The knobs

Sliders on the page, or query parameters, and both re-stage on change. `R` resets, `Space` or the
pill boosts, `P` freezes the sim while continuing to draw, and the wheel zooms.

`P` earns its place: the manoeuvre this page exists for takes about half a second at the overdrive
top, which is not long enough to look at the thing you came to look at — the crab angle at the
midpoint, how far the body is leaning, where the rubber went.

| | `?param=` | Default | |
|---|---|---|---|
| Cars ahead | `ahead` | 1 | a queue one gap apart, so passing the first puts you on the run-up to the next |
| Gap | `gap` | 22 | comfortably outside `PASS_TRIGGER` (10), so the run-up is part of what you watch |
| Oncoming | `oncoming` | 0 | spread down the other carriageway. nothing stops the taxi pulling out with one in view, so this is the slider that makes a pass dangerous |
| Standing | `standing` | 0 | the queue at a red: everything stopped, the taxi one following distance behind it. See below |
| Seed | `seed` | random | paint colours and the tree scatter; the manoeuvre itself is deterministic |

The pool is allocated once — an `InstancedMesh` cannot be resized — so the sliders top out at three
each and cars the current setting doesn't want are collapsed to zero scale rather than removed.

**The readout reports the gap it actually got, not the one the slider asked for.** Cars are staged
in world x rather than by walking arc length along the chain, because the gap is a distance between
two cars on different lanes and walking it costs the junction's own 8 units at every boundary — the
first version quietly turned a requested 22 into 28. The one place world x isn't a legal position is
*inside* a junction box, which no lane position can express, so a car that lands in one is clamped
to the nearer end of its block: up to `HALF_ROAD` out, and the readout is what tells you.

### Standing

There are no lights on this road to hold anyone, so the cars ahead are `parked` instead — the sim's
own "this car is going nowhere", a positional budget of zero — and stay put for as long as you want
to look at them. It is a separate scenario rather than `Gap` going lower because the interesting
variable is the **speed**, not the distance: at 8 units and cruising the taxi has forty units of
road to make its swing in, and from a standstill it has none at all until it has made some. `Gap` is
disabled while it is ticked, because a queue's spacing is `MIN_GAP` and not a knob.

It is also the one scenario staged by walking arc length rather than in world x, and it has to be.
A queue is stacked **back from a hold line**, and laying cars out forward at `MIN_GAP` puts the
second one inside a junction box, where the clamp above folds it back onto the first: a 5.3-unit
queue came out 4.0 apart, which is already inside the collision envelope, so the button wrecked the
taxi on the opening frame against a scenario that had never been legal.

**One stopped car per junction, not one queue**, and that is a fact about the road rather than a
simplification. A 12-unit lane holds a hold line, a car on it, and exactly one more behind; a third
would want `s = −2`, and a queue backing through a junction is a thing no lane coordinate can
express — the cars in the box are in the `turn` state, which is a position on an arc. So `Cars
ahead` walks *down the road* here: the first pass is the standing one, and each junction after it is
the same manoeuvre arrived at under power, into a car that is stopped rather than cruising.

## What to look at

The numbers behind all of this are in [traffic.md](traffic.md#overtaking); the lab is where you find
out whether they feel right.

- **The run-up.** `BOOST_ACCEL` to 22.1 u/s, then `OVERDRIVE_ACCEL` grinding out the last 11.9 over
  71 units of straight. The readout shows both, in mph.
- **Scatter.** The car in front floors it to 2.0× cruise with the taxi behind it. It no longer keeps
  the taxi out of `PASS_TRIGGER` — that was the wall-following bug — but it is still the reason the
  approach takes the road it does, and it is much easier to watch here than in traffic.
- **The commitment.** `PASS_FADE` is 10 units of road for a full 2·`LANE` lane change, smoothstepped.
  Watch the yaw: the offset is a function of distance, so its slope *is* the steering angle, and
  easing the offset is what eases the steering. Freeze it with `P` at the midpoint to see the crab.
- **The bank.** Driven by the offset's *curvature*, so the body rolls one way as the car is thrown
  out of its lane and the other as it settles — and mirrors that coming home. Two rocks per pass,
  dipping onto the edge the car is heading for: driver's side on the way out, passenger's on the way
  back. `P` at the midpoint is the way to see it.
- **The rubber.** Laid across both lane changes and nowhere in between, because the taxi is only
  sliding while it is actually moving sideways.
- **Letting go mid-pass.** Releasing the button is a real abort — it is the one rule in `traffic.js`
  that reads `boost && !boostEasing` rather than `car.boost`, because it is an input rather than a
  hazard.
- **The standing start**, with the box ticked. The swing is credited with road at `SPEED` while the
  taxi has none of its own, so it comes out at the same crab angle and the same roll as a rolling
  one — and the tailgate shrinks with the offset (`boostGap`), so the taxi noses up alongside as it
  swings rather than waiting a body-length back. `P` on the first frames of it is the way to see
  both. See [traffic.md](traffic.md#out-of-a-queue-from-a-dead-stop).

## What it found on its first day

Worth recording, because it is the argument for the lab existing at all: the very first session with
it turned up **the taxi rear-ending the car in front on 27% of approaches** — a crash better than
one in four, where the reported symptom was simply "it only passes about a third of the time".

Two bugs, both in `sim/traffic.js`, neither visible in the city:

1. **A car crossing a junction had no following distance at all.** Ambient traffic never showed it,
   because a car crosses at cruise and its target while crossing *is* cruise, so it cannot gain on
   anyone. A boosting taxi enters slow — it has been tailgating at `BOOST_GAP` — and then floors it
   to the overdrive top across the 8 units of junction with the brake absent, closing three units on
   a car it can see the whole way. Every one of the 43 crashes had `pass` still at 0.00: the taxi
   never got as far as pulling out.
2. **A leader carrying straight on through a junction was treated as "already turning"** and refused
   as a thing to pass. `car.state === 'turn'` covers every junction transition including going
   straight on — the trap this codebase warns about in three places — and on a 20-unit grid that is
   40% of the time, which is exactly the 40% in which the taxi is tailgating hard enough to want to
   pull out.

Fixed, the same 160 staged approaches go **117 passes / 43 wrecks → 148 / 12**.

Then the second session, on the follow-up complaint that the taxi "stutters on the approach — it
brakes instead of blasting by", turned up three more, and they are the ones that mattered:

3. **The following rule treated a moving car as a wall.** `sqrt(2·BRAKE·room)` is the speed you can
   still *stop* from, which is the wrong question about something driving away from you. It settled
   the taxi 17.6 units behind a fleeing car — outside `PASS_TRIGGER`, so the pass was never offered
   — and made the gap speed-dependent enough to produce the stutter directly.
4. **The car in front was stuttering too**, because the mid-turn branch computed its cruise ceiling
   from a bare `SPEED` and dropped a fleeing car from 17 to 8.5 at every junction.
5. **The lane change froze mid-junction**, parking the taxi on the centreline — the worst place on
   the road — for the whole 8 units of every crossing a pass spanned. That hole in the middle of the
   ramp was most of what read as "angular".

All five are in [traffic.md](traffic.md#a-moving-leader-is-not-a-wall), with the numbers. Two of the
fixes are worth reading before touching them, because the *obvious* version of each destroys the
mode — measured, in both cases, at 4 passes out of 160.

None of them would have been found in the game. In the city the taxi is rarely tailgating at the
moment it reaches a junction — scatter usually clears the lane first — so the failures read as "Loco
Mode is dangerous", which it is supposed to be. It takes a road that is nothing but straight, and
one car that will not get out of the way, to turn a rare wreck into the default outcome. What the
same changes did to the city, eight seeds with the button held for a whole run:

| | before | after |
|---|---|---|
| ground covered, `?cars=22` | 18.07 u/s | **19.15** |
| wreck every, `?cars=22` | 8.0s | **9.6s** |
| overtakes | **0.0** / min | **0.8** / min |
| crawling under 12 u/s | 7.4% of frames | **1.2%** |

## Checked headlessly

`tools/lab.mjs`, in `npm run check`. Nothing else imports `src/lab/`, so without it the one page in
the project whose entire job is to be looked at could stop working silently.

It asserts the world is what it claims — one straight chain, no signals anywhere, city lane offsets,
every junction movement a straight-through — and then that the scenario resolves: a taxi staged
behind a cruising leader with the button held reaches the overdrive band, commits the whole lane,
gets past, tucks back in, and never comes inside the 2.31-unit collision envelope.

It also checks the *shape* rather than only the outcome: that the lane change never stalls half way
across, that the crab angle is eased into rather than snapped to, that the body banks over **and**
back, and that rubber covers the meat of both changes. Each of those is a bug that shipped.

Then it runs the scenario **130 times**, over gap × starting position, and gates on the rates: at
least 85% get past, no more than 12% rear-end, none may park half way across the road, and — the one
a crash counter would miss — *none* may end with the taxi neither passing nor hitting anything. That
last check is the guard on the two fixes that were tried and thrown out: braking on the full
stopping-distance curve behind a fleeing leader stops the crashes by never closing to `PASS_TRIGGER`
at all, which looks perfect on the first two counters while the mode quietly does nothing. Currently
130 / 0 / 0 / 0.

The `start` axis is the one that caught both junction bugs: sliding the whole scenario along the road
changes where the junctions fall relative to the pass, and the junction was where the taxi was
driving into the back of the car in front — and, later, where the lane change was stopping dead.

## The bend lab at /lab/bend/

A second page, for one question: **is a long curved road fun to drive with the Joystick?** Both
cities are grids, and before a map with a river road or a loop in it gets drawn, the driving has to
be shown to hold a bend. `src/lab/bendroad.js` bakes a closed circuit as a real network (four
straights and four quarter bends of radius 120, 90, 60 and 45, anticlockwise from the start, two-way
so the lap the other way is all right-handers), and `src/lab/bend.js` drives it with the game's own
`createFreeDrive`. Everything else is the least that shows it: a ribbon of road on grass, low boxes
down both sides as a street's walls, the taxi, a stick, a Loco button and a brake. Gas is automatic.

| | |
|---|---|
| `?curve=0` | Lane assist as it ships, aiming down the bend's tangent. The page's button flips it live |
| `?auto=1` | A thumb that looks at the road twice a second drives it on Loco (`&loco=0`: at cruise) |
| `?zoom=` | The camera's zoom; 15 on a landscape phone, 30 otherwise |

The page loads with `?edgefog=classic` (it redirects itself): the fog bank is fitted to the island
and the circuit is three times its size. For the same reason it hands free driving an `edgeReach`
that covers the circuit. Without it the only drivable ground out past the island's rim is the road
corridor itself, the kerbs become rails, and every bend holds perfectly, which is how the first
build of this page measured.

What it is for is `laneCurve` (`FREE_TUNING` in game/freedrive.js): lane assist aims at its own
lane's centre a little way ahead, and on a bend that point is on the tangent, the outside of the
curve. `laneCurve` moves the aim round the bend. It is **0 in the game** and 0.4 here.
`node tools/longbend.mjs` measures a single 90 degree bend under four models of a thumb, worst
distance off the lane's line (2.3 to 2.5 is the start of the run, and means it held):

| | radius 45 | 60 | 90 | 120 |
|---|---|---|---|---|
| Cruise, as shipped | 5.6 | held | held | held |
| Loco, as shipped | 15.4 | 12.5 | 6.5 | held |
| Loco, `laneCurve` 0.4 | 12.0 | 9.5 | held | held |

A street has about three units of pavement before a wall, so a long bend wants a radius of 90 or
more with the new aim and 120 without it. The page is not in `npm run check` beyond its road module
booting; the tool takes about a minute and is run by hand.

## The River Bend map at /lab/riverbend/

A third page: a first drivable build of the "River Bend with a Loop" map, a city that is not a grid.
The map is **data**: `tools/riverbend/plans.py` draws it (a curving river with a sandbar, seven
neighbourhoods on grids turned to different angles, a Loop, two river roads, a Diagonal, three
bridges) and `tools/riverbend/export.py` writes `src/lab/riverbend/plan.json` from it: the land, the
river, each pavement, a building lot per whole block, single buildings packed onto every odd-shaped
pavement, trees, start points and the road network (`plan.net`). `python3 tools/riverbend/export.py` regenerates it (needs shapely
and PIL).

`src/lab/riverbend/world.js` stands that up with the neighbourhood kits (`kits.js`, landmark
structures in `structures.js`) and hands free driving what it needs: walls as posts (every building,
the banks off the bridges, the rim), the road network, and the two arched bridges' rise. `src/lab/riverbend.js` is the
page. It passes `createFreeDrive` an `edgeReach` that covers the map and `islandRiver: false`,
because the collider otherwise assumes the island's rim and the island's straight channel.

**The network is the drives, and nothing was moved to make it.** `export.py` nodes the Loop, both
river roads and the two road bridges where they cross: six real junctions (all signalled by the
baker's own derivation) with a through-node about every 22 units between them, 62 lanes in all. The
neighbourhoods' grid streets are left out for now (`SIDE_STREETS` in `export.py`): they are drawn
per neighbourhood and mostly stop at a seam without meeting anything, so 54 of 129 runs are dead
ends and much of the rest crosses at angles the baker cannot box. A first attempt merged and
shifted junctions until everything baked and it flattened the map into a web of triangles; the rule
since is that the drawing wins and the network is whatever part of it traffic can use. Those
streets are still asphalt and the taxi still drives them.

`sim/traffic.js` reads a grid view off the network, so `driveNetwork()` gives every lane one of the
four grid directions (nearest cardinal, searched so no two lanes into a node share one and a lane's
oncoming twin is its opposite) and every node its own `gi`. `net.scatter(fn)` answers
`createTraffic`'s grid-ranged spawn draws with lanes from all round the map. Ambient cars then
drive, queue at the signals and turn with no change to the traffic model, and `sim/collisions.js`
runs against the taxi as in the game.

| | |
|---|---|
| `?spot=` | Which start point on the drives, 0 to 19 |
| `?zoom=` | The camera's zoom; 17 on a landscape phone, 30 otherwise |
| `?labcars=` | Ambient cars, 26 unless given; 0 for an empty town |
| `?fares=off` | Nobody waiting, no HUD |
| `?labrun=` | Pins which riders appear where; random each load otherwise |
| `?clip` | The page stops stepping the driving itself, for a script that films it a frame at a time |

**The river wears the one water shader.** A bend that widens round a sandbar has no formula for
its banks, so `patchFieldWater` (city/riverwater.js) reads the shelf off a baked map of each point's
distance to the nearer bank, 0.75 units a texel and clamped at 8, which `riverWater()` in `world.js`
rasterises from the plan's outlines at load. WebGL only so far, which is what this page draws with.

**Fares need no network.** `src/lab/riverbend/fares.js` is a fare loop of its own, because the
game's (`game/fares.js`) stands riders on junction corners and routes along the grid, and this map
has neither. With the Joystick the player drives anywhere, so a rider waits at a kerb and a fare is
two points. `kerbStops()` walks every pavement's edge and keeps a point each 11 units that is clear
of the buildings and has dry road in front: 112 of them, in every neighbourhood. Up to three riders
wait under the game's own green rider icon; pulling up in the ring in front of one (within 5.2
units, under 7 u/s) picks them up; the drop-off is in another neighbourhood, 65% of the time 120 to
260 units off and otherwise 60 to 110, and pays $3 plus 8.5 cents a unit. An arrow rides the
screen's edge toward the next stop while it is out of frame. Connecting the side streets so fares
could be *routed* was tried on paper first and costs the map: it takes a rim road to close the dead
ends, which removes a third of the buildings (218 to 148).

Not there yet, and the reason this is a lab page and not a city: no shift clock, combo, special
riders or strikes; nothing reacts to a crash beyond the shove (no damage, wreck or sound); the side
streets carry no traffic; and the game's own HUD, route band and effects all still read the grid.

## Build and deploy

`vite.config.js` exists only to name the second entry: the dev server finds `lab/index.html` on its
own, but `npm run build` walks `index.html` and nothing else unless told, and would ship a `dist/`
with the lab silently missing. The lab deploys alongside the game at `/lab/` and costs the game
nothing — three files it doesn't load.

There is deliberately no service worker, no manifest and no icons on the lab page. `public/sw.js`
precaches the *game's* shell and knows nothing about `/lab/`, which is right: this is a workbench,
not a thing to install.

> **Trap.** `vite.config.js` names the three.js chunk `vendor` and must not be extended to name any
> chunk under `src/`. An earlier version folded `/src/` into a shared `app` chunk, which swept
> `src/main.js` in with it — and `main.js` *boots the game* on import. Every page touching that
> chunk started a whole second game behind itself: `/lab/` came up with the city's road network
> installed under the lab's own, and the console filled with the sim dereferencing junctions that
> were not on the road it was driving. Rollup already keeps every entry module in its own entry
> chunk; the moment a rule overrides that, an import turns into a boot.
