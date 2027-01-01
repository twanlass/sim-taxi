# Architecture

> **The grid has two counts.** `GRID_I` is the highest `i` line index and `GRID_J` the highest `j`,
> and they are not the same number: the city is six block rows tall against five columns, because
> one of the rows is the river ([river.md](river.md)). `lineCoord` split into `lineX`/`lineZ` with
> them, since the city is centred on the origin on both axes and the half-spans no longer agree.
>
> `GRID`, `SPAN`, `HALF_SPAN` and `lineCoord` were **deleted rather than aliased**. An ESM named
> import of a missing export fails at link time, which is what forced all 133 call sites to be
> looked at instead of silently keeping the old meaning — and the split shipped as its own commit
> with both counts still at 5, so `npm run check` was a control on it rather than a hope.

## Module map

```
src/
  main.js               wiring + the frame loop + HUD. The only file that knows about all systems.
  palette.js            every colour in the game, named

  city/                 the world, generated once at startup
    grid.js             coordinate system, direction encoding, legal moves
    curves.js           lines and arcs, arc-length parameterised — offset, trim, sample
    roadnet.js          the road network: nodes/edges in, lanes/turns/signals/blocks out
    layout.js           decides what each block *is* (density, parks) before anything is built
    ground.js           roads, kerbs, block surfaces, crosswalks
    buildings.js        one merged mesh of blocky towers
    props.js            trees, street furniture
    pond.js             the one duck pond: which park it lands in, and the water itself
    garage.js           the taxi's depot: which block it takes, and the roller door on the front
    bank.js             the city's one bank: which lot it takes, its portico, and where its door is
    burgerjoint.js      the burger joint: its block, its drive-through lane, and the turning sign

  sim/                  things that move on their own
    traffic.js          signals + car physics + the single routing branch. The largest file.
                        Cars drive lanes off the road network; `car.s` is arc length along one.
    police.js           the patrol cruiser's look: mesh, light bar, lamps; worn by a traffic car
    collisions.js       taxi-vs-car impact test — always shoved apart, charged only on boost; the last bump wrecks both

  game/                 the player's layer
    fares.js            fare state machine, spawning, scoring
    difficulty.js       the ramp: one scalar, and every knob hung off it
    route.js            Dijkstra over the road network's lanes, road-hierarchy weights
    routeline.js        the route band painted down the taxi's lane
    pick.js             raycast tap picking (pointerup for a finger, click for a mouse)
    sightline.js        which kerb corners the camera can see, settled once per city
    farepointers.js     edge arrows — every off-frame rider, or just the drop-off while carrying;
                        tap one on a phone to ride the camera to it
    riderfinder.js      the HUD chips that used to do that job, now behind `?chips=on`
    taxifinder.js       the chip that comes up when the taxi is off-frame — tap to ride back to it
    taximarker.js       the yellow triangle over the taxi while no rider is aboard
    faremarker.js       the fare clock, as a physical object: kerb, flight, taxi
    selectpop.js        the swell-and-settle curve a tapped rider and their crystal share
    boost.js            crazy-taxi duty cycle (a pure clock, no scene knowledge)
    boostmeter.js       how the fuel meter reads while it refills — overfill, glow, leading edge
    fuelarc.js          the fuel gauge's tapered band round the gas button, as SVG outlines
    energybits.js       the sparks a drop-off throws from the taxi into the fuel meter
    camera.js           fixed 3/4 orthographic camera
    scene.js            scene, sun, hemisphere fill, sky shader, distance haze
    daylight.js         hour → lighting curve, and the clock that can drive it
    debugpanel.js       the ⚙️ tweak panel
    skidmarks.js        rubber ring buffer
    dust.js             instanced dust puffs
    blast.js            the crash detonation whole — shockwave, fireball, shards; one per wrecked car
    flames.js           the tailpipe bark on the press that engages Loco Mode
    locoflame.js        the flat stylized plume that burns out of it for the whole hold
    airtrails.js        the wind off the taxi's back corners through Big Air's barrel roll
    wreckage.js         wrecked bodywork left on the road — carried out, crumpled, scorched, kept
    vanish.js           shrink-and-fade for the same, now only the passing lab's ending
    carghosts.js        occluded-only outlines on the traffic nearest the taxi, faded in with boost
    flyover.js          the ambient plane that crosses the city every so often — scenery, nothing more
    chopper.js          the helicopter that lands on the city's rooftop helipad, idles and leaves
    flatbed.js          one truck carries crates, hits fake bumps, drops them; anything can smash them
    ramptruck.js        two parked flatbeds a city with the bed tilted down as a ramp: where, the cones, the capsules
    fencesmash.js       the wooden fences the taxi drives through, board by board; city/fences.js places them
    hydrants.js         the fire hydrants the taxi knocks off, and the water; city/hydrants.js places them
    boxspill.js         a rammed box truck's doors burst open and crates pour out, more for a harder hit
    birds.js            the flocks: walk the grass or a rooftop roost, startled up by the taxi, come back; two per city
    pigeonkeeper.js     the rooftop pigeon keeper and the flock they send up; city/pigeonloft.js picks the roof
    neighbors.js        the people who are only passing: walkers, shop lines, park benches
    ducks.js            the birds on the pond: paddle, sit, dabble, never leave
    clouds.js           the weather ringing the island — placed on the screen, never over the city
    rain.js             `?rain`: overcast grade, wet mirrored streets, rain, splashes, drops on the lens
    storm.js            `?storm`: the clock that runs a storm across the afternoon and back
    squall.js           the default weather: one rain cell crossing a sunny city, and the wet trail it leaves
    citylights.js       lit windows, street lamps and the taxi's headlights, switched on by the storm
    robbery.js          the bank robbery: who gets in outside the bank, and the cops that come with them
    arrest.js           the robbery's drop-off: the cops circle the robber on the corner and take them in
    patrol.js           the patrol cruiser's life: across town edge to edge, chase, caught or lost, out
    copshout.js         "Taxi: pull over now" over the patrol car's roof when it spots the taxi (`?copchat=classic` only)
    speech.js           the one speech bubble: pinned on its target, waiting at the edge when it's off frame
    repairclip.js       the depot's tip card clip: a smoking taxi tapped in for repairs and back out clean
    radio.js            the dispatch bubble that says the fare who just got in is a robber (?copchat=classic)
    robberline.js       the robber's line: the world stops, the taxi is spotlit, the robber shouts
    coplights.js        the red and blue a cop car throws on the road while a robbery runs
    cashtrail.js        banknotes out of the back of a boosting getaway
    cashstack.js        the pile of notes beside the cash counter, and its sway in corners
    opening.js          the opening vignette: camera onto the garage door, door up, taxi out
    garageroom.js       a visit to the garage shop: the room, the lift, trying parts on, paying
    garagecards.js      its menu: the hand of upgrade cards (garagebill.js is the paper invoice)
    drivethru.js        who pulls into the burger joint, what they do in there, how they leave
    burgerrun.js        the secret: a tap on the joint sends the taxi through it for a splash of boost
    runend.js           the run-end blackout: stats counted out, then initials, then the table
    polaroid.js         the run-end card's print: one frame of the ending, copied off the canvas
    highlights.js       the highlight reel: spots the run's best moves, keeps them off the tape, cuts them together
    reelframe.js        what the reel plays in: the card's frame, and the whole screen on a tap
    reelshare.js        the reel as an upright video with the game's name on it, and the panel that shares it
    highscores.js       the local top five — localStorage is the whole backend
    homescreen.js       the iOS-only "add it to your Home Screen" screen; parks the run while up
    titlescreen.js      Play / Settings / Credits over the city; parks the run until Play
    titlewords.js       Those words as letters standing in the streets, and the buttons laid over them
    titleanim.js        How each of those letters comes and goes
    titletrack.js       Whether the L is in front of one
    titlespots.js       Where in this city they can stand and be read; pure, swept by tools/titlespots.mjs
    titlereel.js        ?titlecam=reel's backdrop: jump cuts round the landmarks, a dip to black between
    settings.js         the title screen's remembered settings: the two volumes and the tips
    pause.js            the HUD's ⏸ and the screen behind it; stops the frame loop dead

  geometry/             one-off models, all procedural
    taxi.js  wheels.js  diamond.js  targetring.js  marker.js  riderdiamond.js
    person.js           the figure everybody is: createPerson, and the poses
    people.js  blockperson.js  blockmoves.js   who they are, the one skinned mesh, how they move
    plane.js bird.js helicopter.js cursebubble.js cloud.js crate.js

  util/
    rng.js              seeded RNG (mulberry32) + value noise
    geo.js              vertex-colour baking, jitter, shared prop material
    shot.js             URL parameter parsing (?seed= ?run= ?cars= ?shot=)

tools/                  headless test + screenshot harness — see docs/testing.md
```

