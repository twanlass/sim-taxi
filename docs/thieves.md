# Rider Fumble

Named by Tyler, 2026-12-29; it was Fare Thieves until then, and the page, the files and the launch argument
still say `thieves`.

`/thieves/`: two to four players on one screen, stealing each other's riders. A web prototype of a
local multiplayer mode for the Apple TV (Tyler, 2026-12-26), kept on a page of its own so that it can
be judged with friends on a couch. It is not linked from the web game. The app has it on its title
menu, for a table of controllers on the Apple TV and for one player against robots on an iPhone:
[native.md](native.md#rider-fumble-two-to-four-taxis).

## The round

Two minutes, most cash wins. There is always one fewer rider than cabs, up to two, so somebody has to
steal. Drive through a rider to pick them up and through their ring to drop them off, at any speed.
Touch another cab and whoever is aboard pops out of the roof, and **anyone** can have them.

**The fumble.** The rider comes loose like a fumbled football (Tyler, 2026-12-26: "the rider bounces a
little farther away (or based on impact speed) … that way you can re-capture the rider if you fumble").
The harder the hit the farther they go, they touch down three times, each bounce kicks off its own way
and walls send them back. Nobody can have them before the first bounce, and from then on anybody can
scoop them up in mid-tumble, the cab that lost them included.

| Rule | Number | Where |
|---|---|---|
| A touch fumbles | any speed, whoever hit whom; not in the first 0.7 s aboard | `HOLD` |
| A rider pays | $20, plus $10 for every time they were stolen | `BASE_FARE`, `STEAL_BONUS` |
| A fumble carries them | 9 units off a tap, up to 27 | `FUMBLE_MIN`, `FUMBLE_MAX` |
| The gas | the solo game's: Loco, flames and all, bottomless | `LOCO_V` |

The first game with two people on the TV set both of the last rows (Tyler, 2026-12-26). A ram had to bring
8 u/s and more than the carrier did, which read as "you really have to hit another taxi hard"; and Loco was
a button of its own on a 2.4 s tank that took 6 s to fill, so the gas gave no flames and Loco mostly gave
nothing. The defence now is to stay out of reach. Only a hard hit (closing at 14 u/s) slows the clock, and
only one that brings 8 stuns. The robots go flat out in spells, so a player holding the gas gets away.
Traffic, walls and other cabs cost no health. There are no shifts, shop, repairs or cops.

## The camera

One picture for everybody (Tyler: "maybe the camera can zoom and frame the cabs when come closer
together on screen?"). `src/thieves/framing.js` puts a box round every cab, half a second ahead of each,
and any rider or drop-off within 34 units of one, and fits the screen to it: a half-height of 25 for a
chase, up to 72. Opposite corners of the island need 51, about the game's own play zoom (52). The strip
under the score cards counts as outside the frame. It opens
fast and closes slowly, and the view never turns. A goal outside the frame becomes a tag on the edge.
The island's edge is drawn in to 5.5 units past the ring road (`EDGE_REACH`; the solo game's is 20), so
nobody drives or is thrown out into the fog.
Split screen would draw the city twice, and the 2017 Apple TV has no frame rate to spare for that.

## The files

| File | Owns |
|---|---|
| `src/thieves/match.js` | The rules: cabs, riders, rams, the clock. No page, no meshes |
| `src/thieves/bots.js` | The robot in an empty seat, driving through the same stick and pedals |
| `src/thieves/framing.js` | The shared camera |
| `src/thieves/spots.js` | Where riders stand: the game's kerb corners that the camera can see |
| `src/thieves/seats.js` | Controllers, and the keyboard as two players |
| `src/thieves/city.js` | The game's city, in main.js's build order, less what a solo run needs |
| `src/thieves/hud.js`, `cab.js`, `main.js` | The cards and tags, the paint, the page |

Every cab is Joystick mode itself (`createFreeDrive`) on a car of its own. The first is the traffic
model's taxi and the rest are guests in it (`enterGuest`), so ambient cars queue behind all of them.
Cab against cab is `ram` in match.js: free driving owns its position, so a knock goes through its
`shove` rather than being written on the car. Cab against traffic is the game's own collisions.

The page draws with WebGL (`WEBGL_ONLY_PAGE` in `src/util/gpu.js`), and the drawbridge stays shut.

## Playing it

| | Steer | Gas | Brake / drift | Join |
|---|---|---|---|---|
| Controller | left stick | ✕ or R2 | □, L1, R1 or L2 | ✕ |
| Keyboard, left | A, D | W, or either turn key | S | Space |
| Keyboard, right | ←, → | ↑, or either turn key | ↓ | Enter |

The join button pressed again starts. Robots fill the rest, and the button beside Start sets how many
cabs there are. `?seed=` pins the city.

## Checking it

`node tools/thieves.mjs` plays whole rounds with robots in every seat: riders get delivered, the cash
adds up, no cab leaves the frame or ends inside a wall, and the steal rule holds staged. In the page,
`__thieves.freeze()` stops the loop and `__thieves.advance(dt)` then `.draw()` steps it.
