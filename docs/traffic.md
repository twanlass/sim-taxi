# Traffic

`src/sim/traffic.js` is the largest file in the project and the one to read first. It owns signal
timing, car physics, and the single branch that makes the player's taxi different from everyone
else.

## The one routing branch

**A routed taxi is just a car whose turn choice comes from a route instead of a dice roll.**

There is exactly one place in the file where a car picks its exit direction at an intersection. A
car with a `route` takes the next step from it; everyone else rolls the weighted
straight/right/left dice. Everything downstream — signals, following distance, left-turn yielding,
don't-block-the-box — is untouched and applies to the taxi identically.

The roll itself now happens a second **before** the line rather than on it, in `intentFor` — the
car has to know which way it is going in order to indicate it (see [Indicators](#indicators)). The
branch is unchanged: the commit at the line reads that intent back, and where it cannot use it (a
lane closed since, a siren, a car fleeing the boosting taxi, a turn refused by the yield or
don't-block-the-box tests) it drops it and rolls again under the conditions that actually hold.

That single-branch design is load-bearing: it's why the taxi cannot cheat its way to a
destination, and why gameplay changes rarely need to touch traffic code. The taxi lives in the
same `cars` array as ambient traffic and is drawn as its own mesh only so it can be raycast and
highlighted.

**Which car becomes the taxi is a pick, not always the first draw.** `createTraffic` draws the
whole `count` uniformly, same as ever, then flags whichever car is heading for the intersection
closest to the middle of the grid as the taxi — downtown, per `layout.js`'s own density falloff —
rather than always `cars[0]`. A run used to open with the taxi anywhere on the map, including a
corner, and the first fare (biased to spawn near the taxi — see
[gameplay.md](gameplay.md#extra-fares-and-prioritisation)) followed it there.

Picking from the draw rather than drawing the taxi's spot separately with its own filter is
deliberate: it keeps this file's rng stream exactly what it was, so nothing downstream — the rest
of this same draw, `tools/probe.mjs`'s staged two-car boost scenarios, anything else reading from
this `rng` — consumes a different number of random values than before.

## Signals

### All-way stops: the default while the lamps are hidden

The stop bars are the only thing that ever drew a signal, and they are hidden by default
(`?stopbars=on` in main.js). That left cars sitting at an empty junction for most of a 16s cycle
with nothing on screen to say why, which reads as a bug. So every junction the plan below would
put a light on runs as an **all-way stop** instead (`SIGNAL.stopSigns`, `?lights=on` puts the sim
back on the plan). The plan is still baked and `lightPhase` still answers for the tools; only
`approachSignal` and the stop-bar colours stop reading it.

A stop approach reports `{ stop: true, open: false, signalised: false }`: `open: false` so the car
brakes to its line exactly as for a red, `signalised: false` so crossing it is never counted as a
violation or offered a right-on-red. Whether it may go is decided at the line by `stopSignClear`:

1. **It has stopped**, and stood for `STOP_DWELL` (0.8s). A police car only has to touch the
   line — its licence here, as the chase-on-red is at a light. Standing down included: a full stop
   at every junction on the way out left 3–4 of the fleet in shot past `STAND_DOWN_TIMEOUT` on four
   seeds of five.
2. **The box holds nobody from another street.** The same street runs both ways at once, as it did
   on a shared green; a left across it still yields through `leftYieldBlocked`. (Two routed
   cars stood facing each other, both turning left, would yield for good, and two robo-taxis did: the
   first in the fleet's order goes.) This reads live
   state, so two cars cleared on the same frame cannot both enter.
3. **It is its turn**: no front car on another street stopped before it. First-come-first-served is
   courtesy, not safety, so a car stuck for `STOP_PATIENCE` (3s) past its dwell — a full exit lane,
   a left waiting on oncoming — stops holding everyone else up.

The ring, its corners and anything unsignalised are untouched, and so are the overrides above the
plan: the boosting taxi's priority hold and the chasing patrol's siren hold still resolve first.

Measured on the check suite's own runs against the lights: `tools/signals.mjs` throughput
7.44 → 7.14 units/s per car; `tools/eta.mjs` trip-time MAE **4.57s → 2.33s**, because the wait is
now a small fixed cost per junction rather than whichever phase the taxi happened to meet. The
longest any car sits still in five minutes drops from ~11s to 4–8s (24 and 40 cars, six seeds), with
no car ever stuck past 30s.

**It makes the game easier, and nothing has been re-tuned for that.** The soak's fares delivered
went p10 0 · median 4 · p90 16 → p10 5 · median 11 · p90 12, and `SEC_PER_BLOCK`/`SEC_PER_TURN` now
score a +0.45s bias (a fit gives 2.86 / 1.49). Both were left alone so `?lights=on` is still the
game it was; if the stops stay, re-fit and look at the slack curve in
[difficulty.md](difficulty.md).

The scheme that shipped first was `phaseOffset = ((i + j) % 4) * (CYCLE / 4)` on a 16.2s cycle.
Measured, that was **4** distinct timings across 36 junctions, **18 of 36** flipping within the
same half-second, and green-on-arrival at exactly **50%** — pure chance. It waved along the
*diagonal*, which looks synchronised while helping no actual road.

Three changes replaced it, each validated by `tools/signals.mjs`:

### Where the plan lives

The phase plan is **baked into the road network**, not computed from `(i, j)`. A phase is a
*street* — a pair of arms that carry on through the junction — rather than an axis, which is what
lets a three-way, a five-way or a diagonal junction have one at all. See
[roadnet.md](roadnet.md#signals-come-out-of-the-geometry).

The sim asks per **approach**, via `net.laneSignal(lane, t)`:

```js
{ signalised, open, yellow, remaining, street }
```

`signalised` is deliberately separate from `open`, because a red and no-light-at-all mean different
things to a driver — wait for green, versus yield on a gap. The old `{ axis, yellow, remaining }`
could only tell them apart by convention, returning `remaining: Infinity` for both a ring junction
and a green.

Asking per approach rather than per turn is the whole reason `phaseAt` alone was not enough: a car
asks "may I enter?" while still approaching, *before* it has chosen a turn. Every movement off one
approach shares a phase by construction, so the question is exactly as well-posed.

`lightPhase(i, j, t)` survives as a grid-shaped adapter for the probe and the metrics tool.
`approachSignal(car, t)` is what the sim uses, and it resolves the same layers in the same order:
boosting-taxi hold, the chasing patrol's siren hold, then the junction's own plan. The first two
are still grid-shaped because the things that *set* them are: each names one `(i, j)`.

### Offsets from travel time

Each junction's offset is derived from how long a platoon takes to reach it, so consecutive greens
open ahead of moving traffic. This also de-synchronises the city for free, because offsets now
spread continuously instead of into four buckets.

The distance is **walked along a chain of edges** rather than read off a grid index. Same number on
an intact road; a defined one anywhere else. Where a park closure cuts an arterial in half, the
wave now restarts from the surviving chain's own head instead of being measured from a map edge the
platoon cannot reach — a wave cannot propagate across a road that isn't there. Measured across 12
seeds: 33 junctions shift, mean 4.39s of a 16s cycle, every shift a whole multiple of one
block-time (2.353s).

Cycle length stays common across the city on purpose — a shared cycle is the *precondition* for
coordination. Variety comes from splits and offsets, not from different cycle lengths.

### Arterials

One road per axis takes a **64% green share** where it meets a side street, giving the map a
fast/slow grain. `layout.js` picks them and hands them to the network's bake.

They are also **a third wider than a side street, and divided** — 10.67 kerb to kerb against 8,
with the whole of the extra width going into the middle as a median. See
[city.md](city.md#divided-arterials-and-the-planted-median) for the geometry and why it is measured
from the kerb rather than from the centreline; the two things it changes in here are the junction
box and the overtake.

The junction box is the **crossing** road's half-width, not this road's. A side street meeting an
arterial holds its cars 5.33 back instead of 4, while the arterial enters that same junction no
earlier than it used to — which is what a wide road crossing a narrow one actually looks like, and
falls out of `junctionReach` in grid.js and the per-arm radius in roadnet.js without either side
knowing about the other.

### A signal-free ring road

The outermost roads carry no lights **anywhere, corners included**. Traffic joining from inside
yields into a gap (`RING_YIELD = 24` units of clear road).

"Unsignalised" is now `node.signal === null` rather than `ringAxisAt(i, j)`, and the difference is
not cosmetic. A junction the ring never touches can still end up with nothing to arbitrate — a
closure can leave an interior junction with only a straight-through — and the grid, deciding from
`(i, j)` alone, kept cycling a light there and held cars for a phase nobody could be in. Rare: one
junction in 40 seeds. It has no stop bars now, because there is nothing to stop for.

> Watch out: `phaseAt` returns **null** for an unsignalised node, where `lightPhase` returned an
> axis with `remaining: Infinity`. Any port that swaps one for the other while keeping `ringAxisAt`
> as the unsignalised test dereferences null at exactly those junctions — the grid says signalised,
> the network says no signal. The two have to move together.

#### The corners, and why they are not a special case

The four corners used to be the ring's exception: lights, stop bars and crosswalks, on the grounds
that "the ring meets itself and there is no single street to favour". That reasoning asked the
wrong question. A corner has **two arms**, meeting at a right angle, so every car through one is
turning — but the movement off one arm is a right and the movement off the other is a left, they
land in different lanes, and under right-hand traffic they sweep opposite sides of the bend without
ever crossing. `buildConflicts` says so directly: both turns come back with an empty `conflicts`.

So `bakeSignals` drops the signal wherever **no two movements conflict**, which subsumes the old
`streets.length <= 1` test (a straight-through conflicts with nothing either) and catches the
corners for the honest reason rather than by naming them. A closure that bends an interior junction
the same way gets the same treatment for free.

Dropping the light is only half of it. Those nodes are also marked **`uncontrolled`**, and
`laneSignal` reports every approach `open`. Without that they would fall to the ordinary
unsignalised rule — one priority street, everyone else yielding into a 24-unit gap — which on a
ring carrying continuous traffic means cars stopping at a bend for traffic that is turning *away*
from them. Nothing conflicts, so nobody yields.

The visible half is the paint: no stop bars (they follow `node.signal`) and no crosswalks (they
follow `isUnsignalised` in `grid.js`, which now covers the corners via `isRingCorner`).

### And none over the river

There is one place a stop bar is suppressed without the junction being unsignalised at all: **a bar
never lands on a bridge**. A junction arm is trimmed to the *crossing* road's half-width, so a lane
over the water starts and ends exactly at the abutments — the lane and the deck are the same
segment — and a bar `BAR_SETBACK` back from the lane's end sits 2.4 units onto the span.

Only one span in the city could ever show it. The two fixed crossings are on the ring, which is
signal-free, and they arch besides, so a flat quad at `y = 0.05` would sink into the deck. The
drawbridge is interior *and* flat, and it wore two bars 5.9 apart on a 10.7-unit deck — the most
prominent thing on the span, and redundant with the orange booms that are the bridge's actual
authority over crossing it.

The half that is not a matter of taste: `stopBars` is baked once at city build and only its
**colour** is touched per frame. A bar on the leaf therefore stayed lying at `y = 0.05` over open
water for the whole lift, still cycling red and green with nothing underneath it.

The guard is a per-lane `continue` on the bar's own z falling between the river banks — a position,
because where the paint lands is the question — and it mirrors what `ground.js` already does with
`isRiverGap` to keep centreline dashes and crosswalks off the water. `node.signal`, the phase plan
and every car's behaviour are untouched: a car crossing the span still stops for the far junction's
red, and the junction still reads as signalised from the three approaches that are on land.

Measured over a 300s run of 24 cars: throughput **7.19 → 7.61** units/s per car, time stationary
**15% → 10%** (`tools/signals.mjs`). The corner lights were holding ring traffic for cross traffic
that does not exist.

Yielding is asked per **street** (`streetIsClear`) rather than per axis pair. `[0, 2]` / `[1, 3]`
was the last place the sim assumed a junction is two axes with two approaches each.

### Results

| | before | after |
|---|---|---|
| distinct signal timings | 4 | 12 |
| junctions flipping together | 18 / 36 | 6 / 36 |
| platoon meets green | 50% | 77% |
| throughput | 4.14 | **5.25** units/s per car |
| cars stationary | 51% | **39%** |

A sweep of cycle length against throughput came back **monotonic** — 14s gave 3.80, 28s gave 2.36
— so an early attempt at a "calmer" city with a 28s cycle made it materially worse. The calm comes
from spreading the offsets, not from slowing the cycle. Cycle is now **16s** with **1.6s** yellow.

### `lightPhase(i, j, t)` resolution order

Checked in this order, first match wins:

1. `priorityJunction` — the boosting taxi's next junction
2. `sirenHolds` — the junction a chasing patrol, a racer or an engine on a call is about to reach (see
   [a siren gets the lights](#a-siren-gets-the-lights))
3. `node.signal === null` — the ring, its corners, or anything with nothing to arbitrate
4. the normal phase for this junction

Both holds outrank the ring deliberately: the ring never stops, so a chasing patrol or a boosting
taxi crossing it would otherwise have to find a gap in traffic that is not going to make one.

`displayPhase(i, j, t)` is the same resolution with both holds dropped — it's what the stop bars
are drawn from, so neither hold ever shows up on a lamp. See [Boost](#boost-crazy-taxi-mode).

## Where a car is

A car drives a **lane** — a directed half of one road, baked by
[the road network](roadnet.md) — and `car.s` is its **arc length along that lane**, from 0 at the
lane's start to `lane.length` at the junction boundary. There is no travel-direction sign to carry
around: `s` counts forward whichever way the lane points, and the position on screen is
`lane.path.at(s)`.

That replaces `(i, j, d)` plus a world coordinate on the travel axis. `car.i`, `car.j` and `car.d`
survive as a **view** of the lane, refreshed by `syncGrid` whenever the car changes lane, because
`game/routeline.js`, `game/fares.js`, `sim/police.js` and the probe still speak grid. They go when
those do.

The reason for the change is that a world coordinate on an axis is not a thing a curve or a
diagonal has, so the old representation could only ever describe a grid. Arc length is the property
that generalises — see the note at the top of `city/curves.js`.

### Car-following across a junction

This is the one thing the old model got for free and the new one has to work for.

`car.laneKey` used to be `"x|d|j"` — one **infinite** lane spanning the whole city — so a car saw
the queue on the far side of a junction because that queue was in the same list. (It also saw cars
three blocks away in the same row that it was about to turn away from, and queued behind them.)
Per-edge lanes end that, so the forward view is walked instead:

```js
ahead(lane, s, range)   // vehicles ahead, carrying straight on through junctions, nearest first
```

"Straight on" is the faithful continuation rather than an approximation of one — the old row *was*
the straight-through chain, and a car that turned off left the row and stopped being seen.

`LOOKAHEAD = 32` is derived, not tuned. A car brakes toward `sqrt(2 · BRAKE · allowed)`, so a
leader stops mattering once that exceeds the car's top speed: at the overdrive top (34 u/s) against
`BRAKE` 17.5 that is 33.0 units of clear road, plus `BOOST_GAP`, so 37.5. Beyond that the leader
cannot affect the physics whether or not the bookkeeping can see it. 40 leaves margin and is
exactly two lanes plus the two junctions around them (12 + 8 + 12 + 8).

It has now been re-derived twice, and the history is the point: 26 against the 18.7 ceiling, 32 when
the overdrive band made the top 22.95, and 40 now the top is 34. **Anything that raises the ceiling
or softens the brake has to come back here** — including a session with the ⚙️ panel. The
[overdrive band](#overdrive-only-on-a-straightaway) moved the ceiling and the horizon had to move
with it — 26 is 2.4 units short of a taxi in overdrive's own stopping distance, and a leader that
appears inside that is a rear-end rather than a lift. Ambient traffic never noticed either number:
at cruise a leader stops constraining beyond 3.3 units of clear road.

The same walk drives the Loco Mode scatter, which reaches `SCATTER_RANGE = 40` — two blocks. The
boosting taxi's own scatter is off by default (`setTaxiScatter`, `?scatter=classic`; Tyler,
2026-10-25), so ambient cars ahead of it carry on as they were: same speed, same signalled turn.
A siren (a chasing cop, the fire engine) still clears its lane this way. The cost is rams: a
bot holding Loco through traffic without throwing the combo rear-ended 69 cars over 12 cities × 40s
against 30 with the flee (`tools/overtakebot.mjs --grace=1.2`), and a combo thrown 0.35s after
catching a car passed 81-85% of them against 90%.

### A moving leader is not a wall

`sqrt(2 · BRAKE · room)` is the speed you can still *stop* from inside `room`. Against a car that is
itself driving away that is the wrong question — it prices in braking to a standstill for something
that will not be there — and it was the single biggest thing wrong with how Loco Mode felt.

Two symptoms, one cause. The taxi is documented as tailgating at `BOOST_GAP` (4.5 units) and it did
not: behind a car fleeing at `SCATTER_SPEED` the stopping rule settles it **17.6 units** back, which
is outside `PASS_TRIGGER`, so on an open road the overtake was never offered at all — measured over
12 minutes of routed boosting in the city, **zero** passes. And because the cap moves with the gap
while the mid-junction branch had no cap at all, the taxi spent every lane braking and every
junction accelerating: a sawtooth with a period of one block, which is what "it stutters on the
approach" looks like from outside the code.

The rule is now the leader's own speed plus what can be shed over the clear road between them — you
may out-run the car in front by exactly as much as you can give back before you reach it. A
*stopped* leader has `v = 0` and it collapses to the old expression exactly, so queueing at a red,
which everything else here is tuned around, is untouched.

**A speed cap and nothing else.** Following and stopping are now separate quantities: `allowed` is
the positional budget and only stationary things contribute to the speed it is turned into. The
leader used to clamp both, and that is where a freeze lived — a taxi abandoning a pass while still
alongside found zero room against a leader doing 16 u/s, and a budget of zero means `car.v = 0`
outright: **20.9 u/s to a standstill in one frame**, out in the oncoming lane. The snap-to-line rule
that did it is about arriving at a *line*, and it is keyed on the stationary distance now.

### The car in front stutters too

The mid-turn branch computed its cruise ceiling from a bare `SPEED`, so a car fleeing the boosting
taxi at 2.0× cruise dropped to a flat 8.5 the moment it entered a junction and spent the next lane
climbing back — a 17 ↔ 8.5 sawtooth of its own, with every car behind it braking in time. Both
branches read `cruiseCapFor` now, which is the same expression written once.

### Following distance *inside* a junction

The mid-turn branch had none at all, and for ambient traffic that never showed: a car crosses at
cruise and its target while crossing *is* cruise, so it cannot gain on anyone in there. A boosting
taxi can. It enters a junction slow — because it has been tailgating at `BOOST_GAP` on the approach
— and then floors it to the overdrive top across the 8 units of junction with the brake simply
absent, closing three units on a car it can see the whole way.

Staged on [the lab](lab.md)'s straight road, that was **43 of 160** approaches ending as a rear-end
at a dead stop with `pass` still 0.00: the taxi never got as far as pulling out, because it hit the
car during the crossing before the straight it would have passed on began. It is visible in
`tools/probe.mjs`'s own overtake scenario too, where the taxi drives clean through its leader —
that scenario just never ran collisions.

**The cap is deliberately not the drive branch's stopping-distance curve.** That was tried first and
it fixes the crash by destroying the mode: against a leader fleeing at `SCATTER_SPEED` the stopping
curve settles the taxi 12–17 units back, it never reaches `PASS_TRIGGER` (10), and the overtake
stops being offered at all — the same 160 approaches went from 117 passes to **4**. The rule that
works is the narrower true one: *inside the range where the pass has already been offered and
refused, match the leader rather than accelerate past it*. Floored at the leader's own speed, so it
stays a speed target and never becomes a hold — the taxi still never stops inside a junction, which
is what [`bargesThrough`](#nothing-stops-the-taxi) exists to guarantee.

What it costs, measured over eight cities with the button held down for a whole run:

| | before | after |
|---|---|---|
| wreck every, `?cars=22` | 7.9s | 8.0s |
| wreck every, `?cars=12` | 10.5s | **11.7s** |
| ground covered, `?cars=22` | 18.33 u/s | 18.07 |
| ground covered, `?cars=12` | 18.97 u/s | 18.38 |
| near-stationary frames | 0.50% | **0.37%** |

About 1.5–3% of ground speed, for not driving into the back of the car in front. The sample is
small — eight cities, each ending at its first wreck — so read the direction rather than the
decimals.

### A car entering a junction used to teleport 3.4 units forward

`state` flips to `turn` the moment a car is cleared to go, and the first `leadIn` (= `STOP_SETBACK`,
3.4) units of the arc are the **straight run-up from the hold line to the junction boundary** — the
car is still physically in the lane for all of it. The bookkeeping that puts a mid-turn car back in
its follower's view charged the crossing from `lane.length` regardless, so on the frame the leader
crossed its own hold line it jumped 3.4 units forward and handed whoever was queued behind it 3.4
units of road that did not exist.

It never showed on ambient traffic. A car pulling away from a red is accelerating from a standstill
at `ACCEL`, so the phantom gap is spent long before the follower — also pulling away from a
standstill — could close it. A boosting taxi is a different animal: `BOOST_KICK` puts it at 10.6 u/s
on the frame the button goes down, and 3.4 units of phantom road reads into `leadCap` as
`sqrt(2 · BRAKE · 3.4)` ≈ 11 u/s of permission to use it. **Pressing boost while queued at a red
wrecked the taxi within 13 frames on 12 of 12 sampled city runs**, at a real separation of 3.35
units against the 2.31 envelope — which is the whole of what "hitting boost at a light" did, and
nothing to do with the overtake it looked like.

The fix moves where the crossing *starts*, not what it costs: 5 units of lane coordinate for the
junction is still a fiction (the box is 8 wide and a left turn's arc is 15), and the defect was the
discontinuity at `turnT === 0`. A car at the line now reads at `lane.length - STOP_SETBACK` in both
states, so the handover is exact.

What it costs, because it is real road the taxi no longer gets for free: ground covered over a run
of routed boosting at `?cars=22` goes **24.46 → 23.86 u/s**, and the taxi now spends 0.43% of frames
crawling behind a leader where it used to spend none. The probe's own `taxiFloor` — the boosting
taxi's slowest moment behind a fleeing car — drops from 1.09× to 0.93× cruise on two seeds of five
and is unchanged on the other three. That floor *is* the leader's speed as it sheds for a corner
4.5 units ahead, which is the rule the rest of this page asserts everywhere else.

> The second half of the crossing keeps its own fiction — `-(1 - turnT) * 5` on the lane the car is
> landing in — and it is wrong in the safe direction: it reports a turner as *closer* to its exit
> lane than it is, so `exitLaneFull` holds cars slightly longer than it needs to. Untouched.

> Watch out: a distance short of a junction can land *inside a junction box*, which no lane
> position can express. The infinite row could, and one probe scenario relied on it — staging a car
> 18 units back on a 12-unit lane, and the boosting taxi 30 units back from a junction one block
> from the map edge, i.e. 14 units off the western side of the city. `placeCar` and `approachRoom`
> exist so a test asks for the room rather than assuming it.

## Car physics

Cars accelerate and brake rather than snapping between speeds:

```js
SPEED  = 8.5    // cruise
ACCEL  = 6      // units/s² pulling away
BRAKE  = 17.5   // units/s² stopping; ~2.1 units from cruise to standstill
HARD_BRAKE = 35 // the player's brake pedal — twice that, and the taxi's alone
CORNER_SPEED = SPEED * 0.7
```

### The brake pedal

`car.braking` is the one input in the sim that can bring the taxi to a dead stop wherever it
happens to be. Held from the HUD's brake button (or **B**), written onto the car by `main.js` each
frame the same way `boost` is — `sim/` may not import from `game/`, so both flags are pushed rather
than pulled.

It is deliberately blunt. Everywhere the drive branch and the turn branch compute a speed target,
`braking` replaces it with **zero** and swaps `brake()` for `hardBrake()`:

```js
const desired = car.braking ? 0 : Math.min(topSpeed, leadCap, sqrt(2 · brake() · stopRoom));
car.v = desired > car.v ? … : max(desired, car.v − (car.braking ? hardBrake() : brake()) · dt);
```

That single substitution is the whole feature, and it is what makes the pedal outrank everything
else the taxi could be doing — including Loco Mode, whose ceiling is one of the terms it replaces.
With a target of zero the accelerate branch can never fire, so a braking taxi cannot pull away from
a green, out of a queue, or into an overtake while the pedal is down. Letting go restores the
ordinary target on the next frame; there is nothing to re-arm, which is why "release" and "the taxi
drives itself again" are the same statement.

`hardBrake()` is `max(HARD_BRAKE, brake())` rather than the constant, because `brake()` is a live
knob on the ⚙️ panel and a *hard* brake that stops the car slower than lifting off is not a brake.
At 35 u/s² the stop is 1.0 units from cruise, 7.0 from the boost top and **16.5 from the overdrive
top** — that last one is the number the feel was picked on: about a second of screech and two car
lengths of rubber from flat out.

**It works inside a junction, and that needed one more line.** A pedal that only applied on a lane
would ignore the player for the ~0.9s a crossing takes, which is exactly when the brake is most
likely to be wanted. But a car stopped in the box is a hazard: cross traffic released into a
junction drives *through* whatever is standing in it. That case already existed for an ambient car
stranded mid-turn, and the `heldAt` set is what protects it — so a braking taxi joins that set at
any `turnT`, not just the ≥ 0.95 an out-of-arc car reaches. Keyed on the pedal rather than on
`v === 0` so the hold is in place while the taxi is still sliding to its stop, since the traffic it
is being protected from brakes on approach. Without it, the probe measures a crossing car spending
81 frames driving through a stopped taxi.

The brake is not `parked`. `parked` is a hold at the kerb the sim eases into off a positional
budget of zero; this overrides the budget outright, and is the only input that can stop the taxi
mid-junction.

Everything the brake *looks* like falls out of the physics for free: the nose-dive is the pitch
spring reading deceleration off `car.v`, and the brake lights come on because `accel < −BRAKE_ACCEL`
— `BRAKE_ACCEL` (1.5) is well under either braking constant, so they light on the first frame of
the hold and stay lit through the stop (`BRAKE_STOP_V`). What `main.js` adds is the rubber —
[four wheels, not two](gameplay.md#the-brake).

**Stop line setback.** `STOP_SETBACK = 3.4`. Cars used to hold with their *centre* on the junction
boundary, putting the nose 1.7 units inside and squarely across the crosswalk. The outer crosswalk
bar sits 5.65 from the junction centre, so the centre has to hold at ~7.35 for the nose to clear.

> Watch out: this setback once caused cars to drive off the map to x = −1064. A car spawning
> within 3.4 units of its target starts *past* the hold line, and a `distToLine > 0` guard meant
> the stop decision never fired. There is no guard now — don't reintroduce one.

**Right on red** is allowed with `RIGHT_ON_RED_YIELD = 15` units of clearance — shorter than the
ring's, because a right turn merges into the near lane rather than crossing it. The landing is
still governed by the usual don't-block-the-box check. **A car indicating left does not take it**:
the free right used to go to whoever was at the front of the queue, which is fine as flow and wrong
as driving now that the lamp runs a second early — a car that had been showing left swung right
instead, 39 times in two minutes of a 24-car city. Only the left-handed ones are refused; a car
whose dice rolled straight still takes the free right, unindicated. Gating it on the whole intent
was measured and not taken — it suppresses two thirds of the city's right-on-reds and costs a fare
in ten over a 40-run soak (mean 9.7 against 11.1), which a lamp is not worth.

The rule reads as free in fares (a soak mean of 10.6 against 10.3 with it off, each averaged over
four 40-run sweeps, which is inside the swing of a single sweep) and is not free in throughput: 7.26 units/s per car against 7.66 with it off, with cars stationary 15% of the
time rather than 10%. It used to read as free on both — 7.70 against 7.73 — because the intent it
tests was being re-rolled every frame a car sat at the line, so `signalHand === 'left'` was true on
14% of *frames* rather than for 14% of *cars* and a left-turner slipped away on its next frame
instead of holding the queue for the length of the red. The honest cost is a left-turner blocking a
queue, which is what left-turners do.

**The taxi runs yellows** (`taxiClearsYellow`). Ambient traffic still stops on yellow — the streets
would otherwise turn into a demolition derby — but the player's taxi treats a yellow-on-axis as
passable whenever it can still clear the far edge of the junction before the phase changes. That is
what a real driver does when they are already committed, and it stops the taxi braking to a crawl
half a block out for a light that is about to be gone. The physics is honest: at the taxi's actual
speed (with a floor so a car creeping up to the line still commits), does `distToLine + junction
width` divide out inside the remaining yellow, plus half a yellow of slack because cross traffic
still has to launch from standing when their green begins.

`lightPhase` returns `remaining` in seconds alongside `axis` / `yellow` so this check can be
made without recomputing the cycle. The two holds and the ring branch return `Infinity`.

**Turns** follow a quadratic Bézier through the inbound lane's end, the turn's control point and
the outbound lane's start, with yaw interpolated by `lerpAngle` so a car never spins the long way
round. All three come off `car.turn`, straight from the network: the control point is where the two
lane tangents cross, which is `turnControl`'s rule with its "same axis falls back to the midpoint"
special case revealed as just that intersection being parallel. One rule covers a right turn, a
left, a straight-through and a sweep across a diagonal.

The *traversal* is deliberately unchanged — `turnLen` is still the control-polygon length and the
curve is still walked by Bézier parameter, not by arc length. Switching to the network's
arc-length turn path would make cars cross junctions about 20% faster, which is arguably more
correct but is a change to how the game plays, not to where the geometry comes from. Kept separate
on purpose.

`car.turn.hand` — `'straight'`, `'right'`, `'left'` — replaces comparing `dOut` against
`rightOf(d)` / `leftOf(d)`. It is what the corner-speed rule, the body roll and the random turn
weighting all read, and it is defined by the angle rather than by a lookup table, so a three-way
junction with two distinct lefts off one approach weights them both.

### Indicators

`SIGNAL_LEAD = 7` units before the hold line, `SIGNAL_LINGER = 0.7` seconds after the car lands,
blinking at `TURN_SIGNAL_HZ = 1.1` on a `TURN_SIGNAL_DUTY = 0.6` duty cycle (skewed toward "on"
because at this size an even square wave reads as a broken lamp rather than a blinking one).

Both ends used to be pinned to `state === 'turn'`, which is the arc plus its `STOP_SETBACK` run-up:
the lamp lit 0.4s before the junction and went out on the frame the car landed in the exit lane,
so it read as a car flashing *because* it was cornering rather than to say it was about to. The
warning is now `SIGNAL_LEAD + STOP_SETBACK` = 10.4 units, ~1.2s at cruise and over a full blink
cycle before the wheel moves at all — and longer than that for a car queued at a red, which
indicates for as long as it waits.

The lane is the real cap on the lead: an ordinary street's is 12 units end to end, so a car
indicates over most of the block it is leaving and never over one it hasn't reached its decision
for. The blink clock is per-signal rather than global, so every window opens **lit** — over a
window this short, coming on dark costs the first flash — and it desyncs a queue as well as the
old global-clock-plus-`car.phase` did, since no two cars reach their decision on the same frame.

Buying the lead is what moved the dice roll off the hold line (see [The one routing
branch](#the-one-routing-branch)), and that is the part with teeth: a decision that can still be
overruled at the line is a lamp that can end up pointing the wrong way. `tools/probe.mjs` measures
it over two minutes of a 24-car city — ~530 real turns, of which 425 begin under the lamp for the
hand actually taken, 109 under no lamp at all (the free right at a red, taken by a car whose dice
had rolled straight) and **none** under the wrong one.

**The intent has to survive the wait.** A car held at the line reaches the junction decision on
every frame — `s` is pinned just short of the line, so the "about to arrive" test stays true for
the whole red — and the hold used to drop `intentLane` each time it ran, which re-rolled the dice
at 60 Hz. The lamp then flickered between left and right for as long as the car waited: 21.31
changes of hand per held car-second, reported as cars that "can't make up their mind". Only a turn
that was actually *refused* invalidates the intent now (a blocked left, a full exit lane, a left
across an overtaking taxi); a red light refuses nothing in particular, so the intent stands. What
is left is 0.05 changes per held car-second, and it is the vetoes. The conditions a stale intent
could hide behind a red — a closure, a siren, a car fleeing the boosting taxi — are re-rolled at
the line anyway, by the commit that reads the intent back.

### Front wheels

The front pair steers. The angle is **read back from the path the car actually took** rather than
from the turn decision: `atan(WHEELBASE · dψ/ds)` is the Ackermann angle that produces the
curvature the car is describing, so one rule covers the junction arc, the Loco Mode weave and the
straight in between, and nothing has to be kept in step with the turn state machine.

One thing is deliberately outside it. The ease is paced by **distance**, like the
weave and for the same reason: a car held at a red keeps the lock it rolled up to the line with,
and one stopped mid-turn waiting for room to land holds its wheels round the corner. That is also
what makes the divide safe — a stationary car never reaches it.

Measured over 240s of traffic, on the raw angle:

| | raw | rendered |
|---|---|---|
| right turn | 38.7° | 34° (on the clamp) |
| left turn | 15.0° | 24° |
| boost weave (p90) | 7° | 11° |
| straight on through a junction | 0° | 0° |

Right beats left by more than 2:1 because right-hand traffic cuts the near corner while a left
sweeps the far diagonal — the tighter arc genuinely wants more lock. `STEER_GAIN` of 1.6 is for
legibility, not physics: even on the doubled wheel, 15° moves the outline by about a pixel.
Everything under the clamp keeps its relative size, so a weave still reads as a flick and a corner
as full lock. Unwinding is the ease and nothing else — a car is down to 6.8° one unit out of the
junction and under 3° by three.

### The taxi's suspension

The body is sprung on two axes. **Pitch** is a spring on longitudinal acceleration (search
"Rocking" in `sim/traffic.js`): the nose squats under the gas, dives under the brake and bounces
once as it settles. **Roll** is the corner spring (`CORNER_ROLL_OMEGA`, ζ = 0.40), leaning
*outward* through a turn and rocking back once on the exit.

On the rails the roll's target comes from the lane move — the committed turn, the pass, the U-turn.
Joystick mode has none (`freedrive.js` keeps `state` at `'drive'`), so until 2026-12-24 the default
mode cornered dead upright. Under the stick the target is read off the turn instead: lateral
acceleration, `v × yaw rate`, through `FREE_ROLL · tanh(lat / FREE_ROLL_LAT)` — 0.19 rad at the
stick's grip limit against the rails' 0.30 on a cruise right-hander, and a drift's swing saturates
rather than pinning the body on its stop. A heading that swings faster than `FREE_YAW_RATE_MAX` in
one frame is a `place()` or a wall's push-out, and leans nothing.

Both modes also get **road bumps**: every `ROAD_BUMP_GAP` to twice that of road, one kick into each
spring's velocity, the side and size off a hash of the bump's count (repeatable, no rng stream
drawn), scaled with speed so a crawl is smooth. None in the air or during a landing bounce, which has
its own [suspension](#the-suspension). `?suspension=classic` turns both off.

And under the stick, **kerbs**: `freedrive.js` lifts each wheel on its own (`KERB_TRACK`, at the
drawn taxi's four contact points), so the body's height is their mean and it tilts by the difference.
One side up on the pavement leans the taxi toward the road; nosing up the kerb pitches it up and
then settles as the rear follows. That tilt goes onto the rotation after the sagitta lift, because
the mean height already keeps the low wheels on the road. `?kerblean=classic` lifts it flat.

### Wheel size and ride height

`src/geometry/wheels.js` owns both, and owns them for every vehicle in the game. It is a module of
its own because `traffic.js` and `geometry/taxi.js` already import each other — a cycle that was
harmless while only functions crossed it, and stopped being harmless the moment a constant did.

The wheels are **double** what they shipped at (0.64 radius, 0.52 tread). At 0.32 the steering was
there and unreadable: a wheel was about 5px long at play zoom and its whole travel from straight to
full lock moved the outline by roughly a pixel.

Doubling alone is not enough, and the two failed attempts are the reason `CHASSIS_LIFT` exists:

- **Big wheels under an unchanged body** is the monster-truck look — the tops cleared the waistline
  and the car sat sunk between them.
- **Tucking them inside the flank** fixed the proportions and threw away the point. Occluded from
  this camera a wheel shows as a notch in the sill, and its angle goes straight back to being
  unreadable.

So the body rises with the wheel and the tread stays proud. Every y in the vehicle geometry — cars,
taxi and cruiser — is still written as the number it was
designed at, plus `CHASSIS_LIFT`, which is derived from `WHEEL_R` so the two can't drift apart.
The result reads as a chunky toy car up close and as an ordinary car at play zoom, which is the
zoom that matters.

#### Wheels and lamps

Every car wears the taxi's stock wheel, cut down to what shows at play zoom (`dishedWheel`): a tyre with a
broken shoulder, a steel lip, a dished grey face, a domed chrome cap. Traffic, trucks, the camper, the racer, the paparazzi, the
ramp truck, the fire engine, the ambulance, the garbage truck and the plow all take it from
`geometry/wheels.js`. The taxi, the police car and the robo-taxis have wheels of their own. It costs 392
triangles a steered wheel and 252 a fixed one, which has a face on the outside only.

Both ends of a car carry glass (`carLampGeometries`, `geometry/lights.js`): two headlights with a grille between
them, and two red tail lamps. They are baked into the body, so they are no draw call, and each sits inside the pod
that lights over it. A sedan went from 1,336 triangles to 1,964 with all of it. The lenses are
`METAL` and `MATTE`, [the two finishes the fleet's paint is kept off](rendering.md#car-finishes--propmaterial-gloss--in-utilgeojs).
`LIGHT_Y` moved up with them, 0.55 to 0.88: every lit lamp had its lower half behind the chrome bumper.
They stand at the corners, 1.2 apart, so the front indicator is under the headlight rather than beside it
(`SIGNAL_UNDER`), and each pod is cut to its lens by a scale (`brakeLightShapes`, `turnSignalShapes`).

The body is rounded (`softPanel`, `geometry/wheels.js`): the deck rolls over into the flanks and the ends in two
facets a curve, under soft normals. Only the edges the camera sees have any, so it is about 50 triangles on a car
(Tyler, 2027-01-02: "a little bit of roundness"). The traffic car, the box truck and the convertible ask for it (`soft`);
the service trucks do not, since their bands and doors lie flat on the plain slab.
`EDGE_R` has to stay under the 0.13 the arches leave below the deck.

The cabin (`cabinLoft`, `sim/traffic.js`) leans in at both ends and has a painted roof on four pillars, so a car is
its own color on top. All glass until then. A car comes to 2,222 triangles. The wing mirrors are chrome, as the taxi's are.
`?carlook=classic` has the flat hubcaps and the bare ends back.

The wheels don't **roll**, on purpose. At cruise a 0.32-radius wheel turns 0.44 rad per frame at
60fps against a facet every 0.79 rad on an 8-sided cylinder — past the half-facet point, so it
would strobe backwards. A 5px wheel spinning the wrong way is worse than one that doesn't spin.

Ambient cars carry theirs as a **second InstancedMesh** of two instances per car, each composed
*through* the body's matrix so it inherits the bob, the corner lean and the pitch rock for free.
They can't ride in the body geometry, which is one shared matrix per car. The taxi's are ordinary
meshes on its group, since it is drawn as a group anyway.

The rule itself is `steerToward()`. It used to be exported for the police cruiser too, back when that
was a scripted car on a rail; the cruiser is a traffic car now (see
[the patrol cruiser](#the-patrol-cruiser)) and its wheels are the traffic model's.

### None of the vehicle meshes frustum-cull

All five — `mesh`, `wheelMesh`, `truckMesh`, `truckWheelMesh`, `truckBoxMesh` — set
`frustumCulled = false`, through `neverCull()` in `createTraffic`. Three computes an
`InstancedMesh`'s bounding sphere **once**, lazily, on the first frame the renderer culls it, from
whatever the instance matrices held at that moment, and never refreshes it. These meshes then drive
off across the city underneath it, and get culled against where they *were*.

The cars got away with it — 11 of them spread over the map on frame one give a sphere the size of
the city, which every frustum intersects. **The trucks are where it showed**, and it shipped:

- 27% of runs open with no truck at all (11 ambient vehicles at `TRUCK_CHANCE`), so the sphere is
  computed off `count = 0` and comes back **empty** — radius −1, pinned to the world origin. Every
  truck for the rest of that run draws only while the middle of the map is in frame.
- A run that opens with one truck latches a 3.1-unit bubble around wherever it stood at warmup and
  loses it as soon as it drives out. Measured on a portrait phone, where the camera follows the taxi
  rather than framing the whole city: a truck plainly on screen went undrawn in **27%** of sampled
  frames.
- The cab and the box are separate meshes with separate spheres — the box's is smaller and set back
  — so the box can fail the test on a frame the cab passes. That is what got reported: a cab and its
  wheels driving down the street with no cargo box on the back.
- The shadow pass culls against the *sun's* frustum, which covers the whole city, so a stale sphere
  still inside the city keeps the shadow drawing at the instances' real positions — an invisible
  truck towing a truck-shaped shadow. The AO prepass uses the play camera, so the occlusion
  disappears with the truck.

Turning culling off costs nothing here: the scene is about ten draw calls, and a mesh holding every
vehicle in the city is one the frustum test would pass anyway. `game/carghosts.js` already did this,
for the same reason; the traffic meshes were the ones that never got it.
`tools/probe.mjs` asserts both the flag and the symptom — one truck, warmed up, driven for a minute
under a phone-shaped follow camera, checked against `WebGLRenderer.projectObject`'s own rule.

### One scale for every car

Every car is drawn at `CAR_SCALE` = 1.09 (geometry/wheels.js): the taxi, the traffic and its trucks,
the police, the robo-taxis, the street racer and the paparazzi. The scale goes into the body matrix
(`carScl`) and everything bolted to a car composes through it; the cars drawn by a mesh of their own
wear it on their group. The simulation is unscaled, so gaps and hits are measured as they always were.

The taxi used to wear 1.18 with the traffic and the police at 1, and next to a police car it read as
a different size of vehicle. Tyler (2026-12-31) picked the midpoint for all of them, off side-by-sides
on a real-width street: at 1 the taxi is lost in the traffic, at 1.18 the robo-taxis and trucks fill
their lane. The fire engine, the garbage truck, the snowplow and the parked ramp truck are built to
their own size and do not wear it.

### Box trucks

A rare ambient variant — `TRUCK_CHANCE` (1/12) of a spawned car, rolled once per car in
`spawnCars`. It shares an ordinary car's lane and collision envelope (`sim/collisions.js` is keyed
off `CAR_LEN`/`CAR_W` for every vehicle it tests, truck included — see "Driving feel" below for why
that stays a deliberate simplification). What it does *not* share is following distance, how it
drives, or how it moves: three separate departures, covered in the next three sections.

#### Following distance

`MIN_GAP` is car-length only, so using it unconditionally for a truck queued a follower 0.8 units
behind a truck's rear bumper instead of the 1.9 every other pairing gets — close enough to read as
clipped into the box rather than merely tight, which is what a player testing the feature actually
saw. `followGap(follower, leader)` is the pairwise fix: half of each vehicle's own length
(`CAR_LEN`/`TRUCK_LEN`, whichever `car.isTruck` says) plus the same fixed `BUMPER_GAP` (1.9) `MIN_GAP`
always implied. Every non-boost following and landing check goes through it now — the leader gap in
the main drive branch, `exitLaneFull`'s don't-block-the-box clearance, and the turn-completion
re-check — so a car settles at exactly 5.3 behind another car and 6.4 behind a truck, staged and
asserted directly in `tools/probe.mjs`.

`BOOST_GAP` (the boosting taxi's own tailgate distance in Loco Mode) is deliberately *not* run
through `followGap`. It's tuned against the collision envelope in `sim/collisions.js` rather than
bumper-to-bumper road, so behind a truck it grows by exactly how much further back a truck's rear
circle sits than a car's (`truckExtra`, 0.62): 5.12 rather than 4.5, the same 0.29 of daylight
either way. It used to stay at 4.5 on the grounds that the hitbox was car-sized for every vehicle;
then trucks got circles out to their own length (`circleOffsetOf`, shared by both files now) and the
tailgate sat 1.98 off a truck's rear circle against a 2.31 envelope. See
[the taxi never rams a truck](#the-taxi-never-rams-a-truck) for the rest of that.

The spawn-time clash check in `spawnCars` is
conservative instead of exact: a car's own `isTruck` isn't rolled until after it, so the check
assumes a possible truck on that side of the pairing — a no-op when `truckChance` is 0, which is
every scripted scenario in `tools/` but the one that exercises trucks on purpose.

The body is three InstancedMeshes rather than the car pair's two: `truckMesh` (chassis, cab, roof and
windshield, from `truckCabGeometry()`) and `truckWheelMesh` alongside a third, `truckBoxMesh`
(the cargo box, from `truckBoxGeometry()`), all built at `TRUCK_LEN`/`TRUCK_W`. They have to be
separate meshes rather than one taller instance of the car body: an InstancedMesh draws one
geometry for every instance, so a visibly bigger vehicle can't share the car body's buffer no
matter how rare it is. Only the chassis is painted per-instance — it reads `PALETTE.carBody` at
the car's own `colorIndex`, exactly like an ordinary car's body, so a truck's livery varies the
way a car's does. The cab is a trapezoid extrusion whose front face leans back 0.5 (`TRUCK_RAKE`) over its height, which
is the windscreen's slant. The cab and windshield are baked at the fixed dark `carGlass` colour instead,
same as a car's own cabin glass, except the metal roof cap over the cab, which is baked white and so
takes the livery colour like the chassis (it overhangs the glass 0.08 and sinks 0.04 into the cab's top
so the two never share a plane; the roof is shortened by `TRUCK_RAKE` to match the cab's raked front,
and the windshield pane is tilted to lie on that face): "make the cab black, so it looks like the cars in that sense" was
the brief, and a car's greenhouse is always dark regardless of its body colour, so the truck's cab
now reads as the same *kind* of part rather than as more chassis livery. The cargo box goes a step
further and is never instance-tinted at all — it's baked at the one fixed `PALETTE.truckBox` (a
plain tan/white) because a real box truck's box is bare aluminium or cardboard regardless of the
cab pulling it. Its rear face carries a real recess, so the sun and AO shade its reveal: the body
stops 0.12 short of the tail, a four-slab frame fills that depth round the opening, and a thin plate
at `PALETTE.truckBoxDoor` (a couple of shades deeper tan than the box, so the closed door reads as a panel) closes the pocket, 0.02 proud of the body's
rear face so the two never share a plane. All baked into the same geometry; the spill's door leaves
stand outside the tail and cover it while they are drawn. One InstancedMesh only ever carries one tint per instance, so a part that varies,
a part that's fixed-dark and a part that's fixed-tan are three meshes by construction, not by
choice. `car.isTruck` is what routes a car to the right meshes everywhere that matters —
`writeAmbient`, `wreckShell`, the paint step.

`TRUCK_CHANCE` defaults to 0 on `spawnCars`/`createTraffic` — every scripted scenario in `tools/`
calls `createTraffic` without passing it, so none of them draw a truck and none of their staged
physics assertions have to know trucks exist. `main.js` is the one caller that opts the real game
in, passing `TRUCK_CHANCE` explicitly.

Trucks are left out of `ambient` for the same reason they are left out of the car meshes: an
`instanceIndex` only means anything alongside the array it came from, and the same index addresses
a car in `mesh` and a truck in `truckMesh`. `game/carghosts.js` reads *both* arrays for its
nearby-traffic outlines and keeps a pool per vehicle class to do it — see
[the ghost outlines](rendering.md#nearby-traffic-ghost-outlines--gamecarghostsjs). It used to read
`instanceIndex` straight into the car meshes with no type check, which is why trucks went without
an outline at all for a while: the only way to include one would have been to trace it from
whichever *car* held the same index.

**Whichever car this draw happens to pick as the taxi has its `isTruck` forced back to `false`.**
The taxi always renders through `createTaxiMesh()` regardless of the flag, so this was harmless
while `isTruck` only steered which mesh a car drew into — but once it started steering the physics
below too, a taxi that happened to win its own truck roll would have quietly cruised and rocked
like one. The taxi has to run at car physics whatever colour its unused roll came up.

#### Driving feel

A truck cruises noticeably slower than a car — `TRUCK_SPEED` is `SPEED * 0.65`. (It was `* 0.85`
at first; playtesting that build read as still too close to car speed to register as a different
kind of vehicle, so the second pass cut a real gap instead of a nudge.) `TRUCK_CORNER_SPEED` is cut
from it by the same 0.7 ratio `CORNER_SPEED` already is from `SPEED`, so a truck doesn't suddenly
out-corner a car the way a flat speed cap alone would let it. Both feed the same cruise-cap and
turn-target formulas every car already runs (`car.isTruck` just picks which `SPEED` they're
computed from), so a truck queues, brakes and takes signals exactly like a car — only slower.

**Right turns get a further cut of their own, `TRUCK_RIGHT_TURN_SPEED` (`TRUCK_CORNER_SPEED * 0.6`),
on top of the general cornering one.** Swinging a long box round a tight corner is the one turn
shape that visibly wants a beat longer than a car takes — real trucks take them wide and
cautious — where a left sweeps the far diagonal and doesn't read as hesitant at the plain corner
speed. `car.turn.hand` is what already tells every corner-lean and steering calculation left from
right (see "Turns" above), so the branch is the same test, once more. Staged in `tools/probe.mjs`
with a forced route on the identical turn: a car clears it in ~1.7s, a truck in ~3.4s.

It also rocks less on every start and stop. The pitch spring (search "Rocking" in
`traffic.js`) turns longitudinal acceleration into a nose dip/lift, underdamped so both events end
on a small bounce; for a truck, `TRUCK_PITCH_SCALE` (0.5) halves the impulse for the same Δv and
`TRUCK_PITCH_DAMPING_MULT` (1.8) damps the spring harder, so what dip there is settles instead of
rocking back through another cycle. "Feels heavier" is exactly those two numbers and nothing
else — measured over 12s of ordinary driving against a same-seed, same-count control scene of
ordinary cars, a truck's mean `|pitch|` comes out well under half a car's.

### The classics: a convertible and a Westfalia

Two rare bodies stand in for an ordinary car at `CLASSIC_CHANCE` (1/40) each: an open-top
convertible in the fleet's paint, and a 1980s VW T3 Westfalia camper in a baked two-tone (ivory over
burnt orange, black rub strip, a roundel on the nose and another on the tail, closed pop-top, and on it a clamp-style roof rack with a pair of skis in it on the driver's side, base to base, tips to the back). Geometry is
`geometry/classics.js`; `?classics=classic` turns them off and `?classics=0.3` floods the map.

They are **looks only**. `car.model` is read by the render pass and nothing else — speed, length,
envelope, lights, bumpers, damage and arrests are the ordinary car's, which is why both bodies are
built on its `CAR_LEN` × `CAR_W` footprint with its wheels and sill. Three things follow from that:

- **The model is read off `phase`, not rolled.** An extra `rng` draw per car would shift every car
  after it and with it every seeded number in the suite; `classicModel` scales `phase`'s fraction
  instead, and the probe asserts that turning classics on moves no car.
- **One body mesh per model, same index space as `mesh`.** A car is drawn by `bodyMeshFor(car)`
  and holds a zero matrix in the other two, written every frame. Anything that reads a car's
  transform back off an instance has to ask `bodyMeshFor` — `mesh` holds zero for a classic —
  which is why the ghost outlines (game/carghosts.js) have a pool per model, with its own hull.
- **The convertible's interior is a fourth mesh, untinted.** Its seats, tub, wheel and driver
  (`convertibleInteriorGeometry`) ride the convertible's matrix with no instance colour, so the
  leather is brown on every car instead of the body's paint and the driver is not dyed to match.
  The seats are low and the windscreen tall so the driver's eyes sit under its top.
- **The convertible's windscreen is a pane of building glass, still opaque.** A thin box
  (`FINISH.WINDOW`, part `windscreen`) inside the chrome frame, so it wears the façades' streaks. It
  is thinner than the posts and rail and sunk 0.01 into them so no face shares a plane with the
  frame. It stays opaque like every pane in the fleet (the earlier dark glass box did, and hid the
  driver from the two headings that look through it, which is why there was no pane at all before).
- **A cop or a truck is never a classic** (`modelOf`): a cop is the police car, `'police'`, a body
  mesh on the same terms as these two ([cop cars](#cop-cars-in-ambient-traffic)). The Westfalia also gets no bonnet or boot lid when hit (game/cardamage.js), like a
  truck — a T3's nose is flat.

## Boost (crazy-taxi mode)

```js
BOOST_SPEED = 2.2     // multiplier on top speed
BOOST_ACCEL = 24      // reaches full boost speed in well under a block
BOOST_KICK  = 1.25    // instant surge on activation, so the press has a feel
```

`BOOST_ACCEL` is the constant that made boost feel like anything. Raising the *cap* alone did
nothing: at 6 u/s² a car needs 24 units to reach top speed and junctions are only 20 apart, so it
never got there before having to slow for the next one.

The other half is the corner rule:

```js
const straightOn = car.dOut === car.d;
const cruise = car.boost ? SPEED * BOOST_SPEED : SPEED;
const straightTop = car.boost ? SPEED * OVERDRIVE_SPEED : cruise;
const boostTurn = car.boost ? (isRight ? cruise * 0.75 : cruise) : CORNER_SPEED;
const cornerTarget = straightOn ? straightTop : boostTurn;
```

A boosting taxi doesn't lift for straights or left turns — without that it braked at every junction
and the whole mode read as choppy rather than fast. Right turns are the one exception: with
right-hand traffic they cut the near corner instead of sweeping the far diagonal, so at full boost
the arc is over in ~0.35s against a left's ~0.7s and reads as *sped up*. 0.75× cruise gives the
tight arc its weight back. It is the only deliberate speed drop left in the mode, and it accounts
for ~9% of boosted frames.

A brake tap into a boosted corner arms a drift, and the pill again before the arc is over turns it
into one — the nose swung ~31° past the heading on a spring (`driftAmt`, render only), four wheels
of rubber, and a kick out of it. Without that second press the tap is only a brake. Both live in
[gameplay.md](gameplay.md#the-drift-loco-tap-the-brake-loco-again).

**The speed drop alone does not give a right-hander weight.** A boosting taxi mostly arrives in the
overdrive band (~30 u/s) and has no room to shed it before a 4-unit arc, so a lean locked to the
arc's position lasted **7 frames** against a left's 34 — same peak, read as a twitch. The taxi's
corner lean now runs through an underdamped spring (`CORNER_ROLL_OMEGA`, ζ = 0.40), and on a right
its window opens at the hold line rather than the junction boundary so the spring's lag lands the
peak inside the arc. Measured over 6 runs: 38 frames over 0.1 rad, then a 0.18 rad rock back through
level as it straightens. A left gets the same round out at ~0.12. Taxi only and render-only.

### Overdrive: only on a straightaway

```js
OVERDRIVE_SPEED = 4.0   // multiplier on top speed — 34 u/s, 99mph
OVERDRIVE_ACCEL = 4.7   // units/s² through the band — 71 units of straight to use it all
```

The mode's ceiling is 34 u/s, but holding the button is not what buys it. `BOOST_ACCEL` runs out
at `SPEED · BOOST_SPEED` = 22.1, and the last 11.9 u/s arrive at `OVERDRIVE_ACCEL` instead:

```js
const boostAccel = (v) => (v < boostCruise() ? loco.accel : loco.overdriveAccel);
```

`(34² − 22.1²) / (2 · 4.7)` is **71 units of unbroken straight road** — three and a half blocks,
`PITCH` being 20. So the top end sits at the far end of a straightaway and nothing else reaches it:
a leader inside `LOOKAHEAD`, or a red the mode isn't holding, both cost it.

**A corner no longer costs it outright, and that is a change worth knowing.** The turn branch still
clamps a real turn to `cruise` (22.1), but shedding 34 → 22.1 at `BRAKE` 17.5 takes 0.68s against a
left arc's ~0.70s and a right's ~0.35s — so a left still takes the band and a right does not. Under
the old 22.95 ceiling the drop was 4.25 u/s in 0.39s and *every* corner took it. The taxi can now
come out of a right-hander still at the top.

Going straight on through a junction *keeps* it, and has to. 71 units of run-up crosses three
junctions, so capping the straight-through at `BOOST_SPEED` — which is what the corner rule did
before `straightTop` — would have made the band unreachable rather than merely hard to reach.

This is the deliberate inverse of the note above about `BOOST_ACCEL`: punch comes from the
acceleration, so a band that is supposed to be earned gets its acceleration taken away rather than
its ceiling capped. `tools/probe.mjs` measures the two halves separately — the mode's own 22.1 is
back within a couple of units of a corner exit, and the band still costs 55+ units of climbing
between the cap and the top. That second check used to measure "distance since the last corner",
which stopped meaning anything the moment a right turn stopped resetting the speed.

The overdrive's 4.0 (34 u/s) used to be pinned to the patrol cruiser's chase, which ran at 37 to stay
3 u/s faster than it. [The patrol cruiser](#the-patrol-cruiser) is deliberately the other way round
now — a chasing cop cruises at 21.7, under even the mode's own 22.1 — so this number no longer drags
anything.

### The ramp is live tuning

The six numbers that make the ramp — `BOOST_KICK`, `BOOST_SPEED`, `BOOST_ACCEL`,
`OVERDRIVE_SPEED`, `OVERDRIVE_ACCEL` and `BRAKE` — are the defaults of a tuning object rather than
the values the physics reads directly. `LOCO_DEFAULTS` holds them, `setLocoTuning()` moves them and
`resetLocoTuning()` puts them back, and the **Loco Mode** section of the ⚙️ panel (`?debug`) is
wired to all three. The point is the driving seat: the shape of this mode is a feel, and a feel
cannot be tuned by editing a constant, rebuilding and hunting for a straightaway to test it on.
Hold the boost button, drag, feel, drag again.

Nothing is captured into a local at module load, and that is the whole discipline of the change: a
use site holding its own copy is a slider that moves, reports, redraws its preview and changes
nothing until the page is reloaded. It is also why `BOOST_CRUISE` is now `boostCruise()`. The check
that catches it is in `tools/probe.mjs` and it is the only one that can — it raises the ceiling in
the tuning and then *drives the sim*, because the tuning always reads back correctly whether or not
anything downstream is listening.

Two knobs reach further than the taxi, deliberately:

- **`brake`** is what every car in the city stops on. There is no separate taxi brake, and it owns
  the coast-down after the button is let go, which is a phase of the ramp. The panel labels it. It
  is also what `LOOKAHEAD` (32) is derived against, so a soft brake or a tall ceiling can outrun
  the horizon the following rule can see — that is where the rear-ends come from when a tuning
  session produces them.
- **`accel`** is also the top of the scatter lerp — a car fleeing the boosting taxi is pushed
  toward the taxi's own punch, because a ceiling a car cannot climb to is not a ceiling. Raising
  the punch raises the scatter with it.

The panel draws the curve above the sliders from `locoRamp()` — the same module's own integrator,
over the same tuning the physics reads, rather than a formula written out a second time in the
panel. A preview with its own copy of the maths is one that can be wrong, and it would be wrong in
the direction that matters: it would go on looking right after somebody changed the sim. `locoRamp()`
is the ideal curve on a clear straight road, which is exactly what the numbers above describe —
everything the city does to the ramp is absent from it by construction.

**Copy settings JSON** in the panel captures the tuning under `locoMode`, keyed to the constant
names above.

#### The sliders go a long way past shippable

| Lever | Range | At the top |
|---|---|---|
| Kick | 1–10× | 85 u/s the instant the button goes down |
| Boost top | 1.2–12× | 102 u/s, 298mph |
| Punch | 4–300 u/s² | |
| Overdrive | 1.2–20× | 170 u/s, 496mph |
| Band accel | 0.2–150 u/s² | |
| Brake | 3–80 u/s² | |

The question these exist to answer is *how does much faster feel*, and a slider stopping at 1.5×
the shipped value cannot answer it. The tops are where the game stops being a game, not where it
stops being tuned — 170 u/s crosses the whole 100-unit city in 0.6 seconds.

The acceleration ranges went up **with** the ceilings rather than for their own sake, and that is
the same rule as everywhere else on this page: a ceiling a car cannot climb to is not a ceiling. At
the shipped 2.2 u/s² band accel, a 20× overdrive ceiling measures **21.9 u/s** on a real drive — a
number that never appears on the road. Uncapping the speed alone buys nothing.

Two things genuinely break up there, and both are the game telling the truth rather than bugs:

- **Collisions tunnel** past ~135 u/s. One frame at 60fps then covers more than the 2.31-unit
  collision envelope, so the taxi passes through cars instead of hitting them. Measured at 510
  u/s: ten seconds of holding the button through traffic, no wreck.
- **`LOOKAHEAD` is 32 units**, so above about 26 u/s the taxi is already moving faster than it can
  see far enough ahead to brake for. That is most of what "significantly faster" feels like from
  the driving seat.
- **The boost ghosts stop being a warning.** `GHOST_RADIUS` (46) is a distance, and what it is
  worth is that distance over the boost cruise speed — 1.8s of fully-lit warning at the shipped
  22.1 u/s, 0.4s at the slider's 102. The 4-unit margin to `SPAWN_CLEARANCE` goes the same way.
  Neither is a bug in the outlines; a horizon fixed in *units* buys less time the faster you go,
  which is the honest behaviour of every horizon in the file. It is also why the radius went 42 → 46
  when the boost cap went 18.7 → 22.1: `tools/probe.mjs` holds the warning to 1.8s and caught it.

Nothing else does. Across the whole range — and past it — `car.v`, `car.x` and `car.z` stay finite
and the taxi stays on the network, because `step` is clamped to `allowed` however fast the car
thinks it is going.

**Past the end of a slider**, `window.__taxi.loco` is the same handle the panel drives:
`__taxi.loco.set({ overdriveSpeed: 60 })` is 510 u/s. `setLocoTuning` takes any finite positive
number and there is nothing to protect — a silly number makes a silly game, which is the point.

#### The tuning survives a crash

`game/locostash.js` keeps it in `localStorage`. A wreck ends the run and Retry is
`location.reload()`, which is precisely the moment a tuning session gets interrupted: you crank the
ceiling, crash *because* you cranked it, and the sliders are back to shipped. Two of those is about
as much re-dragging as anyone will do.

Written on slider **release** rather than on input — a drag fires `input` per pixel and
`setItem` is synchronous. Reset clears the stash rather than writing the defaults into it, so a
reset survives a reload as surely as a tweak does. The line under the Reset button reports what
storage actually did (`saved`, `restored from your last session`, or `not saved — storage
unavailable`) rather than promising it: Safari's private mode throws on the *write* while reporting
a healthy store, and a panel that claims a save that didn't happen is worse than one that says
nothing.

**It is only ever restored under `?debug`.** That gate lives in `main.js` and it is the whole
reason the stash is safe to have. Without the panel on screen nothing tells you the game is not the
game, so a leftover tuning would make an ordinary run silently unlike everyone else's — and put its
score on the table. Shot mode is excluded from the other end, since a screenshot has to be of the
shipped build. A load without `?debug` *ignores* the stash rather than clearing it, so the next
debug session still has it.

The restore runs before `traffic.warmup(10)`, so the ten sim-seconds of warmup drive on the same
numbers the rest of the page will.

`tools/probe.mjs` drives the stash against a fake store — the corrupt payload, the store that
throws on read, the one that throws on write. `tools/smoke.mjs` covers the half only a browser can
prove: that a stash written on one load is applied on the next, that it is *not* applied without
`?debug`, and that an ordinary load leaves it intact.

**It stays in its lane and weaves inside it.** The first version slid a full `LANE` out onto the
road centreline to overtake, and that is what made the mode a lottery: on the centreline the taxi
sits 2 units from a same-direction leader and 2 from oncoming traffic, while the collision envelope
in `sim/collisions.js` is 2.31 wide — so *every* car it drew level with was a crash, whichever way
that car was pointing. It now holds its lane centre and weaves within it, from two sine waves of
different wavelength summed to a 0.52-unit peak (`SWERVE_AMP` 0.40 over 18 units, `SWERVE_AMP2`
0.12 over 9.5, periods that don't divide so the weave never lands on a beat). The lane centre has
about 1.1 units of play either side once half a car body is off, so the weave uses half of it.

Both the wave's argument and the envelope that fades it in with the boost are paced by **distance
travelled**, and neither advances outside the `drive` state. That is the same lesson the centreline
ramp learned twice: a time-paced offset slid the car sideways while it sat still at a red, and a
ramp running through a corner pushed it off its own Bézier partway round. Freezing the phase
mid-turn also means a corner ends on the offset it began on, with no jump back onto the wave.

Yaw follows the offset's slope. Because the offset is a function of distance rather than time, that
slope *is* the tangent of the steering angle at any speed — no dividing by `v` — and it peaks at
about 12°, against the 13° the old lane change held. Without it the car crabs, which is what
actually looked broken about the old overtake.

Holding the lane means the taxi has to **see the car ahead**, which the centreline version could
ignore. It tailgates at `BOOST_GAP = MIN_GAP × 0.85` = 4.5 units instead of queueing at the ambient
distance: close enough to read as impatient, still 0.29 clear of the collision envelope, and it
takes the gap the moment the leader turns off. It is also back in the lane bookkeeping it used to
be skipped in — which matters in both directions, because traffic behind it now sees it brake.
An ambient car rear-ending the taxi used to end the run through no fault of the player.

Measured over 18 minutes of continuous boosting: **one crash every 25.1s, against one every 9.7s**
on the centreline, with mean speed unchanged (17.5 u/s against a 18.7 cap). `tools/probe.mjs`
asserts both halves of it — the taxi never gets more than 0.6 units off its lane centre, and the
weave never goes flat.

A boosting taxi also sets `priorityJunction`, which forces its next junction green — that's the
"runs red lights" part, expressed through the signal model rather than by skipping the check. Ring
junctions are covered too: the ring/cross branches check `priorityCovers` and route the boosting
taxi through `canProceed`, so joining ring traffic yields to the taxi's axis.

`priorityJunction.block` names one further direction denied at that junction despite its axis
reading green. It is only ever the direction *opposite* the taxi, and only while the taxi's route
calls for a left turn — see [What was still braking it](#what-was-still-braking-it).

### What was still braking it

Loco Mode is meant to be go-go-go, and it wasn't. Attributing every frame the boosting taxi spent
below its 18.7 u/s cap, over 12 minutes per density (measured before the overdrive band existed, so
18.7 is the cap in question here — the limiters are the same either way, they just now also cost
the band on top):

| what was limiting it | ?cars=12 | 24 | 40 |
|---|---|---|---|
| signals | 0.0% | 0.0% | 0.0% |
| queued behind the car in front | 9.2% | 15.0% | 25.2% |
| stopped at the line | 2.8% | 4.9% | 11.0% |
| ...of which: exit lane full (don't-block-the-box) | 2.7% | 4.1% | 9.7% |
| ...of which: left turn yielding to oncoming | 0.1% | 0.7% | 0.8% |

The signal work was already done — **none** of it was lights. All of it was ordinary traffic, and
the taxi cannot go round: the lane is 4 wide against a 2.31-unit collision envelope, which is the
whole reason the centreline overtake was abandoned. So the traffic moves instead.

**Scatter.** A car with the boosting taxi behind it in its own lane — or sitting on the exit point
the taxi is about to land on — floors it (`SCATTER_SPEED` = 2.0× cruise, kept just under the taxi's
2.2 so the taxi still closes and the flee reads as *not quite enough*) and all but stops rolling
"carry straight on" when it reaches the next junction. Speed buys the second it takes to get there;
turning off is what actually clears the lane. It eases in over ~0.1s and out over ~0.8s, so a car
doesn't visibly deflate the instant the taxi turns away. **Trucks never scatter** — a 5.6-unit box
flooring it and skittering off at the next junction reads as weightless, so a truck ahead stays an
obstacle the taxi has to pass or follow.

**Don't-block-the-box, priced in time.** The 1.5× following-distance margin on the exit lane exists
because the lane can back up during the second or so a turn takes. A boosting taxi crosses in
0.35–0.7s, so it is charged the plain `MIN_GAP` instead. Mid-junction stalls went *down*, not up
(2.6% → 1.0% of boosted frames at `?cars=40`), because scatter clears the exit lane anyway.

**Left turns.** Oncoming traffic shares the taxi's axis, so the priority hold left it green and the
left-turn yield then refused to let the taxi go — waiting on a car that was itself waiting. Hence
`block`: the oncoming lane holds at its own line for the beat it takes to cross, and the taxi only
checks for something already inside the junction.

Net, per density: dead stops at the line **2.8/4.9/11.0% → 1.1/1.7/4.2%**, time queued behind a
leader **9.2/15.0/25.2% → 5.1/9.0/16.7%**, mean speed **95/92/89% → 96/94/92%** of the cap. Crash
rate fell too — 13.3s → 15.7s between impacts at `?cars=12` — because the cars in front move away
rather than being run into.

Aggregate speed is *not* asserted in `tools/probe.mjs`. It was tried and thrown out: changing the
turn weights reroutes the whole city's rng stream, so a before/after pair is two different worlds,
and the seed-to-seed spread (73%–96% across eight cities) swamps a two-point effect. What the probe
checks instead is the mechanism — that traffic in front of a boosting taxi exceeds ambient cruise,
and that a boosting taxi takes its left turn while the oncoming car holds.

### Nothing stops the taxi

The work above made the taxi stop at the line *less often*. It took a player report — "it gets
stuck at intersections", "the gas cuts out while I'm holding the button" — to notice that the
premise was wrong: in Loco Mode it should not stop at all.

The stop line has four ways to refuse a car. The signal already yielded, via the priority hold.
The other three did not: a car stranded mid-turn in the box, a full exit lane, and an oncoming car
on a left. Those are the rules for sharing a junction politely, and a car being driven like this
is not sharing it. `bargesThrough()` in `traffic.js` drops all three for a boosting taxi, and
`sim/collisions.js` is armed for exactly as long as that is true — so a junction with something in
it costs the **run**, not a wait. That is what makes the mode risky rather than merely fast: the
reason to lift off the button is that you can see what you are about to hit, not that the sim will
quietly stop you for you.

`car.boost` rather than `fullPower`, so it holds through the cooldown tail alongside every other
boost-only hazard rule — letting go doesn't buy a car that starts yielding again any more than it
buys one that stops being crashable. The mid-turn landing re-check goes with it: stopping *inside*
a junction is the one hold that would strand the taxi across live traffic, and it is landing on
that car either way.

Measured over six cities, 30 routed fares each at `?cars=24`, boost held down the whole way:

| | before | brake into the hold | **nothing stops it** |
|---|---|---|---|
| ground covered | 18.49 u/s | 17.92 | **18.71** |
| frames stationary | 3.39% | 2.42% | **0.76%** |
| ...of those, frozen while `v` claimed > 1 u/s | 3.36% | 0.00% | **0.00%** |

The middle column is the fix that was tried first — brake into the hold rather than hit it — and
it is why the approach test below exists. It is the right answer for *ambient* traffic and the
wrong one for the taxi: it removed the freeze but cost 0.6 u/s buying a politeness the mode should
never have had. Dropping the hold outright is faster than the code ever was and stationary a
quarter as often.

And it does not turn the mode into a lottery. A fresh city per run, taxi routed fare to fare with
boost held until the collision detector fires:

| | before | nothing stops it |
|---|---|---|
| median time to wreck, `?cars=7` | 22.8s | 22.2s |
| median time to wreck, `?cars=24` | 5.8s | 5.8s |
| taxi pinned at a hold line | 0.43% / 1.99% of frames | **0.00%** |

The holds were rare enough that removing them barely moves the crash rate — they were costing the
mode its feel, not protecting it. Closest undetected approach stays at 3.0–3.2 units against the
2.31-unit envelope, so nothing drives through anything: every contact is a detected wreck.

**What still slows it** is the car directly in front in its own lane, at `BOOST_GAP`. That one is
deliberate and predates this — see the scatter work above and the envelope tuning in
`sim/collisions.js`, which exists precisely so Loco Mode isn't a lottery over which same-road car
you died on. It costs 0.76% of frames stationary, almost all of it behind a leader scatter hasn't
cleared yet.

### The freeze underneath it

Being refused at the line is *pinning `s`*, which stops the car without touching `car.v`. Nothing
downstream is told: the wheels keep turning, the nose never dips, and the weave — paced off
`v · dt` — keeps sliding a stationary car sideways in its lane, up to 0.084 units a frame. On
release the whole speed comes straight back with no acceleration in between. At 18.7 u/s that read
as the gas cutting out; the worst single case measured **7.0s frozen at 19.7 u/s**.

The taxi no longer reaches that path while boosting, but ambient traffic still does, so it is
fixed rather than bypassed, in two parts:

- **The other three refusals are read on approach**, exactly as the signal always was, and folded
  into `allowed` so the car brakes for them. `exitLaneFull` and `leftYieldBlocked` came out of the
  arrival path into shared helpers called from both places, so the two askings cannot drift apart.
  A routed car asks about the exit its route names, which is exact; an unrouted one hasn't rolled
  its dice yet, so it only slows when *every* exit is blocked and no roll can save it. This cuts
  freeze frames across the ambient population by about **65%** (0.37% → 0.13% of car-frames).
- **The hold bleeds `v` off at `BRAKE`** instead of leaving it alone, so whatever does still get
  refused at speed lands on a stationary car with stationary wheels and a nose that dips.

The car this matters most for is one **fleeing the boosting taxi**: scatter lifts its ceiling to
2.0× cruise and the taxi's priority hold hands it the green, so it arrives fast with nothing else
slowing it. A lane is 12 units with the hold line 3.4 back, so it has **8.6 units** of warning
against the **13.1** it needs to stop from 17 u/s — which is the residual. `tools/probe.mjs` stages
exactly that car and asserts it brakes rather than freezes; it fails at 8.68 u/s stationary on the
code before this.

**The lamps don't show the hold.** Stop bars are coloured from `displayPhase`, which is
`lightPhase` with the priority branch skipped, so the heads keep running their real cycle while the
taxi barges through. Wired to `lightPhase` they flipped green a beat before the taxi arrived, and
Loco Mode read as the city politely opening up rather than as running every red in the grid — the
opposite of the point. The yielding still happens, it just happens *underneath*: cross traffic
balking under a green of its own reads as drivers getting out of a maniac's way. The chasing
patrol's siren hold is hidden the same way.

The meter itself lives in `game/boost.js` as a pure clock with no knowledge of the taxi or the
DOM. Hold-to-enable: the tank drains only while the button is held (15s from full) and releasing
just pauses it. Nothing refills it but a delivery, with one exception: a tank that has run *out*
climbs back to a quarter over five seconds, so the pill is never dead for good — see
[gameplay.md](gameplay.md#crazy-taxi-mode) for the economy.

**Releasing doesn't switch it off.** It used to — the taxi went from full boost to ordinary traffic
in the same frame, so tapping off a beat before a crash or a cop was a free escape. `game/boost.js`
now holds the mode at `'cooldown'` for `BOOST_COOLDOWN` (1s) after release before it lands on
`'ready'` (or `'empty'`, if the tank ran dry rather than being released on purpose — both exits
from `'active'` get the same tail). `isEngaged()` covers `'active'` and `'cooldown'` both, and
is what `taxi.boost` is driven from — collision detection, the police bust range and the priority
junction that lets Loco Mode run reds all read `taxi.boost`, so all three stay armed through the
cooldown. What *doesn't* survive it is speed: `taxi.boostEasing` is true only during `'cooldown'`,
and `fullPower = car.boost && !car.boostEasing` in `traffic.js` is what the topSpeed/accel formulas
actually key off, so the cap drops back to cruise the instant the hold ends. The car doesn't snap
to cruise, though — `BRAKE` (11 u/s²) is still the only thing that sheds speed, same as any other
stop, and from 22.1 down to 8.5 that takes ~0.78s: the coast-down was already sitting there once
the speed cap and the hazard flag stopped being the same boolean. It's also where the nose-dip
comes from — the pitch spring downstream reads the deceleration straight off `car.v`, no separate
animation needed. A re-press mid-cooldown cancels it outright and returns to `'active'`.

### Overtaking

Once nothing else stops the taxi, the car directly in front is the only thing left that does. It
cannot be gone round *inside* the lane — 4 units wide against a 2.31-unit collision envelope — so
the taxi goes round outside it: a full lane change into the **oncoming** lane, past, and back.

> There is a workbench for this one: [`/lab/`](lab.md) is a straight road with no lights, a car in
> front, and a bottomless boost tank, so the manoeuvre can be watched on demand rather than waited
> for. The numbers below are what it is running.

**The player takes it by keeping the button down.** Holding through a car in front means "go around
it"; letting go means "tuck in behind". No new control on a HUD that has deliberately few, and the
button becomes a decision at the one moment it previously made none. It is the one place in
`traffic.js` that reads the narrower `boost && !boostEasing` rather than `car.boost`: every other
boost-only rule stays armed through the cooldown tail because those are *hazards* and hazards
should outlive the release, but this is an input, and letting go has to steer the car back.

**In the game it now wants a combo** (`game/overtake.js`): holding the button behind a car
**rams it**, and a quick blip off the pill and back on (`OVERTAKE_BLIP_MS`, 250ms) while behind it
(`OVERTAKE_ARM_RANGE`, 30 units) is what pulls out. So the choice is the combo or the brake (Tyler,
2026-10-06; it tailgated at first, which let you sit behind a car for free). From there it is the
rule above: the pass runs while the button stays down and letting go tucks in. A pass that ends
spends the combo, so the next car wants another blip. A brake inside the blip is the drift or the
bootleg and does not arm. Trucks are still tailgated rather than rammed (`rams` in traffic.js). The
sim reads it as `taxi.passArmed` — `undefined` keeps the old holding-is-enough rule, which the lab
and the probe still drive — and `canPass` is false until it is thrown. While armed and waiting to
pull out, or behind a truck, the taxi tailgates `COMBO_TAILGATE` (1.5) further back than
`BOOST_GAP`, because 0.29 of daylight did not survive a tailgate longer than a fraction of a second.

**Thrown, it goes** (`setOvertakeStyle`; Tyler, 2026-10-19: "don't do anything smart. That's how
the player will learn, but that's how they will also feel a real reaction to their actions"). The
frame the combo arms, the taxi swings into the oncoming lane, whatever is there: it does not wait
for the car to come within `PASS_TRIGGER`, it does not refuse a car turning left across the lane
(the #520 gate below), and a car in the junction ahead is gone round the ordinary way at any speed
rather than by a line picked to clear it (the dodge below). If an oncoming car, a turner or cross
traffic is in that lane, the taxi hits it. Only the road can still say no: no oncoming lane, or no
road on the far side of the junction (`room`). The leader brake still holds while the taxi swings
out, so it does not drive through the car it is leaving. `?overtake=classic` restores all of the
judgement described below.

**The one exception is a car turning left right in front.** The combo then goes round the
turner's right, up on the pavement (`peeking`; Tyler, 2026-10-19: "a slight peek around on the
right", then "couldn't we do a peek at full speed though?"): 2.61 off the lane centre
(`peekLateral`, the collision envelope plus `PEEK_MARGIN`), the whole body lifted by `KERB_H`. Past
the envelope the leader brake lets go (`seesLeader` asks both ways), so the taxi keeps its speed:
16 to 23 u/s through the probe's two peeks, where the first cut on the kerb at 1.5 crawled at the
turner's speed. The margin is for the turner's tail, which swings toward the taxi as it yaws into
the left: at the bare envelope a taxi arriving as the turner set off clipped its back corner 3
times in 3. Nothing on the pavement is solid, so the taxi drives through street furniture.

What counts, and for how long (`peekOn`; Tyler, 2026-10-25: "it chooses a sidewalk instead of the
other lane"):

- **Only a car already in its arc**, cop or not (Tyler, 2026-10-25: "just treat all cars the
  same"), is peeked round, from close behind while its tail is still in the lane. Never the
  blinker: it lingers `SIGNAL_LINGER` after a turn, so a car that had just come round a left onto
  the lane was peeked round and went straight, and a car still waiting at its line is passed in
  the oncoming lane like any other. Looked for among every car off the lane, not just the leader: the leader bookkeeping lets
  go of a turner a little way into its arc. A block ahead, or already out of the lane, it is the
  oncoming lane, across the turner's arc.
- **Traffic does not change for the taxi.** Cars ahead of it no longer flee it (`?scatter=classic`,
  [above](#a-moving-leader-is-not-a-wall)), which is what used to make a car signalling left go
  straight on. And the courtesy veto below, which held a car being passed
  at its line instead of letting it turn left across the taxi, is off under the dumb combo (Tyler,
  2026-10-25: "If traffic behaves consistently no matter what the player can learn that rule and
  adapt"). A turner turns when it would have; the taxi out in the oncoming lane brakes or hits it.
- **The peek ends the moment the turner is out of the lane** (`clearOfLane`), and never chains on to
  the car behind it.

Measured by `tools/overtakecases.mjs` (the combo thrown 0.35s after catching each car, 60 cities ×
60s):

| | pull-outs | up the kerb | road on the pavement (median) | bumped |
|---|---|---|---|---|
| first build (`?peek=classic`) | 248 | 99 (40%), 17 round a car that then went straight on | 33 units | 17% |
| now (no veto, no flee, arc only) | 261 | 17 (7%), every one round a car already turning | 17 units | 19% |

It also pulls out half way across a straight-through crossing (`thrownInBox`), where classic waits
for the far side; behind a slow truck the taxi spends much of its time in the box. Over 8 cities ×
40s, a bot throwing the combo 0.35s after catching a car (`tools/overtakebot.mjs`) passed 23 of 36
against classic's 13 of 32, and the ones it rams are mostly cars it caught too late to blip before
the ram.

**Round a corner.** The combo sees the car round the corner the taxi is turning (or about to turn)
into, not whatever is straight on past the box: `passGap` and `passLeader` are read off the exit
lane for the run-up and the first 60% of the arc, where the lane lists still have the taxi in its
entry lane. And a combo thrown at a car parked or creeping (`DODGE_CREEP`) just round the corner
pulls out on the back half of the turn (`cornerOut`), where the taxi would otherwise come to rest in
the box with its nose on the car's tail and an arm that only fires on a lane. This was the fire
engine parked a few units past a corner (Tyler, 2026-10-26: "unable to overtake the fire truck").
Staged with a car or a parked truck 3-10 units round a left or right, a blip in the middle of the
turn passed 0 of 12 before and 12 of 12 after, one of them bumping a truck whose tail is 3 units
into the lane. Only for the car the combo was armed behind (`passArmedFor`), or an arm carried on
its window into the next corner fires at the queue there and into the cars waiting in the lane it
borrows. Over 24 cities × 60s the overtake bot pulled out in 5 corners and bumped something in 4 of
them, all cars waiting at the junction in the borrowed lane; that is the player's call, as on a lane.

**Making it executable** (Tyler, 2026-10-06: "really hard to execute"). A bot playing the combo —
Loco held, a 250ms reaction to a car within 20 units, then a release — measured where it failed:

| | passed | rammed in the blip | rammed while armed | 300ms release |
|---|---|---|---|---|
| as shipped (#400) | 42 of 100 | 7 | 11 | **0 of 116 passed** |
| after | 49 of 87 | 0 | 0 | 45 of 81 |

Three fixes. The blip window went from 250ms to 400 (`OVERTAKE_BLIP_MS`): 250 was a cliff, and a
relaxed thumb lift on a phone is 150-350ms. The blip and an armed combo waiting for a way round no
longer ram (`taxi.passPending`, `asking` in `canPass`): the player was throwing the combo, and a
ram there reads as the game eating the input. And the Loco pill glows steady white once the combo
is armed or the pass is out (`#boost.is-pass-armed`). A quick throb for "a blip would take now"
came before it and Tyler had it removed. What is left is mostly roads with no way round (no
straight on, no oncoming lane), where an arm lapses.

Measured over 16 cities × 40s with the button held: from a car coming within 30 units to the ram
is a median of 0.58s (p10 0.23s, p90 1.62s). The short end is cars that turn in close from a cross
street, which no range fixes. A player feathering the pill at random — a 60-220ms lift every 1-4s
— armed 38 passes in that time against 55 for one throwing the combo on purpose, so feathering
behind a car *is* the gesture.

**Still hard: timing, not the gesture** (Tyler, 2026-10-07). `tools/overtakebot.mjs` throws the
combo at every car the taxi catches in ambient traffic, over a grid of reaction time (car within
`OVERTAKE_ARM_RANGE` to thumb up) against lift length (thumb up to thumb down), 16 cities × 60s:

| reaction | lift 0.12s | lift 0.3s |
|---|---|---|
| 0.15s | 97% passed | 87% |
| 0.35s | 56% | 64% |
| 0.6s | 41% | 32% |
| 0.9s | 21% | 18% |

Down a column the pass rate collapses; across a row it barely moves. At 0.6s — a fair human "see
it, decide, lift" — 50 of 52 rams land **before the thumb is back on the pill**. So there is a
grace window (`OVERTAKE_GRACE`, 1.2s; `?grace=` tries another, `?grace=0` is the old rule): a car the
taxi has just caught (`taxi.passLeader`, keyed on the car) is tailgated for that long before it can
be rammed, and holding past it still rams. At 0.6s reaction that takes the pass rate to 68-75%, and
a taxi that never throws the combo still rams 80 cars in the same runs. Tyler tried it behind a
flag and kept it (2026-10-07).

That grace is counted from catching the car, so a taxi already sitting behind one with Loco off has
spent it, and the combo's first tap was then itself a ram: `BOOST_KICK` puts the taxi into the
bumper inside the tap. Following within 14 units for 2s and then tap, 0.15s lift, hold, over 12
cities: a 0.25s tap rammed 27 times and passed 7, a 0.4s tap rammed 35 of 40, and only the shortest
taps (0.08s) got through. So a fresh press behind a car also gets `OVERTAKE_PRESS_GRACE` (0.5s) of
tailgating, and the same runs ram 0-1 times on the tap at every length (Tyler, 2026-10-15: "hard to
pull off when directly behind a car and not already loco'ing"). Holding on past it still rams;
`?pressgrace=classic` drops it.

The same day `OVERTAKE_PRE_HOLD` went from 0.2s to 0, so a quick tap, then tap-and-hold behind a
car throws the combo too. The 0.2 was there to stop stabs at the pill arming it, but a double tap
with a car in range is deliberate.

**This was built once before and abandoned, and why matters.** The old overtake pulled out to the
road *centreline*, which is the single worst place on the road:

| | gap to the leader | gap to oncoming |
|---|---|---|
| own lane centre | 0 — blocked | 4.0 |
| **centreline — the old design** | **2.0** | **2.0** |
| oncoming lane centre | 4.0 | 0 |

Against a 2.31-unit envelope the centreline overlaps *both* lanes at once, so every car it drew
level with was a crash whichever way that car was pointing — "less a skill than a lottery over
which car you died on". Committing the *whole* lane is what fixes it: 2·LANE of clearance from the
car being passed, and zero from anything coming the other way, which is the entire point. The
centreline is now somewhere the taxi passes *through* in `PASS_FADE` units of road, never somewhere
it settles. `tools/probe.mjs` asserts the direct form of that — closest approach to the car being
overtaken, measured at **3.70 units** against the 2.31 envelope.

**Nothing new was needed to make it dangerous.** `sim/collisions.js` tests the taxi against every
car in world space and is armed for exactly as long as `car.boost` is true, and `car.x/z` already
carry the lateral offset — so oncoming traffic, and a leader that turns across the taxi mid-pass,
became live hazards the moment the taxi could be out there. Zero lines of collision code.

#### The shape of it

Three things decide whether a pass *reads* as driving rather than as a diagram, and the first
version of the manoeuvre got all three wrong in the same way — by treating a lane change as a
translation.

**The offset is smoothstepped, not linear.** The offset is a function of distance and the yaw is its
slope, so a constant slope means the car snaps to a 30° crab on one frame, translates down a ruled
diagonal, and snaps square again on another: two corners and a straight line. `e(t) = t²(3 − 2t)`
starts and ends at zero slope, so the yaw eases into the crab and out of it. That costs road —
smoothstep's peak slope is 1.5× the linear one over the same distance — so `PASS_FADE` went 7 → 10,
which puts the peak back at 31° and buys the easing at the ends rather than with a steeper middle.
What is left of the old snap is frame quantisation: 0.18 rad on the first frame at 60fps against the
0.571 a linear ramp put there.

**It no longer freezes mid-junction.** The offset is frozen through a *corner*, because a lane
change running through one would peel the car off its own Bézier arc — but `state === 'turn'` covers
every junction transition, and freezing on all of them meant that, since every pass spans a junction
by construction, most passes stopped dead half way across the road. The taxi parked at `pass` 0.66,
`z = −0.9` — near enough exactly the centreline, [the worst place on the
road](#overtaking) — and drove the whole 8 units of the junction like that before resuming. That
hole punched in the middle of the ramp was most of what read as angular. A straight-through crossing
has no arc to peel off; its path is a straight line and its yaw is constant, so the offset composes
with it exactly as it does on a lane.

**The body banks, and rocks both ways.** `PASS_BANK` (0.14 rad at cruise, speed-scaled on the same
clamp the corner lean uses) is driven by the *curvature* of the eased offset — `e''(t) = 6 − 12t`,
positive over the first half of a change and negative over the second. So the car rolls one way as
it is thrown out of its lane and the other as it settles into the new one, and mirrors that on the
way home: a rock over and back per change.

> **It leans the opposite way from a corner, on purpose.** A corner leans *outward*, away from the
> turn centre, because that is where weight transfer throws a body — leaning inward there reads as
> a motorbike. The lane change is negated against that: the car dips onto the edge it is heading
> *for*, so pulling out to overtake drops the driver's side and tucking back in drops the
> passenger's. Physically the wrong way round, chosen after looking at both. A lane change is over
> in half a second, and an outward lean spends that half second tipping *away* from the direction
> the eye is being asked to follow.

> **It only ever reached the screen on an east–west street.** The taxi posed with Three's default
> Euler order, which rolls about the **world** X axis rather than the car's own — so the bank
> rendered as pitch heading north or south, and mirrored heading west. The passing lab's road runs
> due east, where the default and `BODY_EULER_ORDER` agree exactly, so the bank looked right there
> and was invisible in the game. Fixed for the taxi, the police cruiser and the aeroplane; see
> [rendering.md](rendering.md#car-motion). The taxi's *corner* lean had the same defect for as long
> as it had existed.

It is added to the corner lean rather than replacing it, since they are two things happening to one
suspension — though in practice they never overlap. A pass is only offered where the route carries
straight on, and a straight-through crossing contributes no corner lean at all: measured over eight
cities at `?cars=22`, a pass is displaced through a real corner for exactly **0** frames.

**And it leaves rubber.** Throwing a car a full lane sideways at the overdrive top is the one
manoeuvre in the game that breaks traction without turning a corner, and it was the only one leaving
nothing on the road. `main.js` and the lab both stamp while `|passSlope| > PASS_RUBBER_SLOPE`, which
brackets the two lane *changes* and stops while the taxi is simply driving along in the borrowed
lane — not a moment anything is sliding.

#### On a divided arterial it is a wider swing

`PASS_LATERAL` is read off the road, not taken as `2 · LANE`. An arterial's carriageways are 6.67
apart rather than 4, and a 4-unit swing there would park the taxi **on the median**, side by side
with the car it was passing — the exact failure the old centreline overtake was abandoned for.

`PASS_FADE` scales with it, keeping the peak crab angle at the 31° it was tuned to instead of
steepening to 45°. The manoeuvre comes out at roughly **51 units of road against 32**, so a pass on a
main street spans two junctions rather than one — the straight-on gate already re-asks per lane, so
it tucks back in by itself if the route turns.

**The taxi drives over the median.** Props are not in the collision set, so this is a visual, not a
physical, event: a boosting taxi crossing a main street's planted strip goes through the grass and
the trees rather than over them. That is a deliberate trade — suppressing passes on the arterials
would take the manoeuvre away from exactly the roads worth boosting down. Nothing else may touch
one, and `tools/probe.mjs` asserts it (`nothing but a passing taxi drives on a median`), which is
what keeps the police dodge and every lane offset honest.

#### It has to be clear before it comes back

The commitment used to end the moment the taxi's *lane position* went past the leader's, and a lane
position is a centre point: level, not clear. So the taxi began its tuck-in a metre and a half ahead
of a car it was still bodily alongside, cut across its nose over the next `PASS_FADE` units, and the
two came within **2.01** units — inside the 2.31 collision envelope, on every seed, because the
geometry that produces it has nothing random in it. `PASS_CLEAR` (a car length and a half) is
measured against the latched `passTarget` in world space instead, and holds the commitment until the
whole body is past. Closest approach back to 3.65, against the 3.70 this was originally measured at.

#### Sizing it to the city

This is the part that took the measuring. A pass is two lane changes plus the time alongside, and
the road it needs scales with how far back it starts: closing to a body length past the leader is
`PASS_TRIGGER + 5` units of relative displacement, and at the ~10 u/s a boosting taxi gains on
cruising traffic that is **1.83 units of road for every unit of it**. A block is 20 — a 12-unit
lane and an 8-unit junction — so every pass spans a junction, and the offer only stands where the
route carries straight on. Across 30 runs at `?cars=22`:

| pull out at | passes/min | got by the car | still behind it when tucking in |
|---|---|---|---|
| 20 units (where a leader first costs speed) | 4.6 | 6 | 6 |
| 14 | 3.4 | 6 | 2 |
| **10** | **2.6** | **8** | **1** |
| 8 | 2.5 | 6 | 1 |

Pulling out *later* completes more passes, because at 20 the manoeuvre wants 46 units of road
against the 32 one straight junction buys and simply runs out of straightaway. Frequency is the
thing traded away, and it is the right trade: a pass that ends with the taxi tucking back in behind
the very car it pulled out for is all of the risk and none of the reward.

Asking for *two* straight junctions instead was tried and is worse than either — `route[0]` is
consumed crossing the first, so a taxi with exactly two fails the test on the far side of it and
abandons the pass mid-manoeuvre. Measured: 3 of every 4.

#### When it is allowed

**Whenever the road allows it, and never because the sim judged it a bad idea.** Holding the button
inside `PASS_TRIGGER` of a car is the decision to go round it. The only things that refuse a pass
are about the road: there has to be an oncoming lane to borrow, and the junction ahead has to have
a straight on through it (a pass always spans one, and a corner taken from the oncoming lane peels
the car off its arc). A taxi's exit roll is pinned straight while it is out of its lane
(right-on-red included).

**The route is not one of them.** It used to be: a pass was only offered where the route carried
straight on, and that gate was behind **92%** of the frames a boosting taxi spent within
`PASS_TRIGGER` of a car on a lane (24 cities, 90s each, button held). Every one of those was a
rear-end, because a taxi with no way round rams. It got reported as "why is the taxi refusing to
overtake the box truck? It just keeps ramming him", on a long straight, and the answer was "your
route turns at the next junction", which nothing on screen says. Tyler's call: holding boost behind
a car means go round it, and the detour is the player's.

So a routed taxi whose route turns ahead (`turnsAhead`) still pulls out. At the junction, if it is
still out of its lane, it takes the straight instead of the corner, the sim drops the route there
and sets `taxi.detoured`, and `main.js` re-plans from the far side through the same owner a dragged
band uses (a burger or depot run keeps the side it has to arrive from). With a turn ahead the pass
also stops sustaining on whatever is next within `PASS_SUSTAIN`: it is for the car it pulled out
for, or one detour would chain into the next.

| same runs, game truck density | before | after |
|---|---|---|
| frames within `PASS_TRIGGER` of a leader | 1105 | 373 |
| rear-ends on a car in front | 168 | 76 |
| same car again within 6s | 59 | 13 |
| ground speed | 23.34 u/s | 23.59 u/s |

76 detours over those 36 minutes of permanently held boost, about two a minute. What is left
refusing is a junction ahead with no straight through it: a T at the edge of the map or a park.

This replaced two judgement gates, and why they went matters more than how they worked:

| gate (removed) | what it refused |
|---|---|
| leader in a real turn | pulling out round a car already turning across the borrowed lane |
| `PASS_SIGHT` (35 units) | pulling out with oncoming traffic in view |

Both were added when any contact ended the run, and measured on those terms they were right:
without them a third of all overtakes wrecked, 6 of 10 against the leader turning left across the
taxi. But with hit points (`sim/collisions.js`) a bad pass is a bump, and the cost of the gates was
paid somewhere the player could not see it. A refused pass is indistinguishable from the button not
working — and since `rams` drives a taxi with no way round into the car in front, it was also a
**rear-end** every time. The rule the player can learn is "boost behind a car and you go round it";
"…unless the sim has decided otherwise" is not one.

Measured over six autoplay runs with boost held throughout, counting frames spent within
`PASS_TRIGGER` of a leader on a lane:

| | passes started | refused: no route | refused: route turns | other¹ |
|---|---|---|---|---|
| with the gates | 9 | 37.6% | 38.5% | 9.5% |
| **now** | **24** | 5.1% | 52.4% | 4.0% |

¹ With the gates, mostly the gates. Now, frames where the sim's own leader bookkeeping
(`leaderDist`) reports nothing in front while the script's lane scan finds a car — one that has
just entered the lane, typically. No gate refuses them.

The route gate that was left here went too; see above.

**One courtesy is kept, and half of one gate is back.** A car being passed still does not *choose*
a left turn across the taxi (`car === taxi.passTarget` in the exit roll). And the taxi does not pull
out round a car that is *already* part way round a left (`turningAcross`): it tailgates it for the
fraction of a second the car takes to leave the lane instead. Without it, 12 of 73 passes (24 cities
× 60s, Loco held) pulled out alongside a car mid-left and spent the rest of its arc grinding down its
flank, with the contact (`lean` in `sim/collisions.js`) holding the taxi to the car's corner speed —
boost down to ~10 u/s, side by side, which is how it got reported. The reason the gate was removed
does not apply to this half of it: it gates only the pull-out, not `canPass`, so a refusal tailgates
rather than rams, and the car it refuses for is leaving the road anyway. Over a second set of 48
cities × 60s, passes with any contact while the taxi was level with its car went from 30 of 143 to
18 of 130; what is left is oncoming and cross traffic, which the player can see coming. `?passturn=classic` pulls out regardless. Under the default combo this gate no longer applies to a combo pass (see *Thrown, it goes* above); it still governs the lab's hold-to-pass rule and `?overtake=classic`.

**A pass keeps its pace.** Two things held a passing taxi to the speed of the car it was going
round, both reported as the taxi "hesitating" alongside, worst beside a truck:

- **The swing out.** While the taxi leaves its lane the tailgate shrinks with the offset
  (`boostGap`), and the speed cap on it was the stopping-distance rule, `leader.v + sqrt(2·brake·room)`
  on the room at the offset reached *so far*. The offset grows with every unit of road, so that
  answer is too cautious, and for the first half of every pass that started from a tailgate it
  held the taxi at the leader's speed. `swingCap` looks ahead along the swing instead: after `x`
  more units the offset and the gap it needs are known exactly, so it solves for the steady speed
  that never eats into that gap.
- **Junctions, beside a truck.** The truck scan treats a truck heading for the taxi's exit lane
  by straight-line distance (`bodyClearance`). An overtaking taxi is still on its own lane in the
  bookkeeping, so a truck it was passing straight across a junction counted as "on its exit", 1-2
  units off its nose from four units across the road. That capped the taxi at the truck's speed
  plus a few u/s for every junction of the pass, and it was the biggest single loss. Out of its
  lane, the taxi now asks the heading-based test, which sees the truck beside it rather than in
  front of it.

Measured over 24 cities × 60s with the combo thrown at every car and 30% trucks, against the speed
free acceleration would have reached from the same start: a truck pass 0.75s after pulling out went
from 16.7 u/s against a possible 23.3 to 22.7 against 22.9, and the speed lost to the leader and to
junctions across all truck passes dropped from ~230 u/s to ~40. What is left is contact with
oncoming and cross traffic. `?passpace=classic` puts both rules back.

#### How dangerous it should be

The honest way to read the risk is per second of exposure, not per pass — a pass lasts about a
second. Measured when the gates were introduced, before hit points:

| | wreck every | |
|---|---|---|
| in lane, boosting | 8.7s | |
| out in the oncoming lane, no gates | 3.3s | **2.7× as dangerous** |
| out in the oncoming lane, both gates | 7.8s | **1.1×** |

The game now runs the "no gates" row, on purpose. With hit points a contact costs a bump rather
than the run, and the danger is the point: it is what makes going round a car a decision.

#### It pays, and scatter never needed tuning

At `?cars=22`, boost held continuously:

| | without passing | with |
|---|---|---|
| ground covered | 18.18 u/s | **18.98** |
| held up behind a leader | 10.39% of frames | **4.50%** |
| median time to wreck | 5.1s | 7.3s |

Surviving *longer* is not a mistake. Tailgating at `BOOST_GAP` is where rear-endings and
turning-car collisions happen, and passing is how the taxi stops doing it — the oncoming lane costs
3 runs in 30, which is less than the queue it replaces. What passing buys is speed; what it costs
is a new way to die that you can see coming.

The one coupling that is load-bearing is **suppressing the leader brake while committed**: the taxi
is going round that car, so measuring its bumper is measuring the wrong lane. Without it the taxi
sits alongside matching speed — ground 18.18 rather than 19.19, mean pass 1.48s rather than 0.89s,
and 5 completions instead of 8. It also makes releasing the button a real abort, since the brake
comes straight back and drops the taxi in behind.

**Scatter, which was expected to be the blocker, turned out not to be.** A car fleeing at
`SCATTER_SPEED` (2.0× cruise, 17 u/s) against the taxi's boost cap closed at 1.7 u/s when that cap
was 18.7 — no pass at all — so suppressing the flee while passing looked obviously necessary. (At
the current 22.1 it closes at 5.1, so the premise is weaker than it was and the conclusion below is
stronger.) It measures as an exact
no-op at both ends of the density ramp: same passes, same completions, ground speed 19.14 *with* it
against 19.19 without. `PASS_TRIGGER` is why. A car still only 10 units ahead is by construction one
scatter has already failed to move, because one it moved would have opened the gap past the trigger
and never been passed at all. The cars the taxi goes round are the ones stuck behind something, and
telling them to floor it does nothing. Sizing the manoeuvre to the road is what made passing
possible; the flee was never in the way.

#### Out of a queue, from a dead stop

Rolling up to a red behind a car and pressing the button is the moment Loco Mode is most obviously
*for*, and it was the one moment it could not do anything. Three things stood in the way, and only
the first is about passing at all.

**The phantom gap.** [A car entering a junction used to teleport 3.4 units
forward](#a-car-entering-a-junction-used-to-teleport-34-units-forward) in its follower's view, so a
taxi that pressed boost at a red drove into the back of the car in front within 13 frames, on 12 of
12 runs. That is a following bug rather than a passing one and it is fixed as one; nothing below
works until it is.

**The brake came off on the decision, not on the position.** `seesLeader` read
`!car.passing && passOffset < laneOffset` — an AND, whose first term is exactly the rule the second
was written to replace. On a moving pass the difference is invisible: the taxi pulls out at
`PASS_TRIGGER` (10 units) with 4.2 units of envelope to spend and never closes far enough to care.
From a standing start behind a queue it is fatal — `allowed` goes to Infinity with `BOOST_KICK`
already on the car, and the taxi covers the whole 4.5 units in a quarter of a second with the lane
change 0.18 of the way done. The term is gone, and the release point is `max(ENVELOPE, laneOffset)`:
half a lane is 2.0 on an ordinary street and the envelope is 2.31, so half a lane was a shade too
early to stop looking.

**The tailgate is now shaped like the collision envelope.** `boostGap` is `BOOST_GAP` in lane and,
while the taxi is *leaving* the lane, whatever the envelope still needs at the offset reached so
far — 4.22 at zero, falling to **zero** at a full `ENVELOPE` across, which is the point past which
no pair of collision circles can meet however far forward the taxi goes. So the taxi noses up
alongside as it swings, ending level with the car it is passing rather than a body-length behind
it, and it cannot reach a position the detector calls a crash: the constraint *is* the detector's
own geometry. `CIRCLE_OFFSET`/`CIRCLE_R` moved into `traffic.js` for this — the overtake has to
steer by them and `collisions.js` already imports from there, so the other way round is a cycle and
two copies is two numbers that drift.

**And the swing had no road to happen in.** The offset is paced by distance travelled, which is the
right rule and has one hole: a taxi pinned behind a stopped car has no distance, so the swing that
would free it can never begin. It cannot leave the lane because it cannot move, and it cannot move
because it has not left the lane. So while the ramp is *in flight*, it is credited with road at
`SPEED` however slowly the taxi is really going — the full lane takes about 0.8s whether the car is
doing 22 u/s or standing still.

> That is the one place a lane-relative offset may advance without the car moving, and the
> distinction from the weave — which learned this lesson the other way round, twice — is that the
> weave is *involuntary*. A settled `pass` of 0 or 1 has nothing in flight and gets no credit
> either, so a taxi held at a red with the button down and no reason to pull out sits exactly on
> its lane centre. What moves is a lane change the player is holding the button for.

Two things ride along with the credited road rather than being written twice. The crab angle comes
off `step / ds` as it always did, so a standing swing produces **the same 30° of lock and the same
roll** a rolling one does instead of needing a clamp. And the front wheels are paced by the same
number, through `passCredit` — `steerToward` is distance-paced too, for its own good reason (a car
held at a red keeps the lock it rolled up with), and a standing lane change is the one thing that
falsifies it. Without that the body slews thirty degrees across the road with the wheels pointing
dead ahead.

It is not a hovercraft in practice: `boostGap` gives the taxi real road as the offset grows, and the
queue is usually pulling away by then, so the credited part covers about the first tenth of a
second. Measured over the city, taking the first moment in each run where the taxi is stopped behind
a stopped car and pressing the button then:

| | before | after |
|---|---|---|
| lane change completed | 0 of 8 eligible (peak 0.18) | **8 of 8** |
| closest approach to the car being passed | 3.28 | **4.03** (envelope 2.31) |
| wrecked inside 3s | 12 of 12 | 10 of 16 |
| ground covered in the first second | 13.6 units | 9.6 |

The residual wrecks are the mode behaving as designed rather than the launch failing: they land 1–2.5
seconds later, mostly with `pass` at 0, and they are the taxi barging a junction into cross traffic
that has a green — which is what [nothing stops the taxi](#nothing-stops-the-taxi) buys and costs.

**The rolling pass is untouched**, which is the check that matters most here: the lab's 130 staged
approaches passed 130 and wrecked 0 both before and after.

#### Swerving round a car stood in the junction

*This is `?overtake=classic`.* By default the combo does not choose a line: anything in the junction
ahead, at any speed, arms it, and the taxi takes the ordinary pass into the oncoming lane.

The same combo, thrown short of a car **stopped or creeping in the junction ahead** — nosed in from
a side street and waiting, or a cop parked across the box — swerves round it (Tyler, 2026-10-15).
`findDodge` in `traffic.js` finds it (the dodge in the code, since `swerve` already names the
weave there) and publishes the road to it as `taxi.dodgeGap`, which
`game/overtake.js` arms on exactly as it arms on `passGap`. From there it *is* the pass: the same
swing into the oncoming lane, latched on the blocker (`passTarget`) instead of a leader, carried
straight through the junction, and tucked back in once `PASS_CLEAR` past it. It counts as an
overtake for the combo meter and the haptic. `?swerve=classic` takes it out, and the blocker is hit
as it always was.

Such a car was never the pass's business: it is not on the taxi's lane, so the lane bookkeeping does
not list it as a leader, and a boosting taxi [barges the box](#nothing-stops-the-taxi) and hits it.

**What qualifies, and the trade-off in it.** Only a blocker moving at `DODGE_CREEP` (4 u/s, about
half of cruise) or less. A car crossing at speed is the hazard that makes barging a junction a risk
at all, and a gesture that steered round it would take that away. A car heading the taxi's own way
is a leader, and passing it stays the pass's job.

**Only where there is a line round it.** Every car in the box, the blocker and anything else there,
is projected along its heading at its speed to where it will be when the taxi arrives (sampled at
three points), and the swing line has to clear all their collision circles by the envelope. Three
lines are tried in order:

| line | across | for |
|---|---|---|
| the oncoming lane's centre | 4.0 (6.67 on an arterial) | a car poked in from the taxi's right |
| a jink to the taxi's own kerb (`dodgeKerb`) | −1.15 | a roadblock cop on the centreline |
| the far kerb (`dodgeWide`) | 5.15 (7.81) | a car further in, or a cop stopped on the taxi's side |

Both kerb lines stop `CAR_W / 2` short of the kerb, which is the simulated body; the drawn taxi is
`TAXI_SCALE` wider and hangs 0.08 over the pavement for the few units either side of the box. Using
the drawn width cost the roadblock cop its line: slewed to 45° on the centreline, its circles sit
0.67 either side of the middle, 1.33 from the oncoming lane's centre and 2.48 from either kerb line
against a 2.31 envelope (2.32 with the drawn width, inside the margin). The robbery lets a cop land
up to `BLOCK_ACROSS` off the middle (0.58 measured), which leaves one kerb or the other. A car from
the left covers the far lane first and is not in the taxi's way. Two cops paired across both halves
leave no line, and the box stays shut.

A kerb jink swings the other way, so its offset is negative and its bank is mirrored. And the
[Loco weave](#boost-crazy-taxi-mode) fades out for as long as a dodge is out: its 0.52 of wander is
more than the kerb jink's whole margin, and with it left on the taxi bumped the cop it was squeezing
past.

**It pulls out late.** The swing starts `DODGE_LEAD` (10 units) plus the change's own length short
of the blocker, rather than the moment the combo arms, so it reads as a swerve and not as a lap of
the oncoming lane down the whole block. Ten rather than less because, like the pass, it is decided
only on a lane, and the lane ends 7.4 short of a cop in the middle of the box: at 6 the kerb jink
armed and never got a frame to pull out in.

Staged in `tools/probe.mjs` on an ordinary street, a car held at increasing depths into the box from
the taxi's right, and a cop slewed the way the robbery leaves one:

| blocker | outcome |
|---|---|
| centre 0 past the box edge | swerves on the oncoming lane's centre, no contact |
| 3.5 past | swerves wide, 5.15 across, no contact |
| square across the middle | no line round it: not swerved, hit |
| creeping in at 2 u/s | swerves wide (where it will be), no contact |
| crossing at cruise | not a swerve |
| roadblock cop on the centreline | jinks to the kerb, −1.15, no contact |
| roadblock cop 0.58 toward the taxi's side | swerves wide, no contact |

### Seeing what you're about to hit

Because a contact only costs anything while boosting, the one moment a car hidden behind a
tower is a crash rather than a surprise is the one moment the player can't see it. The nearest
handful of ambient cars therefore wear the taxi's own occluded-only outline while Loco Mode is up,
each in its own paint — see [nearby-traffic ghost outlines](rendering.md#nearby-traffic-ghost-outlines--gamecarghostsjs).
It fades in and out with the boost rather than being always on, and follows `taxi.boost` rather
than the speed cap, so like every other hazard rule it stays up through the cooldown tail.

## Bumps and hit points

The taxi has **100 HP** (`TAXI_HP` in `sim/collisions.js`), and every contact but the one that
empties it is a **bump** rather than [the wreck](#the-wreck). Hits are only **charged** while
boosting. Contact itself is resolved all the time: outside Loco Mode an overlap is shoved apart
(`shoveCar`) and costs nothing.

That split is measured, not assumed. The lane model does *not* keep a lawful taxi off everything:
over 56 simulated minutes of the never-boosting perfect player (`tools/autoplay.mjs`, 9 runs × 40
fares) it grazed a car **once every ~100s**, all 34 times in a junction, 23 of them two turn arcs
brushing. Left unresolved, those contacts drove on through each other to **2.29 units** deep. With
the shove the worst is 0.20, and deliveries are identical run for run. Charging those grazes would
price them at 17–25 HP each (closing 5–12 u/s), a wreck every five minutes of driving the player
had no hand in. So the only crash on offer is one the button was pressed for, and the only thing
off boost is that bodies stop passing through each other: a car knocked spinning into the lane
after the cooldown lapses, or a cop parked across the road.

**What a hit costs is how hard it lands *into* the other car**, not a flat count and not the raw
closing speed (`hitImpact` / `impactDamage` in `sim/collisions.js`). The impact is `closing · f²`,
where `f` is the share of the relative velocity along the contact normal, and it costs
`10 · min(1, impact / 6) + 1.3 × impact`, clamped 4–60. Square hits price as they always did:
rear-ending a car at boost cruise is 24, T-boning cross traffic 32–37, a head-on in the overdrive band
49–55. A robo-taxi is the exception: 4 at most (`ROBO_DAMAGE`), because ramming one is how a rider is
stolen ([gameplay.md](gameplay.md)). Glances are what changed. Clipping an oncoming car's corner at boost cruise closes at 30 u/s,
the same as a head-on, and used to cost the same 49; it is now 19 for a mirror clip and 30 for half a
car of overlap. A clip while overtaking is 7 rather than 24, and a 2 u/s nudge is 6 rather than 12 —
the old flat floor was felt only in Joystick mode, where the gas pill is Loco and every nudge on the
gas is charged. A glance (impact under `GLANCE_STALL`, 8) does not stop the taxi either; it keeps
`BUMP_KEEP` of its speed and drives on, where a square hit still stalls it (below).
`?hits=classic` prices off closing speed alone, `10 + 1.3 × closing` clamped 12–60, and stalls on
every hit.

**A police car is priced like any other.** That includes a cop ramming the taxi: under the
[capture model](gameplay.md#getting-caught) a chasing cop that hits a taxi still doing over
`PIN_SPEED` is charged through the same path (`strike` in `createCollisions`), off the pill or on.
Under `?capture=classic` a charged hit on anything with `police` set empties the taxi's HP on the
spot (`lethalPolice`, #466) — the wreck from full health — unless `?cop=classic` is set too.

**The taxi rams — when it cannot pass.** A boosting taxi with `hp` that has no way round the car in
front stops following it: no `BOOST_GAP`, no moving-leader cap, in lanes or junctions (`rams()` in
`traffic.js`). Held to those rules it lifted off in the last few units before every rear-end, which
read as the taxi flinching. Where a pass *is* on — the route carries straight on, there is an oncoming
lane, the leader is not mid-turn and the borrowed lane is clear (`canPass`, the overtake's own test) —
it tailgates exactly as before, because the tailgate is what brings it inside `PASS_TRIGGER` to pull
out. Ramming is the fallback, not the policy.

### The taxi never rams a truck

Reported as "why is the taxi refusing to overtake the box truck? It just keeps ramming him." The
ram works on a car because a rear-ended car is launched clear and scatters: one hit and the road is
open. A truck outweighs the taxi, keeps 0.36 of the hit and doesn't scatter, so the taxi recoiled,
set off again at boost, caught it a second later and hit it again, all the way to wherever the
route turned. So `rams()` excludes trucks, and behind one with no way round the taxi tailgates it.

Tailgating it turned out to need more than the lane bookkeeping offers. `leaderDist` walks lanes
straight on, so a truck crawling round the corner the taxi is about to take (a right turn is
`TRUCK_RIGHT_TURN_SPEED`, 2.3 u/s), or one whose tail is still in the box after it turned off, is
nobody's leader. The boosting taxi therefore also brakes for the nearest truck *by its body*
(`truckRoom`/`truckAhead`, read in both the drive and the junction branch): any truck within ~70°
of the taxi's heading, ahead of its nose and inside the envelope sideways, plus one landing on the
same exit lane, measured as the crow flies. Cross traffic is left out on purpose; barging a junction
stays the mode's own risk. This is the one thing that can stop the taxi inside a box, and it only
does it with a truck in front of its nose going its way.

It has to be a test the truck agrees with, or the two wait for each other. The first cut parked the
taxi for the rest of the run in 2 of 24 cities: once shoved level with a truck in one lane (same `s`,
so the truck held for the taxi as its leader), and once with both merging onto one exit. Hence the
taxi's centre has to be behind the truck's tail, and on a shared exit the truck has to be further
round its turn than the taxi.

That still left one way round. A car mid-turn is listed on its exit lane at a stand-in position
behind the lane's start, so a taxi that has just crossed straight on — or one further round a left
onto the same lane than the truck is round its right — reads as *in front* of the truck, and the
truck queued behind it while the taxi braked for the truck's body. 3 runs in 40 (24 cities × 90s at
35% trucks) ended with the taxi parked behind a truck stopped mid-corner for the rest of the run,
72-80s. Now a truck never holds for the taxi while the taxi is braking for that truck's body
(`truckHoldsForPhantom`): the body is what can be hit, so the body wins.

Measured over 24 cities, 90s each, button held, routed, against the same runs before:

| | rear-ends on a truck in front | same truck again within 6s | ground speed |
|---|---|---|---|
| `TRUCK_CHANCE` (1/12), before | 21 | 8 | 23.34 u/s |
| `TRUCK_CHANCE` (1/12), after | **8** | **2** | 23.06 u/s |
| 30% trucks, before | 108 | 63 | 22.69 u/s |
| 30% trucks, after | **17** | **1** | 20.86 u/s |
| `TRUCK_CHANCE`, with the route no longer refusing passes | 7 | 1 | 23.59 u/s |
| 30% trucks, likewise | 16 | 1 | 20.72 u/s |

Overtakes of trucks went 23 → 33 at 30%, and 45 once the route stopped refusing them. The ground
speed is what following a truck costs against shoving one at `PUSH_V`; at the game's own
density it is noise.

Behind a car there is now nearly always a pass (see [when it is allowed](#when-it-is-allowed)): the
ram is left for a junction ahead with no straight through it, and one-way roads.

**What a bump does:**

- **Rear-end** (headings within ~45°, struck car in front): the car is *launched* — it takes 90% of
  the taxi's arrival speed and pulls away, which is what separates the two. No stun: a car stopped
  dead in front of a boosting taxi would be hit again as soon as the contact ended.
- **Side hit**: the car is shoved along the contact normal and slewed off its line (`knockCar`), then
  sits on its brakes for 1.4s (`stun`, which drives the existing `braking` flag, so a car stunned
  inside a junction box holds cross traffic exactly as the brake pedal does).
- **The taxi stops where it is** when it did the hitting, recoils a little the other way, and the
  pill drops with no momentum tail (`boost.cut`). It stays stalled (`taxi.stalled`, held on the
  brake in `sim/traffic.js`) for `BUMP_RESUME_PAUSE` (0.5s, `main.js`), and then drives on by
  itself if the thumb, Space, F or the pad trigger is still down — the same hold a fresh press
  goes through, so the pill comes back up with its wheelie. Nothing down, it waits for the next
  press; a thumb on the brake counts as nothing down. A tank that runs dry clears it
  instead, since a dead pill cannot be pressed. `?bumpresume=classic` is the wait for a fresh
  press with no auto-resume. The press that drives on is not charged against
  the car the taxi stalled on until the two have come apart: `BOOST_KICK` puts ~10 u/s into a nose
  that is still touching it, which was a second full hit and, on a taxi the first had left low, the
  wreck. Before this (`?bumpstop=classic`) the taxi kept 45%
  of its speed and, because it always drives itself forward, went straight back into the car: off
  the pill pushing it along at `PUSH_V`, on the pill charged again every `REHIT`. A hit the taxi
  *takes* — a truck running into its flank — keeps the old 45%, and so does ramming a cop, so the
  robbery's roadblocks can still be smashed through and a stall is never an instant "Busted!".
- **A truck outweighs the taxi** (`TRUCK_MASS` = 2.5 in `sim/collisions.js`): what the struck
  vehicle takes — knock, slew, a rear-end's launch — is divided by it, and what the taxi takes —
  recoil, spin, lost speed — is multiplied by it. The same T-bone at boost cruise knocks a car at
  8.0 u/s (the cap) and a truck at 3.4, and bounces the taxi back at 5.2 u/s rather than 2.1 with
  3.4 u/s kept rather than 8.6. A rear-ended truck is launched at 0.36 of the taxi's speed while the
  taxi keeps 0.18, so the taxi is still the slower of the two and they separate.
- **Leaning on something costs the taxi its speed** (`lean` in `sim/collisions.js`). Contact is
  resolved by moving only the other body, so on its own it is frictionless: the taxi drove on at
  whatever its own model wanted and the car rode along on its bumper as a render offset. Head-on in
  an overtake, that was 8–14 units at full boost shoving an oncoming car backwards with nothing
  charged after the first hit — reported as "pushing cars along like it's on ice". So every frame
  the taxi is still in contact, boosting or not, car or truck, its speed along the contact normal is
  held to the other body's speed along it plus `PUSH_V` (1.5 u/s). Along the normal, not the other's
  own `v`: an oncoming truck's speed all points at the taxi. A scrape down the side (heading under
  `LEAN_MIN` = 0.3 along the normal) keeps its speed. `tools/lab.mjs` stages the head-on: 14.3 units
  driven in contact at worst before, 4.7 after.
- `main.js` pops a comic starburst on the contact point (`game/impact.js`) — the middle of the
  overlap between the deepest pair of circles, not the midpoint of the two cars' centres, sprays sparks out
  sideways along the seam, and shakes the camera a fraction of the wreck's amount.

**The depot puts it right.** Tap the garage with a damaged taxi and it drives back in and comes out
repaired, HP full and every part back on — see [repairs at the depot](gameplay.md#repairs-at-the-depot).

**The car wears its damage, and that is the only health display there is** (`game/taxidamage.js`
driving `buildDamage` in `geometry/taxi.js`). There was an HP bar in the HUD under the cash total and
it came out: the point is that the player reads how hurt the car is off the car, without looking
away from it, and a bar beside it made the car decoration for a number. So each step has to read at
play zoom on its own. Each adds a distinct ingredient rather than turning the last one up:

1. **Any hit**: the lamp at the struck corner comes out of its socket and hangs on a wire, swinging
   fore and aft — flung outward when it comes loose, free to swing away from the car but clacking off
   the bumper on the way back in. Each corner comes loose on its own first hit. The brake and
   indicator pods at that corner ride the hanging housing, so the lamp still lights, blinks and brakes
   from down on the wire; the housing (a white lens at the front, red at the back) is what shows while
   the lamp is off, since the pods themselves only exist while lit.
2. **≤ 80%**: the boot lid is up over a dark opening and a bumper hangs off the car, its
   free end on the road throwing sparks while the car moves — at the corner that has taken the most
   hits, nose or tail, so the sparks come off where the damage is. The lid is a
   damped spring on its hinge, kicked by the road, by the car's own acceleration and by every hit;
   it slams against the body and bounces back up. The shop's parts ride on the lids and one on the
   trunk can be [torn off](gameplay.md#what-damage-does-to-the-parts). A first cut that wobbled it ±0.2 rad on a sine
   read as a lid that was simply open.
3. **≤ 60%**: the bonnet pops, whatever was hit (Tyler, 2026-12-29: it is the strongest sign that a wreck is
   close, and not always seeing it felt off; a rear-end still pops it at any HP), smoke off it walking from steam (`damageSmokeLight`) to black
   (`damageSmokeDark`) and getting faster, and the car sitting low on its damaged side and rattling
   with speed. The line is the worst single hit (`BUMP_MAX`, 60): above it no one hit can wreck the
   car, and from it one can, so smoke and an open bonnet always come before the hit that
   ends it. From the same line the body **beats red**,
   twice and then a rest, every 1.5s until it is mended (`criticalPulse`; `?critpulse=classic` for
   none). The garage runs it as well (`flash`), where the sim stands still, and it rests while a repair
   is being tried on. It is the car saying it needs a repair: a health bar over the roof was mocked up on
   2026-12-26 and dropped, because the caret or the rider's clock is already up there. It began at 34%
   and moved up on 2026-12-30: a T-bone or a head-on crosses that whole band in one hit, so about four
   wrecks in ten came with no red, or under three seconds of it.
4. **≤ 34%**: under all of that, a thin dark plume that never stops — a small puff every 0.04s,
   standing or driving — so a car one hit from the end is never seen without it. The billows above
   come and go; this is the one thing that is always there.
5. **≤ 24%** (12% with the ram bar on): the red **beats fast**, 2.5 times a second with no rest. 24 HP is what
   a rear-end at boost cruise costs, the cheapest square hit, so the next one is the wreck (`lastHit`); a
   clip, at 7 to 19, may not be.

**On top of the tiers, from the first hit** (the default since PR #456; `?damage=classic` for the
ladder above on its own). The tiers all wait for a threshold, so the commonest first hit — a 24-HP
tailgate from full — showed a lamp a few pixels across and nothing else. So three things start at
the first hit and grow with every one after it: the body **flashes red** twice as the hit lands
(`taxiHitFlash`, an emissive, 0.3s); the **paint chips to the metal** at the corner that was struck
(below); and **white steam**
comes off the bonnet from the first hit, faster down to the red line, where the smoke in tier 3 takes
over — so the smoke grows out of something rather than arriving. The rattle starts at tier 2 rather
than 3, so a car with its boot up also drives broken.

**The chipped paint** (geometry/taxiscratches.js; `?taxidamage=classic` for the tint it replaced). The
paint keeps its colour and comes off in voxel chips, drawn by a patch on the paint's own shader
rather than by geometry. Each fragment finds its 0.09-unit voxel in the car's space and scores it:
value noise sampled at the voxel's centre (so whole cells go together), plus its distance to the
nearest corner (so chips open from the corners inward). Under the wear threshold it is bare steel
(`taxiBareMetal`). Only the ends chip: a voxel has to sit below the deck line (`BODY_TOP`) and fore
of the bonnet's hinge or aft of the boot's, so the bumpers, wings and body corners take it and the
roof, doors, bonnet and boot lid stay painted however worn the car is (Tyler, 2026-10-25: chips on the
roof did not read as a scrape; `?taxichips=classic` lets every painted voxel chip again). The cost is
that this camera mostly sees the car's top, so the chips read less at play zoom than they did. Wear is one value per corner, blended across the car: the struck corner reaches
0.3 at the first hit and 1 at empty, the other three follow on the square of that up to 0.6. Only the
taxi's yellow chips (the test is the vertex colour), so glass, chrome and the chequer are left
alone. The shell and both lids share the one wear uniform, so a lid swung up, the wreck and the crash
replay all wear the same chips. The patch is written twice, as GLSL and as nodes (`chipNodes`), because
WebGPURenderer never calls an `onBeforeCompile`: until 2026-12-26 it had only the GLSL, so on the
default renderer the taxi never chipped, which got reported as damage not coming back after a repair. The wear uniform starts at explicit zeros: `new Vector4()` is
(0, 0, 0, 1), which opens the tail-left corner fully worn until the first `setWear`, and the model
bench never calls one. Each chip had a primer ring at first — dark grey, which read as a
second chequer, then red oxide, which read as noise — and it came out: plain steel is the look.
The hit that wrecks the car never reaches `hit`, so `scuff` wears its
corner in full before the wreck takes the shell. A first cut laid the chips on as merged cell boxes;
it needed a copy on each lid and came out for the shader.

And one piece ahead of its tier: **rear-ending a car pops the bonnet**, however much HP is left. It is the
boot's mirror image, hinged at the foot of the windscreen, and it flaps on the same spring for the
rest of the run — first kick *up*, the catch letting go, where every later hit slams it. It belongs to
the kind of hit rather than to the running total, and it gives a rear-end something louder than a
swinging lamp when the first hit is the commonest one in Loco Mode.

Everything is sized for silhouette, because at play zoom the taxi is ~30px long and nothing finer
reads. It is all render-only; the lean and rattle are added to the group after the sim writes its
transform each frame, so nothing accumulates and nothing reaches the sim. The parts are built at boot
and hidden by a zero scale, so `markOccluder` and the ghost outline both see them.

The roof sign used to be knocked crooked and then sputter at low HP, and both came out: the tilt read
as the sign wobbling rather than as damage, and the flicker made the one lamp that says whether a rider
is aboard unreliable. There was also a crushed corner, and it came out too: the struck corner of the shell crushed in, down and
darkened by displacing the merged body's vertices. It looked wrong — a box with a corner sheared
off, which reads as a modelling fault rather than as a dent. The damage now says itself through
parts that come *off* the car, not through the car changing shape.

### The cars it hits wear it too

`game/cardamage.js` puts the same parts on any ambient car the taxi hits — the same lids on the same
spring, the same lamp on its wire, the same bumper dragging sparks, sized once in
`geometry/damage.js` for both bodies. What a hit does is read off where on the struck car it landed:

- the lid at that end flies open (the boot for a car rear-ended, the bonnet for one nosed into) and
  any lid already open slams;
- the lamp at that corner swings loose, its pods hanging with it;
- a second hit, or one closing at 15 u/s or more (a T-bone at boost cruise is ~21, a tailgate ~10.5),
  knocks the bumper off the most-hit end to hang by a corner and drag on the road.

It stays for as long as the car is on the map. **Only a charged hit marks a car** — a boosting one,
through `onBump`. Off-boost contact is the self-driving taxi's own junction grazes (one every ~100s
in the never-boosting harness), which cost the taxi nothing, so they cost the other car nothing
either. There is no smoke and no list: on the taxi those are its hit points, and a smoking car that
is not the taxi would muddy the one gauge the player reads. Trucks get lamps and a bumper but no lids
(the cab runs to the nose and the back is a box); the cruiser and the guests are drawn by their own
meshes and are left out.

**Cost.** The fleet's bumpers came out of the body geometry into a pair of instanced meshes of their
own (`bumperMesh`, `truckBumperMesh`), because a bar merged into the body cannot leave the end it hung
from — a car with one hanging would wear two. That is two draw calls and two matrix multiplies a car.
The lids, openings, housings and wires are four more instanced meshes over a fixed pool of eight
rigs, every unused instance at a zero scale (they stay visible so their shaders link at boot rather
than on the frame of the first hit); a pool full of dented cars gives up the one furthest from
the taxi. A car's loose bumper and lamp pods ride the fleet's own instances through `car.wear`, which
`writeAmbient` reads, so a rig is released by clearing that one field — when its car is wrecked or
leaves the map.

**Contact is resolved every frame and charged once.** For as long as the two bodies overlap, the
struck car is pushed out along the deepest circle pair's normal (`shoveCar`): the part along its own
lane goes into `s`, so a rear-ended car is bulldozed down the road in the sim; the rest goes into the
knock offset. A contact only costs HP when it *starts* — the two have to be apart for 0.35s
(`REHIT`) before touching again counts as a new hit. The first cut of this switched collisions off
instead (a grace period, and knocked cars skipped outright), and the taxi drove straight through a
car it had just tapped. `tools/lab.mjs` asserts the overlap never gets deeper than one frame of
travel at the overdrive top.

A truck is tested at its own length now — three circles out to `TRUCK_LEN` rather than a car's two,
which left 0.7 units of cab and of box at each end that nothing tested.

**The shove never leaves the lane model.** It is a render offset layered on like the weave and the
pull-over, while the sim holds the car at its lane coordinate. It has two phases. First a 0.45s
**slide** — world-space velocity and spin under drag, nobody at the wheel. Then the driver **steers
back**, paced by the road the car covers rather than by a clock: a stunned car sits askew where it
stopped until it pulls away, then turns its nose toward the lane (aiming 3.5 units ahead, at most
~34° off the lane, on a 3-unit turning circle), drives in along that heading, and straightens as it
arrives, with the front wheels showing the lock. The first cut eased the offset and the spin to zero
on a timer, independently, which translated the car sideways into its lane while it unwound on the
spot. The old stun (see below) snapped a car back onto the grid from wherever the drift left it, which
is the class of `releaseCar` site the CLAUDE.md trap about stop lines is warning about. This one has
no hand-back to get wrong: the queue behind a shunted car forms where the car nominally is, and it
pulls back into its own lane because it never left it.

**Why survivable bumps don't bring back the problem the stun was removed for.** That complaint was
the *asymmetry*: one car scrap, the other shrugging it off. Here the outcome is symmetric — a bump
leaves both cars on the road and a wreck destroys both — so the wreck still reads as the crash that
finally mattered rather than as a rule firing.

**`hp` is opt-in on the car.** A taxi with no `hp` keeps the old first-contact-is-the-wreck rule,
and that is on purpose: `tools/lab.mjs` and `tools/probe.mjs` measure Loco Mode by when it first
touches something, and every crash rate on this page is in that currency. `onImpact` still means
"the wreck"; bumps come out of `onBump`.

## The wreck

`sim/collisions.js` detects the impact, `main.js` stages it, `game/wreckage.js` leaves the two
cars lying in the road.

**Both cars are destroyed.** The one the taxi hits used to be *stunned*: kicked sideways under a
little drift-physics packet, spun out, then snapped back onto the lane grid and driven off. Two
cars meet at a combined ~30 u/s, one is scrap and the other shakes it off — the survivor made the
player's own wreck look like a rule firing rather than a crash. Both are now marked `crashed`,
which is the flag every loop in `traffic.js` already skipped for the taxi: out of the lane
bookkeeping, out of the physics, out of the render pass, permanently. The stun path is gone with
it, and so is `recoverFromStun`.

**Each car detonates where it stands.** One `blast.fire()` at the impact point and another at the
other car's centre. The two are only a couple of units apart, but that is enough to spread the
blast across both bodies instead of stacking it on the seam between them, and each call carries
that car's paint, so the shards come apart in two colours and what flies is visibly two cars.

**And then it all keeps going.** Both calls also carry the taxi's heading *and the speed it arrived
at* — as do the smoke collar and the two shells — so nothing in the wreck detonates out of a
stationary origin. `sim/collisions.js` reads that speed off the taxi one line before it zeroes it
and puts it on the impact event, because by the time the listener runs there is nothing left in the
world to recover it from. See [rendering.md](rendering.md#momentum) for what each piece keeps and
why they are not all given the same share.

**Two tyres per car get away.** They bounce out of the wreck and roll off down the street on the
taxi's heading, and they are the only recognisable piece of car in the whole effect — see
[rendering.md](rendering.md#the-tyres).

**And one collar of smoke around the pair**, at the point between them — `dust.wreckSmoke()`, the
same lit puffs a barricade throws, tinted grey and rung around the fire rather than trailed off the
back of a car. It is drawn under the fireball, so the fire keeps the middle, and it outlives it, so
the last thing on the road is smoke rather than orange. See
[rendering.md](rendering.md#the-smoke-collar).

It was four effects fired twice each plus a third wave on a `setTimeout`, and a **debris pool per
car** on top — a pool re-shot its own pieces on every call, so one shared pool would have snapped
the taxi's wreckage across to the other car's the instant the second burst fired. All of that is
one module now, and the pool-per-car problem is gone with it: nothing in `blast.js` is re-shot from
a stored position, so a second call cannot drag the first one's wreckage anywhere. See
[rendering.md](rendering.md#wreck--gameblastjs-gamewreckagejs).

**Both cars are left lying in the road.** They used to be taken away: the first version cut
outright (`taxiGroup.visible = false` on the impact frame, one frame before the fireball had grown
large enough to hide anything, so the eye read a car blinking out and then, separately, a bang) and
the second shrank and faded each shell into its own fireball over a third of a second. That second
one sells the bang and leaves nothing behind it — the run-end banner is held for 2.6 seconds and the
fire is out after one, so most of the beat was a close-up of empty tarmac with the question the
crash exists to pose, *what did I just hit*, already off screen. `wreckage.take()` slides each shell
out of the impact, crumples it, scorches it and stops. See
[rendering.md](rendering.md#the-wrecks-that-stay) for the crumple, the multiply that does the
scorching, and why neither can be a lerp toward grey.

They slide while still **moving** — `take()` takes a drift and a slew, on the same decaying curve
the rest of the wreck's momentum rides. This is where the momentum reads hardest, because a shell
is the only recognisable object in the picture: a fireball is an abstraction and can be forgiven for
standing still, a car cannot. The two are given deliberately different numbers — the taxi keeps less
for having hit something, the car it hit is shoved harder — and are slewed in opposite directions,
taken from which side of the taxi's line it was sitting on. Matched, the pair travels as a rigid
unit, which reads as a wreck being panned across rather than as one car hitting another.

**A hard enough wreck throws the driver out through the windscreen.** `game/ejection.js`. At a
closing speed of `EJECT_CLOSING` (18 u/s) or more — a T-bone or a head-on at boost cruise, a
full-boost rear-end into a stopped queue, anything in overdrive, but not rear-ending traffic going
the same way — a cabbie in a blue shirt and a dark cap (the riders' rig at 0.8 scale) squeezes out
through the hole in the windscreen, tumbles head over heels with arms windmilling and legs pedalling, bounces once
or twice with a puff and a thud, and slides to a sprawl down the road. Thrown slightly
away from the struck car's side so they do not land in its fireball. The end-of-beat camera frames
the point halfway between the wreck and the landing, so both stay in a portrait phone's shot.

**How hard the hit was decides how big the throw is.** The closing speed is mapped onto 0..1 from
`EJECT_CLOSING` (18) to `HARDEST` (34, about the top of what the game produces), and the height,
spin and distance all climb with it: launch speed up 5.5 → 14 (apex 2.6 → 5.4 units), spin 10 → 20
rad/s, and the figure comes to rest 9 → 18 units out, with the forward speed worked back from that
distance so a high throw does not overshoot the shot. Height and spin carry most of the difference
because they are what is on screen: the live beat and the replay's last cut show only the first ~0.7s
of the flight, so the landing is never seen. It used to grade distance only — `0.7 × closing`
clamped to 10..18 u/s at a fixed height and spin — which made the furthest throw 1.4× the shortest
and every hit from 25.7 up identical. `?ejectthrow=classic` brings that back.

**They come out of the cab, not out of thin air.** The figure starts in the driver's seat
(`TAXI_DRIVER_SEAT`, geometry/taxi.js) at 0.3 of full size, hidden by the shell, and over its first
`EMERGE` (0.15s of sim time, ~0.8s under the crash slow-mo) slides out to its arc while growing to
full size on an ease-out. It is solid throughout. Before this it appeared full size in the air
above the bonnet on the impact frame, and a 0.25s opacity fade on top of that still read as a pop:
a see-through figure already in mid-air that snapped solid. `?eject=classic` brings the fade back.

**It never lands in a building.** The throw follows the taxi's heading, so `fire()` walks the
ground track first and, if it meets a block, unbridged river or the edge of the map, scales every
horizontal speed down so the figure stops `CLEAR` short of it — the same tumble, shorter and
steeper. Like the shells it is a closed form of its age, and the replay scrubs it through `scrub`
rather than off the tape: the tumble turns a third of a revolution between 30Hz samples. The replay
jump cuts straight to the card, so a flight still going when the last shot ends lands unseen; there
used to be an `EJECT_TAIL` that handed back to the live wreck for 1.1s to watch it, dropped with the
rest of the real-time tail.

**The windscreen goes with them.** `game/windshield.js`. On the same frame, 44 flat shards of glass
spray out of the front of the cabin in a cone along the heading (a quarter of them just drop onto the
road in front), tumble and flash white in the air, skid to a stop and stay on the road glinting
slowly for the rest of the beat. One unlit `InstancedMesh`, no shadow, drawn at renderOrder 7 so the
spray reads *over* the fireball it flies out of. Same closed form as the driver and scrubbed by the
replay the same way; every horizontal speed is multiplied by the driver's `throwScale()`, so a throw
cut short by a building cuts its glass short too. Two more things sell the moment: a starburst
of added pale-blue light at the screen for 0.13s (drawn without a depth test, since the cab and the
smoke collar otherwise hide it; solid white read as a cutout pasted on the cab), and the taxi left with its screen broken — `damage.breakScreen()` in
geometry/taxi.js lays a milky pane over the cabin's front face and the front of its roof, with a
dark hole on the driver's side. The roof half is there because a taxi facing away from the camera
shows no front face at all. `damage.reset()` takes it off for the next run.

**The car the taxi hit loses its glass too,** on every wreck rather than only an ejection: a second
`createWindshield` (`struckGlass` in main.js, no flash) blows 44 shards out of its centre along the
taxi's heading at 0.6 of the spray's speed, the way its shell is shoved.

**A wrecked car's lamps go out.** A crashed car never reaches the render pass again, so whatever
brake level it last wrote would sit there for the rest of the run — and the frame this fires on is
exactly the one anything is hardest on the brakes. The ambient car's pods are collapsed to zero in
`wreckShell()`; so are the taxi's, which went unnoticed for as long as its shell disappeared inside
a third of a second and became the brightest thing in the close-up the moment it stopped.

The taxi has its own group to hand over, steered wheels and all. An ambient car is spread across two
`InstancedMesh`es — the body, plus one instance per steered front wheel — and neither has anywhere
to put a per-instance opacity, since `instanceColor` is RGB only. So `wreckShell()` copies the car
out into a standalone group (body plus both wheels at the lock the impact caught them at) sharing
one tinted material, and collapses **every** instance behind it to zero scale. Collapsing only the
body would leave two wheels parked on the road; `tools/probe.mjs` asserts all three. The copy is
what makes the wreck's paint writable at all: `instanceColor` is RGB and shared with every other
car in the mesh, so there is nowhere on an instance to put the scorch — or, in the fade this
replaced, an opacity.

### The replay

`game/replay.js`. A wreck no longer goes straight from the live beat to the retry card. After
`REPLAY_LEAD` (1.55s) of the slow-mo pull-in, the frame cuts to the moment of impact three more
times, about a second each, from three angles picked from all the way round it (below), the last
the tightest. Cut, crash, cut, crash, cut, crash, card. Each shot opens 0.3s of sim before the
hit and plays at 0.8× into it and 0.5× through the blast, with a white flash on each cut and the
crash sound under each one. The last shot eases further, to 0.25× over a longer ramp (`slow` and
`ramp` in `SHOTS`), so the final hit plays in real slow motion and runs 0.7s of sim past it (the first two stop at
0.3), about a second longer on screen than the others, then holds its final frame for 0.4s
of wall clock (`hold`) so the last word lands before the card — about 5.7s for all
three. The card then comes up on that frame: a jump cut, with no hand back to the live wreck in
between. There is no letterbox or REPLAY tag: the
first version had both, played the whole approach in slow motion over two longer angles, and ran
~7s from crash to card. Any tap or key skips straight to the card. A bust and a timeout keep the
old hold, as does shot mode.

**It is a recording, not a re-run.** Nothing in the sim can be stepped backwards, and re-firing the
blast for the camera would have been a *different* explosion. So `createTape` samples, at 30Hz of sim
time, every dynamic `InstancedMesh` in the scene plus every node under `traffic.drawnRoots` — the
taxi's group and every group a car has worn in place of its instance (the cruisers, the racer, the
fire engine), and the two [exhaust plumes](rendering.md#the-tailpipe-plume--gamelocoflamejs). That one rule picks up far more than the two cars: the traffic, its lamp pods, and every particle pool the
wreck is drawn with — `blast.js`, `dust.js`, `sparks.js`, `flames.js` are all instanced, `aAlpha`
included — so what the replay shows is what the player saw. A sample is ~150KB and the ring holds
3.2s of it. Playback interpolates between samples, with one exception: an instance that moved more
than `SNAP_DIST` between two of them was *reused* (a pool slot handed to a new particle, a car
recycled at the edge) and snaps rather than flying across the map. `tools/check.mjs` plays a tape
back to assert both, and that the live frame comes back exactly.

**The world is frozen while it plays.** main.js skips the whole update block, as it does for a
pause, and the tape draws the frame. Boats, pedestrians, skid marks and the sky are not recorded and
stand where the live beat left them. The wreck shells are scrubbed alongside with `wreckage.seek()`,
which is free because they were already a closed form of their age; the struck car's shell is
hidden before the impact (`hideBefore`), because until then that car was an instance on the tape.

**A car drawn by its own group is taped because it was dressed, not because it was listed.** A
group of ordinary meshes looks like scenery from the outside, so the tape has to be told which
groups are vehicles. It used to be told by a list in main.js, and every skinned vehicle added after
the list was written was missing from it: on the impact frame `wreckShell` hides the live group and
the shell only exists from t0, so the struck car was absent from the approach of every cut and
popped in with its own fireball — the cruiser first, then the racer and the fire engine. Now the
only way to put a group in a car's place is `traffic.wearSkin(car, draw, root)`, which adds `root`
to the live `drawnRoots` Set the tape reads on every sample; a skin assigned by hand is counted
(`unrootedSkins`), and `tools/wreckreplay.mjs` crashes into every kind of vehicle and fails if any
of them is missing from a frame across the hit.

**The live beat is also the recording of the aftermath.** The longest shot plays `REPLAY_POST`
(0.45s of sim) past the hit, and the only frames after the hit are the ones the live beat recorded.
Under the slow-mo ramp 1.2s of wall clock is ~0.49s of sim, which is the floor on `REPLAY_LEAD`.

**The angles are picked, not fixed: far apart, and each with a view of the wreck.** `pickYaws` scores
every 15° round the crash, skipping any within 30° of looking straight down a street
(`MIN_OFF_GRID`: square to the grid the city flattens into a plan, each building showing one face).
A direction scores for what it can see: the impact and two points back along the approach, each a
car-sized patch of five samples, marched along the swung view through the same height field the
fare board's corner test uses (`game/sightline.js`) — buildings, the depot, and the park trees,
whose crowns otherwise hid half a taxi off a perfect score. It loses up to `SKY_COST` for open sky
in frame (`skyInFrame`): a crash on the coast shot with the sea above or below it shows bare sky
where the island stops. Then every ordering of three directions at least `MIN_SEPARATION` (60°)
apart is tried and the best total wins, the last cut counted 1.5×. A little `JITTER` breaks
near-ties, so two crashes on one corner don't always cut the same way. The whole circle is fair
game because the city holds up from every side: buildings have backs and roofs have their plant —
a build that shot every cut from behind the city showed it. See
[rendering.md](rendering.md#camera) for what the yaw does to everything built for one view.

## Roadworks: a street closed at both ends

`src/game/roadwork.js` and `src/geometry/roadworks.js`. Once per run, about a minute in, a side
street is closed off: a pair of striped trestles across each end (one per lane, each a few degrees
off square, thrown separately when hit), two rows of cones, a hole with a small
single-plank sawhorse barricade at either end of it, a few low piles of broken road in the lanes,
and two workers standing over it. Ambient traffic routes around it. **The player's taxi is sent
through it**, so the closed street is the emptiest road in the city, and the taxi **barrels
through it on the road**: it smashes the trestle at the mouth, bounces over the rubble, knocks the
cones and the sawhorses flying and smashes the trestle at the far end on its way out. Smashing the
first is the **Stuntman** combo ([gameplay.md](gameplay.md#the-combo-meter)): a step on the meter
and a sixth of the Loco tank back, once per street (the far trestle shakes and crashes but pays
nothing more).

There is no ramp (2026-11-04, Tyler: "cut the ramps now that we have a bunch of other ways, like
the bridge and the drawbridge you can jump off of"). The far trestle is tested where the taxi's
**nose** meets it, `CAR_LEN / 2` short of its line, because the line itself is past the hold line
and the taxi's own position never reaches it. The bounce is render-only, on the same `jolt` /
`joltPitch` / `joltRoll` fields game/flatbed.js shakes its truck with (`DEBRIS_*` in
roadwork.js): a damped bounce whose height is `|sin|`, so the car is thrown up off a pile and never
sunk into the road, and it is written back to exactly zero when it ends. Each pile bounces the taxi
once; the sawhorses give a smaller one and the trestles a bigger one with no `bump` sound under
their crash. Rubble goes in the stretches the trestles and the hole leave free (`RUBBLE_CLEAR`),
one pile per lane in each.

The sawhorses share the cones' closed-form flight in `updatePool`, at two-thirds the throw
(`HORSE_POWER`) and with a knock radius that reaches the ends of the plank. The hole is laid out in
the road's frame (`pitParts`) so the two sawhorses can be measured off its real length, and it is
pulled in to 0.8 of its old offset so a sawhorse's end never touches a cone row.

`?roadworks=classic` brings back the zone as it was: one full-width trestle at each end, a plywood ramp against the entry trestle that
hops the taxi over the works (the sections on the ramp and the suspension below describe that hop,
which the Loco arch jump and the drawbridge still use), and a heap of dug-up spoil beside the hole
in place of the sawhorses and the rubble. The ramp went because the bridges and the drawbridge
already give the player jumps, and the hop carried the taxi clean over the street's own contents —
the cones, the hole and the far trestle were things it flew over rather than hit.

### The closure is soft, and that is not a shortcut

There was already a way to close a road: `grid.js`'s `setClosedSegments`, which a park district
uses. It is read **once, at bake time**, by `roadNetFromGrid` — it deletes the edge, merges the two
blocks it separated into one face, and re-derives every signal phase around the junctions at either
end. Re-baking mid-run would leave every `car.lane` and `car.turn` in the `cars` array pointing
into a graph that no longer exists, and `ground.js` is one merged mesh built at startup with no
road in it to remove.

So the network is untouched and two **lane ids** are handed to `setClosedLanes`. They are read in
exactly one place — the weighted dice at the single turn-decision site — where they zero a turn's
weight:

> **`setClosedLanes` is keyed by source.** It was one set with one owner and this module replaced
> it wholesale, which is correct exactly while nothing else holds a closure. The drawbridge
> ([river.md](river.md#the-three-closure-sets)) is the something else: it shuts its two lanes for a
> dozen seconds at a time, and a zone standing up or packing away in that window would have
> reopened the span under it.
>
> Note that this set and the drawbridge's are the *same* mechanism saying different things about
> the taxi. A roadworks closure is soft on purpose — ambient traffic is kept out and the taxi is
> tempted in, and the asymmetry is the whole vignette. A raised leaf is hard for everybody, which
> is `setBlockedLanes` in route.js rather than a weight: a weight, however large, is still a number
> Dijkstra will pay if it has to.


```js
return { turn, w: closedLanes.has(turn.outLane) ? 0 : w };
```

**A weight rather than a filter, and the zero is load-bearing in both directions.** With any open
exit present `total` is positive, `roll` is strictly greater than zero, and a zero-weight option
can never win the walk — it reads as a hard ban. With *every* exit closed `total` is zero, `roll`
is zero, and the first iteration's `roll -= 0` satisfies `roll <= 0`: the car takes `options[0]`
and drives on. A filter would empty the list instead, and a car with no legal exit holds at the
line **forever**, with its whole lane queued behind it. Placement already refuses any segment that
would strand an approach — see below — so the degenerate branch should never run; it exists so that
a bug in the placement rules is a car driving through a barricade rather than a wedged city.

Two smaller consequences in the same file: right-on-red is refused into a closed lane, and
`setCarCount`'s spawn filter will not mint a car inside one.

### Getting the player there

The same two lane ids go to `route.js` as well, via `setRoadworkLanes`, and say the opposite thing:
to ambient traffic these turns are **forbidden**, to the taxi's router they are **cheap**. That
asymmetry is the whole vignette — the city empties the street and the fare sends the player down it.

**Cheap for the taxi only.** Every other routed car — the patrol cruiser, the robbery's cops, the
arrest car, the fire engine — plans with `serviceLaneCost`, which prices a roadworks lane at
Infinity. The discount used to be the shared default, so the closed street was the cheapest road
in the city to the police as well and the patrol drove through the trestles on purpose. A route
planned before the zone stood up is caught at the line by `refusesLane` in `sim/traffic.js`, the
same commit-point refusal the drawbridge uses: the route is dropped, the car rolls an exit, and
its owner re-plans. `tools/probe.mjs` pins both halves.

This was not the first build. Originally the taxi genuinely had never heard of the closure, on the
theory that stumbling into it was the discovery. Measured, that theory was wrong: **the player
cannot steer.** They tap a rider and the taxi routes itself, so "go and look at the roadworks" is
not a thing they are able to choose, and the zone was found in 33% of runs — mostly scenery, built
in full and rarely seen.

Two mechanisms fix it, and `tools/roadwork-pull.mjs` shows that neither is enough alone:

| | no drop-off aim | drop-off aimed |
|---|---|---|
| **no discount** | 33% | 50% |
| **`roadwork` 0.45** | 67% | 96% |

- **`EDGE_COST.roadwork = 0.45`** prices a closed lane well under an ordinary side street. Scale
  matters and is easy to get wrong: costs are ~1.0 per block, so a weight of `w` only wins a detour
  worth less than `1 - w` blocks. Anything near the ring's 0.90 is a pure tie-break, which is why
  the first attempt at this changed almost nothing. 0.45 buys about half a block. Below it nothing
  improves — 0.20 measures identically — so 0.45 is the knee.
- **`fares.aimNextDropoff`** gives exactly one fare a destination at a junction the closed street
  runs into, so there is a trip heading that way for the discount to pull. Only the *destination*
  moves; the pickup, the clock and the price are drawn as always, so the economy is untouched.

The player is still not being steered. What moved is where a rider wants to go and what the roads
cost — the same two things that decide every other route in the game.

**What this does to fare clocks is smaller than it looks.** A fare's budget comes from
`chainSeconds`, which does now plan over the discounted weights — but `estimateSeconds` prices a
route by `route.length * SEC_PER_BLOCK + turns * SEC_PER_TURN`, in blocks and turns, never in lane
cost. So the discount cannot make a given route cheaper to the clock; it can only change *which*
route is picked, and only by the length difference between the two. `probe.mjs` bounds that at one
leg either way, and across a sweep the mean planned route moves 4.23 → 4.17 legs — slightly
shorter, because a cheap lane straightens as many trips as it bends.

The player is left with a little more slack than the clock knows about, which is the right
direction to be wrong in: the closed street really is quicker to drive than the estimate assumes,
since there is nothing on it to queue behind.

### Which street

Placement (`roadwork.js`) refuses a segment unless all of:

- it is a **side** street — closing an arterial fights the 64% green share and the platoon offsets
  the city is timed around, and the ring is the road everything else escapes onto;
- every approach at both end junctions keeps at least one open onward lane. This is asked exactly,
  by walking `lane.onward`, rather than by a corner heuristic: what strands a car is not the shape
  of the junction but a single inbound lane whose every exit is closed, and U-turns are illegal;
- both lanes are empty of ambient traffic right now, so nothing appears on top of a car;
- no rider is waiting at either end — a pickup inside a construction site reads as a bug even
  though nothing about it breaks;
- its lanes are long enough to land the ramp's stunt in — `BARRIER_S + HOP_LEN + STOP_SETBACK` =
  11.0 units. A side street between two ordinary junctions is 12 units of lane and the chain lands
  1.0 clear of the hold line; one with an **arterial** at either end is 10.67, because the extra
  third of the arterial's width comes out of both its neighbours' lanes, and the same chain lands
  0.33 *past* the line the taxi picks its next turn at. That is 22 of the 56 side lanes on a
  default city. Behaviour is a little better than the arithmetic — the hop fires off the taxi's
  nose, about half a car length before `BARRIER_S`, so a measured overdrive run lands at 7.13
  against a line at 7.27 — but 0.14 of slack is one frame at 22 u/s. `BARRIER_S` and `HOP_LEN`
  were measured on a 12-unit lane and nothing re-measured them when the arterials were widened;
  skipping the short lanes keeps the stunt exactly as it is on every site it can appear at;
- it is at least 45 units from the taxi, the same number and the same honest caveat as
  `SPAWN_CLEARANCE`: on a desktop the whole city is in frame at once, so this cannot pretend to be
  off-camera. A segment currently outside the frustum is *preferred* where one exists.

The zone then **rises out of the road** over 1.1s rather than appearing on it. The slab is opaque
and drawn first, so the part still below y = 0 fails the depth test — which is what makes the rise
free, and what covers the desktop case where nothing can be set up off-screen.

### Everything is placed off a lane, and a lane is not the middle of the road

Two frames put the zone down, and both start from a *lane*: `laneFrame` for the two barricades and
their ramps, `roadPoint` for the cones, the spoil heap, the trench and the workers. A lane centre is
`LANE` off the road's own centreline, so both have to take that offset back out — and the direction
they take it out in is the whole of this section.

`laneFrame`'s basis is `makeBasis(across, up, forward)` with **+Z forward**, and it has to stay
right-handed or every stripe on the barricade mirrors and the ramp lands on the wrong side. With +Y
up and +Z forward there is exactly one axis left for +X, and it is the driver's **left**. There is no
arrangement of this frame in which +X is their right. Traffic here drives on the right, so the road
centreline is a lane to the left of a lane centre: local X = **`+LANE`**, and `roadPoint`'s offset is
`side + LANE`.

Reading that axis as "right" and writing `-LANE` does not nudge the zone, it moves it `2 · LANE` — a
whole road's half-width. Both frames had it, both in the same direction, so the site stayed
internally consistent and simply sat four units off the middle of the street: one row of cones on the
pavement, one end of each trestle past the far kerb. On 24 of the 25 blocks that reads as a wide site
and nothing more. On the street along the **riverbank**, whose far kerb is the channel, it reads as a
construction site standing on the water, which is how it was eventually reported.

`tools/probe.mjs` now walks every vertex the zone draws — not just the cones — against the road
centreline it is supposed to be centred on, and separately stages zones on riverbank streets across
eight cities to assert none of it ends up in the channel. The cone check that existed before this
missed it because it derived the centreline with the *same* flipped sign, and so measured from the
line the bug had put everything on.

### The ramp

`HOP_LEN`, `launchHop` and the arc live in `traffic.js`, next to `locoWheelie` and for the same
reason. The hop is **rendered only**: `car.s`, `car.lane`, the turn decision, following distance
and the collision test all carry on as if the car were on the tarmac, which is what stops a stunt
being able to break the sim.

**Paced by `car.travelled`, not by a clock** — the same lesson the Loco weave and the front-wheel
ease both record. A half-second hop covers 4.25 units at cruise and 11.5 in overdrive, and 11.5 is
nearly a whole 12-unit lane: the taxi would still be in the air at `holdS`, where it picks its next
turn. A fixed **5.5 units** of road lands in the same place at any speed, and freezes if the car
stops. `tools/probe.mjs` drives the same barricade at cruise and at 22 u/s and asserts both arcs
measure `HOP_LEN` and both peak at the same height.

**Height is not part of that chain.** What has to land before the hold line is the *span*; the apex
costs nothing. `HOP_HEIGHT` is 2.75 — most of a car length, about 21px at play zoom — against the
1.55 it started at, which at a 3/4 camera was a lift rather than a jump: the taxi's shadow never
separated from it far enough to say the wheels had left the road, and the shadow gap is what sells
it. `HOP_PITCH` went 0.26 → 0.34 with it.

**Touchdown hands off to a bounce**, and that one is paced by a **clock**, which is not an
inconsistency with the paragraph above. The arc is distance-paced because *where it ends* is the
whole constraint. A bounce ends wherever it likes — nothing downstream reads it, it moves the
rendered group and nothing else — and what it models is a spring settling, which happens in
seconds. Paced over 3.4 units instead it ran 0.4s at cruise and 0.15s in overdrive: nine frames for
two rebounds, somewhere between a flicker and nothing.

### The suspension

The bounce is **four things on one 0.70s envelope**, `exp(−2.2u)`, and they are four rather than one
because a car on springs does four things at once:

| | | |
|---|---|---|
| **Squat** | `landingBounce`, first half period | the body compresses 0.28 into the road, and *then* comes up |
| **Rebound** | `landingBounce`, three cycles | 0.46 → 0.22 → 0.11, each about half the last |
| **Pitch** | `pitchV -= 1.7`, one frame | the nose dives 7.0° and the spring rocks it back out |
| **Roll** | `landingRoll`, two cycles | the body rocks 2.2° side to side on a beat of its own |

`landingBounce(t)` is `−sin` rather than `|sin|`, which is the whole of what the squat costs: the
first half period is negative, so the body meets the road and **compresses** before it rises.
Under `|sin|` and a linear decay — what it was, for as long as the only ramp in the game was a
barricade — the car touched down and immediately rose off it, which is a ball bouncing rather than a
car landing. The two amplitudes are deliberately different (0.80 up, 0.34 down): a rebound is
limited by nothing, a compression by the suspension running out of travel.

The squat is spent against the `lift` term (search "Roll and pitch both pivot") that keeps a pitched
body's low edge out of the tarmac — that is up at 0.15 while the nose is down, so **0.34 of squat
renders as 0.17 of car actually below the road**, about 1.3px. Raising the constant to buy the
cancellation back is the wrong knob: the two are in antiphase for three frames only, and what the
rest of the curve would get is a car with its wheels buried.

The pitch half is an **impulse into the spring the frame loop already runs** (ζ ≈ 0.4, search
"Rocking") rather than a second hand-animated curve, which is what lets a landing taken under the
brake come out as one motion instead of two fighting over the same axis. The roll is a fixed sign —
a landing is symmetric, so the direction is arbitrary, and picking one keeps it out of the run's rng
streams where a new draw reshuffles every generator downstream. Its **two** cycles against the
vertical's **three** is what stops the two reading as one animation; in lockstep the body looks
stamped rather than sprung.

> The window went 0.42s and two rebounds → 0.70s and three when the arched bridges started launching
> a boosting taxi. A barricade hop is one beat in a street full of other things happening; a bridge
> jump is the whole shot — a car in the air over a river with nothing else in frame — and it landed
> on a curve that was spent in a quarter of a second.
>
> An earlier version decayed on a *squared* falloff, which sounds like the same shape and is not:
> the first hump peaks a quarter of the way in, where a squared decay has already taken 44% off it,
> so the visible rebound was 0.22 units against the 0.4 the constant claimed.

`car.bounceT` is a **separate field from `car.hopFrom`** on purpose. Everything that asks "is the
taxi airborne" — the roadworks pack-up, the probe's arc assertions — is asking about the *arc*, and
a bounce that answered yes would move all of them. `landingBounce` and `landingRoll` are exported so
the probe can assert the curves directly: measured off the rendered taxi it would be measuring the
speed bob and the pitch lift too, and in overdrive those are three times their size.

### Touchdown, published

`traffic.onTaxiLand(cb)` fires on the frame the arc ends, with `{ x, z, yaw, v, deck }`. The taxi is
launched off two different things — a barricade and the crest of an arched bridge — and both land
the same way, so the camera shake, the dust and the sparks belong to the **landing** rather than to
whichever ramp caused it.

It has to be pushed rather than polled. `hopFrom` is cleared on touchdown, so a module ticked after
the traffic model can only see the event by holding the previous frame's value — which is what
`game/roadwork.js` used to do, and there is no roadworks site on a bridge to be doing it.

`deck` is the height of the surface it came down on: 0 on a road, and part-way up `ARCH_RISE` on a
span. Everything the landing throws is placed against it — dust puffed at road level under a car
that came down on a bridge hangs in the channel a metre below it, over open water, with the arch it
came off in between. `main.js` scales all three effects on a `hit` fraction that is 0 at cruise and
1 at `boostCruise()`, so the same landing reads at both ends: a barricade can be taken at walking
pace, a bridge only ever at overdrive.

Three constants have to keep closing here, and they are easy to move one at a time:

```
launch at BARRIER_S 2.1  →  land at 2.1 + HOP_LEN 5.5 = 7.6  →  holdS at 12 - STOP_SETBACK = 8.6
```

`HOP_LEN` came down from 6.0 when `BARRIER_S` went out from 1.7 to get the ramp's toe clear of the
junction box: 2.1 + 6.0 = 8.1 left half a unit before the line where the taxi picks its next turn.
The probe asserts the **margin**, not just that the taxi landed in time, so moving any one of the
three fails loudly rather than on whichever run happens to be fastest.

The barricade test is a **crossing** — `lastS < barrier.s <= s` on the same lane — not
`s >= barrier.s`, which is true for the whole rest of the lane and would launch a taxi that was
already past the line when the zone finished rising.

> **Known, and not yet fixed:** each barricade is bound to *its own* lane id, but both trestles
> span the full road. A taxi entering at one end smashes the barricade on the lane it is driving
> and then passes straight through the one at the far end, which belongs to the opposite lane —
> `1 of 2` on a full pass. Binding a barricade to a position along the *segment* rather than along
> one lane would fix it, at the cost of two launches per pass, which is a feel change rather than a
> bug fix and has not been made.

### Packing up

Once the taxi is **through** — off the closed lanes and back on the ground, not merely having
smashed something — **and the crew has gone**, the zone waits `LEAVE_DWELL` for the trestle to
finish cartwheeling and the cones and splinters to settle, then fades out and sinks back under the
road over `FADE_OUT`. The sink is the mirror of the arrival and works for the same reason: the slab
is opaque and drawn first, so whatever has gone below y = 0 fails the depth test for free.

The trigger is deliberately "off the closed lanes", not "has smashed": the taxi hits the barricade
at the *mouth* of the street and still has the whole block to drive, so fading from the smash would
dissolve the site around a car that is still inside it.

The **crew clause is the other half of the same lesson, and it only ever failed at speed.** The
zone's fade starts when the taxi is clear of the street, and in overdrive that is half a second
after the smash — while the two workers are still mid-sprint. The old rule started the site fading
at about t = 1.35s against a run that ends at 1.15s and a worker fade that ends at 1.65s, so they
spent the back half of the sprint dissolving: they read as *vanishing instead of escaping*. The
zone now waits for `workersGone()`, which sequences the beats rather than fixing the durations —
run, hold, fade, and only then the site. `probe.mjs` asserts the ordering, not the numbers, so the
constants stay free to move.

**The half of the teardown that is not cosmetic is giving the street back.** Both lane sets are
cleared — `setClosedLanes` and `setRoadworkLanes` — because a closure left behind after the
barricades have gone is invisible from every other angle: ambient traffic would avoid a road with
nothing on it for the rest of the run, and the router would keep taking a shortcut down it. There
is an assertion for exactly this, since nothing on screen would ever show it.

Workers all run the moment a barricade goes, rather than only those within `FLEE_R`. The proximity
rule is right for a taxi merely driving down the street and wrong once something is in the air — a
worker calmly holding a shovel eight units from a cartwheeling trestle reads as a figure that has
not been told what scene it is in. They reach the kerb, turn to look back, hold that pose for
`WORKER_HOLD` and only then fade — a figure that starts dissolving the instant they stop never
reads as having got there. Their alpha multiplies into the zone's rather than being overwritten
by it.

## The flatbed that sheds its load

`src/game/flatbed.js` and `src/geometry/crate.js`. One ambient truck carries an open deck stacked
with eight timber crates. 35–75 seconds into the run it starts going over bumps: it jolts, the load
hops a beat behind the chassis, and every 16–28 units of road (`DROP_SPACING`, one and a half to
two and a half blocks) one of those jolts shakes a crate loose. It slides off the back, tumbles
into the road, skids and lies there for 22 seconds before sinking away. The spacing is by distance
rather than a chance per jolt: that first version shed a crate every two seconds or so and heaped
the whole load inside a block and a half. Spread down a street or two, the taxi meets them one at a
time. Anything that drives into one
smashes it into a spray of splinters — the taxi with a small shake and a crunch, ambient cars
quietly. **It costs the taxi nothing.** The crates are not in `sim/collisions.js` and the module
never calls into it.

### It is a real truck with its box taken off

**It wears no ghost outline.** `game/carghosts.js` traces a truck as one hull over cab *and* box,
and hides the rim wherever the vehicle's own masks stamp it — so with the box collapsed, the box
half of the rim had nothing hiding it and drew in the open, round the crates, all the time. The
flatbed is skipped in the scan rather than given a cab-only pool of its own for one vehicle; the
cost is that it is the one truck with no outline when it is behind a tower.

Rather than a second vehicle kept in step with a first, `flatbed.js` *claims* an existing ambient
truck and sets `car.flatbed`, which is the one thing `writeAmbient` reads to collapse that
instance's cargo box to `ZERO_MATRIX`. The deck and the load are drawn off the same instance
matrix (`truckMesh.getMatrixAt`), so the flatbed queues, signals, turns and pitches exactly as the
truck it was. `TRUCK_BOX_LEN`, `TRUCK_BOX_X` and `TRUCK_CHASSIS_TOP` are exported from traffic.js
so the deck lands in the box's footprint rather than guessing it. A wreck shell leaves the box out
for a flatbed, for the same reason.

The truck is claimed at the start of the run and only the *shedding* is scheduled, so it drives
round loaded for a while first. **Which needs a truck to exist**: at `TRUCK_CHANCE` a 12-vehicle
opener had none in 2 of 6 sampled runs, and the vignette then waited on the density ramp to roll one
— minutes, or never. `createTraffic` takes a `minTrucks` now (main.js passes 1), promoted from the
back of the draw rather than rolled again so the stream stays byte-for-byte what it was; it is only
honoured when `truckChance > 0`, because that is what makes `spawnCars` leave a truck-sized gap
round every car.

### The bumps are not in the road

`car.jolt`, `car.joltRoll` and `car.joltPitch` are added into the ambient pose and nowhere else —
render-only, like the ramp's hop and the bridge arch, so a pothole cannot move a car's `s`, its
following distance or its signal decision. The front wheels are composed through the body matrix,
so they leave the road with it, which is what makes it read as a wheel going over something.

### Where it sheds, and where it doesn't

Only while the truck is moving, in frame, within 55 units of the taxi — and **never between the
river banks, bank roads included** (`RIVER_MARGIN`). A fixed span arches 1.1 above the road and a
crate would rest half inside it; the drawbridge is flat but lifts, and would leave a crate hanging
where the road had been; and a bank road's far kerb is the channel wall. Lateral scatter is 0.9 so a
crate thrown sideways cannot land half on a kerb.

The load comes off in an order: top pair first, then the bottom row tail-first. A crate slides back
along the deck in the truck's frame until its centre passes whatever holds it up, then is handed to
world space with the truck's velocity less its own slide — so at truck cruise it lands a little
behind the truck and the truck drives on. `tools/probe.mjs` asserts the stack fits inside the side
rails with the hand-loaded yaw included (at `CRATE = 0.9` it did not), that nothing slides through a
crate still loaded, that every landing is behind the truck's tail (nearest measured −4.0 against a
tail at −2.8), and that the jolt returns to exactly zero.

Each crate stands on its base — the battens ring the top and bottom, not the two ends, which read
as a crate on its side — and gets its own look from `crateLook` (geometry/crate.js): one of four
wood tints through `instanceColor`, and a random quarter turn that a stencilled mark on one face
makes visible. Both are drawn once at construction, so a crate keeps its look off the back and
onto the road. The box-truck spill below draws one per pool slot the same way. The loading yaw
cannot grow past `LOAD_YAW`: the rails and the gap between the pair leave 0.04 either side.

`?flatbed=soon` starts the shedding three seconds in and lifts the range gate, for looking at it.

### Ram it and the load comes off

When the taxi hits the flatbed (`collisions.onBump` with `taxiStruck`), crates come straight off
the deck: as many as the same closing speed would pour out of a box truck (`boxesFor`: one at a
nudge, three for a rear-end at Loco cruise, the whole load in the overdrive band), and the hit that
wrecks it (`onImpact`, or a Big Air crush) throws everything still aboard. `flatbed.knockOff` takes
them in shedding order, top pair first and then the bottom row tail-first, so a top crate is never
left standing on nothing; it answers each one's world matrix where it stood and its wood, and the
chassis jolts as a bump does. game/boxspill.js `fling` then throws them through the same `send` its
door boxes leave by, so they bounce, skid, rest, sink and get punted exactly as a box truck's load
does — bridges included, which the flatbed's own closed-form crates cannot do. The differences are
two numbers: an open deck has no door to pour through, so the kick back is under half
(`DECK_KICK`, or eight crates going back at the doors' 2.4–4.2 sail the front ones through the rear
ones) and the pop is higher and grows with the hit (`DECK_POP_VY` + `DECK_POP_PER_UNIT`), which is
what reads as bucked off rather than slid off. A crate a ram took is `gone`, and the shedding skips
past it, or a later bump would put it back on the deck to fall off a second time. Still scenery:
no HP, nothing in `sim/collisions.js`.

## The parked ramp trucks

`src/game/ramptruck.js`, `src/geometry/ramptruck.js`, and the ramp half of `sim/traffic.js` and
`game/freedrive.js`. The flatbed's cab and chassis with a dull steel tread plate bed 2.7 wide
(the cab is 2.0) and slanted yellow and black warning paint across its base, parked at the kerb with the bed tilted down to the road like a tow truck's and three cones dropped behind it, one on its side (Tyler, 2026-12-27:
"traffic sort of goes around it in the lane. But of course, you being a taxi, you just drive straight up and launch off
the ramp"). `?ramptruck=classic` has none.

It was a car carrier first, then a box truck with a ply ramp up its back. Tyler, 2026-12-28: "the
existing flatbed truck. But make the bed tilted like a ramp (like a flat bed tow truck)". The bed is
6.5 units long against the 3.5 of the one in traffic, which would need 40 degrees to clear the chassis.

**One a city, in the same place all run**, off the city seed, so it can be learned and planned for
(two until Tyler, 2026-12-29: "Just one pls").
`planRampTrucks` wants an ordinary two-way street (not a bridge) of 13 units or more, a built or
park block beside it (landmarks have driveways and queues), the whole truck in the camera's sight,
and a straight exit onto a street long enough to come down in. It never stands at the drawbridge's own corners, where the barrier arms
stand and the bridge is already the jump. The
ring road is used only when the inside of the city has no room. It always faces up-screen (-X or
-Z): the bed climbs at 27 degrees and the camera looks down at 33, so from the front there is only a
sliver of it.

**It stands half on the pavement** (Tyler, 2026-12-30: "halfway on the sidewalk"): centred on the kerb line,
leaning by the kerb's height (`RIG_ROLL`), with the cones on the road side. The lamp it would stand on is
taken out, street props and hydrants keep off it, and the taxi leans with the bed as it climbs.

**Traffic goes round without changing lanes.** No lane is closed and no light changes. `setParkedRigs`
tells the traffic model where they are and `skirtAt` moves the *drawn* car up to `SKIRT` = 1.5
toward the centreline and back, less for a truck half off the road (`RIG_SKIRT` 0.4); the car's place in its queue never changes. The closest any
passes is 0.45. Systems that stop things at the kerb
(bag piles, the fire, roadworks, street props, the race's start line) skip the lane (`isRigLane`).

**The taxi goes up it.** Free driving only: within 14 units and lined up, the collider lets go of
the truck (`open` on its capsule, or the corner sidestep walks the taxi round it), the stick
centres it on the bed, and it climbs. A push down its street from a side street
or the ring road is one for the ramp: the corner pilot turns onto the bed as if the truck were not there
(`RAMP_ASK`), where it used to steer round it (Tyler, 2026-12-30). A push too late for the turn to fit still
goes past. At the top of the bed `launchRamp` flies `planRampAir` over
the cab: a projectile fitted to come down past the junction in the taxi's own lane, 9 to 13.5 up over 9.5 to 45 u/s, then the ordinary Big Air
landing, combo and roll. At a walking pace, or steered out by the centreline, it is a parked truck.
In `?steer=classic` the taxi goes round it like everybody else.

**An amber beacon flashes on the cab roof, all the time** (Tyler, 2026-12-29: "a nice signal that it's stationary +
call to action for players"). It is the garbage truck's, 1.5 times the size, at the same five changes a second
(`beaconLamp` and `beaconLit` in `geometry/garbage.js`), and it glows.

**The cones** are knocked flying by the taxi and are standing again once it is 70 units off.

`tools/ramptruck.mjs` (in `npm run check`; `--table` for the flights) holds all of the above: 60
cities of placements, the traffic clearance, and the jump at nine speeds and four angles.

## A rammed box truck spills its load

`src/game/boxspill.js` and `src/geometry/truckdoors.js`. When the taxi hits a box truck
(`collisions.onBump` with `taxiStruck`), its rear doors burst open and crates pour out of the back,
a few hundredths of a second apart so it reads as a pour rather than a pop. How many is
`boxesFor(closing)`, off the same closing speed the damage is priced with: one at a nudge, three for
a rear-end at Loco cruise, six at `EJECT_CLOSING`'s 18, eight (the cap) in the overdrive band. Each
truck carries `TRUCK_LOAD` = 10, so a second hit takes what the first left, and the hit that wrecks
it (`collisions.onImpact`) throws out the rest. Only when the taxi did the hitting: a truck that
runs into the taxi has nothing to throw out of its back doors.

**Scenery, not an obstacle.** The crates are not in `sim/collisions.js`: they cost no HP and hold up
no traffic. Anything that drives into one (the taxi included) *punts* it on down the road off its
bumper, because a car ghosting through a crate it just knocked loose is the one thing a prop in
the road must never do. They lie in the road for six seconds and then sink through it; on a
bridge, a second and a half, because the drawbridge can lift out from under one. Over the river
nothing is thrown sideways, since a bridge is a lane wide between its railings.

The crate is the flatbed's (`geometry/crate.js`), for the flatbed's reason: a kraft box in the road
reads as a courier parcel to collect.

The doors are **drawn over** the truck rather than cut into it: two leaves and a dark hold plate,
instanced, riding the truck's own instance matrix the way the flatbed's deck does, so nothing in
`sim/traffic.js`'s truck builders knows they exist. Each leaf is a damped spring towards hanging
open, kicked by every hit. A leaf is hinged on its **outside** face: hinged on the inside one, its
thickness swung into the side of the box past a half turn, which the probe caught. Six trucks can
have their doors open at once; a seventh takes the slot opened longest ago.

Physics here is integrated per frame rather than closed form like the flatbed's crates, because a
crate can come off on an arched bridge and fall to a curve (`deckHeightAt`), and can be punted again
after it lands.

## The building fire

`src/game/fire.js` for the event, `src/geometry/firetruck.js` for the engine. A minute or two into a
run (`FIRST_WAIT`, 35–60s, then every 110–170s) the top of a facade a couple of blocks from the taxi
catches fire: flames out of the upper windows and off the roof, a column of soot leaning away from
the camera. A fire engine comes in off the edge of the frame with its bar going, drives to the street
in front of the building, **stops in its lane**, swings its ladder round and lifts it, and puts a jet
of water on the fire. The flames die back, the smoke turns to steam, the ladder comes down and the
engine drives off. It carries its own water — nobody hooks up to a hydrant.

| Phase | |
|---|---|
| `burning` | flames up over `IGNITE` (2.6s); the engine is called `DISPATCH` (2.2s) in and is driving there |
| `rigging` | parked; ladder swings and lifts over `RIG` (1.4s) |
| `spraying` | water on it; out after `EXTINGUISH` (7s) of it |
| `smoulder` | steam for `SMOULDER` (3.2s) |
| `stowing` | ladder down |
| `leaving` | routed to the far corner, dissolved at it (or once out of sight), retired |
| `burnout` | nobody got there inside `RESPONSE_MAX` (55s): it dies back on its own and the engine goes home |

Held off while the taxi is staged (the opening, the depot, the drive-through), during a robbery, and
in shot mode. `?fire=soon` starts one three seconds in.

**Not in the squall.** A building blazing away under a rain cell read as a bug, so a site is skipped
if the cell is on it or will be within `RAIN_LEAD` (20s) of its current crossing
(`squall.rainSoon`). That rules out about 29% of site-moments, measured over six seeded 10-minute
squalls, so the 4-second retry almost always finds a dry one. A fire the cell reaches anyway goes
out under it (`RAIN_DOUSE`, 2.5s of full rain) in steam, counted as `rainedOut`, and the engine is
sent home. The one exception is while the engine is spraying, because the jet is already winning.

### The engine is a guest, not a cop

It is a car in `cars` — it follows its lane, queues, signals, takes a route, can be bumped, and
whatever is behind it queues behind it — but it has **no instance** (`enterGuest` in
`sim/traffic.js`). It is in neither `ambient` nor `trucks`, so it takes no buffer slot, never touches
the density ramp's ordering or the police block at the tail of `ambient`, and leaving is a splice out
of `cars`. Its owner dresses it with `traffic.wearSkin` (which puts its group on [the replay's
tape](#the-replay)); the render pass hands its pose to `car.skin` and skips `writeAmbient`; the
wreck path asks `car.guestWreck` for a shell, because there is no instance to copy one from.

It is not police on purpose: the robbery and the patrol share the cop fleet and both clear, recycle
and re-route everything in `policeCars` at the end of an event. A fire engine caught in that would
vanish mid-spray. It is a box truck as far as the sim is concerned (`isTruck`), so it follows at a
truck's gap and the taxi bumps a truck's envelope.

### Getting there

Two things made the response watchable rather than a wait. Over 12 cities, at ordinary traffic
manners and spawned on the nearest lane off screen:

| | flames → parked, median | worst |
|---|---|---|
| first build | 23s | 43s |
| + a share of a cop's kit | 19s | 39s |
| + spawned upstream (now) | 12.2s | 22.0s |

- **A share of the chase.** On the way in it drives with `car.chase = 0.6` — a fraction of what a
  chasing cop gets from the same field: its cruise ceiling lifted (a truck's 5.5 u/s to 10.6, a touch
  over a car's 8.5) and the car in front pulling out of its way (the guest loop beside the cops' in
  `clearAhead`). Cleared to 0 the moment it parks.
- **The stop signs are for everybody else.** On the way in the engine is `onCall`, and nobody has to
  be taught to get out of its way: see [An engine on a call](#an-engine-on-a-call).
- **Spawned upstream, not nearby.** `enterGuest` ranks lanes by straight-line distance, and the
  nearest lane off screen was as often as not pointed the wrong way — one engine spawned 22 units
  from the fire drove 107 to reach it, a five-leg lap. `dispatch` walks the network backwards from
  the fire's lane and hands `enterGuest` only lanes 2, 3, 4 and then 6 legs upstream, nearest first.

### Where

A built block's **+X or +Z face** — the view is down the −X−Z diagonal, so those are the faces the
camera sees, and the street in front of them is between the building and the camera, so the engine
is never behind the thing it is spraying. Never the ring road. The near lane of that street, with
room for the engine between the junction behind it and the hold line in front (`TRUCK_LEN / 2 +
1.5` to `length − STOP_SETBACK − TRUCK_LEN / 2 − 1`), and the fire 14–46 units from the taxi.

**Never the depot** (or the burger joint): only `built` blocks are considered, and the wall the
march finds has to lie inside the bounds of the block the face was chosen for, so the type filter is
a guarantee rather than a side effect of how far the march reaches. The depot is where every run
starts and where repairs happen, and an engine parked across its driveway would block the opening's
exit. The probe sweeps eight cities and checks every candidate site, not just the one picked, with
the depot and joint in the height field as main.js builds it. Built from the towers alone, the
depot was a hole in the field and the check passed even with the filter switched off.

The towers are one merged mesh with no list of footprints, so the facade is found by marching the
occluder height field (`heightAt` in game/sightline.js) in from the lane: the first spot with three
solid samples in a row (≥ 2.5 tall, so a lamp post or a tree does not count) within 8.5 units, and a
building behind it at least 3.6 tall. Both the flames and the engine's stop have to pass
`sightlineClear`, since a tower across the street can hide either.

### What it blocks

Its own lane, physically: it stops by holding `roadblock = Infinity` — the pedal a cop's chosen stop
holds — set the frame its braking distance reaches the spot, so it brakes like any car and the cars
behind it follow it down. While parked its lane is also **closed to newcomers**
(`setClosedLanes(…, 'fire')`, its own source key) so the queue does not grow back through the
junction behind it, and **priced up for the taxi** (`setHazardLanes` in route.js, +2 blocks) so a
fare does not choose a street with an engine in it when the next one is free. Soft for the taxi in
both cases: it can still queue behind the engine or boost round it.

### The ladder and the jet

The ladder's yaw is solved once, on parking, **from the heading alone**. Solving it through the drawn
pose put the jet 6° off the fire for the whole spray: the body is still rocking forward off the brakes
on the frame it stops, and that pitch leaks into a world-to-local transform. The jet is ballistic —
each mote leaves the nozzle with the velocity that lands it on the facade in its flight time under
`WATER_G` — and swept a little along the facade; where it lands it breaks into spray thrown back off
the wall.

Flames are additive (and bloom, `flame`), smoke is lit and turns pale where it is steam. All three
pools are instanced with per-mote alpha (the `game/flames.js` recipe, keyed `fire-alpha`) and
`frustumCulled = false`. The engine dissolves in and out with `alphaHash` like the cruiser, and has no
point lights: its bar's spill is the bloom's (`siren`), so it cannot change the scene's light count.

`tools/probe.mjs` runs one fire end to end on the probe's city: a camera-facing site in clear sight;
the engine stopped in the fire's lane within 1.5 of the spot and short of the hold line; zero drift
while parked and nothing inside it; a car planted at the head of the lane stopping behind it; the lane
closed and priced up while parked with nothing coming in; the ladder within 2° of the fire and every
jet mote landing within 1.2 of the facade's plane; the fire put out by the water rather than timing
out; and the engine retired with the lane reopened.

## The ambulance

`src/game/ambulance.js` for the event, `src/geometry/ambulance.js` for the ambulance and the stretcher, and the `care`
half of `game/skaters.js` for the skater. With the taxi within 42 of [the skatepark](city.md#a-skatepark), a skater hangs
up on the end of the rail and does not get up. The other waves from the deck. The ambulance drives in with its lights
going, two paramedics wheel a stretcher across the park, lift the skater on, wheel them back and drive them to
[the hospital](city.md#buildings-placed-by-hand), where they go in under EMERGENCY. Some time later, with the taxi far off,
the skater is back on the deck with a cast on one arm.

The first call is 40 to 75 s in and the rest 200 to 320 s apart, and it holds while the intro, a robbery, a fire or a race is on.
It pays nothing and asks nothing of the player.

- **A guest in traffic, on the fire engine's terms**: `enterGuest`, `wearSkin`, `guestWreck`, `onCall` and `chase` 0.6 on
  a call, `roadblock` to stop, and the lane it stands in shut and priced up under its own key (`'ambulance'`). At the hospital the
  lane beside it is shut too while they cross it.
- **Parked under the hospital's bridge between calls**, its lane shut. The one cheat: on a call it does not come from
  there. The two are at opposite ends of the map, half a minute apart, so it is taken off and comes on out of sight two to six
  legs from the park. The drive back is real, about 35 s. The call waits 5 s after the fall, so the friend is seen waving first.
- **It stops on the hospital's far side of the street with its back to the camera.** By the door, everything at its back doors was
  hidden behind the ambulance itself and the wing.
- **The crew dive out of the taxi's way** ([scatter](city.md#out-of-the-taxis-way)). The stretcher cannot, so a hit rolls it
  off, skater and all, and the crew run after it and carry on.
- **If it cannot get there** in 50 s, the skater walks it off.
- **Teal crosses**, as on the hospital: the red cross is a protected emblem. **No siren sound**: the only recording there is belongs to
  the police.

`?ambulance=soon` has somebody fall as soon as the taxi is near; `?ambulance=classic` has none of it.
`__taxi.ambulance.call()` starts one. `tools/ambulance.mjs` plays it start to finish four times, then with the taxi driven through the
stretcher, then with nobody able to come.

## The drive-through

`game/drivethru.js`. The lot, the lane and the building are the city's — see
[city.md](city.md#the-burger-joint-and-its-drive-through) — and this is only the behaviour: which
ambient cars pull in, what they do while they are in there, and how they get back onto the road.

**A car in the lot is out of the traffic model entirely.** It has to be: a drive-through lane is
nowhere on the road network, and a car sitting at a window cannot be expressed as a lane coordinate.
`stageCar` is that split — out of every simulation loop, still in the render pass — which is the
same mechanism [the opening vignette](gameplay.md#the-opening-vignette) uses to drive the taxi out of
its garage, and it is what lets a car in here keep its own suspension, its brake lights and its
indicators while something else decides where it is. The module writes `x`, `z`, `yaw`, `v`,
`travelled` and `speedFactor` by hand every frame, and shoves `pitchV` at each of the two dropped
kerbs rather than animating the dip.

Two consequences of that split are worth knowing before changing anything in there.

**The lane bookkeeping loses the car the instant it is staged**, while it is still physically
swinging off the carriageway — so traffic behind it stops seeing it a fraction of a second before it
is out of the way. That is safe only because the turn-in is quick: the entry arc is 3.1 units taken
at about 5 u/s, so the car is off the road inside 0.4s, and a follower held at `MIN_GAP` (5.3) cannot
close that in the time available. Slowing a car down *before* it turns in — which is what a real
driver does — would need a hook inside the traffic model rather than a module out here, and the
compromise instead is `ENTRY_CAP`: the speed comes off in one step at the driveway, which the pitch
spring and the brake lights pick up on their own and which reads as a car braking hard for a turn-in
it left slightly late.

**Nothing in here can crash into anything.** `sim/collisions.js` only ever tests the taxi, and only
while it is boosting, so a car crossing a kerb is never checked against ambient traffic. The gap
check before the exit is therefore what stops a car pulling out through another one, and not a
safety net under it. It is the same box `mergeClear` uses in the vignette, for the same manoeuvre —
a right turn into the near lane — with `HOLD_MAX` behind it so a car cannot be trapped forever by
traffic that never leaves a gap.

### The queue

Each car in the lot is a distance along the lane, and every frame it is given a **limit**: the
nearest of the stop it has not finished with, the kerb it is waiting to cross, and the car in front
of it. It then brakes to stop *on* that limit rather than at it — the speed it may be doing with
`room` left is the speed it can still shed in that distance — which is also what makes the line
shuffle forward the way a queue does, since each car's cap is set by wherever the car ahead of it
got to.

`GAP` is 4.2, tighter than the road's own `MIN_GAP` of 5.3, and deliberately: that number is a
*following* distance, chosen so a car at cruise can stop behind the one in front. A drive-through
queue is stationary or crawling, and a real one is nose to tail.

Three is what the lane holds at that spacing — 15.4 units of path from the mouth to the exit against
8.4 of queue — and the ceiling matters more than it looks. A fourth car would be held at the
**mouth**, which is on the carriageway, and a stationary staged car on a road is invisible to every
other car on it.

The two stops are the menu board and the pickup window, ~2.6s and ~3.8s apart plus jitter, and the
dwell is keyed on being *at* the stop and stopped rather than on a clock — so a car held back by the
one in front does not serve its own dwell from the middle of the lane. On the narrowest block the
board and the window are 3.2 apart against a `GAP` of 4.2, so a car often waits short of the board
until the window clears. That is a fact about a small lot rather than a bug, and it is what a small
lot looks like.

### Nobody eats twice in a row

The lane goes out onto the road that runs down the joint's *other* side, and that road meets the one
the mouth is on at the block's own corner — so a car that leaves and turns left is back at the
driveway one junction later. Measured over thirty minutes of traffic, the median gap between a car
leaving the lot and pulling into it again was **3.1 seconds**, and 64 of 71 repeat visits were inside
half a minute. That is one car doing laps of a burger joint, in front of a player who can see the
whole block at once.

`FED_COOLDOWN` is 40 seconds, which is enough road to break the loop and nothing like enough to be a
rule about appetite. Blocking those laps also removes the passes they were making, so `ENTER_CHANCE`
carries the rate instead. What it is tuned against is not how many cars stop but **how much of the
time there is a car in the lot at all**, measured over 24 minutes of traffic per density — a run
played between 12 and 22 cars when this was measured, in the 5 × 6 city (the default again; `?city=big`'s 6 × 7 plays 16 to 30 over more street) ([difficulty.md](difficulty.md)):

| cars | pull in / min | a car in the lot |
|---|---|---|
| 12 | 1.3 | 28% of the time |
| 18 | 1.5 | 34% |
| 24 | 2.2 | 46% |

So a player driving past sees it running about a third of the time early in a run and about half of
it late, and never sees a queue standing out into the road.

**Cars only.** A box truck at a drive-through is a good joke and a bad fit: it is 5.6 long against a
2-unit turn radius, and it would ride the kerb through both arcs. **And never a cop.** The patrol
cruiser is an ordinary car in traffic, so the roll once took one mid-chase and parked it in the
queue waiting for its order while the taxi drove off. The player's own taxi is never
swept in with them either — the roll above skips it outright. It can be *sent*, which is the next
section.

### The player's own visit

Tapping the joint sends the taxi through it for a splash of boost — the rules of the trip, what it
costs and what it pays are [gameplay.md](gameplay.md#the-burger-run), and the module that owns the
route is `game/burgerrun.js`. What belongs here is the part that happens inside the lot, and the
short version is that **there is no part**: from the driveway to the kerb on the way out the taxi is
an entry in the same queue as everybody else, taking the same limits, the same two kerb shoves and
the same gap check before it pulls out. A second lot loop written for one car is a second lot loop to
keep true.

Three things the invitation changes, all of them at the mouth:

- **The lot is held.** From the tap until the taxi is back on the road no ambient car is taken, so
  the queue in front of it drains rather than growing while it drives over. Without that the player
  can be turned away by three cars that pulled in during the ten seconds the trip took — a refusal
  they could not see coming and did nothing to earn. It is also the one thing that could quietly
  kill the drive-through for a whole run if it leaked, which is why `tools/probe.mjs` checks that
  ambient cars pull in again afterwards.
- **There is no roll.** `ENTER_CHANCE` and `FED_COOLDOWN` are how ambient traffic decides; the tap
  is the decision, and the taxi is not put on the cooldown on the way out either. Doing laps of a
  restaurant is a choice the player is paying a fare's clock — and $10 a burger — for.
- **It is timed to the speaker.** 2.6s at the board and 2s at the window, with no jitter, so the
  visit lasts the 9.25s of the drive-through clip it plays (`driveThru`, [audio.md](audio.md)) and
  about 2s of quiet after it before the car leaves: 7.0s of driving through the lot with the lane
  empty, and the two stops share the rest. The order is taken at the board, "Here ya go" is said at
  the window, and "Later" as the car pulls off; each line also pops up as a subtitle in the speech
  card (game/ordertalk.js). It used to eat faster (0.6 + 1.0, an **8.4s** visit), on the grounds
  that the player is paying a clock; the clip is a conversation and cut short it ends mid-sentence,
  so the visit now costs about 3.2s more. `tools/probe.mjs` holds the visit within half a
  second of the clip plus the tail.

A wreck in the lot — the run ending while the player is at the window — stops where it is, and the
queue behind it holds, because each car's limit comes from its leader's position.

## Cop cars in ambient traffic

`enterPolice(n, near)` in `sim/traffic.js`, driven by [the bank robbery](gameplay.md#the-police). It
brings `n` cop cars onto the map — real vehicles, the police car of `geometry/copcar.js` in its two-tone (light-blue `policeBody`
under a white roof and doors, after the 1980s NYPD cruiser) with a light bar on the roof —
entering from off screen as near the bank as the camera allows. `clearPolice()` takes them off again.

### They are spawned, not repainted

The first version took the `n` ambient cars nearest the taxi and turned them blue for the length of
the event. It is cheap, it needs no buffer headroom, and it reads **wrong**: a car the player has
been following for half a block becomes a police car in front of them, and a police car that falls
behind turns back into a hatchback. Nothing in a world should change species, and there is no
version of the repaint that fixes it — the repaint *is* the bug.

So a robbery brings its own cars. Three things follow, and each is load-bearing:

- **They live at the tail of `ambient`.** Removing a car out of the *middle* of an instance buffer
  takes surgery ([below](#making-room-for-a-shift)). At the tail there is no index after it: the count comes down and
  nothing else moves. `swapAmbient` is what lets the caller choose *which* cop leaves, by moving it
  to the tail first; it is only ever used between two police cars, which are a contiguous block.
- **A density car never goes in behind them.** It would break that contiguity and then be stranded
  above `mesh.count` the moment the event ended — still in `cars`, still driving, still collidable, no
  longer drawn. It takes the head of the block and that cop moves to the end.
- **`POLICE_FLEET` is buffer headroom, not density.** The vehicle meshes are sized for the
  difficulty ramp's ceiling *plus* the cop fleet, so a robbery at full density still has somewhere
  to put its cars. `game/robbery.js` imports the constant rather than keeping its own, because the
  fleet size and the reservation are the same fact.

A cop is also **placed** on arrival — `spawnCars` builds a car at the origin, and every other caller
either runs a warm-up or spawns before the first frame. This one spawns mid-run, so an unplaced car
is a cop car drawn at the middle of the map for a frame.

### Off screen, and as near the bank as that allows

Two conditions that pull against each other. It has to be far enough from the taxi that the player
does not watch it appear — `SPAWN_CLEARANCE` is the 50 units this file already uses for exactly
that — and it should be near the bank, because a police response arriving from the far side of the
city is one nobody sees.

They cannot both be satisfied, and it is worth being plain about why: **the taxi is at the bank when
a robbery starts.** "Within two blocks" is 40 units and "off screen" is 50, so on the frame the
event fires the two sets do not intersect. The off-screen constraint is taken as hard — a car
appearing out of nothing in frame is the one failure with no defence — and distance to the bank is
minimised subject to it, by a search that relaxes one requirement at a time. `ENTRY_SPREAD` keeps
four arrivals from stacking onto one street.

### What actually made them fast: acceleration

Three constants were raised in order, and **the first two measured as nothing** — which is the
useful part of the story, because each looked obviously right.

| | before | after | effect on a cop's mean speed |
|---|---|---|---|
| `CHASE_SPEED` (ceiling) | 1.9 → 16.2 | 2.55 → 21.7 | none |
| `CHASE_CORNER_SPEED` | 5.95 | 15.6 | none |
| `CHASE_ACCEL` | `ACCEL`, 6 | **15** | **6.6 → 8.8** |

Splitting a cop's speed by what the car was doing is what found it:

| | target | actually reached |
|---|---|---|
| mid-corner | 15.6 | 9.4 |
| on a lane | 21.7 | 10.9 |

It never got near either. Junctions are 20 units apart, so from 9 u/s over the ~12 units of lane
between two boxes at `ACCEL` a cop reaches 15 and then has to brake for the next corner. **A cop
with a doubled ceiling and a hatchback's engine spends the whole chase accelerating and arrives at
none of it.** Measured per state over 40 seeds: 42% of a chase is mid-corner, 30% stopped, and only
10% flowing — so the ceiling applies to a tenth of the event and the acceleration to all of it.
`chaseAccelFor` composes it the same way the flee's is composed, and at both acceleration sites,
because a rate that differs between the turn branch and the drive branch is a rate that jumps at
every junction boundary.

### The one licence: a red on a provably empty junction

A chasing cop crosses a red when the junction is demonstrably clear (`CHASE_RED_YIELD`). This is
the licence this file spent a long time refusing, and the fencing is the interesting part —
`sim/collisions.js` only tests the **taxi**, so an unsafe crossing is not a crash, it is a cop
driving *through* a car in full view with nothing logged. Five clauses, all load-bearing:

- the crossing street clear by 30 units, via `streetIsClear` — the same test right-on-red and the
  ring both use;
- **nothing mid-turn in the box**, which that test cannot see: a car part-way round its arc is past
  its lane's end, so it is in neither `approaching` nor `heldAt`. This is the clause whose absence
  would have made the whole thing unshippable;
- nothing stranded or braking in the junction (`held`);
- and a legal, open exit.

Counted as `stats.chaseOnRed` rather than `stats.violations`, like right-on-red: it is sanctioned,
and folding it in would hide a real violation. Over 40 seeds a getaway produces about one crossing
per event and **zero** violations.

### They are recycled, because a slower car cannot stay in the picture

A cop that falls more than `LOST_RANGE` (56, just past the frame) behind is taken off the map and
another comes in **behind the taxi**, on the straight it is already driving. That is not a
concession, it is the only thing that works: a cop's *ceiling* is 20.4 against a boosting taxi's
22.1, but cornering and queueing put its mean over a getaway at about 9 against the taxi's 27, so
one simply left to drive recedes and keeps receding. Recycled, the road behind a getaway keeps
refilling. `REENTRY_GAP` spaces the replacements so they arrive one at a time rather than as a rank.

Measured over 40 seeds with the player boosting, against the same event without recycling: a cop is
in frame for **89%** of a getaway rather than 85%, and there are two of them at a time rather than
1.8. Swept at 72 and 52 as well — 72 leaves the fleet strung out and 52 buys nothing while cutting
into the margin that keeps a retirement out of sight.

### Which is the whole shape of the event, in one table

Over 40 seeds, with and without the player holding the pill:

| | not boosting | boosting |
|---|---|---|
| nearest cop, median | **12.0** | 27.1 |
| inside one block | **67%** | 32% |
| inside half a block | **42%** | 12% |
| a cop behind you, in frame | 73% | 46% |
| cop mean speed | 8.8 | 11.2 |
| taxi mean speed | 5.0 | 25.5 |

That is the number the event is tuned against. Lift off and a cop is within half a block of you
**42%** of the time — and a cop is a wall, so that is the crash the run ends on. Hold the pill and
that falls to 12%. Before the acceleration fix it read 31% against 12%, which is a chase that is
merely *there* rather than one worth spending anything to escape.

### The box-in: roadblocks, the overtake and the brake check

A chase that only ever converges has nothing for the taxi to *do* about it but outrun it. Since the
taxi has [hit points](#bumps-and-hit-points), the police also try to stop it, in two ways that are
each an existing piece of the sim pointed somewhere new.

**A roadblock is a car braking inside a box** (`holdRoadblocks` in `game/robbery.js`). A cop already
crossing one of the next few junctions on the taxi's route, with the taxi 12–50 units off, brakes so
that it comes to rest *across the taxi's approach lane* and holds there on `car.roadblock` — a timer
beside `stun` that drives the same `braking` flag. Nothing else makes it a roadblock: a car braking
mid-turn is already what the junction logic calls stranded (`heldAt`), so cross traffic is held, a
taxi off the pill is refused at its line, and a boosting one barges in and meets the cop as a bump.
Let go when the junction is no longer on the taxi's way (driven through, rammed through, routed
round) or after `BLOCK_HOLD` (4s); one at a time, `BLOCK_GAP` (5s) apart. The gap was 8s and the
look-ahead three junctions and 50 units; loosening all three moved roadblocks from 33 to 38 over 60
staged getaways, because none of them is the gate that binds — a cop has to happen to be crossing
the route at all, and routing cut-off cops in from a side street so that they would moved it by
nothing (37).

**A second cop is sent to stand beside it** (`summonPartner` / `pairUp`). The nearest free cop within
`PAIR_REACH` (80) is routed onto the junction down any arm but the taxi's, and through it, and the
first cop holds `PAIR_WAIT` (3s) longer while it comes. Once the first cop is at rest, the partner's
arc is planned before it reaches the line (`plannedTurn`): a stop on the other half of the road — a
lane centre if the first cop is on the centreline, the mirror image if it is not — whose body, at
the diagonal chosen for it, clears the first cop and the first cop's way out by `PAIR_MARGIN` (0.6)
beyond the collision circles, as does the arc up to it. Only a planned partner is let into the held
box (`joinBlock`, on any light — nothing else can be in there), and it holds on the first cop's clock
but does not leave until the first cop has driven out. Pairs are rare — 1 to 3 per 35-odd blocks over 60 getaways: a
fifth of blocks have nobody in reach, half of the summoned arrive after the first cop is let go, and
most of the rest find the first cop's body across their own arm as they enter the 8-unit box. Planned
with no margin the pair stood 0.53 into each other.

Where it stops is measured, not wherever the brake happens to finish. `turnPointAt` samples the cop's
arc on the same Bézier the render pass draws, and the cop brakes on the frame `stopDistance(v)`
lands it on the point nearest the **centreline of the taxi's road**, so the 45° body below stands
across both lanes. It used to stop halfway between the taxi's lane and the centre, which covered the
taxi's lane and 0.8 of the other and read on screen as a cop parked askew in one lane. An
**arterial** keeps the halfway line: its lane is 3.33 off the middle, so a cop centred there leaves
the taxi's flank half a unit clear of its body and a boosting taxi drives past without touching it.

**And it stops at 45°, across the road** (`SLEW_*`). A blocking cop — the roadblock and the brake
check both — skids round to the nearest diagonal of the road it is blocking over `SLEW_TIME` (0.4s)
and drives back out of it over `SLEW_RECOVER` (2.5 units of road) when let go. Render-only, like the
knock; `sim/collisions.js` reads the drawn pose, so the angle is real to the taxi. On a lane the
brake check also slides onto the centreline of an ordinary street (an arterial's centreline is the
median, so there it slides half a lane — `blocksOnCentreline`). The diagonal body is 3.6 across, 1.8
either side of the middle, which is 0.65 into an oncoming car's flank: ambient traffic is never
collision-tested, so an oncoming car within `PULLOVER_RANGE` pulls over for it (`laneBlocks`),
putting its flank at 2.65. A taxi going round it in the oncoming lane
meets its nose inside the collision envelope, so the one way round a brake check on the pill is
through it. The recovery was 5 units first and was too slow: a cop pulling away into a left turn was
still half swung when it crossed the box, and overlapped whatever was in it.

**Only a crossing car blocks.** Every clause of the gate was a measured overlap first, because
ambient traffic is never collision-tested and a cop stopped in the wrong place is a car drawn
*through* another one:

- not a cop out of the taxi's **own** lane, straight or turning. Stopped mid-box it is a car in front
  of the taxi, and the lane bookkeeping counts a crossing as 5 units of an 8-unit box — the following
  taxi closed to 2.2 centre to centre. A cop turning off is handed to its exit lane part way round
  and then is not the taxi's leader at all. Stopping in front of the taxi is the brake check's job,
  and that happens on a lane, where the arithmetic is exact;
- not in the last third of the arc, where the nose is in the exit lane and a car landing there hits it;
- not into a box something else is already crossing, since a committed car cannot be asked to stop —
  nor one a car has just left with its tail still inside it, which the centreline stop made the cop's
  arc sweep through;
- not with the taxi inside 12 units, where off the pill it has already committed to the box.

**And the arrival test on an unsignalised junction now reads `heldAt`.** The approach always did,
so a car stopped at the line — and then the arrival, asking only about the priority street, waved it
into the stopped car. That hole was there for a stranded car on the ring too; a roadblock just stands
long enough to find it.

**The overtake is the taxi's own**, run for a cop that has caught the taxi from behind (the cop-pass
block in `update`): the same `pass`/`passOffset`/`passSlope`, the same smoothstep paced by road, the
same `PASS_CLEAR` before cutting back in. `seesLeader` already reads the offset, so a cop out of its
lane stops following the taxi without being told. Once back in front it brakes for `BRAKE_CHECK`
(2.5s) — with the stern-chase cops arriving behind, that is the box. The gate is fussier than the
taxi's, for the same reason as the roadblock's:

- the taxi is slow (under 70% of the cop's ceiling) and not boosting, or the cop parks in the
  oncoming lane beside a car it cannot out-run;
- both routes carry straight on for **two** junctions, and `steerChase` leaves a cop's route alone
  while it is out. A re-aim mid-pass handed one a turn with the cop still in the oncoming lane;
- the borrowed lane is clear for 90 units, counting cars **turning into** it. 60 let an oncoming
  cop, closing at 40 u/s, meet one head on;
- there is road to cut into in front of the taxi, and no other cop is already out there.

**A cop already in front brake-checks too** (`COP_AHEAD_*`). The overtake used to be the only way
to arm the brake check, so a cut-off cop that turned onto the taxi's road ahead of it — or one the
taxi turned in behind — drove on down the straight at chase speed, and read as police that had not
seen the taxi or were leaving. Now a hunting cop that is the taxi's direct leader, same heading,
within 36 units, arms the same brake check, holding `BRAKE_CHECK` plus the time the taxi needs to
close the gap at cruise (capped at 2.5s) so it is still standing when the taxi gets there. Once per
cop per 8s, or a cop caught again on the next block stops in front of the taxi on every lane. Two
fences on top of the lane-room one, each a measured overlap first: the taxi must be on a lane and
at least `MIN_GAP + 2` back (a taxi tailgating the cop through a junction was 2.1 off it, mid-arc,
when it stopped), and the cop must come to rest at least `STOP_SETBACK + CAR_LEN` into its lane
(stopped 0.9 in, its 45° body reached across the box's mouth and a car turning out of the oncoming
lane swept through it — a turning car does not pull over). Over probe seeds 1–12 it took brake
checks from about one per six getaways to about three.

It also put more stopped cops on roads other cops drive, which found two holes. **Another cop now
pulls over for a brake check** — `blockPulloverFor` used to exempt `car.police`, which held while the
rest of the fleet was always behind the taxi — and keeps pulling over while the blocker is still
swung (`slew > 0`), since an oncoming cop at chase speed met the body as it straightened. And **a cop
cutting back in follows its leader** (`followsLeader`): `seesLeader` kept it blind for as long as its
offset was past `ENVELOPE`, so a pass abandoned six units behind the taxi swung back across a junction
at 13 u/s against 8.5 and was 3.2 off the taxi's tail before it could see it.

Abandoned only from **a body length behind** the taxi — tucking in from alongside measured 1.7 units
centre to centre — so a pass that goes wrong stays out until the taxi pulls clear or the cop gets
ahead. The swing is paced by the road the cop actually covered, not `v · dt`: a cop held up behind
the taxi keeps its speed and gets no road, and speed-pacing slid it sideways into the taxi while it
stood still. Anything coming the other way within 25 units brakes for a cop out in its lane — one
in 46 passes, a cop that was alongside when a car turned into the road met it head on as it cut back
in. While out and committed, a cop is skipped as anyone's leader (`outOfLane`), so the taxi
it is drawing level with does not brake for a car in the other lane — and it stops being skipped the
moment it is past, because a cop that slows while cutting back in was caught and cut into by the
taxi it had just passed.

Measured over 58 staged getaways on 60 seeds, with a taxi that drives its route off the pill and
never re-routes: 56 roadblocks, 45 overtakes, 27 brake checks, no violations and no overlap of any
kind. The taxi was stopped for 23% of the time against 16% on the same seeds without the box-in,
and behind a cop for 6% of it. `tools/probe.mjs` asserts the geometry over six getaways, and that a boosting taxi meets a
roadblock as a bump rather than a wreck.

### The arrest: a junction closed to traffic

A delivered robbery ends with the cops pulled up in a fan round the robber in the drop-off's
junction box ([gameplay.md](gameplay.md#the-drop-off-the-arrest-and-the-tail)), driven by hand by
`game/arrest.js` because no lane or turn parks a car across a junction. A staged car is invisible to every loop in here, so the sim is
given two things to keep traffic off them:

- **`sealJunction(i, j)`** closes a box: `sealedFor` holds anyone arriving at it exactly as a
  stranded car does (`entryRefused` and all three arrival branches). Only a boosting taxi is let
  through, into the cops, as a bump. The patrol chasing the taxi away is held too — let through at
  first, it followed the taxi straight through the cops. The arrest seals the box only once the taxi
  is clear of it and the first cop is going in: sealed on the frame of the drop-off, it parked the
  getaway car at its own arrest scene, and every arm queued back through the junction behind with
  the police still in the queue.
- **`car.holdAt`** is the same hold for one car. The cops being called in wait at the line for their
  turn while the traffic keeps moving past the robber.

Cars already committed to the box finish crossing (a car's `state` is `'turn'` from its hold line),
so the arrest waits for it to be empty. It hands each cop back a few units down a lane *leaving* the
sealed box, which is the one place `releaseCar` is safe: the next stop line is a lane's length away,
and nothing is coming up behind a car on a lane out of a box nothing can leave.

### Standing down

A getaway used to end with every cop car blinking out of existence, including whichever ones were in
frame at the drop-off. That is the repaint's failure at the other end of the event, and just as bad.

So the drop-off **stands the police down**: on the frame the event ends each one switches its bar
off, loses its chase, and is routed to the map corner furthest from the taxi. `driveOff` takes it
off only once it is `STAND_DOWN_RANGE` (62 units, three blocks) away. `STAND_DOWN_TIMEOUT` relaxes
that bar to `SPAWN_CLEARANCE` after twelve seconds, and **never below it** — a cop standing down is
ordinary traffic, so it can end up queued behind a red two blocks from a taxi that has itself
stopped at a kerb, but "a car the player is watching does not blink out" is the rule the phase
exists to keep.

**And never while it is on screen.** Distance from the taxi is a stand-in for "out of frame" that
holds only while the camera follows the taxi, and the arrest at the drop-off is something a player
pans away to watch. So main.js hands the robbery an `inShot(x, z)` that asks the camera (the point
projected, with six units of margin for the car and its bar), and neither the stand-down nor the
mid-chase recycling takes off a car it answers yes for. The tools have no camera and keep the
distance rule.

62 rather than the 90 the first cut used. At 90 a cop driving away at ordinary cruise takes eleven
seconds to qualify, so the *backstop* retired most of them rather than the distance, and the police
hung around long after the event they belonged to. Three blocks clears the frame by a quarter of a
block and is reached in about seven seconds.

**`car.siren` is a separate flag from `car.police`, and the stand-down is the only stretch where
they differ.** `police` is the paint, and paint does not switch off — a stood-down cop is still a
police car, because that is what it *is*. `siren` is what it was *doing*. The light bar in
`writeAmbient` and the road wash in `game/coplights.js` both read `siren`, so a car driving away
from a finished scene goes dark, together, a beat before it leaves the map. Reading `police` for the
bar meant the fleet drove off with its lights still going, which reads as an event that has not
actually ended.

**Paint alone did not say police, so the bar has a housing that reads `police`.** The bar used to
be two lamps and nothing else, and a lamp's off is a zero scale — so the frame the event ended every
cop lost the only thing on it that was not a car body, and `policeBody` (#2E5FA8) is a few steps off
the ordinary blue in `carBody` (#4E7FC0). At play zoom the fleet driving off read as the police
turning back into traffic. `sirenHousingMesh` is the bar as it stands unlit (`sirenBaseGeometry`
in `geometry/lights.js`): a dark housing and two painted lenses, deep red on the car's left and deep
blue on its right — not a lamp and not in the bloom, drawn off `police`. Lit, the emissive pods
enclose the lenses and the two sides strobe alternately, red left and blue right; dark, it is a cop car with its lights
off that still says red-and-blue. Everything is nested inside the pods on every shared side so a lit
pod encloses it rather than fighting it, and the probe asserts it. A wrecked cop's shell had the
same hole one layer over — it was tinted from `carBody[colorIndex]` — and goes through `bodyColor`
now, and carries its cab — and its bar, dark (the lit pods collapse, the housing and lenses ride
the roof). Without it the bar vanished on impact. The patrol cruiser's wreck reads its pose off
`car.skinPose`, because a skinned car's instance is collapsed: read off the instance, the whole
cruiser decomposed to a NaN scale and vanished. `police.group` is on the crash replay's tape for
the same reason the taxi's group is — it is not an instance, and was missing from every cut —
by way of `wearSkin` ([the replay](#the-replay)).

**The police car.** A cop is a model of its own, `copCarGeometry()` in `geometry/copcar.js`: a boxy
1980s sedan lofted the way [the street taxi](gameplay.md#parts-on-the-street) is, with round edges
and soft normals, in the force's two-tone (light-blue `policeBody` fenders, hood and trunk, white
`policeCab` roof, posts and doors). It has a gold star on each front door, square lamps either side
of a barred grille, a chrome rear bumper, a spotlight on the driver's post, an aerial on the trunk,
and in front the taxi's own ram bar from the garage (`streetBar` with `lamps: false`),
which stands in for its front bumper. It wears the taxi's plate at both ends, CLOUD CITY over FUZZ. Its wheels are `copWheelGeometry()`: the taxi's stock steel
wheel and cap, grown to the ordinary car's size and turned in fewer sides. It is built on the ordinary car's footprint, wheel positions, sill
and roof height, so the lamp pods, the steered wheels and the siren bar hang where they do on any
car; the probe checks the numbers it repeats against `sim/traffic.js`.

In the fleet it is drawn like [a classic](#the-classics-a-convertible-and-a-westfalia):
`classicMeshes.police` (`carPolice`) holds a cop's matrix while it is `police` and the sedan's mesh
holds zero, with `carPoliceWheels` for the steered pair. Its colours are baked, so its instance
colour is white, or `copSpooked` while it is running scared. The ordinary bumper instances are
collapsed on a cop (its bumpers are in its body) and it gets no bonnet or boot lid when hit. **The
pair is not drawn to the fleet's count**: at about 5,600 triangles a car, an instanced mesh would
run every slot through the vertex shader whether it is a cop or not, so both are drawn to
`ambient.length` only on a frame some cop instance is live (`copLive`) and to zero otherwise. The
patrol cruiser (`sim/police.js`) is the same geometry as one mesh, so the city has one police
livery. The siren bar on both is the shared one with its lenses' edges broken
(`sirenPodGeometry({ round: true })`) on a chrome rail. `?copcar=classic` is the car it replaced,
the ordinary sedan in blue under a white roof cap: see
[rendering-history.md](rendering-history.md#the-police-car-as-the-ordinary-sedan).

Routing them out is not cosmetic. The first cut merely *cleared* their routes, and a car with no
route rolls the ordinary dice at every junction — so a "departing" cop circled the block the taxi
was parked on as often as it left, and the backstop then deleted it in full view. Measured: nearest
departure **5 units** from the taxi. Given somewhere to be, they drive there; the probe asserts the
nearest departure is outside the frame, and that they leave with a route rather than with dice.

`abandon` is immediate by contrast — a wreck puts a retry screen over the city, so there is nobody
to watch them go.

**Half of them cut you off and half come after you.** `car.chase` lifts that car's cruise ceiling
by `CHASE_SPEED` and its cornering by `CHASE_CORNER_SPEED`, and `car.route` is a plain `findRoute` to
a junction **on the taxi's own route** — for two of the four that is the junction the taxi is at
(a stern chase) and for the other two it is three or five ahead of it (`CUT_OFF_AHEAD` in
`game/robbery.js`). After that [the one routing branch](#the-one-routing-branch) does everything. A
chasing cop *is* a routed car, which is the same thing the player's own taxi is.

The split is the point. A cop aimed down the road is doing the useful work and is usually off to the
side doing it; a cop aimed at the taxi is *behind* the taxi, in the mirror, on the same straight,
which is what a chase looks like from the driver's seat. Sending every car to a cut-off made the
getaway read as an empty road with the occasional cop appearing at a junction. What makes the stern
half viable at all is the recycling above.

### Why it is not a pursuit

The first version sent every cop to the junction the taxi was *at*, which is the obvious design and
is arithmetically unwinnable. A cop cruises at 20.4 and a boosting taxi at 22.1 — but a cop is
cornering and queueing, so its **mean speed over a getaway is 9**, against a boosting taxi's 27. It
is being sent to a point the taxi left a second ago, so the gap grows every frame it drives.
Measured over 40 seeds, the nearest cop sat at a median of **28 units** and was inside half a block
for 13% of the chase. On screen that is four blue cars milling about somewhere behind you, which is
exactly how it was reported.

It is not a tuning problem, and that was established by tuning it. The chase was given three
advantages, each measured separately: traffic that scatters out of its lane, corners taken at nearly
twice an ordinary car's speed, and — as an experiment, *not shipped* — every red light in the city
turned green for it. All three together lifted a cop's mean speed from 6.8 to 13.6 and moved the
distance to the taxi **by nothing**. A pursuer slower than its quarry does not catch it, however
much licence it is given.

So the cops stop chasing and start intercepting. The taxi's route is a list of the junctions it is
about to drive through and it is already on `taxi.route`, because the player drew it; aiming at one
of them is the same `findRoute` to a different target. A cop only has to beat the taxi to **one**
junction on its way, and the taxi has announced which ones those are. Over the same 40 seeds:

| | pursuit | interception |
|---|---|---|
| nearest cop, median | 28.3 | **21.6** |
| inside one block (20u) | 31% | **47%** |
| inside half a block | 13% | **20%** |
| a cop in the road *ahead* of the taxi | 30% | **38%** |
| cop mean speed | 6.8 | **9.1** |
| at or above ordinary cruise | 29% | **55%** |

The aim is keyed on the taxi's junction **and the first few steps of its route**, so redrawing the
route re-aims the police on the same frame. Keyed on the junction alone they went on converging on
a road the taxi had stopped driving down.

Three to five junctions, dealt round-robin. A block is about 0.75s at the Loco top, so one ahead
lands the cop behind the taxi again and ten ahead puts it somewhere the run may never reach. They
are spread rather than stacked so the road is seeded rather than barricaded at one point. Six cop
cars instead of four buys 4 points of "a cop ahead" and nothing else, which is why it is still four.

### The speeds, and the ordering between them

`CHASE_SPEED` is **2.4**, so a cop cruises at 20.4: over the flee's 2.0, under a boosting taxi's
2.6. It was 1.9, and the *ordering* was the bug rather than the magnitude — a cop now clears its own
lane with the same `scatter` the boosting taxi uses, and a car told to flee runs at `SCATTER_SPEED`,
so a ceiling below that meant the cop opened a gap in front of itself and then could not drive into
it. Anything that clears a lane has to be able to outrun what it clears; the probe asserts both ends.

`CHASE_CORNER_SPEED` is **0.55 of the cop's own cruise**, 11.2 against an ordinary car's 5.95. A
corner rather than a straight is what the chase was really losing to, and it hid because every
number anyone would look at is a straight-line number: `CORNER_SPEED` is a flat constant that
`cruiseCapFor` never reaches, because the cap is the *drive* branch's ceiling and the turn branch
has its own target that no per-car factor composes into. A cop whose ceiling had just been doubled
still went round every junction at 5.95 — and a chase to a moving target turns at nearly every
junction.

That gap between 20.4 and 22.1 is the mode: the pill outruns them in a straight line and lifting off
does not, so Loco Mode is the answer to the event and the wreck is what makes it a gamble. What it
cannot outrun is a cop already parked across the junction ahead.

**It grants a cop no licence an ordinary car lacks**, and that is the part that makes it safe to
ship rather than merely dramatic. A chasing cop queues, indicates, stops at reds, yields and can be
crashed into exactly like the car it was a moment before. Letting one through a red is the obvious
next step and it is the one thing that must not happen: `sim/collisions.js` only ever tests the
**taxi**, so a cop that ran a light would drive *through* the cross traffic rather than into it —
the same trap `releaseCar` and the drive-through's exit already record (see
[the drive-through](#the-drive-through)). `tools/probe.mjs` asserts the whole chase runs at zero signal violations.

The plan is **keyed on the taxi's junction and route**, not on a clock and not per frame.
Re-planning a route every frame is a standing trap here: the turn a car has committed to never
retires from its route, so it sits at the junction re-deciding the same turn. Re-aimed per junction,
it converges. A cop whose route comes back *empty* has arrived at its cut-off; it is sent further
down the same road rather than left there, because a car with no route rolls the ordinary dice at
its next junction and would wander off the getaway a beat before the taxi arrived.

A chasing cop also strobes at the cruiser's **hunting rate** — eleven changes a second against six.
A cop car cruising past on its own business and one that has turned to come after you are
otherwise the same blue car. The patrol cruiser's bar runs at the same rate, and only while it is
chasing.

**It drives like the taxi, too.** A chasing cop gets the taxi's sprung corner lean
(`CORNER_ROLL_*` — the early window on a right-hander and the gain included, with `chase` standing in
for the pill), and lays rubber and squeals where the taxi would: a real corner past the lead-in at
`COP_SKID_V` or better, its own overtake's crab angle, and the swing into a roadblock
(`copLaysRubber`, drawn from `copRubber` in `main.js`). The spring is keyed on `police` rather than
`chase` so a cop standing down mid-corner settles instead of snapping. The squeal is `copSkid`, faded
by distance from the taxi and gapped fleet-wide — see [audio.md](audio.md#what-plays-when).

Three things worth knowing about how it is drawn:

- **The livery is a tint, not a mesh.** An ambient car's body is baked white and multiplied by its
  instance colour (see `carGeometry`), so a cop car is one `setColorAt` away from an ordinary one.
  Its `colorIndex` is never overwritten, which is what makes handing the paint back free rather than
  something to remember.
- **The bar is two pods on the roof**, off the same `lightPodGeometry` machinery the brake and
  turn-signal pods use — one fixed emissive material per colour, and on/off as a scale about each
  pod's own origin (`geometry/lights.js`). Red is the left pod and blue the right, lighting
  alternately over their painted lenses. A whole-bar strobe was the earlier choice and read as two
  red lights on a phone; see `sirenRedAnchor`.
- **Every ambient car writes the bar every frame**, not just the police ones — a car that is not a cop
  writes a level of zero and its pods collapse. A loop that skipped the others would leave whatever
  they last wrote standing on the road, which is the trap `game/bloom.js` records one layer up: in a
  pass keyed on something other than the material, skipping the write does not skip the draw.

`sirenOn()` moved out of `sim/police.js` into `geometry/lights.js` when this arrived. It stopped being
the cruiser's own the moment there was a second kind of police car, and two clocks would have had the
two blinking out of step on the same street.

## The patrol cruiser

`game/patrol.js` for its life, `sim/police.js` for its look. A police car crosses town edge to edge
past the taxi with its bar dark, and comes after you — lights on and strobing hard, driving faster —
if you boost within a block of it. The bar lighting up is the chase starting (Tyler, 2026-10-26):
on patrol only the unlit housing and painted lenses on the roof say police, and there are no lamps
or edge wash. `?coplights=classic` keeps the swing below.

It went through three shapes, and the two it left behind are the reasons for the one it has:

1. **A siren run that busted you on sight.** A scripted car crossed the map on a rail with its bar
   going and every light on its road held green (the *priority corridor*), traffic pulling over
   out of its lane, and boosting within a block of it ended the run on the spot. Being busted read
   as a rule firing somewhere, not as a cop catching you.
2. **The same run, but it gave chase.** The cruiser locked on, handed itself to the traffic model
   as one of the robbery's kind of cop, and could be outrun. That fixed the bust and exposed the
   rest: a cop car blitzing through town with its siren on from the moment it appears is not a
   patrol, and a car that is always in pursuit mode has nothing to *change* when it spots you.
3. **A patrol.** A car in traffic for the whole of its visit, and the strobe is what spotting you
   looks like. It was dark at first, and a playtest found the problem with that at once: the siren
   run had at least announced itself, flashing and washing the screen edge, and a dark patrol was
   hard to spot until it had already spotted you. Then steady, which announced it without looking
   alive. Then a slow swing (`patrolSwing` in geometry/lights.js, one cycle a second, lamps and edge
   wash at about half a chase's strength) as the telegraph, with the hard strobe as the change —
   now `?coplights=classic`. The bar is dark on patrol again by Tyler's call, trading that early
   warning for a chase that starts with the lights coming on.
   It also used to come in as a robbery's cop does, off screen as near the taxi as possible — which
   is anywhere a street runs just outside the frame, and was reported as it "popping out mid city".
   It crosses the map now.

### A car in traffic, wearing the cruiser

The patrol car is a cop car in `traffic.policeCars` from the frame it arrives — the same object
[a robbery's cops](#cop-cars-in-ambient-traffic) are, with `car.patrol` set. It queues, stops at
reds, yields and can be rammed, and while chasing it overtakes and brake-checks exactly as they do,
because those are behaviours of any chasing cop rather than of the robbery.

**What makes it *the* patrol car is the mesh.** `car.skin` in `sim/traffic.js` hands the pose the
render pass composed to a callback and collapses the car's own instance; `police.wear(car, traffic)` draws
the cruiser there instead — the fleet's own [police car](#cop-cars-in-ambient-traffic) and bar, plus two real point lights behind
the lamps, which an instanced pod cannot carry. `game/coplights.js` skips a skinned car for that
reason: it brings its own lamps. The unlit bar (housing and painted lenses) stays on the roof when
the bar goes dark as the car drives off, so it still reads as police.

Its brake, blinker and head lamps are the traffic car's own, not the cruiser's. Collapsing the
instance used to take those with the body, so the patrol drove the whole city without once braking
or signalling while a robbery's cop — the same car, as an instance — did both (Tyler, 2026-10-26).
The render pass now writes a skinned car's lamp pods through `car.skinPose` at `car.skinLamps`
(0..1, default 0 so other skins are unchanged); `sim/police.js` sets it to the cruiser's fade, so
they dissolve in and out with the body. The drive off the island after `release` goes without them.

The shell trick is unchanged and still load-bearing: the group stays visible for the whole run and
only a shell one level in is hidden, so the two lamps stay in the scene's light count at
`intensity = 0` and no lit program relinks when the cruiser comes and goes (see CLAUDE.md).

### The life of a patrol

| Phase | What it is doing |
|---|---|
| `off` | a cooldown off the difficulty ramp (`policeCooldown`, 16–30s falling to 8–14s) |
| `patrol` | crossing: in at one edge, through a corner within `PATROL_REACH` (1 block) of the taxi (`PATROL_TIME`, 25s, caps that leg), out at the opposite edge; bar dark (swinging under `?coplights=classic`) |
| `exiting` | out of traffic, driving straight off the island (`police.release`), dissolving past the slab's edge, then retired |
| `chase` | it spotted you — bar strobing at the hunting rate, driving at you; lost, it goes back to `patrol` |
| `leaving` | a robbery started (or it lost you, under `?standdown=classic`): bar dark, routed to the far corner, retired by `retirePolice` once out of sight |

**It crosses the map.** `enter` picks an axis, puts the car on the edge of the island furthest from
the taxi across it and level with the taxi along it (`enterPolice` handed that edge junction, which
still never places a car in frame), and picks an exit anywhere along the opposite edge but its
corners. The exit has to have a street running into it pointed off the map (`openExit`): not every edge
junction does, and a patrol sent to one with none lapped that corner for good. It **dissolves in** over `FADE_TIME` (0.8s): the materials use `alphaHash`, a define set
once at construction, so the car stays in the opaque pass and the AO prepass and nothing relinks when
it fades.

**It drives off the map to leave.** The out leg is routed onto the *lane* running into the ring at the
exit, pointed off the island (`findRouteOnto`), and the frame the car sets off from that hold line —
the ring is give-way, so that is the frame the ring has been judged clear — it leaves the fleet
through `retirePolice` and `police.release` carries the mesh straight on by itself, across the ring
and over the asphalt, bar as it was. The dissolve starts only once it crosses the slab's edge
(`SLAB_X/2`), so it happens over the fade skirt rather than on a road. It used to dissolve *at* the
exit junction, which is on the ring and in frame whenever the camera is near that side of town, and
was reported as the patrol "fading out mid city". The probe measures ~4s off-network. The cost: for
those seconds it is not a car in traffic, so ring traffic does not queue for it and the taxi cannot
hit it.

**The in leg goes past you, not at you**: routed to a corner within one block of the taxi — the one
of six drawn that is the **shortest route** away, re-drawn whenever the taxi drives more than
`PATROL_REACH + 1` blocks off it. Measured: the first corner that merely routed was a six-leg lap for
a cop heading the wrong way (it only U-turns in a chase — see below), and on the probe's seed that had it within three
blocks of the taxi for 25% of a patrol. Over 12 seeds with a taxi rolling dice at junctions, a
crossing takes 15–43s and comes within 40 units of the taxi on **9 of 12** at one block of reach,
against 7 of 12 at two.

**A robbery's drop-off hands it a chase.** `pursueNearest` takes the nearest of the robbery's cops
inside `ESCAPE_RANGE`, wears it as the cruiser without the dissolve (`wear(car, { fade: false })` —
it is already on screen, and it is the same body in the same livery), and starts an ordinary chase
with 1.5s of grace before a touch counts. A cruiser still driving off from before the robbery is
retired to make room: there is one cruiser mesh. See
[gameplay.md](gameplay.md#the-drop-off-the-arrest-and-the-tail).

**Lose it and it goes back on patrol** (`resumePatrol`): bar dark again (swinging under
`?coplights=classic`), chase flags off, and
on the out leg of a crossing to an exit re-picked on the far side of town from the taxi — carrying
on away from you along whichever axis it is further off, so it is not driving straight back to the
taxi it just lost. It can still spot you on the way out. Ducking into the depot ends a chase the same
way. It used to stand down after every chase, dark, and Tyler read that as "a dead patrol car"
(2026-10-15); a cop rolling round town with its lights out looks broken rather than off duty.
`?standdown=classic` keeps the old exit.

**When a robbery starts it leaves the way a robbery's cops stand down**: bar dark, routed to the
corner furthest from the taxi, taken off only once `STAND_DOWN_RANGE` clear (`SPAWN_CLEARANCE` past the timeout, never
less), through `traffic.retirePolice` — the swap-to-tail-and-retire the robbery's recycling used to
spell out inline, and which both now need because both can have cars in the fleet at once.

### Spotted, and then caught or lost

**Spotted** is the old bust's rule: boost within `SPOT_RANGE` (20, one block) of the patrol car,
engaged rather than held so the cooldown tail after release still counts. The bar comes up, the
car becomes a chasing cop (`chase = 1`, a stern chase at the taxi's junction, re-aimed per
junction). The bar, the strobe and the chirp are the whole announcement. Under `?copchat=classic`
**"POLICE / Taxi: pull over now"** also goes up in a speech bubble over its roof (`game/copshout.js`), with
`LOST_CALL` ("Lost the suspect. Resuming patrol.") when the chase ends — cut from the default on
2026-10-13 as chatter. The shout was the cop talking to the player, where [dispatch's card](gameplay-history.md#dispatch-breaks-in) is the police
talking about them. A DOM bubble projected over the car every frame, not geometry: this one has to
be read, and there is no font in the scene.

**The 🚨 in the HUD** says the chase is on for as long as it is on (`game/chasesiren.js`, Tyler's
idea, 2026-10-14): a low-poly beacon standing over the Loco Mode button (on the cash row beside the pause under `?pedals=classic`), a squared-off solid red lens
whose shader sweeps a hot spot round it, flashing once a turn as the spot swings past the camera. It pops in on the spot and is up for a [getaway](gameplay.md#the-bank-robbery) too. While
the cop is losing you (the gap held past escape range, or the taxi out of its sight) the lamp cools
with the patrol's own two counters: slower, dimmer, half faded. Lost, it spins down and fades out
over 1.2s; caught, it just pops away. The bar and the
[edge wash](rendering.md#off-screen-police-warning) are about where the cop *is*; this is the one
cue that stays put when the cop drops round a corner. Its own 60 × 44 WebGL context with its own
lights (an icon has to read at night), drawing only while it is on screen. `?chasesiren=classic`
goes without.

**Caught** is a pin ([getting caught](gameplay.md#getting-caught)): the cop touching the taxi
while it is doing under `PIN_SPEED` (3 u/s) for `PIN_HOLD` (0.75s), the clock running back down when
it is free (`createPin` in `game/patrol.js`; `touching` in `sim/collisions.js`, with `TOUCH_SLACK`
of 0.15 because off boost contact is resolved by shoving the struck car out to the envelope before
anything later in the frame can read it). A touch at speed is a **ram**: a hit like any other car's
(`onRammed` → `strike`), after which the cop holds off for `RAM_BACKOFF` (1.5s). Under
`?capture=classic` any touch is the arrest, at any speed. To make contact the
thing a chase is about, a chasing patrol sets `car.ram` and follows the taxi at `RAM_GAP` (3.9
centre to centre, 0.3 inside the envelope) instead of the ordinary following gap: a cop that queued
a car length back could only ever catch a taxi that reversed into it. It used to be a meter — within
8 units for a second of a stopped taxi, two of a moving one — and was reported as a soft fail
state: a cop filling a bar a car length back is a timer, not a catch. The run ends **Busted!**, and
the banner only waits for the camera (`BUST_BANNER_DELAY`, 2s).

**The catch is played as a ram.** A bare touch and a freeze read as the cop nudging your bumper, so
the touch fires a bump's effects on the seam (`contact` in sim/collisions.js): the starburst, the
bump recording at full gain, sparks, a dent, and the taxi knocked ~1.8 units along the hit on
util/carry.js's drag (`bustByPolice` in main.js). The probe's staged catches arrive at 3–12 u/s
closing, median ~9, so the effects read off at least `RAM_MIN_CLOSING` (10) — the end of a chase
should never look softer than a bump the player shrugged off earlier. Not the wreck's fireball: the
taxi survives being arrested.

**Ramming the cop on the pill is not caught.** It is a [bump](#bumps-and-hit-points) like any other
car — HP off, the cop knocked or launched — and buys `RAMMED_GRACE` (1.5s) in which the cop neither
arrests nor rams. Without it the bump was a bust one frame later: a boost within `SPOT_RANGE` spots
a patrolling cop on the very frame of the hit, the chase arms the touch, and the two cars are still
in contact. Who hit whom is read off the contact normal before either speed is touched
(`taxiStruck` on the bump event: the taxi brought more of the closing speed along it than the cop
did), so under `?capture=classic` a cop ramming a boosting taxi is still the arrest; by default it
is the same bump, and buys the same grace. The last bump is still the wreck.

**Lost** is the gap between the two cars holding past `ESCAPE_BLOCKS` (2.5 blocks, 50 units) for
`ESCAPE_HOLD` (1.5s) — a little inside the robbery's `LOST_RANGE`, which is "out of the picture" on
a phone at play zoom, so the cop is at the edge of the frame as it gives up. Distance *between the
cars* rather than distance *driven*, because the other reading lets a cop sitting on your bumper let
you go. The clock runs down rather than resetting when the cop closes back in. The bar goes dark,
dispatch says `LOST_LINE`, and the car leaves. `CHASE_MAX` (40s) calls off a chase neither car can
finish.

**Out of sight** is the other way to lose it: the level line from the cop to the taxi at a driver's
eye height (`SIGHT_Y`, 1.6) crossing a block for `SIGHT_HOLD` (4.5s), on its own clock that runs
down the same way. The test is `groundLineClear` in game/sightline.js, which marches the same height
field the fare board's corner test uses — no rays, and no lane centreline in six cities reads above
0 in it, so two cars on one street always see each other. Distance alone could not reward what a
chase in a grid city is actually about: a taxi that turns at every junction stays near the cop, and
on a full tank was caught 14 times in 16. With the line, 7 in 16 get away round the corners. The hold
is as long as it is because a cop that is going to catch the taxi anyway is still blind for a median
~2s at some point — mostly held at a red round the corner the taxi just took — and at 2.5s a
cruising taxi got away 7 times in 16, which ends "off the pill you get caught". The table is in
`SIGHT_HOLD`'s comment.

**Out of sight, it searches.** A blind cop drives to where it last saw the taxi — the junction the
taxi was going into, or the one after along the way it was heading if the cop was already going
into that one (`steer`, `state.searchAt`) — and, once there, drops its route and takes the
ordinary dice at the next junction. It does not re-aim at the taxi until it sees it again. Steering
at the live taxi while blind made the line a timer rather than a hiding place: the cop came round
the right corner every time. With the search, a full tank turning at every junction loses it 9
times in 16 rather than 7; a cruising taxi is caught as often as before.

**Gone to ground** is the depot. A taxi that turns in at the driveway mid-chase calls it off on the
frame the opening takes it off the road (`hideout`, called from the depot's `onArrive` in main.js):
the same stand-down as lost (`LOST_CALL` included, under `?copchat=classic`). It is no free exit — a
visit cannot be made with a rider aboard, and the taxi has to reach the mouth with the
cop still behind it, which is a touch away from Busted.

### It floors it when it falls behind

`car.pursuit` (0..1), set by the patrol each frame off the gap — nothing inside `PURSUIT_FROM` (14),
flat out by `PURSUIT_FULL` (34) — lifts the chasing cop's ceiling by `PURSUIT_LIFT` (1.15, so 25
u/s) and its pull-away to `PURSUIT_ACCEL` (24). That is over a boosting taxi's 22.1 and under the
overdrive band's 34, which the taxi only reaches on a long straight.

Reported from play without it: boost past a patrol and the chase was a blip — "Pull over!" came and
went, and the cop might never be on screen. A chasing cop at 21.7 is slower than the pill, so the gap
only ever grew: a median 4.2s to lose it whatever the tank held. The lift fixed that, and at 1.25
with the line at three blocks held 2.5s it overshot — reported as "a touch too hard". Re-swept over
sixteen staged chases per row once a touch was the bust, with the taxi driving a route across town (a
dice-driven taxi turns at random and never reaches overdrive, which is the real way out, so it
measures nothing):

| boost spent | 3 blocks / 2.5s / lift 1.25 | 2.5 blocks / 1.5s / lift 1.15 (now) |
|---|---|---|
| none | 16/16 caught | 15/16 caught, median 7.5s |
| 3s | 3/16 lost | 4/16 lost |
| 5s (a third of a tank) | 5/16 lost | **8/16 lost** — the coin flip |
| 8s | 9/16 lost | 13/16 lost |
| 15s (a full tank) | 14/16 lost | 14/16 lost, median 6.2s |

The lift turned out to be the smaller lever: at three blocks, 1.0, 1.15 and 1.25 all caught 11 of 16
on 5s of boost, because the catches that decide it come *after* the tank runs out, the cop reeling
in a taxi that nearly made it. The line is what moves them. The robbery's cops get neither the lift
nor the ram: a getaway is about the drive and they are its weather; a patrol chase is about one car.

### It turns round in the road

A taxi that boosts past a patrol the other way used to leave the cop driving on to the next
junction and lapping the block — the only thing the router can do with a car facing away from its
target, and it read as a cop that had not seen you. A chasing patrol now **U-turns mid-block**
(`UTURN_*` and `uturnWindow` in `sim/traffic.js`, asked for by `turnRound` in `game/patrol.js`).

**When:** whenever turning round saves at least two legs — the lap — on the way to the junction
after the one the taxi will next choose at, along its route (or straight on). Three earlier cuts each
measured wrong, and each is why the rule is the shape it is:

- *The taxi is behind the cop on the same road, heading away.* Lapsed within half a second on most
  staged chases: the taxi turns off at the junction behind the cop, which is exactly when a real cop
  still turns round to follow it. So the router is asked instead.
- *Priced in road* — the lane left to drive plus the legs beyond, the U-turn charged a block. The two
  sides differ by one leg as often as not, and then they break even in the middle of the lane, which
  is where the U-turn window is: the cop braked hard for the turn and was told to drive on as it
  arrived. A full tank's median getaway fell from 6.0s to 5.8s over the probe's 30 staged chases,
  most of it on chases that never turned at all. In legs, the answer does not move while the cop
  drives down the lane.
- *Aimed at the taxi's next junction.* A taxi about to turn onto the cop's road behind it counted as
  behind the cop, which turned round — and then wanted to turn back once the taxi came round the
  corner after it. Aimed one junction further, along the taxi's route, and never twice within
  `UTURN_SETTLE` (4s).

Over those 30 chases, 4 now turn round; every one catches the taxi sooner or keeps up with it
longer, and none of the other 26 changes at all. A taxi off the pill is caught in a median 6.6s
rather than 7.6s; a full tank still gets away in 6.0s. The router also says no where it should — at
the map's edge, driving on to the ring road is sometimes the shorter way back.

**Where:** mid-block, not at a junction. The cop is driving *away* from the taxi, and waiting for the
next box costs it most of a lane going the wrong way. The window on the lane is narrow — about 2 of a
12-unit lane — because both ends have to stay on the street: the arc bulges forward by its radius, so
the nose must stay out of the box ahead, and it lands on the far lane at the point directly across,
which has to be far enough back from that lane's stop line to stop from `UTURN_SPEED` (see "a car
handed back inside its own stop line" in CLAUDE.md). The cop brakes into the window on the hard
brake; one already inside it too fast to stop there drives on and asks again on the next lane.
Ordinary straight streets only — an arterial's centreline is the planted median, and a lane over the
river is a bridge deck.

**How:** the sim moves the car onto the far lane on the frame it starts and holds it at the landing
point while the render swings the body round a semicircle (`car.uturn`) at 6 u/s — a second on an
ordinary street. That puts it in the far lane's bookkeeping at once, so traffic coming the other way
sees a car ahead of it from the first frame. It lays rubber the whole way round (`copLaysRubber`).

**What it waits for** (`uturnClear`): the lane it is leaving loses sight of it on that first frame,
and nothing but the taxi is collision-tested, so the cop stands in the window until nothing will
reach the arc in the second it takes — a car coming up behind, anything in the way of the bulge,
anything coming the other way that could not stop for it, anything crossing or turning nearby. The
taxi gets two more units than anyone: a touch is the arrest, and a cop that U-turned into a taxi
driving past it would be busting the player for being overtaken. In practice the cop decides the
moment it spots a taxi coming at it, brakes, lets the taxi go by, and flips. It may arrive at up to
`UTURN_SLACK` (2 u/s) over the arc's speed: some windows are well under a unit long, and a cop that
braked into one a frame late could neither go nor stop, and had braked from 18 for nothing.

**It gives up waiting after a second** (`UTURN_PATIENCE`). In a getaway's traffic the wait had a
long tail — cops near the taxi stood 22s in all over 30 getaways for 3 U-turns — so a cop that has
stood in the window that long drives on and asks again on the next lane.

**A robbery's cops turn round too** (`wantsToTurnRound` in `game/robbery.js`), on the same rule
(`turnsRound` and `junctionAhead` in `game/route.js`, shared with the patrol), each against its own
target — the taxi for a stern cop, a junction down its route for a cut-off one — but **only within
two blocks of the taxi** (`UTURN_REACH`). Everywhere else recycling beats it: a cop driving the
wrong way past `LOST_RANGE` is swapped for a fresh one behind the taxi, which is faster than any
driving, and a U-turn costs about two seconds and keeps the cop out of that swap. Over 30 staged
getaways off the pill:

| U-turns within | U-turns | nearest cop, median | a cop within 10 | overtakes / brake checks |
|---|---|---|---|---|
| none (before) | 0 | 11.0 | 43% | 15 / 17 |
| anywhere | 41 | 12.1 | 39% | 10 / 14 |
| **40 (two blocks)** | 16 | 11.1 | 43% | 12 / 16 |
| 30 | 6 | 11.3 | 43% | 13 / 18 |

Unfenced, the chase got looser. At two blocks the U-turns are the ones the player can see, and the
getaway measures what it did before. Nothing overlapped at any reach.

`tools/probe.mjs` stages it on an empty ordinary street over four seeds: the cop turns round every
time, on a continuous arc (no jump, at most 0.12 rad of yaw a frame), inside the kerbs and out of
both boxes, at least 6 units from any car, and with no reds run after it.

### A siren gets the lights

`sirenHolds` in `sim/traffic.js`. While the patrol is chasing, the junction it is driving into — once
it is within `SIREN_HOLD_REACH` (30) of its line — reads green for its axis and red across it,
through the same layer the boosting taxi's own hold uses (and the taxi's outranks it at the one
junction they could both want). It is invisible on the lamps, like the taxi's.

It exists because the chase measured wrong without it. Over ten staged chases on a taxi off the
pill, a patrol that queued at reds like everybody else caught it **five** times: it sat at lights
for seconds while the taxi drove on, and three of the other five ran out the clock with the cop a
car length behind. The robbery found that turning every light green did nothing for its cops, and it
was right about its own question — a slower pursuer does not catch a *boosting* taxi however many
greens it gets. This one is chasing a taxi that is not boosting.

What the hold cannot stop is a car already committed to the box, and nothing but the taxi is
collision-tested, so the patrol also waits at its line for the box to be empty of anything turning
**across** it. Not of anything turning ahead of it on its own approach — that is its leader, already
followed, and counting it stopped the cop at every junction it chased the taxi through (which read as
the hold making the chase *worse*: 4 of 10).

With the hold in place a patrol catches a taxi off the pill every time; what the pill buys against
it is the table above.

### An engine on a call

`onCall` on a car (sim/traffic.js), set by `game/fire.js` from the moment the engine comes onto the map
until it parks or is sent home. It is a flag and not a fire-engine rule, so anything else with a
blue light can wear it. It takes the same hold as the patrol (`sirenHolds`, one junction a holder),
and a little more:

- **Cross traffic waits at its line**, whoever got there first, and nobody turns right on red in front
  of it. The boosting taxi's own hold still outranks it. A taxi on rails waits like any car; one
  driven by the stick can do what it likes.
- **Two junctions, not one.** It also holds the junction after the next one on its route, once that is within
  the same 30 units. A block is 14 long, so a hold taken on arriving in the lane is about a second's
  notice, and a car that had just set off was still in the box.
- **The oncoming lane too, when it turns left**, as the taxi's hold does, and until it is out of the box.
- **It slows for a box that is not going to be empty in time**, and rolls on as it clears.
- **It corners 1.6 times quicker than a box truck** (`CALL_CORNER`). At a truck's pace it ran the sign
  and then sat in the junction for four or five seconds with everybody waiting.
- **It gives up its junctions after 4 seconds standing still** (`CALL_PATIENCE`): with the taxi parked
  across the lane it wants, it would otherwise shut the crossing street for as long as the taxi stayed.

Lights off, it is a truck: going home it stops at every sign.

Measured on the shipped city over 40 calls in 24 cars, 79 junctions: stopped at 68 of them before and
11 now, nearly all of them the first junction it meets, off screen. Called to parked went from a median
12.7s to 6.8s (worst 23.8 to 14.5). The probe stages it at twelve junctions against a car that gets to
its line first, with the same engine off its call as the control.

### Pulling over for the fake siren

`sirenAsks` and `stepAside` in `sim/traffic.js`, for the shop's [fake siren](gameplay.md#parts-on-the-street). While it runs,
a car driving on the taxi's street within 44 units ahead, in either direction, moves 2.6 toward its kerb in about 0.6 s,
stops there, and drives on once the taxi is 6 past it. It is one rule with no judgement in it (Tyler: traffic behaves
consistently). It is not the real siren's `clearAhead`, which has the car in front speed off up the same lane.

These don't move: box trucks (they don't fit), cars already in a junction, cars on a bridge (there is no kerb, so they
go on to the bank and pull over there), police, and any car in the middle of a scene.

- **2.6 is what it takes to be driven past.** The brake check's pull-over is 1.5, which clears a slewed bumper; this one has
  to clear the 2.31 of two collision circles, with the taxi in its own lane.
- **A car pulled over stays at its stop line, green or not.** The first build let it go on a green, and a car in a
  junction is back in the middle of its lane: it drove out in front of the taxi it had just got out of the way of.
- **The taxi on rails stops seeing them** once they are over (`asideNow`): it neither follows nor overtakes them, and its
  Loco weave comes in and keeps to the middle.

Measured with Loco held for a minute in each of 20 cities, 26 cars, nobody steering: 226 bumps without it, 120 with it.
Nearly all of what is left is cars turning across a junction, which the siren leaves alone.

### What went with the siren run

The priority corridor (every light on the cruiser's road held green), the pull-over and panic
reactions to a passing siren, the cruiser's dodge, the jog, `policeRoads()` and the holds on
roadworks and the drawbridge that read it, and the arming inset that kept a fading-in cruiser from
busting anyone. All of it existed because the cruiser was a scripted car that could not queue, stop
or be hit, so everything else had to get out of its way. A car in traffic does those things itself.

The pull-over survives for the one case that still needs it: an oncoming car moving over for a cop
slewed across the road on a brake check (`laneBlocks`, `blockPulloverFor`).

**A robbery and a patrol share the fleet** (`policeCars` is the instance buffer's police block).
Everything in `game/robbery.js` that walks the fleet walks `fleet()`, which leaves out `patrol`; a
robbery's `raiseAlarm` clears only its own cars. A cruising patrol drives off when a robbery starts
(`blocked`), no patrol comes in while a robbery's cops are on the road, and a robbery waits out a
patrol that is chasing (`busy`). And `setCarCount` no longer stops growing the city while police
are out — the patrol is out for much of every run — but slots the new car in at the head of the
police block, moving that cop to the end, so the block stays contiguous.

### Making room for a shift

Arcade's shifts set the *ordinary* traffic with `fitCarCount(n)` (police and guests left out of the count),
where `n` is 12 less the cops and robo-taxis the shift brings, 6 at the least ([the shift
plan](gameplay.md#the-shift-plan)). It moves one car a call: up as `setCarCount` does, down by `retireCar`,
which takes the car furthest from the taxi and never one nearer than `SPAWN_CLEARANCE`, the distance cars
arrive at. Only a car plainly driving down a lane goes (not staged, wrecked, routed, skinned or mid-pass),
and never a truck, because the flatbed is one. The last ordinary car fills the hole in the instance buffer
and the last cop fills that one's slot, so the police stay a block at the tail.

The room a robo-taxi takes was measured headlessly: 10 cities, a taxi on Loco driving random trips for
130 s, and how many cars were within 20 units of it at any moment.

| Ordinary cars | Robo-taxis | Cars near the taxi | Traffic standing still |
|---|---|---|---|
| 22 | 0 | 1.27 | 14.6% |
| 22 | 4 | 1.49 | 16.6% |
| 18 | 4 | 1.28 | 17.2% |
| 16 | 4 | 1.16 | 16.2% |

A robo-taxi halts for riders and at the all-way stops, so while the road ran 22 vehicles each took 1.5 cars
off. At 12 in all they swap one for one.