The dependency direction is one-way: `city/` knows nothing about `sim/`, `sim/` knows nothing
about `game/`, and only `main.js` knows about everything. The one deliberate exception is
`city/layout.js` calling `configureSignals()` in `sim/traffic.js` — the layout decides which roads
are arterials, and that has to reach the signal model.

## The frame loop

`main.js` runs one `requestAnimationFrame` loop with a `dt` clamped to 0.05s, so a background tab
or a stall can never teleport a car through a junction.

The loop's one early exit is the pause button: while it is set, `frame()` renders and returns
before a single `update()`, so nothing in the game advances at all. See
[gameplay.md](gameplay.md#pause) for what that has to be careful about.

Order matters in three places:

```js
boost.update(dt);                      // 1. decide whether the taxi is boosting this frame
traffic.taxi.boost = boost.isActive();
skids.update(dt); dust.update(dt); daylight.update(dt);

traffic.update(dt);                    // 2. cars move; the chasing patrol's siren hold is set inside

const event = fares.update(dt, traffic.taxi);   // 4. arrival is judged against settled positions
```

1. Boost state is pushed onto the taxi *before* the sim reads it, so activation takes effect the
   same frame the button is pressed.
2. The two signal holds — the boosting taxi's and the chasing patrol's — are set at the top of
   `traffic.update`, before any car reads a signal, so neither lags a frame behind the car it is
   for. The patrol itself (`patrol.update`) runs after the physics, like the collision check.
3. Fares resolve last, against positions that are already final for the frame.

`fares.update` returns the frame's events as `{type, fare}` objects (`'spawned'`, `'pickup'`,
`'delivered'`, `'failed'`) rather than firing callbacks. The fare system therefore has no reference
to the taxi mesh or the HUD — `main.js` translates the events into all of those. It is
a list rather than one value because two fares run at once and more than one thing can resolve in
the same frame.

