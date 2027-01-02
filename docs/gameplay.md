# Gameplay

## The startup screen

`src/game/splash.js`, entered from `src/boot.js`. A cold start is black from its first frame — the
iOS launch screen, the web view and the page (`html.booting`) are all `PALETTE.splashVoid` — until
the splash's own small module has loaded, and then **ROCKET RIDES** stands in the black, whole, for
as long as the game takes to load (`WAIT_LOGO`; on an iPhone that was ~5 s of plain black), in big white extruded letters set in the game's own Space Grotesk Bold (`game/splashlogo.js`), seen from a low side-on camera (15° up)
and turned a little so the grey sides of the extrusion show. The word sits dead centre in the frame and the road three quarters of
the way down (`splashAim`, `logoBase`): the camera aims half a frustum above the road and the word stands as high as it takes, so
it stands 4 units up on a phone and 1.7 on a desktop. Once the game is up the word stands a beat
longer (0.3 s, `WAIT_START`) and the taxi falls out of the sky straight down through it: the scene drops into slow motion for
a tenth of a second on the frame the car hits the top line (sparks, a crash), the letters it struck
are driven down and out, and the **Big Air landing** on the asphalt that has faded up beneath (the
dust ring, the pale shockwave, sparks off all four wheels, a hard shake) blasts away the rest. The
pieces rain down and lie flat. The taxi falls with a bare roof; as it comes down off its first
bounce its **roof sign pops up** — the fare drop-off's pop, a forward flip out of the roof — and lands
on the frame the burnout starts (`SIGN_POP_AT`), the cab saying it is open for business
(`?splashsign=classic` keeps the sign on the roof the whole way). It also comes down wearing **one part
from the garage shop**, a different one each load ([below](#the-shop-part-it-comes-down-wearing)). The taxi bounces twice and sits for a beat (`SETTLE`), then does a
**burnout** (`BURNOUT`, 0.7 s): it squats on its back axle and shivers, smoke pours off the back
tyres and rubber goes down under them — the race start's burnout at this camera's scale
(`?splashburnout=classic` skips it). It lands turned 20° toward the camera (`LAND_ANGLE`), so the
headlights and grille show, and **steers left out of it**: the front wheels go over as it settles, the
burnout swings the tail round about the front axle for two thirds of the angle (`SWING`), and the
launch drives off the rest along its own nose, straight by the frame's edge
(`?splashangle=classic` lands side-on and leaves in a straight line). Then it lights **Loco Mode** and leaves on its back wheels, laying rubber and bowling the wreckage in its path ahead of it, off the
right edge of the frame. Once it is fully gone, flame and all (`exitTime`), the patch holds for a
second (`HOLD`) and then fades to the title screen. About 5.4 s on a phone; a tap anywhere skips to
a quick fade, and a player with reduced motion gets the fade alone.

**The patch is the city's own asphalt.** Aggregate, repair patches and the crack network, as the
roads draw them, but ported to GLSL in `game/splash.js` and fed the same `PROC_DEFAULTS`
(`city/procdefaults.js`), because the splash runs on its own small WebGL renderer before the game
is imported and pulling TSL into the boot chunk would cost the black screen it exists to cover.
The port has to follow `asphalt()` in `city/procmat.js` by hand (`?splashroad=classic` is the old
grain).

**The letters are the font's own outlines, cut into the pieces they break into.**
`tools/logo-glyphs.py` bakes the shipped woff2 at weight 700 into `game/logoglyphs.js` (data, not a
font loader, with each curve flattened to nine facets, under 7° a turn, so none shows in the outline). The
walls share a normal across any turn under 35° (`SMOOTH_COS`), so a bowl shades round, while the
letters' corners, their break faces and the edge between face and side stay creased. Each glyph is then cut by two straight lines
at angles of its own and every connected run of each cell is extruded as a slab — 49 pieces in 11
letters — so a letter breaks along a clean line. **A letter nobody has hit is drawn as one uncut slab**,
and its pieces take its place on the frame the first of them is knocked loose (`isWhole`): slabs that
only touch let the black through in pinholes, a dotted crack across every letter before anything had hit
it. The debris is a pure simulation the probe
walks through the real timeline: the car meets the word before it lands, every piece comes loose,
none goes through the floor, all lie still by the fade. The letters are lit by a neutral light of
their own rather than the scene's warm afternoon sun, under which pure white came out tan.
`?splashlogo=classic` is the drop without the logo.

**It has sound where sound is allowed** (`game/splashsound.js`): a crash through the logo, the Big Air landing on the slam, a
bump on each bounce, and the Loco press (launch, the activate's roar, a skid for the burnout) as it
leaves, the roar fading as the car clears the frame. The game's own recordings at the shipped mix,
under the player's mute and effects slider. It has to play before anyone has tapped, which a
browser will not allow, so it makes its own context at once and stays silent unless that context
is running: in the iOS app it is (the shell lifts the gesture rule), in Safari it never is, in
Chrome only on a site the player already uses a lot. `?splashsound=classic` is the silent drop.

**It covers the load without animating during it.** `main.js` builds the city in one synchronous
task (13 s of one long task under headless SwiftShader, nothing in between), so nothing on the page
can move while it runs — but a canvas keeps its last presented frame however long the page is
busy, so a *still* can cover it. `boot.js` builds the splash first — its renderer, its scene and the
effect pools it borrows from the game — draws the whole word once, waits two animation frames for
that frame to reach the screen, and only then imports the game behind it. `?splashwait=classic` is
the load as it first shipped: black throughout, then the letters popping up out of it one at a
time once the game is in. When the game is up, the
city draws a few frames behind it (`WARM_FRAMES`) so its first-frame shader links land where they
cannot stutter anything, and then the drop plays with the city skipping its frames
(`splashCovers()`, read at the top of `frame` in main.js). The fade reveals the last of those warm
frames, still on the city's canvas, and the city picks up when the screen is gone.

**A load bar under the word says how far the load has got** (game/loadbar.js). A first launch after
a new build is the long one — iOS has no shader pipelines cached — and a still word reads as a hang.
Measured headless, the boot is three stretches: the city build (~1.3 s, one synchronous task), the
shader links `renderer.compile()` queues (2.7 s, the biggest), and the warm-up draw that builds every
pipeline (game/warmup.js). The bar is a thin flat track in `loadTrack` filling with the taxi's
yellow, and it is honest about each stretch the only way that stretch allows. During the city build
no script can run, so it gets one compositor animation before the import starts — a creep that eases
towards a quarter and never arrives, which keeps moving because a transform animation runs off the
main thread. The links are polled a frame at a time (`awaitPrograms`), counting programs done where
the browser has `KHR_parallel_shader_compile` and leaves the page free while they link. The warm-up
is drawn in ten slices a frame apart (`warmFirstDrawsInSteps`), each slice alone, balanced on new
materials, each moving the bar its share across its own blocking draw. Slicing costs nothing
measurable: 5.3–6.2 s to `taxi:ready` against 6.4 s for the one-frame warm-up, headless. `boot.js`
now waits on main.js's exported `ready` rather than the import itself, so the drop starts once the
warm-up is done. It shows on every load behind black, fades in after 0.4 s so a quick load never
flashes it, and `?loader=classic` is the load without it, warm-up in one frame.

Under the bar a caption says what the load is "doing", in the run-end screen's "Tap to continue"
style (white, 0.62, breathing to 0.32 — an opacity animation, so it keeps breathing through a
block). "Paving the streets…" for the city build, "Mixing the paint…" while links are counted, and
during the warm-up a line for something in the slice actually being drawn (`SLICE_LINES` in
game/loadbar.js, keyed by scene-child name), with `SPARE_LINES` for a slice with nothing nameable.
Each step is announced and *then* given two frames before its slice blocks; announced on the frame
before, it was painted only after the slice it described had finished.

**It is built before the game is imported on purpose.** `propMaterial()` bakes the AO and
cloud-shadow switches into the shader at creation, and `main.js` throws them as it boots: a taxi made
afterwards would sample the city's SSAO buffer at whatever pixel it stood on. Built and compiled
first, it is the plain car.

**Where it plays.** Every cold start. Not wherever the title screen would not be either — shot mode,
`?dev`, `?title=off`, a "Play again" or Quit (both on the same page, [Play again](#play-again); under
`?rerun=classic` both reload, Quit with a one-shot `simTaxi.skipSplash` in sessionStorage so it lands
on the title without the logo) — and not on **`?splash=classic`**, which is the
old load: straight into the game, though the page is still black rather than sky until the city has
drawn. The drop itself is walked in `tools/probe.mjs`: the body never dips into the road, and the
car starts above the frame and is gone, plume included, at `exitTime` at a phone, a square and a
desktop aspect, under both cameras. **`?splashcam=classic`** is the first cut's camera instead: the
game's own 33° three-quarter view, with the car leaving off the top right.

### The shop part it comes down wearing

`game/splashparts.js`. One at random off the shop's own list
(`PARTS` in `game/upgrades.js`, so a part added there turns up here by itself), and never the one the
last load had (remembered in `localStorage`). The car is the game's own taxi and wears it through the
same `setParts` as a run, and each part has something to do: the boxing glove punches as Loco lights,
the goose screams on the way down, looks at the camera while the car sits and screams again on the way
out, the magnet rocks, the ejector seat springs, the disco ball turns and throws the gold stars it throws on the
street (`createSplashStars`, a little quicker because the car is on screen for about 3 s), the chameleon paint shifts, the
chrome wheels spin at the back through the burnout, the hats lift off the roof and land late, and the hot rod motor's Loco
flames come out of the side pipes, and the rocket engine lights as Loco does. All of it is worked out from the timeline's clock (`splashPartPose`), so a
held still and a live drop agree. It is **only for show**: the run starts in a stock taxi. Handing the part over
for the first shift would be giving away an $8 to $100 buy, which is a balance change. `?splashpart=<id>`
picks one, `?splashpart=classic` is the bare taxi.

## The title screen

`src/game/titlescreen.js`, in `#title-screen`. A load opens on **Play, Settings, Credits**, and the
three words are part of the city: big extruded letters standing in its streets, lit by its sun,
throwing its shadows, with buildings in front of them and traffic going by either side
(Tyler, 2026-12-28). No HUD, no ⏸, no riders. `?titlewords=classic` is the flat list down the left
that they replaced, over [a camera sliding across the city](gameplay-history.md#the-title-screen);
`?titlecam=reel`, `?titlecam=classic` and `?story=classic` (which needs four words) use the flat list too.

**Every city is different, so the spots are found, not placed** (`planTitleWords`, game/titlespots.js,
pure). A word stands along the middle of a street, on the line between the two directions, so nothing
drives through it: `TRACK` is what a wide truck needs either side. PLAY is a block and a half long and spans a junction,
so the street crossing under it is shut while the title is up (`setClosedLanes(…, 'title')`) and
whatever was on it is dealt somewhere else before the letters rise. Each spot is scored on how much of
the word the camera sees past buildings, trees, the L and the parked ramp trucks, and on how near the
garage it is, since Play ends at the garage door. The small ones are placed off Play by `LIKES`:
Settings below it and Credits off to the right on a wide screen, both below it on a tall one. Credits
stands along a far kerb rather than down the middle, and would most like the river lawn's (where Tyler
drew it). That kerb has a bike lane, so there it stands in the car lane between the bike lane and the
planted median, and that lane is shut along with Play's; along a kerb with no bike lane it takes the 0.6 units the cars
leave, and nothing is shut. A city with no room
gets the flat list.

**Scores is a fourth word, for a player with a leaderboard**: signed in to Game Center in the app, so never on
the web. It stands down the middle of the street below the garage, beside the L (Tyler's red mark, 2026-12-29).
Sign-in can settle with the title already up, so it is fitted in last, in the room the other three leave inside
their own frame (`fitScores`), and coming up moves nothing. A train on the L can cover its end for a second.
Where there is no room for it the app would keep the flat label; the app's own city has room.

**The camera holds nearly still** on the three words (`frameOf`), adrift by 0.7 of a unit so it feels
held by a hand. It never goes tighter than `MIN_ZOOM`, and turning the phone plans the words again.
**Play** eases from there down onto the depot door, one continuous shot.

**The menu's own buttons lie over the words** with nothing drawn in them, each cut to its word's slant
(`clip-path`) and moved with it every frame. So taps, Tab, the game pad's ring and a screen reader all work as
they did on the flat list, and there is no raycast. A word glows under the mouse or the
ring and dips into the road when pressed; opening a page or pressing Play sends all three down. They
come back when the menu does, or simply appear under reduced motion.

**The letters come and go one at a time** (`src/game/titleanim.js`, pure): each is a mesh of its own, and each
is thrown out of the road, stretched, and lands with a squash, left to right and Play first (Tyler, 2026-12-29:
"each letter pops up then out w/ a little overshoot", and then "I think I like hop!" of three). To leave it does
the same backwards: a crouch, a hop, and the fall carries on through the road, the longest word in 0.56 seconds,
and nothing waits for it.
`?titleanim=classic` is the whole word rising as one. The roadworks wait for Play,
so no trench opens through a letter.

**It parks the run the way the Home Screen tip does.** `parked()` in `main.js` is the one gate both
answer to: the fare board is not seeded, the tutorial and the vignette are held, Space and B do
nothing, the ⏸ refuses, and the city's entrance wave is *settled* rather than played — the menu sits
over a finished city with its traffic running, which is the whole point of the backdrop. **Play**
lets go of all of it at once, so what follows is exactly the run that used to start on load: down
to the garage door, the door up, the taxi out, the tips. The title's framing sits at the top of the camera's
priority list while the title holds, and the vignette's approach eases from wherever it left off.

**The menu has no music.** Its taps and the city's effects play, but the radio stays off until
Play opens it on the announcer, so the music is part of what starting a run gives you
([audio.md](audio.md#the-radio); `?titlemusic=classic` plays songs under the menu).

**Settings** and **Credits** dim the city behind a mask; the menu leaves it alone, with the copyright and build number in small type along its foot
(`copyrightLine()` in titlescreen.js). In the app the version and build come from the shell, so
they match TestFlight with nothing to bump; on the web it is `BUILD_VERSION`, bumped by hand.

Settings shows a player nine rows: **Sound, Music volume, SFX volume, Quality, Ink, Drop-off path, Pass
assist, Xmas mode and Antialiasing** (Tyler, 2026-10-25; Ink and Antialiasing joined 2026-10-26, the three
before the last in 2026-12). The rest are there but hidden until the same
five taps on the Settings heading that reveal [Demo mode](#demo-mode): Tutorial tips, Always show
intro story, Haptics (iOS app only), Difficulty, Renderer and Demo mode itself. Revealed, the page reads
Sound, Music, SFX, tips, intro story, Haptics, Quality, Ink, Drop-off path, Pass assist, Xmas mode, Antialiasing, Difficulty, Renderer, Demo mode.
**Xmas mode** (`xmas`; Tyler, 2026-12-30: "so I can play non Xmas") puts [the holiday
dressing](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs) on or off over the calendar.
Set to what the calendar says anyway, it goes back to following it. On the title it rebuilds the city at once (a
reload on the web); from the pause screen it reads "(next run)" and waits for Play again or Quit, so it never costs a run.
Renderer is read-only: `WebGPU`, `WebGPU (no AO)` after a device error dropped the frame's target,
`WebGL (fallback)` when a failed WebGPU start reloaded the page, or `WebGL`; a tap shows the error
behind either of the first two kinds of trouble (`rendererStatus`, util/gpu.js). Five more taps hide them again and
leave Demo mode as it was, so a presenter can set up a demo and put it all away before the audience
sees the screen. Either way it is remembered on the device (`simTaxi.demo.row`, '1' or '0'), and
hidden outranks Demo mode or `?demo` revealing the rows; a player who never goes looking keeps the
defaults. `?settings=classic` shows every row as before, with only
Demo mode held back (`settingsLayout` in menupage.js). Everything is remembered across visits:

| Setting | Where it lives |
|---|---|
| Sound on/off | The existing mute (`simTaxi.muted`, game/sfx.js), shared with the pause screen's Settings and **M** — stored once, not twice |
| Music volume, SFX volume | `simTaxi.settings` (game/settings.js), applied through `sfx.setVolumes`. Music is the radio ([audio.md](audio.md#the-radio)) |
| Tutorial tips | `simTaxi.settings`, on both the title and pause screens. Read on Play (`beginRun` in main.js): off drops the tutorial and lets the HUD in. Off mid-run (pause screen) does the same (`dropTutorial`); the New Move cards read it live |
| Always show intro story | `simTaxi.settings` (`introAlways`), off by default. On, every Play tells [the backstory](#the-backstory), the switch for `?intro=always`; the URL outranks it |
| Haptics, Quality, Ink, Antialiasing, Difficulty | `simTaxi.settings` |

**Credits** sets a pixel Claude beside its name, and it is a button: tap it and a pixel taxi pulls
up, Claude hops in, and it Loco-boosts off the right of the screen with the startup screen's Loco
sounds, then he pops back (game/creditegg.js). It is DOM and Web Animations over the title screen,
nothing in the 3D scene, and it does nothing under Reduce Motion.

**"Play again" skips it.** A player who just pressed Play does not want the menu again, so Play
again goes straight back to the garage door on the same page ([Play again](#play-again)). Under
`?rerun=classic` it is a reload, and `onRetry` sets a one-shot `sessionStorage` flag the next boot
consumes.
**`?title=off`** skips it too, the same escape hatch `?vignette=off` is; `tools/smoke.mjs` runs every
page but its own title check that way. **`?dev`** skips both, and turns on debug mode (the ⚙️
panel) with them: the one flag for playtesting. Shot mode never builds it.

## The backstory

`src/game/backstory.js`. The first time a device presses **Play**, the menu goes and dispatch
radios in before the cut to the garage door: four lines on the docked speech card, its bottom edge
76% of the way down the screen (`STORY_CARD_BOTTOM`) over the title's backdrop, typed out and tapped
through.

> Dispatch to Car 9. You there?
> City council signed that **robo-taxi** deal. They'll be on the streets by Monday.
> Those rolling toasters *(robo-taxi icon)* brake for pigeons. I have no idea why people like 'em.
> Let's get out there and show people what a rocket-powered cab ride is all about.

**Dispatch talks.** Each line is read out as its card comes up: Tyler's own recordings
(`dispatch1`–`dispatch4` in `game/sfx.js`, the Dispatch group in the ⚙️ panel, levelled to about
−19 LUFS). The card types at the voice's pace rather than its usual ~38 letters a second, finishing
0.3 s ahead of it (`pace` in `speech.js`, `VOICE_TAIL`), and the nudge waits until the voice has
finished. A tap moves on mid-sentence and cuts the voice with it. Muted, or with a clip not decoded
yet (on the web, Play can be the first tap, which is what starts the decoding; the four clips are
in the first wave and the line keeps asking for its clip for 0.6 s), the line types at the usual
pace in silence. `?introvo=classic` keeps the story to text.

Once the last line has finished typing, **rocket-powered** punches: it stretches up to 1.4× tall
(only 1.03× wide) and shakes three times, settling over 0.7 s, in the line's own black type
(`PUNCH` in `backstory.js`; not under reduced motion). It grows up rather than across because a
transform does not push the neighbouring words aside: an even 1.35× from its left edge ran
"rocket-powered" over "cab", and the first version, on "real", read "areal". The `{word}` callout was the other way to do it, and it is the wrong one here: it
turns the word yellow and wiggles it the moment it is typed, where this lands after the whole line.

A tap anywhere finishes the line or moves on (Enter and Space too); Escape ends it. There is no
Skip button (Tyler, 2026-10-23): it was in the top corner until then, and four taps is the whole
story. A finished line left untapped for `NUDGE_AFTER` = 3 s gives the card a
dock-icon bounce (a 12 px hop and a 5 px one), and again every 3 s until the tap; not under reduced
motion. When the story starts the camera flies from the title's slide down to the garage in one
move (`STORY_GLIDE` = 3.5 s, a smootherstep blend of the two moving shots, so it leaves and arrives
at their own speeds) and slides slowly past its door (`storyFrame` in `main.js`, zoom 24), leaving at 0.35 units
a second and easing to rest 7 units along, so however long the player sits on a line the door
stays in frame. Under `?titlecam=reel`, and under reduced motion, it cuts there under the wipe instead.
Either way the last tap eases straight down onto the door rather than cutting there. Otherwise it lets the
run go exactly as Play used to. The title screen's gate stays
shut the whole time (`beforePlay` in `titlescreen.js`), so the fare board, the vignette and the
radio all wait behind it, and the story drives its own typing clock because the frame loop's
speech updates are parked with everything else.

**Once per device.** It is a `createSeenFlag` (`src/game/progress.js`), marked seen as it
*starts*, so a player who quits halfway is not told it twice, and [Demo mode](#demo-mode) tells it
on every Play. "Play again" goes past the title and so past this too.
`?intro=classic` never tells it; `?intro=always`, or the **Always show intro story** switch in
Settings, tells it on every Play.

**And the taxi answers it with the radio** (Tyler, 2026-10-26). On the first frame after a told
story that the taxi is out of its garage (`roll` onward in [the vignette](#the-opening-vignette), or
straight away after a skip) the speech card says **"♪ ♫ (turns up the radio)"**, the two notes hopping on a loop half a beat apart (each its own
`{…}` callout, animated by `#radio-cue .speech-hl` in `index.html`), titled *Car 9*
after dispatch's name for it, with the speech card's "…" tag on the taxi's roof and the card itself in the story card's slot (`storyDockFloor`) rather than over the pedals. No tap; it goes as the pedals are due, and the pedals and the HUD hold 0.2 s behind it (`RADIO_CUE_LEAD`) so the card has sunk out before they rise in, or after 3.6 s of game time if that is sooner
(`game/radiocue.js`). It lands on the same frame the station opens out of the dash speakers
([the dash radio](audio.md#the-dash-radio)), which is the point: dispatch's voice hands over to the
car's own music, and the line says the driver did it. "Turns up" rather than "starts playing",
because the station is already on through the dash in the doorway. A run with no story never shows
it; `?radiocue=classic` never does.

**The robo-taxis are flavour** (Tyler, 2026-10-21). Nothing in the run refers back to them yet.
The idea the lines are built on is that the threat explains the controls: the robots stop at
yellows and never speed, so the player wins by doing what they won't.

## Demo mode

For showing the game to someone: every run plays as a first run. A switch at the bottom of
Settings, on the title screen and the pause screen alike, which is only there once revealed (with
every other row but the sound ones, see [the title screen](#the-title-screen)): by
opening the game with **`?demo`**, or by tapping the Settings heading five times, each tap within a
second of the last (the App Store build has no URL bar). The row then scrolls into view and flashes
gold. A player who never goes looking never sees it. `?demo` turns it on for that load without
saving; `?demo=off` forces it off. Switched from the pause screen, the tips and the once-ever flags
change at once; the robbery and the racer's timing are decided at load, so they follow at the next
run.

The taps are counted on `pointerup`. The first cut counted `click` within 600ms and could not be
made to fire on a phone: iOS only synthesises a click on what it takes for a clickable element, and
reads a quick second tap on a plain heading as half of a double-tap.

While it is on:

- **Play waits for one more tap before the story.** The menu fades and the camera stays on the
  title's slow slide until a tap anywhere (or Enter/Space), so whoever is presenting can talk over
  the city first; then the camera glides to the garage and dispatch starts. No prompt is shown.
- **Every "once ever" flag reads unseen** at the start of each run, and **nothing is written**: the
  New Move cards, the depot's repair line (which otherwise stops once the taxi has been in for
  repairs), and anything later built on `createSeenFlag`. A card shown is not shown again the
  same run, and switching Demo mode off hands back the player's own flags exactly as they were.
- **Every unlock reads earned** (`createUnlockFlag`), and earning one writes nothing.
- **A move card at every run's end**, however short the run, taking Drift, Overtake and U-Turn in
  turn across runs (the card's `after` thresholds are skipped).
- **The tutorial tips stay on**, whatever the Tutorial tips switch says.
- **Every bank rider is the robbery**, whatever `BANK_ROBBER_ALWAYS` in game/fares.js says.
- **The bank rider spawns right after the second drop-off**: the next rider on the board is the
  one on the bank's steps, wherever the taxi is (no 30% roll, no spawn-radius test), so the robbery
  is there to take as the 3rd or 4th ride. If the corner is spoken for it waits
  a spawn; if it times out, the usual 35s cooldown applies and the next one is forced too.
- **The first street racer turns up after the first drop-off** rather than the 2nd to 4th.

High scores are not progress in this sense and are left alone. All of it lives in
`src/game/progress.js`: any new one-time moment that makes its flag there is covered without
further wiring, and one that reads `localStorage` itself is not.

## The opening vignette

`src/game/opening.js`, over the depot in [city/garage.js](city.md#the-depot-block). A run does not
start with the taxi already in traffic. The camera comes down onto a garage door, the door rolls up,
the player's car drives out of it, bumps down the kerb into the street, and the camera pulls back
out to the game.

**PROTOTYPE.** It works end to end and the numbers below are the ones it shipped with, but three
things are hard-coded that a finished version would probably decide per city — see
[the depot block](city.md#the-depot-block) for why each is the way it is: the door always faces
**+X**, the depot always takes a **whole block**, and the exit is always a **right turn** into the
near lane.

### The beats

| Phase | What happens | Length |
|---|---|---|
| `wait` | The city's own [entrance wave](rendering.md) is still running. The taxi is already in the garage by now, so the wave spreads out from the depot — the building the camera is about to go to | until the wave lands |
| `approach` | `focusOn` eases target and zoom together onto the door, from the play framing at zoom 52 down to **15** | ~1.4s, capped at 1.9 |
| `settle` | A beat on the shut door, so arriving and the door moving read as two events | 0.12s |
| `door` | The curtain winds up on an ease-*out* — a roller door leaves fast under its counterweight and creeps the last few inches | 0.95s |
| `reveal` | The car sitting in a lit doorway, the radio crushed through its speaker ([the dash radio](audio.md#the-dash-radio)). This is the shot | 0.35s, or until the first song has played 4s through the dash (up to 8s) |
| `roll` | Out of the bay, across the forecourt, down the kerb, right into the lane. As the nose clears the curtain the front-right fender **glints** (below). The zoom starts widening as the nose clears the door, so the pull-back is already under way; the **shutter starts coming back down** the moment the car reaches the kerb | ~2.7s |
| `release` | `focusOn` back to whatever framing the run would have had — the city's centre on a desktop, the taxi on a phone, where the opening follow-cam picks it up | ~1.3s, capped at 2.0 |

**The glint** (`game/glint.js`). When the drawn nose is 0.9 units past the curtain (`CLEAR_OUT`,
fired through `onClear`), three four-point stars pop one after another, about a quarter second
apart: first on the front-right fender corner just above the headlight, about 25pt across on a phone,
then a smaller one on the bonnet's leading edge, then one back along the right-hand shoulder by the
windscreen (`STARS`). Each lasts 0.7s, so the whole run is about 1.2s and no two are at full size
together. The fender corner is the corner nearest the camera on the way out, and the camera is still
at door zoom. Each star is a shader on one quad rather than a highlight in the paint: at play zoom the corner is about 5×5 pixels, and a paint
hotspot there does not read even at door zoom. It plays every time the car comes out of the door,
including after a [repair](#repairs-at-the-depot), where the chips are already gone by then, so the
glint lands on clean paint. A tap that skips the vignette skips it too. `?glint=classic` turns it off.

The door comes down over 1.4s, slower than it went up — that is what a roller door does, leaving
under its counterweight and returning under a motor, and it is scenery by then rather than the
subject. It runs on its own clock rather than the phase's, so it keeps closing through `release`
after `roll` has stopped being called, and `finish` lands it shut. **Shut is the resting state** a
run is played in: the car is out and the depot closed up behind it, which is what shot mode sets too.

Both eased legs normally retire on **arrival** rather than on their cap, and the caps sit just past
where that happens: they are a backstop against a resize or a device dropping frames, not the thing
that sets the pace. The approach runs at rate 2.4 and the `settle` beat is 0.12s because the tail of
an exponential is the part nobody is watching. History:
[the opening vignette](gameplay-history.md#the-opening-vignette).

Then the tutorial starts. The three openers **queue on one guard**: the city builds itself, the taxi
comes out of its garage, and only then does anything start talking. `isBlocked` in `main.js` chains
them, and the fare loop is held for the whole of it — see [the board waits](#the-board-waits) below.

### Where the taxi parks

Its nose sits `NOSE_BEHIND` = 0.25 units back from the shut curtain, and the number that matters is
what that is measured from: **`TAXI_TAILPIPE_BACK`, half the *drawn* car**. The taxi group wears
`TAXI_SCALE` = 1.09, so the body on screen is 3.71 units long where `CAR_LEN` says 3.4 — and parking
it by half of `CAR_LEN` put the nose *through* the closed door, as a yellow
rectangle stamped across the middle of the shutter. The bay is sized off the same number: 5.2 deep,
which is the car plus the recess plus somewhere for the back bumper. The probe asserts both ends.

The back half of the body is hidden behind the +Z jamb at this camera, and no width of opening
changes that — the sightline gains a unit of z for every unit of x, so it walks out of the doorway
before it clears the bay. That is the shot rather than a limitation of it: a nose in a lit doorway.

### The taxi is out of the traffic model for the whole of it

It has to be. A garage is not anywhere on the road network, and a car parked inside one cannot be
expressed as a lane coordinate. `stageCar` in `sim/traffic.js` is that split, and the split is the
interesting part: a staged car is skipped by **every simulation loop** — nothing queues behind it,
yields to it or reserves a junction against it, exactly as for a crashed one — but it is **still in
the render pass**. Only where its `x/z/yaw` come from changes.

Which means the drive-out gets the car's own suspension for free. The nose dip coming off the kerb
is not animated: it is one impulse into the pitch spring that was already there (ζ ≈ 0.4, so one
shove gives a dip, a rebound and a settle), and a second, smaller one as the rear axle follows. The
speed bob, the brake lights and the indicator all keep working the same way — the indicator through
`stageSignal`, because a staged car has no committed turn to read a hand off.

`stageCar` is mostly a list of things it *clears*. Every lane-relative offset the render pass
applies on top of a position — the weave, the overtake, the pull-over — is eased in the physics loop,
which a staged car skips, so anything left standing would be frozen into the vignette. A taxi that
spent the warm-up beside a passing siren sat in its garage permanently shoved a unit sideways until
that list existed.

### The exit is one continuous curve

Straight down the driveway, then a quarter circle onto the lane. The fillet's radius is not a choice
— it has to be tangent to the driveway at the kerb lip and tangent to the lane where it lands, which
fixes it at the gap between the kerb and the near lane's centre, `HALF_ROAD - LANE` = **2**. That
happens to be the radius every right turn in this city already uses (`turnControl` in `grid.js`), so
the manoeuvre reads as one of them.

`releaseCar` then hands the taxi back to the traffic model with its speed intact, on the lane the
arc landed on, five and a half units short of the junction. The probe asserts that the arc's
end point and the point `placeCar` puts the car at are the same to within 1e-9 — they are computed
by completely different arithmetic, and a millimetre between them is a car twitching sideways on the
handover.

**It waits for a gap.** The taxi holds at the kerb lip until the lane it is joining
is clear — a box on that lane rather than a radius around the merge point, because the opposing
lane's centre is only 4 units away and a radius wide enough to see a car coming up behind also sees
every car going the other way. It gives up waiting after 5 seconds: a run that will not start is
worse than a near miss.

### The board waits

`fares.update` is not called while the vignette runs, on the same hold the "Add to Home Screen"
screen takes. The fare board is *seeded* by that first call — `shouldRefill` fills an empty board
immediately — so leaving the loop running stood a rider and a two-metre crystal on a kerb while the
camera was down at the garage door, and on the seed this was first watched on, that kerb was the one
the door faces. The board belongs to the run, and the run starts when the taxi is on the road.

The [taxi's ghost outline](rendering.md#taxi-ghost-outline--geometryghostoutlinejs) is switched off
for the same span, and it is the sharper version of the same point: that outline exists to find the
car behind a building, and for these few seconds the car is *in* one — so it drew a yellow blob
across the door the whole vignette was building up to. Where the car is, is what the camera is for.

### Tap to skip

**A tap anywhere on the city cuts to black, lands the vignette behind it, and fades back up on the
run.** No button and no "skip" label: the opening is seven seconds at the top of a run the player
has already chosen to start, so an affordance costs more screen than the thing it escapes — and a
tap is what every other beat of the opening already answers to.

The black is the feature, not decoration. `opening.skip()` is `settle()` plus one thing settling has
no reason to do: it **snaps** the camera to `restFraming()` at play zoom, from fifteen units off a
garage door. Done in plain sight that is either a jump cut across a third of the map or a second of
easing — the wait the player just asked to be let out of. Under the black it costs one invisible
frame, which is what a cut is for. `game/wipe.js` owns the cover: 160ms out, a 90ms hold,
then however long what is behind it takes to be drawn (three smooth frames, 1.5s at most), and 300ms
back. The hold is what makes it read as a cut rather than a stutter, and the fade in is slower than
the fade out because going to black answers the press while coming back *is* the game arriving.

Three things about the tap:

- **Only while the vignette owns the camera** (`holdsCamera()`), which is false during `wait` — the
  city's own entrance still building itself. Skipping a sequence that has not started reads as the
  tap having broken something.
- **Only a tap on the canvas.** The ⏸ is live through all of this (it is not part of the HUD's
  entrance), so a bare `window` listener would skip the opening *and* pause the game on one press.
- **`pointerdown`, not `click`,** because a skip has to land on the press. Nothing else is tappable
  while the vignette runs — the board is held empty, the HUD has not arrived, there is no route band
  — so there is no gesture for this one to steal.

Both holds the vignette takes — [the fare board](#the-board-waits) and the tutorial — are extended
to the wipe rather than to the vignette alone, and that is the whole reason `covering()` is public:
the sequence stops running a beat *before* the player can see anything, and a bubble that started
typing under the black would have spent half its line by the time the screen came back.

`tools/probe.mjs` asserts the half that is arithmetic — the handover lands where `settle`'s does and
the camera ends exactly on the play framing — and `tools/smoke.mjs` asserts the half that is a page:
that a `pointerdown` on the canvas puts a black div on top of everything, that the run is on the
road behind it, and that the black takes itself down again afterwards.

### Where it sits in the camera's priority list

At the **top**, above even [the closing shot](rendering.md#the-closing-shot), and on every viewport
rather than narrow ones only. It is a cut scene: nothing else can be claiming the framing three
seconds into a run, and a player swiping through one should not be able to steer it off its subject.
It hands back by letting `holdsCamera()` go false with the camera already sitting on the framing the
next claimant wants, so there is no gap for the follow-cam to snap across.

Shot mode never stages the taxi at all — the module is not constructed there — and `main.js` just
shuts the door beside `cityEntry.settle()`, which is the state a run is actually played in.

**`?vignette=off`** skips it, the same escape hatch `?tutorial=off` is: seven seconds is a long
time to sit through on every reload while iterating on something else. It is a *settle* rather than a
skip — the module is built and then landed — so the fast path goes through the same handover the
real sequence does. A skip that reached the game any other way would be a second opening to keep
working. [The player's own skip](#tap-to-skip) goes through the same `settle`, which is what that
handover being one path is for; all it adds is the camera, because it is the one skip that lands
with the shot somewhere it cannot be left.

## The opening tutorial

`src/game/tutorial.js`, in the `#coach` layer. A "TIP" [speech bubble](#speech-bubbles) pinned on
whatever it is talking about, with the line typing itself out. **Three beats, and that is all
of it** — though the first one is currently switched off:

1. ~~**"Let's pick up some rides and earn some cash."**~~ The camera follows the taxi while it types
   and a spotlight picks it out of a darkened city. **Off** — `TAXI_BEAT` in `tutorial.js`. The one
   thing a new player cannot work out by looking is which of the hundred cars down there is theirs,
   and this was the cheapest way to answer it until
   [the opening vignette](#the-opening-vignette) started the run by showing them their own garage
   door open and their own car drive out of it. That is a better answer than a sentence, and skipping
   the bubble gets the run to its first *instruction* a beat sooner. The beat is intact behind the
   flag — the line, `openOnTaxi`, and the `'taxi'` step in both step sets — because the vignette is
   a prototype and this is what has to come back if it goes.
2. **"Hey! Taxi!"** — the rider hailing the cab, in a speech bubble standing on the rider's
   marker with its tail on them (`?hailbubble=classic` docks it, titled "Rider"; `?hail=classic`:
   "Pick up rider to start" under "Tip"). A tap
   on the bubble is a tap on the rider. The line never says to tap them;
   the dimmed city, the pan and the bubble on the one lit figure carry that. The lights come down and the spotlight lands on the waiting fare as the
   camera sets off for them, so the light is already on the rider and the pan carries the player to
   it; the bubble comes back once the camera has arrived. Tapping the rider answers it directly.
   With beat one switched off this is the beat that *lights* the pool (`spotlight-on`): whatever
   beat comes first has to be the one that turns the light on.
3. **"Hold to floor it"** — the gas pedal, two seconds after the first rider is *dropped off*,
   with the bubble standing on the pedal's top and its pointer on it and the pedal pulsing under it.
   **No spotlight** — dimming the city hid the taxi and the road ahead, which is the thing the
   player has to read to know whether it is safe to floor it. Skipped entirely if the player has already fired Loco
   Mode.

The city's own entrance and then the vignette come first: the whole tutorial is held frozen (via its
`isBlocked` hook — the same one the "Add to Home Screen" screen uses) while the buildings rise out of
the ground ([the entrance animation](rendering.md#the-city-entrance--gamecityentryjs)) and the taxi
comes out of its garage, then `OPENING_HOLD` — a 250ms breath — separates the camera landing
from the lights coming down. A run that opens mid-sentence gives the player nothing to attach the
sentence to, and the seconds of the city building itself do that job. The clocks are already
held through all of it, so it costs nothing. The camera is already easing onto the taxi during it —
that is the one thing that should be under way before the bubble speaks.

**A tap anywhere advances**, not just a tap on the bubble. The listener is on `window` rather than a
full-screen catcher, so the tap still reaches the city underneath — on the second beat the whole
lesson is the tap landing on the rider, and an overlay would eat the one gesture being taught. It
shares the picker's `didPan()` guard, so a swipe that dragged the map is not also an answer.

### Speech bubbles

Everything that talks on screen (these tips, [the robber](#the-bank-robbery), the drive-through, the garage,
the racer) is one bubble, `game/speech.js`: **a torn scrap of the paper, standing on whoever is
talking**. It is the [front page](#the-front-page)'s newsprint (`tornBubble` in `game/newsprint.js`,
"Speech" in `src/newspaper.css`): cream paper with white fibres round a torn edge, black headline type in capitals,
and a splinter of the same paper for a tail. Tyler picked it on the design canvas (2026-12-28: "these work;
build em").

- **Cream for everyone, one marker.** "lets stick w/ the cream bg, black text, and key things highlighted in
  yellow like the rider". The word that matters is written `{garage}` in its source and gets a yellow
  marker drawn across it as its last letter lands. No title: the tail says who is talking.
- **Slapped down whole.** The scrap is torn to the finished line's size, slaps onto the screen the way the
  shift strips do, and the letters type onto it, so nothing grows or reflows. Past `LONG_LINE` (27
  letters) the type drops from 26px to 23px over two rows. `scrapOf` picks the tear and the tilt (1 or 2 degrees) off the line itself, so
  a line always looks the same, on both apps.
- **An offer is louder.** "Wanna race?" is on yellow with a halftone, at 36px under a "Street racer" masthead (`headline` on
  `show`), with [its answers](#the-street-race) beside the tail: Yep on green, Nope on cream.
- **It stands on the talker** (`placePaper`): above them with the tail's tip on them, slid sideways to stay on the glass, beside them
  or below when there is no room above. Off screen it waits at the edge with its tail toward them. While an answer is wanted the
  tip is kept far enough in that both answers can be tapped.
- **The "!"** over someone with an offer is a small purple scrap with a white "!" (`showTag`), and no card. Tyler,
  2026-12-28: "this one should actually be purple ... since it's special". It is one outline, tail and all
  (`tornMark` in `game/newsprint.js`, `EventMark` in the app), and its white fibres are that outline grown by
  2.5 to 3.1 px, so the rim follows the purple all the way round; the tail still turns with `aim`, taking the
  place of a stretch of whichever side it hangs off. As a `tornBubble` its two edges were torn from different
  seeds, which on a scrap this small read as "too random" (Tyler, 2026-12-29).

The old "…" tag is gone with the dock: the card is on the talker now, so there is nothing left for it to say.

**A bubble at the edge is a button**, on a narrow screen, the way a rider's off-screen arrow is: a tap rides
the camera onto the talker (`lookAtTalker` in `main.js`) so the thing the tip is about is on screen to
tap (Tyler, 2026-10-20). The garage's repair line restarts its 4.5s clock on that tap, and the racer
asks "Wanna race?" with the pan, so the next tap, on its "Yep", takes it on.
The camera holds there while the tip is still up (up to `TIP_LOOK_MAX`, 8s) instead of riding home
after the usual 1.5s idle; a touch on the map ends the hold. On screen it is not a button: a press
there belongs to the talker under it. `?tipfocus=classic` leaves it inert (the racer's still
asks from where it is).

The risk is a known one. Cards pinned to cars were dropped in October because "they get in the way and move a
lot". These are smaller, most of them stop the world or last a few seconds, and the design has a tail; if it
bites again the dock is one flag away.

Two things keep the glass card in its old dock: the [backstory](#the-backstory) with its radio cue (`dockFloor`),
and the New Move card (`pinned`). `?bubblepaper=classic` puts everyone back in it, and so does asking for any
older look (`?bubbleglass`, `?bubblestyle`, `?bubbles`, `?hailbubble`). `placeSpeech` is the pure half of the
placing. History: [speech bubbles](gameplay-history.md#speech-bubbles).

A line on the glass card can also carry a picture in its text: `{:robotaxi}` is a little robo-taxi, rendered from the
game's own mesh under the game's camera and sun (`node tools/make-inline-icons.mjs` writes
`assets/hud/inline-robotaxi.png`; `INLINE_ICONS` in `speech.js` names them). It types in as one
letter and pops up from small when the caret reaches it, sized at 1.3em so it reads as a word.
`?texticons=classic` leaves the pictures out.

### The spotlight

A single `#spotlight` div: two radial gradients centred on the subject, a warm core over a darkening
wash. Not a three.js `SpotLight` — that would mean turning down the scene's own sun and re-lighting
one patch of a city built around a single global key, which is a rendering change to carry a
two-sentence lesson. This costs one composited element.

Both radii are sized in **world units** and converted per frame, because 1 world unit is only
~7.7px at play zoom and a pool measured in pixels would be a different size on every viewport (and
wrong the moment anything moves the zoom). The clear centre is 6 units — the subject and the kerb it
stands on, no more. At half again as wide it lit most of a 5×5 city and read as general gloom rather
than as a light pointed at one thing.

The warm core matters more than it looks: the darkening alone left the subject merely *not dimmed*,
which at this contrast is not the same as lit.

Every beat that raises the pool aims it **before** adding `body.spotlight-on`, because the fade is a
0.45s opacity transition on a div whose centre is wherever the last subject left it — turn it on
first and it blooms from across the city and slides into place. `tools/smoke.mjs` asserts both halves
of this on a real page (that it is lit, and that it is lit *on the rider*): the node suite imports
`tutorial.js` but never calls it, so a pool that is aimed perfectly and never switched on is
invisible to everything else.

### The HUD arrives afterwards

The money counter and the ⏸ start off the top edge, and they slide in together the moment the last
bubble is dismissed (the [rider chips](#finding-the-next-rider) ride in with them under
`?chips=on`). A counter reading zero answers a question nobody has asked yet. `main.js` adds
`body.hud-ready`; with no tutorial to wait for (`?tutorial=off`, shot mode) they are simply there
from the first frame.

**The two pedals come in earlier**, from the bottom edge, on `body.pedals-ready`: the frame the
[opening vignette](#the-opening-vignette) hands the taxi back to the lane, with its pull-back still
running (`pedalsDue` in `main.js`). Waiting for `hud-ready` would leave several seconds of a live
taxi with nothing to press, which reads as the game not having started. A counter can wait for a
lesson; a control is the thing the lesson is standing in front of. A press on the gas pedal during
the rider beat ends that beat (`holdLocoMode` calls `tutorial.dismiss()`), as the spacebar does. Not
before the handover — a staged car burns fuel going nowhere — and not under a skip's black, the
Home Screen tip or the city's own entrance. The stylesheet treats `hud-ready` as implying
`pedals-ready`, so nothing that sets the one has to know about the other.

The offset is the standalone `translate` property, **not** a transform. Three of the HUD's pieces already
animate their own transform — the money bump, the boost meter's top-up throb, the pedals' press —
and a `body.hud-ready #boost { transform: none }` outranks a press state on specificity, which would
quietly kill the press feedback for the rest of the run.

**It leaves again for the depot.** `body.hud-away` sends every piece back off the edge it came in
from (the rider chips off the left, the nearer side for them) and fades the fare pointers, for as
long as the taxi is in the garage: the opening before the car is out of the door, and a repair
visit from the turn-in until the taxi is back on the lane. It is decided every frame (`setHudAway`
in `main.js`) off the same `release` phase the pedals wait on, so the run's first arrival and every
return from a repair land on one beat. The class sits after the ready rules in the stylesheet and
outranks them at equal specificity, so it hides a HUD that is ready without unsetting anything.

Nothing else is taught. The drop-off [dispatches itself](#the-drop-off-dispatches-itself) and the
clock is [a coloured crystal over a head](#the-fares-clock-travels) — neither needs a sentence, and
every extra beat is one more thing between the player and the game.

### The third beat is not like the other two

The first two stand in front of the game: the clocks are held, the camera is theirs, and each waits
to be answered. The third runs *alongside* a live run — the player is driving, the clocks are
counting — so it gates nothing, holds nothing, and a showing of it times itself out after
`BOOST_HINT_LINGER` rather than sitting over the road until someone taps it.

**And a tap does not answer it — a hold does.** This is the one beat whose lesson is a *gesture*
rather than a target, and the gesture it is teaching is the one the player is least likely to try:
Loco Mode is hold-to-enable, so a jab spends a slice of fuel and hands it straight back a second
later. A hint that retired on the first press therefore closed itself on the exact input it exists
to correct — the player saw the gas pedal flicker, and nothing ever told them again. What retires it now
is `boostHeld`: `main.js` latches `locoHeld` the frame the gas pedal has been down for `LOCO_HINT_HOLD`
with the boost engaged, checked every frame off `boost.heldSeconds()` rather than on the press,
because a press is not evidence of anything.

So the beat is not dismissible. Tapping anywhere leaves it up, and so does pressing the gas pedal (which
routes through `tutorial.dismiss()` explicitly — `holdLocoMode` calls `preventDefault`, which can
suppress the click a touch would otherwise synthesise — so that call now clears the first two beats
and deliberately does nothing to the third). Instead it comes *back*: `BOOST_HINT_SHOWS` showings,
`BOOST_HINT_REPEAT_GAP` apart, with the step falling back to `toBoost` in between so the same
countdown serves as both the first delay and every gap after it. The budget is there because this
beat is over a live run: three showings is 18 seconds of bubble across a whole run, and a player who has not taken it by the
third is not going to. Every showing says the same line, "Hold to floor it"; a repeat used to switch to
"Hold it down — don't tap" for a player who had jabbed the pedal, until Tyler cut it (2026-10-26).

It is also the only one that points at a **control** rather than at the city, so it is placed
differently: `#coach.at-boost` drops it into the gutter just above the Loco Mode
gas pedal, flips the tail to the bottom, and grows the entrance upward out of it. The other two hang
centred with the tail up, because what they are talking about is up there.

**It fires on a fixed delay off the first drop-off, not on trip progress and not off the rider
tap.** Trip lengths vary by a factor of five, so anything keyed to trip progress lands anywhere
between three seconds and half a minute in; and three seconds after the rider tap the player is
watching their first pickup with a clock draining, and Loco Mode would be a fourth new thing
arriving while they are still working out the first three. Hanging `BOOST_HINT_DELAY` on the first
**delivery** — `hasDelivered()`, which `main.js` answers from `fares.state.delivered` — puts it in
the one gap in a run where nothing is being asked of the player, and it answers a question they
have just earned: that took a while, can I go faster? Two seconds, because the payout has finished
flying into the counter by then.

It follows that a player who never completes a fare is never told about Loco Mode, which is the
right way round — there is no point selling a way to drive faster to someone who has not yet done
the driving. The countdown is ticked through the `restore` glide as well as `toBoost`, since on a
desktop that glide can still be running when the delivery lands. History:
[the opening tutorial](gameplay-history.md#the-opening-tutorial).

**And it never appears if Loco Mode has already been held.** The tutorial reads `boostHeld` at the
moment the delay elapses and at the top of every frame a showing is up, so a hold taken mid-line
ends the beat there and then — explaining a control the player is mid-way through using is worse
than saying nothing, and the pool over the gas pedal is dimming a city they are now driving through at
full tilt. A player who has only ever *pressed* it gets the hint, which is the whole point of the
two flags being separate.

`LOCO_HINT_HOLD` is 0.75s — three times `LOCO_PUNCH_HOLD`, the camera push-in's threshold, because
the two ask different questions. That one is a gesture test ("tap or hold?") and 0.25 is the right
line for a frame that must not pop on a jab; this one asks whether the player has felt the boost
*keep going* because they kept pressing, and a quarter second is over before the wheelie has
finished playing. It is read against `isEngaged` rather than `isActive`, so a hold that ran the tank
dry still counts: the fuel ending is not the player letting go.

### It does not spend the player's clock

`fares.setPaused` holds every fare's countdown through the two gated beats. Only the countdown: fares
still spawn, riders still wave, diamonds still bob, and the city carries on behind the bubble. A
tutorial that taught you how to pick someone up out of the clock you need to *deliver* them would be
charging for its own lesson.

That got sharper when the clock stopped being flat. A rider's deadline is now
[budgeted from the driving their trip costs](#the-clock-is-budgeted) — it is margin sized for the
road rather than a round sixty seconds with slack to spare, so a lesson spent out of it comes
straight off the part the player needs. `state.elapsed` is deliberately *not* paused: it drives the
spawn stagger and the marker animations, neither of which is the player's to pay for.

Nothing auto-advances. Both beats wait for a tap, because a tutorial on a timer is one the slower
reader loses. A tap mid-type finishes the line instead of dismissing it, so an eager first tap
cannot throw away a sentence nobody has read.

### Where it sits in the camera's priority list

Below Loco Mode, above the [opening follow](architecture.md), and — unlike either of those — it
runs on **every** viewport, not just narrow ones. A desktop player has the whole city in frame and
still cannot tell which car is theirs, which is the entire reason the first beat exists. Because
moving the framing on a wide viewport takes away the default whole-city shot and nothing there
would ever put it back (drag-to-pan is narrow-only), the tutorial glides the camera home when it
finishes. On a phone it doesn't need to: the opening follow-cam picks the taxi back up.

A swipe hands the camera over mid-tutorial, the same as anywhere else — the bubble keeps talking,
it just stops moving the map while the player reads it.

### It runs on every new game

Except in Arcade's timed shifts, where only a player who has never finished a ride gets the rider's line:
for everyone else [shift 1 is already on the clock](#survival-waves) (`skipRider`). Elsewhere, not just
the first. The opening is two taps long, it
[does not spend the player's clock](#it-does-not-spend-the-players-clock), and it is the only thing
in the game that frames the taxi and says which car is yours; a player back after a week gets that
for free rather than hunting the board for their car. Remembering it across loads was tried and
taken back out (see [history](gameplay-history.md#the-opening-tutorial)); the title screen's
**Tutorial tips** setting is how a player turns it off.

`?tutorial=off` skips the whole thing, and shot mode never runs it: a screenshot has nobody to
teach, and the bubble would be the loudest thing in every frame.

## New Move Unlocked: the overtake, U-turn and drift cards

**Cut from the game** (Tyler, 2026-12-28), on the web and in the app: no card shows after a run, and
nothing teaches these three moves until a new way to introduce combos replaces it. The moves
themselves, and what they pay, are unchanged. `?newmove=classic` puts the cards back after the run
(`?newmove=midrun`, a beat after a drop-off); the rest of this section describes them there.

**The drift comes first**, from the first drop-off (Tyler, 2026-10-30): every route has corners, so
it is the move a new player can use on every fare. **The overtake is second**
(`game/overtakeclip.js`), from the second: holding Loco Mode behind a car rams it unless the combo
is thrown (`game/overtake.js`), so it is the one move a player is punished for not knowing. **The
U-turn is third**, from the fourth. Each waits for the card before it to have been seen, and only
one shows per run's end. The order is `MOVES` in `game/newmove.js`; it was overtake, U-turn, drift
before ([history](gameplay-history.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards)). Its clip is two cars — the reel carries the car being passed too
(`REEL.lead`, drawn by `game/moveclip.js`) — and its camera **follows** that car (`track` on
`reelPlayer`) rather than standing still, because a pass takes ~80 units of road at the Loco top and
a frame that held all of it drew both cars at a third the size. Its street picker takes side
streets only while the [edge fog](rendering.md) is up: the ring road runs along the fog's inner
edge, and a clip filmed there came out half or wholly white. The pedal row is Loco, then Loco
again, and it shows **whose finger is on which key** (`holds` in `game/newmove.js`): a key is orange
only while the clip holds it and a flat grey disc otherwise, and the held one dips while a ring fills
round it over the press. So the first key fills, goes grey at the blip, and the second turns orange
and fills through the pass. The card's "next key" pulse is off here: the only ring is on the key being pressed. `?overtakekeys=classic` is the old row, where both keys sat orange from
the blip on. Recorded by `tools/overtakereel.mjs`.
The blip comes late in the loop (`BLIP_ON` 1.7s of 2.8), once the taxi is on the car's bumper:
the combo swings out the frame it arms, so an early blip had the taxi up the oncoming lane 17 units
short of the car for most of the loop, passing nothing. The recorder now rejects any take that pulls
out more than 9 units back (centre to centre) or sits tailgating for over 0.4s first.

The bootleg (boost, then two quick brake taps — `game/bootleg.js`) is the one input nobody finds by
looking, so it gets a card (`game/newmove.js`, `#new-move` in index.html). It is the tutorial's
own speech bubble, made wider and centred over a dim with no pointer: "New Move Unlocked" in the
title slot, "U-Turn" as the line, then a clip of the move and the pedal row under it. No other words.
The clip is printed on the run-end polaroid's paper ([The polaroid](#the-polaroid); one shared rule),
canted -2.5° rather than -4° because the print is wide. `?movecard=classic` is the bare clip.
Over the clip plays **the combo as the HUD shows it** (`comboOverlay` in game/newmove.js): the
combo meter at the top of the frame reading 1x, and on the frame the game would land the move
(each clip module's `LANDS_AT`) it rolls a step and the purple word ("Overtake 1.5x") rises off the
taxi's roof, projected through the clip's camera (`taxiAt` in game/moveclip.js). Same markup and
classes as play, so the card teaches what the player will see. The key to press next wears a
breathing white ring, which bursts and fades on its press. `?cardcombo=classic` turns both off.

The clip (`game/uturnclip.js` and `game/moveclip.js`) is a scripted 4.6s loop filmed **in the player's own city**, at the
game's 3/4 view. On open, `pickStreet` chooses a straight two-way side street off the river with no
car stopped on it, mostly visible past the buildings, and runs the move left to right on screen. The
city is drawn once more into `#freeze-frame`, a 2D canvas laid over the game's, and from then on the
game's canvas renders the whole frame (`renderFrame(cam)` in main.js: shadows, AO, bloom, weather)
through a clone of the city camera slid over that street. The middle of each frame is copied into the
card. `frameRun` sizes and centres that crop by sweeping a box the size of the drawn taxi over the
whole loop, because the taxi body is much bigger than `CAR_LEN` and hand framing cut its roof off on
the spin. A stand-in taxi (the real mesh, the Loco Mode flame, the skid marks and the brake lamps) is
added to the scene while the card is up and removed on close. It cruises in, floors it, checks on the
first brake tap, spins onto the far lane on the second (0.3s later, inside the 350ms combo window)
and drives back.

The motion is **the game's own U-turn, recorded**: `tools/uturnreel.mjs` drives the shipped
traffic model, Loco Mode and bootleg on the passing lab's straight road with the pedals pressed on
the card's timeline, and writes the taxi group's transform, wheel lock, brake lamp, flame and rubber
for every frame to `game/uturnreel.js`. `npm run check` films it again and fails if the file no
longer matches (`node tools/uturnreel.mjs --write` refreshes it). It is not the sim running live
because the world is frozen under the card and a second traffic instance would write over the real
one's module-level state. At the game's real speeds the run is three blocks long, so `pickStreet`
also needs the street to carry straight on, open, through the junctions at each end. The pedal row
(the HUD's own pedal art, all three at one size with a "+" between) is pressed off the **clip's
clock**, so each key goes down on the frame the car does the thing it does: a size small until
pressed, full size from then to the end of the loop. The keys are drawn **flat** — a disc in the
HUD button's colour and a white letter, none of its surround, crescent, dish or glint — and stay
that colour throughout; greying an unlit key, as `?movecard=classic` still does with the HUD's own
drawing, turned the orange A brown on the run-end blackout. The classic keys carry their own copy
of the HUD's gradients (`nm-` ids): the HUD pedals are `display: none` behind the run-end screen,
and a gradient referenced from an undisplayed SVG does not paint. History:
[New Move cards](gameplay-history.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards).

- **When:** a beat (0.9s) after the drop-off that brings a run to four fares, once the overtake's
  card has been seen. (It was two — robbery.js's `MIN_DELIVERED`, the first moment a chase can
  happen — until the drift took the first slot.) It waits out
  the opening tutorial's Loco Mode beat, and skips any drop-off that is not calm (a delivered robber
  hands the taxi a patrol chase, a depot visit, a wreck); the next drop-off tries again.
- **Once, ever.** Remembered under `simTaxi.seen.uturn`, unlike the opening tutorial: a card calling
  a move "new" on every retry is lying by the second one. A store that throws costs the memory, so
  it shows once per visit instead.
- **The world stops** under it, like the robber's line, and any tap or key press clears it after a
  0.3s guard (it lands mid-run, under a thumb that may be tapping the city). After the run, where it
  sits on the run-end blackout, it ends on that screen's pulsing **"Tap to continue"** at the foot
  (`.nm-continue`), fading up 0.8s after the card; mid-run it stays wordless. The tap that closes it
  starts the next run, straight past the title, rather than going back to the table it followed
  (`?moveexit=classic` goes back). The key is swallowed,
  so the Space that closes it does not also boost.
- The tips setting, debug mode and `?tutorial=off` all turn it off. `__taxi.newMove.open()` shows
  it on demand; clear the key to see it again in play.

The camera, the stand-in and the still are shared with the drift's card below, in
`game/moveclip.js`; `game/uturnclip.js` keeps the U-turn's timeline, reel and street picker.

### The drift card

The drift (Loco Mode, a tap of the brake just before a turn, Loco Mode again — `driftTaxi` /
`kickDrift` in sim/traffic.js) gets the same card: "Drift" as the line, and a pedal row of Loco,
brake, Loco. Its clip (`game/driftclip.js`) is a 3s loop: the stand-in comes up the street, floors
it, taps the brake 0.2s before it starts into a left turn, gets back on the gas mid-arc, and comes
out on the kick's purple twin plume with the bark out of the pipe.

- **Recorded on a corner.** A drift needs a turn, so `tools/driftreel.mjs` films it on a grid of side
  streets with the lights taken out, not on the lab's straight, and writes `game/driftreel.js` in the
  corner's own frame (from the junction's centre, along the approach and across it). `npm run check`
  films it again, as for the U-turn (`node tools/driftreel.mjs --write` refreshes it). The gas pedal is
  held to the end of the loop: let go, the brake lamps come on as the boost eases off, and that
  would read as a brake the pedal row never pressed.
- **Played on a matching corner.** `pickCorner` lays the reel on a left turn of the player's city
  whose path matches the recorded turn's entry, middle and exit within 0.05, which admits side
  streets and the ring and rules out anything with an arterial in it (a unit and a third wider). The
  approach and the exit both run left to right on screen, so the car draws a V down and back up.
  It needs straight road enough before and after, nothing parked within 5 of the path, stays off
  the river, and prefers corners off the ring, which put half the clip over the coast's fade.
- **When:** a beat after the first drop-off: the first card any player sees. Remembered
  under `simTaxi.seen.drift`. `__taxi.newMove.open('drift')` shows it on demand.

## The fare loop

`src/game/fares.js`. Each fare is its own little machine — `waiting → riding → gone` — carrying its
own clock, its rider, its drop-off and the one marker that travels between them. The board holds
between one and four at once depending on how far into the run you are ([Difficulty](difficulty.md)),
and because the taxi has one seat, all but one of those are riders waiting on the kerb.

1. A passenger spawns at a random intersection (never the one the taxi is already about to reach)
   with a **clock budgeted from the driving their trip costs** — see
   [The clock is budgeted](#the-clock-is-budgeted) — and a
   [diamond](#the-fares-clock-travels) over their head, coloured by how much of that clock
   is left. The whole trip is drawn now; none of it is shown until they board — see
   [Neither how far nor where](#neither-how-far-nor-where).
2. Drive through their junction with the seat empty → they board. The player [steers](#steering);
   under `?steer=classic` a tap on them routes the taxi there instead.
3. On arrival the passenger boards (the cab's rear door swings open on the kerb side as they reach
   it and slams behind them — `game/taxidoor.js`, pure flourish), their diamond flies from the kerb to the roof of the taxi, a
   ring in that same urgency colour appears on the road where they're going, and the player drives
   them there: through the ring's junction delivers. (`?steer=classic`: the taxi **drives straight
   on to it** — see [The drop-off dispatches itself](#the-drop-off-dispatches-itself).)
4. Deliver → the fare pays out (`FARE_BASE + FARE_PER_BLOCK × blocks`, times the shift's
   multiplier, see [Economy](#economy)), and the board refills — a moment before, on, or a moment
   after the drop-off ([the hand-off beat](#the-hand-off-beat)).
5. A rider's clock running out, on the kerb or **aboard**, is a [strike](difficulty.md#strikes):
   they get out and storm off, the taxi is freed, and the third strike ends the run.
6. The run itself is a [shift](#the-shift): five minutes, and the score is what the taxi earns in it.

### Luggage

About two in five ordinary riders are going somewhere: a wheeled suitcase standing on the kerb with
its handle in their hand (two times in three) or a duffel hanging from it
(`geometry/luggage.js`, `LUGGAGE_SHARE` in `game/fares.js`; Tyler, 2026-12-05). It is scenery and
nothing else — it changes neither the clock nor the pay — and it is kerb dressing only: from the
pickup it shrinks away in the hand over `STOW_SECONDS` (0.3) and stays away, whether they ride inside,
on the magnet, in the ejector seat or in a robo-taxi, and at the drop-off too. Never on the bank rider, a robber or Santa, whose own
kits already say what they are for.

Each bag is one merged, rounded mesh per figure, hidden on everyone without one, so a rider with
luggage costs one draw call and the rest cost nothing; its colour is the material's, picked per
rider. Both are about twice life size, more than the figure is (at 1.4x they were a smudge at play zoom), and both hang off a pivot at the left hand that `hang()` keeps plumb: rigid on the
forearm, the run cycle's bent elbow held a suitcase out level like a tray. The choice comes from its
own stream (`luggageRng`, run seed + 58) so it does not move where riders spawn. `?luggage=classic`
leaves every rider empty-handed.

A rucksack was the third bag and was dropped: the camera sees a waiting rider's front, and even
grown past the shoulders with a bedroll wider than the head it was invisible at play zoom.

## The week

**Story is off the title** (Tyler, 2026-12-25): the menu has one **Play**, and it is Arcade's
[shifts](#survival-waves), ended by a missed quota, a wreck or a bust and ranked on the endless score
table (`modeAtBoot` in `game/days.js`). The dispatch story before the first run stays. `?story=classic`
brings back the two ways in, **Story** (the week below) and **Arcade**, with the pick remembered on the
device (`simtaxi.mode`), and `?day=mon` plays that day of Story. The week's code goes once the shifts
have proved themselves. In the iOS app, an Arcade run's cash also goes to a Game Center leaderboard,
all-time, opened from **Scores** on the title menu ([ios.md](ios.md#game-center)).

**The game is a week of days, and each day is one shift** (`game/days.js`, Tyler, 2026-10-31). A
day has its own clock, an **earnings target**, a floor on [the difficulty ramp](difficulty.md)
(`setFloor`: a later day opens where an earlier one was finishing) and the events it allows. Clear
the day by being on the road at the buzzer with the target made; the run-end card reads **Day
Cleared!** and names the next day. A buzzer short of the target is **Came Up Short!**, and a wreck,
a bust or a firing fails the day the way they always ended a run. **A failed day is played again
from the top and its cash is lost** — only a cleared day banks what it earned, for a store that does
not exist yet. The HUD shows the day and the cash against its target under the clock
(`#day-goal`), green once it is made.

**The HUD docks for the week** (Tyler, 2026-11-01): the combo meter stands over Loco Mode on the
crown of the fuel gauge, the shift clock takes the top centre, and the 🚨 chase siren is off for
now. `?hudlayout=classic` puts all three back.

**The run-end card's last prompt names what the tap plays** (Tyler, 2026-11-07): **Play Saturday**
after a cleared Friday, **Replay Friday** after a failed one, and **Play again** in Arcade, where it
used to say "Tap to continue" (`retryLabel` in main.js and game/runend.js).

**The day's name goes up as the taxi rolls out of the garage** (`game/daycard.js`, `#day-card`;
Tyler, 2026-10-31): big white type with the pop text's dark stroke, dead centre, for about two
seconds, on the frame the taxi comes off the garage's kerb at the end of the
[opening vignette](#the-opening-vignette) — every run, whether it came from the title, the story or
Play again. A skipped opening puts it up on the handover instead. A repair visit's drive-out never
shows it. A tap skips it.

| Day | Target | Floor | Events |
|---|---|---|---|
| Friday | $150 | 0 | No bank rider, no racer |
| Saturday | $250 | 0.15 | Street race |
| Sunday | $300 | 0.3 | Snow Day: snowstorm, plow; street race; the bank is shut |
| Monday | $400 | 0.4 | Street race; the bank robbery, guaranteed |

Every day's clock is **2:30** (Tyler, 2026-10-31, to play it and see; the targets were guessed for
five minutes and left as they were). A day at its own length ranks on the shift table; the targets
are **untuned**, Sunday's doubly so now that it snows. Only the bank robbery, the street race and
Santa are events.

**Santa** (`wantsSanta` in game/fares.js) is about for the holidays, December and January by the
device's date (`getHoliday`, `?holiday=on|off`), in Story and Arcade alike:
once a run, after the second delivery, never beside a VIP or the bank rider, a kerbside rider wears
the coat, beard, hat and toy sack (`setSanta` in geometry/person.js) under the same icon as any rider: he is an easter egg, and the
purple "!" is kept for the events (Tyler, 2026-12-29). He pays
`SANTA_PAYOUT` 3x the distance price on the ordinary clock, costs no strike if
left, is never stolen by a robo-taxi, and says "Ho ho ho!" as he gets in. The
garbage truck, the drawbridge, the fire and the patrols are the world and run every day (Tyler,
2026-10-30). Clearing Monday clears the week and replays Monday, because the robo-taxis' days are
not built. Off in shot and demo mode. `?days=classic` is the plain shift; `?day=sat` plays a day
without saving; `?day=reset` sends the week back to Friday. The design and its open questions are
in project-files `shifts/proposal.md`.

## The shift

A run is a **five-minute shift** (`SHIFT_SECONDS` in `game/fares.js`, Tyler's idea, 2026-10-19), and
the score is the cash earned in it. Every run on the table is then the same size, so the cash on it
compares like for like. The clock sits under the rating (`#shift-clock`), turns red for the last 30
seconds and knocks on each of the last ten.

**The stars still end a shift early.** A clock with no fail state makes every rider free to drop:
the best play would be to grab whoever is nearest and let the rest time out. The rating is what
keeps a rider's own clock worth reading, so the two stack: the shift is how long the run can last,
and three lost riders end it sooner as "Fired!". Wrecks and busts end it as they always did.

**Story's buzzer honours the ride aboard** (Arcade's timed shifts do not). At 0:00 everyone on the kerb leaves without a strike (the
shift ended on them; they did not give up on the driver) and nobody new appears, but a rider in the
cab keeps their seat and their own clock ("Last ride!"). The shift ends when the seat empties, by
the drop-off or by that rider running out. A shift that ended on the buzzer would make every pickup
in its last half-minute worthless, and a player who could read the clock would stop playing before
the game did. With the ride honoured, any pickup before 0:00 pays.

**Five minutes is set by where runs already end.** The sweep's perfect players are done around the
ninth to twelfth fare ([difficulty.md](difficulty.md#what-the-sweep-found)) at ~35s a delivery, so an
unshifted run lasts five to seven minutes. Longer than that and the shift changes nothing for most
players; at five, a player who keeps their rating finishes on the clock. The difficulty ramp still
runs on deliveries, so a strong player reaches Rush Hour inside the shift and a weak one does not.
(The other way to hang it, off the shift clock so everyone gets a Rush Hour finale, is untried.)

The clock counts the same seconds a fare's does: held while the tutorial talks and while main.js
holds the fare loop (the vignette, the garage, the wipe), and stopped by the ⏸ with everything else.
It ends on "Shift Over!" with a short hold on the taxi while the last payout lands
(`SHIFT_BANNER_DELAY`), and the card's stats are **Cash** and **Rides**, since Time is the same on
every shift.

Shifts rank on **their own table** (`SHIFT_TABLE` in `game/highscores.js`): an endless run's cash grows
with its length, so on one table every old run would sit above every shift. `?shift=classic` plays
the endless run against the old table; `?shift=N` pins the length in seconds and is unranked.

Not to be confused with the [difficulty bands](difficulty.md#shifts) (Early Shift, Busy, Rush Hour,
Gridlock), which are named shifts too and are what `difficulty.shiftFor` and a score entry's `shift`
field mean.

## The drop-off dispatches itself

**A rider getting in is the taxi's instruction to drive them.** `dispatchToDropoff` in `main.js`
routes at the drop-off on the pickup frame; the player never taps a destination pin.

The tap it replaced confirmed a choice with exactly one option. Where the rider is going was
decided when they spawned — the price is fixed from it — and their pin is on the map the instant
they board, so the second tap added no decision, only
latency, and it spent that latency out of the *same* flat clock that still has to cover the
delivery. Meanwhile the decision the game is actually about — which of two kerbside riders to grab
while both clocks drain — is untouched.

What it costs a slow player is the whole point, and the soak measures it. Modelled as reaction time
paid on the kerbside legs only (`tools/soak.mjs`), a perfect player at **4s** reaction goes from a
median of 2 fares to **3** (mean 1.9 → 2.8, worst run 0 → 2). At 1.5s it is unchanged at 2 — the
faster the player, the less the tap was costing them, which is exactly the wrong way round for a
tap that carried no decision.

The pin stays tappable and `directed` still governs arrival, so nothing about
[arrival requires direction](#arrival-requires-direction) is skipped — the flag is now set from the
pickup instead of from a second tap.

**The taxi does not park at a pickup.** A pickup is a pause in a drive rather than a full stop and a
restart: it fires with the taxi *inside* the junction (`state === 'turn'` at every pickup across
four run seeds, still doing the full 8.5 u/s). The one `parked = true` left is the fallback for a
drop-off the router can't reach, which a shipped city never has: `main.js` rerolls any seed where
`findRoute` fails a pair. It exists so an unroutable taxi is still recoverable by hand rather than
cruising on random turns until the clock runs out.

**The route carries on through the pickup.** The pickup fires with the taxi already inside the
junction, so the exit it takes there is decided at the hold line. A route at a waiting rider
carries on along the drop-off route (`carryOn` in `game/route.js`, the onward steps tagged as
`route.onward`), so the taxi leaves the kerb the way it is about to drive anyway rather than on the
ambient dice roll (`rollExit`), and the [band](#the-route-band-wears-it-too) shows it as a dim stub
`ONWARD_LEN` (18 units) past the kerb. A stub rather than the whole leg, because the whole leg *is*
the drop-off, which stays hidden until boarding ([Neither how far nor where](#neither-how-far-nor-where)):
the stub gives away a direction, never a destination. `?route=classic` puts back the route that
stops at the kerb (#480); see [history](gameplay-history.md#the-drop-off-dispatches-itself).

Routing on the pickup frame means planning from a turn the car has already committed to —
`planOrigin` handles exactly that, and `tools/probe.mjs` asserts a fare is delivered end to end
with no drop-off ever tapped, because a route planned from the wrong origin silently drops its
first turn and the only symptom is a fare quietly timing out.

## Neither how far nor where

Both ends of a trip are **drawn** the moment a rider spawns — the price is fixed from the length, so
both have to be known — but nothing about the far end reaches the player until they're aboard. What
a rider on the kerb offers is a clock and a place to drive to.

So the payout is not legible before the choice. Fares are still priced by distance, so a long haul
still pays more — the player just finds out on delivery. "Which rider?" is a timing question, not an
economic one: on a board with two waiting riders the wrong pick loses a whole fare, and a slightly
cheaper fare delivered beats a dearer one that timed out. A colour on the rider's
[diamond](#the-fares-clock-travels) says urgency without any parse at all. History (the preview pin
and the distance bar): [Neither how far nor where](gameplay-history.md#neither-how-far-nor-where).

The pin lands exactly where it was drawn at spawn — it never moves — so nothing about the reveal is
a re-roll. `tools/probe.mjs` asserts both halves: hidden while the rider waits, and at the drawn
junction the frame it appears.

`fares.update()` returns the events that happened this frame — `{type, fare}`, with type one of
`'spawned' | 'pickup' | 'delivered' | 'failed'` — rather than firing callbacks, so the fare system
holds no reference to the taxi mesh or the HUD. `main.js` translates events into all of
that. It is a list because more than one can land together: delivering the last fare clears the
board, and the refill follows on the next frame.

### Corners the camera cannot see

A marker is staked on the **kerb corner** of its junction, and the camera looks down a fixed
diagonal — so some corners have a building standing in front of them. Reported from a phone as a
courier pad that was simply not on the map: the package was aboard, the drop-off was somewhere up
in the haze, and there was nothing on screen to drive at.

A fare survives that. Its crystal floats at 9.65 and the tallest thing that ever stands in front of
a kerb corner tops out 5.6 units above it, so a rider always has *something* above the skyline
speaking for them. A courier pad has none of that:
[`marker.js`](../src/geometry/marker.js) took the drop-off's floating head away on purpose, and what
is left is a mark on the ground.

Two families of corner, and neither is a fluke:

- **The origin junction, (0, 0), in 19 cities out of 20.** `cornerFor` flips its corner inward
  wherever there is no block on the −X−Z side, and at (0, 0) *both* axes flip — which is the one
  corner of block (0, 0) that has that block's own building between it and the camera. Every other
  edge junction flips one axis, and its sightline leaves the block within half a unit.
- **The downtown junctions**, where the block on the +X+Z side carries a tower. A sightline from a
  kerb corner reaches that block's near corner 8.5 units later and is 7.8 units up by then, so
  anything over about 8 tall there covers the mark. Only central blocks build that high.

**The board simply stops using them.** `cornerSeen` (in `game/fares.js`, beside `onParkBlock` and
for the same reason — where a pin lands is `cornerFor`'s business) is a hard filter on both boards:
a rider, a drop-off ring and either end of a courier job all have to stand somewhere the camera can
see. It costs 1.7 junctions of 36 in an average city.

The alternatives were a ghost outline on the pad, or giving the courier a floating head back. Both
add a thing to read to a board that already carries four fares and a package; the filter adds
nothing and removes the case.

**Occlusion here is a property of the city, not of the frame.** The view never rotates and the
projection is orthographic, so panning and zooming cannot change what is behind what — which is why
the question can be settled once, when the city is built, instead of per frame.
[`game/sightline.js`](../src/game/sightline.js) rasterises the towers, the trees and the depot into a
half-unit **height field** and marches the sightline through it. Real rays would be the honest way
to ask and they are what `tools/probe.mjs` checks this against, but the city is one merged mesh with
no acceleration structure: the 324 rays a corner sweep needs measured **527 ms**, against 6 ms for
the field.

The field rounds occluders *up* (each triangle stamps its peak across the cells its bounding box
covers), which makes its error one-sided — it can call a visible corner hidden, never a hidden one
visible. The probe asserts exactly that against real rays, plus the other end of it: at a 1-unit
cell the over-statement was throwing away one perfectly visible corner every six cities, which is
why the cell is half a unit.

### Corners in front of a tappable building

The garage, the burger joint and the gas station answer a tap on their real mass, and a fare pin's corner is the one
in front of its block's door — so a rider there put two tap targets under one thumb (Tyler,
2026-11-28: "Don't spawn riders at tappable buildings"). `onTapSite` in `game/fares.js` rules out any
corner whose rider tap target (`PASSENGER_HIT` in `geometry/marker.js`) would overlap either
building's screen silhouette — the convex hull of its bounding box projected onto the screen plane,
installed once by main.js through `setTapSites`. It is part of the same `free` predicate, so it
holds for drop-offs too. It costs 4 junctions a city: each building's front corner, and the one
directly behind it that the turning burger or the garage's sign reaches up over.

The courier is deliberately left out: a food order is *collected* at the burger joint's own corner.

## Extra fares and prioritisation

The taxi has **one seat**, so any extra fare beyond the one aboard is someone *waiting* — a clock
draining on the kerb while you decide who to grab. Tapping a waiting rider while already carrying
one is refused outright, rather than driving there and quietly not picking anyone up — and the
board says so on both sides of the tap, see [the board steps back](#the-board-steps-back-while-the-seat-is-full).

Two waiting riders on the board at the same time is meant to be the whole difficulty of the game:
each clock assumes it is the one you take, so late in the ramp you can't take both, and the one you
leave is a [strike](difficulty.md#strikes). How often the board actually offers that choice is
measured in [difficulty.md](difficulty.md#what-the-sweep-found), and it is not yet often. `fares.waiting()` returns the *most
urgent* waiter (lowest `timeLeft`) so the finder button and the "perfect player" in the soak both
default to serving that one first.

Rules for when the extras appear. Everything in the first group is a point on the
[difficulty curve](difficulty.md) rather than a constant:

| Rule | Early | Late | Why |
|---|---|---|---|
| `pace` | 1.5× | 0.85× | A rider's clock over their own trip at cruise. Below 1.0 needs Loco Mode. |
| `pressure` | 0.5 | 1.4 | Riders offered per rider one taxi can serve; sets the spawn gap (`FARE_CYCLE / pressure`). |
| `maxFares` | 1 fare | 4 fares | One until the tutorial fare is delivered, then the whole board. |

And the ones that are still fixed, shaping the "second fare while carrying" hand-off:

| Rule | Value | Why |
|---|---|---|
| `SECOND_FARE_DELAY` | 5s aboard | A pickup and a spawn are never the same event. |
| `SECOND_FARE_RANGE` | 45 units | When someone is aboard and closing on their drop-off, the new rider appears near it. |
| `SECOND_FARE_MIN_CLOCK` | 18s | No rider flashes into existence a few seconds before an unrelated timer ends the run. |

The bias rules shape where an extra rider lands relative to the taxi. When someone is aboard and
closing on their drop-off, the new rider appears near that drop-off — the classic "second fare
while carrying" hand-off. When nobody is aboard, the extra lands near the taxi's current
intersection instead. Either way the radius is the same, so the two paths read alike.

**`SPAWN_RADIUS` builds a box, not a true block-distance circle** — it walks `±radius` on each axis
independently, so a corner of that box can sit up to `2 × radius` blocks out on the diagonal. Fine
for an ordinary extra, where the point is "reachable", not "exactly this close". The very first
fare of the run wants a real promise, though — especially now that the taxi itself
[opens downtown](traffic.md#the-one-routing-branch) rather than at a random corner, where the box
can span the whole map even at `radius = 3`. Three constants in `fares.js` make that promise, all
of them independent of the difficulty curve, and all of them binding on the run's first fare only:

| Constant | Value | What it promises |
|---|---|---|
| `FIRST_FARE_MAX_BLOCKS` | 1 block | Manhattan distance from the taxi to the rider. |
| `FIRST_FARE_MAX_TRIP_BLOCKS` | 2 blocks | Manhattan distance from that rider to their drop-off — the one time a drop-off is drawn near its own pickup instead of unbiased. |
| `FIRST_FARE_MIN_CLOCK` | 45s | A floor under the budgeted clock, because the caps above would otherwise issue a short one. |

**The first rider is ahead of the taxi** (`FIRST_PICKUP_AHEAD`, `pickAhead`). Inside that block,
the pickup is drawn off the exits the taxi can legally take at the junction it is about to reach:
straight on first, then the right turn, then the left, then one more legal move on from each, and
only then the old one-block draw. The four junctions a block from the taxi's next one include the
one it has just driven through, so the old draw put about one first rider in six behind the cab,
and in Joystick mode that opened the run with a U-turn. Over 200 starts (40 cities × 5 traffic
seeds): 34 behind before, 0 after, 127 dead ahead. `?firstpickup=classic` is the old draw.

### The board steps back while the seat is full

Play tests kept showing the same thing: with someone aboard, players tapped a rider on the kerb
anyway. The rule had always been enforced — `markDirected` refuses and `main.js` returns before the
route is planned — but it was enforced in *silence*, and a tap that does nothing at all is
indistinguishable from a tap that missed. So the board now says the rule twice, once before the tap
and once after it.

**Before.** A waiting rider's mark steps back for as long as the seat is full: the **disc under their
feet goes away**, the **pie shrinks to 75%** (`BACKGROUND_SCALE`), its **glow goes off** and its
**bounce damps to a stop**, all eased over 0.3s. When the seat empties the same things run backwards.
The disc pulls back into its own centre rather than switching off, and the bounce settles onto a
height the eye already knows: `bounceOffset` is `abs(sin)` and touches 0 once a cycle, so it reads as
stopping, not dropping. The clock keeps draining and the pie keeps its colour and slices, so which
rider is closest to walking off can still be read on the way to a drop-off.

**And it reaches the frame edge.** The off-screen pointer arrows
([rendering.md](rendering.md#off-screen-fare-pointers)) go the whole way rather than dimming: with a
rider aboard there is exactly one arrow on screen and it is the drop-off's. An arrow is a *go here*
and has no vocabulary for "not yet" — it is a direction and a hue — so three of them around the frame
are three invitations to do the one thing the game refuses. The cost is that a waiting rider off the
side of the frame has no mark at all until the seat empties.

**Two things deliberately keep moving.** The panic pulse under five seconds, because a rider about
to give up is exactly as urgent whether or not the seat is full; and the level-change kick, because
a still marker that knocks once is a clock stepping down. Both ride channels the step-back doesn't
touch — the pulse and the kick's swell are on scale, the kick's hop is added after the damping —
which is what lets "you can't take this one" and "this one is in trouble" both be true at once. `setBackgrounded` on the marker is reconciled every frame
from `carrying()` rather than latched at the pickup, because the seat empties through four different
exits — a drop-off, a crash, a VIP expiring, the run ending — and only one of them is somewhere a
latch could be released. A rider who *spawns* while the seat is full opens already stepped back:
that is the fifth argument to `showAt`, passed rather than set afterwards because these markers are
pooled and the loop does not tick a fare on the frame it spawns.

**75%, and no disc.** The crystal at half size read as a different, smaller kind of marker, and at full
size over a darkened disc it still read as a rider you could pick up. A disc means "go here", which is
untrue until the seat is free. The cost is that a waiting rider whose pie is behind a tower has no mark
on the tarmac until then. Both earlier versions are in
[history](gameplay-history.md#the-board-steps-back-while-the-seat-is-full). `setEmissiveScale` is how
the glow goes, rather than `unmarkEmissive`/`markEmissive` per transition: these markers are pooled and
switch several times a run, and the scalar can be eased where a flag cannot.

**After.** A refused tap gets an answer: the tapped rider's crystal shakes sideways (three swings
over 0.34s, damped, along the screen's own right) and the **drop-off's disc swells** — "not this
one; that one first". Pointing at the drop-off is the half that teaches, because it names the thing
standing between the player and the rider they just asked for. Both are pushed rather than
reconciled: a second refused tap on the same rider has to shake again, or it reads as the tap having
been swallowed, which is the complaint in the first place. `fares.refuse()` owns both halves, and
the picker and the rider-finder chip both call it, so the rule never looks conditional on which
control you used.

The refusal is deliberately **silent on the hand** and **colourless on the crystal**. Every haptic
a tap on the street gets reports an *accepted* input (the garage's `refuse`, a dull shake for a part you cannot pay
for, is the one exception in the game) ([ios.md](ios.md), `src/util/haptics.js`) — a confirming buzz
on a refusal would say the opposite of what the screen is saying — and the crystal's hue is the
clock while its highlight channel belongs to the select pop, so a refusal that lit it up would read
as the tap having worked.

### Finding the next rider

**The rider-finder chips are off.** `game/riderfinder.js` is still in the tree and `?chips=on`
brings the row back to compare against, but nothing builds it on an ordinary run: a chip that
answered *where*, *how urgent* and *shall I take it* on a surface in thumb's reach made the optimal
play never looking at the city. See [history](gameplay-history.md#finding-the-next-rider).

What stands in for them is an [edge arrow per waiting
rider](rendering.md#off-screen-fare-pointers) — the same arrow the drop-off has always had, in that
fare's own colour. It says **which direction** and **how urgent** and deliberately stops there. How
far away the rider is, what is between you and them, and whether they are worth the drive are back
to being things you find out by looking at the map and panning to them, and dispatching still means
tapping the rider or their crystal in the world.

What that costs is real and was accepted rather than solved: an off-screen rider now takes a pan to
reach, the [rider peek](rendering.md#the-rider-peek) has no trigger left on an ordinary run, and a
crystal behind a tower has nothing else speaking for it (see [corners the camera cannot
see](#corners-the-camera-cannot-see)). The [taxi finder](rendering.md#getting-back-to-the-taxi)
stays — losing your own car is not a decision, it is a lost tool.

The pan itself is the one part of that cost that was handed back: on a phone, **tapping an arrow
rides the camera to the mark it points at** ([tapping an edge
arrow](rendering.md#tapping-an-edge-arrow)). Dragging the map in a direction an arrow was already
naming, guessing when to stop, was never a decision the board was asking about — where to go is the
decision, and it is still made by looking at the corner once you get there and tapping the rider.
The arrow still says nothing about whether to take them.

### Why the first fare is close, and why that alone made it harder

The mechanic the opening has to teach is that a **tap dispatches the taxi and the drop-off
dispatches itself**, and the only way to learn it is to watch it happen end to end. A three-block
hunt for the rider followed by an unbiased draw that could land the drop-off in the far corner
spent the whole first fare — often a minute of driving — before the loop had closed once, and the
player spent that minute reading a map rather than learning the rule. One block out and one or two
back is the same lesson in a fraction of the time. The *second* fare is already an ordinary one:
this is a first-fare exemption, not a gentler opening.

The clock floor is the part that isn't obvious, and it was measured the hard way. **A short trip
budgets a short clock, and a short clock is the tight one.** The budget is `work × pace` with a
fixed reaction allowance inside it, so a fare's absolute margin scales with its length: 1.5s of a
slow player's reaction, or one red light they didn't expect, is a few percent of a fifty-second
haul and a third of a seventeen-second hop. Shipping the two caps without the floor made the run's
*first* fare the one that ended it — over 40 soak runs at a 4s reaction, runs ending on 0
deliveries doubled from 5 to 10, which is [the one failure a score-attack cannot
have](difficulty.md#what-the-sweep-found).

45s is a shade under the median first-fare clock the old three-block draw issued (47.7s, measured
over 60 seeds), so a new player gets about the time they used to get to do a fraction of the
driving. Distance is what the caps shorten; time is not. With the floor in, run length is back at
parity — median 14 fares against the old 13 at a 1.5s reaction, 11 against 11 at 4s, over 40 runs
on each of two seed bases.

The one thing that does move is the **first fare's price**: `FARE_BASE + FARE_PER_BLOCK × blocks`
on a one-or-two-block trip pays $8–11 where the old unbiased draw paid a median of $17. It is one
fare out of a run, and pricing the tutorial hop as the tutorial hop it is beats special-casing the
economy's own formula.

**The spawn radius is a constant (`SPAWN_RADIUS`, 3 blocks)**, not a point on the ramp. Budgeted
clocks pay for the distance explicitly, so how far out a rider lands changes how long their clock
is and not how hard it is. History:
[extra fares](gameplay-history.md#extra-fares-and-prioritisation).

`spawnGap` is what turns the board into a prioritisation puzzle rather than a burst: extras land
staggered, so their kerbside clocks drain out of phase and the player has to keep picking which to
serve. `tools/probe.mjs` asserts both the peak (>= 2 waiting), the minimum spacing between spawns,
and that the board never runs ahead of the curve.

Widening the stagger, incidentally, does not make the game easier — it makes the *opening* more
fragile. See [difficulty.md](difficulty.md#what-the-sweep-found).

### The hand-off beat

A drop-off frees a place on the board, and the refill used to take it on the very frame the taxi
arrived, so the next rider popped in as a reflex of the last one leaving. Each ride now draws a
beat at pickup (`BEAT_WEIGHTS` in `game/fares.js`, from its own `beatRng` stream):

- **early** (35%) — the next rider appears while the taxi is 1–2.5s out from the drop-off, the
  rider aboard counted as already gone. Only once the drop-off is the junction the taxi is driving
  into: a straight-line ETA fired 5–6s early on routes that lap the block.
- **on** (30%) — the same frame, as before.
- **late** (35%) — the board holds 0.6–1.6s after the drop-off before refilling.

The beat moves *when* an owed spawn lands and never adds one: an early spawn stamps the spawn gap,
so the drop-off finds a non-empty board and does not refill again. The first drop-off of a run
never draws early (that ride is the tutorial's). On a full board the delivered rider's exit
already pins their slot for ~1.4s, so those refills land late whatever was drawn. `tools/probe.mjs`
plays a run and asserts all three beats turn up, no drop-off brings two riders, and the board is
never empty for longer than the hold.

The rider *figure* is still white whatever else is on the board — see
[The taxi's roof sign](#the-taxis-roof-sign) — so every waiting rider reads the same way, with the
diamond over their head carrying how close each one is to giving up.

### The clock is budgeted

One deadline covers **spawn to drop-off**, and it does not reset at pickup. Collecting a rider
quickly is what buys the time to deliver them, and that is the entire tension of the game.

It is not a flat number. A rider's clock is the *estimated driving their trip costs*, plus the rider
already aboard if there is one, times the run's current [pace](difficulty.md#two-dials) — and
nobody else waiting on the kerb is in it:

```
budget = rider aboard + drive to the pickup + drive to the drop-off + reaction allowance
limit  = clamp(budget × pace(deliveries), 12s, 240s)
```

The run's **first** fare takes a floor of `FIRST_FARE_MIN_CLOCK` on top of that, because the caps
on its two legs would otherwise budget it a short clock and a short clock is the tight one — see
[why the first fare is close](#why-the-first-fare-is-close-and-why-that-alone-made-it-harder).

`estimateSeconds` in `route.js` does the conversion at 3.28 s/block and 1.30 s/turn, fitted against
581 real trips. The whole design, what it replaced and how the numbers were chosen is in
[difficulty.md](difficulty.md).

Two consequences worth knowing here:

- **Urgency is proportional, not absolute.** A green diamond no longer means "lots of seconds", it
  means "you are on schedule for this rider" — which is the decision. `fares.waiting()` ranks by
  the same fraction, so the rider's edge arrow and their own diamond never disagree about who is
  next. The panic pulse below 5s stays absolute, because "about to lose this" is true regardless of
  budget.
- **A long haul no longer punishes itself.** It gets proportionally more time. The cost of driving
  one is that *everyone else's clock keeps draining while you do* — opportunity cost against the
  queue rather than self-harm.

The "queue ahead" term has exactly one exception, and it is the whole of what makes that fare hard:
a [VIP](#vip-pickups) is budgeted to be served **next**, so its clock pays for the rider aboard and
its own trip and for nobody standing on a kerb.

`ARRIVE_RADIUS = 9` is how close the taxi's centre must get to the target **junction centre** to
count as arrived — exported from `fares.js`, and the headless tools import it rather than keeping
their own copy.

It is sized off the one place the taxi can stop and *stay* stopped short of a pin: that junction's
red light. The hold line sits `HALF_ROAD + STOP_SETBACK = 7.4` back along the lane, and the lane is
`LANE = 2` off the centreline, so a taxi waiting at the target's line is `hypot(7.4, 2) = 7.67`
from the centre — measured worst case **7.69** across 548 held-at-the-target samples in the
headless sim. At 7 it was 0.4 short — the car sat on the corner beside the pin with the drop
refusing to resolve until the light went green, which reads as the game ignoring an arrival that
plainly happened. A drive-through was never affected; only a stop was.

Not larger, either. One car back in the queue is another `MIN_GAP = 5.3`, past half the 20-unit
block pitch, and resolving there would pop the rider out mid-block with the pin still a visible
distance off.

### Arrival requires direction

A fare only resolves — pickup or drop-off — if the player actually **sent** the taxi at it.

Without this rule a taxi cruising on random turns wanders into the pin by itself: measured at
**11 of 40 seeds** completing a drop-off with no tap at all. `directed` lives on the fare, is set by
whatever routes the taxi at it, and clears whenever that fare's target changes.

On the drop-off leg [the game does the routing](#the-drop-off-dispatches-itself), so the flag is
set there rather than by a tap — but it is set by the same call that plans the route, so a
drop-off still only resolves for a taxi that was actually sent at it. Where the rule keeps its
teeth is the kerb: `beginRide` clears `directed`, and a rider is only ever collected by a taxi the
player pointed at them.

There is one taxi, so `markDirected` also clears the flag on whatever fare held it before: tapping
a second waiting rider re-routes the car and moves `directed` to that rider, rather than leaving
the abandoned one still marked. Without that, the abandoned rider stayed armed — if the new route
happened to pass within `ARRIVE_RADIUS` of its corner, it resolved a pickup too, and the taxi ended
up "carrying" two riders off a single seat.

### The taxi's roof sign

The passenger **figure** is white — deliberately colourless. Before pickup any taxi could take any
rider, so a colour on the *person* would imply a commitment that doesn't exist. The crystal over
their head and [the disc under their feet](#the-disc-says-it-again-on-the-ground) are both spoken
for by the clock, which is why the figure between them has to stay out of the way.

The **roof sign** (`geometry/roofsign.js`) is lit while the taxi is free and simply not there while a
rider is aboard, the way a real cab's roof light says "free" — there is no off state to look at, so
off is the plain chequered roof. It sits across the roof like a real cab's, in the chequer's own white
(`taxiSign`), and its glow pulses at 1.1 Hz so it reads as a lamp rather than paint. On drop-off it
**pops up** out of the roof, tall and thin, does one forward flip at the top of a ~1.1-unit arc and
lands in a squash that rings out (0.5s); on pickup it **pops out** the same way, up off the roof with
the same forward flip, shrinking and fading over the way down instead of landing (0.5s). A re-light
mid-exit, or a pickup mid-pop, turns round in the air and carries on along the same arc. While lit it breathes on its mount (a 5% volume-preserving squash at 1.5 Hz),
wobbles when the taxi brakes or boosts, and leans back under acceleration.
It comes off for a hat on the roof itself, the shop's or the
[holidays' Santa hat](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs); with the hat on the
goose, the mirror ball or whoever is in the ejector seat, it stays.
`?roofsign=classic` takes it off the car. History:
[the roof sign](gameplay-history.md#the-taxis-roof-sign).

#### The drop-off is a ring, and it wears the rider's clock

The disc on the tarmac and the off-screen pointer that stands in for it are painted from the
[urgency scale](#urgency-is-one-scale), at whatever level the rider **in the car** is standing at.
Nothing floats above it.

**It has no head.** A diamond on the board means a clock, and a ring means a place the taxi is being
driven to: a crystal over the drop-off would be a second diamond reporting nothing, and the player
would have to tell "a clock is running here" from "this is just a place" by hue on two otherwise
identical shapes — when the ring is already saying "this is just a place", at ground level, where
the driving happens.

What that costs is a rooftop silhouette: a crystal would stay visible over the skyline for a beat
after the ring itself had slipped behind a tower. The
[off-screen pointer](rendering.md#off-screen-fare-pointers) covers the far end of that — a
drop-off outside the frame — and inside the frame the route band runs all the way into the disc, so
there is a line to follow to it. A drop-off briefly hidden behind a building on a road you are
already driving down is the case that is genuinely worse, and it is worth what it buys.

**The colour is the rider's clock.** Hue on a fare marker means urgency, and the drop-off has no
clock of its own — but a colour does not have to *distinguish* to be worth reading. The ring is
where the player is looking — it is the thing being driven at, at ground level, for the whole second
leg of a trip — and the deadline they are racing is the one attached to the rider in the car. Putting
that clock on the tarmac means the answer arrives without a glance up at a 29px crystal riding a
moving roof. The disc reports nothing *of its own*; it repeats what the crystal above the taxi is
already saying, in the place the eye already is. A VIP's stays its
[fixed purple](#vip-pickups) at every level, the same exception the crystal makes.

So the marker language is: **shape says what a thing is, hue says whose clock is paying for it.** A
diamond is a clock, a ring is a destination, a band is a route — and all three of them, for one
trip, are the same colour. See [rendering.md](rendering.md#the-drop-off-ring--geometrymarkerjs).

The one decision all of this defers is still deferred: nothing on a marker says which *taxi* is
taking a trip. The day there is more than one, that stays the player's call.

#### The route band wears it too

`src/game/routeline.js`, painted per frame from `fares.colorOf()` on whichever fare the taxi has
been [sent at](#arrival-requires-direction). The band belongs to the car, but the car is not the
news: a route only exists because a fare is draining at the end of it. History:
[the route band](gameplay-history.md#the-route-band-wears-it-too).

Santa's trip is the exception: to him and with him aboard, the band is a **candy cane**, red and
white stripes slanted across it and rolling toward the destination (`setCandy`, `CANDY_*`; Tyler,
2026-12-24). It is laid at twice the band's usual weight, since a 0.38 tint of red over asphalt read
as rust, and blended `normal`, since added to a sunlit road the red came out salmon. The chevrons and
the pulse stand down under it: a crest of the pulse bleached whole stripes. Round a bend the stripes
fan like a cane's crook, which takes `aPinch` (`bandTriangles`): distance along the band interpolated
flat over a bend's trapezoids kinked every stripe at the diagonal. `?candycane=classic` paints him the clock instead.

It is the **largest thing on the screen by a wide margin**: a lane-width band running across half the
city, on a road the eye is already following because that is where the taxi is going. Urgency
carried there is urgency the player takes in while doing the thing they were doing anyway, instead of
having to look away to a small shape at the edge of vision. Both the destination and the trouble
arrive in one read.

`PALETTE.routeLine`'s yellow is still the fallback for a route with no fare behind it — the
[recovery](traffic.md) re-route, and a route poked in by hand from the debug panel. A route sent
*at* a package — the [empty-seat dispatch](#with-a-rider-aboard-a-package-is-a-detour-with-the-seat-empty-a-destination)
— wears the courier's own cyan instead: a package has no clock, so an urgency hue there would be
reporting a countdown that does not exist.

### The taxi marker

A yellow down-pointing triangle hovers over the taxi while **no rider is aboard**
(`game/taximarker.js`). Playtests on 2026-11-23 kept finding players who couldn't say which car
was theirs. The [opening vignette](#the-opening-vignette) was supposed to answer that, but it shows
the car at door zoom, pulls back to play zoom, where the taxi is about 30px among the traffic, and
then the tutorial pans away to the first rider. Tyler's spec: a simple yellow triangle above the car.

It's up from the moment the taxi leaves the garage until a rider gets in, and again from each
drop-off. It goes down in the garage (the same `hud-away` beat as the HUD), during a getaway, in
the crash replay, on the title screen and when the run ends. While a rider is aboard the route band
and the drop-off pin already say where the car is going, and the camera is following it.

It's a DOM element rather than a mesh so that it stays the same size in pixels at every zoom,
reads over a tower standing between the taxi and the camera, and needs no shader on either
renderer. Flat fill in `taxiBody` with a `taxiTrim` outline and no gloss. Its point sits 22px
above the roof and it holds still: no bob, and it's projected through a shake-free copy of the
camera (`controller.steady`), so a hit jolts the city but not the triangle. Until 2026-12-22 it sat
10px up, bobbed 4px and jolted with the camera shake a frame behind the car, which read as it
rattling loose on every bump. `?taximarker=classic` takes it off.

## Steering

**Joystick mode, on by default** (Tyler, 2026-12-06: "Let's make joystick mode default"). Everything
in this section is behind the Joystick mode switch on the Settings page, among the rows five taps on
the heading reveal (`joystick` in game/settings.js). Off, the game is tap-a-rider auto-routing.
Flipping it reloads the page, because steering, the stick and the pedals are put together at boot.
A stored setting only counts if the row wrote it (`joystickPicked`): every save writes the whole
object, so a player who never touched the row has the old default on disk and starts on the new one.
`?steer=` on the URL outranks the switch, and `?steer=classic` is tap-a-rider for the load.

**With it on, the player drives the taxi, freely** (`src/game/freedrive.js`, on test). A virtual stick bottom
left (`src/game/joystick.js`) is a heading: its direction on screen is turned back into a ground
direction through the live camera, and the taxi swings toward it. The taxi is a body with a
position, a heading and a speed, off the lanes altogether. Tyler asked for "the maximalist version
that just uses real physics... fully responsive to the joystick" after the queued-turn steering
below still made last-minute turns hard.

**The controls are translucent white glass** (`body.controls-glass` in index.html; Tyler,
2026-12-04: "make it kind of like translucent white so that it doesn't obscure as much of the
screen"). The stick is a pale disc with a paler knob, no blur and no outline, and it fades back while
a thumb is on it. The brake and the gas are flat white discs at their old sizes with no label (Tyler: "remove the
gas / brake text"; the position says which is which), set 12px apart rather than the 22px the NES discs use (flat discs have no surround to fill the gap, so the same gap read wider; Tyler: "bring the brake button a little closer to gas"), which shrink to 0.88 on a press and spring back past full size on release. The knob, the brake and the gas each wear a 2px white ring a step brighter than their fill (45% round a 26% disc, 70% round the 50% knob) for an edge. A soft dark shadow
under each disc keeps the white legible over a pale road. `?controls=classic`
puts back the dark blurred well and the NES B and A discs.

- **Speed: gas and Loco in one, and the brake.** No cruise, and two buttons: the brake (B) and the
  pill (the orange A), which is the gas, and the gas *is* Loco — the burn, the flame, the wheelie,
  the kick, `taxi.boost` for the rules — up to `loco` (24.2) at `locoAccel` (24), the whole time.
  No fuel gauge and no refills: the tank is bottomless and hidden (Tyler, 2026-11-29: "just have
  loco be gas. No bar, refills etc. you just rocket around the whole time", after "combine loco and
  gas into one... collapse this whole thing into two buttons"). With neither pedal down the car
  rolls to a stop (`roll`, 3 u/s²). `?fuel=limited` brings the tank back: Loco while it has fuel,
  plain gas once dry, to `gasTop` (16 u/s) at `gasAccel` (16.5 u/s²), refilled only by pours
  (drop-offs, packages, the gas station, Big Air, a drift kick) since the climb out of empty is off
  (`setTrickle`) — a thumb holding the gas through it rolled straight back into Loco every nine
  seconds. `?locobutton=classic` puts back the row of three: brake, a green gas pedal (`#gas`,
  F, R2/R1) and Loco on its own button, with the tank bottomless unless `?fuel=limited`. F and R2
  are Loco wherever there is no green pedal.
- **No Loco push-in.** Loco is the gas and held all the time here, so the camera's Loco zoom
  (`LOCO_PUNCH`) is off in Joystick mode (Tyler: "kill the loco camera zoom in");
  `?locozoom=classic` keeps it.
- **Traffic knows it is there** (`freeInLane` in sim/traffic.js). While the taxi is plainly in a
  lane — within 2.2 of its line, inside its length rather than in a junction box, pointing within 40°
  of its way — it is listed in that lane like any car, so the car behind follows it, queues behind it
  stopped and brakes when it cuts in. Sideways, on the pavement, reversing or in a box it is in no
  lane and unseen. It is never in the yield lists: traffic follows the car in front and does not give
  way to a taxi that obeys no stop (the "traffic behaves consistently" rule). Before, `taxi.free` left
  it out of the bookkeeping and a car drove into the back of a taxi stopped in its lane.
  `?freetraffic=classic` puts that back.
- **Speed: cruise and Loco** (`gasPedal` off). Hands off, it holds its heading and rolls at cruise
  (8.5 u/s). Loco is the game's own Loco top (`boostCruise()`); the first cut ran 15 and Tyler
  called it too slow. The brake stops it. Loco is the button itself (`locoHeld`, `boost.isActive()`): letting go is back to
  cruise in ~0.35s (`COAST`, 30 u/s²). It used to read `taxi.boost`, which is `isEngaged` and keeps
  the boost's one-second tail for the rules (a crash in it still counts as a boosted one), and
  coasted down at 7 on top — about 2.5s of Loco after the thumb came up.
- **Weight.** The taxi carries a velocity, and turning the nose does not turn it: what was forward
  becomes partly sideways, and the tyres take that back at `LAT_GRIP` (46 u/s²) and no faster. The
  swing itself has inertia (`YAW_LAG`) and is capped by the turning circle at that speed (below).
  Measured: a quarter turn at full Loco takes 1.28s and carries 20.5 units before the nose is
  round, and the course is back on the nose 0.13s after that, so it does not skate. A hard turn above cruise scrubs speed
  (`TURN_SCRUB`). Lifting off Loco or braking is how a tight corner is made. On top of the flat
  grip, `slipCatch` (`SLIP_CATCH`, per second, 0 by default) takes back that share of the slide as
  well, so a turn that asks for more than the grip has slides to `(demand − grip) / catch` and no
  further, instead of sliding wider for the whole corner. It applies in normal turning only; a drift
  and the handbrake keep their own grip. On Tyler's tuned circles (0.5 and 2), a 90° turn at the gas
  top of 16 u/s peaks at 12° of slip with no catch and 0° at a catch of 10 (or a grip of 65); at
  Loco's 24.2 it is 43° against 6° (18° at grip 65). The catch can thin out with speed: `catchTop`
  (`CATCH_TOP`, the panel's Fast catch, 1 by default) is the share of it left at Loco's top speed,
  scaling in a straight line from the whole of it at a standstill, so a fast turn can slide further
  than a slow one.
- **The ¾ stick ignores the camera's tilt.** The camera looks down from 33°, so streets that meet
  square on the ground are drawn 28.6° off horizontal, and reading a push exactly as drawn put the
  natural 45° diagonal just outside its street's snap window and made the stick 1.83× as sensitive
  near horizontal as 0.55× near vertical. So by default (`stickCorrect: 0`) a push is read as if the
  ground were not squashed: the four streets sit on the stick's four diagonals, each with a centred
  29°–61° snap window, at an even 1° of heading per 1° of thumb. The Drive panel's "¾ tilt
  correction" slides back to the exact reading at 1 (`screenToGround` in game/freedrive.js).
- **The street magnet is measured on the stick.** Its window (`assistDeg`, ±22° in free driving) is
  judged in thumb degrees (`stickMagnet`), so every street gets the same width of thumb whatever the
  tilt correction.
- **Lane assist** (`laneAssist` in game/freedrive.js) holds a car roughly lined up with a street in
  the lane running that way, at full strength since Tyler, 2026-11-29: "turn UP lane assist" (1, up
  to 22° of bend, `laneRate` 3.5/s, from 0.8, 15° and 2.5/s, which `?laneassist=classic` puts back), like a car's lane-keeping: hands off it will not wander onto a kerb or
  into a wall, and with the stick it is a pull the stick can overpower (Tyler: "like there is a
  subtle magnet that's pulling the car into the lane"). It aims at the lane's centre `laneLook`
  (0.9s) of travel ahead, so it closes a gap over the same time at any speed, and works within
  `laneWindow` (25°) of a street's direction, fading out across the window under the stick so a
  deliberate turn passes through. Hands off it steers at its own `laneRate` (2.5/s) rather than the
  stick's stiffness: measured from three units off at Loco, it overshoots by 0.4 and is within 0.1
  of the centre in 3.6s. It is independent of the street magnet. The first cut, "road keeping",
  only ran on a heading the magnet had snapped exactly onto a street, and bent it by a fixed angle
  per unit off centre, which weaved at speed; with the magnet at 0° it never ran at all.
- **Lane assist waits out a corner's slide** (`LANE_SETTLE` in game/freedrive.js; Tyler, 2026-12-26:
  "the car is just over correcting a lot … out of turns"). With the stick held, a car sliding sideways
  at more than 1.5 u/s gets no lane pull; the pull eases back in over 0.4 s once the slide is spent. A
  turn at Loco leaves the car sliding wide of its new lane, and lane assist used to bend the nose up
  to 22° past the street to fetch it back, just as the thumb went for the next corner. Scripted
  right-left-rights at Loco (153 turns, web and native identical): the nose more than 15° past the
  exit street on 30 before and 4 after, median 4.7° → 0°. `?lanesettle=classic` pulls mid-slide.
- **A thumb that slides on after a turn is a new push** (`PUSH_SETTLED` in game/freedrive.js; Tyler,
  2026-12-26: "taxi goes the opposite direction I intend … like flip flopping between normal and
  inverted"). A push past a side street is read as that side street unless it is within 23° of straight
  behind (`reverseCone`), and "behind" used to be measured from the street the car was on when the thumb
  came *down*. Chaining corners without lifting, a push 30° to 60° wide of the next side street then
  spun the car right round, and one 30° to 60° off the road was ignored; the same pushes after a lift
  went where they pointed. Over 416 scripted second pushes, 30° or more off the road ahead and up to
  60° wide of a side street: 48 spun round and 48 ignored at town speed (47 and 47 at Loco), now 1 and
  4 (none at Loco); what is left is on the bent streets. Once the nose is within 20° of its new street,
  moving the stick 24° starts the push again from there. `?pushturn=classic` is the old reading.
- **Against a wall, the stick keeps the nose** (`WALL_SQUARE`, `wallHold` in game/freedrive.js; Tyler,
  2026-12-29: "I get in a state after certain turns where the taxi spins and keeps over correcting").
  A turn at Loco runs wide, so it often ends against the building beside the street it was for, stick
  held still. The wall turned the nose one way (`wallTurn`) and the stick turned it back, every frame;
  met nearly square on, the nose ended up to 88° off, the corner pilot took that for the street the
  car was on, and it drove off sideways. Now a stick pushed within 30° of straight in holds the nose
  where it points, and the body slides along the wall at 10 u/s to the nearest way past within 8 units
  (none: it stops there, as before). Leaning further to one side, the nose is laid along the wall that
  way, and the pilot no longer waits for a corner while pinned.
  Over 624 random thumb pushes at Loco, with the reading below, the nose wandered more than 30° extra on
  105 before and 38 after (13.7° → 6.5° on average). `?wallhold=classic` lets the wall swing it.
- **One reading per push** (`PUSH_REST`, `onePush` in game/freedrive.js; Tyler, 2026-12-29: "It's just
  turning in free space on the road ... It's back to the inverted stick issue too"). A push started before
  the nose had settled on a street was still judged from a street or two back, and judged again every
  frame: the taxi came round to a diagonal stick, sat on it, then swung up to 65° off it when that old
  street's side street came into reach. Now a thumb that rests for 0.1s and then moves 24° is a new push,
  judged from wherever the nose is, and a reading holds until the thumb moves. Over four sets of about 250
  open-road pushes, the nose turned more than 25° the wrong way on 11 before and 1 after. The pilot,
  waiting for a corner to open, straightens a half-turned nose at 1 rad/s (`PILOT_GLIDE`) rather than
  flicking it back. And lane assist bends a *held* stick by 8° at most (`KEEP_HELD`; hands off, still `keepMax`): it swung the nose
  12° or more past the street on 23 of 280 turns at town speed, now none. `?onepush=classic` is both as before.
- **A flick inside a turn is a small correction** (`FLICK_TIME`, `flick`; Tyler's screen recording,
  2026-12-29: "the quick flick to the right then left didn't register. I was trying to follow the yellow line
  and trace around that curb"). Left round a curb, right for 0.2s, left again: the flick swung the nose back
  to the right, and the second left, landing low on the stick, was then nearer by the right, so the taxi spun
  out of the turn. A push against a turn that has swept 40° now turns the nose at half rate for its first
  0.1s, and a thumb back near where it was within 0.45s carries the same turn on. Held longer it is a push
  like any other. `?flick=classic` is before.
- **A thumb rolled round the rim leads the taxi** (`ROLL_RIM`, `thumbRoll`; Tyler's screen recording,
  2026-12-30: "I wanted to turn to the street next to the southwest face of the taxi depot but the car
  continued in a 360"). Turning right, then a push back to the left for the street, and mid-turn the thumb slid
  on round the rim, which read as back from a flick: the taxi gave up the left and carried the right on. Now
  a thumb that stays out near the rim keeps the turn it is leading once that has swept 40°, even past straight
  behind the taxi. Cut back across the middle of the stick, or lift, and it takes the short way round as before.
  Replayed from 96 starts, the taxi swung back on every one before and on none now. `?thumbroll=classic` is before.
- **Open ground is there to cut across** (`CUT_FROM`, `bankCut`, `cutAcross`; Tyler, 2026-12-30: "I find the
  new river walk corners hard to cut", then "We just happen to be off the road network, and that's totally
  fine. We shouldn't be stuck to the road"). A push made early, its usual aim behind a building or a railing,
  used to be held on the road until the corner opened. Now, where a straight line over at least 2 units that
  are not road reaches the street sooner, the pilot flies that: parks, plazas, lawns, wide pavements and river
  banks alike. A corner with a building on it is cut over its pavement, as tight as the wall allows. With no
  street to cut to and nothing solid on the stick's own line, the push is the player's. Over 1,216 early
  pushes at every turn in the phone's city, the hold fell from 7.1 frames to 4.1 and turns made rose from 877
  to 934, with walls touched on 77 both ways; round the river the hold fell from 7.3 to 2.8.
  `?bankcut=classic` is before.
- **A flick round a car is a whole pass** (`PASS_STILL`, `passAssist`; Tyler, 2026-12-30: "a gentle flick
  helps you pass around em. Today it's super hard to pull it off without over correcting"). With a slower car
  close ahead in the lane, a push up to 35° off the street, or a harder one let go within 0.25s, moves the
  taxi over by as much as the car needs plus 0.6, takes it past, on past the next one if that is as near, and
  back into the lane. It works to either side. A thumb held out keeps it out; a push past 55° for 0.12s takes
  the wheel back. With a wall or an oncoming car in the way, or no car to pass, the push is a push, and a real
  turn steers the same with a car ahead or without. Over 384 scripted gentle flicks on four streets, 95 got by
  cleanly before and 384 after. The **Pass assist** row in Settings switches it, live, on by default (Tyler,
  2026-12-30: "Make pass assist a settings toggle"); `?passassist=classic` is off.
- **Lane assist carries on through the Y and the V** (`LANE_THROUGH`, `throughTurn` in
  game/freedrive.js; Tyler, 2026-12-24, hands off down the V's arm and into the depot: "the lane
  assist doesn't work here"). A junction box has no lanes, and at the bent junctions the road turns
  inside it — 36° from the V's arm into its stem, 46° from one of the Y's arms into the other — so
  lane assist let go at the end of the lane and the car ran on straight into whatever was there.
  Now, with the stick let go, a car on a lane whose road carries on through one is picked up within
  30 units of the box and steered along a single path: the rest of its lane, the turn traffic drives
  through the box, and the start of the road beyond, aiming 0.55 s of travel ahead (lane assist's
  0.9 s cut the inside of the arc at Loco). It lets go 6 units down the far road once square to it.
  *Carries on* is the network's one `straight` there (the V's arm into its stem) or, where it has
  none, the exit on the same grid street (the Y is still the grid's T, so from one arm the other arm
  is the street). From the Y's stem, from an arm's end at its cross street, and at every plain T or
  crossroads there is no such turn, and a car let go there never picks a way on its own. A push takes
  the car back the same frame; it never runs while the stick is held, so the pilot, the detent and
  the open-lane choice own a junction exactly as before, and it is off while reversing or drifting.
  Measured hands off from ±2 off the lane at 10, 16 and Loco through every continuation of Tyler's
  city (tools/bendsweep.mjs): 86 of 110 runs touched a wall before and 53 got down the far street;
  now none touches one, all 110 do, and they are 0.28 off the lane's line there on average (worst
  0.84); no speed is given up for it. Replaying Tyler's crash, the car follows the arm into the stem
  and on down it. `?lanethrough=classic` is the old let-go.
- **The shipped values are Tyler's, off the Drive panel** (`FREE_TUNING` in game/freedrive.js,
  2026-11-25), and several differ from the measured first cut the bullets here describe: a fixed top
  speed of 24.2; `turnTop` 2, which sits under `turnTight` so the circle is 2.6 at every speed and
  the 4 rad/s `TURN_MAX` backstop holds the turn above ~10.4 u/s (a 6-unit circle at the top); a
  near-instant nose (`turnGain` 30, `yawLag` 0.01); the street magnet off, lane assist doing the
  holding; walls turning the nose at 2.5 rad/s. tools/steer.mjs checks the weight and turn mechanisms
  against the first cut's values (`CRUISE()`), and everything else against these.
- **The turn detent** (`turnDetent` in game/freedrive.js) is **off by default** (Tyler, 2026-12-24:
  "turn off 'turn' by default; lane and pilot feel good"). The corner pilot now flies the turns that
  would hit something and lane assist squares up the rest, so the Turn chip in 🎛 and
  `?turnassist=classic` are how to put it back. Replaying 651 pushes from Tyler's recent logs
  (tools/pushreplay.mjs, thumbs recorded with it on): the nose past the exit street median 8.8° →
  11.7° without it, pushes ending 25–40° past 91 → 103, pushes touching a wall 179 → 199, turns made
  450 → 454, unwanted reversals unchanged; tools/pilotsweep.mjs, with the stick held on the street,
  cannot tell the two apart (566 → 565 of 1,296 made). What it does when on: once a corner has swung 45°
  (`DETENT_FROM`, so never a lane change or a correction on a straight), a nose coming within 25° of
  a street's direction (`DETENT`) is held on that street, like a click on a dial. A stick swung on
  past it by less than 40° (`DETENT_BREAK`) is ignored; further than that goes straight through, for
  a U-turn or a diagonal off a corner, and a stick pulled back more than 25° short lets go too. It
  holds only while the thumb stays put: the stick moving 12° (`DETENT_MOVE`) from where it was at
  the catch is a new instruction and is obeyed, so the straight after the corner steers as freely
  as ever. Measured: a right turn swung to a push that reads 124° settles at 90° (124° without).
  Not under `turnSteer`, where a held push is a turn that keeps going. Tyler, 2026-12-01: quick
  lefts and rights "oversteer and sort of do a partial U-turn... there isn't any friction to the
  turn".
- **The drift: gas into a turn, hold the handbrake, gas again.** With the stick asking for a turn
  at speed (10 u/s and up, `driftMinV`), the brake going down puts the car on ice (`driftIce`; Tyler,
  2026-12-25: "the drift isn't a drift (the car comes to a stop vs like mario kart where you're sort
  of on ice)"). It keeps its speed, less 1 u/s a second: a corner taken at the gas's 16 u/s with the
  brake held a second comes out at about 15. What is steered is the direction of travel, which comes
  round to the stick at `iceTurn` (2.5 rad/s, so a corner is ~0.7s and fits the street at any speed),
  while the nose hangs up to `iceAngle` (48°) inside it. It lasts as long as the brake is held: once the car is going
  where the stick points the tail stays out 16°, and pushing the other way swings it across. A wall
  met within 37° of straight along it is slid along; a harder one ends the drift unpaid.
  - **Which thumb lands first does not matter.** A brake up to 0.45s ahead of the stick (`DRIFT_LEAD`)
    is the same move, and the speed it had cost is given back.
  - **Letting go pays.** Held past 0.12s (`DRIFT_HOLD_MIN`, the 🎛 panel's *Drift hold*) it kicks the moment the
    brake comes up, gas or no gas (Tyler, 2027-01-02: "the boost needs to activate when you let go"; it used to wait for the gas), **on the garage's [chrome wheels](#parts-on-the-street) only**, once the nose has come round 30° (`DRIFT_HOLD_KICK_DEG`), counted from the start of
    the corner rather than from the brake (`cornerSwept`).
  - **A tap is a brake.** Let go inside 0.12s (0.2s until Tyler, 2026-12-26: "activating a drift
    boost is a little harder now"), the slide ends at once, the gas after it pays nothing,
    and the car then brakes for as long as the tap was down (`tapDebt`): until it is let go there is no
    telling it from a drift. Tyler, 2026-12-21: "a short brake tap and then gas to not be a boost
    (make it easy to corner and control speed)".
  - Off both pedals the tyres bite back over `driftGripRamp` (0.4s) and the slide runs on until the
    stick straightens for 0.35s, unpaid; under 6 u/s it ends unpaid. Lane assist is off throughout. A
    brake held going straight is a brake.
  - The panel's *Drift corner* and *Drift angle* tune the slide. `?driftice=classic` puts back
    [the handbrake before it](gameplay-history.md#joystick-modes-carving-handbrake-2026-12-25);
    `?drift=classic` the tap before that.
- **The U-turn: gas, a sharp turn, tap the brake, tap it again, gas.** A second brake press within
  0.5s (`UTURN_WINDOW`) of letting go of the first — a drift held, or a tap mid-turn at speed, which
  on its own would only have braked; this press needs no turn asked and only 6 u/s, since the tap
  and the corner have already scrubbed speed — swings the nose on round the way
  the corner was going until it faces back the way the car came into the corner, at a half turn per
  `UTURN_TIME` (0.6s), the velocity following it: a hairpin at speed, about a lane over at 20 u/s.
  The stick steers it (Tyler, 2026-11-30: "I want some steering in it!"): pushed on round the way it
  spins it turns up to 1.5× as fast (`UTURN_STEER`) and lands nearer, pushed back against it as
  slowly as 1/1.5 and lands further over — 2.5 to 5.7 units of radius at 20 u/s. It always stops
  facing back; the stick only decides where. It comes out still drifting with the half turn counted, so the gas kicks it as any drift.
  The screech, four-wheel rubber and the bootleg's chirp-and-catch haptic (`uturn`) mark it. Tyler,
  2026-11-29: "Let's bring back the uturn now". A wall cuts it short.
- **The drift kick needs the chrome wheels** (`gear().kick`; Tyler, 2026-12-28: "the chromies item should unlock
  drifting", then "just Chromies"). Any taxi can slide a corner, and on stock or monster wheels the gas ends the slide the
  same way, but the car only grips and drives on: no kick, nothing on the meter, and no
  [Big Air off an arch](river.md#the-drift-launch), which a kick is what carries (or the rocket engine). The drawbridge and the parked ramp
  trucks fly without one. `taxi.plainDrifts` counts these, so a thrill seeker who asked for a drift takes one as
  landed. `?driftboost=classic` pays the kick to every taxi, as does `?garage=classic`, which has no shop.
- **A drift lasts 3.5 s at most** (`DRIFT_HOLD_MAX`, the 🎛 panel's *Longest drift*; Tyler, 2027-01-02: "have a
  max drift hold. Right now you can drift forever lol"). Then the tires bite by themselves and the slide pays what
  it had earned, with the thumb still on the brake. That press is spent: it does not cut the kick short and cannot
  start another slide, and once the kick is over it is a brake again. Without the chrome wheels there is no kick, so
  the car just brakes. A half turn starts the clock over.
- **The kick** comes out at `DRIFT_KICK` times the Loco top (1.2×, 29 u/s) for its carry, and it is that
  speed every time (Tyler, 2027-01-02: "tune down the boost. It's too much and hard to steer", "make each level just
  increase how long the effect lasts, not ramp up the velocity"). It used to climb with the chain and the
  wheels' charge, from 34 to 50 u/s, and the turning circle grows with the square of the speed. Start
  the next drift within 2.5s of the kick
  ending (a brake press mid-kick ends the kick and starts the next slide) and it comes out a tier
  longer (0.6, 0.75, 0.9 s); a wall or a drift that runs out breaks the chain. It reuses `taxi.drifts`, so
  the bark of fire, the combo and the violet flame are the lane drift's own. With the tank
  bottomless the kick's fuel refund goes nowhere and its sparks into the gauge are skipped; under
  `?fuel=limited` it refunds a sixth, a ninth, a twelfth, as the game's does. `?driftkick=classic`
  leaves the slide unpaid. The 🎛 panel's **Drift kick speed** scales the kick's margin over the Loco
  top (1 is the table above, 0 is no faster than Loco) and **Drift kick time** its carry (`kickPower`,
  `kickTime`; Tyler: "The drift combo kick is a little too strong in joystick mode").
- **Big Air off a parked ramp truck.** A flatbed stands at the kerb with the bed tilted
  down to the road ([traffic.md](traffic.md#the-parked-ramp-trucks)). Straight down the lane at 8.5 u/s or
  more takes the taxi up and off, and it is Big Air whatever the speed: no Loco and no drift kick.
- **Big Air off the arches.** On the gas over an arched bridge, within 20° of straight along it
  (`ARCH_ALIGN`), the taxi leaves the deck `HOP_LEN / 2` short of the crest on the rails' hop, and
  with a drift kick in hand (or one that ran out on its own within the last 12 units,
  `DRIFT_LAUNCH_GRACE`) the hop is Big Air, as long and as high as its speed makes it ([river.md](river.md#the-drift-launch)): the slow-mo, the slam,
  Crushin' It and the combo, all the traffic model's own (`launchHop`; it poses the arc off
  `taxi.travelled` and fires the landing). The free model squares the heading onto the bridge as it
  leaves and flies the car straight on, deaf to the stick and the brake and over the far bank's
  walls, because only a straight line along the road it left is sure to come down in the street past
  the far bank. So the move is the rails' one: drift out of the corner onto the bridge road and stay
  on the gas. A slide still going when it reaches the launch counts too: having swung the 30° a
  handbrake drift needs to pay, it pays there and flies, allowed 35° off the bridge
  (`ARCH_ALIGN_SLIDE`) because a slide comes onto the deck with its nose still swung round. The
  arches start at the bank's junction, which leaves 9 units from the corner to the launch, and a
  drift held through it reached the crest still sliding with the thumb on the brake and hopped
  nothing (Tyler, 2026-12-05: "drift combo isn't trigger big air when doing it over a bridge"). A
  car carrying a kick gets the same 35°. And a slide turned in late swings wide onto the bridge's
  end post or railing, which a street corner does not have, and a wall ends a drift unpaid: a drift
  that had swung far enough and was ended by a wall within the last 12 units counts as still sliding
  (`wallSlideAt`; Tyler, after the first fix: "Even when drifting over a bridge I get the boost flames
  just no air"). A kick flies on whichever pedal it was let go onto, the gas or Loco: until 2026-12-26
  the launch asked for Loco, so a kick on the plain gas crossed the crest flat (Tyler: "much harder to
  hit a max air off a bridge"). The flat hop, with no kick, is still Loco's. **The rocket engine needs no
  kick** (`gear().archAir`; Tyler, 2026-12-29: "no drift needed; the rocket engine is so powerful"): Loco Mode over an
  arch with it on is Big Air, on any wheels, within the same 35°, and leaves at the rocket's top speed or faster. The
  plain gas crosses flat, since the rocket only burns with Loco. One launch per crossing; slower than cruise or on a slant it drives over the hump.
  Tyler, 2026-12-01: "make ... big air work". `?freeair=classic` drives over the arches flat (and
  takes Mega Air below with it).
- **The drawbridge: a wall, or Mega Air.** Off the lanes the taxi is deaf to the closures, so the
  arms are solid (`bridgeGate`): from when they start down until they are half way back up, the road
  from arm to arm is a box cut out of the collision field (`arms`/`barred` in game/drawbridge.js),
  and the taxi stops at the arm. While the lamps flash with the arms still up (`clearing`) it is a
  road, and a taxi on the deck holds the lift there like any car. The way past is to smash the arms
  (`bridgeSmash`): on the gas at hop speed, lined up within 20° and reaching within 1.5 units of the
  near arm (`MEGA_AIR_REACH`), the arm gives whenever the leaves are below 45°, rising or falling. With
  the leaves up more than 2° (`SMASH_FLAT`), or lifting at all, the taxi knocks the arm and flies the
  traffic model's bridge arc, squared onto the span: up the leaf at its own speed and off the tip as a
  projectile, its height and length set by that speed and the leaf's angle
  ([river.md](river.md#the-bridge-jumps-on-physics)). Clear of the far bank and over an ordinary hop's
  height it is Mega Air +3, with the slow-mo and the slam. Anything smaller is a hop, and one low over
  the far arm goes through it the way the flat smash does. The arms only give to a taxi going fast
  enough to clear the gap. With them flat (the arms coming down before the lift,
  the end of the lowering, the arms going back up) it smashes through both arms and drives straight
  across. "On the gas" is Loco, or either pedal with a drift kick in hand. Past 45°, off the gas or too slow, the arms are the wall. Tyler, 2026-12-01: "do the draw
  bridge"; 2026-12-03: "when the drawbridge is at like not its full tilt ... I should be able to smash
  through the barricade and make the jump". It first gave only where the rails' gate does, rising
  through 8°–45°, a couple of seconds of the cycle; `?bridgesmash=classic` keeps that.
  `?freebridge=classic` drives across it whatever it is doing.
- **The stops come to you.** A free taxi has no route for a tap to plan, so the burger joint, the
  gas station and the garage take it by driving in (`freeStops` in main.js). Within 24 units of a
  drive-through's mouth the lot is held for the taxi (`arm` in game/burgerrun.js), and it is taken
  once it turns in through the entrance and comes over the kerb onto the lot: within 1.6 units of the
  lot's path, from a unit short of the entrance kerb to three past it, pointing along it (`onTheLot`
  in game/drivethru.js). A damaged taxi within 18 units of the garage raises its door (`beckon` in
  game/opening.js, on the visit's own curve, and down again if it turns away), and being up either
  driveway past its kerb, within 1.6 units of the way in (`nearIn`), starts the repair visit from
  where the car is, the door carrying on from however far up it already is. The burger joint also waits for the gas to be let go ([the burger run](#the-burger-run)). Driving past either is
  driving past: the first cut caught the taxi on the lane at the mouth, the routed taxi's catch, and
  Tyler drove straight past the burger joint and "got sucked into it" (2026-12-02). A tap on one does nothing. The gas station takes only a taxi
  with the $5 for [its boost](#the-gas-station). Tyler, 2026-12-01: "make the drive throughs work on
  drive through ... have the depot open its doors when you approach and are damaged and then trigger
  the scene when the taxi pulls up". `?freestops=classic` leaves only the taps.
- **Skid marks.** Free driving lays rubber off the slide itself (`taxi.freeSlip`, main.js
  `layRubber`): from the first frame of a drift to its last, and on any turn sliding faster than
  `FREE_SKID_SLIP` (2.5 u/s) sideways, with the screech on the frame it starts. Hard braking marks
  all four wheels as it always has.
- **The stick alone creeps.** Off the gas with the stick pushed, the car rolls toward where it
  points at up to 7 u/s (under half the gas's 16), scaled by how far the stick is pushed (`creep`, `CREEP` in
  game/freedrive.js), so a thumb on the stick always gets an answer while real speed is still the
  gas's. Tyler, 2026-12-18: "have the taxi move a little so players get some feedback but gas is
  still required to really go"; raised from 3.5 on 2026-12-22, "like a slow cruise". Let off the gas with the stick held, it settles to the creep; let go
  of the stick and it rolls to a stop. A pull back in Turn steering is a reverse and does not creep.
  `?creep=classic` leaves a parked car parked until the gas goes down.
- **Brake and stick back to reverse.** Stopped, hold the brake *and* pull the stick back (pointing
  behind the nose in the ¾ views, down in Turn steering; `reverseStick`) and it backs up, to 8 u/s
  (`reverseSpeed`), for getting out of a corner — Tyler, nosed into a building: "I can't back up in
  any way". The brake alone stops the car and holds it: it first backed up on the brake alone, and a
  brake held to *stop* rolled backwards the moment the car did (Tyler, 2026-12-03: "let's not make
  break alone do the reverse"; `?reverse=classic` puts that back). A hold before it engages was the
  other way offered, and was passed over because it lags a reverse you do want and still surprises a
  long stop. **Braking a moving car only stops it**: it reverses on a brake press (or a stick pulled
  back) made at a standstill, never on the frame a braked car comes to rest (`reverseArmed`). Before
  that, braking into a sharp corner with the stick aimed at the street behind stopped and went
  straight into reverse, and with the stick aiming the tail the nose swung *away* from the thumb
  (Tyler, 2026-12-03: "feels like the taxi turns the opposite direction the joystick is pushing").
  Letting go of the stick or the brake rolls it to a stop and the gas pulls it forward, steering the
  nose from the moment the gas goes down even while the car is still rolling back. The
  turn rate is the speed's size, so it steers backing up and still cannot pivot when stopped. In the
  ¾ views the stick aims the *tail*; in Turn steering it steers like a car's wheel in reverse (right
  swings the tail right). Against a wall it slides tail first. Lane assist is off while backing.
  `taxi.v` goes negative for it, which the collision code already reads as a signed speed along the
  nose; `speedFactor` is its size.
- **How sharp it turns is two turning circles.** "Tightest turn" (`turnTight`, 2.6 units of radius)
  is the circle at low speed, and "Turn at top speed" (`turnTop`, 19) the circle flat out; between
  them the circle grows with the square of the speed, as a grip-limited car's does:
  `R = max(turnTight, turnTop · (v / top)²)`, ~2.9 at cruise. The nose swings at `v / R`, so a
  stopped car cannot pivot at all (Tyler: "you shouldn't be able to turn / pivot the car when
  standing still") and steering comes in with speed, and calms down again near the top (Tyler:
  "the faster you're going, maybe the steering is less sensitive"). This replaced five sliders that
  shared the job — a turn-rate ceiling, a low-speed circle, a grip cap, the grip's share and a
  top-speed scale (Tyler: "can we simplify that lol? that's like 5 controls") — tuned to the same
  circles. `TURN_MAX` (4 rad/s) stays as a backstop, not a knob.
- **The heading magnet.** Streets lie ~29° off the horizontal on screen and a thumb can't hold that
  to a degree, so a push within 16° of a street's direction is that direction, and a hands-off
  heading that close settles onto it. `?freeassist=off` drives it raw.
- **The ground.** The whole island is open: roads, pavements, lawns, plazas. Off the road the taxi
  rides up 0.35 (`taxi.kerbLift`). What stops it is a building, the river's railings, and
  the island's edge, 21.5 units past the ring road's centreline (`EDGE_REACH`: the slab's margin and
  half the fade, so the wall stands in the haze rather than at the ring road's kerb; the corners are
  the slab's own, grown to match; `?edgewall=classic` puts it back at the kerb, and the big city
  always keeps that). Where the fog of war keeps to a line drawn by hand ([city.md](city.md#the-fog-line)) the edge is
  that line instead, 5 past it (`FOG_PAST`), where the fog has mostly closed. The chase camera follows it half that far past the ring road
  (`setFollowMargin`). The river's walls are the railings drawn on it (`RAIL_WALL` in
  game/freedrive.js, 2026-12-24; Tyler: "keep getting stuck on railings and edges. the collision geo
  doesn't tightly map to the visual meshes"): the embankment walk and each bridge's footway are one
  drivable strip of kerb up to the inner face of the railing, the bridge's cut into the bank's with
  a rounded join (`RAIL_ROUND` 0.25), so a car crossing off the lane or slanted rides up the kerb and
  along the rail instead of stopping dead on the road edge two units short of anything. On 774
  scripted crossings of a recorded city that took the straight runs from 84 stuck to 0, and
  touched-a-wall from 158 to 10 (`tools/bridgesweep.mjs`). The body circle never reaches the water;
  the drawn corners of a car slanted into a railing reach 0.58 past its face. `?bridgewall=classic`
  puts the walls back at the kerbs. The skatepark is ridden, not walled (2026-12-24; Tyler: "easy to
  get stuck in the skate park; maybe we make it possible to drive through the bowl?"): each wheel
  stands on the park's own surface (`skateHeight` in city/skatepark.js through `groundAt`, followed
  at `SKATE_RATE` 30/s against the kerb's 12), so the taxi pitches up a transition, over the deck
  and down off its back, and rolls across the funbox; from outside it pops up onto the deck's back
  the same way, rather than meeting a wall it could pin itself on. Nothing in the park stops it: 0 of
  756 drives in, through and out stranded, against 330 with the boxes. Riders anywhere on the slab
  get out of the way (`ramps` in game/skaters.js). `?skateride=classic` is the boxes (`skateSolids`),
  and `?skatewall=classic` drives through the park flat. The cruiser parked at the
  donut shop, a capsule of radius 1 down its length blended into the kerb so the taxi slides round
  its ends instead of wedging beside it (`capsules` in `createCollider`, `?copwall=classic`). Trees
  are driven through: a park tree the car goes into bends away along its travel, with a smaller quicker
  swing across it so the crown loops and dips, and rings down over about two seconds: the crown
  swings 3.6 units at a 16 u/s hit and 4.5 at the Loco top (game/bighits.js; 2 and 2.7 under `?bighits=classic`; game/treesway.js — a vertex shader on
  the props and leaf-card meshes, matching each vertex's entrance anchor `aEntry` to the trunk;
  up to four trees at once). Tyler had the trunks as posts for an afternoon and took them out:
  "it doesn't feel good to like run into little poles". `?treesway=classic` puts the posts back
  (radius 0.6, set in hard rather than blended, a hard hit the bump's thump without sparks) and
  nothing shakes. The gas station's pylon sign is driven through the same way (Tyler, 2026-12-22:
  "make the sign not collidable"): the car going within its body radius, the pole's and 0.3 knocks
  it along its travel, and it leans ~6° at the gas top on a damped spring and rings down in about a
  second (`kickSign` in city/gasstation.js, main.js `driveThroughSign`; one rotation on the CPU, not
  the trees' shader, because the sign is its own mesh). `?signsway=classic` makes it a post again.
  The L train's columns are steered round instead (Tyler, 2026-12-22: "invisibly push the car around
  them so you never hit / run through them"): from 6 units out (`NUDGE_LOOK`) the car slides sideways
  off its line at a steady rate until its flank (the drawn half-width, 1.3) clears the shaft by 0.05
  as it goes by, and then carries on parallel, 1.7 over at most. Position only — speed, heading, a drift and its chain
  are untouched, and there is no thump or spark — with the drawn nose leaning up to 20° into the
  sidestep (`nudgeRoundPosts` in game/freedrive.js). Aimed dead at one it goes the roomier side,
  the right on a tie. `?ltrainposts=classic` drives through them.
  Corners get the same sidestep (Tyler, 2026-12-24: "help the taxi not get stuck on building edges
  and bridge edges"). A building's corner or a bridge's end met by the edge of the body read as a
  head-on hit, because the field's normal off a corner points straight back down the car's line —
  at Loco, the body's centreline 0.3 inside a corner's edge lost a quarter of its speed and 0.6 over
  a bridge mouth stopped it dead on the bank. So within 6 units of where the body would touch, if a
  sidestep of at most 1.1 (`cornerReach`, 🎛 Corner nudge) puts its line clear of everything for 4
  units past that point, the car takes it at the columns' steady rate, finishing a unit early so it
  does not cut across the rounded seam, and goes by untouched (`nudgeRoundCorners`). What makes a
  corner is that clear line, so a long wall met at a slant or square on has none in reach and still
  slides or stops as before. `?corners=classic` snags.
  And the turn itself has a pilot (Tyler, 2026-12-24: "some invisible hand that's sort of like
  helping you make these turns... so that you feel like a really good driver"). Lane assist holds a
  straight and the detent catches a nose that has come round, but nothing planned the arc between,
  so a push a beat early put the inside flank into the corner building and one a beat late ran wide
  onto the far kerb or a bridge's railing. Once the stick is on a street 30–135° off where the car is
  going, the pilot picks that street's lane nearest the car (within 14) and steers for a point on it
  a second of travel ahead (6 units at least): pure pursuit, so the car swings onto the lane on an
  arc. While the straight line there would take the body through a wall it holds the street it is
  on, so an early push waits for the corner to open, unless the stick's own line is open for half a
  second, which is a turn into a park or a forecourt and the player's. Where the arc is tighter than
  the car turns at its speed it scrubs to the speed that makes it, at up to 22 u/s². Once a turn
  has chosen its street, a thumb that drifts up to 60° off it keeps it. A drift, a U-turn and backing
  up are left alone. Measured on 741 scripted turns in seed 296: walls hit 332 → 204, turns made
  515 → 599; turning onto a bridge off the bank street, 285 → 430 of 540 reach the deck (against
  neither the pilot nor the corner nudge). 🎛 Corner pilot shares it, 0 to 1; `?pilot=classic` turns it off.
  The pilot steps in only where it is needed (Tyler's clips, 2026-12-24: it steered him into the
  graveyard wall, swung 30° past the exit street, and turned ambiguous pushes into reversals). Each
  frame of a push it runs the stick's own swing forward at the car's turn rate: clear of walls for
  0.8 s and of traffic as far as the opening looks, the steering is the player's and lane assist and
  the detent work as they would with no pilot; only a swing that would hit something gets the
  pilot, which then flies the turn until the car is within 10° of the street, never asking for more
  than the street's heading unless its lane is blocked. Its arc is tested every frame, not just
  before it starts, and a blocked one ends the turn; it latches the exit lane with the turn (moving
  only to a nearer one the way to which is open), and lets go a car more than 2.5 off the road. Let
  go mid-swing, it finishes onto the street the push was for; a new push takes over on the frame it
  lands. A push that starts more than 135° off the nose is a turnaround and the pilot stays out
  until the stick comes back, and a push between a side street and straight behind is the side
  street unless it is within 23° of behind (with 8° of hysteresis; not with the brake held, which is
  a handbrake turn). Over 69 of Tyler's logged pushes replayed: wall hits 28 → 18, unwanted
  reversals 18 → 8, the nose past the exit street median 13.9° → 1.9° (p90 63.5° → 41.2°), piloted
  after letting go median 1.2 s → 0. What it gives up is the pilot's tidy finish on the exit lane:
  over 1,296 scripted turns with the stick held, turns ending on the exit lane 1,163 → 751 (961 end
  on the street, the rest of them in the oncoming lane or against the far kerb where the stick's
  own swing put them), turns touching a wall 400 → 366; let go at 0.6 s, 1,010 → 904 and 403 → 405.
  `?pilotless=classic` flies every turn (the 1,163), `?favourturn=classic` rounds a push to its
  nearest street, and `?pilotown=classic` hands off 30° short, as the pilot first did.
  And it picks an opening (Tyler: "players will often disregard the 'correct' lane to drive in and
  just choose a free opening"). It weighs three lines down the exit street, its own lane, the centre
  gap and the oncoming lane, each from the car to its aim point and 12 units on, against every
  vehicle within 40 run forward at its own velocity to when the taxi would be there; it flies the
  first clear one, its own lane first, holds it while it stays clear, and comes back once 2.5 units
  past the car it went round. A divided arterial or a one-way street offers only its own lane; with
  nothing clear it keeps its own lane (or the line it is already threading) and the dodge is the
  player's. `?pilotgap=classic` flies its own lane whatever is in it.
  The median's small trees, the flower beds and the lamp posts are driven through
  too, and the small trees swing as far for their size as the big ones (`shake`). A tree or a median bed the car drives into (body radius plus 0.55 of the
  crown's, or up against a big tree's trunk under the classic posts) throws
  its own leaves up out of it, about 56 off a big crown at 16 u/s and 24 more shaken loose over the next
  1.3s, with a puff of dust at the foot and a small camera shake; a bed throws 14 leaves and 14 petals. All of it
  scales with speed (`hitForce`), and goes through the squall's
  leaf pool (`burst` in game/leaves.js, main.js `driveThroughFoliage`; `?foliagefx=classic` for
  none). The duck pond is driven into and splashes: a plume off all four wheels going in, then off
  the rear pair every 0.6 units or so while in, and wet tracks up the bank after (main.js
  `pondSplash`, `?pondsplash=classic`; not on the Snow Day rink). A lawn takes a tyre as turf
  (main.js `turfTyres`, game/turf.js, `?turf=classic` for tarmac): ruts of pressed grass behind
  the rear pair, all four through a slide or a lock-up (6s); clods of sod and soil and fluttering green clippings off the
  rear tyres, a spatter at a cruise and a rooster tail under Loco or through a drift; soil-coloured
  dust in place of the white; mud printed back onto the road for ~9 units after; and the road's
  bumps 2.2× closer and up to 1.5× harder (`car.rough`, body pose only — grip and speed are the
  tarmac's). Under a squall the soil is mud and the dust stays down; under a snow cover deeper
  than 0.3 none of it (the snow's tracks carve the lawn). "Lawn" is any surface the lawn shader
  paints (`MAT.LAWN`), rasterised at boot to a quarter-unit grid with the topmost low surface
  winning, so paths, courts and beds over a lawn mask it (`lawnMask` in city/grass.js, ~55 ms in
  headless Chromium) — so the medians' grass and the Y junction's square count, and a new lawn
  counts by being tagged — OR'd with `lawnTest`, the hand-listed lawns the shader does not paint
  (graveyard, south shore). The post boxes and
  the hot dog cart go over on any contact above 1 u/s, with their spray and their combo step
  (`freeBump` in game/streetprops.js; `?freeprops=classic` drives through). Not handled yet: the
  big city's park lake is driven over without a splash.
- **Sparks off the walls** (main.js `freeWallSparks`, `?wallsparks=classic` for none). A hit from
  2 u/s into a building or the river wall throws two sprays either side of the wall's normal, sized
  by how hard it went in, and from 7 u/s adds the car bump's recording and shake. Sliding along one
  throws a stream back off the car's travel, from nothing at 3 u/s to 36 a second at 14. The edge
  out in the fog throws none: sparks off thin air would only point at an invisible wall.
- **The walls are ice.** The body is a circle (`bodyR`, 1.1) against one signed distance field
  (`createCollider`): the road corridors unioned with the open ground, less one box per cluster of
  buildings (`buildingBoxes`: the buildings' height field, anything over 1.2 tall, flood-filled into
  footprints, each footprint boxed, and boxes within 3 units merged so no alley narrower than the
  car is left to catch on; the flatiron alone keeps its own outline, `outlines`). Every seam is blended with a smooth min/max (`wallSmooth`, 2 units), so
  a bridge mouth or a coast corner is a curve. A contact pushes the body out along the normal and
  removes only the velocity going *into* the wall; a hit within 60° of the wall's direction keeps
  all its speed and the nose swings to follow the wall, and only a squarer one gives speed up, down
  to a stop head-on. The first model tested a point against the half-unit raster, fell back to
  whichever axis was open and kept half the speed per second of contact: every wall was a staircase,
  and Tyler's verdict was "the car just comes to a grinding halt... it should just feel like ice".
- **What it keeps.** Collisions and damage, pickups and drop-offs by driving through the junction,
  the fixed route band, cops, and the scripted trips (garage, drive-through, depot, race), which
  take the wheel back onto a lane (`taxi.free = false`) and return it afterwards.
- **What it gives up.** The taxi is out of the traffic model (`taxi.free`, on a staged car's terms
  in `sim/traffic.js`), so signals and stop lines don't bind it, cars behind don't queue for it,
  and the rails' lane moves (overtake, U-turn, drift) don't exist in this mode: it has its own
  drift, U-turn and Big Air, above.

`?steer=rails` puts back the queued-turn stick, which the rest of this section describes.

`src/game/steer.js`. **Under `?steer=rails` the player drives the taxi** Pac-Man style: a virtual stick bottom left
(`src/game/joystick.js`) queues the next turn, and the taxi takes it at the first corner that has
that exit, carrying straight on through every corner until then. Boost and brake are unchanged,
and moved to the right thumb: the gas sits at the right edge, the brake hangs off its left as
ever, and the cargo box goes right of the stick. There is no routing to
a fare: driving through a waiting rider's junction with the seat empty collects them, and driving
through the drop-off's junction delivers — the same `ARRIVE_RADIUS` arrival as ever, with the
"sent here" test ([Arrival requires direction](#arrival-requires-direction)) replaced by the seat
(`setSteered` in `fares.js`). A tap on a rider does nothing to the car. `?steer=classic` puts
back tap-to-route, and with it everything below this section.

**The car still drives the traffic model.** What changed is who writes `car.route`: a one-step plan
— the exit at the next junction the car can still choose at (`planOrigin`'s junction) — rewritten
every frame from the queue. So the steered taxi signals, yields, stops at reds and takes the late
turn in the run-up (`retakeCrossing`) exactly as a routed one did, and it is never left with an
*empty* route while moving, which would hand its exits to the ambient dice (`rollExit`).

**The stick points at streets.** It snaps to the nearest of the four street directions *as they
lie on screen* (about 30° above and below the horizontal, measured off the live camera). Notches
on its rim marking the four were tried and cut — they read as pointing in odd directions rather
than along the diagonal streets. Snapping absolutely is what makes a
held stick mean something: held toward up-right, the taxi turns up-right at the next corner that
has it and keeps going that way, where a heading-relative reading would treat the same hold as a
fresh turn after every corner and staircase across town. Held, it is re-asserted every frame;
let go, the last push stays queued, so a flick is enough. Toward the current heading clears the
queue.

With the streets at ±29°, the borders between the four directions land exactly on screen up, down,
left and right, which are the pushes a thumb makes most. Tyler said it was "not quite right", and two
things were costing those pushes. First, the way back won the border. Heading down-right, a push
straight up was a coin toss between the left turn and backwards, and backwards is ignored, so half of
those pushes did nothing. A push within 20° of the border between the way back and a turn now takes
the turn (`BACK_GRACE`), so up is the left turn and left is the right turn. A push squarely backwards
still says nothing. Leaving the way back out altogether was tried first, and the debug line below
showed a thumb pushed straight back getting a perpendicular turn. Second, a thumb resting near a border flipped the queue as it wobbled. A held push now
keeps its direction until it is 15° past the border (`HOLD_MARGIN` in `game/joystick.js`). A swipe on the map read the way below was the first cut; Tyler
dropped it ("No swipe") and `?steer=swipe` keeps it.

**The queue is a direction on the map, and it waits.** Under `?steer=swipe` a swipe is read against the heading the car
will have at its next decision: within 40° of it on screen is straight on (and clears the queue),
within 40° of the reverse clears it too, anything else is a turn to that side. Reading it against
the heading rather than snapping it to a street is because the camera looks down the diagonal —
foreshortened, every street lies ~29° off the horizontal on screen, so a thumb's "up" or "left"
sits between two of them. (Heading up-right, a thumb's "left" is backwards; up and down turn.) The queued
direction survives corners that do not have it and is spent once the car heads that way, so a
swipe made too late for one corner lands on the next. Arrow keys and WASD do the same on a desktop.

**Hands off, it keeps rolling.** With nothing queued, the taxi carries straight on and takes the
first exit at a dead end. It never navigates, rider or not, and it still stops for signals and
traffic like any car. The first cut held at a dead end until the player chose — the Pac-Man wall —
and it read as the car stalling (Tyler: "something feels weird about the taxi not moving unless
you've chosen a direction"). A second cut drove a rider to the drop-off on its own; Tyler meant
"it kind of just continues forward motion", not that it navigates.

**The band is a suggestion, re-routed from the taxi as it goes.** On boarding, the best route to
the drop-off is planned and drawn as the route band (`steerGuide` in `main.js`) — "a Google Maps
route to your drop-off". In free driving it follows the car, GPS-style (Tyler, 2026-12-03: "the path
needs to route from the taxi as it moves"): the band is drawn from the taxi's own lane every frame,
so it is trimmed behind the car, and the route under it is re-planned when the lane the taxi is on
changes and has held for 0.35s (`GUIDE_SETTLE`), so crossing a junction box does not flick it
between routes. It first stayed fixed from the pickup and pointed back at a corner the player had
left; `?routelive=classic` keeps that, and the rails' steering still does. The empty taxi has no
band.

**It is a torn strip of yellow newspaper that falls apart** (`PAPER` in game/routeline.js; Tyler,
2026-12-29, picking "8. Falls apart" off the design canvas). A thin strip leaves the taxi's bumper and
breaks into scraps that get shorter, thinner, more tilted and further apart toward the drop-off, with a
white torn edge and a soft shadow. Each scrap has a fixed place on the road, counted from the
destination, so nothing slides with the car: a scrap grows, straightens and joins the strip as the taxi
comes up to it. The strip is the nearest fifth of the way ahead, and the way ahead is capped at 56
units, about a phone's width of road, so a long ride falls apart on screen. All of it is in the
band's shader, on a ribbon 1.9 wide that rides the bridge decks and runs up to the disc's rim like the
painted line. It is yellow whoever is aboard; the disc still wears the rider's colour. Santa keeps the
candy cane. The **Drop-off path** row in Settings (`pathStyle`)
steps through Torn paper, Rider color, Yellow and Old band, and a ride on screen changes at once.

**Before it, one hand-painted line** (`LINE`; Tyler, 2026-12-26: "a painted line
on the road? maybe about 3 to 4 widths of the road lines today? maybe give it a drawn wiggle?"). Four
centre dashes wide (0.72 units), wandering up to about half a unit off the middle of the lane, with a
rough edge, round ends and a little paint worn off. It draws itself on from the taxi when a ride
starts. The wiggle is measured from the destination, so the line holds still on the road and the car
eats it from behind, and at the far end it leaves the lane and runs up to the rim of the drop-off disc
(`bendTo`), which is what says which way it goes. Laid `normal` rather than added, so it reads as paint
over snow and sunlit bridges too. In a timed shift the line, the disc and the drop-off's arrow wear the
colour of the head or glyph the rider had on the kerb (`tripHue` in game/fares.js): green for one rider,
sea green and blue for groups, pink for a thrill seeker, gold for a celebrity. Santa's trip keeps its
candy cane band. It is still on the row (Tyler: "can we make this a settings option? I want to try it
live").

`?pathline=classic` brings back the lane-wide band, with the arrowheads that flowed down it toward the
drop-off (`setChevrons`; `?routedir=classic` leaves that band plain).

**The off-screen arrows are bigger and further in** (`big-pointers`; Tyler: "The offscreen markers
could also be bigger, pulled in from the edges too"): 50px, 62px for the drop-off, clamped 72px in
from the frame edge rather than 36, inside the ring the stick and pedals make with the phone held
sideways. `?offmarkers=classic` keeps the old size and edge.

**The tank is bottomless while this is on test** (Tyler: "unlimited loco for now while we test
this mechanic"), so how much Loco the driving takes is not tangled up with how it steers.
`?fuel=limited` puts the tank back. With the gauge gone there is nothing to show, so it is hidden
(`fuel-bottomless`), and so are the gold sparks that fly into it on a drop-off, a package, a stunt or
a full-tank event (`flyEnergyToBoost` skips the flight and hands over at once).

**A debug line off the taxi's nose shows what the stick is saying** (`game/steerline.js`, while the
prototype is on test; `?steerline=off` hides it). A thin white line follows the raw thumb. A thick
yellow one runs along the street that push snapped to, and stays dimmer for the turn still queued
after the thumb lifts. A short cyan one always shows what the taxi will actually do at the junction
ahead, so a disagreement between yellow and cyan is the car not doing what the stick says.

**A push a beat late still wins the corner.** The taxi commits to its exit at the hold line, 3.4
units short of the junction. A turn committed there used to overrule the stick: Tyler pushed for one
street and watched the car turn the other way. Through that run-up the steered taxi now asks for the
exit the stick names on every frame (`retake` in `game/steer.js`), and `retakeCrossing` in
`sim/traffic.js` swaps any exit for any other. The swap is forced: a left into oncoming traffic or
into a full exit lane goes ahead, and the player owns the crash (Tyler: "they'll just ram into a car
but they'll be in total control"). Routed play only ever used it to turn a straight
crossing.

**The overtake is on the stick too** (Tyler: "flicking left around a car will pop the taxi into
the other lane then flicking back right brings it in the lane"). A flick to the taxi's own left
with a car within 30 units ahead (`OVERTAKE_ARM_RANGE`) pulls out into the oncoming lane, and a
flick to its right tucks back in (`flickLane` in `game/steer.js`, read by the pass block in
`sim/traffic.js` as `taxi.stickLane`). Out is out until the player says otherwise. No Loco and no
leader are needed to stay there, and tucking in level with a car is the player's call. With no car
ahead, a flick left is just the left turn. With a car ahead it is told apart by how long the stick
stays there. A flick only pulls out, and holding past 250 ms (`FLICK_HOLD_MS`) queues the left turn
as well. Out in the oncoming lane, a turn is taken from that lane. The offset rides the arc, easing
between the two roads' widths across the turn so an arterial-to-side-street corner doesn't step
sideways, and it fades on the lane after the corner, so the turn ends the pass. The first cut kept
an out taxi going straight and swallowed a left flick, and Tyler found it "messing up turns". A T
ahead doesn't refuse the pass either. The stick only needs an oncoming lane to borrow. The Loco
blip no longer throws anything. Only the grace
for a newly caught car is kept, so holding Loco behind a car in lane still rams it once that grace
runs out. `?stickpass=classic` keeps the blip.

**The stick leans the taxi.** How far the thumb is pushed *across* the taxi, read against the
taxi's own left on screen, leans it across its lane by up to 0.6 units (`NUDGE_MAX` in
`sim/traffic.js`), and the nose points where it is sliding. Tyler wanted "a little bit of tap and
wiggle from the joystick would feed into... the motion" so that steering stops feeling on rails. It
is paced by road distance like the weave (2.5 units to close most of the gap, about 0.3 s at
cruise), so a car stopped at a red doesn't slide. It is frozen through a junction, and it is a
render offset only, so stop lines, following distance and turns are unchanged. The room comes from
the weave's budget: a side street's lane leaves about 1.1 between the body and the line, and the
weave peaks at 0.52.

**Landscape.** A phone held sideways keeps the portrait phone's scale, 844 px for `2 * PLAY_ZOOM`
units (`landscapeFit` in `main.js`), so the extra width is more city on each side and not a smaller
one. It also pans and follows like a phone. Before this, the frustum's 104 units of height were
squeezed into ~390 px and the whole map showed at under half size. The stick stays far left and the
pedals far right without any change.

**The game is locked to landscape** (Tyler, 2026-12-06), Joystick mode or not: a stick under the
left thumb and pedals under the right is a phone held like a controller. The iOS app launches
sideways and turns between the two landscape ways only ([ios.md](ios.md)). The web build can't lock
orientation, so a touch screen held upright gets a full-screen "Turn your phone sideways to drive"
sheet (`#rotate-prompt`, `util/orientation.js`), gone the moment it's turned; a desktop window of any
shape still plays. `?orient=classic` puts back the old rule: the app sideways only in Joystick mode,
the web either way up. `?landscape=classic` turns the sideways framing off.

"Steer with the stick" (`game/steertip.js`) stands on the stick until the player has pushed it
twice ("Swipe to turn", over the taxi, under `?steer=swipe`). The map still pans with the stick;
under `?steer=swipe` it does not, since the swipe is the steering.

**Nothing a tap does takes the wheel** (Tyler, 2026-12-26: "the old fixed routed non joystick mode
gets triggered"). The burger joint, the gas station and the garage are driven up to (`freeStops`), and a
tap on one does nothing (`tapsDrive` in `main.js`). [The street race](#the-street-race) is raced by the
player: held on the line until the green (`holdsTaxi` in game/race.js), then theirs, with the path to the
flag and home drawn as a drop-off's is. Only its staged finish, the loser pulling up beside the winner
after the cut, still drives the taxi. All four used to route it (`scriptedRouteTo`), and steering stood
down for the whole trip. Tap-a-rider steering, `?steer=rails|swipe` and `?freestops=classic`, where the
taxi cannot be driven in, keep the taps.

Prototype, and the numbers have not caught up: rider clocks are still budgeted from the router's
best route ([The clock is budgeted](#the-clock-is-budgeted)), and robo-taxis still route perfectly.

### The camera in free driving

Free driving is seen through the game's own ¾ city camera, with three numbers of its own
(`QUARTER_VIEW` in game/camera.js, the Drive panel's "¾ camera"), at Tyler's values: a **zoom** of
1.6 over the play zoom, applied through the city camera's `fit` multiplier rather than
`state.zoom`, which a wreck, a shot and the opening own, and eased in and out as free driving starts
and stops; a **follow** that keeps the camera on the taxi; and a **lead** of 1.5 times the game's
own look-ahead along the taxi's travel. The follow is its own rung in main.js's camera chain,
because the game's desktop follow only ran under Loco or a pan's momentum, and the gas pedal is not
Loco, so the taxi drove out of the frame. A drag on the map still takes the camera over. Tyler:
"add some camera controls for 3/4 view (i want to zoom in a bit)". The chase camera behind the taxi
and the square ¾ debug view that came before it are in
[gameplay-history.md](gameplay-history.md#free-drivings-other-cameras).

**The steering overlay** (`game/drivedebug.js`, `V`, the panel's Viz button or `?driveviz`) draws
what the stick asked for and what the assists did to it, from `freeDrive.debug`. Round the taxi:
the stick ring (every thumb angle at the ground heading it asks for, solid street colour where it
snaps, dim where free), the nose, the push as drawn (grey), corrected (blue), the street it snapped
to, the final heading after lane assist (yellow), the lane lane assist pulls toward with the offset
to it, and the city's lane (cyan). Top left, while a pad is steering, the stick itself: the same
snap map in thumb angles, dotted rays where each street is drawn, the push, the corrected heading,
and the numbers. On the touch stick the whole panel is left out (Tyler: "Hide the thumb stick viz
here when using touch stick", then "I don't need any of this"), since the real stick is on screen.
The turn detent is magenta: while it holds, a thick line down the street it caught, a ring round
the taxi, the stick window that keeps it and a white tick at the stick heading it caught (with the
12° either side that lets go); while a swung corner is armed but the nose is not yet near a street,
the catch window as a dim arc; a red flash on the ring the frame it lets go. A pill under the stick
panel says the same in words (holding / armed / corner swung so far of 45°) with the last let-go's
reason. `?driveviz=turn` shows only that layer, the nose and the final heading, with the pill
centred at the top.

**The Drive panel** (`game/drivetune.js`, the 🎛 button under pause, or `T`; it and the overlay
exist under `?dev`, `?debug` or `?driveviz`, and whenever Joystick mode is on in the debug settings,
which is the way to them in the iOS app; a player who never turns Joystick mode on drives on the
shipped values) tunes all of it live:
the ¾ camera (zoom, follow, look-ahead), speed (cruise,
Loco, acceleration, brake, coast), steering (sensitivity, response curve, stiffness, inertia, turn
rate and circle, the street magnet), grip and walls. Every slider writes straight into the object
the simulation reads each frame (`freeDrive.tune`, the copy of `QUARTER_VIEW`), so nothing rebuilds. Moved
values are saved per device and come back on the next load; a double-click resets one row, Reset
resets all, and Copy puts every value on the clipboard as JSON. In the iOS app the page is not a
secure context, so Copy goes through the shell's `clipboard` handler (`ClipboardBridge`), then
the web clipboard, then the share sheet.

**Steering is kept per stick** (Tyler, 2026-12-03: "joystick feels diff on mobile vs my ps4
controller"). The Steering section's sliders and switches, and each stick's dead zone, have one
profile for the touch stick and one for a gamepad. Whichever stick last steered drives the car on
its profile and is the one the panel edits; the Touch stick / Gamepad switch shows which and can
flip it by hand. Copy gives both, under `touch` and `pad`.

**On a phone it opens on a quick set** (Tyler: "simple and usable on iPhone"): the stick switch, the
steering stick's dead zone, Slow turn (`turnTight`), Fast turn (`turnTop`) and Smoothing
(`yawLag`), Grip (`latGrip`, read out as the speed a full turn starts to slide at, `slideOnset`)
Catch (`slipCatch`) and Fast catch (`catchTop`), each a big slider on one line, then an Assists row of two chips, Lane (`laneOn`, lane
assist) and Turn (`turnDetent`, the turn detent), each lit while on and kept per stick. Copy, Reset,
Viz (the steering overlay, so the assists can be watched working) and More sit on top; More
shows everything. With a mouse it opens on everything. The ⚙️ panel's **Drive panel 🎛** row (`driveButton`, live)
shows the button, off by default now that every player is in Joystick mode; `T` still opens the panel.

**The turning sliders are curved toward their low end** (Tyler, 2026-12-03: "zoom them in so I can
adjust smaller values more easily"): a row may carry a `curve` exponent, and the value is
`min + (max - min) * t^curve` of the track, rounded to the row's step. Slow turn is 2.5, Fast turn
and Smoothing 3, the dead zones 1.6, so the values a tuned car actually sits at (3.6u, 4.5u,
0.01s) land mid-track rather than in the first few pixels.

### The touch stick

Tyler, 2026-12-26: "It felt more dialed when testing on Mac with the ps4 controller vs iPhone." The
driving is the same code with the same numbers for both; what differs is what reaches it. The stick
only gives a heading, with no smoothing after it, so every slip of the thumb is the car's to follow.

| | Old stick | Now | PS4 pad |
|---|---|---|---|
| Centre | The drawn one, wherever the thumb lands | Where the thumb lands | Under the thumb |
| Throw | 34px | 48px | The stick's |
| Heading a 3px slip costs at the rim | 5.0° | 3.6° | |
| Does nothing for the first | 12px (35%) | 8px (17%) | 22% |

The well and the knob are drawn where the centre is and go home on release, and the press area reaches
48px round the well instead of 24, since there is nothing to aim at. A press area covering the whole
lower left of the screen was built and driven the same day, and taken out (Tyler: "Bigger touch area
doesn't feel great").

**Where it rests** mirrors the gas: the stick's rim and the gas's stand the same distance in from their own
edge and up from the bottom one (Tyler, 2026-12-29: "make those symmetrical so they feel good in the hand").
On an 874 x 402 phone that is 62 in and 23 up, both sides, from one inset (`--ctl-side`, `ctlSide` in
`HUDLayout.swift`). The stick is the wider disc, so its centre is 8px over the gas's. Before it the centres were
level and the gas stood 24px further in than the stick, room kept for the fuel arc, whose ends hang 18px past the
gas; `--ctl-side` is never under 20px for that. For a day the stick sat 113 in and 113 up, a height circled on a
screenshot; driven, it was "too high and too left".

**The Stick row** on the Settings page (five taps on the heading, live from the pause screen) picks
between three: Float, the default (Tyler, after driving all three on the phone: "I think float feels
best"); Follow, whose centre trails the thumb past the rim (`followCentre` in game/joystick.js), so a
thumb 90px out is 57px from the opposite push rather than Float's 98; and Old. `?stick=` does the same for a load. The Drive panel's touch **Throw** and **Dead zone** sliders tune the first two.

**What it costs**: a press on the drawn stick's edge used to steer at once, and now says nothing until
the thumb has moved 8px. A longer throw is also a longer reach from the rim to the opposite push for a
thumb that stays exactly on it: 56px against 46.

### A game controller

A PS4 DualShock 4, or any pad the browser reports with the standard mapping, plays the whole game
(`game/gamepad.js`). Tyler wanted to play on a TV with one. tvOS has no web view, so there is no
Apple TV build; the pad is what lets a Mac on the TV, or a phone AirPlaying to it, be played from
the sofa.

| Pad | In a run | On a menu |
|---|---|---|
| Left stick | Steer, as the touch stick (free driving) | Move the focus ring |
| D-pad | | Move the focus ring |
| ✕ | Loco | ✕ presses the ringed button |
| R2, R1 | Gas (free driving's gas pedal); Loco where there is no gas pedal | |
| □, L2, L1 | Brake | |
| △ | Use [the item](#the-item-slot) (E) | |
| ○ | | Back |
| Options | Pause | Back / resume |

- **In a run it presses the keyboard's keys.** Loco is Space, the gas is F and the brake is B, and the pad
  dispatches those events rather than calling the pedals itself, so it inherits every guard on them
  (paused, the Home Screen tip, the robber's line).
- **Menus are whatever a finger could hit.** The ring's candidates are the buttons whose own centre
  `elementFromPoint` lands on, so whatever a veil covers or hides is left out with no list to keep.
  It starts on the first in document order (Story, Resume, Play again). With nothing to ring, ✕ is Enter, which skips the run-end tally.
- **The framing becomes the landscape phone's** once the pad is used on a landscape screen: the same
  slice of city scaled to the screen's height, with the camera following the taxi. A TV on the
  desktop rules would show the whole map with a taxi a few pixels long. `?padview=classic` keeps the
  desktop framing.
- The touch stick hides while the pad is in use, and a finger on the glass hands back to touch.
- A hit rumbles the pad where the browser exposes its motors (Chrome does; Safari may not).
- Browsers only expose a pad after one of its buttons is pressed with the page in front.

### The keyboard

With no pad, a desktop browser drives on WASD or the arrow keys (`game/keysteer.js`; Tyler,
2026-12-05: "in case you don't have a controller connected in joystick mode").

| Key | Does |
|---|---|
| W, ↑ | Gas (presses F) |
| S, ↓ | Brake (presses B); stopped, it backs up |
| A, ← / D, → | Gas, and turn onto the street to the taxi's left / right |
| Space | Loco |
| E | Use [the item](#the-item-slot) |

- **Every key moves the car** (Tyler: "make all keys, wasd, gas + direction"): A and D hold the
  gas while they turn, so a corner is one key, and S is the way back — brake, then reverse.
- **The keys are car-relative, not screen-relative.** The pad's stick is a heading on screen, and
  the streets are drawn ~29° off horizontal, so W read that way points 61° off both streets either
  side of it and driving down one street takes two keys at once. A thumb can aim at 29°; a key
  cannot.
- **A turn is a heading that grows while the key is held:** 20° off the street axis nearest the
  nose at the press, swinging out to the full quarter (the cross street) over 0.35s, and gone when
  the key comes up, so the assists straighten the car. A tap nudges; a hold takes the corner; the
  other turn key pressed while one is held starts the next quarter from there. The first cut
  latched the whole quarter at the press and kept it after release, so every tap was a 90° turn
  (Tyler: "turns too much when just tapping a or d"). The heading goes through `headingToStick` (game/freedrive.js), the inverse of the stick's
  tilt correction, so it reads back exactly.
- **S pulls the stick back only below 1 u/s**, where that is what makes the brake reverse
  (`reverseStick`). At speed it is only the brake, because a stick pulled back while braking reads
  as asking for a turn and would drift on every stop. S *with* A or D at speed is the drift, and
  letting S go with A, D or W still down kicks out of it.
- W and S press F and B on the body, as the pad does, so they inherit the pedals' guards. The keys
  steer on the pad's Drive panel profile. Off free driving they do nothing here; the lane steering
  (`?steer=rails`) reads them itself as the four screen directions.

## Routing

`src/game/route.js` is Dijkstra over the road network's **lanes**, instant at this size.

A lane is a directed half of one road, so it says both which junction you are heading toward and
how you got there. It has to say both, because `legalExits` forbids U-turns: a plain junction node
would plan routes that flip direction on the spot, and the car could never execute them. Successors
are `lane.onward` — the turns the network baked at that junction. A three-way, a diagonal or a
roundabout has legal moves that direction arithmetic cannot name; a lane's exits are whatever the
geometry says they are. History: [routing](gameplay-history.md#routing).

Two details are load-bearing and easy to lose:

- **Exit order is straight, then right, then left.** Dijkstra here scans the open set and keeps
  the first minimum it finds, so successor order decides which of two *equal-cost* routes the taxi
  drives. The network fixes that order at bake (`HAND_ORDER` in `roadnet.js`) rather than leaving
  it to the order edges happened to be created in.
- **Cost is read off the lane** (`lane.klass`, `lane.withWave`), not recomputed from `(i, j, d)`.
  An editor-drawn arterial has no line index to look either up by.

**Near-ties go straight off an arched bridge**, so there is room for
[Big Air](river.md#the-drift-launch), which flies straight over the far bank and, when the route
wanted to turn there, drops it and re-plans from where it lands. The taxi's router knocks `BIG_AIR_TILT` (0.11) off the move "straight on past an arched deck"
— less than any block costs, so it never lengthens a trip, only picks between routes the hierarchy
weights already call near enough equal. Over every trip on 12 cities (`tools/bigair-route.mjs`) the
share of bridge crossings that go straight on rose from 35% to 69%, against a ceiling of 75% (the
rest end on, or come back along, the far bank's street); legs per trip unchanged, turns slightly
down. Cops and other service routes don't get it. `?bigairroute=classic` takes it off.

`tools/roadnet.mjs` asserts the ported router returns the *same route* — not merely a route — as
the grid router did, over all 5,184 `(start, heading, target)` triples on three seeds.

`planOrigin(car)` handles the subtle case: **a car mid-turn has already committed its choice**, so
planning from its current intersection produces a route whose first step is silently skipped and
every later turn lands one intersection early. Planning starts from the intersection the taxi is
*heading toward*, plus its current heading — the first point at which it can still make a choice.
It finds that intersection by asking the network where the lane the turn is landing on ends.

**Except in the run-up.** The car commits at the hold line, but that line is `STOP_SETBACK` (3.4)
short of the junction and the stretch between them is the same straight whichever way the car goes
next. So `routeTo` also plans from `crossingOrigin(car)` — the junction being crossed — while a
straight-on crossing is still in that stretch, and if turning there saves a leg it offers the plan
on `car.lateTurn`. `retakeCrossing` in `sim/traffic.js` swaps the arc for the turn, re-asking the
left-turn yield and the full-exit-lane checks the line would have asked, or refuses and leaves the
fallback plan from the next junction. Before this, a tap in that window with the rider round the
corner came back as a lap: over 480 sampled taps landing there, 44% had a shorter route by
turning, and taking it cut the mean trip from 19.4s to 16.5s. Asserted in `tools/probe.mjs`.

The route it hands back is still a list of grid directions, because `traffic.js` still stores
`car.d` and drives `(i, j)` to `(i, j)`. That conversion (`laneDir`) is the one piece of `route.js`
that only works while the city is a grid, and it comes out when the sim drives lanes directly.

### Routing to a lane

`findRoute` answers "get me to that corner", which is the right question for a rider standing on
one and the wrong one for anything reachable from a single side. The drive-through's mouth is the
case: it opens off one kerbside lane, and three of the four ways to its junction drive past it.

`findRouteOnto(from, target, d)` is the same Dijkstra with one line changed — it stops on a
particular **lane** into the junction rather than on the junction — so the two share the search and
cannot drift apart in their weights. Two things about it are worth knowing before reaching for it:
it never returns an empty route (a car already on that lane is given the shortest way back onto it,
which is a lap of the block, because "I am on it" and "the thing I wanted on it is behind me" are
the same state from inside the router), and `findRouteVia` takes it as an option, so a route band
dragged during a burger run keeps the constraint that made the trip a drive-through visit.

The version that does *not* work is worth writing down, because it is the obvious first try:
routing `via` the junction the lane leaves. `findRouteVia` plans its second leg from the heading the
first leg arrives on, and `legalExits` forbids U-turns — so a car that reaches that junction
travelling along the same road the other way cannot take the lane, and the router quietly answers
with a three-leg lap that arrives at the right corner from the wrong side. Measured on the burger
run at about one trip in five, and invisible from outside: the taxi drives a perfectly good route,
just not to the thing that was asked for. `tools/probe.mjs` now sweeps all 144 (junction, heading)
starts and walks each route to its end.

### Road-hierarchy weights

Edges are not equal cost. The signal model was tuned around a coordinated green wave on two
arterials per axis (64% green share, offsets running with the wave direction) and an
unsignalised ring around the outside. A fewest-blocks router fights that coordination — it will
happily plan a route straight up a side street when the arterial parallel to it exists.

Current weights, per block traversed:

| Class | Weight |
|---|---|
| Ring (outermost roads) | 0.90 |
| Arterial, with the coordinated direction | 0.95 |
| Arterial, against the coordinated direction | 1.00 |
| Side street | 1.00 |

Kept close to 1.0 on purpose: the router is a **tie-breaker between paths of the same length**,
not a detour finder. Aggressive weights (ring 0.55, arterial 0.70) were tried and dropped
stopped-time further, but added enough distance to erase the gain. Measured across 240 fares vs
unit weights: trip time **−3.9%**, time-stopped-at-signals **−13.7%**, average path length
essentially unchanged. Sweep via `tools/router-sweep.mjs`.

### Dragging the route

`src/game/pathdrag.js`. **Off by default:** the band drag is only built under `?drag=on`
(`routeDragOn` in `main.js`; Tyler, 2026-10-05), and the default way to bend a route is to
[tap a street](#tap-a-street-to-send-the-route-down-it), or to
[tap a package](#two-gestures-ask-for-the-same-bend). With the flag on, **press the band and pull it
sideways.** The junction under your finger becomes a waypoint, the route is re-planned through it,
and the band redraws on the same frame — so you can take the taxi round a block that has gone solid
without giving up the fare you are driving.

Tapping a rider says **where**; this says **which way**, which is the question a player is already
asking the moment they can see a queue building on the road the band is about to take.

**A single waypoint, snapped to a junction.** Not a freehand line: there is no hand-drawn path a
city of one-way lanes could honour, and a gesture that let you draw one would have to silently
throw most of it away. What the player is naming is a corner to go via, and `findRouteVia` answers
with a real drive — right-hand lanes, no U-turns, arterials still preferred, closed streets still
avoided. A drag of half a block does nothing until it crosses into the next junction's cell and
then the whole detour appears at once, which reads as the route *committing* rather than as paint
smearing under a finger.

Four things about it are load-bearing:

- **It re-plans from where the taxi is now, every frame the finger is down.** The car does not stop
  while you drag — its clock is running — so a waypoint chosen four seconds ago has to be
  re-stitched onto a route that now starts a block further on. `planOrigin` is what makes that safe
  mid-turn, and it is the same trap [the drop-off's own dispatch](#the-drop-off-dispatches-itself)
  walks into: a route planned from the intersection a turning car has *already committed to*
  silently drops its first step, and every later turn lands one junction early. Its sibling is
  `routeConsumed`, which has to be cleared on every re-plan or the commit at the end of the current
  turn eats the first step of the new plan instead of the old one's. Both failures are a route
  desync rather than a crash — the only symptom is a fare quietly timing out — which is why the
  probe drives 180 consecutive re-plans (119 of them mid-turn on the shipped seed) and asserts the
  taxi still arrives.
- **The waypoint retires when it is reached**, not when the gesture ends. Once the taxi is heading
  at it there is nothing left to detour around, and re-planning through a junction the car has
  driven *past* answers with a lap back to it.
- **Release commits what is drawn.** No confirm step and no revert. The band has been showing the
  real route the whole way, and a gesture that undid itself on release would make every frame of
  that a lie. Undo is dragging back onto the original line, which the router answers with the
  original route — `tools/probe.mjs` asserts that exactly.
- **A silly drag is refused rather than answered.** `MAX_VIA_DETOUR = 6` legs over the direct
  route. A finger that lands behind the taxi, or slips a block wide on a two-block hop, would
  otherwise be answered with a lap of the city. Under the cap the detour is taken exactly as drawn;
  over it the band simply holds still and the drag feels like it hit a wall.

**The cap is about short trips, and the numbers say why.** On a corner-to-corner run in the shipped
city the direct route is 9 legs and the *worst* waypoint on the whole map costs 2 extra — nothing
a 5×5 grid can produce comes near the cap. Only 10 of the 36 junctions cost anything at all to go
via, and **16 of the 26 the band does not already pass through cost zero**, because a Manhattan
grid is full of equal-length alternatives the router's straight-then-right-then-left tie-break
simply didn't pick. On a two-leg trip the same cap refuses 17 of the 36.

That last figure is also a warning about how to test this: "the waypoint is not on the drawn route"
is *not* the same claim as "the waypoint costs a detour", and a cap check written against the first
one goes red for a reason nobody can act on. It is asserted against real leg counts instead.

#### Double tap the band to throw the detour away

**Two presses on the band in a third of a second re-plan it the shortest way** — no waypoint at
all, the route the taxi would have been given if nothing had ever been dragged. Same destination,
same fare, same clock, same `directed`; only the *way there* is replaced, which is the one thing
the drag ever changed.

It exists because the gesture above has a failure mode that is not a bug in it. The band lies
across the road, its grab radius is a fingertip wide (`GRAB_RADIUS = 6` units, ~46px), and
**panning the map is a drag on the same surface** — so a player reaching past the taxi to see what
is coming up lands on the band about as often as they mean to. The press is spoken for, the city
does not move, and the route quietly grows a loop. Everything behaved; the player did not ask for
any of it, and getting back meant dragging a waypoint onto a line they could no longer see the
shape of.

**It is an undo without an undo stack**, and deliberately. There is no history here: a route has
one canonical shape — whatever `findRoute` answers with from where the car is *now* — and every
detour is a departure from it, so "put it back" has one meaning however many waypoints were dragged
through on the way. A stack would have to decide what a step even is on a route re-planned every
frame of a gesture, and would restore a shortest path computed from a junction the taxi drove past
ten seconds ago.

The second press is an ordinary press on the band, and three things follow from that:

- **It opens a grab like any other**, handle and bloom and all, so a reset can run straight into a
  fresh drag without lifting. That is the recovery the pair is for: throw the accident away, then
  aim properly.
- **It answers on the press**, like the grab and the snap. Held back until the finger lifts, the
  band would sit in the wrong shape under a thumb that has already asked twice.
- **It swallows the click**, through the same `didDrag()` guard a drag uses, and it does so whether
  or not the route actually moved. The band runs *through* other markers' tap targets on its way
  into the drop-off ring, so a reset near the far end would otherwise also dispatch the taxi at
  whatever pin the second press landed on — abandoning the fare it was trying to help with. "The
  route was already the shortest way" is no comfort there, because that is exactly the case the
  player cannot see before they act.

`DOUBLE_TAP_MS` is **320** and `DOUBLE_TAP_SLOP` is **32px**. The window is short for a reason
specific to this band: unlike most double taps, the *first* tap here is a live gesture in its own
right — it takes hold — so a generous window would read a deliberate press, look, press-and-drag as
a reset. The slop is not about aim (both presses have to hit the band anyway); it is about a band
that can run the length of the screen, where two presses a hundred pixels apart are two grabs at
two different places.

**The band replays its rollout sweep**, and it has to be asked to. The sweep is keyed on
`pendingTarget`'s *identity* — which is exactly right for every re-plan the game does on its own,
since the drawbridge's replan and the drag's per-frame re-stitch both pass the same target object
precisely so the draw doesn't restart on every frame. A reset passes it too, and is the one
re-plan that wants the animation anyway: the destination is unchanged but the way there has just
been re-laid, and a band that silently snaps into a different shape under a finger reads as a
glitch rather than as an answer. Hence `routeLine.replaySweep()`, which is a statement about the
drawing and so lives in `routeline.js` rather than being faked with a fresh target object.

**One press, one buzz.** A reset that fired `grab` for the press *and* `pick` for the re-plan would
put two transients ~30ms apart, which a thumb reads as one smeared buzz rather than as two events.
So the second press fires whichever is the truer account of it: `pick` when the route actually
changed — a tap that re-aimed the taxi, which is what `pick` has always meant — and the plain
`grab` when it did not, because a double tap on a route that was already the shortest way is a
press that took hold of the band and nothing more. Same gate as `snap`: the buzz reports a route
the player actually caused, never one the router declined to change.

`tools/smoke.mjs` is the only place this can be checked, because the whole of it is event handling
and there is no DOM in the node suite. It dispatches the gesture in **one synchronous burst**,
which is what makes the assertion exact rather than tolerant: no frame runs between building the
detour and resetting it, so the taxi has not moved and the route afterwards is compared against the
direct plan character for character instead of against a leg count that shrinks on its own.

#### Tap a street to send the route down it

**The band drag is switched off unless `?drag=on`** (Tyler, 2026-10-05), to test the street tap as
the only way to bend a route. The double-tap reset goes with it.

`src/game/streettap.js`. **A tap on bare road re-plans the trip down that street** — same
destination, same fare, same clock, the drag's decision without the drag's aiming. It is the
package tap (`divertToParcel`) for plain road.

- **A street, not a junction.** `findRouteAlong` (game/route.js) tries both lanes of the tapped
  block as a `findRouteOnto` to the far end and keeps the shorter. A route through either *end* of
  the street could touch the corner and turn away without driving the road that was tapped.
- **Everything else wins.** The picker hands a tap here only when nothing pickable was under it, so
  riders, pins, packages, the depot, the burger joint and the taxi all keep their taps. A tap on a
  roof is not a tap on the street behind it: the ground point is checked with `sightlineClear`.
- **Within `STREET_SLOP` (2) of the kerb** counts as the street; the middle 8 units of an ordinary
  block answer to nothing. In a junction box the arm whose centreline is closer wins.
- **Capped at `STREET_TAP_MAX_DETOUR` (4) extra legs**, tighter than the drag's 6: a drag shows the
  detour growing before it is let go, a tap takes it in one go. Refusals are silent and the band
  not moving is the answer.
- **A tap on a street the plan already drives does nothing**, including the block the car is on.
  That is also what keeps a tap on the band (the first half of the double-tap reset) inert.
- **Spent when planned**, like the package tap: nothing remembers the street, so the next re-plan
  (a pickup, the drawbridge, an overtake detour) is free to drop it.
- **Stands down during a burger run or a repair visit**, whose destinations are lanes; their own
  `reroute` carries that and a junction-level plan would drop it.

Acknowledged with the band's rollout sweep, the drag's grommet landing on the new stretch and
letting go (`pathDrag.ping`), and a `pick` buzz — only when the route actually changed.

#### The grab flourish

A finger landing on the band has to be answered **on the band**, and answered before anything has
moved — the player is being told "this is a handle" at a moment when they have not yet pulled it.
So the whole response is a lift of what is already there rather than a new object appearing:

| | what it does | what it says |
|---|---|---|
| Whole-band lift | +0.30 on the alpha, everywhere | the thing you grabbed is the *route*, not this stretch of tarmac |
| Bloom at the finger | +0.50 more, Gaussian over ~11 units | and **here** is the point that moves |
| Thickening | +30% on the band's half-width | something has taken weight |
| The handle | a ring on the road under the finger | this is the object; it goes where you go |

It snaps on over 0.06s and settles off over 0.18s. A grab has to feel instant or it reads as lag on
the one gesture whose entire promise is that the path answers your finger; letting go is not news
in the same way.

Two numbers were measured and moved. The bloom pushed **0.45 toward white** at first and the core
went fully white over the additive blend, so the band lost its colour exactly where the player was
looking — and that colour is [the fare's clock](#the-route-band-wears-it-too), which is the one
thing on the band worth reading. Washing it out at the point of contact is the one place it must
not go. At 0.30 it is a hot version of whatever hue the band is wearing rather than a white. (The
number was measured when the band was the taxi's yellow, and survived the move to the urgency scale
because it is a lift rather than a colour of its own.)

And **the handle was additive yellow, and vanished.** It sits at the centre of the brightest thing
in the frame — the band's own bloom — and adding light to a blown highlight changes nothing. It is
[the crystal's black rim](#what-the-crystal-does) again: a marker cannot outline itself in the
colour it is standing on — and on a band that walks green to red over a run, black is the only
colour that survives all four. So the handle *subtracts* first. A darkened disc punches a hole in the
glow and the bright rim reads against that hole rather than against the road, which comes out as a
grommet in the paint — which is what the thing actually is.

#### Why the press has to be on `window`

The grab listens for `pointerdown` on **`window`, in the capture phase**, and stops propagation
when it takes hold. Not on the canvas, where everything else in this game listens.

Both this and [drag-to-pan](#picking) want the same press, and the band must win it. Registering
after `attachDragPan` does not achieve that: listener order *within one element* is registration
order whatever the capture flag says, so a capture listener on the canvas still runs second. An
ancestor's capture phase is the only ordering that holds regardless of which module happens to be
constructed first. Get it wrong and there is no error — the map slides out from under a drag that
was meant to move the route, which every headless tool here is blind to. `tools/smoke.mjs` asserts
the pair: a drag on the band re-routes and does not pan, and a drag anywhere else pans.

The click the browser synthesises after a drag is swallowed by the same `didDrag()` guard the
camera's `didPan()` uses, so a pull that happens to finish over a rider does not also dispatch the
taxi at them. A [double-tap reset](#double-tap-the-band-to-throw-the-detour-away) raises the same
flag, for the same reason one layer along: it is the other gesture this band answers by itself.

## Picking

`src/game/pick.js` raycasts against objects that opt in via `userData.pickable`, a string kind. The
ray walks up each hit's parents to find the tag, so a click on any child of the taxi group counts.

Still a plain `click` handler, even though the camera drag-pans now. The disambiguation lives in
`attachDragPan`: a press only becomes a drag once it crosses `PAN_SLOP = 8px`, and the picker
ignores the click that closes out one. So a tap is an ordinary click and only a gesture that
actually moved the map is swallowed. This is exactly why `city-lab`'s `attachCameraControls`
(which binds pointerdown to dragging unconditionally) is still unused here; it fought
tap-to-select.

**A finger is answered on `pointerup`, not on that click.** iOS withholds the click it synthesises
after a tap whenever something actionable *appears* during the tap — WebKit's hover-menu heuristic
reads it as "hovered, and a menu opened". The tap that tripped it was the rider right after an edge
arrow's pan: the arrow's pan disarms the taxi-finder chip, which fades in `SHOW_DELAY` after the
camera lands, which is when the player taps the rider the arrow found. First tap dead, second fine
(the chip is already up). Pointer events have no heuristic in front of them, so a touch press that
lifts within 8px picks on the lift, and the click that follows it (if WebKit sends one) is dropped
as its echo (`CLICK_ECHO_MS`). The press is recorded on `window` in the capture phase, because a
press on the route band is stopped there by `pathdrag.js` and a plain tap on the band still has to
reach the pin it runs through. A mouse keeps `click`, which is also what `tools/smoke.mjs` dispatches.

### The tap target

Every marker carries an oversized invisible tap target — the visible figure is a handful of pixels
at play zoom and would be miserable to hit. It is a **quad drawn flat against the screen**, on the
kerb corner, covering the marker's own silhouette: 89px wide, and tall enough to reach from the near
edge of the disc up to the top of the crystal (90px for a rider, 65px for a bare drop-off mark).
`BILLBOARD` in `game/camera.js` faces it at a camera that never rotates, so it is a constant rather
than a per-frame billboard.

A box would get this wrong twice over. What the player aims at is the figure on the kerb, which
`cornerFor` (in `game/fares.js`) pushes 4.5 units off the junction on *both* axes, so a region
centred on the junction is offset from its own marker. And the camera looks down a 33° diagonal, so
any height in a 3D target throws its top face up-screen of its base and over the marker beyond it —
and since [`pick.js`](#picking) takes the *nearest* hit, the nearer box wins. History (the box this
replaced, and how it misfired): [picking](gameplay-history.md#picking).

A quad in the screen plane has neither problem: what it covers is what you see, and offsetting it
along the camera's own up axis raises it in frame without moving it in depth, so the whole target
sits at its corner's distance. **Nothing overlaps any more.** One junction along a road is 14.1 screen
units sideways (and 7.7 down); one straight down the screen diagonal is 15.4 down and nothing
sideways. Every other pair is one of those or further, so a target under 14.1 wide and under 15.4
tall can never share a pixel with another — and a rider's is 11 × 11.1, a bare mark's 11 × 8.
Ambiguity is gone rather than resolved. `tools/probe.mjs` drives the real picker over a 3 × 3 patch on a
390 × 844 frame and asserts both halves: every aim point on a rider selects that rider, and no pixel
is contested.

**Which** pin was tapped is the instruction, not just that one was: `fares.fareFor(hit.object)`
walks up from the hit to the fare that owns it. Tapping a kerbside rider while already carrying one
is refused rather than routing a taxi that could never collect them.

**The taxi is permanently selected.** There is only ever one, so a selection step was pure
ceremony: every tap on it was either a no-op or an accidental deselect that made the next tap on a
fare do nothing.

### The tap pops

`src/game/selectpop.js`. A tap that lands **swells and lights** the rider *and* the crystal over
their head, then settles them back, over `POP_TIME = 0.4s`:

| | rest | peak | on the way back |
|---|---|---|---|
| rider figure | ~26px | ~33px | dips to ~25px |
| crystal | ~29px | ~38px | dips to ~28px |

with a light that comes up on the same curve — the crystal's emissive from `0.35` to `1.05`, the
figure's from black to a `0.3` white lift — and fades out by 0.29s.

It exists because nothing else answers the tap *where it happened*. What the tap means — the taxi
has been sent — is said by the route band, and that starts a junction away from the finger and runs
off across the city. On the corner itself the frame after a tap that landed looked exactly like the
frame after one that missed, which on a rider a handful of pixels tall is a real question a player
was left to answer by waiting.

Four things it is careful about:

- **One envelope, shared.** The figure and the crystal have different owners (`fares.js` and
  `faremarker.js`) and different amplitudes, but they take their zero from the same frame's
  `state.elapsed` and ride the same curve, so they read as the fare reacting rather than as two
  objects that happened to be tapped at once. Phase alone is enough to break that: the first cut
  stamped the figure at the tap and the crystal on the next tick, and the two ran a frame apart.
- **The light is a lift, not a colour.** Hue on a fare marker means urgency, so a tap may not
  repaint anything — it turns up what each object is already emitting. The crystal can take a lot of
  it (its emissive *is* its own hue, so it saturates rather than washing out); the rider cannot,
  being a pale figure to start with, and at `0.45` the peak clipped them to a featureless white blob
  with the raised arm swallowed into the torso. The light also rides the fill, so an almost-spent
  crystal flashes on the liquid it has left rather than lighting up the empty glass above it.
- **Scale only, no hop.** The [level-change kick](#what-the-crystal-does) swells *and* lifts the
  crystal, and the lift is its signature. A pop that also left the ground would read as the clock
  having stepped on the frame the player tapped, which is news the marker must not invent.
- **It undershoots — but only the scale.** The envelope crosses back through rest and dips under
  before it lands. Decay alone spends its last third as a barely-moving object slowly stopping,
  which reads as lag; the dip gives the eye an ending to see. The *light* is clamped at zero over
  the same stretch, because a marker going dim reads as having been switched off rather than as
  having finished.

It fires from `markDirected`, which is where every entry point — a tap on the pin, and a tap on a
[rider-finder chip](#finding-the-next-rider) under `?chips=on` — lands once the route has actually
been planned, so a
selection that was refused never pops. Waiting fares only: the drop-off is a disc on the road with
nobody standing on it, and the taxi dispatches itself there. Re-tapping a rider the taxi is already
on its way to pops again — it acknowledges a gesture rather than reporting a state, and a second tap
that did nothing reads as a tap that was swallowed. Shot mode passes `{ pop: false }`, since a
staged dispatch is not a finger.

## The fare's clock travels

`src/game/faremarker.js`. The countdown is a **physical object that belongs to the fare** — not a
HUD number, not a property of a marker, and not something that changes hands. A **pie** floats
over the rider's head on the kerb — a thick disc of eight slices, eaten clockwise two slices to a
tier as their clock runs (`?plumbob=hourglass` and `?plumbob=classic` for the two shapes before
it) — painted by how much of their clock is left:
green → yellow → orange → red, [by level](#urgency-is-one-scale) — and [draining like a
glass](#the-crystal-is-a-glass-of-time) between those steps. The instant they get in it **flies to the taxi**
(`TRANSFER_TIME = 0.65s`, eased, with a small arc) and keeps draining above the roof, because from
that moment the deadline is the car's problem.

**The rider getting in and the deadline moving into the car are one gesture.** Nothing is created or
destroyed at the hand-off — the same object leaves the kerb corner it has been standing on and
crosses to the roof, which is the whole reason the flight is animated rather than a teleport. It is
also why the marker holds **one altitude** on both ends: the transfer reads as sliding sideways
rather than climbing into a different slot.

That flight is tuned against `BOARD_SECONDS = 0.9`, so the clock lands on the car a beat *before*
the rider figure finishes climbing in. The deadline arrives, then its owner does.

The boarding clock holds while the taxi is airborne (`hopFrom` set): the ride has begun and its
meter is running, but the rider stays on the kerb until the taxi lands and runs to it then. A rider
sprinting across the road under a taxi in mid-jump read as a rider floating, most of all slowed
down in a highlight clip.

### The disc says it again, on the ground

A waiting rider stands in a **disc in their own urgency colour** — the same hue as the crystal over
their head, on the [drop-off's own shape](#the-drop-off-is-a-ring-and-it-wears-the-riders-clock).
One hue said twice: at eye level, where the eye happens to be, and on the road, where the taxi is
actually being aimed. It also survives what the crystal does not — a rider behind a tower still has
a mark on a plane the buildings mostly don't cover.

It never drains. Time is the colour's job; the disc only has to say "here".

**A fare owns one disc at a time, and it moves.** The rider's goes dark the instant they board and
the drop-off's lights on the same frame — the hand-off the crystal makes in the air from the kerb to
the taxi roof, made on the ground from one end of the trip to the other. So the shape means "a place
this clock is attached to" wherever it is, and what tells the two ends apart is whether anyone is
standing in it: a disc with a figure in it is somewhere to collect, an empty one is somewhere to
deliver. A disc left glowing on an empty pavement would read as a second fare, which is exactly why
it goes out.

### The panic pulse, and what depth-testing costs

Below 5 seconds the crystal beats, a ~3.5Hz sine scaling between 1.0 and 1.15, on the kerb and in
the car alike — a rider about to give up is exactly as urgent as a delivery about to fail.
Threshold in seconds, not fraction, so "five left" stays five left whatever the clock was budgeted
at. The pulse and the red level are the same object, so the two urgency cues stack rather than
compete for the eye.

The diamond is an ordinary depth-tested object — an inverted-hull crystal cannot skip the depth test
without painting its own back faces over its front ones — so a taxi behind a building takes its
clock with it. The taxi's own [ghost outline](rendering.md#taxi-ghost-outline--geometryghostoutlinejs)
still says where the car is; the seconds are what you lose sight of. A disc still lies under a
waiting rider, but a depth-tested one, so it is occluded by the figure standing in it.

History (the timer ring this replaced): [it used to be a relay](gameplay-history.md#it-used-to-be-a-relay).

### The crystal is a glass of time

`src/geometry/diamond.js`. The diamond is a **vessel**, and the clock is the liquid in it. Below the
surface the urgency colour is opaque, saturated and self-lit — exactly what the whole crystal used
to be. Above it is emptied glass: the city visible straight through it at 0.15 alpha, darker than
the liquid and mostly drained of its hue, with a sheen on the facets turned edge-on to the camera. A
pale band rides the line between them, and that band is the part the eye actually reads.

So the two hands of the clock are on one object. The **colour** steps in quarters and kicks, which
is the alarm; the **level** moves every frame, which is where inside that quarter the fare actually
is. Green isn't one state any more — a fresh rider is a solid crystal and a rider a breath away
from yellow is a crystal two thirds full. It is the [ring's continuous
sweep](gameplay-history.md#it-used-to-be-a-relay) recovered without a second object to learn.

The level is **linear in height**, not in volume. Volume would be the physical answer and it reads
much worse: the crystal is widest a third of the way down from its top, so a volume-true drain would
spend most of the clock in a narrow band up there and then fall through the whole taper in the last
few seconds. (It was wrong on the octahedron too, which at least drained symmetrically.) The player
reads where the line *is*, so equal time has to be equal travel. Both ends overshoot the tips
slightly, which is what makes a full fare a plain solid crystal and a dead one a plain empty vessel,
with no highlight stranded on a vertex.

It is **one mesh with a per-fragment alpha**, split in the fragment shader — same silhouette, one
draw call, and the bounce, the kick and the pulse keep animating a single object. The cut is in the
geometry's **local Y**, so the liquid rides in the vessel instead of sloshing when the marker hops.

### Getting the empty half to look empty

The empty half has to read as an empty vessel, not as a dark solid.

What stood in the way of real transparency is the **black inverted hull**. It is a larger copy of the
crystal drawn back-faces-only, so its far faces cover the entire silhouette — glass over it shows a
black void rather than the city. The fix turned out to be draw order rather than a different outline:

> The crystal draws first (`renderOrder` 8) and **writes depth**, blending over the finished opaque
> scene. Then the hull draws (9) with the depth test on. Inside the silhouette its back faces are
> behind the glass and fail the test; the ring between the two silhouettes has nothing in front of
> it and passes. That ring is exactly the rim. Both are flagged `transparent` only to land in the
> same queue, which is the one place `renderOrder` decides anything — well clear of the [ghost
> outlines](rendering.md#taxi-ghost-outline--geometryghostoutlinejs) at 9990+, which already treated
> this marker as an occluder back when it was opaque.

`depthWrite` staying **on** for a transparent material is the load-bearing part, and it is the
opposite of the usual habit.

Two numbers were measured and moved (the empty glass's saturation is the next section's):

- The **sheen exponent** went from 2.5 to 5. At 2.5 it was not a highlight but a wash: very little
  of the crystal is truly head-on at this camera angle, so every visible facet picked up most of the
  lift. At 5 it stays on the two flanks either side of the front ridge.
- The **emissive** above the line, and the **alpha**, move as a pair. See below.

### Why alpha is the contrast knob, and what it cost to find out

The glass is `0.15` alpha, `s × 0.3`, `l × 0.38`. Alpha is turned first because it cannot be
swallowed by the backdrop:

> Every other knob here separates the halves by *value*, and a value gap can be swallowed whole by
> whatever the marker happens to be floating over. **Alpha cannot.** What alpha lets through is the
> city behind the crystal, which is by definition not the liquid's colour, so lowering it widens
> the gap whichever direction the backdrop happens to lie in.

The saturation cut is what makes it read at a glance. At 0.15 there is almost no ink in the empty
half to be dusty-rose *with*, so what a saturation cut buys there is not a second hue competing with
the alarm. It is a **segmentation** — the crystal splits into a saturated part and a glassy grey
part, and the eye makes a categorical judgement at a glance where it has to *measure* a value
difference. Value comparisons are precisely what kept failing at 22 pixels. History (two passes
and an overturned rule):
[why alpha is the contrast knob](gameplay-history.md#why-alpha-is-the-contrast-knob-and-what-it-cost-to-find-out).

The alarm still carries. It carries on the liquid, which is the dominant mass for three quarters of
every clock, on the [disc on the kerb](#the-disc-says-it-again-on-the-ground) under the rider, and on the route band
— all three at full hue. What it no longer has to do is carry on the part of the marker whose entire
job is to look empty.

**The emissive moves against the alpha, not with it**, and that is a correction rather than an
inconsistency. What reaches the frame is the product of the two, and the product is what has to hold
still: alpha does the separating by day, when there is a lit city behind the glass to separate
against; after dark there is no city, the black rim is invisible on a black road, and the emissive
is the only thing drawing the empty half at all. Each cut to the alpha has to be paid back, or the
night marker loses its top half entirely — a worse bug than the one being fixed. `0.6` at α 0.45,
`0.45` at α 0.28, `0.8` at α 0.15: all three land within a couple of hundredths of the same 0.12.

Two notes on the band. Its extra half-pixel was **not** free, and the price is paid at the ends of
the clock: the fill overshoots the tips by exactly one band at each end (so no highlight is ever
stranded on a vertex), which costs about 8% of the travel at each extreme rather than the old 7%.
Nobody reads a clock at "full" or "empty" — the colour says that — so it is a cheap place to spend,
but past about 0.22 the band stops reading as a surface in the crystal and starts reading as a
stripe across it. Which is why the **core** was widened instead (`0.4 → 0.65`): two thirds of the
band held flat with a third left to feather arrives as an edge with a shoulder rather than as a
gradient with a bright middle, and unlike the width it costs nothing at the ends.

**Spent, on the pie.** The plumbob and the hourglass cut their level linear in height, and their
*area* was never proportional to the fraction, so a half-spent fare looked emptier than it was. The
pie cuts by angle, and a wedge's area is linear in its angle, so what is left on screen is exactly
the fraction left. On the two older shapes (`?plumbob=`) it was a deliberate trade (equal time has
to be equal travel, and volume-true is much worse) that no amount of contrast could address.

It eats whole slices, rounded up, except the **last**, which drains with the clock and is empty on
the frame the rider gives up (`pieShown` in geometry/diamond.js). Rounding that one up too left a
whole red slice standing through the final eighth of the clock, 2 to 30 seconds of it, and riders
walked off under a pie that still looked like it had time in it.

### The far wall, and why it isn't there

Only the **near** half of the liquid's surface is drawn, and the near half of a horizontal plane
projects low — so at half full the level reads closer to a third. Drawing the far wall as well
would close the chevron into a rhombus centred on the true level, but the far wall's liquid is a
solid slab that shrinks the see-through top to a narrow wedge, and the two meniscus bands close into
a bright rectangle that reads as a label. More correct, less legible. History:
[the far wall](gameplay-history.md#the-far-wall-and-why-it-isnt-there).

What is left is a known bias: the surface reads slightly low, by a chevron about 8px deep at play
zoom. It is the same shape at every level, so it offsets the reading rather than distorting it, and
the chevron's outer corners — where it meets the silhouette — sit at the true level anyway.

> **Trap.** A patched material needs `customProgramCacheKey`. Three builds the program cache key
> from the material's parameters *before* `onBeforeCompile` runs, so a patched Lambert material
> collides with every unpatched one sharing those parameters and `acquireProgram` hands back
> whichever compiled first. This city is full of flat-shaded Lambert: the diamond drew with a
> building's program, and the fill went missing with nothing logged anywhere.

> **Trap.** Under `flatShading` three takes the normal from the screen-space derivative of the view
> position, which follows the triangle's *rendered* winding — so on back faces it points into the
> screen and the surface lights as if the sun were behind it. Three's own `FLIP_SIDED` never reaches
> this path; it only fixes the interpolated-normal one. `patchFill`'s `flipped` argument is what the
> far-wall experiment left behind, and any back-face pass on this shape will need it.

### What the crystal does

**A level change kicks it.** The crystal swells to 1.1 and hops about 4px, snapping up and easing
back over `KICK_TIME = 0.36s`. The colour snaps between four steps and is the news, but a hue change
on a 29px shape at the edge of the eye is easy to miss outright — and the ones that matter land
while the player is watching the road, not the kerb. The motion is what buys the glance; the colour
is what pays it off. It is deliberately a *beat* and not a state: over well before the next level
lands, so two fares at different levels are told apart by hue and never by whether something is
moving. A fresh rider does not kick on spawn — a marker that pops the moment it appears is
announcing a change that hasn't happened.

**Its outline is one weight, always** — `RIM_SCALE = 1.12`, about 1.7px of rim at play zoom, on the
kerb and over the taxi alike. A heavier outline is a *border* rather than a rim — heavy enough to
change the silhouette — and a marker that swaps outline weight at the hand-off reads as two markers
in relay rather than one clock travelling. The route band already answers "which rider?", along the
whole road instead of on one corner. Black is the rim's colour because this crystal spends a quarter
of every clock *being* yellow, so a yellow rim on a yellow diamond is no rim at all.

A **diamond on the board means exactly one thing: a clock is running here**, which is why the
[drop-off](#the-drop-off-is-a-ring-and-it-wears-the-riders-clock) does not wear one. History:
[what the crystal does](gameplay-history.md#what-the-crystal-does).

### Urgency is one scale

`src/game/urgency.js`. Four levels, even quarters of the clock, each with its own colour.

Four surfaces show it — the fare's diamond wherever it currently is, the
[ring on the road](#the-drop-off-is-a-ring-and-it-wears-the-riders-clock) the taxi is being driven
at, the [route band](#the-route-band-wears-it-too) running between them, and the [edge
arrow](rendering.md#off-screen-fare-pointers) that stands in for any of them off the frame — and
they all read from here, through one `fareColor(level, vip)` that also owns the VIP exception. A
rider showing orange on the map whose arrow is yellow on the edge is two answers to one question,
and a band arriving red at an orange disc is the same mistake drawn across half the city.

The [VIP](#vip-pickups) is the exception all four make together, and it is a total one: purple at
every level, and the crystal's fill — the one surface that carried a *quantity* rather than a hue —
is held full. A VIP does not say how long you have.

Even quarters, so no level is held longer than another. `URGENCY_SEGMENTS` is how many steps the
scale has.

Per-rider patience is not in yet — every rider's clock comes from the same
[budget](#the-clock-is-budgeted). The seam is `urgencyOf(fare)` in `fares.js`: a patience mechanic
changes what goes into that function and nothing downstream of it, because every surface already
speaks in levels rather than seconds. History: [urgency](gameplay-history.md#urgency-is-one-scale).

## Economy

`$0` at top left. On delivery a green **fare price pops in the middle of the screen**, holds a
beat, then **comes apart into banknotes that fly up onto [the pile](#the-cash-stack)** beside the
counter. As the first one lands the counter bumps green and its number **rolls up** from the old
total to the new one, for as long as bills are still landing. With no pile to fly to
(`?cashstack=classic`, reduced motion) the price itself flies to the counter instead.

Two phases rather than one because the payout has to travel from *the world* to *the HUD*: a
number that jumps up without a visible link between the drop-off and the counter reads as a
side effect. `popEarning()` holds the price for phase 1, `burstIntoBills()` is phase 2, and
`counterScreenPos()` reads the counter's live viewport rect to aim phase 2 — resolved at launch,
so a mid-run resize still lands each flight where the counter actually is now. `rollMoneyTo()`
tweens the digits on rAF (not a CSS transition) so a second delivery arriving mid-roll re-aims
the same animation at the new total instead of two counters racing. Roll length scales with the
payout (~50ms per dollar, clamped) so a `$8` hop reads as a quick bump and a `$35` haul as a
longer roll.

**It runs backwards too.** The [burger](#the-burger-run) and a [repair](#repairs-at-the-depot) take
cash off the player, and they take the same two phases wearing the other sign: a red `−$10` off the
taxi, the same flight to the counter, the same roll, and a red dip on the counter instead of the
green swell (`.money-charged` against `.money-bumped`). Same direction across the screen,
deliberately — a number flying from the counter *to* the taxi would read as the player being handed
something. `rollMoneyTo()` tweens either way, and the total never goes below zero (see `charge()`
in `game/fares.js`).

**Every pop is outlined.** The prices, the combo's words off the roof, the getaway's checkpoints
and the race's count all share the `.earning` rule, and since 2026-10-25 it wears the speech card's
highlight treatment: a dark stroke painted under the fill (`-webkit-text-stroke` with
`paint-order: stroke fill`), scaled at 0.18em between 3.5px and 10px. The soft drop shadow they wore
before only separated them from the dark half of the map, and the money flies over the pale asphalt
as often as not. Colour stays per kind (green cash, red charge, purple combo, white words) rather
than going yellow like the card's highlight, because yellow already means boost. The HUD is not
touched. `?poptext=classic` puts the shadow back.

### The cash stack

A loose pile of banknotes stands beside the counter (`game/cashstack.js`; `?cashstack=classic` drops
it). It follows the number on the counter rather than the run's total, so notes fly off it as a
charge rolls the digits down.

- **A payout's notes come out of the price itself** (`burst`; Tyler, 2026-12-24: "go from the amount
  center screen to cash bills fluttering up and stacking"). The price is wiped left to right as
  bills leave it, small (`FLY_SIZE`) because that is the road the player is driving down, and growing
  to the pile's size on the way; each is tossed up, rocks its way over the pile and drops onto it. The flight is
  sized by the payout (`billsFor`: 4 for the smallest fare, 16 at most) and the pile by √money, so on
  a tall pile most of a flight lands on the top note and adds no height. They are drawn on a second
  canvas over the page, which exists only while bills are up. Money from anywhere else drops in from
  off the top of the screen.
- **The look** is a printed face (`game/billart.js`, which [the robbery's cash](rendering.md#the-getaways-cash-trail--gamecashtrailjs)
  wears too: pale paper, dark border, portrait oval, a `$` in each corner) on
  notes that are each turned and slid a little, so the ones below show their print at the corners.
  The first cut was solid green slabs in paper-banded bundles and read as bricks. It is a 2D canvas:
  the view is orthographic, so a flat note at any angle is one affine `drawImage`, and a bent one is
  a few strips. `?cashstack=side` looks at the pile nearly edge-on, which shows curl but no faces.
- **Height** is about √money (`notesFor`): $24 is 5 notes, $400 is 18, $1,200 is 32, and 36 is the
  cap, at about $1,500. In a straight line either the first fares add nothing or a good run leaves
  the top of the screen.
- **Sway** comes from the taxi's own cornering (speed × yaw rate). A left turn throws the pile right.
  Two springs: `tilt` leans the whole pile, and a softer `bend` curves it, so the top lags and
  overshoots. It starts at 10 notes and is full strength at 26. The top three notes also lift at the
  ends in the wind of driving, and a crash hops the top six off the pile and back. Reduced motion
  turns all of it off.
- **Falling notes run on the page's clock and the sway on the sim's.** Money spent while the world is
  held still leaves at once; slow motion slows the wobble.
- **It is centred on the digits** and grows up and down from there (Tyler, 2026-12-24), easing to its
  new middle as notes land. A full pile is about 32px either side, which just clears the top of the
  screen. Story's day goal and the portrait shift bar run along under the row, so there it is drawn
  at 0.8.

### The combo meter

Every combo the taxi lands on a job steps a multiplier up, and the drop-off pays the fare at it
(`game/combometer.js`, Tyler's idea after the Duolingo combo streak). It starts each ride at ×1: an
overtake or a bootleg U-turn +0.5, a drift kick +0.5, +1 or +1.5 at the
chrome wheels' orange, blue or pink sparks, and nothing before them (`driftLevel`), **Stuntman** +1, the bridge launch +2, **Mega Air** (jumping the rising drawbridge,
[river.md](river.md#jumping-it-mega-air)) +3, **Crushin' It** +1 and **Pile-Up** +0.5 a car, **Return to Sender** and
**Hot Diggity** +0.5, capped at ×5.

**Return to Sender** and **Hot Diggity** are swiping a post box or the hot dog cart off the kerb
(Tyler, 2026-10-23, "if the taxi hits either of these things ... shoot mail everywhere or hot dogs
everywhere"). The props are in [city.md](city.md#the-post-box-and-the-hot-dog-cart); the hit is
automatic under Loco Mode on the lane that passes one, which is why it is only worth a half.

**Flattened** (+0.5) is driving over a car on the [monster wheels](#parts-on-the-street), each time.

**Knock Knock** (+0.5) is driving through a [wooden fence](city.md#the-wooden-fences), the first time for
each one in a run.

**Water Works** (+0.5) is taking a [fire hydrant](city.md#the-fire-hydrants) off at the bolts. Each one is
there once a shift.

**Gate Crasher** (+0.5) is smashing through one of the drawbridge's
[gate arms](river.md#jumping-it-mega-air) (Tyler, 2026-12-29), on a deck that is still flat as much as on
the way up a rising leaf. It lands once a lift, on the first arm to go, whether one or both are smashed; a
jump adds Mega Air's +3 to it. The arms are new with each lift. `?armbreak=classic`, where the arms do not break, lands nothing.

Going through a [bench](city.md#benches-and-one-statue) lands nothing (Tyler, 2026-12-28).

**Check, Please!** (+0.5) is driving through the furniture on the V's square
([city.md](city.md#the-little-flatiron-and-its-square)). One for the lot: six things stand there within a
car's length of each other, so whatever goes over within 4 seconds of the first adds nothing more.

**Crushin' It** is Big Air coming down on a car (Tyler, 2026-10-20: "make the car you land on
explode. Taxi takes no damage and continues"). It used to be a crash: the taxi lands at the kick's
~31 u/s, which is the overdrive band, so it cost half the HP bar or the run. Now only the car
underneath is wrecked. It gets the wreck's own fireball and smoke collar (`blast.fire`), and its
shell is consumed under them (`game/vanish.js`) rather than left in the road, because the run goes
on. The taxi takes no damage, keeps its speed and drives on, and the meter gets +1 on top of Big
Air's +2, labelled after it. It's only one step because where Big Air lands is mostly luck. It
counts on the descent of the arc and for a car length past the touchdown (`crushing` in
`sim/collisions.js`). Further on, the taxi is driving into the car and it is a hit. Anything on the
road counts, Mega Air included: cars, cops, box trucks, the garbage truck, the fire engine, the
patrol cruiser and the racer (Tyler, 2026-11-07, landing on the garbage truck: "it did not
explode"). Only a cut scene's staged car is left out. A crushed car leaves the fleet for the rest
of the run; a guest's owner sends another one later, as it does after any wreck.
`?crush=classic` charges the landing as a hit again.

The crush splashes (Tyler, 2026-10-25: "if there is a car within ... a taxi's length-and-a-half
distance in either direction, it also blows up those cars as well. Just make it super extra and
fun"). Every car whose centre is within one and a half drawn taxi lengths (6.0 units,
`CRUSH_SPLASH` in `sim/collisions.js`) of the car landed on goes up too, in any direction. That
reaches the car queued behind at a red and the one alongside on a side street, but not the one
behind that, and not across an arterial's median. The cars stop dead on the frame of the crush and
pop one at a time, nearest first, 0.14s after the crush and 0.12s apart (`CRUSH_POP_*` in
`main.js`). Each pop is the crush's own bang, its shell thrown out away from the landing and spun,
and each shakes harder than the last, up to the wreck's 2.4. After the last pop, **Pile-Up** lands
on the meter at +0.5 a car, labelled "Pile-Up ×N". It's one ring, not a chain where each car sets
off its neighbours: that would take a whole queue at a red, and every car it takes leaves the fleet.
The splash takes what the landing takes: trucks (a box truck spills its load), cops, the guests. Staged
cars don't. `?crushsplash=classic` crushes the one car.

The whole crush plays in slow motion (Tyler, 2026-10-25: "we need to do a little bit of slow mo
there to really sell that effect"; `game/crushslowmo.js`). The clock drops straight to 0.3x on the
frame the car goes up, with no ease in, so the slam still hits. It holds there for at least 0.28s
and for as long as splash pops are still due (they run on sim time, so they stretch with it), up to
1.4s, then eases back to full speed over 0.8s. A lone crush is about 1.1s on the clock; a three-car
splash about 2.1s. It is shallower than the wreck's 0.18x, which stays the biggest moment in the
game. Input stays live and the sound is untouched. Under the wreck or the Big Air hang it takes
whichever clock is slower. `?crushslowmo=classic` runs the crush at full speed.

Big Air's touchdown also pays a sixth of the Loco tank back on the drift kick's energy bits
(`DRIFT_CHAIN.fuel[0]`, Tyler, 2026-10-23), since getting one means burning Loco round a corner and
over an arch. It pays once per landing, so Crushin' It adds a step and no more fuel. Like Stuntman's,
the refund lands with or without a job. `?bigairfuel=classic` lands with nothing.

Stuntman is smashing through a [roadworks](traffic.md#roadworks-a-street-closed-at-both-ends)
barricade, at any speed (Tyler, 2026-10-14). Once per street: since the ramp went (2026-11-04) the
taxi drives out through the far trestle too, and that one pays nothing. It also pays a sixth of the Loco tank back on the
energy bits a drift kick uses, the same refund as the first kick of a chain (`DRIFT_CHAIN.fuel[0]`).
The refund lands whether or not there is a job in hand; the step, like every combo, only on one.
The zone comes up once a run, so this is a once-a-run move; the router already prices the closed
street cheap and aims a drop-off at it, so a player on a fare usually gets the chance.
`?stuntman=classic` makes the smash scenery again: no step, no refund. Combos only count on a job — from the tap that sends the
taxi at a rider, through the pickup, to the drop-off (`fares.job()`) — so a stunt done idling
between fares builds nothing.

It shows as `3x` centred on the cash row with the Loco tailpipe flame burning out of its left
(`updateComboTag` in main.js), only above ×1 and only while a job is in hand. There is no bar,
because the meter has no full state. The flame is Loco orange; a build that climbed the drift
chain's colours with the multiplier didn't read (Tyler). A step up rolls the count: the new number
slides up and pushes the old one out, with a bounce. Two things empty it back to ×1: **any hit that
costs HP** (tap-a-rider only — in Joystick mode a hit leaves the meter alone, Tyler 2026-12-18;
`?combohits=classic` puts the reset back), and **the job walking out** — a rider whose clock runs out while they are aboard, or
while they are the one the taxi was sent to collect (`combo.walkout` in `main.js`, `walkout` in
`game/combometer.js`). The meter shakes side to side and drops out of sight. A reset rather than a
tier down, because the drop is where the tension is.

The drop-off cashes it in (`popComboPayout`): the fare's price pops mid-screen, the meter flies down
into it, the price punches and rolls up to the multiplied total, and that one number flies to the
counter. The verdict reaches the fare loop through `createFareSystem`'s `judgeRun` hook. It is read
there rather than stamped at spawn like the rest of a price, because it is about the driving, and
nothing shows a price before the drop-off for it to contradict. It multiplies everything the
drop-off pays, the robbery's bonus included. A [package](#the-package-courier) is never
multiplied.

`?combo=run` keeps the meter across fares instead: a drop-off pays at it and leaves it where it is,
so only a crash ends a streak.

History — the shift multiplier, the clean-driving streak, the run bonuses and the Perfect Run that
came before this: [the combo meter](gameplay-history.md#the-combo-meter).

### Priced by the trip

Each fare is priced by **trip distance**, not a flat rate: `FARE_BASE + FARE_PER_BLOCK × blocks`,
where `blocks` is the Manhattan distance between the pickup and drop-off intersections. The
price is fixed at spawn — the moment both endpoints are known — and stamped on the fare so a
long haul that runs into traffic pays the same as one that flies through green lights. Metering
during the trip would double-count the clock and reward Loco Mode for the wrong reasons.

The player does not see that distance before choosing (see
[Neither how far nor where](#neither-how-far-nor-where)), so the price is a fact about the trip
rather than a term in the decision.

What a long haul costs the player is no longer the clock it eats — the clock is
[budgeted from the trip](#the-clock-is-budgeted), so a long one gets proportionally more time. It
costs the *queue*: every other rider's clock drains while you drive it. Paying more for it is the
game being fair about that afterwards, exactly as before; only the mechanism it is fair about has
changed.

The [combo meter](#the-combo-meter) is the one thing applied later, at the drop-off; the table below
is the 1× column.

| Blocks | Price |
|---:|---:|
| 1  | $8  |
| 3  | $14 |
| 5  | $20 |
| 8  | $29 |
| 10 | $35 |

Calibration: median trip in the current city is ~5 blocks, which pays `$20` — the old flat rate —
so the soak suite's expected earnings are roughly where a flat fare put them. History:
[priced by the trip](gameplay-history.md#priced-by-the-trip).

## The rider race

**Arcade's board is a race for riders** (`RACE_WAITING` in game/fares.js, Tyler, 2026-11-26: the
Arcade loop was going stale with speed as its only challenge, and robo-taxis already took riders but
"it's not obvious though which riders they are targeting"). Kept deliberately simple — "start
simple": nothing about prices or fare types changes, because the pick is made in a split second and
what decides it is how long each rider will wait and which ones a robot is already after. Arcade
only, and all of it off under `?riders=classic`. The robo-taxi parts below (lock-ons, the camera
tour, Snatched!, the hidden ride share) sleep while Arcade has no robo-taxis, which is the default
since 2026-12-05 ([robo-taxis](#robo-taxis), `?arcaderobos=classic`). **Arcade has no bank robbery and no street race either** (Tyler, 2026-12-05: "these should
stay in story mode only") except in the break between timed shifts ([below](#survival-waves)): no bank rider spawns, so no robbery can start, and the violet racer never
turns up (`storyOnlyEvents` in main.js). Survival waves count only ordinary drop-offs, so nothing in
them changes. `?arcadeevents=classic` lets both back into Arcade:

- **Three riders wait at once.** After the tutorial fare the board tops the kerb back up to three
  (`RACE_WAITING`), one every `RACE_GAP` (4 s), instead of rationing riders on the pressure curve.
  `MAX_FARES` is still four — three on the kerb, one in the car — and the mesh pool carries
  `RACE_SPARE_SLOTS` more, because a rider a robo-taxi is carrying holds their slot for the ride.
  **Never two at one building** (Tyler, 2026-11-26): `freeCorner` rules out every block a rider is
  already waiting on, the bank rider's included (they stand on the bank's steps, not a corner), and
  the bank rider holds off while someone waits at the bank. This holds in every mode.
- **Each on a patience of their own.** A rider's clock is the ordinary budget times a draw from
  `RACE_PATIENCE` (0.6–1.5), floored at the curve's clock floor, so three riders put up together
  drain visibly differently. The crystal is still the read.
- **A rider passed over walks off free.** With three on the kerb and one seat, most riders are ones
  you chose not to take, so a rider the taxi was never sent for leaves with no strike (`'walked'`).
  Sent for and missed, or given up aboard, is a strike as before, which is what still ends a run.

**Nothing marks the rider a robo-taxi is after** (Tyler, 2026-12-28, from a playtest: "we can cut the
robo taxi path lines and teal highlighted riders"). No cyan on the
claimed rider's disc, icon or off-screen mark, no route line from the robo-taxi, and no
combo for getting there first, since nothing says a robot was coming. The robots still claim, race and take riders exactly as before; what says so is the car itself
driving up. `?roboclaim=classic` brings all three back
([what they looked like](gameplay-history.md#the-robo-taxi-lock-on-marks)).

**No lock gets the camera either.** The first-lock follow-cam is off for now
(Tyler, 2026-12-04: "Turn off the robotaxi intro for now"), and the first robo-taxi of a race comes
on wherever the others do. `?lockbeat=classic` brings the follow-cam back, as described next; see
[The first-lock follow-cam](gameplay-history.md#the-first-lock-follow-cam).

**Under `?lockbeat=classic` the first lock of a run is shown** (`startLockBeat`
in main.js; Tyler, 2026-11-30: "pan to the robo taxi and follow it for a beat and watch it pick up
a rider ... just to comm what they are and they will pickup riders"). The first robo-taxi of a race comes on half a
block from a waiting rider, on the far half of a lane straight into their junction, set on them and
standing still (`spawnNear`, `spawnBeside` in game/robotaxi.js). It may appear as close as 12 units
to the taxi: with the usual 50-unit spawn clearance, a rider near the cab sent it to the anywhere
fallback, which lapped and never arrived (Tyler's phone, 2026-12-02). It is held until the camera
is on it, then pulls out. When it locks on, the camera rides out to it on
the shortcuts' tracking ride (`chaseTo`), then follows it at `LOCK_WATCH_ZOOM` while it drives up,
stops and takes the rider. With `?roboclaim=classic` as well, the rider's disc and pie turn cyan as the rider comes into frame (once the
camera has caught up with the robot, so a rider already on screen does not light first), and
`LOCK_WATCH_AFTER` (0.8s) after it pulls away the camera rides home to the taxi. About 3-4s in all,
capped at `LOCK_WATCH_MAX` (9s). The world runs, since the pickup is the point; the fare clocks hold
and the taxi brakes to a stop with Loco Mode let go, so nothing is lost by looking away. A finger on
the map ends it, as does the rider going any other way. Later locks get no camera. If no
rider has a free lane into their corner for six seconds (an empty board), the first one comes on
anywhere and the beat follows it the same way.

**A locked rider never times out** (fares.js `clockHeld`, wired in main.js off
`robotaxis.claimOf`): their clock stops where it stands for as long as a robo-taxi is after them
and runs on from there if the lock lapses (Tyler, 2026-11-27). Someone is coming for them, so a
walk-off would read as a bug; the race clock is the robot's distance instead. `?riders=classic`
lets it run.

**An occupied robo-taxi wears the heads of whoever is in it, in teal** (`poseOccupied` in
game/robotaxi.js, the car's own neon `roboGlow`; Tyler, 2026-12-31: "robo taxis should use the same person icon marker as the
taxi when they have a rider, albeit in teal"): the glyph the taxi carries over its own roof, one head a rider
(an Arrow with two aboard wears two, a Prism with a group two or three), floating and turning the same way,
from boarding to the drop-off. Where riders still wear the pie (`fares.headsWorn`: any mode but a timed
shift, and `?riderpin=classic`) it wears a cyan pie, always full. That drained by distance to the drop-off for a
build, and read as a ride that could time out; a robo ride has no clock and never fails, so the pie
says "occupied" and nothing else. **Its door opens** for
the rider getting in and getting out, on the kerb side (`setDoor`): Blade's flank lifts about the
roof line like a gull wing, and Arrow's and Prism's part in the middle and slide along the car over a
lit cabin. Both read at play zoom, where a swing along the flank would not. **No "Rider stolen!"
callout** any more ("confusing"): the rider running to the car, the door and the heads say it.
`?riders=classic` brings the callout back and drops the mark.

**And the robo-taxis are quicker, and their number follows the ride-share bar** (below): one, two
or three out, the first after your first drop-off and the rest spaced by `SHARE.gap`. Under
`?share=classic` they ramp in by drop-offs instead — one after the first, a second after the fourth,
a third after the eighth (`RACE.ramp`; all at once was "chaotic"). Each drives at 0.78 of a car's cruise rather than
0.55, with an ordinary car's halt at an all-way stop rather than two seconds of it (`car.roboPace`,
`car.roboDwell` in sim/traffic.js). The classic robot was slow enough that a claimed rider was a race
the taxi nearly always won, which made the claim something to ignore. A claim is still chosen by
road distance from the robot and never by anything the taxi does, and it holds until that rider
leaves the board. Lose the race and the rider is gone — "Rider stolen!", the streak breaks, no
strike.

### Survival waves

**Arcade plays the race in waves** (game/waves.js, Tyler, 2026-12-05: "Progressive rounds where we
spawn more and more riders with shorter and shorter urgency timers", plus "a simple dynamic
difficulty tuner that keeps the pressure on and takes into account how the player is doing").
`?arcade=classic` is the continuous race above, unchanged. **The player calls a wave a shift**
(Tyler, 2026-12-05: "like a taxi driver has a shift"); the code and this doc keep "wave", because
Story already uses `shift` for its day clock (`SHIFT_SECONDS`, `#shift-clock`).

**Each shift is timed, and riders have no clocks** (`SHIFT_CLOCK` in game/waves.js, Tyler,
2026-12-24: "what if instead of riders having urgency, the shift was just timed and you had to
collect and drop off so many riders in that time period? Like just a global maximizing function").
A shift is two minutes and a quota (`timedQuotaFor`: 3 in shift 2, then one more a shift). Shift 1 is
a warm-up: one rider in 45 s (`WARMUP_CLOCK`). What else is out comes from [the shift plan](#the-shift-plan),
the patrol cruisers included (`patrolsFor`, in place of the Difficulty mode's count). Nobody on the kerb
or aboard has a clock, so their pies stay full, nobody walks off and there are no strikes (the
rings are hidden). The kerb holds three riders, topped up every 3 s (`TIMED_KERB`, `TIMED_GAP`).
Hitting the quota early does not end the shift: the rest of the clock is for riders over it, which
pay like any other and show as "+N" on the shift bar, whose label carries the clock. A shift still
short of its quota in its last 20 s says so: the label turns red, pulses and reads "0:14 · 2 more!"
(a missed quota ends the run, so it has to be seen coming). At the buzzer the kerb empties; with the quota in, the shift is cleared and the
break below starts; otherwise the run ends, "Shift Missed!". A rider still aboard at the buzzer is lost
with the shift, unpaid and uncounted, and the taxi comes out of the fade to black empty (Tyler, 2026-12-26:
"you should lose any rider on board when the shift ends"). That holds one short of the quota too: the
buzzer used to wait for a rider who would have made it ("Last ride!"), and Tyler called that a loophole:
"If you don't complete the run during the shift it shouldn't count."
What ends a run: a missed quota, a wreck or a bust. The tuner does not run. Measured with
`node tools/waves.mjs 12 1.5 timed` (the perfect player taking the nearest rider): at cruise it
reaches shift 3 (p10 2, p90 3) in a median 5.4 minutes and 7 drop-offs, every run ending on a
missed quota. That player never boosts, and clears shift 1 in 30 cities of 30. With an untimed ride
before it, shift 1's one rider could be anywhere, and it missed 12 of 30 (3 of 30 with `WARMUP_CLOCK`
at 60; Tyler kept 45, 2026-12-26); now that rider is the run's easy first. The risk it carries: a rider's destination is not shown until they are aboard, so
with no clocks the kerb choice is mostly "the nearest one", and the skill is all in the driving.

#### The shift plan

**Each new thing gets a shift to itself before anything is mixed** (`SHIFT_PLAN` in game/shiftplan.js;
Tyler, 2026-12-30: "we might want to intro things and let the shit just be about that before we combine
stuff. Ie intro robos but pull cops and vips that round. Wait to mix in all in later rounds"; and, playing
it, "intro packages and food in a later shift (keep early shift simple)").

| Shift | Cops | VIP riders, at most | Robo-taxis | Packages and food orders | Ordinary cars, the taxi among them | Vehicles in all |
|---|---|---|---|---|---|---|
| 1 | | | | | 12 | 12 |
| 2 | 2 | | | | 10 | 12 |
| 3 | | 3 | | | 12 | 12 |
| 4 | | | 2 | | 10 | 12 |
| 5 | | | | twice as often | 12 | 12 |
| 6 | 2 | 2 | | yes | 10 | 12 |
| 7 | 2 | 2 | 2 | yes | 8 | 12 |
| 8 | 2 | 2 | 3 | yes | 7 | 12 |
| 9 | 3 | 3 | 3 | yes | 6 | 12 |
| 10 on | 3 | 3 | 4 | yes | 6 | 13 |

`patrolsFor`, `perShift`, `shiftRobos` and main.js `parcelRate` each read their column, so the table is the
one place to tune. The packages' column is a pace: 2 halves the waits between
[the courier's jobs](#the-package-courier), 0 puts none out. There is still one on the board at a time. The
break before shift 5 goes by shift 4, so no pad is out before "New this shift" has named it. The drive-through,
the gas station and the break's lunch rush are not part of this and are open from the start.
A solo shift has more of its one thing than the old ramp gave it (one cruiser, one VIP, one robo-taxi),
so it is not a rest; the three VIPs of shift 3 are one of each kind. A cop or robo-taxi out when a
shift without them starts finishes what it is doing and goes: a robo-taxi was gone within 35 s in 8
cities of 8, a good part of which is the break. An event in a break is still an event, so a robbery
before shift 3 or 4 has its cops.

**In a shift with robo-taxis, most of the riders are theirs** (`streetFor`; Tyler, 2027-01-01: "when we introduce robos
we should scale back the number of pickups to force more robo fumbling to snag riders", and "make the player taxi
actually feel like they need to ram some of the robos and steal riders ... When the supply is high there is no need to
engage w/ the robos"). The street gets a rider for the taxi every 30 s, and only with nobody waiting, where other shifts top
the kerb up to three (`TIMED_KERB`) every 3 s. A robo-taxi with nobody to go for has an ordinary rider turn up at the
corner it is driving to (`hailer`; the nearest free one if that is taken), and takes them aboard. VIPs, the bank's and
the other special riders are only ever the street's. While the cab is empty, a robo-taxi with somebody aboard is marked at the edge of
the frame by its own neon heads (`marks` in game/robotaxi.js), since there are times with nobody else to go after.

Measured headless on Loco on the real map, shift 4, a quota of 5: a player who never rams makes 5.0 drop-offs, was 9.1,
and the quota in 11 runs of 20; one who rams makes 6.7, was 8.6, and it in 14. Before, ramming cost more than it paid.
In shift 7 it is 2.9 and 4.5, were 5.2 and 5.4, against a quota of 8 that this player already missed in 9 runs of 12.
Three gentler cuts did not do it: a smaller kerb left the robots empty, counting their riders towards it left the two
players level, and so did having their riders turn up a block off, where the taxi got to them first.
`?robokerb=classic` keeps three on the kerb.

**The road holds about 12 vehicles in every shift** (`carsFor`; Tyler, 2026-12-30: "i think ~12 is our
sweet spot (and should take into account robos + cops as they are added). Shift 3 starts to feel like you're
stuck in rush our traffic"). Each cruiser and robo-taxi stands in for one ordinary car, never below
`MIN_CARS` (6), which is why shift 10 comes to 13. The count is the one the difficulty curve opens on
(`carsStart`, 16 under `?city=big`), the same on Easy, Regular and Hard, and deliveries do not raise it as
they do in the untimed modes. A fire engine, a street racer and a getaway's cops still come on top
([traffic.md](traffic.md#making-room-for-a-shift)). What it replaced is in
[the history](gameplay-history.md#shift-traffic-that-climbed-with-the-deliveries-until-2026-12-30). `?shiftplan=classic` is
[the order before it](gameplay-history.md#cops-then-vips-then-robo-taxis-each-to-stay-until-2026-12-30).

**A shift missed by a few feet plays in slow motion** (game/nearmiss.js; Tyler, 2026-12-26: "a slow mo
fail screen that shows you just coming up short"). When the rider aboard at the buzzer was the one that
would have made the quota, and the taxi was within `NEAR_GAP` (36 units, under two blocks) of dropping
them, their ring stays up (and nothing else of theirs, nor the shift bar) and the world drops to 0.12 of its speed, easing back over 2.6 s
(`nearMissScale`). The camera frames the taxi and the ring together on wall time, the taxi brakes by itself and
always stops outside the ring's reach (`rollShort`), and once the camera has settled (0.65 s) "So close!" lands
bottom centre, under the pair whichever way the taxi came (`nearMissShot`), over how far it was, at 4 feet to a unit. At 2.9 s the iris closes on the empty ring, and the "Shift Missed!"
card adds "The last was 27 ft away." Every other miss (nobody aboard, further off, two short, or a
rider whose drop-off is still hidden) ends the plain way. `?nearmiss=classic` ends all of them that way.

**A shift starts, ends and fails on strips torn out of the newspaper** (game/shiftstrips.js, Tyler,
2026-12-28: "do a version that matches the front page aesthetic", then "this is also working. build it!").
Two strips of paper slap in one over the other, the game stopped and still in view behind them, and fly off
right as it picks up again (`stripScale`). The HUD is hidden while they are up (`body.strips-up`). None of
it runs under the shift's clock or the break's.

What is hidden takes no input (Tyler, 2026-12-29: "the gas, brake, and joystick are active even when we're
showing the interstitial screens"): a stick or pedal held as the strips land lets go, and a touch, key or pad
button under them drives nothing, sounds nothing and uses no item (`controlsHidden` in main.js, `hidesControls` in
`ShiftStrips.swift`). They are live again once they have faded back, 0.15 s after the strips go
(`STRIP_BEATS.back`), so the tap that sends the strips off is not also a press of the gas, and a thumb still
down by then takes hold without lifting.

A run that opens on shift 1 keeps them hidden and dead from the garage door until its strips have gone
(`firstShiftComing`, `body.shift-due`; Tyler, 2026-12-30: "disable controls until after shift screen is shown").
They used to come up with the vignette's pull-back, for a second or so of driving that the strips then stopped.
A new player's untimed first ride has its controls from the handover, as ever.

As those strips go, the rider nearest the taxi calls **"Hey! Taxi!"** (game/hail.js; Tyler, 2026-12-30: "Always
show it"), every run. Only the bubble: the clock runs and the camera stays put, and it goes after a few seconds or
when they are picked up. A new player has heard it from the tutorial by then, so their shift 1 does not repeat it.

| | Strip | Line | Leaves |
|---|---|---|---|
| Next shift | yellow, "NEXT: SHIFT 3" ("SHIFT 1" for a run's first) | "Ready?" or what is new this shift, riders needed, the clock | on a tap |
| Made | green, "SHIFT COMPLETE!" | "Shift 2", riders 4/4 counting up, cash landing on the pile | by itself after 3.4 s, or on a tap |
| Missed | red, "SHIFT FAILED!" | "Just 1 rider short!", riders 4/5 in red and shaking, the run's cash | after 2.4 s, to [the front page](#the-front-page) |
| Off-duty event out of time | red and small, "OUT OF TIME!" | "1 of 5 letters" | on a tap |

"Just" is only for one or two short. A tap counts from 1.3 s in (`STRIP_BEATS.arm`): sooner, the thumb
still driving at the buzzer would take them down unread. The failed strips come 0.7 s after the buzzer, once the
alarm has burst, or after the slow motion when there is one. The torn edges are drawn once per strip on a
canvas (`tornSheet`, game/newsprint.js), and the art, faces and stage both screens share are in that file.
A new player's shift 1 starts on a drop-off, so its strips wait 1.1 s for the payout (`FIRST_SHIFT_WAIT`), and
any shift's wait for a taxi in the air to land; the clock is held at full meanwhile (`waves.rewind`).
`?shiftstrips=classic` is the screens before them, [which faded to black](gameplay-history.md#shift-screens-on-black).

**The yellow pair introduces what its shift brings for the first time** (Tyler, 2026-12-29: "intro the new
shift elements here ... in the space where Ready? is today"). In place of "Ready?" there is a paper cut-out
of the model, a small "New this shift" and a name: Cops on shift 2, VIP riders on 3, Robo-taxis on 4,
Deliveries on 5 (the courier's box, a burger order and a donut order). Nothing
names those shifts: `freshFor` asks the game's own rules which shift first has any of each (ever, so what a solo shift sent away is not news when it is back) (waves.js
`patrolsFor`, specialriders.js `perShift`, robotaxi.js `shiftRobos`, shiftplan.js `planned` for the packages, with their switches), so moving when
one starts moves its announcement, and a shift that brings nothing new (1, and 6 onward) keeps "Ready?".
Sideways the cut-out stands over the strip's left end with the words beside it; upright it is a sticker on
the right end, over the tear. The pictures are renders of the workshop's models (`assets/hud/new-*.webp`).

After a made shift a yellow **Shop** button stands bottom centre, between the stick and the
pedals, for what is left of the break. From anywhere on the map it fades through black to the taxi turning in off
the street and driving through the garage door, and goes through black again into the
[garage shop](#the-garage-shop) as its tail goes in (`jumpToShop` in main.js, `ride` and `goInside` in
game/opening.js), so a player who has only used the button learns they can drive in too (Tyler,
2026-12-27). It takes 2.2 s from the press to the room, and a tap on it goes straight inside. The shot is
the real way in, from the lane at a drive-in's speeds; with a car on that stretch of lane it starts on the
driveway instead. `?shopride=classic` goes through black into the room without it. The taxi comes out of the garage door as after any visit. Something
bought, the next shift's strips [come up first](#between-shifts); nothing, and the rest of the break is still to run. Pressed in mid air, the jump waits for the
landing. The button is gone once the garage has been visited that break, while a race, a getaway,
a lunch rush or Santa's presents have the taxi, and when the next shift starts (`shopOffered`). It works with both thumbs busy: it
answers pointer events, since iOS sends no click for a third finger. `?shiftdone=classic` is a
compact card and no button.

The button is a yellow torn scrap with SHOP in the headline face, the paper of the racer's
[offer](#speech-bubbles) (Tyler, 2026-12-28, off the design canvas), slapped down as the bubbles are. `tornSheet` tears
it, `#shop-now.is-paper` in newspaper.css is the rest, and its place is `#shop-now` in index.html. `?shopbutton=classic` is
[the pill](gameplay-history.md#the-shop-pill-until-2026-12-28).

**Shift 1 starts as soon as the taxi is the player's, and the first rider counts** (`beginFirstShift` in
main.js, Tyler, 2026-12-26: "why doesn't the first shift start right away?"). It used to wait for an
untimed ride's drop-off, every run. Now only a player who has never finished a ride gets that one
(`rodeBefore`: the `simTaxi.firstRideDone` flag, or any saved score with a fare in it), with the
tutorial's "Hey! Taxi!"; their drop-off starts the clock and counts for nothing. The kerb holds its
three riders from the start of the shift, and the first is still the easy one: a block ahead, going
two at most. `?firstride=classic` gives everyone the untimed ride.

### The front page

A run of timed shifts ends on the front page of The Daily Fare (game/frontpage.js, Tyler, 2026-12-28), which
spins in over the dimmed city: a headline for how it ended, the run's initials as the byline, riders and cash,
and the best runs with this one marked in yellow. The headline is always a joke and the small line over it says
what happened, in the past tense (`headlineFor`, game/headlines.js):

- Wrecked: "TAXI TOTALED!". Busted: "CABBIE CUFFED!". A best run that beats an earlier one: "NEW RECORD: $412".
- One or two riders short: "SO CLOSE! 1 RIDER SHORT". Further off, one of four that take turns
  (`simTaxi.missedHeadline`): CITY DISCOVERS WALKING, BUS HAS BEST DAY EVER, MAN WALKS, BEATS TAXI, and
  4 GROW OLD AT CURB.

The photo is the still of the ending, then [the highlights](#the-highlight-reel), in black and white with only
yellow printed (`createPrinter`, one WebGL pass over the reel's own canvas). A tap on it opens them full screen in
colour; a tap on the byline edits the initials. Under the paper's bottom right corner, where its tilt
leaves the most room and off the screen's edge, stand **Main menu** and
**Play again** (Tyler, 2026-12-29; upright they sit either side of the middle), in place of a "Tap to continue" that took a tap anywhere: with two ways out,
a tap that misses both does nothing. Enter and Space play again. The city behind is a copied
frame, because the reel plays on the game's own canvas. A missed shift skips the iris: its city is still on
screen, so only the dimming fades in. Behind a shut iris the city comes up out of the black instead
(`fromBlack`). `?frontpage=classic` is the card it replaced, which untimed runs, Story included, still end on.

### The shift meter

Top centre in a timed shift (game/shiftpaper.js, Tyler, 2026-12-28, off the design canvas): a scrap of the front page with
the seconds left and the fares made, "1:36 | 2/5", in the headline face under the page's rule. The words it was drawn
with ("HURRY!", "1 SHORT!", "MADE IT!") were cut as clutter, so colour says it. One rider's head stands for the count
whatever a fare's size: a head per fare would make a group of three look like three.

- **Quota not in, 20 s left** (`WARN_SECS`): the time is boxed in red and knocks on the second. This is the
  warning a player can act on.
- **10 s left** (`ALARM_SECS`), every shift: the time shakes loose and a 3D alarm clock bursts out of it,
  big and spinning, then drops into its place and rattles, harder from 5 s. With the quota short, the wedge on
  its face and the count are red, and at the buzzer its bells fly off and a spring comes out of the top.
- **Quota in**: the count is boxed in green and runs on past the quota (6/5), and the clock's
  wedge is green. A last-second quota turns a red clock green where it stands. The clock used to stay away from a
  made shift, so an alarm would always mean trouble; Tyler wanted it every time, with red saying the trouble
  (2026-12-30: "always show the 3d clock at the 10s mark. Only red if under rider quota").
- **Off duty**: "Next shift in 0:19" with the time marked in yellow, or the event's label.

The clock (game/shiftclock.js) is a flipbook, not a live model: `tools/shiftclock.mjs` renders it to
`assets/hud/shiftclock.webp` (38 pictures) and a 2D canvas draws them for the ten seconds it is up. A second
WebGL context would have compiled its shaders in the one second that can least afford a hitch. Only the
number and wedge on its face are drawn live, with the exact affine transform an orthographic camera gives a
turned face. It moves on the shift's own seconds, so a pause freezes it mid-rattle, and with
`prefers-reduced-motion` it stands still. Its case is a retro rounded rectangle, blue all over (Tyler, 2026-12-29), and the wedge
and ticks follow that outline (`reach`), as does the still one on the
shift strips, which was drawn off the same model.

`?shiftpaper=classic` is [the number and the checker strip](gameplay-history.md#the-checker-shift-meter-until-2026-12-28)
(game/shiftmeter.js), which `?shiftstrips=classic` keeps too: its start screen flies that strip into place.
`?shiftclock=classic` is the notched bar with the mini taxi (game/shiftbar.js), which waves without a timed
shift (`?timedshift=classic`) still use.

### Between shifts

**The next shift starts as soon as the break has been used** (`callBreak` in main.js, `endBreak` in
waves.js; Tyler, 2026-12-26: "I want to kill the awk idle time after you repair your taxi and emerge with
time on the clock"). Three things start it, whichever comes first: the 20 s running out, an event being
over, or the taxi leaving the garage with something bought. A repair or the pack counts as bought; leaving
empty-handed does not, and the countdown carries on. **Out of the garage the order is** Exit, black, the street
fading in on the shut door, the next shift's strips over it, and only once they are sent off the door going up and
the taxi driving out (`leaveForShift` and `holdDoor`; Tyler, 2026-12-28). They used to come up after the drive out
and stop the taxi dead in the road. The clock stays at full until the taxi is the player's, and the tap that sends
the strips off does not also skip the drive out. An event lost counts the same as one won, since the
idle time after it is the same. It gets 2.5 s first (`EVENT_BEAT`) for its card and its money, with the garage
shut and nothing else on offer; the garage gets none, because the bill has already flown by the time the
camera is back. **A delivered robber's 2.5 s start once the police have them** (`ARREST_WATCH`): the countdown stands
still while they are on the corner in frame, about 11 s, and driving off out of sight of
[the arrest](#the-drop-off-the-arrest-and-the-tail) starts it at once. It gives up after 14 s, or 8 with no police car there yet.
So a break is one errand, and what an event pays is spent in the next one. `?breakend=classic` always runs the
full 20 s.

**Every shift starts with no police on the road** (`callOffPolice` in main.js; Tyler, 2026-12-29: "once the robber
is dropped off and a new shift gets started, we need to call off all the cops and sort of like reset the game
board"). While the city stands still under the shift's strips, it takes off every police car (a chase in progress,
the arrest and the junction it holds, cars still driving away, a patrol half way across town), sends the helicopter
home, and puts the shift's own patrols back on the opening's cooldowns: the first 5 to 12 s in, the others 12 s apart.
The taxi, its damage, the riders and the rest of the traffic are left as they are.

**Off duty, the city offers one world event** (game/breakevents.js, Tyler, 2026-12-24: "in between
shifts, we bring back the world events"). The player drives into the garage (or jumps there with
the button above), or to the event, or neither, while the 20 s count down. The violet racer turns up a second in
and offers from wherever they are, the "!" at the screen edge if need be (`?raceoffer=classic` waits for
them to come within three blocks or into view, which one break in five never saw), the bank
rider appears on the steps at once under the purple "!", even with a courier's package on that corner
or the taxi close by (only a taxi level with the steps holds them back), or one of the three events built for the breaks:

- **The lunch rush** (game/lunchrush.js; Tyler: "a busy lunch time delivery", and 2026-12-29: "it's like a
  reverse pickup situation"). A food order stands on the burger joint's own corner under the purple "!".
  Reach it, turn into the lot, or tap the "!", the order or the joint from anywhere, and the taxi is in the
  drive-through (`startLunch` in main.js): a cut to black, the view pulled in close, and a visit of about 4 s
  (`LUNCH_VISIT`) in place of a burger's 11.6. That tap is the one that takes the car in Joystick mode too.
  Five orders (`BAGS`) fly in at the window, then the card says "Lunch rush! Drop off 5 orders" and five
  people stand on corners spread over the whole map (`chooseDrops`; corners the courier could use,
  `offDutyCorner`), each waving on a cyan pad under the burger they are waiting for. Driving past throws them
  theirs, they dance, and it pays $20 (`BAG_PAY`); all five add $40 (`CLEAR_BONUS`). One clock covers the load:
  3.5 s a block of the shortest way round everybody plus 10 (`lunchSeconds`), from the moment the lot lets the
  taxi go, and people lose patience under 45% of it. That clock stands where a shift's does, and the
  orders delivered where its fares do, beside a burger: "1:09 | 1/5" (`timer` in game/shiftpaper.js; Santa's counts the
  presents picked up, beside a present). Tyler, 2026-12-31: "when you're in an event the timer needs to be about that ... time
  first (like an active shift) and goal second". Red from 20 s, the 3D clock from 10, sprung open at nought. The orders still aboard stand in a row by the stick
  ([the load](#the-load-is-carried-into-the-hud)), and the big edge arrow points at the nearest pad. Out of time, the rest are binned at no cost. It ends on the
  event's newspaper in the middle of the screen until a tap (`updateEventPaper`): red "Lunch went cold!", or green "Lunch is served!" 0.9 s
  after the last order, each over "3 of 5 delivered". No packages are up from the
  offer to the last bag (`lunchHasBoard`): one already aboard waits, and its pad comes back after. Cities
  with no burger joint never offer it; `?lunchrush=classic` leaves it out, and `?lunchdrive=classic` is the
  first build (three orders on the corner, to three bare pads two to five blocks out, on a flat 60 s).
- **Santa's sleigh** (game/santarun.js, December and January only; Tyler: "santa fly over the city and
  presents rain down landing in the streets for collection. even more fun if the ground is covered in
  snow!!"). A present stands on a corner two or three blocks from the taxi under the "!", and the snow
  builds from a corner of the island at 3.5 times its usual rate (`snowIn` in weather.js: patches in
  ~8 s, the far corner covered in ~53 s, as the presents run out). Drive onto the present and the sleigh (geometry/sleigh.js: Santa, four
  reindeer, the lead one's red nose) flies in low over the taxi and throws twelve presents that arc
  down and bounce onto lanes near it, never a roof or the river, and Santa turns up on a corner two or
  three blocks away under the "!". Driving through a present picks it up; it is paid for when it is
  handed back to Santa (Tyler: "help return presents to santa!"), $10 each (`PRESENT_PAY`), in as many
  trips as you like. Whatever is still in the road or the cab after 40 s (`COLLECT_SECONDS`) sinks
  into the snow, unpaid. The shift bar reads "0:22 | 4/12" with a present for the rider, and once it is over counts the ones
  Santa got back. It ends on the lunch rush's newspaper, "Presents saved!" or "Santa's gone!". The edge arrow points at
  the nearest present, then at Santa. `?santaevent=classic` leaves it out.
- **The letter hunt** (game/letterhunt.js; Tyler, 2026-12-30: "collect letters in the street to spell a word
  Tony hawk style"; then DRIFT, "smaller and white only", "a slow rotation on the Y axis"). The D of DRIFT stands in a street 1.4 to 3.2 blocks from the taxi under the "!". Driving
  through it takes it and starts the clock, and the other four hop up out of the streets round it, to be taken in any
  order. They stand on the centreline half way along ordinary two-way streets, where the camera sees the whole letter
  (`letterStreets`: no median, nothing parked or built in the road, no closed lane), so a taxi in either lane reaches
  them (`TAKE_R`). **One always hangs over the nearest arched bridge**, and only a taxi off the ground gets it
  (`SKY_AIR`): Loco Mode over the hump is enough. Each letter pays $10 (`LETTER_PAY`), the word $60 more
  (`WORD_BONUS`). The clock is 3 s a block of the shortest way round plus 10, rounded up to 5 (`huntSeconds`: 40 to
  90 s). Out of time, the rest drop through the road at no cost. The letters are
  solid white and turn once in 7 s (`TURN_SECS`). The same letters, small, fill in at the bottom center, in the place of the break's Shop button (game/letterword.js,
  drawn on 2D canvases): those rock, since a full turn shows a letter's back half the time, and go once round as they are
  taken. The time left stands where a shift's does, on the front page scrap, with a white D and the letters got for the
  rider and the count: "0:44 | D 1/5" (`timer` in game/shiftpaper.js; Tyler, 2027-01-01: "time first (like an active shift) and goal
  second"). Red from 20 s, the 3D clock from 10, sprung open at nought. Once it is over the last time and count
  stay (`spent`) until the next shift's strips, where "Next shift in 0:02" used to come back under the result.
  "Out of time" comes once the clock has gone, or the words cover it. That is the failed shift's
  red pair made small, in the middle of the screen, with "Tap to continue" at the bottom as on a shift's (`event` in game/shiftstrips.js; Tyler, 2026-12-31:
  "almost like a mini new shift newspaper ui", and of a first cut that flew by under the timer while he drove,
  "should be centered on the screen and have a tap to continue below it"). It stops the game until the tap, with the
  timer left up (`body.event-strips`), and the next shift's strips come as it goes (`PAPER_BEAT`).
  `?shiftstrips=classic` keeps the outlined words.
  The edge arrow points at the nearest one.
  `?letterhunt=classic` leaves it out.

Winning any of them also gives the player a shop card ([below](#a-won-events-card)).

The prices and clocks of all three are untuned first guesses. The order is shuffled once a run and cycled,
so no event repeats before every other has had a break. The countdown stops while the garage, a race or a
getaway has the taxi (`errand` in fares.js, `holdBreak` in waves.js), so neither eats
the next shift's clock. An event nobody took leaves
as the shift starts, at no cost. A getaway keeps its own clock and does not count toward the quota. Every other time in
Arcade both stay shut (`eventShut` in main.js). `?breakevents=classic` leaves the breaks empty.

#### A won event's card

**An event that is won pays its cash and a random shop part, free, put on the taxi where it stands or kept for the garage**
(game/eventprize.js; Tyler, 2027-01-01: "instead of just cash, doing an event might also unlock a random card for
you"). Taking an event costs the visit to the garage, since it ends the break, and this is the other side of that.
Won means first over the line, the robber dropped off, every order delivered, every present handed back, or the whole
word. Anything less pays what it did and keeps its own paper.

- **What is seen.** The city stops as it does under the newspapers. A green Daily Fare strip says what was won, a second
  one the cash. The Mystery Card comes up out of the taxi and turns over above two torn paper buttons, Equip and Use
  later (Tyler's comments on the canvas row "Event cards"). Only the buttons count, or Loco's key for Equip and the
  brake's for Use later, which is ✕ and □ on a pad.
- **Equip.** The papers go, the camera closes in, the card dives into the taxi, and the taxi hops, turns once in the air
  and lands with the part on. **The hop is the lift**: the garage has one to put a part on with and the street does not.
  Then straight to the page on what the part does, where there is one (`shopLesson`), and the next shift.
- **Use later.** The card flies off to the garage and the next shift starts, with no word about it (Tyler: "no confirmation needed"). It is on top of the deck at the
  next visit with a tag that reads Yours (Tyler, 2027-01-01, for "FREE"), and at every one after until it is put on (`keep` in upgrades.js); the Buy button reads
  Equip while the total is nothing. It is never dealt for money meanwhile, nor won again, and it goes with the run.
  Its page shows when it goes on.
- **What can be won** (`drawPrize` in upgrades.js). The garage's own tickets, so Chromies come up most, but never one of
  the $8 jokes, never a part that would take another off the taxi, and never one whose `needs` is missing. With nothing
  left to win there is no card.
- **When.** 1.5 s before the break's end (`PRIZE_AT` in main.js), once the taxi is on its wheels and the arrest
  has been watched. The break is held there until it is up (`prizeHolds`).
- **The balance is open.** An event pays roughly $40 (the race) to $140, and the average part won is worth about $60
  more, so against a garage visit it is ahead on paper. What is left on the garage's side is the choice of part and the
  repair, and Use later takes some of that away again. If events still always win, the next thing to try is a won part that lasts one shift.

`?eventcard=classic` pays the cash alone. The iPhone app does not have it yet.

**Under `?timedshift=classic` riders carry the clocks instead**, as follows:

- **A wave is a number of drop-offs** (`quotaFor`: 3, 4, 5 … up to 8; wave 1 counts the tutorial
  fare).
- **Between waves there is a break** (`BREAK_SECONDS`, 20 s; Tyler, 2026-12-05: "some ui announcing
  when a wave is complete and when the next starts. Maybe a quick cooldown between waves to hit the
  garage and repair or do a quest"). Clearing a wave puts up "Shift 3 done!" as a **compact** day
  card ("Off duty", or "Off duty · repairs at the garage" while the taxi is damaged): half the day
  card's size, in the top quarter of the screen, letting taps through, because play carries on
  under it (Tyler: the full-size card "covers up like most of the screen"). The shift bar's label
  counts down "Off duty · 14" (the player calls the break "off duty", Tyler 2026-12-24); no new riders arrive and **every clock on the board holds**, aboard
  too, so the time is the player's. When it runs out, "Shift 4" and its rider count come up the same
  way. `?wavebreak=classic` is the first cut: a four-second beat with no new riders, the clocks
  running, and a "Shift N" pop.
- **Every rider let go is a strike** (Tyler, 2026-12-05: "walkoffs should be strikes"). In the race
  a rider passed over walks off free, and steered in Joystick mode nobody is ever "sent for", so
  Joystick runs had nothing to lose on the kerb. So a wave is "serve them all".
- **Each wave lets more riders wait at once** (`kerbSize`: 2, 2, 3, 3, 4 at most) and brings them
  faster (`gapFor` is `FARE_CYCLE / pressureFor`: pressure 0.75 up 0.1 a wave to 1.5, so a gap of
  47 s down to 23 s; an empty board refills at once). Above a pressure of 1 riders arrive faster
  than one taxi serves them, so the late waves are a matter of time.
- **…on shorter clocks.** A rider's clock covers **the queue**: the rider aboard, everyone already
  waiting in the order they turned up, then this one (fares.js). A served-next clock made the
  second rider on any kerb a strike in waiting: measured, a perfect player was done by wave 2 in
  under three minutes. That queue at cruise is multiplied by the wave's pace (`paceFor`:
  1.4, down 0.1 a wave to difficulty.js's 0.85 floor at wave 7) times a patience draw
  (`patienceFor`: 0.75–1.35, narrower than the race's own so a late kerb is not full of riders
  nobody can make; from wave 8 its top comes down 0.05 a wave to 0.95, so the squeeze never stops
  and a run does end). The delivery ramp's `pace` is not used in survival; the waves replace it.
- **The run ends** on the third strike, a wreck or a bust. The run-end card shows the deepest
  **Shift** in place of Time.
- **The shift bar counts it, top centre** (game/shiftbar.js, `showWaveHud` in main.js; Tyler,
  2026-12-05: "a little progress bar with like notches on it, and then a little miniature taxi
  that's sort of like progressively moving left to right"). A 148 px track just under the cash row,
  under a small "Shift 3" label, one notch per rider, filled in the taxi's yellow up to the drop-offs made,
  with a side-on mini taxi riding the front of the fill; each drop-off slides it a notch and hops
  it. It stays full through the break and starts the next shift empty. It hangs below the cash row
  rather than on it because a four-figure cash total already reaches past the middle of a 390 pt
  phone's row ($1,840 ends 151 px in, $12,345 at 174, against a centre of 195). The three strike rings stay under the cash, shown in survival whatever `?rating`
  says. `?shiftbar=classic` is the text it replaced, "Shift 3  4 to go" under the cash (once "Wave
  3"), with the full-size cards.

**The tuner is one hidden number, `heat`** (-1 to 1), and it only touches the *next* rider's clock
(±`PATIENCE_SWING`, 18%) and the gap before them (±`GAP_SWING`, 30%), never a rider already on the
kerb. It moves on what the player did and nothing about where the taxi is (traffic never reacts to
the player). **Every drop-off pushes it up a step**, a little more with clock to spare or at 2x or
better and a little less when it scraped in (`TARGET_MARGIN`, 15% left, the measured median); **a
strike knocks it back** about five drop-offs' worth (a walk-off is a strike); and a taxi
under 60% health eases it while the damage stands, so a repair gives that back. A player who is not
failing keeps getting squeezed until something gives, then gets a little room. `__taxi.waves`
reads the wave, the drop-offs toward it and the heat live.

`node tools/waves.mjs 12` (the autoplay perfect player at a 1.5 s reaction; `classic` as a fourth
argument plays the continuous race for comparison). A person is slower than this player, so these
are ceilings:

| | wave p10 / median / p90 | drop-offs median | minutes median | ended by |
|---|---|---|---|---|
| cruise | 2 / 3 / 3 | 8 | 6.8 | 12 strikes |
| loco | 4 / 4 / 5 | 17 | 11.1 | 12 strikes |
| cruise, `classic` | | 13 | 12.0 | 12 strikes |
| loco, `classic` | | 26 | 16.7 | 12 wrecks |

Every number is a first guess, for tuning by playing.

### Special riders

**From shift 3 a timed shift brings a special rider** (game/specialriders.js; Tyler, 2026-12-24, on
the wave game map: rider pick order "has proven to be a hard thing to nail and probably just isn't
fun. Instead, we're leaning into the chaotic driving experience + special riders that maybe require
different drive styles"). [The shift plan](#the-shift-plan) says how many at most (`perShift`): three in
shift 3, which is about nothing else, none in 4 and 5, back from 6. Never in a shift's first 15 s
(`SPECIAL_AFTER`), never two on the board, never the same kind twice running, and all three kinds before
a shift sees one again.
Timed shifts only: Story, `?timedshift=classic` and `?arcade=classic` never see one.

**Each wears a glyph in the pie's place** (geometry/riderglyph.js, Tyler: "We'll need to give them
meaningful icons so players know what to do"), built like the VIP's question mark: extruded, black
outlined, facing the camera, the plumbob's size. It floats gently and turns slowly on a bowed upright
(`TURN_*`, `FLOAT_HEIGHT`; Tyler, 2026-12-26), never past 34°, where the head count stops reading. It and the disc under the rider wear a
fixed hue (`special*` in palette.js), and the glyph rides to the roof at pickup as the pie does.

**An ordinary rider wears one head** in a timed shift (`PLAIN_MARK`), at the same size as the others.
Nobody has a clock there (`waves.clocksHeld`), so the pie stood full for the whole run and said nothing
(Tyler, 2026-12-26). The heads count along one ramp, green to blue ("lets try putting one, two, and
three heads side by side in shades from green to the blue"): one is the fresh clock's green, which the
route band and the drop-off ring already wear, two is sea green (`specialGroup2`), three is blue
(`specialGroup3`). Two stops short of a true teal, because a teal disc glows to the robo-taxis' own
cyan, which a claimed rider also turns under `?roboclaim=classic` (one head only, never the special riders). The pie stays wherever there is a clock to tell: Story, `?timedshift=classic` and
`?arcade=classic`. `?riderpin=classic` keeps it in the shifts too.

- **Group fare** (two sea green heads or three blue ones, one per rider): 2 or 3 friends on one kerb (Tyler: "we'll have 2-3
  people on the curb waiting"), going to the same place. They board and get out together, the drop-off
  counts as one toward the quota, like anyone's (Tyler, 2027-01-01: "groups still count as 1 dropoff, they just pay more"). It pays 1.5x the trip's price for a pair and 3x
  for three (`PARTY_MULT`).
- **Thrill seeker** (pink lightning bolt): gets in shouting one of three things (`THRILL_MOVES`; Tyler,
  2027-01-01: "Keep it simple, just those 3") and keeps the drop-off to themselves until it lands (Tyler: "you have to
  complete said combo before their dropoff location appears"). Until then there is no ring, no
  off-screen arrow and no arrival (`fare.veiled`). Landing it (main.js `landCombo` →
  `fares.moveLanded`) names the drop-off and adds a tip of twice the price (`THRILL_TIP`). After
  40 s aboard they give up and name it untipped (`THRILL_PATIENCE`), so a ride with no bridge in reach
  cannot hold the seat for the rest of the shift. The three:
  - **"Show me a Big Air!"** Off a ramp truck or an arched bridge; a Mega Air off the drawbridge counts.
  - **"Smash 3 things!"** (`THRILL_SMASHES`) Anything that breaks (main.js `smashed`): post and news boxes,
    hot dog carts, benches, café tables, hydrants, fences, gravestones and the graveyard wall, barricades, gate
    arms, a flatbed's crates, and a car flattened or landed on. Bumping traffic does not count. Each one
    says how many are left. A fence, a wall or a load of crates is one thing (`SMASH_RUN`), each café table is its own. Three because
    the city is full of them: from a random spot the three nearest are about 30 units of driving away, 69 at worst.
  - **"Drift for me!"** Only while the taxi wears the Chromies (`chromies`), the part a drift pays its boost on.

- **Celebrity** (gold star): mobbed by photographers (Tyler: "you should have like, 3 or 4 black cars chasing
  you and cameras flashing like crazy"). **Four black cars** (game/paparazzi.js), each with a photographer
  leaning out of a side window (geometry/shooter.js; on the side its subject is, ducking in to come out of the
  other one when that changes), turn up as the star appears on the board and lap the block
  they wait on, flashing at them: the crowd is there before the taxi is, and most of it is in frame at the
  pickup. Once the star is aboard they drive at the junction the taxi is heading into, re-planned only when
  that junction changes. They are guests in traffic like the fire engine: they queue, take reds through a clear
  street the way a chasing cop does, and can be rammed and wrecked. A car hurries (`HURRY_SHARE`) until it has
  been near the taxi, then tails at 70% of a cop's chase lift (`CHASE_SHARE`), which catches a cruising taxi
  and loses a boosting one. Each takes the place of an ordinary car while it is out (`room`), so the road
  stays at its [dozen vehicles](#the-shift-plan).
  Within 30 units (`SHOOT_DIST`) and on screen they fire bursts of 2 to 4 flashes: the garage glint's star in white
  (`createStarMaterial`, game/glint.js) at the camera, and a pool of light on the road beside the car. Get every
  car 30 units back, or wrecked, for 2.5 s running (`LOSE_DIST`, `LOSE_TIME`), and once one of them has taken a
  picture of the taxi and the taxi is a block from where it was in the last one (`FLEE_DIST`: a parked taxi's
  photographers circle, and can pass 30 by themselves), and the celebrity tips 1.5× the fare (`CELEB_TIP`, paid
  at the drop-off through `fares.tipAboard`). The cars then drive off and leave the road out of frame. Still on
  your tail at the drop-off means no tip. A car that has not been near the taxi after 4 s comes on again,
  nearer, once it is out of frame (`CATCH_GIVE`). Unlike a cop, nothing pulls over for them (`car.paparazzi`
  skips the siren's `clearAhead`). `?paparazzi=classic` is the two cars it was
  ([history](gameplay-history.md#two-photographers)).

`?special=group`, `?special=thrill` or `?special=celeb` forces that kind
on every rider from shift 1 (after the tutorial fare), one at a time, for testing; `?special=off` or
`?specialriders=classic` turns them off. `node tools/specials.mjs` checks the glyphs, the policy and
all three rides, the photographers included: they come on, catch a taxi that never boosts on
a ride of 15 s or more, shoot, are never lost before catching up or by a parked taxi, pay the tip once shaken
off, and leave the road after the drop-off.

### Ride share

**How many robo-taxis are out follows how the player is doing** (game/rideshare.js, Tyler,
2026-11-29: the robo meter as "almost like a proxy for how popular they are becoming"). A hidden
number, `share`, starts at 0.5 on the first drop-off (which does not move it):

- **Your drop-off pulls it your way** by `SHARE.you` (0.06) times that drop-off's whole multiplier,
  so combos and moves count most — Tyler's Arcade rule that combos make a fare valuable, with no
  price on anything.
- **A robo-taxi's drop-off pushes it back** by `SHARE.robo` (0.12): two plain drop-offs of yours
  undo one of theirs, one at 2x does it alone. It floors at 0.
- **The fleet follows it** (`fleetFor`): three robo-taxis at 0.7 and up, two from 0.4, one below,
  and the next one comes sooner the higher it is (`spawnGapFor`, 20s down to 8s). A strong player
  faces three and a struggling one faces one, so the challenge settles where the player's skill
  holds it. One too many finishes the ride it has, fades out where it is and leaves the road.
- **Snatched! is not in it.** It stays a combo step, and pulls through the next drop-off.

It is not drawn and it does not end the run. It was a bar under the cash row that ended the run at 0
("Replaced!"); see [the history](gameplay-history.md#the-ride-share-bar). Arcade's round-over is
still open (Tyler, 2026-11-30: "might just be timed shifts").

**Two ways to take one off the road** (Tyler, 2026-11-29), both out of moves the taxi already has:

- **Big Air landing on one** crushes it like any car ([Crushin' It](#the-combo-meter)), and it stays off the
  map for the current spawn gap rather than a fixed wait.
- **Ramming one** — any bump — stands it down for `DOWN_SECONDS` (10) where the hit left it
  (`disable` in game/robotaxi.js): its neon pulses between full orange
  (`PALETTE.roboDown`) and black (`DOWN_PULSE`; a dim orange read as brown), its roof sign pops back
  up and goes to white-noise static at the size it always is, a fountain of sparks comes out of the sign as it goes down, and every half second or so after
  that it shorts: electricity jumps from the sign to the wheels (`zap`) and it spits another few. The body is
  lurched over onto one side on a spring (twitching at each spark), and its
  claim dropped so that rider is free for the taxi or another robo-taxi, clock running again. A rider
  already aboard somersaults out and runs to the kerb for the taxi to take ([robo-taxis](#robo-taxis),
  `?robospill=classic` keeps them riding). The taxi's own stall after a ram is the cost.

Every number is a first guess, for tuning by playing. `?share=classic` is the race without any of it.

**Snatched! is for a rider you bumped out of a robo-taxi** (Tyler, 2026-12-28: "when you bump a robo
with a rider and steal their rider"). Ram one with somebody aboard, pick them up off the kerb, and it
lands a half step on the [combo meter](#the-combo-meter) (`COMBO_STEPS.snatch`, `fare.spilled`, main.js
on the pickup event). [More on the spill](#robo-taxis).

## Robo-taxis

The city council's driverless cabs (game/robotaxi.js, bodies in geometry/robofleet.js): two of them,
on the map from the first drop-off, and they **take your riders**. `?robotaxi=classic` turns them
off; `?robotaxi=soon` brings them on from the start. In Story they stay off the road on every day of the week, because they
roll out at Monday's buzzer ([the week](#the-week), days.js `robo`). **In Arcade the shifts bring
them** (Tyler, 2026-12-24: "ramp them + make them more agro as time goes on"): two in shift 4,
which is theirs alone, none in 5, then two, three, three and four ([the shift plan](#the-shift-plan),
`shiftRobos` in game/robotaxi.js, read off `waves.state.wave` by main.js). Each shift from 4 on (`SHIFT_ROBOS`) also makes the
whole fleet keener, the ones already out included: 0.12 more of `ROBO_SPEED` per shift from the
race's 1.42, capped at 1.8 (an ordinary car's cruise, so they never tailgate traffic), and the
all-way-stop halt cut by 15% of a car's a shift, down to 40% of it. A shift without them sends
them home the way a surplus one goes. `?wave=4` opens Arcade on shift 4 to test them. Off duty, in the break between shifts, they cruise
and take nobody (`offDuty`), because the break's board belongs to its race or robbery. It is a rule of the shift, never of the taxi. All
first guesses, for tuning. `?shiftrobos=classic` is Arcade with none, as it was from 2026-12-05;
`?arcaderobos=classic` is the older race, with them on from the first drop-off. `soon` overrides the
day and the mode.

**They come from their depot and go home to it** (Tyler, 2027-01-01: "hook it up for robos to come and go naturally";
game/roborun.js, the building in [city.md](city.md)). One joining the fleet drives up the ramp, waits with its nose at the kerb for
a gap, and turns whichever way is the shorter drive to a waiting rider. One the shift has no more use for finishes its ride,
drives across town and goes down the ramp; it can be rammed on the way like any other. The next shift's count
holds from the moment the last one ends, so they have the break to get back in. On the ramp a car is staged
(`stageCar`), like the taxi in its garage, so traffic cannot see it: it crosses the street only when that is empty, and
cars coming up behind sit on their brakes until it is over (`holdBack`). Park the taxi across the mouth and they stay in.
A written-off one is replaced out of the depot after the same 25 seconds. `?robodepot=classic` has them come on anywhere off
screen and fade out where they stand, as they do in a city with no depot.

**The first shift with them opens on a scene** (Tyler, 2027-01-01: "a couple of them come out of the garage and turn opposite directions,
like they're going to start roaming the street"; `cueRoboIntro` in main.js, `introduce` in game/robotaxi.js). Once the strips saying "New this
shift" are tapped away it cuts to the depot's mouth for eight seconds: one Blade, one Arrow and one Prism (Tyler, 2027-01-01: "I think we
just need to show 1 of each taxi type") come up nose to tail and turn left and right by turns. That is three (`SHOW`) where
the shift has two; the extra one is taken off behind the second black, so the street is no fuller for it. The ordinary cars near the mouth are moved elsewhere behind the first
(`clearAround`). The shift's clock and the taxi are held, and a tap ends it. Coming out of the garage into that shift, it plays
before the door opens.

**Ram one with a rider in it and the rider pops out** (Tyler, 2026-12-24: "We should have the rider
pop out so you can steal em"). The rider aboard, or one still climbing in, hops out of the stood-down
robo-taxi: up through the roof, two somersaults in a ball, and down on the pavement ahead, **thrown the way
the taxi was driving** (Tyler, 2026-12-31: "have the rider go flying out of the robo in the taxis direction
of travel would help with easier stealing"; game/spillrun.js, `robotSpill` and `landingAhead` in game/fares.js).
They land about 17 units on, beside the road on the taxi's own side where there is room, so the taxi drives on
and takes them without turning round. Never on a bridge, in a lane, out of sight, or within 11 units of
somebody else or their own drop-off. On the real map 51 throws of 58 find such a spot, all of them 12 or more
ahead; with no road left ahead (the map's edge) it is the nearest free street corner. A group comes out one
after the next and stays a group, and two riders out of an Arrow get a spot each. They join the board once
they are down, as an ordinary waiting rider on the same trip, same drop-off and price. They stand mid-block
(`fare.stand`) and robo-taxis stop only at corners, so they are **the taxi's alone**, and they do not count
against the riders the street may have out. Picking one up lands **Snatched!** (`fare.spilled`), a
half step. Writing one off with a rider in it spills them the same way. With
nowhere free to land them, the rider stays aboard as before. `?robospill=classic` keeps them aboard.

**Ramming one costs the taxi next to nothing**: 4 HP at most (`ROBO_DAMAGE` in sim/collisions.js), whatever the
speed, where the same hit on an ordinary car takes 24 to 37. It is the move the shift asks for (Tyler,
2026-12-31: "taxi should take minimal damage from ramming robos").

**What one is.** A guest car in traffic wearing one of three bodies (geometry/robofleet.js), picked
by Tyler out of six rounds of mockups (2026-12-28: "Could we use all three to mix it up?"). They are
one family: folded white panels with hard edges, wraparound black glass, black and white checks,
three-spoke wheels, a cyan light line and a cyan fin on the roof that says TAXI.

- **Blade** is a low wedge, one line from the nose up to a tall tail.
- **Arrow** is a tall cabin set back behind a pointed nose, so you can tell which end is the front.
- **Prism** is a bus with chamfered corners and dark windows all round.

Cyan light at the front and red at the back is the family's rule for which way one is going, and
cyan is still the robot's colour and nothing else in the game uses it. Main.js shuffles the three per
run and deals them out in turn, so three on the road are always three different ones. The hard edges
are deliberate, against the house habit of smooth normals: the folds are the design.

They are drawn at `FLEET_SCALE` (1.1) and come out up to `FLEET_LEN` (5.6) long, half as long again
as a car, so the car says so (`car.len`): traffic queues behind the drawn tail, and the collision
envelope covers it with a third circle in the middle, as a box truck's does (`isLongBody` in
sim/traffic.js). Its **TAXI sign** does what [yours](#the-taxis-roof-sign) does, on the same pop and flip (`popArc`): up while
it is free, away while anybody is aboard, back up when a ram tips them out (`tickSign`). It is one size,
`SIGN_SIZE`, hit or not. Each rider aboard is a lit **head and shoulders on the glass**, so the glass says how
many a ram would tip out. `?robolook=`
picks one look, or `classic` for [the silver pod](gameplay-history.md#the-silver-robo-pod-until-2026-12-28).

**What each is for** (`STYLES` in game/robotaxi.js; Tyler, 2026-12-28: "Make blade faster. Make prism for
groups. Make arrow slower than blade and able to pickup 2 riders"). Each multiplies the shift's own
pace, pull-away and halt, so later shifts still make all three keener:

| | Pace | Pull-away | Halt | Takes |
|---|---|---|---|---|
| Blade | 1.3 | 2 | 0.6 | one rider |
| Arrow | 1 | 1 | 1 | two, one after the other: with one aboard it goes for a second within `SECOND_LEGS` (5) blocks, even part way to the first one's drop-off, then takes both home, nearest first |
| Prism | 0.85 | 0.8 | 1.1 | one booking, a [group](#special-riders) whole, and it heads for a group before anybody else on the board |

Nobody else takes a group, and a group a Prism is after wears the claim's cyan like any other rider.
All first guesses.

**How it drives.** `car.robo` is all the traffic model knows (sim/traffic.js): `ROBO_SPEED`
(0.55 of a car's cruise, slower than a truck), a crawl round corners, a gentle pull-away, and
`ROBO_STOP_DWELL` — a two-second halt at every all-way stop, under `STOP_DWELL + STOP_PATIENCE` so
the other streets still wait their turn behind it. Every number is a fixed rule of the car; it never
reacts to the taxi. It queues, can be bumped and can be wrecked like any car; a wreck sends a
replacement 25 s later. It routes with the taxi's own router (`findRoute`, on the non-taxi `serviceLaneCost`), and
never turns round in the road: a rider behind it costs the real lap, which is why it picks riders by road
distance rather than straight-line distance.

**How it steals.** With its seat empty it picks the waiting rider it can reach soonest *by road*
from where it is (never one another robo-taxi has picked, and never the player's choice; by
straight-line distance it chose riders behind it and drove a lap of the island to reach them), marks them with a breathing cyan ring
on the kerb, and drives at their junction. If it brakes to the hold line there before the taxi
collects them, the rider runs over and hops in (`fares.steal`), the fare leaves the board with **no
strike** and the streak breaks — "Rider stolen!". Then it is a taxi: it drives them to the
drop-off they would have asked you for (drawn when they spawned, never shown on the board), stops
at that junction's hold line, and they get out and walk to the kerb on the delivered rider's own
animation (`fares.robotDropoff`; the exit entry holds the board slot for the whole ride). Then it
hunts again. A wreck loses the rider with it. `?robodebug` draws each one's route and goal: cyan
while it hunts, magenta while it carries (game/robodebug.js). It never takes the first rider of a run, a VIP, the bank rider or a
robber (`fares.stealable`).

Slow is the counterplay: a rider marked cyan is a race the taxi nearly always wins if it goes. A
headless run with the taxi standing still and the clocks pinned measured 4 steals in 240 s from the
two of them, and all 4 riders dropped off.

Not yet: they arrive on every run, where the story has them arriving on Monday — once days ship
(#760) they should appear from Monday on, and the board should grow to give them something to take.

## VIP pickups

**Off by default** (Tyler, 2026-10-21): `wantsVip` returns false, so no VIP ever spawns. The
system below is intact and comes back on `?vip=classic` (`VIP=classic` headless); the rest of this
section describes it as it plays there.

`src/game/fares.js` and `src/game/faremarker.js`. A rare rider layered on top of the ordinary
board — their diamond opens on a fixed purple, never drawn from the urgency scale, so "this one is a
VIP" is never confused with how much time they have left, and every other surface that fare speaks
through follows it: the ring on the road at the far end of their trip, the route band driving at it,
and the off-screen arrow.

**They do not wear a crystal.** Where every other rider has a pie, a VIP has a chunky purple
**question mark** (`geometry/questionmark.js`) in the same slot, rocking slowly so its extrusion
shows. A pie that never empties is a timer-shaped thing refusing to tell the time; the question
mark says what is actually true — you do not know how long this one gives you — and says it with the
silhouette, which carries further than a hue. It copies the hidden crystal's pose every frame, so
the bounce, kick, pulse, pop and refusal shake all land on it unchanged.

**And that is the whole of what they will tell you.** A VIP's clock is not shown anywhere: the
question mark is solid purple and never drains. You know one is worth three fares and you do not
know how long you have, which is what makes taking one a gamble instead of a sum. The only thing
that ever breaks the silence is the panic pulse the marker beats under five seconds, and that is an
alarm rather than a countdown: it says *now*, not *how long*.

Everything else about a VIP is the ordinary fare loop with four numbers turned:

- **The shortest clock on the board.** Budgeted the same way as everyone else's — served next,
  from the driving the trip actually costs, plus the same reaction allowance — but at a fraction of
  the run's own pace (`VIP_PACE_FACTOR`, floored at `VIP_MIN_PACE`, about as fast as Loco Mode
  gets round the map). Letting one go is never a strike.
- **Triple pay.** A VIP pays the ordinary distance price times `VIP_PAYOUT` (3), stamped at spawn,
  and then the [combo meter](#the-combo-meter) at the drop-off like anyone. History:
  [VIP pickups](gameplay-history.md#vip-pickups).
- **A full tank on delivery**, rather than the ordinary third. `main.js` reads the boost meter's
  current fraction at the moment the delivery's energy bits land and tops up exactly what's missing,
  so a VIP always leaves Loco Mode topped off regardless of what was left in the tank going in.

What the numbers are worth, measured over 20 auto-played runs at a 1.5s reaction (the harness in
`tools/autoplay.mjs`, driven from a scratch copy that counts VIP events):

| | landed | seconds left at the drop-off |
|---|---|---|
| Queue-budgeted clock, player serves the kerb in urgency order | 55% | 13.0 |
| Queue-budgeted clock, player drops everything for the VIP | 78% | **63.9** |
| Shipped clock, player serves the kerb in urgency order | **20%** | 7.2 |
| Shipped clock, player drops everything for the VIP | 86% | 8.8 |

The middle row is what was wrong with the old one: a minute of unspent clock is not a hard fare, it
is a free one wearing a countdown. The bottom two rows are the choice — go now and you land it with
seconds to spare, leave it in the queue and you lose four out of five.

**Missing one is still not a run-ending event.** Every ordinary fare's clock hitting zero ends the
run — that is the entire tension of the fare loop. A VIP is the one exception: its clock running out
takes the fare off the board, empties the [combo meter](#the-combo-meter) if the taxi was on its way to them, and the run carries on. It stays pure upside by
construction: taking one on can only make a run better, never worse, which is what lets it stay
optional without ever being a trap even now that it is genuinely hard.

### They leave, and they let you know

What a miss *looks* like is the rider walking out. Until it did, the only evidence was a payout that
never arrived — the diamond simply stopped, exactly as a delivery does, and the cost (the fare and
the streak behind it) had to be inferred. So `beginBail` in `fares.js` hands the figure to the same
`exits` list a delivered rider uses and plays `person.bail`: out of the moving cab if they were
aboard, off the kerb if nobody ever collected them, then a fast run and a fade. The taxi is released
on the same frame — an empty seat, or a route to a corner with nobody on it.

Over their head, `geometry/cursebubble.js`: a red scrap of torn paper with `%#&@!!` on it. Every mark
is geometry — six little stroke-and-dot glyphs merged into one mesh, drawn in the screen plane by
the constant orientation the fixed camera makes possible ([rendering.md](rendering.md)) — because
there is no font in this project and a canvas-drawn label would be the one thing on the board that
is a picture of writing rather than a built object. At play zoom it is about 57px wide and each
glyph is 7px, which is a grawlix doing exactly its job: it reads as swearing and never as any
particular swear.

Where they run is the one part with a rule behind it. **Not the diagonal**: a kerb corner sits half
a unit inside its block and buildings start 0.85 in, so the obvious "away from the junction"
direction ends with the rider standing inside a shopfront, invisible for the whole animation. A
rider who gave up on the kerb walks off *along* it, on one axis, staying at their own kerb's fixed
distance from the road; one who jumped out mid-street runs at the kerb corner of the junction the
taxi is at and no further than it.

**An ordinary fare's clock running out plays the same thing**, and it is the closing shot of the run.
The endings a wreck and a bust get are events happening to the taxi; this one had nothing to look at,
so the camera used to pull in on the corner that was never reached and hold on a pin. It now pulls in
on the rider walking out on you — the same `beginBail`, from the same call site, with the run ending
around it — and the retry screen waits for the whole 2.2 seconds of it
([rendering.md](rendering.md#the-closing-shot) has the timing arithmetic, which is not trivial: the
delay is wallclock and the bail is in sim time under a slow-mo ramp). Two things differ from a missed
VIP, both of them because the run is over rather than carrying on: the drop-off ring is left standing
instead of hidden, so a trip that died within sight of its corner has both in frame; and
`fares.update` keeps ticking `updateExits` past `gameOver`, which is the only reason the animation
plays at all.

Rare on purpose — a cooldown (`VIP_COOLDOWN`) plus a per-opportunity chance (`VIP_CHANCE`), checked
only when the board is about to refill and no other VIP is already on it. Both are tuned against
the fare soak (`tools/soak.mjs`): frequent enough to be a real event, not so frequent that
forgiving misses meaningfully padded the survival curve. Never on the tutorial fare
(`VIP_MIN_DELIVERED`) — nothing on the board yet for a purple diamond to be distinguished *from*.

## Getting caught

One rule each way, the same for every cop in the game — the patrol cruiser, a getaway's fleet, a
roadblock, the arrest crew at a drop-off (`game/patrol.js`, "The capture model"; Tyler, 2026-10-14):

- **Hitting a cop is hitting a car.** HP off by closing speed, the same `bumpDamage` as anything
  else ([bumps and hit points](traffic.md#bumps-and-hit-points)), whoever did the hitting. A flat-out
  hit can still be the wreck — it just has to be the one that empties the HP. So a
  [roadblock](#they-box-you-in) is something to smash through on the pill, at a price.
- **"Busted!" is being stopped with a cop on you.** A chasing cop touching the taxi while it is doing
  under `PIN_SPEED` (3 u/s, a third of cruise) for `PIN_HOLD` (0.75s) — boxed in, rammed to a stop at
  a junction, nosed into a roadblock. The clock runs back down when the taxi gets free. A cop that
  rams a taxi still doing a speed lands a hit (HP, the bump's knock) and drops back for
  `RAM_BACKOFF` (1.5s) before it tries again. A getaway's cops arrest the same way once the alarm is
  up; the arrest crew at a drop-off never does.

The pin is not the proximity meter the patrol had before contact became the catch: that one filled
on a cop being *near* a slow taxi and read as a timer. This one needs the cop's bumper on the taxi
and the taxi stuck. There is no bar for it on screen.

It replaced three rules that each meant something different by the same blue car: a patrol touch
was "Busted!" at any speed, a boosted hit on *any* cop was the wreck whatever the HP (#466), and a
getaway's cops could not arrest at all — which made the getaway's roadblocks, the one thing it asks
you to smash, the one thing that ended a run outright. `?capture=classic` keeps them; see
[history](gameplay-history.md#getting-caught-before-the-capture-model).

## The bank robbery

`src/game/robbery.js`, `src/game/bankjob.js`, `src/city/bank.js`, `src/game/fares.js`
(`BANK_CHANCE`, `spawnRobber`), `sim/traffic.js` (`enterPolice`). One city block is a
[bank](city.md#the-bank) — a low stone building under a colonnade with a dome behind it. **Now and
then a rider spawns on its steps** (`BANK_CHANCE`: 30% of qualifying spawns from the second
delivery, 35s after the last one left the board; #499). They are an ordinary tappable fare. Tap
them and pull up, and a coin tossed when they spawned decides it — **a loaded one**: even odds on
the first bank rider of a run, then 15 points more robbery for each one who rode (50, 65, 80, 95,
capped there), back to even once a robbery happens (`BANK_ROBBER_STEP`; #522,
`?robberyodds=classic` for a fair coin every time). **For now, for testing, the coin is switched
off**: `BANK_ROBBER_ALWAYS` makes every bank rider the robbery, gates permitting. **The taxi collects them from the steps, not the
corner**: the route comes down the bank's own street (the fare's target carries its lane, `onto`),
and the pickup resolves only level with the door (`BANK_REACH_ALONG`, 6 either way along the
façade, across both lanes). The junction's `ARRIVE_RADIUS` it used to share with everyone fired
from the cross street round the corner, a block and a half from the robber the cut then had to
frame (`?bankpickup=classic`). Heads they get in like anybody
else; tails a robber bursts out of the bank, shoves them over and takes their seat — see
[the bank job](#the-bank-job) — and the streets go blue for as long as it takes to get the robber
where they are going. `?bankfare=classic` restores the drive-past robbery, where passing the bank
with an empty cab set it off; see [history](gameplay-history.md#the-bank-robbery).

**Everything about it is the existing loop turned up.** That is a constraint rather than a
description, and it is worth listing what is *not* new, because none of it is:

- The robber is an ordinary fare that skipped the kerb. Same ring on the road, same band of paint
  between them, same arrival test, same payout flight to the counter. What it lacks is the crystal
  over the roof: [there is no clock](#no-clock-on-the-getaway). What *looks* different is the figure — see
  [the robber](#the-robber).
- The cop cars are **ordinary cars**. They queue, indicate, stop at reds, yield and can be crashed
  into like anything else on the road — and they **come after you**, which is a route, a speed and
  an acceleration rather than an AI. See [the chase](#the-chase).
  [The patrol cruiser](traffic.md#the-patrol-cruiser) is one of these cars too, for the whole of its
  patrol, and a patrol chase is this chase with one cop in it.

  They **arrive and leave, rather than transforming**. A robbery brings four vehicles onto the map
  from off screen and stands them down again at the drop-off, driving off under their own steam —
  the ones not busy [arresting the robber or chasing you](#the-drop-off-the-arrest-and-the-tail).
  Nothing in the world changes species: no car you have been following turns into a police car, and
  no police car in your mirror stops existing (the repaint that did both is in
  [history](gameplay-history.md#the-police)). A stood-down cop keeps a dark bar on its roof,
  so it still reads as police with its lights off rather than as a blue hatchback. See
  [cop cars in ambient traffic](traffic.md#they-are-spawned-not-repainted) and
  [standing down](traffic.md#standing-down).

  The one thing they are allowed that an ordinary car is not is **a red light on a junction that is
  provably empty** — fenced on five sides, because `sim/collisions.js` only tests the taxi, so an
  unsafe crossing would be a cop driving *through* a car rather than into it. See
  [the licence](traffic.md#the-one-licence-a-red-on-a-provably-empty-junction).
- Loco Mode is untouched — the same finite tank, spent in a hold.
- The fail state is the game's own ([getting caught](#getting-caught)): a cop is a car to
  [`sim/collisions.js`](../src/sim/collisions.js), so ramming one costs hit points, and being pinned
  by one is "Busted!". The police **put themselves in your way** — see
  [they box you in](#they-box-you-in) — so a cop in the road is something to route round or wait
  out rather than drive through.

So the whole feature is a trigger, a jackpot, and some paint.

### It is imposed, so it cannot cost the run

A [VIP](#vip-pickups) is *taken on*: it appears on the kerb, the player chooses to jump the queue
for it, and it can stay optional-but-hard only because missing one is never worse than never having
seen it. A robbery is only half taken on: the player chose the bank rider, but the coin that turns
the ride into a getaway is one they never see.

An imposed event that can end a run is the one thing a score-attack cannot have. The getaway has
[no clock](#no-clock-on-the-getaway) now, so nothing about it can run out; under
`?robberclock=classic` a robber whose clock runs out does exactly what a missed VIP does: gets out mid-street, swears about it
([the outburst bubble](#they-leave-and-they-let-you-know)) and goes. The event costs the bonus and
the seat it was occupying, and nothing else. The clock running out cannot end the run.

**What it can cost is the escape afterwards, and whatever the player drives into.** Deliver the
robber and one cop comes after *you* as an ordinary [patrol chase](traffic.md#the-patrol-cruiser)
([the drop-off](#the-drop-off-the-arrest-and-the-tail)). During the getaway and after it, the
police end a run the way they do anywhere ([getting caught](#getting-caught)): pinned is "Busted!",
and a ram that empties the HP is the wreck. Nothing about the event *being imposed* can end the
run; a player who gets boxed in or drives the HP out of the taxi has done it themselves. The drop-off fills the tank to pay
for the chase, so the choice is "boost clear", not "hope".

### The robber

A mask right across the eyes, a cap, a striped top and a pale sack in the left hand (`ROBBER` in
`geometry/people.js`).

**It is the figure that has to say this is not an ordinary fare** — that and
[what they shout](#the-bank-job), and nothing else. The building and the police cars are already saying it.

It is a look the slot's figure wears (`setRobber`), not a second person: there is one figure per fare
slot, built once and handed to every fare that occupies it. The sack is pale because against dark
clothes a dark bag is invisible, and it is the one part that says *why*.

The look is deliberately **not** cleared by `rest()`, unlike every other piece of pooled state on the
rig. `rest()` runs mid-fare — a robber is rested on the frame they appear, and again when they get
out at the far end — and one that came off there would take the mask off halfway through the
event. What owns it is the spawn: `spawnRobber` puts it on, and `spawnFare` takes it off, which is
the one place a slot changes hands.

### A full tank for the getaway

The frame the robber is in the car, the boost meter is poured full — the VIP's reward, paid up
front (`onBoard` in `main.js`). The event is imposed: it takes the seat whatever the meter holds,
and a getaway that opened on a dry tank was a chase the taxi could not win on speed, against cops
whose cruise ceiling sits above an unboosted taxi's. Filling it keeps the event's choice — boost
and risk the wreck, or hold off and risk the clock — a choice.

### Losing the police

`runHeat` in `game/robbery.js`, `reveal` in `game/fares.js`, `game/heatmeter.js`. The robber gets in
**hot**, with nowhere to be dropped: no ring, no route band, no edge arrow. The **heat meter** takes
the [shift bar](#the-shift)'s place at the top of the screen and runs down only while **no cop can
see the taxi**. When it is empty, "Lost them!" rises off the cab and the drop-off appears
`HIDEOUT_MIN`–`HIDEOUT_MAX` (3–5) blocks away, on one of the corners furthest from the nearest cop.
A cop who sees the taxi on the way there can [take it back](#spotted-again). (Tyler, 2026-12-24;
`?getaway=classic` is the [four checkpoints](gameplay-history.md#the-getaways-checkpoints).)

- **Seeing** is the patrol's test: a clear line over the city's height field (`groundLineClear`),
  within `SIGHT_RANGE`, one block. The way out is corners and distance, not speed alone.
- **The meter** empties in `HEAT_COOL` = 7 s out of sight, not necessarily in one go. A sighting
  puts back `HEAT_RISE` = 0.05 a second. It holds full until a cop has first seen the taxi
  (`HEAT_ARRIVE`, 12 s at most), since the police arrive from off screen. The chameleon paint
  empties it twice as fast (`slip`), as it does a patrol's clocks.
- **A blind police force acts blind.** Out of sight, the fleet drives to the junction where it last
  saw the taxi, nobody is sent in behind it and no roadblock goes up. The helicopter's searchlight
  waits over that junction too.
- **A cop shaken off stays off for a while**: `HEAT_ENTRY_GAP`, 7 s between arrivals.
- The label says which way it is going: red "Lose the cops", blue "Out of sight".
  The [siren](#the-chase) winds down with it.

#### Spotted again

The police do not give up once the drop-off is showing (Tyler, 2026-12-26). They **search** the streets
round it (`search`): each cop works through the corners nearby, and one left too far behind is swapped
for one coming in on that side of town, out of frame.

- **Seen on the way, the meter comes back up**, at `HEAT_RESPOT` (half the meter a second). Duck out of
  sight and it drains again with the drop-off still there.
- **At `HEAT_RESCIND`, half, the drop-off is taken back** (`rescind` in `game/fares.js`): "Spotted!", ring
  and route gone, the robber hot again. That is one second in sight. Losing them again, 3.5 s from there,
  puts up a new one somewhere else.
- **Each time takes longer in sight**: one second, then two, then three. Without that, a run of bad
  corners lost five drop-offs in a row.

There is no boost refill on the way, unlike the checkpoints. That only matters to tap steering: Joystick
mode's tank is bottomless, the last column here. Measured with `node tools/heat.mjs` (8 staged getaways a
row, 90 s each): how many lost the police and the median time, then how many got the robber paid out.

| | off the pill | full tank | Loco throughout |
|---|---|---|---|
| one route across town | 1 of 8, 0 paid | 8 of 8 at 9 s, 8 paid at 18 s | 8 of 8 at 9 s, 8 paid at 16 s |
| turning at every junction | 1 of 8, 0 paid | 7 of 8 at 17 s, 3 paid | 8 of 8 at 17 s, 7 paid at 39 s |
| lapping one block | 0 of 8 | 2 of 8, 2 paid | 5 of 8 at 36 s, 5 paid at 48 s |

On Loco throughout, 3 of the 8 straight runs lost a drop-off on the way, and 7 of the 8 zigzags.

That taxi keeps to lanes and signals and never drifts, so read it as an order rather than a
prediction for a player on the stick.

#### The orb

`game/spook.js` (its effects in `game/spookfx.js`), with the fleet's side of it in `spook`, `calm`, `eat` and `beat` in `game/robbery.js`. An
easter egg (Tyler, 2026-12-27; `?spook=classic` takes it out): once the police have seen the taxi, one
glowing purple orb is floating mid-block somewhere out of frame, 2.5 to 5 blocks away in any direction.
Nothing points at it: finding it is part of it. It is never on a bridge or a closed street, and never
behind a building. There is one a getaway, and it stays where it is.

- **Drive through it and the police turn into ghosts** and run away: purple and
  glowing, a frightened white face on the nose and the tail, shivering, with no light bar and no red ink
  outline.
- **It lasts until every cop is eaten or the robber is dropped off** (Tyler, 2026-12-29; it was 8 s, with a
  blink over the last 2). Nobody new is sent in meanwhile, and once the last one is gone nobody is sent for
  the rest of that getaway (`state.cleared`): the police are beaten. One punched by the boxing glove, or spun
  on the oil, counts as gone. To make the orb weaker, put a clock back on it.
- **Reach one and the taxi eats it** (`bite`). Its front pops up over the cop and comes down on it (`chompPitch`
  in `sim/traffic.js`), which squashes it flat, and 0.11 s later it pops like a bubble. The real car leaves
  the map on the frame it is bitten and a stand-in is drawn being flattened. (It was shrunk and drawn in
  under the nose for a day, which looked like a vacuum.) It pays `SPOOK_PAY`: $5, $10, $15, then $20 a cop.
- **The light show** is `game/spookfx.js`. The pill has a pulsing halo, three comets circling it and a ripple
  on the road. Taking it sends a wave out past the edge of the frame, with a burst of motes, and the taxi
  sheds light for as long as it lasts. A cop's pop is a ring of film snapping outward, an even circle of
  drops and a wave along the road, and a little ghost in a police cap floats up from where it was.
- One the boxing glove punches still flies. It pays the same and leaves the chase.
- **A scared cop does not see you.** The heat meter keeps falling, at half pace while one is in view
  (`SPOOK_COOL`), so chasing them does not cost the escape. The meter reads "Cops on the run".
- Nobody arrests, searches or blocks a road while it lasts. This is the one time traffic reacts to the
  player, and it is the police only.
- **It is silent but for the bump when the nose lands.** The orb's pickup, the scared police (a loop)
  and the chomp each need a recording.

**The rest of the board steps aside while it runs** (`concealed` in game/fares.js). Every rider
waiting on the kerb is hidden — figure, crystal, disc, edge arrow, finder chip, tap target — with
their clock **held**, and nobody new spawns; the courier's pads go too (`concealed` in
game/parcels.js), and driving over one does nothing. The clock is held *because* they are hidden: a
rider the player cannot see must not be able to time out and end the run. They come back exactly
as they were when the getaway ends, whichever way it ends.

### The robber's line

`game/robberline.js`. A robbery that went straight to four cop cars and the radio call on one frame
would read as traffic changing colour rather than as the game changing mode, so it has a setup, in
two beats:

1. **The robber gets in and the world stops.** Once the figure has finished running for the cab
   (`BOARD_SECONDS`), the city dims around the taxi (`#robber-spot`, the tutorial's gradient and pool
   size) and the robber shouts from a [bubble](#speech-bubbles) on the taxi. The line is one of `ROBBER_LINES`, drawn off
   the run seed.
2. **The next tap clears it** and calls the police (`raiseAlarm` in game/robbery.js — the fare, its
   clock and the getaway route are already running; only the cop cars wait). A tap mid-type finishes
   the line first, the coach's convention. Space and Enter answer it too.

Dispatch used to break in 1.5 s later with a 10-65 call over the nearest cop car. Tyler cut the police's
bubbles (2026-12-28: "i think we should cut these from the game"); the robber's line and the heat meter's
"Lose the cops" say what it said. `?copchat=classic` has it, see [history](gameplay-history.md#dispatch-breaks-in).

**The world stops rather than runs on under it.** It is the pause's own early return in `frame()`,
and for the same reason a pause is: this lands mid-run with the taxi moving, and a bubble that
waited for a tap over a live city would either eat a routing tap meant for the road or let the
getaway start behind it. Frozen, the tap has one meaning and nothing is lost while the line is read.
The element is a full-screen catcher while it is up, so the tap never reaches the canvas — the picker
and the route drag both only take presses whose target is the canvas.

Its own element and pool rather than `#coach` and `#spotlight`: the tutorial's Loco Mode beat can be
mid-showing when a robbery lands, and `body.robber-talk` hides it meanwhile. The tools construct the
robbery without `holdAlarm`, so the headless suite still sees the police on the frame it fires.

### The bank job

`game/bankjob.js` — the opening of every robbery by default (#475, the default since #478;
`?robbery=classic` drops the cut and goes straight to the robber's line). The point is that the
player *sees* the robber get in.

**The robbery's bank rider waits under the side-quest "!"** rather than an urgency pie (Tyler,
2026-10-21): they are the way into the robbery, an offer more than a fare. The "!" is a promise, so
only a rider whose coin came up tails wears it (`fare.quest`), and none turns up while the robbery
could not start (`canOffer` in game/robbery.js: one running, its 70s cooldown, a patrol chase). At
the steps a "!" rider skips the fairness gates the way Demo mode does (`swapReady({ promised })`):
the robber always takes the seat unless something physical is in the way. Before that (#637 to
2026-10-26) every bank rider wore it and the gates were read only on arrival, so a "!" rider who
arrived inside the cooldown, or with somebody else on the kerb running low, just got in. A heads
rider is an ordinary fare at the bank, pie, strike and all. The pie is hidden on the kerb
(`showAt`'s `quest` in game/faremarker.js) and the purple tag stands where it was (`#bank-mark`,
`updateBankMark` in main.js, pinned to the marker's anchor and down while the rider is off screen); the kerb disc stays, and the pie appears at pickup to fly to the roof
with the trip's clock. Off screen the rider's own arrow points the way, so the "!" does not wait at
the edge as well. They still have a clock on the kerb, but with nothing showing it, running it out
is an offer turned down rather than a rider failed: no strike, they walk off like a missed VIP.
`?questmark=classic` keeps the pie, the strike, and the gates read on arrival.

**It starts with the bank rider** (`BANK_CHANCE` in game/fares.js: 30% of qualifying spawns, from
the second delivery, the bank junction within the spawn box, 35s after the last one left the
board). A coin is tossed when they spawn, loaded by every bank rider who has ridden since the last
robbery: 50% robbery, then 65, 80 and 95, back to 50 after one fires (`BANK_ROBBER_STEP` in
game/fares.js; a rider who got in because the gates were shut counts as one who rode). Keep taking
the bank's fares and you are pushing your luck. Tap them and pull up: heads they get in like anybody
else; tails, and if the robbery's fairness gates are open at that moment (`swapReady` in
game/robbery.js — every [gate](#the-trigger) but the drive-past's range, with the bank rider's own
clock left out of the calm test), they leave the board without a strike and the robber takes their
seat. Nobody stands outside the bank and there is no alarm on it otherwise.

This makes the robbery **opt-in**: a player who never takes the bank rider never meets it. The rate
is unmeasured — it fires only when the bank rider is taken and the coin agrees.

The event opens on a cut, and the world stops **one beat earlier** than the line would stop it
anyway:

1. One red alarm light appears on the bank's entablature, over the doorway (`bankFrontage` in
   city/bank.js), and starts flashing, and the camera pulls in on the steps and the cab (see
   [the cut's framing](#the-cuts-framing) below).
2. The robber bursts out of the portico, shedding notes out of the sack (the getaway's own cash
   trail, fed from the robber), shoves the **bank rider** clean off their feet (airborne, spun, a
   bounce and a skid, then dazed and stirring on the ground — never landing on the cab), and
   sprints for the cab's door, which swings open as they arrive. The run is the shortest way round
   whatever is in the way (`wayRound`): the bank's block where the cab is round the side of it
   (#484), and every car stopped between the steps and the cab, the cab's own body included —
   the world is frozen for the cut, so a car is as solid as the building.
3. They hop in, and [the robber's line](#the-robbers-line) takes over.

The shove plays in **slow motion**: from contact until just before the bystander comes down the
cut's clock runs at 0.3x (`IMPACT_SLOW`), easing back to 1x so the bounce and skid land at full
speed. About 4s of wall time in all, and **it cannot be skipped**: a tap landing as the cut opened
(the player still steering onto the kerb) skipped the robbery before anyone saw it. The tap is still
swallowed by a full-screen catcher, so it never reroutes the taxi. `?robberyskip=classic` puts back
the tap (or Space/Enter) skipping straight to step 3. The alarm
keeps going for as long as the robbery does and then goes; the rider gets up a few seconds into the
getaway and walks back into the bank; the door slams and the camera eases back out when the line is
cleared.

#### The cut's framing

The camera is fitted **on the screen**, not in the ground plane (`frameCut` in game/bankjob.js).
Everything the cut shows is projected onto the camera's own axes — the doorway at a figure's
height, the steps, the bystander at the top of their flight and where they come down, every corner
of the run, the cab's nose and tail, and the point over the cab the robber's bubble hangs from — and
the half-height is the smallest that holds the box at the current aspect ratio, with 1.5 units of
room, between 15 and 34. The box is centred in the strip **between the HUD rows** (the cash at the
top takes 15% of the height, the pedals at the bottom 20%), so the shove never plays under a
button. It is refitted every frame, so a rotation mid-cut reframes rather than crops.

**Loco Mode's push-in lets go for the cut.** The punch (`punchZoom` in game/camera.js) is eased by
the frame loop the cut stops, so a player still holding the pill as they pulled up — which is how
most pickups are driven — froze it at `LOCO_PUNCH` (0.76) through the cut and the line: a frame
sized to hold everything shown at 76% of its size, the bank and the cab at opposite edges of the
phone. The cut eases it back to 1 alongside its own framing.

**The L's deck thins over the cut.** The deck already dithers out over the taxi and the fare pins
(`setFadePoints` in game/ltrain.js), but the frame loop that feeds it stands still under the cut,
so the points it held were wherever the taxi and the pins were on the frame the world stopped.
During the cut it is fed the steps, the bystander and their landing, the robber where they are and
the cab instead (`fadePoints`), and those stay set for the robber's line after it. About one city
in eight puts the deck straight over the bank's steps (10 of 80 seeds measured with the deck's
sightline lift).

`?robberycam=classic` is the first framing: the steps, the bystander and the cab door averaged in
the ground plane with the door counted twice, a zoom off the world distance between them capped at
26, a held push-in left frozen, and the deck left as it was. See [history](gameplay-history.md#the-bank-job).

**Stopped, not slowed** — the world, that is; the impact slow-mo is the cut's own clock, with
everything else already frozen. Slowing the *world* would keep the traffic alive, but it runs every
clock, the crystal's flight and the fare loop at a crawl under a figure animated at full speed — two
time bases in one frame — and the line right after it is a freeze anyway. The cut and the line read
as one held beat. The robber's crystal waits for them to be in the car (`boardScripted` in
game/fares.js) rather than hanging over the steps for the whole run.

`?bankfare=classic` puts back the drive-past, with a bystander who is scenery rather than a fare
(no crystal, no tap target) standing outside the bank all run and the alarm always on the building;
see [history](gameplay-history.md#the-bank-job).

### No clock on the getaway

A getaway has **no clock** (Tyler, 2026-10-23; `?robberclock=classic` keeps the old one, see
[history](gameplay-history.md#the-getaways-clock)). No crystal rides the roof, the robber never
bails, and the drop-off pays `ROBBER_PAYOUT` + `ROBBER_BONUS` = $150 every time, before any
[combo multiplier](#the-combo-meter). The ring and the route band stay painted the colour of a full clock.

It went because it was never a clock the player could read. The crystal launched from the bank door
toward the roof, then the robber's line stopped the world, so a full green pie hung in the air beside
the cab and read as a new rider. And it was loose on purpose — at least 60% more time than the
driving — so it paid the bonus rather than threatened the trip. The police are the pressure; a
second, softer one on top of them was noise.

The fare still carries `limit` and `timeLeft` (`clockless` in `spawnRobber`, game/fares.js): they
stay full, which is what keeps the bonus whole and the timeout branch out of reach without either
of them learning about robbers.

### The gate that makes it fair

A robbery takes the seat, and every rider already waiting when it starts is spending a clock that
was budgeted without it ([the clock is budgeted](#the-clock-is-budgeted)). A rider who was
comfortable can usually absorb that. A rider who was already in trouble cannot — and *their* clock
running out ends the run. So the event that is
[not allowed to end a run](#it-is-imposed-so-it-cannot-cost-the-run) was ending runs by proxy.

`CALM_LEVEL` closes it: a robbery will not start while any waiting rider has dropped below half
their clock. It is expressed as a **level** rather than a fraction so the rule is one the player can
read off the board — the urgency scale is four even quarters
([urgency is one scale](#urgency-is-one-scale)), so this is "every crystal on the kerb is still on
one of its top two steps". A number like 0.45 would measure the same thing and mean nothing on
screen.

Measured over 30 paired runs per cell, against a no-robbery baseline of a 13.9-fare mean on $339 at
a 1.5s reaction and 11.2 on $264 at 4s:

| | perfect player (1.5s) | slower player (4s) | robberies (1.5s) |
|---|---|---|---|
| no gate at all | 9.8 fares · $239 | 8.4 · $206 | 28 |
| **this gate** | **12.4 fares · $309** | **8.6 · $211** | 18 |
| tightened to the top step | 14.0 fares · $349 | 11.2 · $264 | **2** |

Two findings, and the second is why the gate is not simply turned up further. It is worth two and a
half fares to a fast player, which is most of what a cross-town getaway costs. And there is **no
usable room above it**: at the top step the event fires twice in thirty runs at 1.5s and never at
all at 4s, which is not a rarer event, it is no event.

The cooldown is not a third lever, though it looks like one. Nearly doubling it moved the count of
robberies from 33 to 34, because the cooldown is not what limits the event — what limits it is the
taxi happening to drive past the bank with an empty cab and a calm kerb, which on a five-block city
is about once a run either way. (Measured under the drive-past trigger, now `?bankfare=classic`;
under the bank rider the rate is set by `BANK_CHANCE`, its cooldown and the coin.)

### The getaway runs across town

**`?getaway=classic` only**: the default draws its drop-off near the taxi once the police have
[lost it](#losing-the-police).

`pickFarthest` scores every free junction by block distance from the bank and draws the drop-off
from the furthest band — the furthest, or `ROBBER_DROPOFF_SPREAD` = 1 short of it, so one city's
robberies do not all end on the same kerb. It is filtered through the same predicate as every other
drop-off, so the only thing it changes is that the distance is no longer left to chance. It is the
one event in this game whose whole point is the drive.

That distance is not free, and the mechanism is not subtle once it is named: a robbery takes the
seat for the length of its trip, and every rider standing on a kerb while it runs is spending a
clock that was budgeted without it. The longer the getaway, the more of other people's clocks it
eats — and nothing about the robber's own clock touches that, because the robber's clock is not the
one running out. 30 paired runs per cell through `tools/autoplay.mjs`:

| | perfect player (1.5s) | slower player (4s) |
|---|---|---|
| no robbery | 13.9 fares · $339 | 11.2 fares · $264 |
| **across town, with the calm gate** | **12.4 fares · $309** | **8.6 fares · $211** |
| across town, no gate at all | 9.8 fares · $239 | 8.4 fares · $206 |

Re-measured when the drop-off went to the far corner and the clock was loosened (30 paired runs,
same harness): **11.9 fares · $287** at 1.5s against 11.0 · $251 before, and **10.5 · $256** at 4s
against 11.2 · $265. The fast player comes out ahead — the loose clock means the bonus lands — and
the slower one pays about another two thirds of a fare, because a longer getaway eats more of the
kerb's clocks and nothing about the robber's own clock helps with that. Eleven robberies per
thirty runs in each cell, so read these as a direction rather than a digit.

The bottom row is what [the calm gate](#the-gate-that-makes-it-fair) is buying: without it a long
getaway is the difference between a 14-fare run and a 10-fare one. With it, a fast player pays about
a fare and a half for the event.

**The slower player pays more, and that is the honest read on this.** At a 4s reaction the cost is
2.6 fares — the p10 drops from 6 to 1, which is runs ending early rather than everyone landing a
little shorter. A player who is already behind cannot absorb a sixty-second hijack they did not ask
for, and the gate only checks the board at the moment the event *starts*.

Two levers if that is ever judged too steep, and they are the two constants in this feature that
were measured rather than chosen. `ROBBER_DROPOFF_SPREAD` is the distance — capped at four blocks
from the bank, the same sweep reads 12.6 / $314 and 11.4 / $276, which is about a fare cheaper at
either speed and a materially shorter event. And `CALM_LEVEL` is the frequency, but only in one
direction: tightened to the top step it fires **twice in thirty runs**, which is not a rarer event,
it is no event. Everything else was measured and does nothing — see the cooldown.

### What it costs, as shipped

The whole event, measured end to end through `tools/autoplay.mjs` over 30 paired runs per cell —
same cities, same situations, the robbery layer the only difference:

| | perfect player (1.5s) | slower player (4s) |
|---|---|---|
| no robbery | 13.9 fares · $339 | 11.2 fares · $264 |
| across town, no chase | 12.4 fares · $309 | 8.6 fares · $211 |
| **shipped, with the chase** | **10.9 fares · $268** | **9.6 fares · $235** |

The event costs a fast player three fares of survival and a slower one about one and a half. That is
a real price and it is a deliberate one: two rounds of "make it more dramatic" bought a cross-town
getaway and four cars hunting you, and both are paid for out of the same clock.

**One large caveat on those numbers.** `tools/autoplay.mjs`'s perfect player **never uses Loco
Mode** — it drives everywhere at cruise. So the harness measures the chase purely as extra traffic
in the way, and cannot measure the thing the chase is actually for: a player on the gas outruns
cop cars, and the decision the event poses is whether to spend the tank doing it. The real event is
a risk/reward the soak has no way to play. Treat these as the cost to somebody who ignores the
mechanic.

One thing to know when reading `npm run check`: the suite's `fares` line runs the soak over **nine**
seeds, which is a small enough sample that the first nine happen to be unlucky here — it reads a
median of 6 against 10 before. The 30-run paired numbers above are the ones to believe, and the gate
is a band (3–20) rather than the number itself, for exactly this reason.

### The trigger

**By default the trigger is the bank rider's arrival** with the coin on tails, and `swapReady` asks
the gates below at that moment (`eligible` in game/robbery.js). Under `?bankfare=classic` it is the
drive-past: `TRIGGER_RANGE`, 12 world units from the bank's door, is how close the empty taxi has to
pass — see [history](gameplay-history.md#the-trigger) for the arithmetic behind the number.

The gates, and each is there for its own reason:

- **An empty cab.** A robbery takes the seat, so there has to be one. A player mid-delivery has a
  clock running that this event would spend on somebody else's trip.
- **Nobody on the kerb is already in trouble** — every waiting rider's crystal still on one of its
  top two steps. This is [the gate that makes the event fair](#the-gate-that-makes-it-fair), and the
  only one that was measured rather than argued.
- **`MIN_DELIVERED` = 2.** `VIP_MIN_DELIVERED` is 1, on the grounds that a purple diamond needs
  something to be distinguished *from*. This is higher for a different reason: a robbery takes the
  wheel, and an event that overrides the loop is only legible to somebody who has one.
- **No VIP on the board.** The one interaction that would be unfair rather than merely busy: a VIP's
  clock is budgeted to be served *next*, so a robber taking the seat for a cross-town getaway does
  not make a VIP harder, it makes it arithmetically impossible. Nothing breaks — missing one is only
  the bonus — but it would be the game quietly cancelling a fare it had just offered.
- **A cooldown**, from the **end** of the last event rather than its start, so two can never run into
  each other however short the getaway was. Longer than `VIP_COOLDOWN` because this event cannot be
  walked past.
- **A free slot on the fare board.** The figure, the pins and the crystal come out of the same pool
  every rider uses. A full board refuses, and nothing is spent when it does — the cooldown has not
  been reset, so the next chance tries again.
- **No patrol chase already running** (`busy`), and a taxi that is neither wrecked nor staged in a
  cut scene.

### The police

`enterPolice(n, near)` in `sim/traffic.js` brings `POLICE_FLEET` (4) cop cars onto the map from off
screen, as near the bank as the camera allows, in the police two-tone (light-blue `policeBody`,
white roof and doors) with a light bar on the roof (`?getaway=classic`: each checkpoint calls in one more, up
to `POLICE_REINFORCEMENTS`). They are real vehicles at the tail of the ambient pool, and they leave the
same way — see [cop cars in ambient traffic](traffic.md#cop-cars-in-ambient-traffic). History (the
repaint this replaced): [the police](gameplay-history.md#the-police).

**Four cars, flat, not on the difficulty ramp.** The event already tightens with the run — a robber's
clock is budgeted off `difficulty.pace`, so the same getaway is a harder drive on delivery forty than
on delivery three — and hanging a second knob off the same ramp would make the event's difficulty a
product of two curves neither of which could then be read on its own. Four is also what a five-block
city can show at once: a block is about a third of a phone's frame at play zoom, so four cars spread
around the taxi puts one or two in shot without the road reading as a parade.

**Every one of them flashes, and the nearest two glow.** The siren comes from three places and the
split matters, because the first two alone did not read:

- **The bar**, two instanced emissive pods on the roof off the same machinery the brake and
  turn-signal pods use (`geometry/lights.js`): red over the left lens, blue over the right,
  lighting alternately six times a second, with the dark side still showing its painted lens. A
  whole-bar strobe (both pods red, then both blue) was the earlier choice and on a phone read as
  two red lights.
- **The bloom**, which carries it at distance and took a fix. `main.js` marks every lamp the sim
  owns in one loop, and marking them all `pod` gave a cop car's bar a brake light's 3.4 against the
  cruiser's 4.2 — dimmer than the police car parked beside it, for no reason on screen. The kind
  rides on the mesh now and the loop reads it.
- **The wash on the road** (`game/coplights.js`), which is the part neither of the others can do —
  two real point lights, parked on the nearest two cop cars and re-picked every frame. See
  [cop cars' sirens](rendering.md#cop-cars-sirens--geometrylightsjs-gamecoplightsjs) for why it is
  two lights against four cars, and what `?safe` drops.

The rate is `sirenOn()`, shared with [the patrol cruiser](traffic.md#the-patrol-cruiser) and
[the off-screen wash](rendering.md#off-screen-police-warning), so a city with both in it strobes on
one clock.

### The chase

The one thing the original brief ruled out, and now the point of the event. It is **two lines of
behaviour**: `car.chase` lifts that cop's cruise ceiling and its cornering, and `car.route` is a
plain route to a junction on the taxi's own route, three to five ahead of it — after which
[the one routing branch](traffic.md#the-one-routing-branch) does the rest. A chasing cop *is* a
routed car, the same thing the player's own taxi is.

**Half cut you off, half come after you, and all of them get recycled.** A cop's mean speed over a
getaway is 9 against a boosting taxi's 27, because it is cornering and queueing where the taxi is
flat out; sent to where the taxi *is*, it is aimed at a point already a second old and loses ground
every frame. Tuning could not save it — scattering the traffic in front of it, doubling its
cornering speed and (as an experiment) turning every light in the city green for it lifted its mean
speed from 6.8 to 13.6 and moved its distance to the taxi by nothing at all.

Two answers, and the event needs both. Two of the four are sent three or five junctions down the
**route the player drew**, which is a race a slower car can actually win: it only has to beat the
taxi to one junction, and the taxi has announced which ones those are. The other two are sent
straight at the taxi, and when one of them falls out of the picture it is taken off the map and
another comes in **behind you on the straight you are already driving**. That is what a pursuit
looks like from the driver's seat, and it is the half a cut-off cannot supply — see
[the chase](traffic.md#they-are-recycled-because-a-slower-car-cannot-stay-in-the-picture). Measured
over 40 seeds, a cop is in frame for 89% of a getaway, two at a time.

A cop cruises at **20.4** against a boosting taxi's 22.1 and the traffic's 8.5. That gap is the
mode — the gas pedal outruns them in a straight line and lifting off does not — so Loco Mode becomes the
answer to the event and [the wreck](traffic.md#the-wreck) is what makes it a gamble. What Loco Mode
cannot outrun is the cop already sitting in the junction it is about to take. And they strobe at the
**hunting rate** while chasing — eleven changes a second against six: a cop cruising past on its own
business and one that has turned to come after you are otherwise the same blue car.

**Every licence they have is fenced**, which is what makes this safe rather than merely loud.
`sim/collisions.js` only ever tests the taxi, so a cop let through a light, stopped in the wrong
place or out in the wrong lane would drive *through* another car rather than into it. The red on a
provably empty junction, the roadblock and the overtake are each gated on every overlap that was
measured on the way to them, and the probe holds the whole chase to zero signal violations.

**A cop catching you is not nothing.** The robbery's own cops never arrest anybody; what they do is
get in the way — across the junction ahead, or braking in your lane having just gone round you.
Ramming one on the gas is [the wreck](traffic.md#the-wreck) outright (#466; under `?cop=classic` it
is a [bump](traffic.md#bumps-and-hit-points) that costs hit points).

**And [the patrol cruiser](traffic.md#the-patrol-cruiser) does not come after you during one** — it
drives off when a robbery starts. Its rule — boost within a block of it and it gives chase — rests
entirely on there being *one* police car on the street and it being obvious which. A robbery puts
four more on the street in the same paint under the same flashing bar, and pays a bonus on the
clock that boosting is the way to earn, so at a glance there would be no telling which of the five
blue cars is the one that minds. The honest cost is that Loco Mode has no downside but the wreck
for the length of a getaway; the chase is what pays that back, and it drives cop cars into the road
*ahead* of the taxi rather than trailing it. History: [the chase](gameplay-history.md#the-chase).

**And a boosting getaway throws cash out of the back.** `game/cashtrail.js` — banknotes fluttering out
behind the taxi, with the odd wrapped bundle among them, for as long as the gas pedal is held with a robber aboard. It is the one part of the event
that pays the player back *while* the risk is being taken: the bonus is real and the player does not
see a penny of it until the drop-off resolves, and everything in between is a tight clock and four
more cars to hit. The gate is the robbery rather than the boost, because money off the back of any
boosting taxi is a fun effect with nothing behind it — and it is one condition, so widening it is one
word. See [the cash trail](rendering.md#the-getaways-cash-trail--gamecashtrailjs).

### They box you in

Since the taxi has [hit points](traffic.md#bumps-and-hit-points), the police try to stop it rather
than only converge on it. Two moves, both ordinary traffic behaviour pointed at the taxi (mechanics
in [the box-in](traffic.md#the-box-in-roadblocks-the-overtake-and-the-brake-check)):

- **Roadblocks.** A cop crossing a junction a block or two up your route skids to a stop at 45°
  *across the middle of your road* and holds it for up to four seconds, or until you have got past it. One at a
  time, eight seconds apart. The overtake combo thrown short of one swerves round it, squeezing past by
  the kerb ([the swerve](traffic.md#swerving-round-a-car-stood-in-the-junction)), unless a second
  cop is holding the other half.
- **The overtake and the brake check.** A cop that catches you from behind goes round you in the
  oncoming lane, cuts in and slews across the road for 2.5 seconds, with the rest of the chase
  arriving behind you. A cop that is already ahead of you on your road skips the overtake and does
  the same — it does not drive on away from you. Angled across both lanes, it cannot be gone round
  on the gas.

Each poses the same three-way choice, and all three are things the game already had. **Wait** — it
costs the robber's clock, and with it the bonus. **Route round** — redraw the route and the
roadblock is let go. **Ram it** — on the gas that is the wreck (`lethalPolice`, #466; under
`?cop=classic` the cop is a bump that costs 12–60 hit points by closing speed). The fairness lives
in the choice being real: every roadblock is let go when the taxi routes round it or waits it out,
so ramming is never the only way past.

### The drop-off: the arrest and the tail

`game/arrest.js`, `robbery.js` (`stop`, `handOff`), `patrol.js` (`pursueNearest`). The getaway
ends in two scenes at once.

**The robber stays on the corner with their hands up, and the police screech up in a fan pointed at
them.** The robber climbs out the way any rider does and stops on the kerb instead of fading
(`beginExit`'s `hold` in `game/fares.js` hands back the figure; `surrender` in
`geometry/person.js` is the pose). The cops near enough — up to three, and at least two, calling in
the difference from off screen — are routed to the junction and held at its line; once the taxi is
clear they come into the box one at a time and handbrake into one of three slots round the robber,
5.5 off them and 40° apart, bonnet on the robber, bars going. After a three-second standoff the
robber walks to the nearest car and gets in the back, and the cars pull out one by one — the one
with the robber first — and are handed back to traffic, bars off, to drive away the way a
[stood-down](traffic.md#standing-down) cop does. A car nobody can see is simply
retired instead — "nobody can see" asked of the camera, not of the taxi, because a player who pans
over to watch the arrest is exactly who would otherwise see the police blink out (the first build
did that, on the frame the robber was taken in).

The fan sits in the box on the robber's side of it — a kerb corner has road on only a quarter of
the directions out from it — and fills from the slot furthest from each car first, because the cops
mostly come down the same arm and the slot nearest its mouth is parked right across it. A slot that
faces back the way a car came is reached by sliding the body round over the last stretch of the run
(`slideIn`), not by a lap of road the box does not have. Every run in and every pull-out is sampled
before it is driven — four corners on the road, the centre clear of every other car — and a car
without a clear one waits. (It used to be a ring of circling cops; see
[history](gameplay-history.md#the-drop-off-the-arrest-and-the-tail).)

The fanned cars are **driven by hand**: nothing in the traffic model parks a car across a junction
pointed at the pavement, so they are taken out of traffic the way the opening vignette takes the taxi into its garage (`stageCar`),
and put back with `releaseCar`. Everything traffic would have done for them is the module's job —
see its header and [traffic.md](traffic.md#the-arrest-a-junction-closed-to-traffic). A scene that
cannot happen (no cop gets there within 14s, nowhere to pull up) lets the robber walk off.

**Between Arcade's timed shifts nobody comes after the taxi.** The drop-off is the end of the event, and the next
shift starts with [no police on the road](#between-shifts). The rest of this section is Story and `?arcade=classic`.

**The nearest cop comes after the taxi.** It is handed to the patrol (`pursueNearest`) and from then
on it *is* the patrol cruiser in a chase: strobe (and "Pull over!" under `?copchat=classic`), caught on a touch or lost two and a
half blocks out, with the patrol's catch-up. Only a cop already inside that escape range is taken —
one further out has lost the taxi by the patrol's own rule. A touch in the first 1.5s does not
count (`HANDOFF_GRACE`), because the box-in can have a cop on the taxi's bumper on the very frame
the robber gets out.

**The drop-off fills the tank**, where an ordinary delivery pours a third. The patrol's own table
(game/patrol.js) is why: a third of a tank is five seconds of boost, which loses the cop 8 times in
16; none is caught 15 in 16; a full tank gets away 14 in 16.

### The police helicopter

`game/policeheli.js`, the `police` livery in `geometry/helicopter.js`, `heliTarget` in `main.js`.
Once the alarm is up (`?getaway=classic`: from the first checkpoint) a police helicopter flies in from the far side of the
city and holds station behind the cab and a little toward the camera, with its searchlight on it,
until the drop-off, or over the junction the police last saw the cab at while they have
[lost it](#losing-the-police). At the drop-off it moves over the robber on the corner for the standoff, follows the car
the robber is put in for a few seconds as it pulls away, and leaves the island.

It is **cinematic only**. Nothing in the robbery, the arrest or the patrol reads it, and it cannot
catch, find or block the taxi. The rooftop chopper (`game/chopper.js`) holds off starting a visit
while it is up, because both fly at `CRUISE_ALT`, the one height that clears every tower.

The light is faked rather than a `SpotLight`, which would add a light to every lit program and
shine through towers with no shadow map behind it: an additive cone from the lamp under the nose, an
additive pool where it lands, and a normally blended dark ring round the pool. The ring carries the
daytime read; an additive pool on a sunlit street is too faint to see on its own. The strengths ease
between day and night off the sun's power. The light is deliberately soft: the pool is brightest in
the middle and fades the whole way out to 1.3 of its nominal radius with no rim, and the ring starts
outside the pool's half-brightness and eases in and out, so it darkens the street round the light
rather than outlining it (`LOOKS` in `game/policeheli.js`;
[the first, harder light](gameplay-history.md#the-police-helicopters-first-searchlight)). The rotor sound is synthesised in `game/sfx.js`
(`makeRotor`) because the designer's set has no recording of one.

The machine is painted in the cruisers' own two colours turned round: `policeCab` white all over
with one broad `policeBody` stripe down the cabin, the boom and the fin cap. In place of the rooftop
chopper's single red beacon it carries a red lamp and a blue one on the stabiliser tips that
double-flash in turn (`TAIL_FLASHES`), and both are in the bloom at the cruiser bar's `siren`
intensity.

## The street race

`src/game/race.js`, `src/geometry/raceflag.js`, `sim/traffic.js` (`car.racer`), `tools/race.mjs`.
`?race=classic` turns it off; `?race=soon` brings the racer in a few seconds in, and back soon after.

**A violet street racer turns up after a random 2nd to 4th drop-off** (`DROPS_BETWEEN`) and cruises
the city as ordinary traffic until a race is run: a standing offer the player triggers when it suits
them. After a race it drives off, and comes back the same 2 to 4 drop-offs later (Tyler: "intro them
again at the same interval after a race"). Counted in deliveries rather than seconds, the next race
is earned by driving fares, so it cannot be farmed by sitting next to the racer. It has a white stripe down
its spine, a proud wing on the boot and cyan light pooling under it that pulses to the music, and
over it hangs a **"!"** on a purple [scrap of paper](#speech-bubbles), with no card (`showTag(at, { quest: true })`;
a purple disc under `?bubblepaper=classic`).
The "!" is the side-quest mark: the one an RPG hangs over an NPC with a quest to give (World of
Warcraft's yellow "!", whose "?" means *hand it in*, which is why it isn't a "?"). It is
something the player can take or leave, and it gives way to the card the moment the racer speaks. `?questmark=classic` is
typing dots instead. The "!" is up whenever the race can be taken (an
empty cab, nothing owning the run) and the player can find the car: on the car whenever it is on
screen, wherever the player has panned to, and pointing in from the screen edge only while the taxi
is within `NEAR_BLOCKS` (3) of it. The racer makes no sound of its own anywhere in the vignette:
the horn it gave on turning up, on the tap and at the start is gone (Tyler: "remove all the horn
sounds"). Out of reach and off screen, or a rider picked up,
and it goes until that changes (a block of slack on the way out of reach and two units past the
frame, so it does not flicker on either boundary). The tag itself is a tap target. Tap it once and it asks: "Wanna race?" (Tyler wanted the question only for
someone who tapped, rather than one more line on a busy screen), with two answers beside the
tail, "Yep" and "Nope". Tap "Yep" and it answers on the
spot ("You're on!"), then the screen cuts to black and opens close up on the two cars side by side, window to window ("Round the flag and back."). A
corner is marked across the island (a white waypoint ring with a chequered flag flying over it, 4-8
blocks away and never on the ring road, which is in the fog), the camera goes to look at it and
comes back, and the count starts: three, two, one, and the two cars set off together, drag-race
style. There used to be one more tap, on a "Ready?" before the count; Tyler cut it, and
`?racetap=classic` puts it back — see
[gameplay-history.md](gameplay-history.md#the-street-races-ready-tap-until-october-2026-racetapclassic).
The finish is not put down until the camera gets there: the ring grows in on
screen, and the look holds `RACE_PEEK_HOLD` (1.4s) so it can be watched arriving (Tyler: "wait till
the camera pans there and then spawn the checkpoint so you can visually see where it is").
The count runs at `COUNT_STEP` (1.25s a number; Tyler: "slow the countdown a touch") and stands in
the middle of the screen in 80px tabular figures (Tyler: "double the size of those numbers, stick
them in the very center"), a little above dead centre (`RACE_COUNT_Y`, 0.4) because the camera is
back on the taxi by then and dead centre sat each digit on the two cars. The digits stay put rather than following the taxi and shifting with
each glyph's width. "Head back!", "You won!" and "You lost!" are held on
screen for `RACE_LABEL_MS` (2.8s) rather than popping like a fare's cash (main.js).

**The race is there and back.** Each car has to come within `ARRIVE_RADIUS` of the flag's corner,
and then of `home`, one end of the street they started on (`chooseHome`). When the taxi rounds the
corner the ring and flag jump to the start line and "Head back!" pops, since a flag moving is easy
to miss on a phone; the racer's own leg is on its ghost route. First home wins. Tyler picked this
over a waypoint or a farther flag: it doubles the drive on the same markers (a one-way race was
over in ~5s on Loco Mode, there and back is ~12-15s), and the two lines cross on the way.

**The racer overtakes** (`racePass` in sim/traffic.js): catching anything under 70% of its pace
within `RACER_PASS_TRIGGER` (20), it pulls out into the oncoming lane and goes round, on the cop
pass's swing and gate (a straight junction ahead, the light open, the oncoming lane clear, never past
a car signalling left). Ordinary traffic does not pull over for it as it does for a cop, so it goes
round instead. It is rare: a racer is seldom held up, and it passed 15 times in 96 headless races.

**The racer runs on Loco Mode too:** flames out of its tailpipe (the taxi's plume,
game/locoflame.js, on a second instance) whenever it is over `RACER_FLAME_SPEED` (1.5× cruise), so
they go out as it brakes for a corner and relight down the straight.

**The racer's car is on hydraulics** (game/hydraulics.js; Tyler: "give the racer some hydraulics to
bounce their car during scenes"). Its body rides on the rams over four wheels that stay on the
road, and it works them only while it stands still in a scene: at a light while it is offering, on
the faceoff, through the look at the finish. It pumps on the bass the underglow already follows
(up, side to side, up, nose, no faster than every `PUMP_GAP`, 0.4s), or on a slow clock with the
music off. It hops its front wheels off the road at "Wanna race?", pumps on "You're on!" and on each
number of the count, and squats its tail on the green. Win, and it does `WIN_HOPS` (3) front hops
beside the taxi; lose, and it sits slammed on its rams with its nose down until it drives off. The
hop pitches the whole car about the rear axle and drops on a fall rather than easing (0.40 rad up,
down in 0.7s); the pumps are underdamped springs, so each one bounces two or three times and
settles. A lowrider's trick on a tuner's body, which a cartoon city can carry.
`?hydraulics=classic` keeps the body still.

**The finish is choreographed** (`updateFinale`, Tyler's six steps). The screen cuts to black the
frame the winner crosses the line (`WINNER_HOLD` is 0; Tyler: "as soon as the winner hits the finish
line waypoint cut to black"), behind the same wipe as the start: the winner is parked near the
front of a side street near where it finished, **facing the way they raced** (`homeDir`, the heading
the winner crossed the line on; Tyler: "make sure both cars face the same direction"), and the loser
is put a block back on the same street, rolling at `ARRIVAL_ROLL` (`chooseArrival`, by the start's
rules: clear of traffic, off the water, in sight — and with nothing crossing or queued within
`ARRIVAL_BOX_CLEAR` (12) of the corner the loser comes round, because the racer rolls in out in the
oncoming lane, which is the lane a car turning off the cross street turns into; the two used to edge
round each other in the mouth of it, and "You won!" came up with the racer stood in a crosswalk a
block short on 4 of 129 headless wins, 7 more taking 3 to 7s to arrive). The street is one lane each way, so as at the
start the racer is the one in the oncoming lane: on the cop pass's offset (`racePass`), held out
there by `parkedOut` until the money has moved, whichever of them won. The winner stands at least
`ARRIVAL_CLEAR` (7.5) up its lane, past what the junction's box check keeps clear of a landing
(6.8): mid-block held the loser at the junction behind, 18 units short, in every race measured.
The camera opens on the loser at `RACE_WATCH_ZOOM` (30) and follows it up the block until it skids
to a stop level with the winner: on the hard brake from the point `stopDistance` says lands it
level, with a squeal and rubber off its back wheels (over 96 headless races, within a unit along and
12° of heading). Only then the word ("You won!" / "You lost!"), and `RESULT_HOLD` (2.2s) later the
money pops in the middle of the
screen and flies away — up into the cash counter for a win, out to the racer's car for a loss —
and once it has landed the camera eases back out to the zoom the player had. The racer comes in at
`ARRIVAL_CHASE` (0.4) rather than race pace: at 21.7 it reached the block too fast to stop on it.
A taxi steered off mid-drive-in, or a loser not in by `DRIVE_IN_MAX` (8s), goes straight to the
word. The rival then drives off and dissolves, due back 2 to 4 drop-offs later; one turned down or
called off leaves it in town instead, resting `REST_TIME` (20s) before it offers again.

**It is taken on, never imposed.** Losing costs cash, and the robbery's rule is that an imposed
event cannot cost the run ([it is imposed](#it-is-imposed-so-it-cannot-cost-the-run)), so the race
is a tap like every other choice in the game. Ignoring it is free: the racer just keeps driving.

- **Tappable whenever the "!" is up**, on the car (a screen-plane quad, `HIT_W` × `HIT_H`) or on
  the tag. Only something that owns the run outright takes it away (`interrupted`: a getaway, a
  chase, the run ending); a tutorial tip or a burger run does not.
- **Empty cab only.** With a rider aboard the offer is down. A tap while the taxi is on its way to
  a rider drops that errand.
- **The board steps aside from the tap to the line**, exactly as for a getaway: riders hidden,
  their clocks held, no spawns, the courier's pads off the map (`setHold` in game/fares.js, read by
  `concealed`).
- **"Yep" or "Nope", and nothing else; yes is final.** Once it has asked, two reply bubbles pop in
  as its line finishes typing (Tyler: "pop up 2 chat bubbles below it that's like a yep and a nope.
  And that becomes the only thing that you can tap"): scraps of paper in a row beside the question's tail, Yep on green
  and Nope on cream, "Nope" 260ms behind. Tyler set them apart by hand on the canvas (2026-12-28: "just gave these a
  little room / easier to tap on mobile"): 16px on the board, `gap: 24px` here because these ends are torn rougher, and each
  takes a tap 8px past its edge. They sit over the HUD while they are up, or a pedal would take the tap
  ([the stacked bubbles](gameplay-history.md#speech-bubbles) before). While they are up the card, the racer and the map take no taps, and the world freezes the
  way it does under the bank robber's line (Tyler: "We could just freeze frame and have you tap the
  bubbles"): nothing updates, the frame is still drawn, and only the card ticks. The taxi may be
  driving when the racer is tapped, and left running it would carry on into whatever is ahead, with
  every rider's clock running, for as long as the player takes to read two words. "Nope" turns it
  down ("Next time, then.", `decline`); the racer stays and offers again after `REST_TIME`. The answers are a general
  thing (`replies` on `show` in game/speech.js). It used to be that a second tap on the racer or
  its card said yes and a tap anywhere else said no — see
  [gameplay-history.md](gameplay-history.md#the-street-races-answer-by-tap-until-november-2026-raceaskclassic).
  From the "Yep" to the green
  (`locked`) taps on the map are ignored and the taxi stays on the line: there is no backing out
  (Tyler: "Dont allow declining after you've tapped on 'wanna race'"). Taps on the pedals are not
  map taps and decline nothing.
- **The tank is filled to the top for the race**, flown in on the "3" the way the getaway's is
  (Tyler: "fully top up the player's loco meter so it's 100% so they can at least have a fighting
  chance"), and made good at the green if the flight has not landed. The race is decided by Loco
  Mode, and a player who accepted on an empty pill would lose before the flag dropped. It costs
  the race some of its edge: the bench's full-tank row won 92-100% of races where a third of a
  tank won 58-71%. `?racetank=classic` tops up to a third (`TANK_FLOOR`) at the green instead.
- **The rocket start is an Easter egg** (Tyler: "if you hold boost when the #2 is shown during the
  countdown give the player a boost equivalent to drift level 1 when the race begins ala Mario
  Kart"). A Loco press that comes down while the "2" is up (`ROCKET_COUNT`) and is still down at the
  green launches the taxi on the drift's tier-1 kick and carry (`launchKick` in sim/traffic.js,
  30.9 u/s for 0.6s), with the drift kick's bark of fire, shake and whoosh and no word on screen
  (Tyler cut the "Rocket start!" label). It pays no combo and no fuel. Only a fresh press counts: a
  press on the "1", or a press on the "2" let go before the green, gets a plain start.
  In Joystick mode the same kick goes on the free car (`launch` in main.js). `?rocketstart=classic` turns it off.
- **Too early fishtails** (Tyler: "if player hold loco too soon, at 3 and not 2, do a little fish
  tail then go (ala Mario kart)"). A press that comes down on the "3" (`EARLY_COUNT`), or a thumb
  already on the pill when the count starts, still held at the green: the tail steps out one way and
  back across the other about the nose, twice and dying away, over `FISHTAIL_TIME` (0.9s), with the
  speed held to a crawl that opens back up across it (`launchFishtail` in sim/traffic.js), plus a
  squeal and a patch of rubber. That hold on the speed is the whole penalty: measured headless, 3 to
  6 units behind a press on the "1" two seconds after the green (28.0 and 30.8 against 34.1), about
  a fifth of a second; Mario Kart's stall is longer, and this stays mild because nothing tells
  the player the timing exists. It used to be no penalty at all — see
  [gameplay-history.md](gameplay-history.md#the-street-races-early-loco-press-until-october-2026-racefishtailclassic).
  `?racefishtail=classic` puts that back.
- **Holding Loco through the count is a burnout** (Tyler: "have the taxi doing a braked burnout
  (wheels spinning, smoke, fire tailpipes etc."). The taxi is held on `parked`, so the pill only
  lights the tailpipe plume; `raceBurnout` in main.js adds what a car standing still cannot make off
  distance travelled: white smoke boiling off both rear tyres, rubber building up under them, a
  squeal every 1.1s, and the body squatted nose-up and shivering on its springs (`joltPitch`/
  `joltRoll`, the flatbed's pothole fields). The rear wheels are merged into the shell
  (geometry/taxi.js) and cannot turn on their own, so the smoke and the shake do the spinning.
  `?raceburnout=classic` keeps the still car with only the plume.
- **The turnaround is the ring alone.** The chequered flag flies only over the finish line, going up
  when the taxi rounds the turnaround and the ring jumps home (Tyler: "midpoint: don't show the
  finish flag, just the white circle"). `?raceflag=classic` flies it over both.
- **Stakes are lopsided on purpose** (`WIN_PAY` $40, `LOSE_COST` $25, against a $20 median fare).
  Declining is free, so an even bet is one a sensible player never takes. A loss goes through
  `charge`, so an empty till pays what it has.
- The depot and the drive-through refuse the taxi from the tap to the line, and tips wait. The
  patrol is untouched: boost past the cruiser mid-race and it comes after you as it always does.

**The dress is three meshes over the ordinary car body** (`createRivalMesh`): a wing on struts with
end plates, standing proud of the boot so its silhouette reads at play zoom; a raked windscreen,
the ordinary car's cabin sheared so its top edge sits `SCREEN_RAKE` (0.36) behind its foot, which
reads as a low fast car rather than a van; a white stripe laid on the bonnet, roof and boot as its
own mesh (the roof strip stops short by the same rake), since the paint is a multiply over a
white-baked body;
and an additive underglow, an unlit quad ring whose vertex alpha runs from 1 under the sills to 0
`GLOW_REACH` (0.65) out. Its triangles are wound to face the sky and the probe asserts it, because an
unlit triangle wound the other way does not draw at all.

**The underglow pulses to the music.** `sfx.bass()` reads the low end (under 150 Hz) off the Music
bus, after its fader, and `pulseStep` flares the glow when the bass jumps `KICK_RISE` over its own
running average, falling back over `KICK_FALL`. A flare takes the opacity from `GLOW_REST` (20%) to
full, swells the pad by `GLOW_SWELL` (40%) and runs the colour hot by `GLOW_HOT`; opacity alone,
65% to full, was too little to see on a phone. Against its own average, so a quiet song pulses as
well as a loud one; with no music at all (muted, or between songs) it holds at `GLOW_IDLE`. Tuned
offline on the four in-game songs to about one flare a beat (see the constants). The pad itself
is a superellipse with a straight 0.65-unit ramp out: the first rectangle's corners read as hard
diagonals, and a wider pad eased through four rings read as blurry.

**The racer's route shows while the race runs.** A second route band, in the racer's violet at
`RIVAL_LINE_OPACITY` (0.22, against the taxi's 0.38), draws the way it is driving to the flag, so the
player can see which streets it has picked and race a different line.

### The rival is a car in traffic

A guest (`enterGuest`), the fire engine's arrangement: routed to the finish by the same router as
the taxi, queueing, bumpable. Every lane of the taxi's best route costs it `SHARE_COST` (2.5) times
as much, so it takes its own line where the city has one: on one shared route the drag off the start
decided every race, because the car behind had no way past (a quarter tank of Loco won 96%). What
makes it a racer is `car.chase = RIVAL_CHASE` (a cop's kit, tuned in `tools/race.mjs` so a player on
the 1/3 floor tank wins 58%; a full tank won all 24) and `car.racer`, which lets it roll an all-way stop and hold the junction it is driving
into, the way the boosting taxi's priority hold and a chasing patrol's siren hold do. Without the
last two it stopped dead at every junction and lost all 32 races measured against Loco Mode,
whatever its speed.

**No rubber band.** A rival that visibly eased off when ahead or found speed from nowhere when
behind takes the win away along with the loss. It drives one way all race; what the player has over
it is Loco Mode and a route of their own (the street tap bends the race route like any other).

Measured with `node tools/race.mjs 24`, a bot holding Loco Mode from the green until the tank is
dry: 1/4 tank, the 1/3 floor and a full tank each win 58% (the same 14 of 24 races), and never
touching the pill wins none. The bot never misses a turn or brushes a car, so a
person wins less often; about even is the aim, and the lopsided stakes pay for it.

### The start is a cut

Half a second after the tap (`RACE_CUT_DELAY`, long enough for "You're on!" to be read) main.js
runs the wipe (game/wipe.js, the vignette skip's cut to black), and under the black `stage` puts both cars on the nearest stretch of street with room for them:
mid-block, short of both hold lines, not over the river, not behind a building, never on the ring
road, a side street where there is one (the L train's deck stands over the north-south arterial),
and nothing else within `START_CLEAR` of either car. Both go through `stageCar`/`releaseCar`, the
opening vignette's handover, so neither carries a weave or a drift across the cut.

**They face the same way, and the racer starts on the wrong side of the road.** The streets have
one lane each way, so "beside you, facing the same way" is the oncoming lane. To the traffic model
the racer is on the taxi's own lane at the taxi's own arc length, held (`roadblock = Infinity`, the
fire engine's stop) with the cop overtake's offset already full (`dragStart` in sim/traffic.js). Off
the line it is the cop's pass with the trigger taken away: it cuts in once it is `PASS_CLEAR` ahead
and drops in behind once the taxi is a body length clear, so the drag to the first corner decides
who gets the lane. Only the taxi's own lane counts: once the two are on different lanes it swings
in wherever it is, keeping its swing through a corner, so a left out of the wrong side cuts the
apex. A right would cross the taxi's nose, so it is never planned off the line (`planRacer`); if
it is the only way, the racer waits for a *moving* taxi to go by, and goes past a stopped one.
Anything coming the other way brakes for it, as it does for a cop. The first cut braked for every
corner and read the drag off the two cars' headings, and a block is too short for that: the racer
sat on the line until the taxi drove by, and when it never did (Tyler: "racer never left") it sat
there through the end of the race and after.

- **The black opens on the faceoff**: the camera cut to the pair at `RACE_SHOT_ZOOM` (22, against
  play's 52) for `FACEOFF` (2.6s, long enough to read "Round the flag and back."), then the zoom walks back out while the camera goes to look at
  the finish. `parked` holds the taxi through all of it and outranks Loco Mode, so a thumb on the
  pill cannot jump the start. Both lanes are shut to newcomers (`setClosedLanes(…, 'race')`) and
  both cars carry `holdsLine`, so an oncoming left does not wait on a car that is not coming
  (`leftYieldBlocked`).
- **The finish is picked as they are put down**: of the furthest corners that qualify, one at
  random, by the router's own estimate of the drive (`estimateSeconds`), which can see the river's
  bridges and blocks cannot.
- **The camera shows the finish before the count** — the rider-finder chip's peek (`peekAt`), out to
  the flag and home to the taxi — and the count starts when it lands (`countIn`). A swipe mid-pan
  drops the peek, so the race counts in on its own after `REVEAL_MAX` (6s).

Two builds drove to the start instead, and both read as waiting: first the taxi queueing *behind*
the parked rival (Tyler: "pulling around behind them is strange"), then the rival driving round the
block to stop beside a pulled-up taxi, a median of 5s of nothing between the tap and the race and
up to 13.

## The package courier

`src/game/parcels.js`. A brown parcel sits on a kerb corner on a cyan rounded-square pad. Drive
near it and the taxi picks it up — **while carrying a passenger, if it is carrying one** — and the
pad it is going to lights up somewhere else on the map. Drive near that and it pays out in cash.
One on the board (`MAX_PARCELS`), one aboard at a time, and nothing about it can end a run.

### With a rider aboard, a package is a detour. With the seat empty, a destination

**The rule is about the seat.** While somebody is riding, their clock is the one being spent, so
there is no way to dispatch the taxi at a package. The only way to collect or deliver one is to
make the taxi's route **pass through its junction**, on the way to wherever it was already going.
By default that is a **tap on the box**, which bends the route through it (below); a
[tap on a street](#tap-a-street-to-send-the-route-down-it) can do the same by hand, and under
`?drag=on` so can [dragging the band](#dragging-the-route). A route that already passes the pad
collects it for nothing.

A package puts something worth having on a road the route does not currently take, so *which way*
becomes worth asking with the streets clear, and the cost is paid in exactly the right currency: the
seconds the detour takes come out of the clock of whichever rider is in the back seat.

So it is the first decision on the board that spends *another job's* clock. Every other gesture in
this game answers "which rider?". This one answers "is the bonus worth the seconds?".

#### Two gestures ask for the same bend

**Tap the box** — or, under `?drag=on`, **drag the band** through the pad. With a rider aboard both
plan the identical route — origin → box → destination, `findRouteVia`. `divertToParcel` in
`main.js` is the tap's whole implementation, and the thing the detour does *not* do is route the
taxi at the package: the destination, the fare, and which clock is paying are all untouched.

The tap removes the **aiming**, not the decision. A drag asks the player to work out which junction
bends the band through a box that may be half a city from the paint, and then to hold a finger on
the route of a car that is still driving while they do it. On a phone that is a two-handed job in
service of a single yes-or-no. The tap says *include this* and lets the router find the bend. With
the drag off by default, the tap is how a package is taken.

##### The one thing the tap does not share is the cap

`TAP_MAX_DETOUR` is **uncapped**, and it is the one place the two gestures deliberately part company.

The drag's [`MAX_VIA_DETOUR`](#dragging-the-route) would refuse the same bend, and a refused tap
looks like *"tapping the box did not alter the route"*. History:
[the cap](gameplay-history.md#the-package-courier).

The two caps are not doing the same job. **The drag's cap catches a finger that slipped.** A finger
on the band is by construction near the route, so the cap almost never binds — the worst waypoint on
the whole map costs 2 extra legs on a corner-to-corner run. **A tap names one corner anywhere on the
map and is never sloppy.** Measured over 8 seeds and 649 distinct tap opportunities in real runs, the
extra legs a tapped diversion costs:

| min | p25 | median | p75 | p90 | max |
|---|---|---|---|---|---|
| 0 | 4 | **6** | 10 | 12 | 20 |

The median tap costs exactly the cap. So at 6 it refused **41% of every tap in the game**, silently,
on the gesture whose entire promise is that the route bends to include the box. And no value fixes
it: 8 refuses 26%, 10 refuses 11%, and by 16 it refuses 0.6% and exists only to surprise people.
Either it caps meaningfully or it does not exist.

What makes uncapping safe is that nothing about a tap is hidden. The band redraws through the box on
the same frame, before a wheel has turned, so the cost is visible at the moment of the decision — and
the undo is a tap on the rider, which re-plans direct. It is also the only setting consistent with
the rule below it: a diversion already may cost the rider in the back their fare, so refusing a
seven-leg one while taking a six-leg one was never protecting anybody.

`tools/probe.mjs` asserts both halves — that a tapped diversion is always routable, and that the
drag's cap would still refuse a real share of them, because the day it wouldn't is the day this
constant should be deleted rather than kept in step.

What all this trades away is worth stating plainly, because it was the original argument for the box
having no hit box at all: **the drag was the price of a package**, and skill at aiming it was part of
what a box was worth. A tap makes the collection free and leaves only the routing cost — which,
uncapped, is now the *whole* of what a box costs, paid out of the clock of whoever is in the back.
That is the trade this layer exists to offer, made explicit rather than rationed by a cap. Whether it
still plays as a temptation is the open question; the number to turn if it does not is
`PARCEL_PAY_FACTOR`, not `MAX_PARCELS`.

Two things the tap deliberately does not do:

- **It does not persist.** The waypoint is spent the moment it is planned. The next thing that
  re-plans — a pickup [dispatching itself](#the-drop-off-dispatches-itself), a tap on another rider
  — drops it, and the player taps the box again if they still want it. Re-applying it every frame
  is the one shape this must not take: `routeConsumed` is cleared on every re-plan, so a standing
  diversion means the turn the car has already committed to never retires from the route and the
  taxi sits re-deciding the same junction. Measured, in `tools/probe.mjs`: $34 earned in seven
  simulated minutes and nothing delivered.
- **It does not check the clock.** The detour is taken exactly as asked, even when it costs the
  rider in the back their fare. That is the trade this layer exists to offer, and it is the player's
  to make — the same one the drag has always let them make. With no cap either, this is the whole of
  what a box costs, which is why it has to be visible on the frame of the tap rather than felt three
  junctions later.

#### The empty-seat tap is a dispatch

With nobody in the back there is no committed clock the drive has to be a detour *from*, so the box
is allowed to be the destination: the tap routes the taxi straight at it, and the band repaints in the
courier's own cyan — [the band wears the clock it is spending](#the-route-band-wears-it-too), and a
package has none to report, so the hue says "errand" and nothing else. The dispatch replaces
whatever the taxi was driving at, including a waiting rider the player had tapped: the same
retarget rule every fare tap already follows, applied to one more kind of target, with the waiting
rider's clock draining exactly as it would have. On arrival the drive retires itself the way a
fare's legs do — route and target cleared, taxi back to cruising — and the drop-off pad that lights
up is itself tappable, so an empty-seat courier run is two taps end to end.

This is not an exception to the rule above; it is what the rule reduces to when the seat it
protects is empty. It also subsumes the old between-jobs case: with no destination at all there was
never anything to bend, and the tap has always routed at the box in that beat.

#### The corner answers, and the sign is the answer

A tap on a rider is answered by [the rider](#the-tap-pops), because what the tap *means* — the taxi
has been sent — is said by a band that starts a junction away from the finger.

A tap on a box has the opposite problem. The band's answer lands exactly where the finger is: it
bends and comes through the pad, which is the most legible confirmation in the game. What it cannot
say is **no**. A refused drag is felt through the finger — the band stops following, the gesture
hits a wall — but a refused tap looks precisely like a tap that missed a shape a few pixels across,
and the player's next move is to tap it again.

So both answers are given on the corner, on [the pop's own envelope](#the-tap-pops), and they
differ only in sign:

| | what the corner does |
|---|---|
| Taken | swells (`ACK_SWELL`, +22%) — and here is where the route bends |
| Refused | flinches inward and settles (`ACK_FLINCH`, −12%) — heard, and no |

One channel, not two. No colour: hue on this board is spoken for by the clocks, and a package has
nothing to report with it. No light either — a shape that grew *and* lit would out-shout the band
redrawing itself through the same corner on the same frame. The flinch is deliberately shallower
than the swell is tall: a refusal is the quieter event, nothing has changed and nothing is about to,
and a flinch as deep as the swell reads as a second kind of yes.

It rides the marker's `postGroup` — the kerb corner, with the pad and whatever is standing on it —
because the pad's own scale is spoken for by its arrival and exit animations and the box's by the
flight. And `main.js` calls it only once the re-plan has actually been attempted, the same
discipline `markDirected` keeps, so a refused tap can never be answered as though it had landed.

**The flinch is now nearly unreachable, and that is the point.** With
[the cap gone](#the-one-thing-the-tap-does-not-share-is-the-cap) the only refusal left is a leg the
router cannot solve, which a shipped city never has. That is the right way round: the flinch was
built to make a refusal legible and it could not carry the load it was given — a −12% squash on a
~10px box is not an answer a player reads, which is exactly why the capped version was reported as
the tap doing *nothing*. A cue this quiet is a safety net for a case that should not happen, not a
substitute for the case not happening.

### What the detour actually costs

Measured in `tools/probe.mjs`, over three cities, 420s of a perfect fare player who also couriers.
The one knob is how many extra legs of route the player will accept to reach a pad:

Re-measured at one slot (seeds 71624, 4242, 90210; the two-slot numbers this table used to carry are
in the row below it):

| Detour budget | Survived | Fares | Fare cash | Boxes offered | Delivered | Courier cash |
|---|---|---|---|---|---|---|
| **1 leg** | 420s, all three | 12–16 | $252–319 | 1–2 | 0–1 | $0–26 |
| **2 legs** | 297s, 403s, 420s | 8–12 | $135–261 | 3 | 2–3 | $40–54 |
| 3 legs | indistinguishable from 2 | | | | | |
| *(2 slots, 1 leg)* | *420s, all three* | *12–14* | *$233–296* | | *1–3* | *$14–57* |

The shape of the trade is unchanged: the two-leg detours roughly double the courier income and cost
the run in the worst city, and courier cash never comes close to replacing the fare income it burns
— $54 at the very best against $100-plus forgone. Greed is punished by arithmetic rather than by a
rule, and what is worth taking is the package that is nearly on the way already, which is exactly
the decision the layer was added to create. (Past two legs the cap stops binding at all; a 5×5 grid
is full of equal-length alternatives, the same finding [the drag's own cap](#dragging-the-route)
rests on.)

The probe therefore plays at a **one-leg** budget, not at `MAX_VIA_DETOUR`'s 6. A greedy player is
supposed to die there, and a check that asserted otherwise would be asserting the layer is free.

**What the single slot cost, and it is not nothing.** A box the player declines holds the board for
the rest of the run, so at a one-leg budget the layer now goes quiet: two of the three cities offered
exactly one box, it never came within a leg of the route, and nothing else ever appeared. Delivered
counts at that budget fell from 1–3 to 0–1. That is the honest price of "one question about one
corner" — the flip side of the box not being a supply is that a *bad* box is the only box. A player
who takes the occasional two-leg detour clears the slot and sees three, which is the behaviour the
pacing assumes. If it plays too quiet, the lever is not `MAX_PARCELS`: it is giving a long-ignored
box permission to move, which needs to happen without a countdown and without anything vanishing
from under a player already driving at it.

### Two kinds of load, and one of them has an address

A courier job is carrying a **box** or a **food order** — an oversized burger with a soda cup behind
it, or the donut shop's pink donut propped against a coffee (`geometry/parcel.js`, `geometry/food.js`,
`geometry/donutorder.js`), box or food drawn per package at even odds (`FOOD_CHANCE`).
Everything about the errand is the same either way — same pad, same cyan, same gestures, same money,
same fuel, same absence of a clock — with **one** exception, and it is the reason the second kind is
worth having at all:

**A food order is collected at the shop that sells it.** Not at a corner the draw liked: a burger at
the [burger joint](#the-burger-run), a donut at the donut shop — the two places in the city that sell
food. A food draw goes to either at even odds between whichever of the two corners is usable this
frame (`FOOD_KINDS` in `game/parcels.js`), so a rider standing on one shop's corner hands its order to
the other shop rather than to a box. There is no `?classic` toggle: a donut order needs the shop, so
`?donut=classic` (no shop) is also the burger-only board.

For the burger joint The junction is the joint's own +X+Z corner, so
the pad lands on the lot itself, by the drive-through's exit — `cornerFor` puts a kerb pin on the
−X−Z side of its junction, which makes `(bi + 1, bj + 1)` the one corner of that block whose pin
stands on the joint's slab rather than across the road from it. `main.js` derives it and injects it;
`parcels.js` holds no reference to the city layout, the same one-way arrangement `reserved` keeps in
the other direction.

The drive-through has been scenery with one secret in it for a long time. This makes it an
**address** — a building whose position the player learns because jobs come out of it — and the
delivery end is still drawn from anywhere, which is what a food delivery *is*: one origin, and the
whole map to take it to.

It costs something honest, and the trade is the same one the drive-through itself already makes. A
box is an errand between two corners the draw put near the taxi's route; a food order always starts
in the same place, so how good a job it is depends on where the taxi happens to be — and in a run
that never goes near that block, the food half of the board is not for you. That is a landmark
working, not a bug in the placement.

**The donut shop's corner is its own.** The shop stands on its block's +X+Z corner lot, so the
junction just past that block's +X and +Z edges is the one whose kerb pin lands on the shop's own
pavement, in front of its door and ahead of the parked cruiser (which already stands `CORNER_CLEAR`
back from that corner for a rider). `chooseDonutSite` reads it off the block's bounds as `pickup`;
`tools/probe.mjs` asserts the pin lands inside the shop's block at its corner, and sweeps cities to
assert the corner is always one the camera can see.

**A food order that cannot be collected is served as a box.** Both shops' corners are unusable in
three ordinary ways — a rider is standing on one, the taxi is parked on it, or the city failed to place
that shop at all — and none of them is a reason for the board to sit empty. So `FOOD_CHANCE` is the
chance of *asking* for food, and what actually gets served is measured in `tools/probe.mjs` rather
than assumed to match it (43 of 80 on the probe's city). The one thing that would make the whole
feature vanish silently is a joint whose corner the camera cannot see — the
[sightline filter](#corners-the-camera-cannot-see) would drop it and the board would
serve boxes for the entire run, in a city that looks perfectly normal — so that is swept across
cities and asserted too.

**Everything else about the second kind is flavour, deliberately.** A second load is the obvious
place to hang a second *rule* — food that goes cold, an order worth more, one that has to be
delivered before the box the taxi is also carrying — and every one of those wants the thing this
layer does not have and [cannot grow](#a-package-has-no-clock-and-so-has-no-diamond): a clock. A
fixed origin is the one mechanic that costs the layer nothing it is built on. It takes no deadline,
it cannot fail, and it spends nothing but the map.

**Both kinds are common on purpose.** They pay the same and are collected the same way, so there is
no reason for the draw to favour either and every reason for both to be seen. A rare variant on a
board that shows one job every twenty to forty-five seconds is something a player meets twice in a
run and reads as a glitch — the courier layer is not a collection, and a load you have to be lucky to
see is one nobody learns is there.

How the two are drawn, and why the order had to be built into the box's envelope, is in
[rendering.md](rendering.md#the-food-order--geometryfoodjs).

### A package has no clock, and so has no diamond

The board's vocabulary is [shape says what a thing is, hue says whose clock is paying for
it](#the-drop-off-is-a-ring-and-it-wears-the-riders-clock). A pie **means** a countdown. A
package having no deadline is precisely why it must not have one — and it keeps the courier layer
from adding a second thing to read to a board that can already carry four fares. The cyan says
"courier job", full stop, which for a package is the only honest thing a colour can say.

It follows that nothing here can end a run. A parcel sits on its corner until somebody drives
through it; missing one is not a thing that can happen. It is pure upside by construction, the same
way a [VIP](#vip-pickups) is, which is what lets it stay optional without ever being a trap.

The hue is fixed and outside the [urgency scale](#urgency-is-one-scale) on exactly the argument the
VIP's purple is made on — and the *shape* is new for a reason the VIP did not need: a VIP is still a
fare, reached the way every fare is. A courier job is not, so it gets a silhouette of its own. Two
hues on one shape would ask the player to tell a package from a rider by colour at 50px; a rounded
square against a disc is read at a glance.

### The rest of it

- **One cargo slot, independent of the seat.** A second box the taxi drives past while loaded is
  left where it is — silently swapping the load would throw away a delivery already paid for in
  detour. The probe asserts the seat and the slot never touch: collecting a package does not move
  the rider's target and does not reset, pause or extend their clock.
- **Priced exactly like a rider going the same distance** — `priceFor`, stamped
  at spawn. `PARCEL_PAY_FACTOR` is the one number to turn if it plays too rich.
- **Cash and a splash of fuel.** No combo multiplier (that number means "this is what a *fare* is
  worth now") and no run-end stat row, but a delivered package does pour **a sixth of a tank** into
  Loco Mode — half what a drop-off pays (`BOOST_PARCEL_REWARD` against `BOOST_FARE_REWARD`). Both
  the payout and the fuel take the same [two-phase flight](#economy) a fare's do, because it is the
  same kind of event arriving from the same place. The half is the whole argument: an errand that
  paid nothing into the tank was the only job in the game whose reward the gas pedal ignored, and one
  that paid a fare's third would make a courier run the *cheap* way to fuel a run — six packages to
  a full tank keeps the fare the thing that fills it. With [one box on the board](#the-rest-of-it)
  that ceiling is a slow one to reach anyway: the fuel is a nudge toward a detour, never a supply.
- **One box on the board at a time** (`MAX_PARCELS`). Two pads are a *supply* — something you serve
  rather than something you notice — and two jobs' worth of cyan against a fare board that can
  already carry four discs makes the eye sort which box before it can ask whether either is worth
  the seconds. One box is one question, about one corner, which is the decision this layer exists
  to create.
- **A package is a find, not a fixture.** The gap between spawns is **drawn** per package (18–45s)
  rather than fixed, and a delivery pushes the next one further out again (`PARCEL_AFTER_DELIVERY`).
  A fixed gap makes the board a metronome — always something to detour for and nothing to notice.
  The fare board *wants* to be a steady supply, because serving it is the game; the courier board is
  the opposite. Cashing one in must not immediately produce another — that turns a find into a
  vending machine. At one slot the slot itself does most of the pacing: an uncollected box holds the
  board until somebody drives through it, and the drawn gap governs how long after a *resolution*
  the next one lands.
- **Neither board ever puts two jobs on one corner**, in either direction. The courier refuses to spawn
  on a fare's corner *and* `fares.js` refuses to spawn on a package's, through an injected `reserved`
  callback — injected rather than imported, because the fare loop has to keep working with nothing layered
  on top of it. Only the first half existed at one point, which made the rule *look* enforced while a
  package's indefinite wait guaranteed a later fare would eventually land on one. Blocks as well as
  junctions, since `cornerFor` flips its corner inward at `i === 0` and two intersections a whole block
  apart can still share a slab.
- **Never on a park.** A pad is a delivery address, and a park block has none — no door, no kerb cut,
  the box sitting among the trees — which on a [district](city.md#park-districts-close-roads) reads
  worse still,
  because a district is built *over* the road that used to reach one of its corners, so the pad stands
  beside a street the router knows is gone. Both ends are filtered, through `onParkBlock` in `fares.js`
  rather than a test written here: which block a corner pin ends up on is `cornerFor`'s −X−Z flip, and
  that flip has one owner. It is the only **hard** condition in the draw — every other one is about how
  good the errand is, and a bad draw there is a worse job; this one is not a job at all — so an unlucky
  city offers no box that frame and tries again on the next, which costs a layer with no clock nothing.
  The supply it spends is small: the leanest of 200 city seeds still leaves 24 of 36 junctions standing
  on pavement, and `tools/probe.mjs` asserts both that floor and the rule itself. The rule's check
  samples 80 fresh boards on one city rather than counting the run's own spawns — one board slot means
  a 420s run sees a handful of packages against a map that is a sixth green, so the run alone passes by
  not looking (measured: 0/2 in the run, 17/160 across the boards, with the filter deleted).
- **Packages land off the route the taxi is already driving**, at spawn. A box on a road the car was
  going to take anyway is collected for free and asks nothing. It is a spawn-time bias only — the
  next fare re-plans everything, and a package ending up on the new route is the "free money" case,
  which is fine and intended as the exception rather than the rule.
- **Not in Arcade's first four timed shifts** ([the shift plan](#the-shift-plan)): shift 5 introduces them.
- **Never before the first delivery** (`PARCEL_MIN_DELIVERED`), for a sharper version of the reason
  a VIP waits: the second tutorial beat *is* "tap that rider", and a box on the board during it
  teaches the opposite lesson — it is the one thing on the board that tapping does nothing to.
- **`?parcels=0`** clears the board to measure the fare loop alone, the way `?cars=1` clears the
  roads. The layer is off in shot mode by default, since every framing in the sweep was composed
  before packages existed; **`?parcels=1`** forces it back on, which is the only way to point a
  camera at one (`?shot=22` and `?shot=23`).
- **The taxi does not wear its load.** A parcel on the rear deck would be
  [about four pixels](#the-load-is-carried-into-the-hud) at play zoom. The load is stated in the HUD
  instead, at a size that can be read, and the car says exactly one thing about what it is carrying —
  [the roof sign](#the-taxis-roof-sign), for a rider.

### The box visibly changes hands

Nothing about a package teleports. **The box flies**: out of the world and into the HUD on pickup, and
back out of the taxi into the pad on delivery, growing and fading in. It is the same argument [the
fare's crystal](#the-fares-clock-travels) is built on — nothing is created or destroyed at a hand-off,
which is why that flight is animated rather than a teleport — applied to the one object this layer
hands over. Details in [rendering.md](rendering.md#the-parcel--geometryparceljs).

**The pickup is two moves that cross-fade**, and the join between them is faked on purpose:

1. **In the city** (`parcels.js`, sim time): the kerb box is hidden and a flying copy takes over from
   the same spot — the same pose by *construction*, since the copy stands at the corner at
   `PARCEL_PAD_LIFT` and runs the same `idle` off the same clock. It rises, swells, slides away toward
   the cargo dock (right of the gas pedal) and fades out. The direction is measured per pickup, from
   the box's screen point to the dock's resting centre (`towardCargoDock` in main.js), so a box near
   the bottom of the screen goes up and then swoops down into it. The rise eases *out* (a thing being
   picked up); the drift eases *in*, accelerating away (a thing leaving).
2. **In the HUD** (`loaddiscs.js`, wall time): near the end of that — 78% along, with the world box
   down to ~a third opacity and still moving — `'loaded'` fires carrying the point the box had reached.
   The chip grows and fades in with a **short slide out of that direction**, capped at 120px, and
   inherits the spin the world copy was still turning at.

The first cut of this handed off **pixel-exact**: same point, same apparent size, same angle, on a
single frame, with the two ends of the seam verified to land on the same pixels. It was seamless and it
read as *too fast* — an exact hand-off has no moment in it where the object is visibly travelling, so
there is nothing to follow. Two shorter moves that overlap and agree only on **direction** take longer
to say the same thing and read as one journey. Which is why what leaves `parcels.js` is a point and a
direction rather than a pose, and why the chip quotes the box's position instead of tracking it.

Two more consequences worth naming:

- **The taxi's flourish fires on the pickup**, not on an arrival at the car: the whole car takes a white
  emissive lift on the [select pop](#the-tap-pops)'s own envelope, so collecting a package reads as the
  same *kind* of acknowledgement as a tap that landed.
- **`delivered` still pays out at once.** The money is earned on arrival, and making the player wait
  out an animation for it would read as lag. The chip goes down on that frame rather than when the
  outbound box lands: the flying box *is* the load leaving, and a corner still holding one while a
  package is being set down would read as the taxi carrying a second.

And the ground marks move rather than blink. A pad **grows out of its own centre** when it arrives and
pulls back into it when it leaves — as does a fare's disc, both ends. At a rider's pickup the kerb
disc now shrinks away on the same frame the drop-off's grows in, which is one clock changing ends of a
trip; two discs switching state in one frame was two events.

### The load is carried into the HUD

`src/game/loaddiscs.js`: the package or the food, right of the stick for as long as it is aboard, and **flown there from
the corner it was standing on**. A parcel on the car's deck was about four pixels at play zoom, and the pad across town
says *where* and not *what*.

It is drawn as [the rider aboard](#what-the-taxi-is-carrying) is (Tyler, 2026-12-30: "we should render boxes and food like
our rider avatars; create consistency"): a frame in the color its drop-off wears, the same black line round the frame and
the load, the same light whatever the hour, a top that clears the frame's edge, and the same way in and out.

- **The frame is a hexagon**, as wide as the riders' disc and standing on a point: round is a person, six-sided is a
  delivery. A round bun on a round disc had no outline of its own (Tyler, 2026-12-30: "maybe we need diff frame shapes to
  make the burger and donuts standout nicely in silhouette"); he picked it from six drawn side by side.
- **A frame is one thing to drop off.** A lunch rush has five in a row ("render 5 orders here"), each coming up as its order
  flies in at the window, and the last in the row goes with each one handed over, so the rest stand still. 8px apart, and
  closer where the phone is too narrow to keep the row off the brake: they touch on a 667px one.
- **One slow turn, in step**: once round in 20 s, everything aboard facing the same way. Five burgers each turning their own
  way was noise (Tyler, 2026-12-30: "have them all animate slowly in the same direction", which he picked over standing
  still). In step they are one picture, so one small WebGL drawing (`createLoadDrawer`, from the real mesh) 30 times a second
  does for the row, and a hop only moves it. Under `prefers-reduced-motion` they are still.
- **The burger is centered and tipped**, so its turn goes from its layers to its top and back (Tyler, 2026-12-31: "center the
  burger in the hex and give it more 3d rotation like our donut"). It is 55 px wide, a little over
  the frame, and smooth (36 sides here, the drive-through sign keeps its 12). Its edges cross the line wherever they reach
  it, and only the hop in and out is cropped to the hexagon.
- **The burger or the donut alone.** The order on the corner has a drink beside it; at 52px the two were one busy shape.
- **It slides in the way the box left** (`flyIn`); a load with nothing to come from pops up as a rider does. Taps go through
  it to the city.
- **Raised by the hand-off, lowered by the delivery**, on the frame it pays.

`?cargochip=classic` is the bare 42px box of before ([history](gameplay-history.md#the-bare-load-in-the-hud)).

## Crazy-taxi mode

The **Loco Mode** button is the gas pedal: the round orange button centred on the bottom edge,
100px across, with the brake to its left (see [the pedal slide](#the-pedal-slide)). Both are drawn
as an NES pad's buttons — Loco Mode is **A**, the brake **B** — black plastic surround, a dished
centre with the letter debossed in it, and no white shine: the glint, its dot and the dish's lit
rim are hidden (`.nes-shine`; Tyler, 2026-10-20, "remove the cartoony white shine graphics").
`?buttons=classic` puts the shine back, and `?pedals=classic` brings back the round pedals with
lightning and stop icons from before the NES look. **Hold to
enable, release to pause.** A short tap costs a short slice, a long hold flows until the tank is
empty. Full tank is 15 seconds of boost. The decision is *how long* to press as well as *when*.
The fuel level is the arc gauge round the pedal (`#boost-meter`, `game/fuelarc.js`), a 140° crown
over the top of it (~197° under `?pedals=classic`) standing 16 units of the button's 150 off its
edge (8 under `?buttons=classic`), off a `--pct`
CSS variable, dropping as you drain and climbing as a drop-off pours fuel in.

**The bar burns like a fuse while Loco is on.** The tailpipe's own flame (`tongueOutline`, its three
tongues and four frames at the plume's 16fps) burns off the fuel's front, lying along the bar and
bent to it, trailing back over the fuel already spent the way the plume trails the taxi. It is
about as wide as the bar and fades in from clear, its base starting a little way back inside the
fuel, so it rises out of the bar rather than sitting on the end of it. It grows
and goes out on the plume's own envelope (`locoFlame.state.heat`) and is always Loco orange
(`drawFuseFlame` in main.js, `bendFlame`/`flameAngle` in game/fuelarc.js). Only the front burns. A
bar on fire end to end would read the same full as empty, and it sits under both thumbs (Tyler,
2026-10-20). `?locobar=classic` is the plain bar.

**Every drop of it is earned, except the way back out of empty.** The run opens with **a third of a tank**, each
successful drop-off pours in **another third**, a [delivered package](#the-rest-of-it) pours in **a
sixth**, a [burger run](#the-burger-run) pours in **15%**, and [the gas station](#the-gas-station) fills it —
that is the whole list of sources, and the first three are jobs done. The last two are bought: $10
at the window, and $5 at the pump, with a [short speed boost](#the-gas-station) on top.
A top-up that lands while you're still holding the button rolls straight back into boost rather than
making you press again.

**An empty tank climbs back to a quarter, so the gas pedal is never dead for good.** Spend it all and
the gas pedal goes grey and dead (`.is-empty`, `disabled`) — and then the tank starts climbing behind it
at `BOOST_FLOOR_FRACTION / BOOST_REGEN_SECONDS`, a quarter of a tank over **five seconds**, with the
button coming alive on the frame it lands. Four things make it a recovery rather than a refill:

- **Only `'empty'` recharges.** Not a partial tank, not a tank being spent, not one frozen inside
  the `'cooldown'` momentum window. A player who let go with a sliver left keeps the sliver and gets
  no trickle; the climb answers a dead button, and running the tank out is what asks the question.
  (Spending that sliver is what runs it out, so the sliver is never a trap — just not a head start.)
- **It stops at a quarter.** 3.75 seconds of boost, half what a fare pays and a package and a half.
  Waiting is the worst rate in the game and it caps out immediately; deliveries are still the only
  way to a full tank, and a tank above zero never moves on its own.
- **The gas pedal stays dead for the whole five seconds** rather than waking on the first frame with a
  sixtieth of a second in it and going grey again under the player's thumb. A delivery outranks the
  climb: a pour lights the button on the frame it starts.
- **The climb is shown, in grey.** The gas pedal greys out, and the fuel gauge carries the climb: the
  arc fills back to a quarter in **grey** (`#fuel-grad-dead`, swapped in under
  `#boost-meter.is-empty`), so the bar says "not yet" the same way the pedal does (Tyler,
  2026-10-21). On the frame the pedal wakes, both snap back to colour with a half-second flash of
  the burn's glow (`.is-woke`, `wakeLoco` in main.js), which is the moment to press.
  `?locogrey=classic` is the muted gold and no flash. The climb rides the pour's envelope —
  `updateBoostButton` feeds the recharge to `game/boostmeter.js` as a pour, so the climb gets that
  envelope and the spring at the end of it for free — but not its movement or its full glow
  (`#boost-meter.is-charging.is-filling`): a gauge bouncing on a pedal that refuses the press reads
  as "press me". The spring fires on the frame the button wakes.

Both ways out of a boost — letting go, and running the tank dry — pass through the one-second
`'cooldown'` momentum window first, so `'empty'` is where a drained tank lands *after* that tail
rather than the instant the fuel runs out. See
[traffic.md](traffic.md#boost-crazy-taxi-mode) for what stays armed through it.

**A tap and a hold are two different inputs, and only one of them moves the camera.** `heldSeconds()`
on the boost clock times the current press, and past `LOCO_PUNCH_HOLD` (0.25s) the frame pushes in
for as long as it lasts — see
[rendering.md](rendering.md#loco-modes-push-in). Anything else keyed on the press has the same
question to answer: taps are frequent here by design, so a jab must be allowed to spend its slice of
fuel without the view reacting to it.

Waiting buys back nothing above that bottom quarter, so the meter says how the run is going: all
but the bottom quarter of it was earned by a fare, and three deliveries is a full tank. Opening with
a third rather than empty keeps the toy in reach on the first fare — an empty start leaves the
button dead in the hand until the first drop-off lands, which is the same reason the recharge exists
at all: a run that has spent its tank and is between fares should still have one straightaway's
worth of Loco Mode within five seconds of asking. History:
[the old boost economy](gameplay-history.md#crazy-taxi-mode).

**There is no case where holding it does nothing.** [The drop-off dispatches
itself](#the-drop-off-dispatches-itself), so the taxi is never `parked` with a rider aboard and
boost applies from the pickup frame on. Every other reason the taxi slows while boosting is
traffic, and those are dealt with in [traffic.md](traffic.md#what-was-still-braking-it).

Pointer capture on `pointerdown` keeps the boost held even if the finger slides off the gas pedal;
`pointerup`, `pointercancel`, `lostpointercapture` and the window `blur` all release it, so
alt-tabbing or switching apps never leaves the boost stuck on.

That release path cuts both ways, which is why the gas pedal is `touch-action: none` rather than
`manipulation`. `manipulation` only drops double-tap zoom — pan and pinch stay live, and either
one starting on the gas lets the browser claim the touch and fire `pointercancel`, releasing a
boost the player still has their thumb on. Pointer capture then means nothing else arrives until
they lift and press again, so it reads as the gas cutting out with no way to get it back. The
case that hits it is exactly how this game is held: a thumb on the gas and a second finger
tapping a fare is a pinch gesture as far as the browser is concerned. `preventDefault` on
`pointerdown` is explicitly not a fix for that — `touch-action` is the only thing that suppresses
it, which is why the canvas has carried `none` all along.

### Spacebar

On a keyboard, **hold Space** — the same hold, for a hand that isn't dragging the mouse into the
corner. `keydown` and `keyup` on `window` route into the same `holdLocoMode()` / `boost.release()`
the gas pedal uses, so the wheelie, the flame, the launch rubber, the tutorial dismissal and the fuel
economy are all one code path with two ways in. Desktop-only by construction rather than by sniffing
for a desktop: a phone with no keyboard never fires a `keydown`, and a phone *with* one has earned
it.

Five things it has to get right:

- **`event.code`, not `event.key`.** The physical bar on any layout, and unlike a `key` of `' '` it
  doesn't need unpicking from the modifiers (Ctrl/Cmd/Alt+Space are the OS's, and are ignored).
- **Auto-repeat is dropped** (`event.repeat`). `boost.press()` would return `false` on every repeat
  anyway, so no wheelie stacks — but a held key firing 30 presses a second through the tutorial
  dismissal and the disabled check is noise the guard costs one line to remove.
- **It only claims the key when nothing focusable has it.** Space is the browser's own activation
  key: tabbing to "Play again" and pressing it has to press *that*, so `keyIsSpokenFor()` bows out
  when the target is inside an `input`, `button`, `select`, link or contenteditable. The gas pedal itself
  is the exception, and not an optional one — clicking it once moves focus onto it, and without the
  exemption the hotkey would go dead for the rest of the run: the browser synthesises a `click`,
  which nothing here listens for.
- **The Home Screen tip outranks it.** `game/homescreen.js` dismisses itself on Space and holds the
  run behind it, so the press that clears that screen must not also spend fuel on a parked taxi —
  the same `homeTip.state.holding` guard the tutorial uses. Our listener is registered first, so it
  sees `holding` still true and bows out.
- **So does [the pause](#pause).** `frame()` returns before `boost.update`, so a press behind the
  veil would sit in `'active'` burning nothing and then resume into a launch nobody asked for — the
  mirror image of the release `createPause`'s `onChange` performs on the way in. Escape, P, ⏸ and a
  tap on the veil all stay live; Space is not another way out of the pause screen.

The window `blur` release matters more here than it did for the pointer: a keyup that lands on
another window never arrives at all, so alt-tabbing mid-hold is the case where blur is the *only*
end that hold gets. It clears the `spaceHeld` latch too — that latch is what stops a stray keyup
(one whose keydown we bowed out of) from cancelling a boost the player is holding on the gas.

The gas pedal carries `aria-keyshortcuts="Space"`; there is no painted "SPACE" label on it, because the
fuel gauge sits on it and the tutorial's third beat points at it.

### The refill animation

A drop-off pays two currencies and for a while it only showed one. The flying `$20` says *money*;
nothing said *and a third of a tank*, so the meter simply grew on its own in the corner of the
screen with no visible cause. `src/game/energybits.js` is that cause: **six little yellow sparks
break off the taxi and get pulled into the fuel gauge over the gas pedal**, and the tank is topped up when the first
one lands, not on the delivery frame. A meter that starts filling a second and a half before
anything visibly reaches it reads exactly backwards.

They are **sequenced behind the payout, not fired alongside it** — the handoff is 1000ms, set from
the payout's own flight (620ms rise + 460ms fly), so the coin has landed and gone before the first
spark appears. Two swarms leaving the same car at the same time for two different corners is noise,
and the two currencies stop reading as two. The cost is that a delivery's fuel arrives ~1.6s after
the drop-off rather than immediately; that delay is the effect, and it's short enough to sit inside
the gap before the next fare is worth chasing.

Both endpoints are resolved as functions at burst time rather than baked in at call time, so a taxi
that has driven on — and a gauge a resize has moved — are still aimed at correctly. If the gauge is
hidden (shot mode, or the run-end blackout) the flight is skipped and the fuel is handed over
anyway: losing earned boost to a presentation detail would be a real bug wearing a cosmetic one.

A delivered package fires the same swarm from the same car to the same gauge, for `BOOST_PARCEL_REWARD`
instead — one effect for "you got fuel", regardless of which job paid it. It sits behind the courier
payout's flight for the same reason a fare's does.

Then the pour itself. `boost.topUp(BOOST_FARE_REWARD)` queues the fuel as *pending* and pours it in
at half a tank per second (~0.7s) so the bar visibly fills rather than snaps. A package's sixth takes
half that (~0.35s), which the probe pins as the floor: below about a quarter-second the fill stops
reading as a fill and starts reading as a jump. Since that pour is now the *only* way fuel ever
enters the meter, it carries the rest of the reward and gets three more layers, all timed by
`src/game/boostmeter.js` and shaped in `index.html`:

| Layer | What it does | Wiring |
|---|---|---|
| **Overfill** | The bar runs ~4.5% of a tank past its new mark, then rings back down onto it | `--pct` |
| **Flutter** | The fuel gauge throbs — glow and 1.2% of scale together, 4Hz — for as long as fuel is arriving | `--fill` × `--pulse` → `.is-filling` |
| **Leading edge** | A soft bright dot rides the fuel's front, fading in with the pour and out with the bounce | `--fill` → `.boost-edge` |

`boostmeter.js` is pure and DOM-free for the same reason `boost.js` is: `main.js` reads three numbers
off it and writes three CSS variables, and the probe drives it with a real pour and asserts on the
same numbers. It keys off `boost.state.pending`, so nothing has to remember to fire the animation and
a second delivery landing mid-pour just extends it.

**The overshoot is authored, not simulated.** The obvious version — draw the bar as a spring chasing
the real fuel level and let its momentum carry it past the mark — was built and measured first: 3.3%
of a tank at its best (K=160, C=4), about 4px on the gas-shaped gauge it was measured on, and a 1.4s wobble to settle. A spring
following a ramp can only overshoot by around v/ω, and a 0.5-tank/s pour against any ω fast enough
not to look sluggish leaves nothing to work with. The scripted kick starts on the frame the pour
finishes, so it still doesn't read as a jump — the bar is already travelling at the pour rate and the
kick just carries it further, 0.1s out to the peak.

**Coming back is a damped ring, not a curve.** The first version eased from the peak down onto the
mark and stopped there, which is the exact moment the eye is on it, and it read as linear — the bar
*arrived* rather than *settled*. The peak now releases into a decaying cosine (4Hz, e-folding at 8/s)
so it dips under the mark, comes back over it smaller, and converges: off a 4.5% overshoot the swings
measure **-1.7%, +0.6%, -0.2%**, then it snaps to the real level once the ring is under a fifth of a
pixel, about 0.43s in. This is the spring the scripted kick doesn't get for free. Both the overshoot
and the decay were pulled back from an original 7%/7-per-second pass that read as too bouncy.

The flutter runs at 4Hz: at 8Hz a pour that landed several energy circles at once stacked up
enough pulses to read as chaotic rather than lively, and 5Hz read as "breathing". It swells the
gauge as well as lighting it, which is what makes it visible at the edge of vision — where the gas
pedal is while the player is watching the road. `prefers-reduced-motion` drops the scale and keeps
the glow and the edge.

The glow is yellow, not the flying `$20`'s green: green reads as *money*, which is what the earnings
pop already says; yellow says *this is boost*. Driving its alpha from a variable rather than a
keyframe is also what lets it fade out cleanly however long the pour ran.

While active the taxi runs at 2.2× speed, forces its next junction green, doesn't slow for
corners, lays **skid marks** off the line and through turns, and kicks up **dust**. See
[rendering.md](rendering.md#effects) for how those two are drawn.

**And it overtakes.** A slower car in front on a straight road is no longer something to sit
behind: **blip the button (off and straight back on) while you're behind it, and the taxi pulls a
full lane into the oncoming side, goes past, and comes back** for as long as you keep holding.
Holding alone rams it (`game/overtake.js`), so it's the combo or the brake. Letting go is the abort — it tucks in behind
instead. So the button stops
being a throttle at exactly the moment it gets interesting and becomes a question: is that lane
clear enough, and is that car about to turn across you? Nothing protects you either way. Collision
detection is armed for the whole of Loco Mode, so an oncoming car is a hit that costs
[hit points](traffic.md#bumps-and-hit-points), and the last one is the wreck. It buys real speed —
time stuck behind traffic drops from 10.4% of boosting to 4.5% — and the numbers, the geometry and
the reason an earlier version of this was abandoned are all in
[traffic.md](traffic.md#overtaking).

It pulls out whenever the road allows — an oncoming lane to borrow, and straight on through the
junction ahead — and never because the sim decided it was a bad idea. A car already turning across
the lane you want, or oncoming traffic in plain sight, is yours to read: holding the button is the
decision. Gates that refused those read as the button not working and then as a rear-end; see
[traffic.md](traffic.md#when-it-is-allowed).

**And it does not stop.** Not for a full exit lane, not for a car stranded in the box, not to
yield on a left — the three ambient courtesies that could still bring it to a halt at a junction
its priority hold had already turned green. Driving into a junction with something in it is a
hit instead, because collision detection is armed for exactly as long as the mode is. That is the
bargain: the only thing between you and a wreck is what you can see coming, and the button is the
only brake. See [traffic.md](traffic.md#nothing-stops-the-taxi) for the mechanism and the numbers
— it turns out to be *faster* than letting it yield, and it barely moves the crash rate, because
the holds were rare enough to cost the mode its feel without protecting it.

**Releasing isn't an instant off.** For `BOOST_COOLDOWN` (1s) after the button comes up — or the
tank runs dry — the taxi is still exposed to everything Loco Mode was: it can still crash into
traffic, still sets a patrol cruiser after it if one is in range, still forces the next light. What it loses
immediately is the speed — the cap drops back to cruise the moment the hold ends, and ordinary
braking (the same constant every other stop uses) hauls it down from 22.1 to 8.5 in under a
second, nose dipping hard the whole way. So letting go a beat too late doesn't buy safety; it buys
a car that's still committed to whatever's in front of it while visibly losing the ability to
dodge. Re-pressing mid-cooldown cancels it and snaps straight back to full send. See
[traffic.md](traffic.md#boost-crazy-taxi-mode) for the mechanism.

The press itself also fires a **wheelie**, a tailpipe **flame burst** and a half-second launch
streak of rubber — all three gated on `boost.press()` returning true, so they fire on the
transition into Loco Mode and not on a re-press during a boost that's already running.

The **hold** has its own effect, and it is a different object: a stylized flame that burns out
of the tailpipe for exactly as long as the button is down (`game/locoflame.js`, and see
[rendering.md](rendering.md#the-tailpipe-plume--gamelocoflamejs)). The burst is the bark on the
press; this is what says the mode is *still on*, which nothing but the draining fuel gauge said before.

## The burger run

**It is where the burger hat comes from** (Tyler, 2027-01-01: "Lets keep it simple - unlock a special burger hat. Keep the
whole sequence too with the drive through chatter"). The first visit of a run puts it on: paid for at the window, it drops
onto the roof as the taxi comes out from under the awning (at the window it would fall through it), under a "Burger hat!",
and stays for the run in place of any other hat. Like the others it does nothing. The garage never sells it (`found` in
`game/upgrades.js`). `game/burgerhat.js` has the rules, `geometry/burgerhat.js` the hat; `?burgerhat=classic` is the stop without it.

**In [Joystick mode](#steering) you have to let go of the gas to order.** Drive onto the lot and lift off, anywhere from the
entrance to the menu board, and it takes the taxi; stay on the gas and you drive across (`willing` in `game/drivethru.js`).
With the hat on it never takes you. Clipping the entrance used to be enough, and cost $10 and 12 seconds with a rider
aboard for fuel a bottomless tank has no use for.

**Tap the burger joint** (or drive up, as above: in Joystick mode a tap does nothing). The taxi drives itself round to the drive-through, crawls the lane, stops
at the menu board and again at the pickup window, and comes back out onto the road with **15% of a
tank** of boost — 2.25 seconds of it, the smallest top-up in the game and the only one that isn't
paid out for a job. It is the only one the player pays *for*: **$10** off the run's cash
(`BURGER_PRICE`, `game/fares.js`), taken at the window on the frame the order is handed over.

It is a secret rather than a mechanic, and everything about it is sized to keep it one. Nothing on
screen advertises it, nothing in the tutorial mentions it, and the reward is small enough that a
player who finds it has found a treat rather than a strategy. What it costs is that tenner and
**time on whatever clock is already running**: the rider in the back keeps counting down the whole
way there, through both windows and back out again. Measured tap to kerb, the trip is **12s** when
the taxi is already coming down the joint's own street, **28s** for a lap of the block, and **38s**
from the far side of the city — against 2.25s of boost. So it is a bad trade taken on purpose and a
good one when the taxi was going that way anyway, which is the whole of the decision on offer.

**Why it is not free.** It was, and free made it a strictly-better detour once found: the only price
was a clock the player was already spending, so every tap taken on a route that passed the joint was
pure profit and the decision stopped being one after the first time. Ten dollars is about half a
plain median fare and a quarter of a perfect one, which is the right way round —
the tank is worth most when the multiplier is small, and so is the money. It does **not** scale with
the multiplier: the tank it buys is a flat 2.25 seconds at every point in the run, and a price that
climbed would quietly make the same purchase worse for no reason on screen.

**The counter goes down, visibly.** The charge takes the payout's own flight in reverse sign — a red
`−$10` rises off the taxi, flies to the counter, and the total *rolls* down and bumps red when it
lands (see [Economy](#economy)). Digits dropping on their own is the exact side effect the two-phase
flight exists to prevent, and it does not become acceptable because the number is going the other
way. The boost bit flies to the gauge on the same frame, so a player who reads neither number still
sees one thing bought with another.

**An empty till is not refused; it is emptied.** A run's cash is its score — the counter prints it,
the run-end card prints it as "Cash", the score table sorts on it — and none of the three has any
idea what a negative total means, so a player who taps the joint on $4 pays $4 and still gets the
boost. Debt is not a thing this game has, and the secret is not the place to introduce it.

Nothing refuses the tap. A rider in the back does not refuse it, a full tank does not refuse it, an
empty till does not refuse it, and no clock is consulted first — the same rule
[a package detour](#what-the-detour-actually-costs) follows, for the same reason: it is the player's
call, and the band redraws through the joint on the same frame so the cost is visible before a wheel
has turned. Tapping a rider, tapping a package, or picking a rider off a finder chip all take the
wheel back, and the burger is off — silently, because the player has just said what they want
instead.

**The destination is a lane, not a junction.** The lot can only take a car off one kerbside lane —
the one running −X along the block's +Z edge — so a route planned to the junction at either end of
it arrives from whichever side is cheapest and drives straight past the thing the player asked for.
`findRouteOnto` (`game/route.js`) is a router that takes a lane instead of a corner, and it is the
whole of what makes the tap land. The obvious version — route *via* the junction the lane leaves —
looks right and fails about one trip in five, because the second leg is planned from the heading the
first one arrives on and a U-turn is not a legal exit: the router answers with a three-leg lap that
reaches the right corner from the wrong side. See
[the drive-through](traffic.md#the-players-own-visit) for what happens once the taxi is in the lot,
and `game/burgerrun.js` for the trip.

That has a tail the player can see: a lane is driven to its *end*, and the trip ends at the
driveway part-way down it. Drawn literally, the route band ran on to the junction the lane leaves —
**13.7 units past the joint**, three-quarters of a block of paint pointing down an empty road at
nothing, which reads as the tap having aimed at the wrong thing. So the target the taxi is sent at
carries an `endAt` point as well as its junction, and `routePath` (`game/routeline.js`) trims the
drawn path to it. It is on the target rather than passed in so that the band, the drag's hit test
and shot mode all get the same path without any of them knowing which kind of trip is running.

Two consequences worth knowing:

- **A taxi that has just gone past the driveway is sent round the block.** There is one way into a
  drive-through, and the pass is spent. It is the honest answer rather than a punishment — but it is
  a lap of a block, so tapping the joint as the taxi passes it is the expensive way to do this.
- **Loco Mode is dead while the taxi is in the lot.** A gas pedal leaned on at a pickup window would pour
  the tank into a car that cannot move — fifteen seconds of it if the queue in front is two cars
  deep — so the press is refused and a held one is released for as long as the visit lasts.

## The gas station

**Drive in for a few seconds of a faster taxi** (Tyler, 2026-12-26: "make the drive through much faster like
2-3 seconds; cost is $5; gives the taxi a short lived speed boost (think whatever the hot rod engine gets
you)"). $5 buys `GAS_BOOST_TIME` (15) seconds of the [hot rod motor's](#the-garage-shop) numbers: top speed
+18%, pull +35%, gas and Loco both. `game/gasboost.js` has the numbers and the clock, and `taxiGear` in
main.js lays them over the parts fitted at the garage.

- **On a taxi with the hot rod** it is a smaller step on top (+10% top, +15% pull), not the full one again.
- **A second stop starts the clock again** and never stacks.
- **The clock runs on driving**: it stands while the taxi is in a lot or the garage. A new run starts without it.
- **The Loco plume burns blue and half as long again**, and in Joystick mode, where the bottomless tank leaves
  the fuel arc with nothing to show, **the arc is the boost's clock**, running down (`body.gas-boost`).
- **$5 flat, never on credit.** A till short of it is not taken in: the tap is refused, and a taxi driven by
  hand just drives across the forecourt. Where there is a tank (`?fuel=limited`), the stop fills it too.
- **One stop in three also deals a free [oil slick](#the-item-slot)** (`game/gascard.js`; Tyler, 2027-01-02: "give it a chance
  that you draw the oil slick card"). Nothing stops for it and there is nothing to press, since it comes in the middle
  of a shift: a Mystery Card comes up out of the taxi, turns over beside the item slot and drops into it, two seconds in all.
  **Only with the slot empty** (`gasCardDue`): the taxi carries one item, and a free $30 one must not knock a $100 extra life
  off it. At `GAS_CARD_ODDS` (3) an oil slick costs about $15 of gas on average against $30 in the garage. `?gascard=classic` never deals one.

**The visit is 2 to 3 seconds**, from the kerb to back on the road (2.5 measured). `GAS_RUSH` is how fast the lot
runs for the taxi: 11 u/s in the lane, `GAS_RUSH_DWELL` (0.45s) at the pump, rolling out onto the road at up to 14. Cars already in there are
hurried off from the moment the taxi is near, so a full lot costs nothing by the time it arrives. The one
wait left is for a gap in the traffic on the way out. Ambient cars on their own keep the old pace.

A pedal held through the stop is pressed again as the taxi rolls out (`resumeAfterLot` in main.js): the lot
lets go of it on the way in, and the taxi used to come out coasting under a held thumb.

**The way through.** The taxi turns in off the street along the block's −Z edge (behind the store), rolls
under the canopy, stops beside the front pump and drives straight out over the +Z kerb, toward the camera.
In Joystick mode the taxi can be driven in over either kerb: from the front it runs the same lane backwards
(`site.reverse`), stops at the same pump and is let out onto the back street, and it is taken only
while no other car is in the lane. A tap and the ambient cars always go back to front. Ambient cars fill up
there too, now and then (`GAS_ENTER_CHANCE` in main.js), so the pump is seen working before anyone
thinks to try it. Every city has a station.

**It is the burger joint's machinery.** The forecourt lane has the drive-through's shape of site
(`gasStationSite` in `city/gasstation.js`; which way each road runs is `approach.d` and `merge.d`), so the lot is `game/drivethru.js` with one stop instead
of two, and the trip there is `game/burgerrun.js` unchanged — the same lane-ending route, the same
re-plan on a miss, the same hand-back of the job it interrupted. The taxi's ticket is served on the
frame it stands at the pump (`serveOnArrival`). There is no pump sound yet; that waits on a recording.
`?gasboost=classic` sells [a tank of fuel](gameplay-history.md#the-gas-station-that-sold-fuel) instead, and
`?gas=classic` is the scenery station, the coin flip with the car wash, and the old pump island.

## The garage shop

A visit to the garage goes **inside** (Tyler, 2026-12-22). The taxi drives in and the door comes down
as it always did; then the screen cuts to black and the player is in the shop, with the taxi on a lift
on the right and **a deck of upgrade cards on the left** (Tyler, 2026-12-25). A card tapped or swiped up goes on the
taxi, one swiped left goes to the bottom of the deck, a swipe right brings the last one back, and **Buy** buys everything that is on. **Exit** (or Escape,
or a pad's right button) sends the taxi back out, after [the next shift's strips](#between-shifts) if anything was bought.
Anything tried on but not paid for comes off. `?garage=classic` is the visit without the room: the flat $25 repair
[below](#repairs-at-the-depot), damaged cars only.

The deck is the repair, **three parts drawn at random** (two useful, one fun: `DEALT`), and at the back **a sealed
pack, "Mystery Pack", that adds two more** (one of each: `PACKED`; Tyler, 2026-12-25). Every part is a **single buy**. There are no levels.
They stay on for the run, but for the three strongest, which [wear out in one shift](#parts-that-wear-out).

| Part | Kind | What it does | Price |
|---|---|---|---|
| Repairs | always there | full HP, and the damage goes | $25, however much is missing; OK with nothing wrong |
| Ram bar `bar` | useful | double the HP, throws cars aside, a quarter of the damage from graveyard walls. **Wears out** | $40 |
| Hot rod motor `engine` | useful | top speed +18%, pull +35%, gas and Loco both. Loco burns out of its side pipes, one flame each side | $90 |
| Rocket engine `jet` | useful | Loco Mode alone: top speed another +14%, pull another +60%, and Big Air off the arched bridges with no drift. Only offered with the motor on | $150 |
| Chrome wheels `tyres` | useful | unlock the drift's boost, and charge a bigger one the longer it is held | $60 |
| Monster wheels `monster` | useful | drives over cars and flattens them, for a third of its speed each; each one on a job is +0.5 on the multiplier. **Wears out** | $60 |
| Boxing glove `glove` | useful | punches cars out of the way. **Wears out** | $60 |
| Extra life `life` | useful | the wreck's ghost floats up to heaven and a new taxi appears on the spot. **An item**: one use | $100 |
| Rider magnet `magnet` | useful | riders fly off the curb to the taxi | $100 |
| Rear spoiler `spoiler` | useful | landing a jump gives a burst of speed | $60 |
| Oil slick `oil` | useful | tap to pour oil behind you; a cop that spins on it is out of the chase. **An item**: one use | $30 |
| Fake siren `siren` | useful | tap it and cars pull onto the curb for 10 s; cops stop chasing, and none starts. **An item**: one use | $25 |
| Ejector seat `eject` | fun | riders sit on the trunk looking back, and are fired off it from further off | $75 |
| Chameleon `cham` | fun | cops lose the taxi twice as fast; new colours every shift | $75 |
| Roof goose `goose` | fun | honks, and its squawk stuns whoever chases you | $40 |
| Disco ball `disco` | fun | the sidewalks dance | $8 |
| Ski rack `skis` | fun | a roof rack and a pair of skis | $8 |
| Paint exhaust `paint` | fun | paints every street the taxi drives, in a new color every shift | $25 |
| Sombrero `sombrero` | fun | a very big hat | $8 |
| Snow beanie `beanie` | fun | a woolly hat with a pom-pom | $8 |
| Cowboy hat `cowboy` | fun | a brown hat with a sheriff's star | $8 |
| Dog ears `dog` | fun | a hat with floppy ears, and a tongue out from under the hood | $8 |
| Mohawk `mohawk` | fun | a shaved, studded head with seven pink spikes | $8 |
| Fez `fez` | fun | a red Moroccan fez with a tassel that swings | $8 |
| Burger hat `burger` | fun | a burger the size of the roof | never sold: [the burger run](#the-burger-run) |
| The pack | one a break | two more parts in the deck | $20 |

**The repair is in every hand** (Tyler, 2026-12-30), damaged or not. It is the top card of a damaged taxi's. A whole
taxi's waits behind the three parts, before the pack: "Not a scratch on it", **OK** on the tag where the price goes,
and a tap or a swipe up only shakes it. Once bought it is gone for that visit.

The stock and the draw are `game/upgrades.js`, with the reasons for each effect's shape. What matters:

- **Only a `built` part is ever offered**, so nothing is sold that does nothing. All of them are built. (The hats and the ski rack do nothing on purpose.)
- **One offer stands for a whole break** (a shift in Arcade, a day in Story). Driving out and back in
  shows the same parts, less what was bought, so the only way to new ones is the pack, once.
- **The hats share one ticket in the draw**, and a deck never holds two. They do nothing, so with a ticket each five
  in eleven of the fun cards would be a hat; sharing, it is one in seven.
- **The Chromies have three tickets** (`odds`; Tyler, 2026-12-30), and every other useful part one, in the deck and the
  pack alike: a stock taxi is dealt them in 45% of decks, 62% with the pack opened. On one ticket it was 20% and 30%.
- **Short of one kind, the other fills in**, and with nothing new left to put in it there is no pack.
- **The classic menus still roll dice** (`createTaxiParts(store, { pack: false })`): two useful parts and two fun,
  and $20, then $20 more each time, swaps them for four others.
- **The back of the roof holds one part** (Tyler, 2026-12-25): the goose, the disco ball or the ski rack (`spot` in the
  stock). **So does the trunk:** the rider magnet, the ejector seat, the rear spoiler or the rocket engine, which are bolted to the same lid.
  **It rides on one set of wheels:** the chrome ones or the monster ones.
  **And a taxi wears one hat:** the sombrero, the snow beanie, the cowboy hat, the dog ears, the mohawk, the fez or the burger.
  Buying one takes off whichever is there, with no refund, and that one can be offered again. The card says so
  in red first ("Replaces goose"), and trying one on lifts the old one off until the next card. `?parts=all` puts the chrome wheels, the goose, the magnet, the sombrero and the oil on; of a list, the last named wins.
- **A part that wears out only covers what was there**: the chrome wheels go back on when the monster ones are spent, so
  the card has no red line for them, and they are not dealt again while they are under there (`under`).
- **The rocket engine needs the motor** (`needs` in the stock; Tyler, 2026-12-27: "upgrade from hotrod"). It is never
  dealt to a taxi without it, and goes on beside it.
- **An item is used once, and the taxi carries one** (Tyler, 2026-12-28: "one time use", "only one equipped per round"):
  the oil slick, the fake siren or the extra life (`spot: 'item'`), in [the item slot](#the-item-slot). The player taps the oil or the siren; the
  extra life goes off by itself. One that is not used stays for the next shift, and buying another takes its place with no refund.
- **The ram bar is double the HP** (Tyler, 2026-12-26), kept as half the damage of every hit so there is
  still one 0 to 100 scale. Nothing ever wrecked a fresh taxi in one hit; what wrecks it now is the fifth
  flat-out head-on rather than the third, or any hit it can no longer pay for. It used to halve small
  hits only ([history](gameplay-history.md#the-ram-bar-that-halved-small-hits)).
- **It clears the road too.** A car met nose first is thrown sideways out of the taxi's line, to the side it
  is on or going, or the kerb; the taxi keeps 80% of its speed and Loco stays down (`plow` in
  `sim/collisions.js`). Without the bar the same hit stops the taxi dead. Trucks still do, with it on, and so
  does a car with a wall or the river on both sides of it.
- **The chameleon is an escape and not a fare multiplier.** A multiplier pays for itself, which makes
  buying it first the only right answer. It was 25% more rider patience at first, which had nothing to do
  with being painted.

- **The first visit of a run can always buy something** (Tyler, 2026-12-27). A cleared shift 1 promises only one ride's
  pay, and the shortest ride pays $8, so that is what the hats, the disco ball and the ski rack cost (`STARTER`), and the first deck's
  fun card is always one of them. The perfect headless player, landing no combos, comes to that first visit with a median
  $11 at cruise and $62 holding Loco, and to the second with $68 and $177.

**The prices are for tuning by playing.** The parts cost about twice this at first. A repair was $10 to $40 by the
damage until 2026-12-30, which asked the most after a rough shift, when there is the least to pay it with. For testing, the **$1 store** row on the settings
page (hidden until five taps on the heading) makes every part, pack and repair $1 (`dollarStore` in
`game/upgrades.js`). A run with it on is never ranked.

**Who pays.** In Story the wallet is the cash banked by earlier days plus this shift's, and the bank
goes first. Money spent out of the shift still counts toward the day's target and the score
(`invested` in `game/fares.js`): otherwise buying a motor would lose the day it was earned on. In
Arcade it is the run's own cash.

**What is kept.** Story saves the parts as they are paid for (`simtaxi.parts`) and never takes them
back, through a failed day and into the next week; `?day=reset` clears them with the week. Every Arcade
run starts stock and saves nothing, or the score table would be ranking garages. A pinned `?day=`
drives the saved car without spending or saving.

**The garage is shut until the shift is cleared**, repairs and all (`shopHours` in main.js; Tyler,
2026-12-26: "close the shop entirely until shift end. That's the challenge. No repairs till you clear your
shift"). On shift a tap on it does nothing, the door stays down for a taxi that drives up, and neither its
"!" nor [its tip](#the-depots-tip) goes up; a car that smokes on shift gets the tip in the break. A taxi
still on its way there when the next shift starts is sent back to its job. Story has no shifts, so there it
is open all day. `?shophours=classic` is a garage open all run.

**Off duty an undamaged taxi is let in**, by tap or, in Joystick mode, by driving up. There the door therefore goes up
for any empty taxi in a break, so it stays shut until the taxi has been out of range once (`garageLeft`):
without that it opened again behind every drive-out. A rider still has to be dropped off first.

**Handling does nothing in tap mode**, where the taxi takes every corner on rails. Speed does: it is on
the car (`taxi.motor`) as well as in free driving.

**The room is part of the game** (Tyler, 2026-12-25), drawn by its own renderer in its own materials. It
stands 220 units over the city (`UP` in `game/garageroom.js`), hidden except during a visit, and while the
player is inside the city holds still and `renderFrame` draws this instead, through a camera of the room's.
Opening it costs no load: its shaders are linked with the rest at boot (`warm`).

- **The taxi on the lift is the taxi**, moved there for the visit and put back after. Every part is tried on
  with `setTaxiParts`, the same call that wears it on the street, and a repair shows the car whole through
  `taxiDamage.preview` without spending the damage until it is paid for.
- **`geometry/garageroom.js` builds the room**: two walls, a floor, the door with daylight under it, the tool
  chest, wrench board, corkboard and plates. No ceiling, front or right-hand wall, since the
  camera never sees them.
- **No light is added.** A light that comes and goes relinks the whole city. The sun is turned to come from the
  right for the visit, over a low blue fill, and put back, and the dark corners, the daylight on the floor and the
  neon's wash are painted into the vertices.
- **The taxi stands in a spotlight, and the spotlight is paint** (Tyler, 2026-12-28: "we lost the spotlight effect").
  `SPOT` in `geometry/garageroom.js` darkens the room's vertex colors away from a pool on the floor, and `BEAM` is
  an additive cone over it, faded toward its sides as seen from the room's one view. The lift and the chest cast
  real shadows from the turned sun, in a shadow map of the room's own width while the visit lasts (`SHADOW_HALF`,
  `setRoom` in `game/splitshadow.js`): fitted to the view like the street's, its edges were saws.
- **The neon and the gap under the door glow** through the game's own bloom (`GLOW` and `BLOOM` in
  `game/garageroom.js`; the street's strength comes back on the way out). The neon tube takes no ink line, which
  covered all of so thin a tube. The smoke takes none either (`inkThrough` in `game/inkclass.js`).
- **With the ink off, what is well behind or in front of the taxi is blurred** (`FOCUS`; `setFocus` in
  `game/gpuframe.js`, a second last pass that only the garage runs). WebGPU only, and the ink is on by default, so
  most players do not see it.
- **`garagebench/` is the tuning page**: `node garagebench/build.mjs` writes the live room with sliders over these
  numbers to `/tmp/garagebench.html`. Its build stops when a constant it swaps has moved.
- **The work is functions of the seconds since it started** (`TRY`), so another card can cut one short
  anywhere, and the native app runs the same numbers.
- **A repair is a cartoon fight** (`game/repairstorm.js`, meshes in `geometry/repairstorm.js`; Tyler, 2026-12-26:
  "bring back the amazing repair effect", from the 12-22 mockup). Swiping the repair on whirls the taxi eight times
  round in three seconds inside a cloud of dust, with tools, a cone, a spring and a wheel flying out, and it eases
  round out of the cloud whole, with the star off its fender. The dents go at `STORM.mend`, when it cannot be seen:
  at speed the taxi is not drawn at all but swapped for a smear of itself, a lathe of its own colors.
  Buying does not stop it. Another card does, and the cloud blows away in 0.4 s. With motion turned down it is one
  puff and the star. The look is in the vertices, so the native app draws the same meshes with no shader of its own,
  and an all but clear ball in the cloud writes the depth that keeps the focus pass from blurring it.
- **The smoke and dust are the street's own** (Tyler, 2026-12-26: "replace this bubble smoke/steam w/ the same stuff
  from in game"): the same `game/dust.js` puffs, and off a hurt taxi the same steam, smoke and dark plume by the same
  HP (`taxiDamage.smoke`), at twice the rate because the car fills the screen here. Only the chameleon's paint mist
  is still round solid puffs: street puffs in four bright colors over the car read as broken glass. The taxi's yellow
  outline is off in here, or it would draw the car through all of it.
- **The menu is a deck of cards** (`game/garagecards.js`; Tyler, 2026-12-25, picked from nine touch prototypes),
  page elements over the picture: a stack on the left with one card on top, its price on a tag over the picture.
  **Left sends the top card to the bottom of the stack, right brings the last one back, and a tap or a swipe up
  puts it on the taxi** (`SWIPE_UP`; Tyler, 2026-12-30), past `REACH` or as a flick.
  Pulled up past it the part is already going on; pulled back, it comes off. Until 2026-12-30 a swipe right put the
  card on and nothing went back (`?shopswipe=classic`): a swipe back tried then "makes it too hard to select a card
  and apply it", which held only while the two shared a direction.
- **Nothing is charged until Buy.** What is on the taxi stands small beside the button with the total, a tap puts
  one back, and any number are paid for at once. The button is the Shop button's torn yellow scrap (`SCRAP` in
  `game/garagecards.js`; Tyler's board, 2026-12-29), longer for a longer total; over your cash its words go red and a
  press shakes it (`?buybutton=classic` is the old pill). A part
  whose spot is taken sends the other back to the deck. A drag on the taxi turns the car, and a swipe lets it go at the
  finger's own speed and coast for a few laps (`SPIN` in `game/garageroom.js`; Tyler, 2026-12-28: "less friction so you
  can get a good spin going"). The speed is measured by the frame: a phone sends 60 to 120 touches a second, and counting
  each as a thirtieth let go at a quarter of it.
- **Buying the chrome wheels, the oil slick or the fake siren brings up a page on what it does** (`game/shoppage.js`; Tyler's
  board, 2026-12-29: "Build this! Shown after a player buys chromies", and a day later, of the items: "a little interstitial
  that shows you that you have to like tap it to activate it, and then show what it does"). Once the cards have landed and the
  part has had a second to itself (`LESSON_AFTER`) the room dims and the garage edition of The Daily Fare spins in with a clip
  and three steps, until a tap. Leaving first shows it on the way out, and two bought together come one after the other. The
  extra life has none: it goes off by itself.
  - The wheels' page is once a run, and only where they change anything (`lessonDue` in `main.js`): not in tap-a-rider steering,
    whose drift never asked for them, nor under `?driftboost=classic`. `?driftpage=classic` leaves it out.
  - An item's page comes the first time it is ever bought on the device (`simtaxi.itemstaught`). `?itemhelp=classic` leaves both out.
  - The clips are recordings, `node tools/shopclip.mjs` into `assets/hud/`. An item's has its own button in the corner, drawn
    from `game/itemslot.js`, with a hand coming down on it on the frame the item goes off.
  - A clip stands on its first frame until the paper has landed (`CLIP_AT`), and a step's number is yellow while the clip is on
    it (`at` in `SHOP_PAGES`), both Tyler's (2026-12-30: "so players can adjust their eyes / know where to look").
- **What you can't afford says so** (Tyler, 2026-12-29: "make it clear you can't buy stuff when the cost is higher than
  your cash balance"): its price is red, counting what is already on the taxi (`missing` in `game/garagecards.js`).
  Pulled up it drags heavy and stops short (`HEAVY`), then the card and the counter shake and the counter
  goes red for a moment. It names no sum ("too much info"). The card is not grayed out: wanting it is the reason to play another shift.
- **A part goes on where it can be seen** (Tyler, 2026-12-28): the taxi turns the part's place to the camera first
  (`ANGLE` in `game/garageroom.js`), and only then does the part come down.
- **The rocket and the magnet are tried out as they land**: a burst of fire out of the back, and the magnet's own blue spark.
- **The cards are the canvas board "Every shop card"** (Tyler, 2026-12-28): newspaper dots (`assets/garage/card-dots.png`) over
  blue for useful, purple for fun and orange for repairs, no edge and no shadow, and Tyler's own names and one line on each.
  With no edge, the ones further down the stack take a little shade (`--under`) to be told apart. Every picture is as
  heavy as the rest, in the middle, and clear of the price tag; `tools/shopcards.mjs` puts that in the picture.
- **The stack shifts as the phone is turned in the hand** (Tyler, 2026-12-26), as if its cards lay at different
  depths: the top one 14 px of the 390 at the most, each one under it 7 less, so the back of the stack goes the other
  way (`TILT`). It is the gyroscope's speed added up and forgotten over 2.5 s, so any grip is level. Not with motion
  turned down. The app reads the gyroscope without asking. An iPhone's browser shows a permission prompt first, so
  there it is off unless `?tilt=ask`; Android's browser just works. `?tilt=classic` holds the stack still.
- **The pack is an event** (`game/packopening.js`): it comes up big with the lights down, a finger along its top
  tears the foil, and two cards burst out face down to be tapped over. Their backs are the hologram of the pack's price
  sticker (`game/cardback.js`; Tyler, 2026-12-29, number 3 of six on the board "Card back ideas"), and like it they stand
  still until the phone turns in the hand or a card moves; the bob in the air does not count. The sticker repaints its
  gradients as it turns, too much for two whole cards, so theirs are painted once and only moved (`?cardback=classic` is plain navy). Its line is the shift
  strips' own pulsing "Tap to continue" (`.press-tap`; Tyler, 2026-12-29), and a tap beside the cards turns the next. They land on top of the deck, at their
  normal price. The $20 goes as the foil gives way; a tap well beside a whole pack puts it back for nothing.
- Left alone before anyone has tried a card on, the top one leans towards the taxi now and then. Keys: left, right,
  down to take the last one off, Enter to pay. The pictures are the taxi's own parts, shot by
  `tools/shopcards.mjs` into `assets/garage/`; run it again when a part changes. Seven are drawn by hand and kept in `tools/cardart/`.
- `?garageui=bill` is the paper invoice down the left (`game/garagebill.js`), rows to tick and a Pay button. Both
  answer the same calls, so the room does not know which it has.
- `?shop` stands the page straight in the room with $600 of made-up money.

`?garageroom=classic` is the room as [a page of its own](gameplay-history.md#the-garage-shop), and `/garage/`
still opens it by itself as a workbench.

**The street taxi is the garage's car at street density** (`geometry/streettaxi.js`): the same outlines,
lofted with a fraction of the triangles, so the bonnet, the boot, the bowed cab, the bull bar, the motor
and the wheels are the ones the player just bought. Its four doors are panels of their own (`doorParts`),
standing off the body with a dark gap round them like the bonnet and the boot, and merged into the shell so they
cost no draw call. So is what a barrel roll shows of its belly (`undersideParts`): a dark floor with a gearbox and shaft, two
axles, red leaf springs, and an exhaust into a muffler. When a rider gets in, the back one swings open as the same panel with an inside and a
window frame (`openDoor`), over a dark way in. Whatever has to be read at play zoom is drawn thicker
than it is. Its proportions are the `STREET` numbers, tuned on the taxi bench (`taxibench/`, a page with
both cars side by side and a slider each).

Each part is one mesh on the shell's material. (The shop sells level 1 of each; the bench can still build the old levels 2 and 3.) The garage's wheels replace the stock
ones: the stock rears sit at the end of the shell's geometry and are left out of its draw range. With the
motor in, the bonnet has a hole through it and no longer springs open when the car is damaged, and with
the bar on it is the back bumper that drags. The new
wheels roll with the road (`rollWheels`; the stock steel ones look the same all the way round, so they
don't), and the car stands further back behind the depot's door by whatever its nose has gained
(`standBack` in `game/opening.js`). The chameleon paint repaints the car's yellow vertices as its
heading changes. `?taxibody=classic` is the box-built car and its own set of parts
(`geometry/taxiparts.js`), and `?taxitrim=classic` on top of that takes off its round lamps and arch lips.

`__taxi.garageShop.visit()` drives straight in, and `.wear({ bar: 1, cham: 1 })` bolts parts on for
free, and `.offer()` is what is for sale.

### Parts on the street

Every part is a single buy that changes how the taxi plays (Tyler, 2026-12-24: "single use things that
really change the build"), so a part is owned or not. What a part *does* once it is on lives in
`game/streetparts.js`, apart from the shop; the ram bar and hot rod are numbers on the
drive and stay in `gearFor` (`game/upgrades.js`), and the chrome wheels are in the drift itself
(`game/freedrive.js`). `?parts=glove` (a comma list, or `all`) puts parts on
the taxi for testing without the shop, laid over whatever the shop fitted.

### The item slot

`game/itemslot.js`, `src/itempage.css`, `#item-slot` in `index.html`: the item the taxi is carrying, **as a tiny front page of
the Daily Fare** (Tyler, 2026-12-28, from four newspaper takes): a headline, `OIL!`, `SIREN!` or `EXTRA!`, over a printed
photo with the item standing on it in color.
**It stands over the gas, vertically centred on the screen** (Tyler, 2026-12-28: "so you could tap it with your thumb"), and
clear of the gas station's boost arc. With no stick (tapping to drive) the gas is in the middle, so it is at the right edge.

**The player says when, for the ones with `tap`** (Tyler, the same day: "let the player tap the button to use them when they
want"). The oil was to go off by itself for its first evening. Those have a second page under them and sink under the thumb;
E and a pad's △ press them too. One that goes off by itself, the extra life, is a single sheet, and a tap goes through
it to the city.

- **Only a press that starts on it counts.** A thumb that slides up off the gas stays the pedals' ([the pedal slide](#the-pedal-slide)).
- **It works with the stick and the gas held**, by another finger.
- **A tap that can't do anything shakes the button and spends nothing**: the oil with the taxi parked, in the air or off the road.

A new page slaps down as the taxi comes out of the garage with it. While the siren runs, a yellow marker behind its headline
runs out over the ten seconds. Used up, the page rips off up and to the right; the extra life's floats up, as the ghost does.
`?itempage=classic` is [the round button](gameplay-history.md#the-round-item-button-until-2026-12-28) it was. With no item there is no slot. An empty frame on shift 1 would ask a question
nothing on the screen answers.

The three pictures are models of their own, plain enough to read at 38 px (`tools/itemprops.js`), drawn by
`tools/itempictures.mjs` into `assets/garage/item-<id>.webp`. The siren's is on its shop card too. The oil can's and the extra
life's cards are bigger pictures with more in them (`tools/cardart/`).

**To add an item:** give its entry in `game/upgrades.js` `spot: 'item'`, a `short` name and `news`, its headline; draw it in `tools/itemprops.js`; and have it call, in `main.js`,

- `useItem(id)` once, when it is used up. That rips the page off and takes the part off the taxi.
- `startItem(id, left)` before that, if it goes on for a while. `left` runs from 1 to 0 and the marker runs out with it.

One the player sets off also has `tap: true`, and a line in `ITEM_FIRE` (`main.js`) that sets it off and answers whether it did,
and a page in `SHOP_PAGES` (`game/shoppage.js`) with a clip from `tools/shopclip.mjs`. In the app its words are `ShopPage.ALL`.

`itemOn(wornParts)` is the id of the one in hand. In the app they are `startItem`, `useItem` and a case in `tapItem` on
`PartsWire`; the slot is `ItemSlotView` in `UI/HUDView.swift`, and its touches are `ControlsInput`'s.

### What the taxi is carrying

Right of the stick, on its centre line and just past where a thumb can put it: a portrait of the rider aboard, and beside it the
package or the food (`#cargo-dock`). Tyler, 2026-12-28: "like super obvious all the things that you currently have". A load
with nobody aboard stands in their place. Upright the two stack over the brake, and with no stick they are right of the gas.

**The portrait** (`game/ridechip.js`; Tyler, 2026-12-29: "a little close-up headshot of the [rider] we currently have ...
moving and animating like a little avatar") is the rider's own figure in the look they stood on the kerb in, cropped to head
and shoulders over a disc in the color their drop-off wears. `fares.looksOf(fare)` says who that is: a group is all of them
in one wider frame, the thrill seeker is the toaster, the celebrity the TV, a robber wears the mask. `ridePose` turns what the
taxi is doing into a pose: they look about, lean out of corners, throw their arms up on Loco and in the air (the crop pulls
back for the hands), and flinch and scowl at a hit. It is a small WebGL canvas like the cargo box's, with lights of its own
so a face reads at midnight; the black line round each figure is the same mesh drawn eight times in black a pixel or two off.
Getting out takes 0.66 s (`exitLift`, `exitDisc`; Tyler, 2026-12-30: "avatar pops up then down and out and circle frame radius
shrinks to 0 center center"): they hop, drop below the frame, and the disc closes on its own middle while a load beside them
slides over. Somebody getting in meanwhile cuts it short for their own entrance; under reduced motion there is none.
`?riderchip=classic` keeps the flat glyph they wore on the kerb.

**The extra life** (`life`, `game/extralife.js`; Tyler, 2026-12-27: "like a ghost version of you is dying and going to
heaven, and then a new taxi is sort of spawned in place") is the second chance *after* a wreck. The crash happens in
full, off a car or the graveyard's wall, and the run does not end. One wreck each; the garage can sell another.
The gold halo (`geometry/halo.js`) is the ghost's, and is on the car on the garage's lift and the startup screen, over
whatever is highest on its roof. On the street the taxi does not wear it: it hung over the road ahead (Tyler,
2026-12-27: "that might get in the way").

- **On the wall clock, not the crash's slow motion:** the ghost lifts out at 0.4 s, the new taxi appears at 2.05 s, and
  the ghost has faded at 2.9 s, 15 units up. The camera stands at zoom 32, wider than a wreck's 26, to follow it.
- **The wreck turns into the ghost.** It goes white under the fireball and is off the road by 0.55 s (`LEAVE`), so
  until the new taxi there is only the ghost. Left lying there it was hardly bent, and read as a new taxi before the
  new taxi.
- **The ghost is the taxi as it stood**, shop parts and all, with its wheels and sills melted into a wispy tail. It is
  drawn by the unlit material: the camera never turns, so how see-through each vertex is gets worked out on the CPU
  and a wreck compiles no shader.
  A copy of it that writes only depth keeps its far side from showing through the near one, and stands 0.03 behind it
  (`BEHIND`): in the same place the two tie, which the iPhone app counts as hidden, and the ghost was an outline with
  nothing in it. The comic ink draws its lines round that copy, black however faint the ghost, so from 1.7 s they are
  taken off from the tail up and are gone by the time it is half faded (`linesAt`).
- **The new taxi is whole**: full HP, stopped where the old one was hit, facing the same way, wearing everything else
  that was bought. It flashes white for 2.2 s, faster and faster until it
  stops on its own paint (`flashAt`), and nothing can hurt, wreck or bust it until that is over
  (`taxi.untouchable`). It can be driven from the first frame. The graveyard's wall leaves no dent in it, a cop
  against it has not begun to pin it, and a car it is still touching as the flash ends is not a fresh hit. No words go
  up with it: the flash says it (Tyler, 2026-12-31: "cut the 'new taxi' text").
- **Whoever is aboard stays aboard**, and every fare clock is held while there is no taxi. The shift's clock is not.
- The car it hit is consumed by its explosion, or the new taxi would appear inside it.
- Being caught by the police is not a wreck, and it does not help there.
- It uses the crash's and the landing's recordings until there are ones of a ghost rising and a taxi appearing.

**The boxing glove** (`glove`) is a big red glove on a coil spring, bolted to the
front lip of the hood by a steel plate (`geometry/boxingglove.js`). The coil bends (`geometry/flex.js`): it
goes out between the ram bar's rails before it swings, and comes down 0.3 over a punch so as not to go in at
a car's windows. The fist is turned so its thumb lies level with the road. A sprung hood takes the plate up with it; with the ram bar on too the spring is through its rails, and the hood only chatters. A car about to take the taxi's nose is punched out of its line before the two
touch: the taxi pays no HP and keeps its speed, and the car gets a dent and a stun. The glove fires off the
gap that will be left when it lands, so it reaches out further the faster the two are closing. A car square
in front goes to the kerb, one crossing goes on the way it was heading. The fist lands with the crash's own
comic star at 0.62 size (`game/impact.js`), and the glove swings on its spring as the taxi turns, brakes and
bumps (`game/partsprings.js`, which the magnet shares). A punched robo-taxi goes offline and drops its
rider, as a ram does, and a box truck spills its load.

*It aims.* The glove turns up to 47° either side of the nose (`AIM_MAX`) for a car it can touch, which takes
in the next lane over. A car coming at the nose always has first call: nothing off to the side is punched
while one is on its way. The flanks and the boot are still open.

*It has a cool down.* After a punch it snaps back up over the hood and sits there cocked, trembling, until
it can go again, 0.8 s from punch to punch (`GLOVE_REARM`). A car that reaches the nose in that time is an
ordinary hit. How many shifts one glove lasts is undecided.

*The punched car is a loose body* (`game/tumble.js`): a box with a mass and a spin that lands on whichever
corner is lowest, bounces, tumbles, skids on its roof or side, comes back off walls and the river's railings,
and bowls over cars it runs into, up to two links down a chain. A car queued in front of the punched one is
aimed at, so a queue goes over like skittles. A box truck is 2.4 times the weight and mostly tips. One that
ends up on its roof hops back onto its wheels, and all of them drive back to their lane. The lane model hears
none of it: the car stays stunned on its lane, the body's place is its `knock` offset, and how it lies is
`car.toss`, drawn only. While it is loose (`gloved`), `sim/collisions.js` keeps it off the taxi but neither
charges the taxi nor slows it.

**The rider magnet** (`magnet`) is a red horseshoe on the trunk (`geometry/magnet.js`,
`game/magnet.js`). It is clamped in a steel ball on a short stub, bolted to the trunk lid, and rocks about that ball; a
sprung trunk [flaps with it on](#what-damage-does-to-the-parts). A waiting rider the taxi could collect is pulled off the kerb from 13 units away
(`MAGNET_REACH`), so the taxi has to be on their street rather than at their corner. A bolt grabs
them first (`GRIP`, 0.34 s): they are dragged off their feet, shaking. Then they are yanked across back
first, stretched (`FLY`, 0.34 s), and the hit rocks the magnet back on its bolts and squashes it, with
sparks. They hang there for the whole ride, `OFF_TIPS` clear of the prongs so they don't look speared:
legs out behind at speed, swinging wide in turns. The magnet itself leans and rocks with the car. The door stays shut. At the drop-off the magnet lets go: they fall, lie there a
beat, get up and run to the kerb. An arc between the prongs says whether it is on: it crackles while the
magnet is live, flares as a rider lands, and stutters out for about a second and a half at a drop-off.
That gap is only for show, and a rider in reach during it is still taken. The clock, the pay and the
drop-off ring are the ordinary ride's. Robbers, who start their ride in the cab, still use the door.

**The ejector seat** (`eject`, `game/ejector.js`) is a red bucket seat on a coil spring, bolted to the
trunk lid and facing off the back of the car (`geometry/ejectorseat.js`), and riders ride out there in it,
looking back the way they came (Tyler, 2026-12-25; it was
[a hatch, and then a seat on the roof](gameplay-history.md#the-ejector-hatch-2026-12-25) first). The whole rig
is turned round (`taxi-eject`, `geometry/taxi.js`), so in its own frame +x is still the way the seat faces. A
sprung trunk [flaps with it on](#what-damage-does-to-the-parts). The goose and the ball stand further up the roof while it is on, the ball
upright, because its back comes right up to the edge (`BY_SEAT`, `geometry/rooftoys.js`). At the kerb they run (`RUN`, 0.34 s), leap
and turn one somersault onto it (`LEAP`, 0.6 s), which is as long as the run to the door takes, and the
taxi never waits. Seated, the figure hangs off the seat itself: it goes over jumps with the car, the crash
replay's tape has it, and over about 17 u/s the hands go up.

The drop-off fires from 14 units off the junction (`EJECT_REACH`, against 9.6). A burst of flame goes off
under the seat, the seat shoots up on its spring and boings back down over a second (`seatPop`), and the
rider goes up on a small flame of their own, `OVER` 11.5 units clear of the roofs, with three twisting
strands of white air behind them (`drawStream`). They come down through the top of the building on their
corner in a puff of dust. Where that corner is a park or a plaza they come down on the kerb and walk off,
as they do off the magnet (`game/riderfall.js`). Robbers use the door both ways: the arrest needs them on the kerb. So does a
group, with the magnet too, since either part holds one rider. The seat folds
face down over the trunk while the taxi goes in and out of the garage, whose door is lower than its headrest.

**The rocket engine** (`jet`, `game/jet.js`) is a rocket sunk through the trunk (`geometry/jetengine.js`): a steel cowl
faired into the rear window, a red barrel with a white stripe, and the nozzle out past the bumper. The trunk itself turns to
riveted steel from shoulder to shoulder, with two red fins (`jetMountGeometry`). The hot rod motor comes off with its side
pipes, and the hood shuts over where it was, painted red with a white rocket on it (`rocketHood`, geometry/streettaxi.js);
what the motor does to the drive stays. It was a whole jet engine on pylons over the lid, and Tyler (2026-12-27) wanted it
"more integrated and less like a giant rocket engine just strapped to a taxi". A wide steel scoop on the hood came between,
and he cut it: "paint the hood red and put a little like rocket symbol or something on it. No scoop, cowl, nothing". The
old box body (`?taxibody=classic`) keeps its motor. It burns whenever Loco Mode is on, and through a drift's kick, and it
is the only fire on the taxi: the Loco plume is not drawn. The rocket's flame wears the plume's colors instead, violet, blue
and teal up a drift chain and blue on the gas station's boost (`tintJetFlame`), and the bark on the press comes out of the nozzle (`TAXI_ROCKET_PIPE`, geometry/taxi.js). It lights with a bang, half as long again, and settles in about a
third of a second. The flame is the Loco plume's own shape (`geometry/firetongue.js`), 4.3 units long to the plume's 3,
and a mesh on the car rather than a pool in the world, so it goes over a jump and round a roll with it, and the crash
replay's tape has it.

What it does to the drive is `loco` and `locoPull` in `gearFor`, over the motor's numbers and on Loco Mode only: the gas is
as it was, so the button is where it is felt. A taxi with both tops out at 32 u/s, against 28 with the motor and 24 stock.
It gets to a drawbridge jump that much faster too. And Loco over an arched bridge is
[Big Air](river.md#the-drift-launch) with no drift (`archAir`), 10 up, where any other taxi needs a drift kick in hand.

#### What damage does to the parts

The hood and the trunk flapping are the biggest signs that the taxi is hurt, so no part holds either one shut
(Tyler, 2026-12-26: "can we preserve those somehow? maybe you lose trunk mounted stuff if you take too much
damage?"; `?partdamage=classic` is how it was). A lid flaps with what is on it, by less than a bare one:

| On the lid | Opens to |
|---|---|
| Magnet, ejector seat, spoiler or rocket engine on the trunk | 0.36 of the bare lid's angle (`TRUNK_LOADED`), or the seat's back goes into the goose |
| Hot rod motor through the hood | 0.6 (`HOOD_MOTOR`): the hood with the motor's hole in it swings round the motor |
| Glove on the hood, with the ram bar | 0.3 (`HOOD_STRAPPED`): the spring runs between the bar's rails |

**A hit that leaves the taxi at 34% or less tears the magnet, the seat, the spoiler or the rocket off** (`game/partloss.js`). That is where
the dark plume starts (`CRITICAL`). It tumbles away, bounces and is gone after 2.2 s, and the bare lid flaps
all the way. The part is lost: nothing comes back for it, and the garage can sell it again. Three limits:

- It takes a *hit* down there, not just the HP. Otherwise a magnet bought without a repair would drop off on
  the garage's driveway.
- A rider on the part, or on the way to it, is delivered first.
- Parts anywhere else stay on. The motor, the glove and the bar are bolted to the body.

Everything on the trunk hangs off one group, `taxi-trunk-load` (`geometry/taxi.js`), which the lid turns about its
hinge and the tear throws. The magnet's, the seat's and the rocket's own frames are under it, so a rider goes up and down with
the lid, and the crash replay's tape has the lot.

**The rear spoiler** (`spoiler`) is the street racer's own wing in red, with a white stripe down the middle as wide as the taxi's checkers (Tyler, 2026-12-27; `racerWingParts`,
`geometry/spoiler.js`, which builds both). The racer's near-black one all but vanished against the asphalt at play zoom. It pays on a landing: every
jump comes down on the drift's own first kick (`landingKick`, `game/streetparts.js`), flames and all. Big Air, off a
bridge or a [ramp truck](traffic.md#the-parked-ramp-trucks), gets the whole kick; a hop off a barricade gets 0.35 s of
it, and only when taken faster than cruise. In a mode where the route steers, it is the kick's fuel instead.

**The chrome wheels** (`tyres`) turn the handbrake drift into a power slide. They are the only wheels whose drift pays a
[kick](#steering) when the brake is let go (Tyler, 2026-12-28; every taxi's paid one before), and a brake held on through the slide keeps charging it
(`DRIFT_CHARGE`, `game/freedrive.js`): nothing at first, then sparks off the rear wheels: orange at 0.25 s, blue at
0.5 s and pink at 0.8 s, thicker each time with a pop as each lands and a flare of the same colour at each wheel (`game/slidesparks.js`). The kick it
pays lasts 1.6, 2.3 or 3 times as long (0.6 s with no charge, then 1, 1.4 and 1.8 s) at the same speed, and goes off in
the colour it had reached. Only a car really going sideways charges, so a brake held down a straight earns
nothing, and a full charge is about all one corner holds: it is a wide slide, and the far kerb is what it
risks. Joystick mode only, like the handbrake drift. The wheels used to be grip and a tighter circle.

**The oil slick** (`oil`, `game/oilslick.js`; Tyler, 2026-12-27: "shoots oil behind you when
cops are chasing you causing them to spin out") is a red oil can in a rack on the rear bumper, strapped on like a jerry can
(`geometry/oilcan.js`; Tyler, 2026-12-28: "let's mount the new oil can (show on the card) to the bumper"). The player taps
[the item slot](#the-item-slot), and the can tips back over the bumper and pours
until it has laid 5 units of slick, and drops upright. **That is the one use**: the can and its rack come off the taxi, and the slick
stays. It used to come out from behind the license plate, which flipped up for it. It wants flat road under it, so nothing pours on a lawn, an arched bridge or in mid-air, and a pour that never
landed is not counted. It has gone off by itself at a cop close behind, and reloaded every six seconds for $75.

**Whatever drives onto a slick spins**, for the 22 seconds it lies there:

- **A cop goes round twice and is out of the chase for good** (`spunOut` in `game/patrol.js` and `game/robbery.js`).
  That is what sets this apart from the goose, whose cops are after the taxi again in under three seconds. A
  patrol drives off the map and does not go back on patrol. In a getaway the ones left keep hunting, and the
  one that spun is replaced only once it is out of the picture.
- **Ordinary cars go round once**, sit there for a second and drive on. Trucks only fishtail.
- **So does the taxi**, once it has been clear of the slick and comes back over it: once round in 0.95 s with the stick
  dead (`oilYaw`), still rolling, for 28% of its speed. It costs no HP.

A slide runs down the car's own lane up to its stop line, and at most 1.6 units past it. A car put down further on
would be past its line before it saw the light, and drive through the cross traffic. It is silent but for the tires
until there are recordings of the can and the pour. The slick is one mesh, painted in its vertices: at
play zoom a flat black patch reads as a hole in the road, and the rainbow round its rim is what says oil.

**The monster wheels** (`monster`; Tyler, 2026-12-27) drive over cars. A car met nose first at 12 u/s or more
goes flat under the taxi (`rolls` in `sim/collisions.js`), which kicks up off it a wheel at a time, about a car's
height in the air, and comes down off the far side (`game/rollover.js`). Only speed counts, whatever it came from: Loco,
the gas or a drift kick, and a car slid into sideways goes under too (Tyler, 2026-12-28: "drift boost doesn't flatten cars"). It costs no HP. What it costs is speed, so traffic stays worth steering round:

- **Each car takes 32% of the taxi's speed** (`ROLL_KEEP`), and it cannot speed up again until its wheels are back
  on the road. In a line of parked cars that is about one on plain gas and two or three on Loco. The next one is met under 12 u/s
  (`ROLL_MIN`), and knocks and stops the taxi like any hit. Cars a street apart are each gone over.
- **No car costs it HP**, met slowly, on a corner or in the side, cops included, so only a truck or a wall can wreck
  it (Tyler, 2026-12-27: "got wrecked by a car even though I had monster tires"; `charge`).
- **Each one flattened on a job is a combo move**, "Flattened", +0.5 (`flat`, `game/combometer.js`; Tyler, 2026-12-28:
  "smashing cars while on run with a rider is what gets you a multiplier, just like the drift boost does"). It is what
  these wheels have in place of the chrome ones' drift boost, which they do not pay.
- **Box trucks and the rest of the big vehicles still stop it** and cost what they always did.
- **Cops go flat too**, and a robo-taxi goes offline and drops its rider, as a ram does.
- **The flat car gets up again** (Tyler, 2026-12-27). It lies there 2.2 s, rattles for 0.75 s, springs back into shape
  with a hop and drives on from where it lay (`riseAt`, then `unflatten` in `sim/traffic.js`). It stays down while the taxi or another
  car is over it, and goes flat again if it is driven over half way up. The cars behind wait for it (`car.flat` keeps it in its
  lane). Every car does this, the patrol cruiser, the racer, photographers and robo-taxis included
  (`guestMend` puts a borrowed body back), and one still blocked after 2 s gets up regardless. A photographer stays shaken off.

They stand the taxi 0.9 higher (`rideHeight`, `geometry/taxi.js`), and it leans half as much again in turns. The
climb is drawn only: the car drives and collides as if the road were flat. At 3.78 tall it goes under the gas station's
canopy (3.9) and the L's crossbeams (5.35), which only the top of the pop off a car at Loco speed (2.5 up, for a few frames) can touch; the garage door is 3.4, so the roof sign goes through the lintel,
as the goose and the hats do. The wheels are 0.25 a side wider than the stock ones, so the L's columns are
steered round by that much more (`NUDGE_BODY_MONSTER`).

#### Parts that wear out

The monster wheels, the boxing glove and the ram bar are good for one shift (`shift` in the stock; Tyler, 2026-12-27: "some
parts should wear out"). They are the three that take the danger out of the traffic, and owning one for the run leaves it
nothing to fear. The rest are the player's build, which is kept; with much more wearing out the shop would be rent.
The cards said so before the money was spent ("Flatten cars for one shift") until Tyler's one-line cards of 2026-12-28, and they cost $60, $60 and $40 where they were $120, $100 and $60.

**They go in front of the player** (Tyler, 2026-12-28: "when you return to the shop next, have the parts fall off to the
floor and dissolve out"). The taxi rolls onto the lift wearing them **weathered**: paint bleached, rust in blotches over
every bit of metal, and rubber gone grey with mud, all of it rewritten vertex colors (`weathered` in `game/partfall.js`).
The bounce of the lift going up shakes them off at 1.28 s. They tumble to the floor with a puff of dust each time they
land, the taxi drops onto the wheels it had before, and once they lie still they crumble away between 2.75 and 3.75 s,
shedding flakes of rust. The cards come up as that starts, a second later than on a visit with nothing worn out.

- **It is the next visit that wears them out, in any later break** (`wearOut`). Coming in twice in one break does not, and
  a player who skips the garage keeps them for another shift.
- **They are off the car before the offer is drawn**, so a fresh set can come up again in the same visit.
- **The fall is a small rigid body sim**, one body a wheel. A wheel tips back toward the car, so it lies with its rusty face
  up, and is leant on while it stands on its tread: left alone one in seven was still up when its time came.
- `?wearout=classic` keeps all three for the run. `?shop&parts=monster,glove,bar` drives in with them a shift old, every time.

**The roof goose** (`goose`, `game/goose.js`) looks about, honks at riders on the kerb within 12 units, and
squawks at whatever is chasing the taxi: a cop with its lights on, or a car flagged `paparazzi`, within 10
units (`SQUAWK_REACH`). The neck draws back and then stretches out at them, the head and bill swell to nearly
three times the size, and the boom box's music notes and rings of noise come out of the bill
(`game/squawk.js`). Everything chasing within 37° of where it is facing is shoved back a little, rattles on its
springs and is stunned for 2.6 s, so one squawk can stop two cops running side by side. It needs about 2 s
from one to the next. It does the same to the getaway's helicopter while that has the taxi in its light: the
light goes out and it spins and drops for three seconds (`stun` in `game/policeheli.js`), which is only for show, as
the helicopter is. The squawk and the honk are silent until there are recordings of them. It used to bite.

**The fake siren** (`siren`, `game/fakesiren.js`; Tyler, 2026-12-27) is a red light stuck on the back of the roof, with
its cord run in at the driver's window (`geometry/roofsiren.js`). It is the same light as the picture on its button and shop card:
a black foot, a white collar and a tall round red lens. (It was the HUD's eight-sided 🚨 until 2026-12-28; `game/chasesiren.js` still draws that one, `sirenParts`.) **It is [an item](#the-item-slot): the player taps the slot to set it off, once**
(`fire()`). Then it runs for 10 seconds, on Loco or off it, and falls off the roof. **The taxi turns cop blue for as long as it runs**
(Tyler, 2026-12-28: "it looks like we're actually impersonating a cop"): the color spreads down from the light in 0.55 s behind a bright edge,
over whatever paint is on, and leaves the same way (`setWash` in `geometry/taxiparts.js`). The checkers, the sign and the chrome
stay, so it still reads as the player's. While it runs the lens flashes, two red beams sweep round, and every car on the taxi's street, both ways, pulls onto the kerb and stops until the taxi is by
([traffic.md](traffic.md#pulling-over-for-the-fake-siren) has the rule, and who doesn't move). Under a hat it goes on top of
the crown, with no cord (on the mohawk, a smaller one on the shaved side of the head); beside a goose or a disco ball it is a smaller light over the driver's door, and over the other door beside the skis.

**Real cops fall for it, always** (Tyler, 2026-12-28, picking it over a cover you can blow). While it runs no patrol spots the
taxi, on Loco or not, and none takes over from the getaway at the robber's drop-off (`taxi.fakeSiren` in `game/patrol.js`). It
works in the middle of things too (Tyler, the same night):

- **A patrol already chasing gives up on the tap**, as if the taxi had got clear.
- **In a bank getaway no cop can see the taxi or arrest it**, so the heat falls at its usual rate. That is 7 s from full
  (`HEAT_COOL`), so one siren is enough to bring up the drop-off, with 3 s to spare. A cop that sees the taxi after that
  heats it up again as ever.

For a day it
[made them furious](gameplay-history.md#the-fake-siren-made-cops-furious-2026-12-27) instead.

It plays the police siren's own recording, faster and quieter ([audio.md](audio.md#what-plays-when)).

**The disco sign** (`disco`, `game/disco.js`) is a mirror ball on a stub by the back edge of the roof, leaning out
over the rear window. The taxi sign keeps its place. Riders on the kerb and the court's players within 15 units
(`DANCE_REACH`) dance while it passes. What makes it sparkle:

- **Every tile is a flat mirror** (`geometry/mirrorball.js`), a few degrees off true, showing one point of a made-up
  street (sky, house fronts, road), the real sun and four coloured lamps. As the ball turns each tile flashes on its
  own clock. It is the one part that is deliberately faceted. It costs no lights and no extra render. In the garage
  the tiles reflect the room itself.
- **Stars pop off it** (`game/sparkles.js`), the same four-point star the taxi flashes as it leaves the garage,
  on the same slow fade, a big one and a small one in turn about every half second. The big ones reach well past
  the ball, which is about 8 pixels across at play zoom, where no tile can be seen.
- **Its coloured lamps come up under a storm** (`dark` in `game/disco.js`). The same number follows the sun, for
  the day the game has a night again.

It throws no light on the street ([history](gameplay-history.md#the-disco-balls-light-spots-2026-12-25)), and no
beams are drawn through the air: Tyler ruled out god rays.

**The ski rack** (`skis`, `geometry/skirack.js`; Tyler, 2026-12-28) does nothing. It is the ambient camper's own rack and
pair of skis, cut to the taxi's roof: two bars, one each side of the taxi sign, which goes on popping up between them,
and the skis at the driver's edge, tips to the back, where they miss it. A hat stands on top of the clamps, and in the
ejector seat goes on the headrest as ever. The Santa hat comes off for it.

**The paint exhaust** (`paint`, `game/painttrail.js`; Tyler, 2026-12-27: "paint exhaust (splatoon style)") lays a
wet stripe of paint wherever the taxi drives, so by the end of a shift the city shows where it has been. Two
chrome pipes at the back bumper (`geometry/paintpipe.js`) spit blobs that splat where they land, Loco Mode makes the
stripe 1.3 times as wide, and landing a jump makes one big splat. It goes on roads, sidewalks, lawns, bridges and
snow, stays for the whole shift, and changes nothing about how anything drives. Every shift is a new color on a clean city
(Tyler, 2026-12-27: "need to clear paint on the map between shifts. It's chaos otherwise"): `wipe` clears it while the
"Shift complete" screen is black, and again under the next shift's start screen, for what the break laid. How it is drawn is in
[rendering.md](rendering.md#the-paint-exhausts-trail--gamepainttrailjs).

**The chameleon paint** (`cham`) runs both of the clocks a police chase is lost on at twice the speed
(`slip` in `game/patrol.js`) and the getaway's heat (`game/robbery.js`), and comes in a new set of colours each shift (`COATS`,
`geometry/taxiparts.js`): green, purple and pink every time, in another order (Tyler, 2026-12-28).

**The hats** (`sombrero`, `beanie`, `cowboy`, `dog`, `mohawk`, `fez`, and the drive-through's `burger`; `HATS` in `geometry/rooftoys.js`) do nothing, and all in the garage cost the same, since
nothing else sets them apart. One is worn at a time. It goes on top of whatever is up there: the goose's
head, the ball, the ejector seat's headrest (or the head of whoever is in it), or the bare roof
(`dressRoof`, `geometry/taxi.js`). The goose slides the taxi sign
forward to make room; the ball leans back out of its way, or slides it too when the ejector seat has it upright. The sombrero's bobbles hang on
strings and swing as the taxi drives, turns, or is spun in the garage (`geometry/bobbles.js`, `game/bobbles.js`). Any of the roof's parts takes the holidays'
Santa hat off, and the sign it had pushed forward goes home: a crown only hides it there. So a new hat's crown has to be big enough for
the sign and for the mirror ball, which the probe checks for the sign.

**The dog ears** (`dog`; Tyler, 2026-12-27) are a hat like the others and do nothing either, but they flap. The hat is
`dogCapGeometry` in `geometry/rooftoys.js`. The two ears, and the tongue that comes with them, are straps bent to a
curve every frame (`geometry/dogears.js`, `flexTo`), and `game/dog.js` is what moves them, off the same springs as the
glove and the magnet:

- The ears leave the top of the hat, fold over and hang when the taxi stands still, stream out behind it from about
  15 u/s and lift when it is in the air. They roll flat as they stream, because the camera looks down on them: edge on,
  one sticking up behind the hat is a rabbit's (the first build, which Tyler said "don't read dog yet").
- The tongue hangs over the grille and pants when the taxi stops, blows up over the hood from 7 to 12 u/s, and is
  whipped from side to side in a drift. It hangs out through the ram bar's opening and is blown up in front of the bar
  and of the hot rod's motor. A sprung hood throws it off, so it hangs until the hood is down.
- **It slobbers** (`game/slobber.js`; Tyler, "Slobber vfx from the tongue?"). Stopped, three strings of drool stretch off
  the end, let go and splat. Moving, drops are flung off it: a few at speed, a mouthful forward on hard brakes, and a
  spray each time the tongue cracks across in a drift. One pool, clear and pulled long: round and opaque, in a low sun,
  it was popcorn. The second build was still "a little too opaque and a little too uniform", so it leaves in gobs of one
  to five, most of it mist with the odd big glob, and every string, drop and splat has its own size, clearness and
  timing. The bodies are faint and a small bright glint on each says wet. It does nothing but look wet, and lands on
  nothing but the road.
- **It never goes into the car.** `tools/tongueclear.mjs` bends it to every pose, with and without the bar, the motor and the rocket's hood,
  and finds what it cuts through past the mouth. The probe runs it (Tyler: "fix the clipping").
- **With the boxing glove on the tongue stays in.** They come out from under the same lip of the hood.
- On the ejector seat the hat faces off the back of the car, as they all do there, so the ears stream the other way
  (`way` in `earCurve`).

**The mohawk** (`mohawk`; Tyler, 2026-12-27) is a hat like the others and does nothing either, but its hair moves. The shaved
head and its studs are `mohawkCapGeometry` in `geometry/rooftoys.js`; the seven spikes are `geometry/mohawk.js`, each bent about
its own root on the CPU (`bendCrest`), and `game/mohawk.js` is what bends them, off the same springs as the glove and the magnet.
They are swept back by speed, thrown over in turns, and stand on end in the air. The ones at the nape are looser, so a turn runs
down the crest as a wave. On the ejector seat it faces backward and so bends the other way. Seven fat spikes and not a full fan:
at play zoom the gaps between them are what says mohawk.

**The fez** (`fez`; Tyler, 2026-12-28: "moroccan fez hat") is a hat like the others and does nothing either, but its tassel
swings. The red felt is `fezGeometry` in `geometry/rooftoys.js`; the cord and the black silk tassel are `geometry/fez.js`, one
strap bent to a curve every frame (`flexTo`), and `game/fez.js` swings it, off the same springs as the glove and the magnet.
A pose is which way round the edge it hangs and how far out, so it slides round the hat and never goes through it (the probe
measures that). It hangs by the right rear at a stop, trails behind at speed, goes to the outside of a turn and forward under
the brakes, and flies up off jumps. At speed it leans out and droops: any straighter and it read as a microphone on a boom.

## Repairs at the depot

**Tap the depot with a damaged taxi** (or, in [Joystick mode](#steering), drive it up the driveway) between shifts ([when it is open](#the-garage-shop)) and it drives itself back to its garage, goes in, and comes
back out with its [hit points](traffic.md#bumps-and-hit-points) full and every piece of
[damage](traffic.md#bumps-and-hit-points) gone. The visit is
[the opening vignette](#the-opening-vignette) played backwards and then forwards: the camera comes
down onto the door as the taxi turns in off the lane, the door rolls up, the car drives into the bay
and the door comes down behind it — **to a fifth open**, with a welder's arc, sparks and grit
spilling out from under it while the shop works — and then the opening itself runs from `door` on,
a clean car in a lit doorway, out, down the kerb and back into traffic.
`game/depotrun.js` is the trip there; `enter()` in `game/opening.js` is everything from the lane on.

### The depot's tip

Nothing would otherwise say a repair is a tap on the depot. The car wears its damage, but a smoking
car is a warning without an instruction, and the garage is a building like any other until you know
what it is for. So a beat (`SHOW_DELAY`, 0.9s) after the taxi starts smoking —
`SMOKE_FRACTION`, 60% HP (34% under `?hits=classic`), the third of the four [damage tiers](../src/game/taxidamage.js) — the depot
says so in a [speech bubble](#speech-bubbles) on its door: **"TAXI GARAGE / Tap the garage for repairs"** ("Drive into the garage for repairs" in Joystick mode), typed out over the
fuel arc, with the card's "…" tag on the garage door (`game/depotcall.js`). Earlier and it would be
nagging about a swinging lamp; at the 20% plume it is one hit from too late. It is not answered and
does not stop the world: it times out after `DEPOT_CALL_SECONDS` (4.5s of game time) and comes down
at once when the player taps the depot.

It is said **once per run, until the player has sent the taxi in once** (`simTaxi.used.repair`):
a line costs nothing like the card it replaced did, so it can afford to come back, but someone who
has used the depot knows the way. It answers to the card's gates: the tips setting, debug mode, the
opening tutorial being done, and a calm beat (`newMoveCalm`) — a getaway, a patrol chase or a taxi
already on its way in defers it, and it is tried again every half second while the car still smokes.
`__taxi.depotCall.show()` says it.

**The door wears the side-quest "!"** for as long as a tap there would send the smoking taxi in:
`SMOKE_FRACTION` or worse, and `canRepair` (off duty, no rider aboard, no getaway or race, the depot free).
It is the racer's tag with no card, so the player always has something to tap, every run and not just
for the 4.5s the line is up (Tyler, 2026-10-21). It does not answer to the tips setting: it is a
marker, not a lesson. When the line times out its "…" turns straight into the "!"; at the screen
edge the "!" pans the camera to the garage like the line's tag does. `?questmark=classic` has no "!".

**`?repairtip=classic`** puts back the card it replaced (Tyler, 2026-10-06 to 2026-10-20): the
[New Move card](#new-move-unlocked-the-overtake-u-turn-and-drift-cards) with **"TAXI GARAGE / Tap for
Repairs"** (`REPAIR` in game/newmove.js) and a clip of the visit, once ever
(`simTaxi.seen.repair`), stopping the world like the move cards, with the same gates. Tyler swapped
it for the line once the speech card had docked out of the way: the card stopped play for a lesson
that is one sentence long. History: [the depot's card](gameplay-history.md#the-depots-card).

**The classic card's clip** (`game/repairclip.js`, ~9s) is filmed on the player's own depot: a smoking stand-in
(the real damage rig, three knocks in: bonnet, boot, dragging bumper) comes up the lane and turns in, the door comes down to `REPAIR_GAP` and the shop welds, and the
door goes up on a clean car that drives back out onto the street. It is not a recording like the
move clips: the visit is a script, not physics, so `scriptVisit` runs the same script again off the
same `entryPath`/`exitPath` and the same numbers (`VISIT` in game/opening.js). Its two departures are
on purpose: the shop works `CLIP_REPAIR` (1.2s, against the game's 2.4) and the door starts down as
soon as the car is wholly behind the curtain, because a loop is watched more than once. The door and
the welding are the city's own, borrowed while the world is frozen and put back shut on close; the
player's taxi and the frozen traffic are hidden from the clip and left in the still. `__taxi.newMove.open('repair')` opens it.

| Phase | What happens | Length |
|---|---|---|
| `enter` | Off the lane round the mirrored fillet and up the kerb, the door winding up on the opening's own ease from the frame the car turns in. The camera eases onto the door at `DOOR_ZOOM` | ~2.5s |
| `shut` | The door comes down behind the car to `REPAIR_GAP` (a fifth open), its brake lamps going dark as it does | 0.72s |
| `shop` | Inside, for as long as the player likes ([the garage shop](#the-garage-shop)); skipped under `?garage=classic` | — |
| `repair` | The car is fixed and turned round under the first flash, and the shop works: arc light strobing in the gap and across the forecourt, sparks skittering out from the weld, grit drifting out low (`game/repairfx.js`). After the shop there is none, the next shift's strips having the door to themselves, unless the shift screens are off or the break is not over (`?breakend=classic`), when it is shorter | 2.4s, 1.5s after the shop |
| `door` … `release` | The opening, except the door winds up from the gap rather than the floor | ~6s |

Measured end to end in `tools/probe.mjs`: **11.6s** from the turn-in to the camera handed back on a
clear road, plus up to `HOLD_MAX` (5s) when the car has to wait at the kerb for a gap.

**The repair beat is the door left open, not a fade to black.** A fade says "time passed" and
nothing about what it was spent on. A roller door stopped
short of the floor with a welder going behind it says *repairs* on its own. The gap is a fifth of
the door for a measured reason: the camera looks down at 33°, so 0.68 units of gap shows about a
unit of floor behind the curtain — enough for the light and the sparks to come out of, and not
enough to see the car turned round (the near bumper moves 0.39 units, under the arc's first
flash). The arc light is two additive quads, not a `PointLight`, for the program-cache reason in
CLAUDE.md; the sparks and the grit are the existing pools in `game/sparks.js` and `game/dust.js`.
In real time it costs about half a second more than the fade did (160 + 1000 + 300 ms of wipe and
a 0.45s beat, against 2.4s of work).

**The clocks stop for it.** Every fare on the board holds its countdown from the turn-in to the
camera being handed back — `holdFareClocks` in `main.js`, which is also where the tutorial's hold
lives, so neither can release a hold the other still wants. What a repair costs in time is the
**drive there**, on the waiting riders' clocks, which is the decision.

**Under `?garage=classic` it costs $25** (`REPAIR_PRICE`, `game/fares.js`; [the shop](#the-garage-shop)
prices it by the damage), taken on the frame the car is back on the
road: a red `−$25` rises off the repaired taxi and flies to the counter, the burger's charge on a
bigger number. Before the price the only cost was the drive there, and a player on a fifth of their
HP with time in hand got a whole car back for fifteen seconds of driving. $25 is more than a median
fare early in a run and less than one by the last shift. Like the burger, an empty till pays what it
has and is never refused.

**Under `?garage=classic` it is refused on an undamaged car.** There is nothing to fix, and a visit holds every clock on the board
— a free one is a pause button with a garage on it. Refused while anything else is driving the taxi
(the drive-through) and while the depot is busy, which covers the run's own opening.

**A rider waiting in front of it does not hide it.** A rider's tap target is an invisible quad
11 screen units across (`geometry/marker.js`), and on a corner in front of the depot it covers
half the building's front. `choosePick` in `game/pick.js` lets an invisible stand-in yield to the
first *drawn* surface along the ray when that surface is the depot (or the burger joint) and the tap
would be taken; the rider's own figure, crystal and disc are drawn, raycast and tagged as the
rider's (`stampFareMarker` in `game/fares.js`) and in front, so they still mean the rider. Every
marker's `postGroup` carries its kind so a pad or a parcel on the corner counts the same way. While
a repair would be refused — undamaged car, rider aboard — the margin stays the rider's, since the
alternative is a tap that does nothing. History:
[repairs at the depot](gameplay-history.md#repairs-at-the-depot).

**Refused with a rider aboard.** A fare doesn't ride along to the garage — and before this rule they
did, with the visit's held clocks freezing the very countdown in the back, so a damaged car could
buy ten seconds on a running fare. Drop them off first.

**It drives in nose first, not in reverse.** The literal reverse of the opening is the taxi backing
in, and backing in means stopping on the live lane past the driveway first. A staged car is invisible
to the lane bookkeeping (see the note at the top of `game/drivethru.js`), so anything behind the taxi
would drive straight through it while it stood there. Turning in off the lane clears the carriageway
in about half a second, the same trade the drive-through's entry arc makes. The car is then put on the
opening's start pose facing out, under the black and behind the shut door. The entry path is the
exit's fillet mirrored about the driveway; the probe asserts the mouth is exactly where `placeCar`
has the car on the merge lane.

**Nose-in, it parks at the back of the bay, and switches its lamps off.** The first cut parked it
on the opening's own spot, which put the tail 0.25 behind the curtain — inside the bloom's depth
bias (0.28, `DEPTH_BIAS` in `game/bloom.js`), so the brake lamps, lit at any standstill, glowed
straight through the door as it came down. It now parks 0.25 off the back wall instead (tail 0.64
behind the curtain), and `stageLampsOff` in `sim/traffic.js` takes the brake lamps down once it has
stopped — a loose rear lamp hangs on a 0.6 wire, so distance alone is not enough margin.

**The destination is a lane — either side of the road**, for [the burger run's
reasons](#the-burger-run). The driveway can be reached two ways: a right turn off the near lane of
the road the door faces (running +Z, the one the opening merges onto), or a left turn off the far
lane, across the near one. The run asks `findRouteOnto` for each and takes the cheaper, with a
quarter-block handicap on the left for the wait it may cost, and the band is trimmed at whichever
mouth it chose by `endAt`. The left is a quarter circle the two lane centres wide, coming out square
across the near lane and then straight over it to the kerb (`entryPath(site, 'far')` in
`game/opening.js`). A main street has no left in, because the planted median is in the way.

**The left waits for a gap.** Once caught the taxi is out of the traffic model, so nothing on the
near lane can see it crossing. While it is still on the far lane it is an ordinary car, so the run
holds it on the brake short of the mouth until the near lane is clear 22 units back and 3 ahead of
the driveway (about what an oncoming car covers at cruise while the taxi gets across), and cars
behind queue on it. After 6 seconds without a gap it gives up and drives on.

The taxi stays in the traffic model right up to the mouth and is caught on the frame it reaches it
— a taxi that went past, boosting or weaving wide, is sent round for one more go, by whichever side
is cheaper from there. The same identity rule as the burger holds too: anything else
the player aims the taxi at takes the wheel back — including a rider boarding en route, who is
dispatched to their drop-off and ends the trip there (the burger run hands the wheel back to the
joint; the depot doesn't, because a repair is refused with anyone aboard). A taxi already turning
into the driveway when the pickup lands finishes its visit and drives the drop-off on the way out.

**The job comes back on the way out**, on the frame the car is back in the traffic model rather
than when the camera lets go — the handover is 5.5 units short of a junction, and a car with no
route there turns at random. A rider aboard outranks whatever was remembered at the tap
(`resumeJob`, shared with the burger run). A tap on a rider *during* the visit stands: `stageCar`
never saw that route, and the lane it was planned from is the one the car is released onto.

**Loco Mode is dead for the whole visit**, and `taxi.boost` is forced off while the car is staged —
boost's one-second cooldown tail outlasts the turn-in, and `sim/collisions.js` charges hits off
that flag, so a car arriving on the gas could otherwise wreck on the kerb it was driving over. The
unarmed shove is closed on `staged` for the same reason: a cut scene owns the taxi's position.

**A tap skips it** — the opening's own cut to black (`game/wipe.js`), with the visit landed
underneath: fixed, back on the lane, the job handed back and the $25 charged, exactly as the end of
the sequence would have. With one exception, which is why it is not the opening's `window`
listener: the board is live during a visit (only its clocks are held), so a tap on a **rider, a
drop-off or a package** keeps meaning that and plans the job the car comes back out to. Anything
else — the sky, the depot, the taxi — skips. It is wired at the top of the picker in `main.js`
(`JOB_KINDS`) and on `click` rather than the opening's `pointerdown`, so a drag across the map
during a visit is not a skip either.

## The brake

The **Brake** pedal: a round red button two thirds the size of the gas (66px against 100px), to its
left on the bottom edge, the two centres on one line. Hold it and the taxi hauls itself to a stop
wherever it is; let go and it drives itself again, because driving itself is the game's resting
state and the brake never took that away — it only outranked it while held. The physics is in
[traffic.md](traffic.md#the-brake-pedal); this is what the player touches.

**It costs nothing and cannot run out.** No meter, no fuel, no cooldown, nothing to earn — which is
why it carries no gauge. A dial on it would promise a resource that isn't there.

**Red, and smaller.** The same hold-to-hold contract as the gas, the same `touch-action: none` and
art-in-a-`pointer-events: none` iOS suppression (see [above](#crazy-taxi-mode)) — so colour and size
do the work of telling the two apart at the edge of vision, where this pedal is while the player is
watching the road. Held, it lights (`.is-on`, a touch brighter) rather than dimming: it is a brake
*light*, and the taxi's own lamps are coming on out on the road at the same moment.

Both pedals are independently `position: fixed` rather than flex children of a row: the gas at
`--gas-left` (half the viewport less its radius), the brake at `--gas-left` less `--pedal-gap` and
its own width, raised to share the gas's centre line. A wrapper would put a new element between
`#boost` and the viewport, and the gas is measured (the tutorial aims its third bubble at its
`getBoundingClientRect`), animated (`translate` on the HUD entrance) and pressed through pointer
capture. History (the 60/40 pill row): [the brake](gameplay-history.md#the-brake).

**The row sits on one inset, and that inset is derived rather than typed.** The gap the player sees
at the bottom is the constant plus `env(safe-area-inset-bottom)` — 26px on a desktop and 60pt on a
notched iPhone, from one declaration. So `--ctl-inset` halves the *sum*
(`(26px + var(--safe-bottom)) / 2`), which is 13px on a desktop and 30pt on a phone. 30pt still
clears the home indicator's ~21pt of edge protection, which is why the bottom may spend part of the
safe area rather than sitting on top of all of it. The rider-finder chips, the taxi finder and the
coach bubble are all stacked on `--ctl-bottom` and `--ctl-h` rather than placed on their own, so the
whole bottom cluster moves together.

**Last pedal pressed wins.** Pressing the brake releases Loco Mode and pressing Loco Mode releases
the brake, so a two-thumbed player never ends up spending fuel against a speed target of zero — the
tank keeps whatever is left in it. The sim doesn't depend on that arbitration: hold both by any
means and the brake still wins, because it replaces the target the boost ceiling would have set.

### The bootleg: boost, then brake twice

`game/bootleg.js`, `spinTaxi` in `sim/traffic.js`, wired in `holdBrake` in main.js. In Loco Mode, tap
the brake twice within 350ms and the taxi turns 180° onto the far lane, with a screech, a jolt of
shake, a haptic buzz and four-wheel rubber. There are two cuts of it:

- **The handbrake turn** (default; `handbrakePath` in `sim/traffic.js`). Path-first: the car's centre
  drives a hairpin, a run on down the road as far as its speed carries it (0.35 units per u/s, up to
  5 units into the junction ahead), a round bulb across, and back out along the far lane. The body
  points along the path plus a slip that builds as the handbrake goes on (up to ~49°) and lets go
  by the exit, never turning back. Timed off the drift: it goes in at the speed from *before* the
  combo's first brake tap and holds it all the way round (0.5-1s), throwing tyre smoke, and lands
  on the drift's tier-1 exit kick and carry, flame bark and all, but no fuel refund. The kick is
  automatic: a version that made Loco earn it was tried and Tyler preferred it on every landing.
  No slow-mo, by Tyler's call: the move is a quick reversal, not a cinematic one.
- **Classic** (`?uturn=classic`): the first cut, an angle choreographed over 0.76s with the
  position slid underneath; see [history](gameplay-history.md#the-bootleg-boost-then-brake-twice).

It exists because a chase gave the player nothing to do but hold the gas pedal. In a getaway the cut-off
cops are in the junctions *ahead* (see [the chase](#the-chase)), and a 180 puts every one of them
behind you.

- **The combo checks Loco Mode as *engaged*, not held.** The first tap is an ordinary brake and
  releases the gas pedal (last pedal pressed wins). The gas's one-second tail (`BOOST_COOLDOWN`) is
  still engaged at the second tap, so that is what the combo reads. B pressed twice does it on a
  keyboard.
- **There is no clearance test.** The cop's U-turn (`uturnWindow`) waits for a narrow window and a
  clear road, which suits a car the collision pass does not test. The taxi *is* tested
  (`sim/collisions.js`), so whatever it spins into is a bump it pays for. Doing it in traffic has a
  cost, and that is the cost.
- **A combo that lands mid-junction or mid-overtake waits** up to 0.7s for a straight lane. At
  chase speed the taxi is crossing a junction a large share of the time, and refusing those taps was
  the commonest refusal in a bot sweep.
- **It lands short of the stop line ahead.** The landing point is clamped to stop short of the far
  lane's stop line. That line belongs to the junction behind the taxi, and landing past it would run
  the light (see CLAUDE.md).
- **The brake is ignored until it comes back up.** The second tap is usually still held when the
  spin lands, and braking then would stop the taxi broadside.
- **It is refused on arterials, on bridges and below 4 u/s.** An arterial's centreline is a planted
  median, and a bridge deck is arched. A refused combo is simply a brake. `tools/probe.mjs` spins
  the taxi on every lane: on its seed, 106 lanes spin and 26 refuse (20 median, 6 bridge).

### The drift: Loco, tap the brake, Loco again

`driftTaxi` / `kickDrift` in `sim/traffic.js`, wired in `holdBrake` and `holdLocoMode` in main.js.

**Only the combo slides.** Through a drift the nose swings ~31° past the heading on a spring
(`DRIFT_ANGLE`, render only; the front wheels countersteer) and rocks back once on the exit, and
all four wheels mark the road. A plain Loco corner keeps its lean and rear rubber, so the combo is
easy to tell from simply holding the gas. Corner speeds are the same either way — a left at the
boost cruise, a right at 0.75× — because slowing every corner to make room for a reward was a
bummer.

**The move is a combo for an exit kick.** Holding Loco into a turn, tap the brake in the last 0.6s
of approach (never under 8 units) or the first 35% of the arc, then get back on the gas before the
arc is over. The taxi comes out at 1.4× the boost cruise (`DRIFT_EXIT`, 30.9 u/s; 1.2× read as too timid), put on in one
frame and held for 0.6s, straight on through the next junction if the route goes that way (dropping
it at the junction cut every kick to ~0.4s, the time a 31 u/s car takes to cross the ~12-unit exit
lane) and ended by a real turn or the brake. The slide — screech, four-wheel rubber, swing, the
cruise held round the corner — starts on that second Loco press, not on the tap.

The kick has to read at a glance, and a buzz and a shake alone did not: the first playtest could
not tell when it had worked. It now says so with the tailpipe flame splitting into two longer
violet barrels (`locoFlameDrift*` in palette.js, so it is a different fire from the ordinary
orange one) for as long as the kick holds (`surge` in `game/locoflame.js`), a bark of fire, the Loco
whoosh, a bigger jolt, and the gauge filling. (A "DRIFT BOOST!" word off the roof was tried and
cut.)

**Kicks chain, up to three** (`DRIFT_CHAIN` in sim/traffic.js). Start the next drift within 2.5s
of the last kick running out and land it, and it comes out a tier harder: 1.4×/0.6s, 1.55×/0.75s,
1.7×/0.9s (30.9, 34.3, 37.6 u/s), the flame and the jolt 1.3× and 1.6× bigger, and the flame
cooling from violet to blue to teal (`locoFlameChain*` in palette.js). The window lapsing, a
tap with no kick after it, or any HP lost since the last kick puts the next one back at tier 1.

**A landed kick refunds a sixth of a tank** at tier 1 (`DRIFT_CHAIN.fuel`, the same as a parcel),
a ninth at tier 2 and a twelfth at tier 3 — a harder kick on the full refund is a boost that never
runs out. So a player
running low can drift their way to a drop-off. It needs *some* fuel to start — the combo is a
Loco press — and a kick costs well under a second of Loco against the 2.5s it pays, so chaining
corners is net positive. That is deliberate: it is the skill being paid.

- **The tap alone is a brake.** At 13 u/s or more (`DRIFT_MIN_V`, so only off the gas) with a
  real turn within reach it *arms* a drift (`driftTaxi`), and nothing else: the brake sound, the
  rubber and the deceleration are an ordinary press's, and held, it stops the car. A tap that
  started the slide read as the brake giving the car a shove (Tyler, 2026-10-07). Only a kicked
  drift (`driftHolds`) slides, holds its speed and is deaf to the pedal.
- **A thumb sliding back onto the gas pedal releases the brake,** which is the pedal slide doing what it
  always did, and is how the kick press takes the car back off the brake.
- **Two taps are still the bootleg, near a corner or not.** The first tap is the same in both
  moves, so only the second input decides: the gas pedal is the drift kick, a second brake tap inside
  the bootleg's 350ms window drops the drift and spins (buffered past the junction, as any combo
  landed mid-junction is). Away from a turn the bootleg is untouched.
- **No clearance test**, like the bootleg: what the swung tail hits, the collision pass charges.

A prototype: every number is a first guess. `tools/probe.mjs` drives every turn off every lane with
the combo, with the tap alone, with the gas pedal simply held and with the brake held, and checks the
kick lands, the tap alone neither slides nor gains speed, a plain Loco corner does not slide, and the swing settles
within a second.

## The pedal slide

The bottom row is two round pedals — an orange gas button 100px across, dead centre on the bottom
edge, and a red brake two thirds its size to its left, the two centres on one line so a thumb slides
straight across. (The ⏸ is up in the top-right corner, on the cash total's row.) Their depth is two
discs: a dark base, and the face drawn smaller and higher on it, so the base shows as a crescent
underneath and reads as the side. A held pedal **sinks** into its own outline: the silhouette and
the hit box stay put while the face drops 5 of the crescent's 12 units into the base, its filter
adds a dark inner shadow from the top edge, and the icon drops with it (the "The press" rules in
`index.html`). Squashing the whole pedal instead would move the cap away from the fuel gauge
hugging it. It sinks for the Space and B keys too, off `boost.state.held` and the brake's `is-on`,
not only under a finger. An empty tank greys the gas out.

**The fuel gauge is an arc over the gas pedal**, where the thumb spending it is. A
tachometer-style band (`#boost-meter` in `index.html`, shaped by `game/fuelarc.js`) runs round the
button, from just under its centre on the left, over the top, to the same height on the right. Fuel
fills from the left end, so holding the gas sweeps the front back from the right, over the crown,
and down to the left. The band is an even 16 units wide, and a thin white glint sits across the
fuel's front whenever there is any. A stroke can't taper, so the track and the fuel are filled
outlines, and `main.js` rewrites the fuel's outline whenever the level moves. The band's inner edge
holds a fixed clearance off the pedal's black outline all the way round, and the width grows
outward; the probe checks the clearance and the matching end heights. The gauge rides in with the
pedals on `pedals-ready`, not with the top HUD, and the boost sparks land on its crown. The trade: a
thumb on the pedal can cover part of the arc, and the last of the tank drains into the lower-left
end, which is the part a thumb coming in from that corner is most likely to be over. History:
[the pedal slide](gameplay-history.md#the-pedal-slide).

The row is **one control surface, not two buttons**. A thumb that goes down on Loco Mode and
slides left onto the brake hands the car over as it crosses, with no lift in between, and sliding
back hands it straight back. On a phone that is the difference between "press the gas, let go, find
the brake, press the brake" — four beats, two of them spent with the taxi doing neither — and one
continuous movement of the thumb that is already down there.

Nothing about the pedals changed to allow it. They already arbitrated (above), so a handover
mid-gesture is the same transition a two-thumbed player was already making; what was missing was a
gesture that could reach both. `holdLocoMode()` and `holdBrake()` now each report whether the pedal
actually went down, and "The pedal slide" in `main.js` is the ~60 lines that drive them off one
pointer.

**Coordinates, not event targets.** A press captures the pointer to the button it started on, so
for the rest of the gesture every move is delivered *there* whatever is under the finger — which is
what makes a hold survive a wandering thumb, and what makes hit-testing the event target useless.
The gesture hit-tests the point against two zones instead. They are measured on the press and
then left alone: both pedals change shape while held (the press), and re-measuring per move would let a pedal's own animation move the boundary under a finger that
never moved. The rectangles are grown into zones first (below).

**The zones are bigger than the buttons.** Each pedal takes a thumb `--pedal-reach` (20px) past
its drawn edge, on the first press (a `::before` on each button in `index.html`) and during the
slide (`game/pedalzones.js`, which reads the same CSS variables). On the two facing sides the reach
stops `--pedal-deadband` (8px) short of meeting in the middle of the 22px gap. Tyler, drifting
one-thumbed (2026-10-08), had the thumb slip on the way back from the brake and the car stop: with
the zones at the buttons' edges, a thumb that came back 5px short of the gas sat in the brake's slop
and the brake stayed down, which a real touch on the built page reproduces. Now it takes the gas.
20px is the most the gas can reach upward without taking taps meant for the rider chips and the
taxi finder, whose bottom edge is `--ctl-h + 20px`.

**Two different thresholds, on purpose.** Claiming a pedal means being *inside* its zone; dropping
one means being `PEDAL_SLOP` (16px) *clear* of it. Coming off the row entirely has to let go, and
equal thresholds would put a boundary under a resting thumb that a pixel of jitter could cross twice
a frame. A fresh press of Loco Mode is not a quiet event: it fires a wheelie, a flame burst, a
launch skid and a haptic tick, and brake, Loco, brake inside 350ms is a U-turn. The deadband between
the two zones is where a still finger sits, keeping whichever pedal it already had. Sliding off the
end of the row is therefore also how you let go of a pedal without lifting.

**One pointer owns the row.** A second thumb landing on the other pedal takes it over, which is the
game's own last-pedal-wins rather than a special case, and the first thumb's eventual lift then has
nothing left to release. An empty tank is the one case where the claim and the press come apart:
the gas pedal is dead under a thumb that has plainly arrived on it, so the claim moves (the brake beside
it lets go) and nothing is pressed or painted.

**The press never follows `:active`.** The browser pins `:active` to the button the pointer went
*down* on and leaves it there however far the finger travels, so a slide would sink the pedal the
thumb has left and leave the brake it is standing on looking up. An `is-held` class carries the
press on whichever pedal is actually down.

**Everything after the press listens on the window.** Capture normally redirects the rest of the
gesture to the button it started on, and a listener there would be enough — but only while the
capture holds. It never takes for a synthesised pointer, and it is dropped outright when the
capturing button leaves the screen, which is exactly what a run ending under the player's thumb
does (`body.game-over #brake`). A `pointerup` on a hidden element is not something to hang a stuck
pedal on. A pause and a `blur` drop the gesture too, for the same reason they drop the keyboard's
holds.

Four checks in `tools/smoke.mjs` drive it with real CDP touches — an untrusted `PointerEvent` has
no pointer for the browser to capture — stepping along the row rather than jumping, so the moves in
between are tested against the pedal they land on.

**On a keyboard, hold B.** One key over from the bar, through the same `holdBrake()` / `releaseBrake()`
the button uses. `keyIsSpokenFor()` — the same guard Space uses, now taking the button it should
exempt as a parameter — keeps a `b` typed into the initials field from driving the car, and the
Home Screen tip and the pause both outrank it exactly as they do the spacebar. `blur` drops the
pedal for the same reason it drops the boost: a keyup that lands on another window never arrives,
and a brake held by a window with no keyboard is a taxi stopped in the road with nothing on screen
saying why. A pause drops it too — the veil swallows the release.

**Skid marks, on all four wheels.** Every other thing that marks the road in this game comes off the
driven wheels: the launch chirp, the rubber through a boosted corner, the overtake's two lane
changes. A car standing on its brakes has locked the front pair as well, and two streaks read as a
car still under power, so the brake stamps front and rear — off the anchors the wheels are actually
built at (`TAXI_FRONT_*` / `TAXI_REAR_*` in `geometry/taxi.js`). Marks are spaced by distance
travelled like every other trail, so the streak thins as the car slows and **stops exactly where the
car stopped**, which is the whole picture the effect is drawing. One pair is stamped on the press
itself, because the 0.42-unit spacing cannot produce anything until the car has moved and the
streak would otherwise start a stamp late. Below `BRAKE_SKID_V` (2.5 u/s) nothing is laid at all —
at a walking pace it would be a stain rather than a skid. Dust comes off the tyres on the same
terms, for the same reason: traction has broken, and a locked wheel throws as much off the road as a
spinning one.

## Pause

`src/game/pause.js`, styled in `index.html` under `#pause` / `#pause-veil`. The ⏸ is a bare glyph
in the top-right corner, on the cash total's row (Tyler's HUD shuffle, 2026-10-05). It arrives with
the rest of the HUD (see [the HUD arrives afterwards](#the-hud-arrives-afterwards)) and it is gone
once the run is over, because a paused ending is not a thing.

**It stops the whole frame, not just the clocks.** `main.js` returns out of `frame()` before any
`update()` while it is set, so the traffic, the signals, the fare deadlines, the sky and the boost
tank are all where the player left them. Compare the two holds that already existed: the tutorial's
`fares.setPaused` and the Home Screen screen's `state.holding` both park the *fare loop* while the
city keeps driving, which is right for something talking over a live game. A pause that did that
would hand back a junction with a car in it that arrived while nobody was looking.

Three details in that early return are load-bearing:

- **The frame is still rendered.** `preserveDrawingBuffer` is off, so a resize or a rotation with
  the veil up repaints the canvas from an empty buffer — the city would blink out and stay out
  until the player resumed. One static render per frame is the cheap way to be right through both.
- **`clock.getDelta()` is still read**, above the return. It measures from its own last call, so
  skipping it would hand the first frame after a resume the whole length of the pause. The 0.05s
  clamp caps that — it is there to survive a stalled tab, not to license stalling on purpose.
- **A held boost is dropped** on the way in. The veil takes the pointer release the gas pedal was waiting
  for, so without it the run would resume into a boost nobody is holding.

**The screen is the title screen's menu**: "Paused" as a small header set like the title's
"‹ Back", then **Resume**, **Settings** and **Quit** as plain white words. Settings is the title
screen's own page (both build it from `game/menupage.js`, and `index.html` shares the styles under
`:is(#title-screen, #pause-veil)`) minus Tutorial tips, which are read once on Play and would change
nothing mid-run. Back or Escape returns to the pause menu; every pause opens on the menu. **Quit**
abandons the run — no score is recorded — and puts the title screen back up over the same city,
on the same page ([Play again](#play-again)); `?rerun=classic` reloads onto the title instead.

Only Resume resumes — a stray tap elsewhere on the veil must not drop the player back into
traffic — and it resumes on `pointerdown` rather than `click` — the release then lands on the canvas
with no `click` synthesised after it, since the two ends of the gesture are on different elements,
which is what stops the tap that resumes from also dispatching the taxi at whatever it was over.
Escape and P toggle it from a keyboard.

## The run-end screen

`src/game/runend.js`, styled in `index.html` under `#run-end`. The run ends four ways — [the
shift](#the-shift) running out, a fare's clock hitting zero (aboard, or the third
[strike](difficulty.md#strikes) on the kerb), a collision, a police bust — and all of them land on
the same screen: a title, the reason, the run's three stats (**Cash**, **Max combo**, then **Rides**
on a shift or **Time** on the endless run), the [high-score table](#high-scores), and **Play again**.
The title is set by the caller, so the shift reads **Shift Over!**, a timeout **Fired!**, a
collision **Wrecked!**, and a police bust **Busted!**.

**On a short landscape screen it is two columns** (`orientation: landscape` and under 600px tall,
which is where [Joystick mode](#steering) puts the phone): the polaroid, title and
reason on the left, the stats, initials prompt and table on the right, with "Tap to continue" under
the right half. Stacked, a 390px-tall phone ran the five-row table down under the hint. runend.js
builds the card as two halves (`.run-end-lead`, `.run-end-side`) that are `display: contents` in
portrait, so the portrait layout is unchanged. The [New Move card](#new-move-unlocked-the-overtake-u-turn-and-drift-cards) that can follow
does the same: print on the left, eyebrow, name and keys on the right.

All three also **hold the screen back for a beat** while the camera pulls into whatever ended the run
— the wreck, the cruiser, or the corner a fare's clock ran out on. See
[the closing shot](rendering.md#the-closing-shot) for the framing and the three sets of numbers; the
one thing that belongs here is that a timeout's shot is of the **drop-off the taxi never reached**,
which is the only place in the game where the answer to "what went wrong" is somewhere other than
where the taxi is standing.

### The iris

**Every run closes on an iris** (`game/iris.js`; Tyler, 2026-12-05: "instead of a Polaroid do a looney
toons circle zoom in"). The screen goes black from the edges in, leaving a circle on what ended the
run, holds on it for 450ms (settling 6% tighter, so it reads as a held look rather than a stall),
pinches shut in 200ms, and the card fades up out of 100ms of black. A tap anywhere skips to the card.

**On a wreck it closes in step with the crash's slow motion** (Tyler: "the zoom in needs to be much
slower… sync it with the crash slow-mo"). It runs across the replay's last cut, the quarter-speed one,
driven by that cut's playhead in sim time, so the circle shrinks as slowly as the blast plays (~3.4s
of wall clock, most of it after the hit) while the cut's own camera pushes in from 11 to 9. It reaches
the hold as the cut stops, and the replay holds its last frame for the iris's hold and pinch
(`lastHold` in game/replay.js), so the cut ends on black instead of handing back to the live camera.
The circle is centred on the **taxi's mesh**, re-read every frame, so it follows the cab as it slides and spins through the cut (the impact point sat a car's length off it). A bust, a timeout, or a replay tapped past before its last cut
runs the same curve on its own clock instead, closing over 1800ms while the closing shot's camera
pushes in to 0.62 of its zoom.

It is a CSS mask rather than geometry: one fixed `#iris` div at z-index 29 (over the HUD, under
`#run-end`) whose background is a radial gradient written every frame — nothing in the scene, and
nothing to compile on the frame a run ends. The centre is re-projected each frame because the camera
is still moving, and the hold radius is 4.4 **world units** rather than pixels, so it frames two
crumpled cars the same on a portrait phone and a landscape one. Skipped under reduced motion.

**The card opens on a still of the frame the iris closed onto** (Tyler, 2026-12-21: "still frame
the zoom in and place it here below the wreck text… a cut of the game and you can see the car
wrecked, and then on the right we show all your scores"). The first frame the circle is down on its
subject is grabbed off the canvas (`PHOTO.HOLD` in game/polaroid.js, which outranks every other
grab), cropped to a 16:10 box centred on the circle and 2.6 hold radii tall, so it shows the wreck
pushed in with a little of the street round it — the iris is CSS, so it is not in the picture. It
sits under the reason as a flat cut of the game (no paper, no tilt, 12px corners), and opens out of
the black as a growing circle, the ending's iris played backwards. On a landscape phone it takes most
of the left half (~280 × 175) with the stats on the right. Every ending gets one — a bust or a
timeout frames the closing shot the same way — and a skipped iris or reduced motion falls back to the
replay's or the closing shot's frame, centred. `?wreckstill=classic` is the card with no picture, as
the iris first shipped; `?iris=classic` is the old ending: no iris, and the polaroid below over the
title.

### The highlight reel

**A second after the still opens, the run's best moves play in its frame** (`game/highlights.js`,
`game/reelframe.js`; Tyler, 2026-12-25: "capture a few cool moves (max air, close calls, cool drifts)
and then cut them together in a cool short montage"). A lap is 5 to 10 seconds however many shifts the run
lasted (Tyler, 2026-12-29: "we need to trim the highlight reel to something like ~5-10s max; and this means it
needs to include only the coolest shit"): `REEL_MAX` 7.5s of cuts, slow motion counted, then the still of the
ending for 1s, and round again for as long as the card is up. A cut is at most 1.5s and the one it ends on 2.2s, drawn in
round their peaks; worst first, so it builds. A tap on the frame plays it full screen, with no words over it and a white ✕ at the top right, and a tap there goes back to the card. It
covers every ending, not only a wreck. A run that did nothing worth showing keeps the plain still, and
so does `?reel=classic`. Under reduced motion it waits for the tap.

*What counts.* Something the player did, not something that happened near them (Tyler, 2026-12-26:
"just driving near cars though is not a highlight moment"):

| Move | Is | Scored by | Caption |
|---|---|---|---|
| Crushin' It | a flight that came down on a car | height, +0.5 and 0.1 more for each car after the first, up to three | how many cars, or the height it came from |
| Lost the cops | the closest shave of a chase the taxi got away from: a cop within 7 units, 1.5s or more into it (being spotted happens beside one), if there was one. Being lost is an empty road, so the shave is what is shown, lifted off the tape as it goes by and held until they are lost | fixed, 1 to 1.15 off a patrol and 0.25 more off a robbery | how long the chase was |
| Drift to Big Air | a big flight within 0.8s of the end of a slide. It takes the drift's own clip back | height + 0.3, always over the drift | the apex in feet |
| Big Air | a flight; a flat hop off an arch is too low | height over ten: an arch is 1 to 1.2 | the apex in feet |
| Ejected | the wreck, when it threw the driver through the windscreen. Always in, always last, and longer than a cut (2.8s): the camera leaves the fire and goes down the road with them until they land | not scored | speed |
| Drift boost | a slide that paid its exit kick (Chromies only), slowed down on the kick | 1, +0.12 for each step up the chain and each level of charge | the widest angle |
| Mega Air | a big flight off the drawbridge, which flies flatter than an arch's | as Big Air, +0.7 | the apex in feet |
| Buzzer beater | a drop-off the shift's quota needed with 5s or less on its clock | 0.85, or 1.3 if it was sideways: any shift can end on one | the seconds left |
| Drift drop-off | a drop-off within 0.8s of a slide, on either side of it (the rider is out as the taxi enters the corner, often before the tail lets go) | a hair over the drift itself, at least 0.95 | the fare |
| Drift | over 20° between the nose and the way the car is going, for 0.35s | angle × time × speed, 0.8 at most (Loco round a flat corner slides ~45° unasked) | the widest angle |
| Rider knocked loose | a robo-taxi rammed with a rider in it | fixed, 0.9 | speed |
| Oiled a cop | a cop spinning out on the taxi's oil slick, the cop in the picture too | fixed, 1.15 | speed |
| Close call | under 0.65 units of daylight at over 13 u/s of closing speed, *steered*: the stick moved 12° or more round it, and the line the taxi was on 0.25 to 0.9s before would have hit, or it went by mid drift | how close × how fast, ×0.85 | the gap |
| Threaded | the same daylight to a car on each side within 0.45s, with the stick moving | as a close call, ×1.25 | 2 cars |
| Scrape | a hit under 0.6 of the taxi's speed into the other car, that did not stop it and is not followed by another within 0.6s | speed | speed |
| Roadworks | the first barricade of a closed street | fixed, 0.5 | speed |

Close calls need a stick, so tap-a-rider mode has none. Left out on purpose: the boxing glove, the goose
and the magnet, which do their work by themselves.

A bump takes back the close call or the drift it lands in. A move the wreck cuts short
ends where the run did, so no clip runs on into the fireball. The best four are kept, a second of the same
kind at 0.62 of its score and a third at 0.4, so ten close calls do not crowd out the one drift. Of those, only
what is worth 0.6 of the run's best goes in, though there be room: four big jumps make two cuts. Fewer than
three cuts and the best is shown again from another side, tighter.

*The wreck's clip* is the only one taped after the run is over. The tape stops for the crash replay and goes on when it
hands back (`tape.resume`), behind the closed iris, until the driver has landed; the driver, the shells and the glass
are scrubbed to its clock as the replay scrubs them. A wreck that threw nobody is left out: the replay has just shown it
three times.

*It is the tape, not video.* Each clip is a stretch lifted off the [crash replay's](rendering.md#the-closing-shot)
recording (`lift` in game/replay.js), copied four samples a frame just after the move ends, 1.5 to
2.8MB each. So it is redrawn by the game from new angles: the view that sees the most of the move
(buildings and the L's deck counted), from as low as 17° for a flight, with the playback dropping to 0.2 to 0.4 speed on the peak. The
reel's tape also holds the drawbridge, the boats and the L, which the crash replay had no need of. The riders are on it
too, so a drop-off has somebody getting out of it, and so are the taxi's and the racer's exhaust flames and the crate truck's deck (a mesh riding the truck's matrix: off the tape it hung in the air where the truck had got to); pins and the route are hidden; rubber on the road and anything smashed are as the run left them, and a car the
taxi landed on is simply gone under its fireball.

*In the frame* the city is drawn to the game's own canvas behind the blackout, shrunk to 800 × 500
while it plays, and copied out the way the still is. Full screen, the card and the iris step aside. The
world is frozen while the reel is up, as it is for the replay, and handed back before a New Move card
films over it or the next run starts. The native app has it too ([native.md](native.md#the-highlight-reel-port-of-1006)).

### Sharing the reel

**The photo on the front page and the full-screen reel have a Share button** (`game/reelshare.js`; Tyler,
2026-12-29: "I'd love to explore a share feature so players can save their reel to social… Probs needs a lil rocket
rides watermark to bring folks to the game"). It makes one lap into an mp4, 1080 × 1920 at 30 a second, in colour, with
"Rocket Rides" in white, a little see-through, in the bottom right corner and nothing else on it (Tyler, 2026-12-29:
"a simple white text, slightly opaque watermark that just says Rocket Rides"; what it replaced is in
[gameplay-history.md](gameplay-history.md)). Then a second tap hands it to the phone's share sheet, or saves it. Two taps because
a browser only opens the share sheet inside one, and the first has run out by the time the video is made.

Nothing is recorded off the screen and nothing is uploaded. The game draws the lap again a frame at a time at the video's
own size (`filming` in main.js holds the frame loop), and each frame is encoded on the device with WebCodecs and packed by
`mediabunny`, which is only fetched on the tap. A browser that cannot encode video (Firefox on Android) has no button, and neither has the Apple TV.
The video is silent. `?reelshare=classic` takes the button away. The iPhone app makes the same video with the phone's own encoder and opens the sheet itself when it is done ([native.md](native.md#the-highlight-reel-port-of-1006)).

### The polaroid

*Under `?iris=classic`.* **Over the title sits a polaroid of the ending** (`game/polaroid.js`;
`?gameover=classic` is the card without it). A wreck's print is a frame from the [crash replay](rendering.md#the-closing-shot)'s last
and tightest cut, `PHOTO_AFTER` (0.14 sim seconds) past the impact, with the fireball over both
cars — or the last frame that cut has, if the live beat recorded less than that past the hit. A
replay tapped past before its last cut keeps the live beat's last frame instead, pulled in on the
wreck and taken as the replay cuts in. A bust or a
timeout has no instant to pick, so its print is the frame the pull-in ended on, drawn again as the
card comes up. Whichever it is, it is a centred square of the game's own canvas, copied in the same
task that drew it (the canvas is not `preserveDrawingBuffer`) into a 360px 2D canvas.

The print drops on a beat ahead of the title, tipped 4° in a cream border with the deep bottom lip a
polaroid has, and then **develops** — washed out and grey to full colour over 1.6s. It is sized off
the viewport height like the rest of the card (`clamp(88px, 18vh, 160px)`), so a landscape phone gets
a small print rather than a title pushed below the fold.

**The foot of the screen is held for "Tap to continue."** The hint is pinned to the bottom of the
blackout, out of the card's flow, so the card keeps a band of bottom padding the hint's height and
centres itself in what is left above it; with five rows of table up, the last row clears the hint
on an iPhone SE as well as a Pro Max. The list does not scroll on purpose: the whole blackout is the
tap target, and a swipe that scrolls is also a tap that leaves. `?runendfit=classic` is the old
layout (a 190px print, wider gaps, no band), where the table ran under the hint on a phone.

It is a **full-screen blackout**, not a modal over the city: a blurred card's edges would be the
loudest thing on the screen. Blacking the whole viewport out puts the run's numbers on nothing at
all, which is what makes them the ending rather than an overlay on one.

There are three rows, **Cash**, **Max combo**, then **Time**. Each rider's clock is budgeted off the
work the fare takes ([difficulty.md](difficulty.md)), so how many fares a run carried and how far up
the ramp it got both mostly restate how long it lasted, and near-synonyms would bury Cash, the one
number the table ranks by. Cash comes first for that reason. **Max combo** is the highest the
[combo meter](#the-combo-meter) reached in the run (`combo.state.best`), written the way the meter
writes it ("2.5x"). It is not a synonym of anything: it is the only row about how the run was
driven rather than how long. A run that never landed a combo shows **1x** rather than dropping the
row, so the card is the same shape every run. History:
[the run-end screen](gameplay-history.md#the-run-end-screen).

The stats are **one row each, label and value side by side**, in the *same* size and weight: the
label in yellow, the value in **white**. A small grey caption over a big yellow number made the
label read as chrome and the number as the content, when the pairing is the content; matched type
makes each row one phrase — "Cash  $412" — and the white value is the answer to the yellow
question.

They are **counted out one row at a time**: the label drops in and settles, *then* its value
appears and counts up from zero (0.46s), lands with a pop, and only then does the next label
arrive. Three rows take ~2.7s; a tap lands every number at once. `PACE_COUNTED` in
`game/runend.js`; `?statcount=classic` is the older, quicker pace in yellow.

It reads as a **ledger**: label pinned to the left edge, value to the right, on a `1fr auto` grid
so the label column takes the slack and the values stay flush right however long the names get.
Both edges are then straight lines down the block, which is what lets rows of identically
styled text read as separate stats — centring each row on its own left the list ragged.
`.stat` is `display: contents` so its label and value become grid items of the row above; the
wrapper only exists for the reveal to animate a stat as a unit. Each entrance is anchored to the
edge its text is aligned to (`transform-origin: left`/`right`), so the label's oversized first
frame and the value's landing bump both grow *inward* rather than out past the container.

**The content container is capped at a phone's content width** — 358px, a 390px screen less its
16px gutters — so the desktop layout *is* the mobile layout. Pushing label and value to opposite
edges of a 1280px screen would strand each number three feet from its own name; at phone width the
gap is a gutter rather than a void. On a phone the rows run right out to the screen edges, which is
the layout the cap is borrowing. The title and reason are the one exception — see below — and are
free to run past this box on a wide enough title, still centred on the same axis.

**The title is the headline; the reason is a caption under it, not a second headline.** The title's
clamp was raised so "Wrecked!" reads as the loudest thing on the card, and the reason sits at a
noticeably smaller size beneath it. `matchReasonWidth` in `runend.js` caps the reason's width at the
title's own rendered width — measured, not assumed, since "Busted!" and "Three riders gave up on
you." are nowhere near the same length — and CSS `text-wrap: balance` picks the break point
inside that cap, so a two-line reason comes out as two even lines rather than a long first line and
a short orphan word on the second.

Type and rhythm scale with the viewport, off whichever axis is tighter: height for the list as a
whole (a landscape phone runs it past the fold) and width for the rows (`nowrap` would rather push a
long row off a 320px screen than wrap it). If it still
doesn't fit, the overlay scrolls — centred by `margin: auto` on the content rather than
`justify-content`, which clips its own overflow at the top, where the title is.

**Nothing appears at once.** The card is revealed as a sequence, because the version before this
one wrote a single line of `innerHTML` and the whole screen arrived in one frame — which reads as
the game stopping rather than as a scoreboard. The order is title → reason → each stat in turn →
the initials prompt, if the run placed → the table → **Tap to continue**, and each stat's label
**scales down** into place as it fades up before its value arrives. A number that moves gets read;
a number that is printed gets skipped past on the way out. The way out is last on purpose,
appearing only once the table has landed, so the player isn't invited to leave mid-tally.

**Cash counts up and the other two type out.** Cash rolls from zero with every digit that changes
fading up into its place; **Max combo** and **Time** don't count at all, they type out a character
at a time, left to right, each glyph laid out from the start so the right-aligned value never slides
(`countDigits` and `typeOut` in `game/runend.js`, `reveal: 'type'` on the stat). A combo or a clock
counting up from zero says nothing its final figure doesn't, and three rolls in a row read as one
animation.

**There is no Play again button.** The card ends on the same pulsing "Tap to continue" as the
review, and a tap anywhere (or Enter/Space) plays again, armed `HOLD_MS` after it appears so the tap
that skipped the table is not the one that reloads the run. `?playagain=classic` brings the yellow
pill back.

**The stats, the prompt and the table are one slot taking turns**, not a list that grows. `#run-end
.run-end-body` holds whichever screen is current and cross-fades to the next. Stacking them was the
first shape and it does not fit: a title, a reason, the stat rows, a prompt and five table rows is
well past what a landscape phone shows at once, and this card's whole layout exists to keep **Play
again** above the fold. Swapping also makes each beat a screen of its own, which is the point of the
sequence — read your run, sign it, see where it placed. The slot is pinned to a `min-height` taken
from the stats' own rendered height, because a card centred by `margin: auto` re-centres on every
height change, and without the floor the title hopped up and down between beats.

**The stats are counted out one row at a time**, not staggered. A row's label arrives, its number
rolls, the number lands and pops, and only after a held beat does the next label appear. An earlier
pass overlapped the rows on a 165ms stride, and with several of them counting simultaneously the
block read as one animation with numbers moving inside it — you watched the screen rather than any
single figure. `STAT_STRIDE` is now *derived*: `ROW_MS + ROW_GAP`, where `ROW_MS` is a row's own beat
(`COUNT_LEAD + COUNT_MS + LAND_MS`). "Finished before the next one starts" is therefore a property
of the constants rather than something to keep re-checking by eye.

The whole cadence is ~3.5s and lives in the timeline constants at the top of the module rather
than in CSS keyframe delays, so it can be re-paced from one place and so the sequence works for
however many stats it is handed. Playing the rows in turn roughly doubled the wait, so **a tap
anywhere skips the beat that is running** — finishing its animations and landing its numbers — and
the retry pill is `disabled` (and so `pointer-events: none`) until then, which both keeps an
invisible button from reloading the run mid-tally and lets a tap aimed at it fall through to the
skip.

**The review waits for a tap.** Once the stats have landed, the card holds on them with "Tap to
continue" pinned to the **foot of the screen** in white, pulsing a soft glow (`?gameover=classic`
puts it back over the Play again pill's empty slot, grey and breathing), and only a tap moves
on to the prompt or the table, so a run summary is not something you can miss by glancing away. A
tap *during* the count still lands the numbers, but on
the review rather than past it, and the tap that leaves is only armed `HOLD_MS` after the last
number lands — the thumb still on the glass when the taxi wrecked is the likeliest tap of all, and
it should not carry through to the table. With no table to show (no scores) there is no extra
wait: the next thing is the closing "Tap to continue", which waits for a tap of its own. Under reduced motion
the screens stack, so the review is never off screen and nothing waits.

**The skip is per-beat, not a jump to the end**, and the initials prompt is why. Every other beat
but the review is on a timer; the prompt is waiting on the *player*, so nothing skips it and no timer
runs past it.
That is why the handler is a single mutable `skip` that each beat installs on its way in and the
prompt leaves null, rather than one listener that finishes every animation on the screen. The first
shape landed the whole timeline at once, which blew straight through the field and threw away the
name being typed into it.

The counters are anchored to their **first animation frame**, not to `performance.now()` at build
time. A WAAPI animation starts on the frame after `animate()`, and the game-over frame is exactly
where the page hitches — on a stalled boot the numbers ran ~500ms ahead of their own labels, which
for a list played one row at a time meant a row counting before it had appeared.

The overlay sits at **`z-index: 30`**, above the tweak toggle and the rider chips' row (20). Without
one the blackout painted *under* them and a waiting-rider chip stayed lit in the corner of the
game-over screen — and a chip still on top also swallows the tap that skips.

Under `prefers-reduced-motion` the card prints its final values with no entrance and no roll — the
sequence is the entire module, so there is nothing else to keep. **The screens stack there instead
of swapping.** The whole sequence resolves in one frame under reduced motion, so a swap replaced the
stats with the prompt before the stats had been on screen for a single frame, and a player who
opted out of animation never saw their own run summary. Reduced motion means no movement, not less
content: everything is simply present at once and the card scrolls if it has to. The prompt still
gives way to the table, since a filled-in form sitting above the table it produced is clutter rather
than content. A high score still has to be signed — the animation is what was opted out of, not the
chance to put a name on the run.

| Stat | Source | Notes |
|---|---|---|
| Cash | `fares.state.money` | |
| Time | `fares.state.elapsed` | seconds, shown as `m:ss` + trailing `s` (e.g. `1:03s`) |
| Rides | `fares.state.delivered` | on a shift, in Time's place |

### Play again

`rerun`/`resetRun` in `src/main.js`. **Play again starts the next run on the same page**, and Quit
goes back to the title the same way: under a wipe (`RERUN_HOLD_MS` of black), every system the run
touched is put back the way the boot left it, the opening vignette is staged again, and the run
starts inside the garage, the camera on the door, with the city **already standing**: the entrance
wave (buildings and trees growing out of the ground, the L's track being laid) is a first-load
flourish and does not replay. Quit does the same reset and puts the title menu back up instead, with
the station off the air until Play (`sfx.offAir`).

Play again used to replay the wave from the garage, the shot a fresh load opens on; on the second
run it was two seconds of watching the same city build before the door could open (Tyler,
2026-11-25). `?rerunentry=classic` brings it back. It was never a load or caching cost: the replay
reuses the programs and pipelines the first run built, so cutting it saves only the wave's own
seconds of transparent drawing.

It used to be `location.reload()`, and that threw the GPU context away with the page: the replay
paid the whole load again, the city rebuilt and every shader linked and pipeline warmed. Measured
headless (SwiftShader, WebGL) the reload reached `taxi:ready` in 9.0–9.4 s against a cold start's
6.5 s, all of the gap GPU work; the reset takes ~20 ms, and Play again to a live run is ~440 ms, of
which ~420 is the wipe itself. **The city is the same city** — a new seed means a new city build,
which is what the reload was buying. `?rerun=classic` is the reload, new city and all.

What is reset and what is not:

- **The run**: the fare board (`fares.reset`, then `chooseMode` re-plans the shift and the day), the
  combo meter, Loco fuel, the U-turn and overtake trackers, cash, strikes, the run-end card
  (`showRunEnd` answers a `close()` that takes its listeners down — a reload used to do that, and a
  stale one hands the next card's tap to the old card's `onRetry`), the crash tape and polaroid.
- **Everything on the road for the run**: the robbery and its fleet, the race and its racer, the
  patrols (each back to a fresh opening cooldown), the burger and garage trips, the courier.
- **The wreck**: shells (the taxi's own group gets its paint and scale back, `wreckage.clear`), the
  ejected driver, both windscreens' glass, crush shells, and every particle pool, which are burned
  out by stepping them past their lives (`BURN_OUT_STEP`) rather than given clears of their own.
- **The taxi**: repaired, emptied, un-crashed, and parked in the garage again by `stageOpening`.
- **Traffic is not reset, it is repaired**: the city keeps driving through the wipe, but every car
  the last run wrote off is dealt back onto a lane (`traffic.reviveWrecks` — nothing in a run ever
  brings one back) and the density ramp's extra cars are cut off the pool tails
  (`traffic.trimToStart`), so the next run starts at the bottom of the curve.
- **The roadworks**: whatever zone is up is taken down and the module goes back to waiting on a
  fresh cooldown (`roadwork.reset`), so every run gets its own closure. The warm-up stand-ins and
  the WebGPU pools outlive a zone on purpose — disposing them would relink the programs the load
  paid for, and the second zone would hitch as it appeared.
- **The world carries on**: boats, the train, the drawbridge, weather, the time of day, robo-taxis.

## High scores

`src/game/highscores.js`, shown on [the run-end screen](#the-run-end-screen). Five runs, on this
device and nowhere else: no server, no account, no sync. `localStorage` is the whole backend, which
makes the failure modes the interesting part of the module rather than the ranking.

> **Trap.** The table is *titled* **Leaderboard** on screen, but it is **not** `leaderboard.js` and
> nothing in the DOM is called `.leaderboard` — the classes are all `.score-*`. "Leaderboard" is the
> IAB's name for a 728×90 ad unit and filter lists carry generic rules against it, the same trap
> that keeps `beacon.js` and `#banner` out of this codebase. What those rules match is URLs, ids and
> class names, not text content, so the visible word is safe and the filename is not. A blocked
> module takes the whole graph down with `ERR_BLOCKED_BY_CLIENT` and nothing in the console says why.

**One score, and for now it is the cash.** `scoreOf(entry)` in `highscores.js` is the only thing the
order is computed from — a function rather than a field read inline, because the point of naming it
is that the table ranks by a *score*. If that becomes a formula over fares, time and cash later,
that one line is what changes, and every run already stored keeps its place in the new order.
`fares` and `seconds` are still recorded on every entry for exactly that reason, even though nothing
reads them today.

**No tie-breaks.** An earlier pass broke ties on fares and then on the shorter run, and it went with
the fares column: a table that ranks by one number and then silently reorders equal numbers by a
quantity it does not show is a table the player cannot check. Two runs on $40 sit in the order they
were played — ties go to the incumbent, since the comparator returns 0 and `sort` is stable, which
is the convention every arcade table has used since arcade tables existed.

**A row is rank, name and score, and nothing else.** A fares column sat between the name and the
cash and came out with the tie-breaks: a second figure beside the score invited the player to work
out how the two combined into the order in front of them, and they don't combine. The row now shows
exactly what it is sorted by. The heading and the rank column are left-aligned, against the same
edge the list's own columns start on; centred, the heading floated free of the block it labels.

**Five rows, not ten.** The card is capped at 358px and its own layout is already fighting to keep
**Play again** above the fold on a landscape phone; ten rows loses that fight. Five is also about as
far back as anyone cares on a table only they will ever see.

### Not every run counts

A pinned difficulty, a pinned car count, a fare clock dragged around in the ⚙️ panel, or shot mode —
each of them changes what a dollar is worth, and a table with a tuning session sitting at the top of
it is worth nothing to the player who earned row two honestly. `isRankedRun()` in `main.js` reads
all four. An unranked run still gets its stats counted out; it just isn't recorded, and the screen
goes straight from the tally to **Play again** rather than showing a table this run could never have
joined.

The difficulty check is `difficulty.getPinned()` rather than `getDifficultyPin()` from `util/shot.js`.
The URL flag is only one of the two ways the curve gets pinned, and the ⚙️ slider — the one anybody
actually reaches for — calls `pinDifficulty` directly without touching the URL. Reading the live
state catches both.

### Signing a run

**Any run that makes the top five is asked for three initials**, not only a new number one. A board
where one row is named and four are `AAA` reads as broken, and a run that climbs from fifth to
second deserves a name as much as one that takes the top.

- **One `<input maxlength="3">`, not three fields.** One focus target, and backspace, arrows and the
  mobile keyboard all behave without a line of code. The arcade look comes from three spans painted
  from the value on every keystroke — letter-spacing a single field into three slots depends on the
  glyph advance of a font this game does not control (`ui-rounded` is SF Pro Rounded on iOS and
  something else everywhere it is developed; see the fit-to-width saga in `homescreen.js`), so the
  underscores drift out from under the letters on any face but the one it was eyeballed against.
- **`text-transform: uppercase` is not what makes the name uppercase.** That only changes what is
  painted; the value would still save as typed. `normaliseName` on every `input` event is — it
  uppercases, drops anything outside `A–Z0–9`, and caps at three. It runs on the way *out* of
  storage too, so a hand-edited `localStorage` can't put an eleven-character name through the row
  layout.
- **The last initials are remembered** under `simtaxi.initials` and pre-filled, so a repeat player
  confirms rather than retypes. The caret goes to the end of a pre-filled name rather than selecting
  it, so the first keystroke of someone changing their initials doesn't wipe all three.
- **The score is written before the prompt, not after it.** The player is being asked to type on a
  screen they can close at any moment, and a table that only saves once the prompt is answered loses
  the run of anyone who shuts the tab on it. Naming is an edit to a saved score, not a condition of
  saving one.
- iOS only opens the software keyboard inside a user gesture, so `focus()` is best-effort there. The
  transparent input is stretched over all three cells, which makes a tap anywhere on them a tap on
  the field — and **OK** is the way out for anyone who would rather not type at all.

**The keyboard is clamped against, not scrolled around.** iOS does not resize the *layout* viewport
when the software keyboard opens — it slides a shorter *visual* viewport up over an unchanged one —
so `#run-end`'s `position: fixed; inset: 0` still measures the whole screen and `margin: auto`
centres the card on a point behind the keys. The first fix was `scrollIntoView({ block: 'center' })`
on the cells and it could not work: the centre of that scroll container *is* the covered half, so
the field landed under the keyboard however the scroll went. `followKeyboard` in `runend.js` reads
`visualViewport` for as long as the field has focus and sets `--kb-top` / `--kb-height` on the
overlay, and `#run-end.is-keyboard` clamps `top`/`height` to them — the card then re-centres in the
band that is actually visible, with no change to how it is laid out. Measured on a fake viewport at
390×844 with a 336px keyboard: the initials sat at y 508, exactly on the keyboard's top edge, and
**OK** at 572, entirely behind it; clamped they sit at 340 and 404, with the "New high score!" line
still on screen.

- **The clamp is conditional.** Android *does* resize the layout viewport, so there the two agree
  and the clamp stays off — applying it anyway would subtract the keyboard's height twice.
  `KEYBOARD_MIN` (80px) is the gap that counts as a keyboard rather than a URL bar collapsing.
- **The scroll still runs**, as `block: 'nearest'` on the prompt rather than `center` on the cells:
  on a short viewport the card can outgrow even the visible band, and `nearest` pins the top of the
  prompt instead of pushing "New high score!" off the top of it.
- **The release is called on commit, not just on `blur`.** Removing a focused element does not
  reliably fire `blur`, and the board arriving inside a card still clamped to half the screen is a
  worse bug than the one being fixed.
- The blackout is the clamped element, so it stops painting where the clamp ends — a spread
  `box-shadow` in the same colour carries the black past it, because iOS sends the first `resize`
  while the keys are still sliding up and the strip underneath would otherwise flash the live city.

### A dead store is an empty table

`localStorage` is not a property you can rely on. Safari's private mode throws `SecurityError` on a
*write* while reporting a perfectly good object, blocked third-party storage throws on the property
access itself, and a full quota throws on `setItem`. Every call in the module is guarded and every
path degrades to "no table", because a game that dies on the game-over screen because a score could
not be saved is a far worse bug than one that quietly keeps no scores. A store that refuses the
write still gets a board for that one screen: the run happened and the rank was earned, it just
won't be there next time.

The store is **injectable**, which is what lets `tools/scores.mjs` drive the whole thing in node
against a fake — including the throwing cases and a corrupt payload, which is the half of the module
a browser on the machine this is developed on would never reach. The real `localStorage` round trip
is covered once, in `tools/smoke.mjs`, by writing a score and reloading the page.

The key is versioned (`simtaxi.scores.v1`) so a future shape change reads as "no scores yet" rather
than as a crash. **Clearing lives in the ⚙️ panel**, not on the run-end card: it is the only
destructive control in the game, and putting it next to a big yellow **Play again** is a misclick
that cannot be undone.

`shift` is stored on each entry and not shown. It is the one fact that tells two otherwise-similar
runs apart, and the row is too narrow to carry it — four columns is already what fits at the top of
the font-size clamp — so it is kept only so a future row can show it without orphaning every
existing score.
