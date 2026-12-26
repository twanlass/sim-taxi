# Fare Thieves

`/thieves/`: two to four players on one screen, stealing each other's riders. A web prototype of a
local multiplayer mode for the Apple TV (Tyler, 2026-12-26), kept on a page of its own so that it can
be judged with friends on a couch before any of it is ported. It is not linked from the game.

## The round

Two minutes, most cash wins. There is always one fewer rider than cabs, up to two, so somebody has to
steal. Drive through a rider to pick them up and through their ring to drop them off, at any speed.
A ram pops the rider out of the roof, onto the road nearby, and **anyone** can have them.

| Rule | Number | Where |
|---|---|---|
| A ram steals | the hitter brings ≥ 8 u/s, and more than the carrier does | `STEAL_V` |
| A rider pays | $20, plus $10 for every time they were stolen | `BASE_FARE`, `STEAL_BONUS` |
| The robbed cab cannot pick up again for | 2 s, the throw included | `VICTIM_LOCK` |
| Loco | 2.4 s of tank, 6 s to refill | `LOCO_SECONDS`, `LOCO_REFILL` |

The second half of the steal rule is the defence: a carrier who turns and hits first keeps the rider.
Traffic, walls and other cabs cost no health. There are no shifts, shop, repairs or cops.

## The camera

One picture for everybody (Tyler: "maybe the camera can zoom and frame the cabs when come closer
together on screen?"). `src/thieves/framing.js` puts a box round every cab, half a second ahead of each,
and any rider or drop-off within 34 units of one, and fits the screen to it: a half-height of 25 for a
chase, up to 72. Opposite corners of the island need 51, about the game's own play zoom (52). The strip
under the score cards counts as outside the frame. It opens
fast and closes slowly, and the view never turns. A goal outside the frame becomes a tag on the edge.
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

| | Drive | Loco | Brake / drift | Join |
|---|---|---|---|---|
| Controller | left stick, R2 gas | ✕ | □, L1 or L2 | ✕ |
| Keyboard, left | WASD | Space | S | Space |
| Keyboard, right | arrows | Enter or right Shift | ↓ | Enter |

The join button pressed again starts. Robots fill the rest, and the button beside Start sets how many
cabs there are. `?seed=` pins the city.

## Checking it

`node tools/thieves.mjs` plays whole rounds with robots in every seat: riders get delivered, the cash
adds up, no cab leaves the frame or ends inside a wall, and the steal rule holds staged. In the page,
`__thieves.freeze()` stops the loop and `__thieves.advance(dt)` then `.draw()` steps it.