## Seeding

Two independent seeds, and keeping them separate matters:

| Seed | Controls | URL | Default |
|---|---|---|---|
| **city seed** | layout, buildings, props, parks, arterials | `?seed=` | `296`, the native app's (shot mode pins `71624`; `?seed=random` rolls one) |
| **run seed** | car spawns, fare spawns, police timing | `?run=` | random each load |

Every load is the same city with a fresh situation on it. `?seed=N` plays another map and
`?seed=random` rolls one — the accepted seed is logged to the console on every load
and mirrored to `window.__taxi.seed` so it's easy to grab. Shot mode always pins the city seed
so review screenshots don't shift under a change unrelated to the layout.

`main.js` also runs a connectivity check after `createLayout` and rerolls the city seed if the
random park closures happen to strand part of the map — the fare loop depends on `findRoute`
never returning null, so a bad seed can't be allowed to reach the meshers.

Within a seed, every generator draws from its own offset stream:

```js
createLayout(makeRng(seed));
createGround(makeRng(seed + 11), layout);
createBuildings(makeRng(seed + 22), layout);
createProps(makeRng(seed + 33), layout);
createTraffic(makeRng(runSeed + 44), ...);
```

This is deliberate. A single shared stream means adding one `rng.range()` call inside the building
generator reshuffles every park and every car — you change one thing and the whole city moves,
so you can't tell what your edit actually did.

## Installability and offline support

`public/sw.js`, registered from the top of `main.js`, guarded by `!import.meta.env.DEV` — skipped
under `npm run dev`, where Vite rewrites module URLs on every change and a worker caching those
responses would serve stale code back mid-session. It only runs against a real build (`npm run
build` + `preview`, or the deployed site).

The worker's job is one thing: a Home Screen launch has to work with no connection, which nothing
gave it for free. The city is generated in code (see the docs index), but the *shell*
— `index.html` and the Vite-built JS bundle — still has to be fetched over the network on first
paint like any other page, and a browser that fails that fetch offline just fails to load.

**Two cache strategies, split by request.** Navigations (`index.html`) go network-first, so a tab
open online always sees the latest deploy, falling back to the cached shell only once there is no
connection. Everything else — the hashed `/assets/*` bundle Vite fingerprints per build, the icons
— goes cache-first: those filenames are content-hashed and therefore immutable, so a cache hit is
always correct.

**The hashed bundle is precached at install, not left to the fetch handler.** The shell's own
`<script>`/`<link>` requests, on the load that registers the worker, race the worker's own install
and are not guaranteed to be intercepted — a device that was only ever online for one visit could
still come up empty offline otherwise. Since the bundle's filename isn't known ahead of time, the
install step fetches `/index.html` fresh, regexes the real `/assets/...` paths back out of it, and
caches those alongside the static shell files (icons, `manifest.webmanifest`). It then reads each
of those scripts for the `assets/...` names *they* carry, because the game itself is not in the
page: `src/boot.js` is the page's entry and imports `main.js` dynamically behind the startup screen
([gameplay.md](gameplay.md#the-startup-screen)), so the game's chunk is named only in the entry
chunk's preload list. That is what makes a single online visit enough.

`public/manifest.webmanifest` names the app and its icons for platforms that read one (Android /
desktop Chrome and Edge use it for their own install prompts); iOS ignores it and relies on the
`apple-mobile-web-app-*` meta tags in `index.html` instead — see
[the "Add to Home Screen" screen](rendering.md#the-add-to-home-screen-screen) for how installing on
iOS actually gets suggested. `netlify.toml` sets `Cache-Control: no-cache`-equivalent headers on
both `/sw.js` and the manifest, the same as `index.html` — they're the other unhashed files a new
deploy can change, and a long-lived CDN or browser cache on the worker script itself would hide
every future update behind it.

Checked in `tools/smoke.mjs` against a built preview: the page has to end up controlled by the
worker, and a reload with the browser's own HTTP cache disabled and the network taken offline still
has to boot the game — disabling the HTTP cache is what makes a pass mean the worker's Cache
Storage actually served it, rather than Chrome's ordinary disk cache papering over a worker that
isn't caching anything.

## Testing hooks

`main.js` exposes `window.__taxi` with `traffic`, `boost`, `skids`, `police`, `fares`, `daylight`,
`routeTo`, `findRoute`, `isSelected`, `flyover`, `chopper`, `flocks` (every park flock, in build order), `clouds`, `robbery` (the bank event, null in shot mode and on a city with no bank) and `redraw`. The headless tools in `tools/` drive the game
through this instead of through the DOM, which is what makes the whole suite run in about a second.

`redraw()` draws one frame on demand. Shot mode never starts the render loop — it warms the sim,
renders once and stops — so a shot poked from the console or over CDP keeps showing the frame it
froze on. That is what makes a frozen framing reviewable at states the shot list doesn't cover: set
a fare's clock, `redraw()`, capture.

`?shot=` puts the app in screenshot mode: it freezes the day/night cycle, hides the HUD, warms the
sim forward to a specific moment (mid-pickup, mid-patrol), then sets `document.body.dataset.shotReady`
for the capture tool to wait on.
