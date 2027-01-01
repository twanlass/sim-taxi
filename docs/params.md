# URL parameters

Every query parameter the game reads, in one place. Combine them with `&`:
`/?dev&seed=7&cars=1`. The page at `/lab/` has its own, in [lab.md](lab.md), and so does the model workshop at `/workshop/`, in [workshop.md](workshop.md).

`tools/docs.mjs` (part of `npm run check`) fails if the code reads a parameter that is not in a
table here, or a row names one nothing reads any more. So adding a `?flag` means adding its row.

**The house rule** (Tyler, 2026-10-11): a new feature or rework ships **on**, and the experience it
replaced goes behind `?<feature>=classic`. There are no opt-in `?x=on` gates for new work; the few
`=on` flags below are older experiments that stayed off.

## Classic toggles: the version before a rework

Each of these brings back what the default replaced. The current default is described in the linked
doc; what the classic version was, and why it changed, is in that doc's history file.

**Native** says whether the default this row describes is in the native iOS app
([native.md](native.md)): `ported`, `web only` (not yet: the app's to-do list), or `n/a` (a web
renderer or debugging switch, or a variant that is not the default, which the app has no need of).
`tools/docs.mjs` fails on a row that leaves it blank, so a new feature says where the app stands the
day it lands. The rows that predate the native port (2026-12-14) were set from its parity audit
(#941, #944), not re-checked one by one.

| Param | Brings back | PR | Native | Doc |
|---|---|---|---|---|
| `?streets=classic` | 8-unit streets, the width they were before 2026-10-17. The default is 9. Blocks keep their size, so the map shrinks with the streets. Headless tools take `STREETS=` | | ported | [city.md](city.md#street-width-streets) |
| `?sidewalks=classic` | The 0.85-unit pavement between kerb and building line, as it was before 2026-11-29. The default adds 1.15 on every street side (0.75 until 2026-12-28), outside the 12-unit block, so the map grows by 2.3 a pitch, the river's walks widen and the water stays 15. Any number tries that extra: `?sidewalks=0.75`. Headless tools take `SIDEWALKS=` | | ported | [city.md](city.md#sidewalk-width-sidewalks) |
| `?yjunction=classic` | The plain grid. The default bends one T junction a city into a Y, its three streets 120° apart, and rerolls an unpinned city until it has room for one. Never on `?city=big`. Headless tools take `YJUNCTION=` | | ported | [city.md](city.md#the-y-intersection) |
| `?vjunction=classic` | The Y intersection without its V. The default also forks one street into a V, catty-corner from the Y across the river, with a wedge-shaped building at its point, and rerolls an unpinned city until it has room for both. `?yjunction=classic` drops the V as well. Headless tools take `VJUNCTION=` | | ported | [city.md](city.md#the-v-intersection) |
| `?scale2=classic` | The sizes before the 2026-11-30 scale pass: riders and every other person 3.3 tall (now 0.82×, 2.72), a 2.4-unit ground storey with a 1.95 door (now 3.4 and 2.95), one-storey buildings as short as 3.1 (now at least 4.3), and 1.7 units of alley between neighbouring shops (now 0.4, with blind party walls). Vehicles did not change. Headless tools take `SCALE2=` | | ported | [city.md](city.md#scale-what-is-oversized-on-purpose-and-what-was-not-scale2classic) |
| `?courtyard=classic` | The courtyard block as a closed ring of four wings, the two camera-facing ones stepped down to one storey, as it was before 2026-12-04. The default drops those two and leaves an L of the back pair (thicker, 2.3–2.9 against 1.6–2.1) round an open yard behind a railing. Headless tools take `COURTYARD=` | | ported | [city.md](city.md#the-courtyard-block) |
| `?sandbar=classic` | The straight river from kerb to kerb, as it was before 2026-12-28. The default puts a riverwalk and a lawn between the bank roads and the water, curves the banks between the bridges and stands a sandbar in the widest stretch; the map is 14 units taller for it. Never on `?city=big`. Headless tools take `SANDBAR=` | | ported | [river.md](river.md#the-sandbar-and-the-curving-banks-sandbarclassic) |
| `?river=classic` | The 12-unit river, the width it was before 2026-10-18. The default is 15 (25% wider); the blocks keep their size, so the map is 3 units taller. `?city=big` keeps the 12-unit river either way. Headless tools take `RIVER=classic` | | ported | [river.md](river.md#the-channel-is-wider-than-a-block-row-riverclassic) |
| `?nodememo=classic` | Turns off the memoised type queries in three's node builder, so a WebGPU boot builds its ~310 node graphs the slow way (~12.6 s to `taxi:ready` headless against ~9.0 s; same WGSL either way). For A/B timing | | n/a | [rendering.md](rendering.md) |
| `?mirrorwarm=classic` | Skips drawing the wet road's mirror during the boot warm-up, so the first squall builds the mirror pass's pipelines mid-run (a 3.2 s freeze on an iPhone 16 Pro under WebGPU) as it did before 2026-11-23. For A/B timing on a device | | n/a | [testing.md](testing.md) |
| `?mirrorhalf=classic` | The wet road's mirror renders into a half-float target, as it did before 2026-11-26, so every material builds a second set of pipelines for it (153 of 344 on a headless boot). The default is the frame's own eight-bit format, which shares the frame's pipelines. For A/B timing on a device | | n/a | [rendering.md](rendering.md) |
| `?shadertext=classic` | three's WGSL as it writes it, with varying locations that skip and identifiers numbered off a per-build counter, so materials that draw the same thing compile as different shaders (116 fragment modules on a headless boot against 103), and an instanced mesh without a per-instance colour builds apart from one with. For A/B timing | | n/a | [rendering.md](rendering.md) |
| `?fadeshader=classic` | A material that fades compiles a second fragment shader for its faded state (three's discard at alpha 0), as before 2026-11-26. The default writes one shader for both states. For A/B timing | | n/a | [rendering.md](rendering.md) |
| `?normalshader=classic` | three's own normal choice, made at build time: a flat-shaded and a smooth material, or a front- and a back-sided one, compile as different shaders. The default builds one and picks the normal with uniforms. For A/B timing | | n/a | [rendering.md](rendering.md) |
| `?fadewarm=classic` | Skips warming the faded (transparent) program variants at boot, so the first fade of a rider, a boat or the roadworks links its shader mid-run as it did before 2026-11-22. For A/B timing on a device | | n/a | [testing.md](testing.md) |
| `?bridges=classic` | The island's old four crossings: both ring roads and the L's line bridged beside the drawbridge. The default (2026-10-18) is three: fixed bridges one line in from each coast and the drawbridge between them. `?city=big` is unaffected. Headless tools take `BRIDGES=classic` | | ported | [river.md](river.md#which-crossings-bridge) |
| `?city=big` | The 6 × 7 city (36 land blocks) with the central park, harbor, north park, shores, west edge high rises, horizon filler and the L's turn west. The default is the 5 × 5 island with feathered edges. Also the ⚙️ Settings page's **Big city** switch (`bigCity`, stored, reloads); `?city=` on the URL beats the switch either way. Headless tools take `CITY=big` | #483 | n/a | [city.md](city.md) |
| `?handmap=classic` | Seed 296 as the generator made it, without the buildings, the curved street and the river's bend put on it by hand (city/blockswaps.js). `trades` keeps only the two blocks that trade places. The app has the shaped map baked in and no switch back. Headless tools take `HANDMAP=` | | web only | [city.md](city.md#buildings-placed-by-hand) |
| `?clouds=classic` | The low-poly clouds drifting round the island's edge, which the default sky leaves out | | ported | [rendering.md](rendering.md#clouds--gamecloudsjs-geometrycloudjs) |
| `?harbor=classic` | The old river mouth, with no harbor, cranes or ships | #488, #497 | ported | [river.md](river.md) |
| `?northpark=classic` | No park past the north ring road | #483 | ported | [city.md](city.md) |
| `?westedge=classic` | No high rises past the west ring road: the island ends at the old west coast. Headless tools take `WESTEDGE=classic` | #510 | ported | [city.md](city.md#the-west-edge-high-rises-default-westedgeclassic-to-drop-them) |
| `?westcorner=classic` | No mid-rises in the northwest corner: open asphalt between the west edge and the north park, which keeps its old west strip and feather. Headless tools take `WESTCORNER=classic` | | ported | [city.md](city.md#the-west-edge-high-rises-default-westedgeclassic-to-drop-them) |
| `?edgefog=classic` | The island feathering into the sky, with no fog bank round it. Headless tools take `EDGEFOG=classic` | | ported | [rendering.md](rendering.md#the-island-edge--gameedgefogjs-citygroundjs) |
| `?fogshade=classic` | The fog bank round the island as one flat near-white colour, with no sunlit or shaded sides and no warm and cool stretches. Headless tools take `FOGSHADE=classic` | | ported | [rendering.md](rendering.md#the-fog-of-war--gameedgefogjs) |
| `?fogcost=classic` | On WebGPU, the fog bank's noise is evaluated on every fogged fragment on screen rather than only near the island's edge, as the WebGPU port first had it. Looks the same; costs more. No effect on WebGL. Headless tools take `FOGCOST=classic` | | n/a | [rendering.md](rendering.md#the-fog-of-war--gameedgefogjs) |
| `?horizon=classic` | The bare edge of the map: no city carrying on past the west towers and the north park, the ground fading straight into the sky. Headless tools take `HORIZON=classic` | | ported | [rendering.md](rendering.md#past-the-edge-of-the-map--cityhorizonjs) |
| `?parkdrive=classic` | No arched drives round statues in the north park's wall | | ported | [city.md](city.md) |
| `?parkshore=classic` | The harbor's seawall curling west and stopping at the north park's corner, instead of running on north beside it. Headless tools take `PARKSHORE=classic` | #512 | ported | [river.md](river.md#the-park-shore) |
| `?southshore=classic` | The old south apron fading into the sky, instead of the rocky shore and park strip. Headless tools take `SOUTHSHORE=classic` | #512 | ported | [river.md](river.md#the-south-shore) |
| `?plumbob=classic` | The green plumbob crystal over a waiting rider instead of the pie. `?plumbob=hourglass` gives the hourglass that came between. Headless tools take `PLUMBOB=` | | ported | [rendering.md](rendering.md#the-pie--geometrydiamondjs) |
| `?pieoutline=classic` | The rider's pie with no black outline. Headless tools take `PIEOUTLINE=classic` | | ported | [rendering.md](rendering.md#the-pie--geometrydiamondjs) |
| `?gravetree=classic` | The graveyard's one big plum-crowned tree in the back corner. Headless tools take `GRAVETREE=classic` | | ported | [city.md](city.md#the-graveyard) |
| `?gravemist=classic` | The graveyard's ground mist, drifting over the lawn and thicker after dark. Headless tools take `GRAVEMIST=classic` | | ported | [city.md](city.md#the-graveyard) |
| `?fence=classic` / `=railing` | The graveyard's first, fine-gauge iron railing / a chunky iron railing instead of the low stone wall. Headless tools take `FENCE=` | | ported | [city.md](city.md#the-graveyard) |
| `?wallsmash=classic` | The graveyard wall can't be broken: the whole lot is one solid block to a free-driven taxi again. Headless tools take `WALLSMASH=classic` | | ported | [city.md](city.md#the-graveyard) |
| `?gravegrass=classic` | The graveyard's lawn flat, with no long grass between the stones. Headless tools take `GRAVEGRASS=classic` | | ported | [city.md](city.md#long-grass) |
| `?edgegrass=classic` | Flat green lawns on the north park, the park shore and the south shore, with no long grass. Headless tools take `EDGEGRASS=classic` | | ported | [city.md](city.md#long-grass) |
| `?parkway=twoway` | A two-lane road through the central park instead of the one-way one | #473 | n/a | [city.md](city.md) |
| `?graveyard=single` / `=classic` | One graveyard block / no graveyard (default is two blocks with the street between closed) | #487, #491 | n/a | [city.md](city.md) |
| `?ltrain=classic` | No L train | #482 | ported | [city.md](city.md) |
| `?lroute=classic` | The L train running east–west instead of north–south over the river | #483 | ported | [city.md](city.md) |
| `?ltrainwest=classic` | The L train running straight on south over the river truss to the south shore, instead of turning west at the east-west arterial and out through the west edge. Headless tools take `LTRAINWEST=classic` | | ported | [city.md](city.md#the-elevated-train-on-by-default-ltrainclassic-to-compare) |
| `?trainfade=classic` | The L's deck dithering out over the taxi as well as over the fare pins, instead of staying solid and leaving the taxi to its ghost outline | | ported | [city.md](city.md#the-elevated-train-on-by-default-ltrainclassic-to-compare) |
| `?trainlights=classic` | The L's deck without its lamps | #489 | ported | [city.md](city.md) |
| `?trainintro=classic` | The L without its own intro | #494 | ported | [city.md](city.md) |
| `?entry=classic` | The city grows out of the ground in a wave from the taxi when a run opens (and the L lays its track), instead of standing from the first frame | | ported | [rendering.md](rendering.md#the-city-entrance--gamecityentryjs) |
| `?depot=classic` / `=model` | The depot's wrench sign / a 3D taxi on its roof (default is the neon cutout) | #479 | ported | [city.md](city.md) |
| `?signflames=classic` | The depot's cutout taxi without its tailpipe and painted flame (default: a static hot-rod flame cut from board off the tail) | | ported | [city.md](city.md#the-roof-sign-and-what-is-derived-from-it) |
| `?garagelight=classic` | No amber exit lamp beside the depot's door (default flashes it while the door is open, for the drive-out and the drive back in) | | ported | [city.md](city.md#the-livery) |
| `?depotneon=classic` | No blue neon tube round the depot's roofline (default traces the two visible faces under the coping, like the burger joint's) | | ported | [city.md](city.md#the-livery) |
| `?driveway=classic` | The drive-through's lot in road asphalt with white lane paint, and the depot's forecourt in asphalt with its yellow guide lines (default: the lot paved in the sidewalk's concrete with amber paint; the forecourt plain sidewalk) | | ported | [city.md](city.md#the-livery) |
| `?depotwindows=classic` | The depot's office window stays dark at night and under a squall (default: they light with the city's windows) | | ported | [city.md](city.md#the-livery) |
| `?skater=classic` / `=stiff` | The first pair of skaters / the single skater before it got a waist joint | #461, #463 | ported | [city.md](city.md) |
| `?skaters=classic` | One skater alone, as before the session: no crew taking turns, no coping grinds, sparks or bails, and the shallower knees | — | ported | [city.md](city.md#a-skatepark) |
| `?people=classic` | The box people from before 2026-12-26: nine boxes each, one build, no hands, shoes or faces. Takes the neighbors out too. Headless, `PEOPLE=classic` | | ported | [city.md](city.md#the-people) |
| `?neighbors=classic` | Nobody on the streets but riders: no walkers, no lines at shop doors, nobody on the benches | | ported | [city.md](city.md#the-neighbors) |
| `?scatter=classic` | The hoopers, skaters and rink skaters don't scatter: the taxi drives through them as before | — | ported | [city.md](city.md#out-of-the-taxis-way) |
| `?skatepush=classic` | The skater never pushes: it only pumps the ramps, as before the kick-push | #752 | ported | [city.md](city.md#a-skatepark) |
| `?roadside=carwash` / `=gas` | Pin the roadside lot to the car wash or the gas station; by default every city builds the gas station (under `?gas=classic` each seed rolls one). Headless tools take `ROADSIDE=` | | n/a | [city.md](city.md#the-roadside-lot-and-its-tube-man) |
| `?gasboost=classic` | The gas station sells fuel again: $15 a full tank, pro rata, over a 2.4 s pour, which does nothing in Joystick mode's bottomless tank. By default a stop is 2 to 3 seconds and $5 for 15 seconds of the hot rod's speed | | ported | [gameplay.md](gameplay.md#the-gas-station) |
| `?gas=classic` | The gas station as scenery: not tappable, no pump lane, the old pump island, and each city rolls it against the car wash again (default: every city has one, and a tap sends the taxi through for a short speed boost) | `GAS=classic` | ported | [gameplay.md](gameplay.md#the-gas-station) |
| `?roadside=classic` | No roadside lot: its block goes back to the towers, and the tube man goes with it | | ported | [city.md](city.md#the-roadside-lot-and-its-tube-man) |
| `?roadwear=classic` | A clean road: no procedural dirt in the gutters or round the medians, no stain round the manholes, no grit at the bridge ends | | ported | [rendering.md](rendering.md#the-hand-painted-road--gameroadpaintjs) |
| `?manholes=classic` | The old four or five manhole covers, none of them steaming, instead of seven or eight with three venting steam | | ported | [city.md](city.md#manhole-covers) |
| `?streetprops=classic` | No post boxes or hot dog cart on the kerb | `STREETPROPS=classic` | ported | [city.md](city.md#the-post-box-and-the-hot-dog-cart) |
| `?propsmash=classic` | Loco Mode swipes the taxi onto the kerb into every post box and hot dog cart it passes, instead of only an overtake up the kerb hitting them | `PROPSMASH=classic` | ported | [city.md](city.md#the-post-box-and-the-hot-dog-cart) |
| `?fences=classic` | No wooden fences to drive through in the alley behind the café or beside the basketball court | `FENCES=classic` | ported | [city.md](city.md#the-wooden-fences) |
| `?hydrants=classic` | No fire hydrants on the kerb | `HYDRANTS=classic` | ported | [city.md](city.md#the-fire-hydrants) |
| `?walls=classic` | Flat building walls: no plinth, storey ledges, cornice, and no frames round the punched windows | `WALLS=classic` | ported | [rendering.md](rendering.md#wall-detail--cityfacadejs) |
| `?materials=classic` | Plain tower walls with no procedural brick or concrete on them (WebGPU; the WebGL renderer never draws it) | `MATERIALS=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matground=classic` | Plain pavements and lawns: no procedural paving slabs or mown stripes, while the walls keep theirs | `MATGROUND=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matprops=classic` | The uber shader only on the meshes whose builders stamp it (towers, ground, river, bridges, parks), not on every plain prop material, so Edit mode's ⌘-click card offers **Add uber shader** on a prop instead of its material picker. No visible change either way: an unstamped prop draws as before | `MATPROPS=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matfoliage=classic` | Plain tree crowns and flower-bed mounds: no procedural leaf clumps on the greenery, while every other surface keeps its pattern (WebGPU) | `MATFOLIAGE=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matflower=classic` | Flower beds built from geometry (a faceted mound with ~25 octahedron blooms) instead of a smooth mound with the blooms painted on by `MAT.FLOWER` (WebGPU; the WebGL renderer and headless tools always build the geometry beds) | `MATFLOWER=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matroad=classic` | Plain asphalt: no procedural aggregate, crack networks or repair patches on the road, while the pavements and walls keep theirs; brings back the asphalt-patch meshes the procedural road replaces | `MATROAD=classic` | ported | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?mattri=blend` | Not a classic: compiles the full three-sample triplanar blend for the procedural surfaces instead of the one dominant-axis sample, to compare cost; adds a sharpness lever to ⚙️ Shaders > Look & mapping | `MATTRI=blend` | n/a | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matdetail=off` | Measurement only: compiles the procedural surfaces without their detail layer (the stain fbm and grain, four value noises a pixel), to split its cost from the patterns' on the phone | `MATDETAIL=off` | n/a | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matlite=on` / `=classic` | The procedural surfaces' lighter phone tier: every pattern and the asphalt cracks kept, the sub-pixel noise shed (the detail stain at one octave and no grain, one octave on the cast concrete and stucco clouds, no fine leaf octave on the crowns). **On by default on a touch screen**, off with a mouse; `=on` forces it, `=classic` is the full shader | `MATLITE=on\|classic` | n/a | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?matsplit=classic` | Every patterned mesh compiles the whole uber shader (all fifteen patterns behind an id test) instead of only the patterns its own geometry wears. No visible change either way; the default trims each shader to its mesh's ids so a wall no longer pays registers for the asphalt's crack search | `MATSPLIT=classic` | n/a | [rendering.md](rendering.md#procedural-surfaces--cityprocmatjs) |
| `?interiors=classic` | Building glass is a flat tinted pane again, with no fake room behind it (default: each window looks into a shader-traced room with a floor, walls and a dark silhouette, which swings as the camera pans) | `INTERIORS=classic` | ported | [rendering.md](rendering.md#rooms-behind-the-glass--window_room-in-utilgeojs) |
| `?windows=classic` | Building windows are the faux sky gradient in vertex colour again, instead of glass meshes with stylised 45° light streaks | #681 | ported | [rendering.md](rendering.md#window-glass--citybuildingsjs) |
| `?ramptruck=classic` | No parked ramp trucks to launch off | `RAMPTRUCK=classic` | ported | [traffic.md](traffic.md#the-parked-ramp-trucks) |
| `?garbage=classic` | No bag piles on the kerb and no garbage truck | `GARBAGE=classic` | ported | [city.md](city.md#the-bag-piles-and-the-garbage-truck) |
| `?truckpuff=classic` | The garbage truck with a clean exhaust stack: no diesel puffs | `TRUCKPUFF=classic` | ported | [city.md](city.md#the-bag-piles-and-the-garbage-truck) |
| `?arcaderobos=classic` | Robo-taxis back in Arcade from the first drop-off, hunting the rider race's kerb as before (by default Arcade's shifts bring them from shift 4; Story keeps them from Monday) | | ported | [gameplay.md](gameplay.md#robo-taxis) |
| `?arcadeevents=classic` | Bank robberies and street races back in Arcade (by default they are Story only) | | ported | [gameplay.md](gameplay.md#the-rider-race) |
| `?robospill=classic` | Ramming a robo-taxi with a rider aboard leaves them riding, instead of popping them out onto the kerb for you to take | | ported | [gameplay.md](gameplay.md#robo-taxis) |
| `?wave=N` | Arcade starts on shift N instead of 1, for testing later shifts: `?wave=4` has robo-taxis from the start. Opens Arcade whatever mode was played last, Play Again starts there too, and the run is unranked. | | n/a | [gameplay.md](gameplay.md#robo-taxis) |
| `?shiftplan=classic` | Arcade's shifts stack as they arrive: cops from 2, VIP riders from 3, robo-taxis from 4, all on top of traffic that climbs from 12 to 22 with the deliveries, packages from 1 (by default 2, 3 and 4 are each about one of them, 5 is packages and food, they mix from 6, and the road holds about 12 vehicles, cops and robo-taxis counted) | `SHIFTPLAN=classic` | ported | [gameplay.md](gameplay.md#the-shift-plan) |
| `?robokerb=classic` | The kerb goes back to three riders in a shift with robo-taxis, however many they have taken (by default most riders turn up for the robo-taxis, and the street gets one every 30 s, when nobody is waiting) | `ROBOKERB=classic` | ported | [gameplay.md](gameplay.md#the-shift-plan) |
| `?shiftrobos=classic` | Arcade's shifts never bring robo-taxis (by default shift 4 is theirs alone, and they are back from 7, more and keener) | | ported | [gameplay.md](gameplay.md#robo-taxis) |
| `?robolook=classic` | Robo-taxis are the silver pods again, a car's length to everything that measures them, instead of the mixed white fleet (Blade, Arrow, Prism). `?robolook=blade` (or `arrow`, `prism`, or a comma list) dresses all of them in what it names | | ported | [gameplay.md](gameplay.md#robo-taxis) |
| `?robotaxi=classic` | No robo-taxis: nobody else in town takes your riders | | ported | [gameplay.md](gameplay.md#robo-taxis) |
| `?shiftbar=classic` | Arcade survival's shift count as text under the cash ("Shift 3  4 to go") instead of the notched bar with a mini taxi top centre, and the full-size clear and start cards instead of the compact ones | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?firstride=classic` | Every Arcade run opens on an untimed first ride whose drop-off starts shift 1 and counts for nothing, instead of only a player's very first | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?shiftclock=classic` | A timed shift's bar as the "Shift 3 · 1:24" label over a notched track with a mini taxi, instead of the plain number that turns into a 3D alarm clock for the last ten seconds beside a checker strip with a tick between fares | | ported | [gameplay.md](gameplay.md#the-shift-meter) |
| `?shiftpaper=classic` | A timed shift's time and fares as a plain number beside a strip of taxi checkers, instead of a scrap of the front page reading "1:36, 2/5" | | ported | [gameplay.md](gameplay.md#the-shift-meter) |
| `?shiftstart=classic` | The start of a timed shift as the small "Shift 3" caption over live play, instead of the yellow torn strips that wait for a tap | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?shiftdone=classic` | The end of a timed shift as the small "Shift 2 done!" card, instead of the green torn strips that count up its riders and money, and no Shop button through the break | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?shiftstrips=classic` | A timed shift's start and end on the black screens, and no strip for a failed one, instead of the strips torn out of the newspaper | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?frontpage=classic` | A run of timed shifts ends on the iris's black with the run-end card, instead of the front page of The Daily Fare | | ported | [gameplay.md](gameplay.md#the-front-page) |
| `?buybutton=classic` | The garage's Buy button as a yellow pill that reads how much you are short. The default is the Shop button's torn yellow scrap, whose words go red when the total is over your cash | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?driftpage=classic` | Buying the chrome wheels says nothing. The default is a page of The Daily Fare on the drift boost, once a run, in Joystick steering | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?itemhelp=classic` | Buying the oil slick or the fake siren says nothing. The default is a page of The Daily Fare on tapping its button and what it does, the first time each is ever bought | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?cardback=classic` | The backs of the Mystery Cards as plain navy with a yellow "?", instead of the hologram foil of the pack's price sticker | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?shopswipe=classic` | The garage's cards the old way: a swipe right puts the top card on the taxi and nothing goes back. The default is a swipe right for the card before, and a tap or a swipe up to put one on | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?shopbutton=classic` | The off-duty Shop button as a yellow pill with a black line round it, instead of a torn yellow scrap of the newspaper | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?shopride=classic` | The Shop button goes through black straight into the garage, without the shot of the taxi driving in at the door | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?nearmiss=classic` | A shift missed by one drop-off within reach ends like any other miss, without the slow motion that shows the taxi stopping just short of the ring and says how many feet it was | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?wavebreak=classic` | Arcade survival without the break between waves: a 4 s beat with no new riders while every clock keeps running, a small "Shift N" pop instead of the clear and start cards, and no countdown on the HUD | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?paparazzi=classic` | The celebrity's two black cars that come on after the pickup, with nobody out of the window and single flashes, in place of four that mob the star at the kerb | `PAPARAZZI=classic` | ported | [gameplay.md](gameplay.md#special-riders) |
| `?specialriders=classic` | Arcade's timed shifts without special riders: no group fares, thrill seekers or celebrities (same as `?special=off`) | `SPECIAL=off` | ported | [gameplay.md](gameplay.md#special-riders) |
| `?riderpin=classic` | An ordinary rider in Arcade's timed shifts wears the pie, always full, instead of one green head, and an occupied robo-taxi a cyan pie instead of teal heads | `RIDERPIN=` | ported | [gameplay.md](gameplay.md#special-riders) |
| `?riderchip=classic` | The rider aboard as the flat green head (or heads, bolt, star) beside the stick, instead of a live portrait of them | | ported | [gameplay.md](gameplay.md#what-the-taxi-is-carrying) |
| `?cargochip=classic` | A package or a food order aboard as the bare 42px load beside the stick, one for the whole lunch rush, instead of a disc for each drawn as the riders are | | ported | [gameplay.md](gameplay.md#the-load-is-carried-into-the-hud) |
| `?special=` | `group`, `thrill` or `celeb`: every rider from shift 1 (after the tutorial fare) is that special rider, one at a time, for testing; `off` turns special riders off | `SPECIAL=` | ported | [gameplay.md](gameplay.md#special-riders) |
| `?breakevents=classic` | No world events in the breaks between Arcade's timed shifts (street race, bank robbery, lunch rush, Santa, the letter hunt): the garage and nothing else | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?breakend=classic` | The break between Arcade's timed shifts always runs its full 20 s, instead of ending when an off-duty event is over or the taxi leaves the garage with something bought | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?raceoffer=classic` | In a break, the street racer's offer waits until they are within three blocks or on screen (default: up a second into the break, from anywhere) | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?lunchrush=classic` | No lunch rush among the off-duty events: no run of orders from the burger joint | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?lunchdrive=classic` | The lunch rush's first build: driving onto the order takes three at once, with no drive-through visit, to three bare pads two to five blocks out on a flat 60 s, and packages stay up | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?santaevent=classic` | No Santa's sleigh among the off-duty events at the holidays: no present to take, no sleigh, no snow called in for it | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?letterhunt=classic` | No letter hunt among the off-duty events: no word to collect in the streets | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?story=classic` | Story and Arcade on the title, instead of the one Play that starts Arcade's shifts | | ported | [gameplay.md](gameplay.md#the-week) |
| `?timedshift=classic` | Arcade survival on per-rider clocks instead of timed shifts: every rider has a patience pie that drains, a rider let go is a strike, three end the run, waves end on their quota rather than a two-minute clock, and the hidden tuner runs | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?arcade=classic` | Arcade's rider race without survival waves: a constant kerb of three on a 4 s top-up, patience 0.6–1.5 over the delivery ramp's clocks, riders passed over walking off free, no tuner, no shift counter, Time on the run-end card instead of Shift | | ported | [gameplay.md](gameplay.md#survival-waves) |
| `?riders=classic` | Arcade without the rider race: one to four riders on the pressure curve on ordinary clocks, every rider let go a strike, and the two slow robo-taxis with the thin claim ring, both on from the first drop-off; and, in every mode, no teal heads (or cyan pie) over an occupied robo-taxi, no robo-taxi route lines, the "Rider stolen!" callout back, and a locked rider's clock running on | | ported | [gameplay.md](gameplay.md#the-rider-race) |
| `?roboclaim=classic` | The marks on a robo-taxi's plans back: a thin cyan route line from each one, the rider it is after turned cyan (disc, icon and off-screen mark), and the Snatched! combo for picking up that rider | | web only | [gameplay.md](gameplay.md#the-rider-race) |
| `?lockbeat=classic` | Arcade's rider race with the first-lock follow-cam back: the first robo-taxi of a run comes on half a block from a rider, and when it locks on the camera follows it to the pickup, with the fare clocks held and the taxi braked. Off since 2026-12-04 | | ported | [gameplay.md](gameplay.md#the-rider-race) |
| `?share=classic` | Arcade's rider race without ride share: robo-taxis ramp in by drop-offs (1, 4, 8) instead of following how the player is doing, and ramming one does not stand it down | | ported | [gameplay.md](gameplay.md#ride-share) |
| `?landmarks=classic` | The vet's dog and the donut shop take any corner shop that fits, whole-block boxes and two-storey walk-ups included, rather than only a low shop sharing its block | | ported | [city.md](city.md#the-vet-clinic) |
| `?vet=classic` | No vet clinic: the corner shop it picks keeps a bare roof and an empty window | | ported | [city.md](city.md#the-vet-clinic) |
| `?donut=classic` | No donut shop: the corner shop it picks keeps a bare roof, and no cruiser parks outside | | ported | [city.md](city.md#the-donut-shop) |
| `?graffiti=classic` | No graffiti: the skatepark, the river wall, the graveyard wall, the L's columns and the blind party walls stay bare | | ported | [city.md](city.md#graffiti) |
| `?billboard=classic` | No rooftop billboards: both roofs stay bare | | ported | [city.md](city.md#the-rooftop-billboard) |
| `?robotaxiad=classic` | The robo-taxi billboard is the old lamp-lit paper poster, MONDAY, instead of the glowing AUTO MATE board with a car on it | | web only | [city.md](city.md#the-rooftop-billboard) |
| `?moviead=classic` | The action movie's billboard is the old lamp-lit Dub Burger poster instead of the glowing NO BRAKES 2 board with its hero and explosion | | web only | [city.md](city.md#the-rooftop-billboard) |
| `?crane=classic` | No construction crane: the mid-rise it stands on keeps a plain roof | | ported | [city.md](city.md#the-construction-crane) |
| `?pigeons=classic` | No rooftop pigeon shed, keeper or flock (the app keeps the empty shed) | #1205 | ported | [city.md](city.md#the-pigeon-keeper) |
| `?crane=shadow` | The crane's moving parts (jib, trolley, rope, beam) cast shadows too; by default only the storey and mast do | | n/a | [city.md](city.md#the-construction-crane) |
| `?vetopen=word` | The vet's OPEN sign spells the word in red neon letters inside its blue frame, instead of one red bar | | n/a | [city.md](city.md#the-vet-clinic) |
| `?roofs=classic` | Solid flat roof caps, with no lip and no sunk deck | #511 | ported | [city.md](city.md) |
| `?flames=classic` | The drift kick's two plumes splayed into a V off the pipe (0.6 out, 0.32 rad each side) instead of running parallel 0.65 out | | ported | [rendering.md](rendering.md#the-tailpipe-plume--gamelocoflamejs) |
| `?foliage=classic` | The first, louder autumn palette | #486 | ported | [rendering.md](rendering.md) |
| `?water=classic` | The faceted first river surface | | ported | [river.md](river.md) |
| `?paint=classic` / `=layered` / `=chameleon` / `=satin` / `=toon` / `=rim` | Car paint before the layered finish, or one of the explored looks (default is `real`: sharp glint, flakes, flip colour, painted reflection streaks; `rim` was the default before it, `toon` before that) | #501 | ported | [rendering.md](rendering.md) |
| `?rim=off` / `=magenta` / `=cyan` / `=gold` / `=white` | The rim line every paint look wears: off, or one tint for every car (default: each car's own colour) | | ported | [rendering.md](rendering.md#car-paint--the-layered-finish) |
| `?rimtune=width:6,strength:1.5,…` | The paint's rim-light numbers (`RIM_TUNING` in util/geo.js), applied after the look and `?rim`; the model workshop sets it on Play so the game opens on its sliders | | n/a | [workshop.md](workshop.md) |
| `?flip=<0..1>` / `=off` | The paint's flip colour, a deeper shade of itself at grazing angles (default: 0.7 on `rim`, 1 on `real`, off elsewhere) | | n/a | [rendering.md](rendering.md#car-paint--the-layered-finish) |
| `?carbody=smooth` | Experimental: cars with rounded body edges and soft normals instead of flat boxes | | n/a | [rendering.md](rendering.md#car-paint--the-layered-finish) |
| `?barge=classic` | Every barge a trash barge with gulls, as before the cargo barge (default: barges alternate trash and cargo, the cargo barge carrying the flatbed's crates on a slate hull with no gulls) | | ported | [river.md](river.md#boats) |
| `?vehiclepaint=classic` | The plane, helicopters, boats, container ships and L train back on the plain flat material instead of the cars' paint | | ported | [rendering.md](rendering.md#every-other-vehicle) |
| `?classics=classic` / `=0.3` | No convertibles or camper vans / that chance per car, capped at 0.5 (default 1 in 40) | #495 | ported | [traffic.md](traffic.md) |
| `?damage=classic` | The taxi's damage ladder before the first-hit flash, grime and steam | #456 | ported | [gameplay.md](gameplay.md) |
| `?critpulse=classic` | No red pulse on the taxi once one hit can wreck it (60% or less, and the fast one at 24% or less), only the plume | | ported | [traffic.md](traffic.md) |
| `?wreck=flat` / `=classic` / `=quick` | The unlit ring of fire that was the default until 2026-10-20, the original fireball, or the quick cut. The default is `burn`: shaded fire, firelight on the road, the wrecks left burning | #398 | ported | [rendering.md](rendering.md#wreck--gameblastjs-gamewreckagejs) |
| `?hits=classic` | Hits priced off closing speed alone with a 12 HP floor, every hit stalls the taxi, and the old damage lines (boot 67%, smoke 34%, plume 20%) instead of pricing by how square the hit lands, glances not stalling, and boot 80% / smoke 60% / plume 34% | | ported | [traffic.md](traffic.md#bumps-and-hit-points) |
| `?bumpstop=classic` | After hitting a car the taxi keeps 45% of its speed and drives on into it, instead of stopping until the next press of Loco | | ported | [traffic.md](traffic.md) |
| `?bumpresume=classic` | After a bump stalls the taxi it waits for a fresh press of Loco, instead of driving on by itself after 0.5s when Loco (or the gas) is still held | | ported | [traffic.md](traffic.md) |
| `?capture=classic` | The old police rules: any patrol touch is "Busted!", a boosted hit on any cop is a full wreck, a getaway's cops never arrest. Default: hitting a cop costs HP like any car, and "Busted!" is being pinned by a chasing cop | #527 | ported | [gameplay.md](gameplay.md#getting-caught) |
| `?copcar=classic` | The police car as the ordinary traffic sedan in blue under a white roof cap, with the ordinary wheels, instead of the lofted police car with white doors and the ram bar | | ported | [traffic.md](traffic.md#cop-cars-in-ambient-traffic) |
| `?coplights=classic` | The patrol cop's bar swings red and blue while it patrols, instead of staying dark until it gives chase | | ported | [traffic.md](traffic.md#the-patrol-cruiser) |
| `?standdown=classic` | A patrol cop that loses you goes dark and drives off the map, instead of going back on patrol | | ported | [traffic.md](traffic.md#the-life-of-a-patrol) |
| `?cop=classic` | With `?capture=classic`: boosting into a cop is a bump rather than a full wreck | #466 | ported | [gameplay.md](gameplay.md) |
| `?stuntman=classic` | Smashing a roadworks barricade is scenery: no Stuntman combo step, no Loco refund | | ported | [gameplay.md](gameplay.md#the-combo-meter) |
| `?roadworks=classic` | The roadworks as they were before 2026-11-04: one full-width trestle across each end, a plywood ramp against the entry trestle that hops the taxi over the works, and a heap of dug-up spoil beside the hole. The default closes each end with two slightly skewed trestles and has no ramp: the taxi stays on the road, smashes the trestles at both ends, bounces over rubble piles and knocks over a sawhorse at each end of the hole. Headless tools take `ROADWORKS=classic` | | ported | [traffic.md](traffic.md#roadworks-a-street-closed-at-both-ends) |
| `?taxifinder=classic` | The "back to the taxi" chip above the brake corner, which comes up while the taxi is completely off-frame. Off by default since 2026-10-20, since the camera rides home on its own after 1.5s | | ported | [rendering.md](rendering.md#getting-back-to-the-taxi) |
| `?taximarker=classic` | No yellow triangle over the empty taxi. Default: the triangle hovers over the taxi while no rider is aboard | | ported | [gameplay.md](gameplay.md#the-taxi-marker) |
| `?camreturn=classic` | The camera stays where the player panned it, instead of riding back to the taxi after 1.5s with no touch on the map | #530 | ported | [rendering.md](rendering.md#getting-back-to-the-taxi) |
| `?taxidamage=classic` | The taxi's paint dulls toward `taxiGrime` as it takes damage, instead of chipping to bare metal at the struck corner | #632 | web only | [traffic.md](traffic.md) |
| `?partdamage=classic` | The shop's parts hold the lids shut (motor and glove with the ram bar: hood; magnet, ejector seat and rocket engine: trunk) and never come off. Default: the lids flap with them on, and a hit at 34% HP or less tears off what is on the trunk | #1039 | ported | [gameplay.md](gameplay.md#what-damage-does-to-the-parts) |
| `?wearout=classic` | The monster wheels, the boxing glove and the ram bar stay on for the run. Default: they are good for one shift, and fall off rusted on the next visit to the garage. In the app: `-wearout classic` | #1089 | ported | [gameplay.md](gameplay.md#parts-that-wear-out) |
| `?taxichips=classic` | The taxi's paint chips anywhere on the body, roof and lids included, instead of only at the bumpers, wings and body corners | #729 | ported | [traffic.md](traffic.md) |
| `?markings=classic` | The street paint before 2026-11-24: four fat bars at every signalised crossing, clean centre dashes. The default is worn paint with a few of each: zebras at three junctions, two STOPs, bike lanes on one street and down the river side of both bank roads, a green bike box, and an amber keep-clear box and a TAXI rank at the garage; no median stubs at the arterial islands' noses; cobbled strips joining the main roads' flower islands across T junctions (never a four-way); steel finger joints where the road meets each bridge. Also the kerb stone a cooler grey than the pavement (classic: #B3A994), with three red and two green painted kerbs, a yellow kerb round the cemetery and one red park side. Headless tools take `MARKINGS=classic` | | ported | [city.md](city.md#street-markings) |
| `?mirrors=classic` | No wing mirrors on the taxi, the fleet cars or the box trucks | | ported | [rendering.md](rendering.md#wing-mirrors--geometrymirrorsjs) |
| `?santahat=classic` | No Santa hat on the taxi at the holidays. Default: at the holidays (December and January, or `?holiday=on` / `?snow` to preview it) an oversized Santa hat sits in the middle of the roof, leaning with the car's speed changes, and the roof sign comes off for it | | ported | [rendering.md](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs) |
| `?roofsign=classic` | No roof sign on the taxi. Default: a white pulsing topper that pops up out of the roof with a flip when the taxi is free, bobs on its mount, and fades away when a rider boards | | ported | [gameplay.md](gameplay.md#the-taxis-roof-sign) |
| `?taxiroof=classic` | The taxi's cabin is one dark glass box again, instead of a yellow roof over a band of windows | #530 | ported | [rendering.md](rendering.md#the-taxis-roof--geometrytaxijs) |
| `?locogrey=classic` | The fuel arc's climb out of empty in muted gold rather than grey, with no flash when Loco Mode wakes | — | ported | [gameplay.md](gameplay.md#crazy-taxi-mode) |
| `?locobar=classic` | The fuel arc with no tailpipe flame burning off its front | — | ported | [gameplay.md](gameplay.md#crazy-taxi-mode) |
| `?buttons=classic` | The NES B and A with their white shine (glint, dot, the dish's lit rim), and the fuel arc 8 units closer to Loco Mode | — | ported | [gameplay.md](gameplay.md#crazy-taxi-mode) |
| `?pedals=classic` | The round pedals with stop and lightning icons (not the NES B and A buttons), the wider ~197° fuel arc, and the 🚨 on the cash row instead of over Loco Mode | — | ported | [gameplay.md](gameplay.md#crazy-taxi-mode) |
| `?chasesiren=classic` | No 🚨 during a chase | #513 | n/a | [traffic.md](traffic.md#spotted-and-then-caught-or-lost) |
| `?helispot=classic` | The police helicopter's first, brighter and harder-edged searchlight | | ported | [gameplay.md](gameplay.md) |
| `?splashcam=classic` | The startup screen from the game's 33° three-quarter view (the first cut) instead of the low side-on camera | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?introvo=classic` | The backstory in text alone, with no recorded voice reading each line | | ported | [gameplay.md](gameplay.md#the-backstory) |
| `?settings=classic` | Settings shows every row from the start, with only Demo mode hidden until revealed, instead of Sound, Music, SFX, Quality and Antialiasing alone until five taps on its heading | | ported | [gameplay.md](gameplay.md#the-title-screen) |
| `?intro=classic` | Play goes straight to the garage door, with no dispatch backstory first. `?intro=always` tells the story on every Play instead of once per device | | ported | [gameplay.md](gameplay.md#the-backstory) |
| `?texticons=classic` | Speech lines without their inline pictures (the robo-taxi after "rolling toasters" in the backstory) | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?titleintro=blur` | The title's city fades up out of black blurred, the menu fades in and then the blur clears, instead of a sharp city with only the menu fading in | | n/a | [gameplay.md](gameplay.md#the-title-screen) |
| `?titleintro=classic` | The title menu and a sharp city are both on screen the moment the black lifts, with no fade at all | | ported | [gameplay.md](gameplay.md#the-title-screen) |
| `?titlewords=classic` | The title's Play, Settings and Credits as a flat list down the left over a camera sliding across the city, instead of letters standing in its streets | | ported | [gameplay.md](gameplay.md#the-title-screen) |
| `?titleanim=classic` | The title's words rise out of the road and sink back whole, instead of hopping out a letter at a time | | web only | [gameplay.md](gameplay.md#the-title-screen) |
| `?titlecam=reel` | The title screen's backdrop jump cuts between landmarks (court, skatepark, L, burger joint) under the flat menu, and Play cuts to the depot | | n/a | [gameplay.md](gameplay.md#the-title-screen) |
| `?titlecam=classic` | The flat menu, over one slow ellipse round the middle of the city | | ported | [gameplay.md](gameplay.md#the-title-screen) |
| `?splashsound=classic` | The startup screen plays silent, as it first shipped, rather than with the landing, bounce and Loco sounds | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?ejectthrow=classic` | The thrown driver's arc graded only by distance (forward speed `0.7 × closing`, clamped 10-18) at one fixed height and spin, instead of height, spin and distance all scaling with how hard the hit was | | ported | [traffic.md](traffic.md) |
| `?eject=classic` | The wrecked taxi's driver appearing full size in the air above the bonnet and fading in, instead of squeezing out through the windscreen | | ported | [traffic.md](traffic.md) |
| `?poptext=classic` | The flying prices, combo words, checkpoints and race count with their old soft drop shadow instead of the speech card's dark outline | | ported | [gameplay.md](gameplay.md#economy) |
| `?rerun=classic` | Play again and Quit reload the page (a new city, and the whole load again) instead of resetting the run on the same page | | ported | [gameplay.md](gameplay.md#play-again) |
| `?rerunentry=classic` | Play again grows the city out of the ground again (the entrance wave and the L's track) instead of opening on the city already standing | | ported | [gameplay.md](gameplay.md#play-again) |
| `?playagain=classic` | The run-end card ending on the yellow Play again pill instead of a pulsing "Tap to continue" (tap anywhere to play again) | | ported | [gameplay.md](gameplay.md#the-polaroid) |
| `?musicfade=classic` | The music fading over 1.5s as the run-end card appears, instead of playing under the stats and fading over 2.5s once "Tap to continue" comes up | | ported | [audio.md](audio.md) |
| `?statcount=classic` | The run-end stats' old pace: each value fades in with its label and rolls in 0.34s, in yellow, instead of appearing after the label lands and counting for 0.46s in white | | ported | [gameplay.md](gameplay.md#the-polaroid) |
| `?runendfit=classic` | The run-end card at its old size: a bigger print and wider gaps, with no band held at the foot for "Tap to continue", which a five-row table then runs under on a phone | | ported | [gameplay.md](gameplay.md#the-polaroid) |
| `?wreckstill=classic` | The run-end card with no picture on it: the iris closes and the card comes up with only the title and reason on its left, instead of a still of the frame the iris closed onto under them | | ported | [gameplay.md](gameplay.md#the-iris) |
| `?reelshare=classic` | The highlight reel without its Share button | | ported | [gameplay.md](gameplay.md#sharing-the-reel) |
| `?reel=classic` | The run-end card with only the still of the ending in its frame, instead of the run's highlights playing over it | | ported | [gameplay.md](gameplay.md#the-highlight-reel) |
| `?iris=classic` | The run ending without the iris: the card comes straight up over the closing shot, with the polaroid of the ending over its title | | ported | [gameplay.md](gameplay.md#the-iris) |
| `?gameover=classic` | The run-end card without the polaroid of the ending over its title, and with "Tap to continue" grey over the Play again slot instead of pulsing at the foot of the screen | | ported | [gameplay.md](gameplay.md#the-polaroid) |
| `?loader=classic` | No load bar under the startup word, and the GPU warm-up in one frame rather than ten slices | | n/a | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashwait=classic` | The startup screen's black load, with ROCKET RIDES popping up a letter at a time once the game has loaded, rather than the word standing on screen through the load | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashburnout=classic` | The startup screen's taxi sits a third of a second after its last bounce and launches, rather than holding a beat and doing a smoking burnout first | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashangle=classic` | The startup screen's taxi lands dead side-on and leaves in a straight line, rather than landing turned a little toward the camera and steering left out of it | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashsign=classic` | The startup screen's taxi falls with its roof sign already lit, rather than popping it up out of the roof as it lands | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashpart=classic` | The startup screen's taxi falls stock, rather than wearing a random part from the garage shop, a different one each load. `?splashpart=<id>` picks the part (`bar`, `engine`, `glove`, `goose`…; the ids are `PARTS` in game/upgrades.js). In the app it is the launch argument `-splashpart` | | ported | [gameplay.md](gameplay.md#the-shop-part-it-comes-down-wearing) |
| `?splashroad=classic` | The startup screen's asphalt patch with its old two-scale grain instead of the city's procedural asphalt (aggregate, repair patches, cracks) | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashlogo=classic` | The startup screen's plain taxi drop onto the asphalt, with no ROCKET RIDES logo for it to smash through | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?splashat=<t>` | A stills aid for the native port: the startup screen's drop stepped at a fixed 1/60 to timeline time t (seconds; the word stands at 1.05, the car lands at 1.77) once the game has loaded, drawn once and held, with no fade to the title | | n/a | [native.md](native.md#the-startup-screen-native-splash) |
| `?splash=classic` | No startup screen: the game loads behind black and opens on the title menu, with no taxi drop first | | ported | [gameplay.md](gameplay.md#the-startup-screen) |
| `?radiofade=classic` | The station cuts hard between every track, instead of the DJ talking over the start and end of the songs | | ported | [audio.md](audio.md#talking-over-the-music) |
| `?radiocue=classic` | No "♪ ♫ (turns up the radio)" line over the taxi as it first rolls out of the garage after the backstory | | ported | [gameplay.md](gameplay.md#the-backstory) |
| `?radioswell=classic` | The dash radio plays at the crush's own level until the open, instead of 6 dB down and cranked back up as the car rolls out | | ported | [audio.md](audio.md#the-dash-radio) |
| `?radiointro=classic` | The radio is full-range from Play, instead of playing through the taxi's dash speakers until the car rolls out of its garage | | ported | [audio.md](audio.md#the-dash-radio) |
| `?titlemusic=classic` | Songs play back to back under the title menu until Play cuts them, instead of the menu being effects only with the music starting on Play | | ported | [audio.md](audio.md#the-radio) |
| `?menumusic=classic` | The radio's intro plays under the title menu on the first tap, rather than a song until Play | #519 | ported | [audio.md](audio.md#the-radio) |
| `?bubblepaper=classic` | Speech on the white glass card in its dock with a tag on the talker (the racer's offer under a purple "!", its answers stacked under the card), instead of torn scraps of newspaper standing on the talker; the stuck VIP's swearing in a purple comic bubble (web only, that part) | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?bubbles=classic` | Speech bubbles pinned over whatever they are about (cars, riders, the pedal), following it round the screen, instead of a card docked at the top with a small tag on the talker | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?bubblestyle=classic` | The docked speech card and tag in see-through black with white type instead of white with black type | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?bubbleglass=classic` | The docked speech card as the near-opaque white (90%) with a hairline ring, instead of liquid glass | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?bubblestyle=card` | The docked speech card as the white Figma card with its blue gradient | | n/a | [gameplay.md](gameplay.md#speech-bubbles) |
| `?questmark=classic` | No side-quest "!": the street racer's offer shows the speech tag's typing dots ("…"), the garage door has no "!" while the taxi smokes, and the bank rider waits under the urgency pie | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?tipfocus=classic` | A speech tag waiting at the screen edge takes no tap; the racer's still asks from where it is, and nothing pans the camera to the talker | | ported | [gameplay.md](gameplay.md#speech-bubbles) |
| `?hail=classic` | The first tutorial line as a "Tip" ("Pick up rider to start") rather than the rider hailing the cab ("Hey! Taxi!") | | ported | [gameplay.md](gameplay.md#the-opening-tutorial) |
| `?hailbubble=classic` | The rider's "Hey! Taxi!" docks in the speech slot, titled "Rider", with the "…" tag on the rider, instead of standing on the rider's marker | | ported | [gameplay.md](gameplay.md#the-opening-tutorial) |
| `?bubbles=dock` | The docked card with no tag on the talker | | n/a | [gameplay.md](gameplay.md#speech-bubbles) |
| `?copchat=classic` | The police talk: "pull over", "lost the suspect", and dispatch's 10-65 call as a robbery starts (the app has only that call) | #492 | ported | [gameplay.md](gameplay.md) |
| `?renderer=classic` | Draws with three's WebGLRenderer and the GLSL shader patches, as the game did before the WebGPU port. Also what a browser with no WebGPU gets, without being asked | | n/a | [rendering.md](rendering.md#the-webgpu-port) |
| `?gpuerror=<text>` | Set by the page itself, never by hand: a WebGPU start that threw reloads on `?renderer=classic` with the error here, and the page shows it in a strip along the top (tap to dismiss) | | n/a | [rendering.md](rendering.md#the-webgpu-port) |
| `?race=classic` | No street racers: the city before the race vignette, with no violet car tailing the empty taxi to challenge it | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?hydraulics=classic` | The street racer without hydraulics: its body sits still on its wheels through the offer, the start and the finish | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racetap=classic` | The race's count waits on a tap on the racer's "Ready?" once the camera is back from the finish | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racereveal=classic` | The race's finish ring and flag are already down when the camera pans to them, rather than going down as it arrives | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racecount=classic` | The race's three, two, one at 40px a third of the way down the screen, rather than 80px just above the middle | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racecut=classic` | The race's winner brakes to a stop at the line for a second before the cut to the loser, rather than the screen cutting to black the moment it crosses | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?rocketstart=classic` | No rocket start: Loco pressed on the race count's "2" and held to the green is an ordinary start, with no drift-kick launch | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?raceask=classic` | The racer's "Wanna race?" takes no Yep / Nope bubbles and the world does not freeze: a second tap on the racer or its card takes it on, a tap anywhere else turns it down | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racefishtail=classic` | No fishtail: Loco held from the race count's "3" (or from before it) to the green is an ordinary start | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?raceburnout=classic` | No burnout on the line: Loco held through the race count lights the tailpipe plume only, with no tyre smoke, rubber, squeal or body shake | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?raceflag=classic` | The race's chequered flag flies over the turnaround as well as the finish line, rather than the turnaround being the ring alone | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?racetank=classic` | The race tops Loco Mode up to a third of a tank at the green, rather than filling it on the "3" | | ported | [gameplay.md](gameplay.md#the-street-race) |
| `?robbery=classic` | The robbery with no opening cut (straight to the drive-past). Also implies `?bankfare=classic` | #475, #478 | ported | [gameplay.md](gameplay.md) |
| `?bankfare=classic` | The drive-past robbery instead of the bank rider fare | #499 | ported | [gameplay.md](gameplay.md) |
| `?robberyskip=classic` | A tap (or Space/Enter) skips the bank job's cut, as it used to | | ported | [gameplay.md](gameplay.md#the-bank-job) |
| `?eventcard=classic` | A won off-duty event pays its cash alone, with no free shop card. `?eventcard=tyres`, or any other part's id, is always that part, and is paid for a getaway outside a break too | | web only | [gameplay.md](gameplay.md#a-won-events-card) |
| `?eventwon` | Playtest: two seconds into the run a made-up robbery is over, $140 up, to look at the card it is won for. Add `&eventcard=tyres` to pick the part | | n/a | [gameplay.md](gameplay.md#a-won-events-card) |
| `?robberycam=classic` | The bank job's cut framed the first way, averaged on the cab in the ground plane, a held Loco push-in left on, and the L's deck left solid over the shove | | ported | [gameplay.md](gameplay.md#the-cuts-framing) |
| `?bankpickup=classic` | The bank rider is collected anywhere within `ARRIVE_RADIUS` of the bank's junction, from any side, instead of level with the steps on the bank's own street | | ported | [gameplay.md](gameplay.md#the-bank-robbery) |
| `?robberclock=classic` | The getaway's clock: an urgency crystal over the roof, a robber who bails when it runs out, and a $50 bonus that shrinks with it | | ported | [gameplay.md](gameplay.md#no-clock-on-the-getaway) |
| `?getaway=now` | Playtest: every run opens on the robbery, wherever the taxi is, straight into the getaway. The run is not ranked. A random city with no bank reloads for one that has it | | n/a | [gameplay.md](gameplay.md#losing-the-police) |
| `?getaway=classic` | The robbery getaway's four checkpoints and far-side drop-off, instead of the heat meter and a drop-off that appears once the police lose you | | ported | [gameplay.md](gameplay.md#losing-the-police) |
| `?spook=classic` | No glowing orb in the robbery getaway, so the police are never scared of the taxi | | ported | [gameplay.md](gameplay.md#the-orb) |
| `?robberyodds=classic` | The bank rider's coin stays a fair 50/50 instead of loading toward a robbery with each bank ride | #522 | ported | [gameplay.md](gameplay.md#the-bank-job) |
| `?uturn=classic` | The first U-turn, a spin on the spot, instead of the handbrake turn | #458 | ported | [gameplay.md](gameplay.md) |
| `?barrelroll=classic` | Big Air flown level, no barrel roll | #485 | ported | [river.md](river.md) |
| `?bridgejump=classic` | The drawbridge is one long leaf again and re-routes the taxi the moment its lamps start: no Mega Air jump over the rising leaves | | ported | [river.md](river.md#jumping-it-mega-air) |
| `?airtrails=classic` | Big Air's barrel roll without the two streaks of wind off the taxi's back corners | | ported | [rendering.md](rendering.md#the-wind-off-big-air--gameairtrailsjs) |
| `?megaflip=classic` | Mega Air front-flips the taxi once over the drawbridge instead of twice (only with `?bridgeair=classic`, which has it at all) | | ported | [river.md](river.md#jumping-it-mega-air) |
| `?bridgeair=classic` | Joystick mode's drawbridge jump on the assisted flight (Loco's top speed whatever the taxi was doing, 10.5 to 17 up, always down in the first street), and the Mega Air double flip back in every mode. The default flies it off the taxi's own speed and the leaf's own angle, wheels down | | ported | [river.md](river.md#the-bridge-jumps-on-physics) |
| `?airphysics=classic` | Big Air flies the old fixed 20 × 10 arc at any speed, and Mega Air the fixed arc to 14 off the leaf, instead of projectiles off the launch speed (and leaf angle) with a landing assist | | ported | [river.md](river.md#the-drift-launch) |
| `?bigair=classic` | A route turning at an arched bridge's far bank cancels Big Air again (the ordinary hop) instead of flying straight on and re-planning | | ported | [river.md](river.md#the-drift-launch) |
| `?bigairroute=classic` | The router stops tipping equal-length routes toward going straight on off an arched bridge (room for Big Air) | | ported | [gameplay.md](gameplay.md#routing) |
| `?vip=classic` | VIP riders (the purple question mark, triple pay) spawn again; off by default | | ported | [gameplay.md](gameplay.md#vip-pickups) |
| `?firstpickup=classic` | The run's first rider is drawn anywhere within a block of the taxi's next junction, behind it included. Default: straight ahead, else a legal turn at that junction, else one move further on | | ported | [gameplay.md](gameplay.md#extra-fares-and-prioritisation) |
| `?luggage=classic` | Every rider empty-handed. Default: about two in five ordinary riders wait with luggage (a wheeled suitcase on the kerb or a duffel in the hand), put away as they get into a car | | ported | [gameplay.md](gameplay.md#luggage) |
| `?bigairfuel=classic` | A Big Air landing pays no Loco back, instead of a sixth of the tank | | ported | [gameplay.md](gameplay.md#the-combo-meter) |
| `?crush=classic` | Big Air coming down on a car is a hit (usually the wreck) instead of Crushin' It | | ported | [gameplay.md](gameplay.md#the-combo-meter) |
| `?crushsplash=classic` | Crushin' It wrecks only the car landed on; no splash, no Pile-Up | | ported | [gameplay.md](gameplay.md#the-combo-meter) |
| `?crushslowmo=classic` | Crushin' It plays at full speed, with no slow-mo on the crush | | ported | [gameplay.md](gameplay.md#the-combo-meter) |
| `?overtake=classic` | The overtake combo judges the road before pulling out: it waits until the car is close, won't pull out round a car turning left, and only swerves round a slow car in the junction it has a clean line round. The default throws the taxi into the oncoming lane the moment the combo lands, whatever is there, or up on the kerb round the right of a car signalling left | | ported | [traffic.md](traffic.md#overtaking) |
| `?peek=classic` | The overtake's kerb peek fires on any car showing a left blinker anywhere in the combo's 30-unit reach, including one whose lamp is still lingering from the turn it just finished, and stays up on the pavement until the turner is well behind (and on round the next car). It also holds a car being passed at its line rather than letting it turn left across the taxi. The default peeks only from close behind a car already part way round its left (a cop too), never on the blinker alone, drops back the moment it is out of the lane, and leaves traffic alone | | ported | [traffic.md](traffic.md#overtaking) |
| `?scatter=classic` | Ambient cars in front of the boosting taxi flee it: they floor it to 2x cruise and re-roll their turn toward straight on, whatever they were signalling. The default leaves traffic alone; cops and the fire engine still clear their lane with the siren on | | ported | [traffic.md](traffic.md#overtaking) |
| `?passturn=classic` | The taxi pulls out to overtake a car already turning left across it, and grinds along its side | #520 | ported | [traffic.md](traffic.md) |
| `?swerve=classic` | The overtake combo is for a car in front only: a car stopped or creeping in the junction ahead is hit rather than swerved round | | ported | [traffic.md](traffic.md#swerving-round-a-car-stood-in-the-junction) |
| `?passpace=classic` | The overtaking taxi held back to the passed car's speed while it swings out, and to a truck's through every junction of the pass | #520 | ported | [traffic.md](traffic.md) |
| `?hop=classic` | A hop can stall in mid-air: braking (or crawling) over the hump hangs the taxi in the air | | ported | [river.md](river.md) |
| `?fuel=limited` | Steering's bottomless Loco tank (and hidden gauge) back to the ordinary one that drains and refills: with the combined pill, gas speed once it runs dry | | n/a | [gameplay.md](gameplay.md#steering) |
| `?stick=float` / `=follow` / `=classic` | How Joystick mode's touch stick is held, over the Settings page's Stick row. `float` (the default): the centre is where the thumb lands. `follow`: it also trails the thumb past the rim. `classic`: the drawn centre, a 34px throw and a 12px dead zone, instead of 48 and 8 | | ported | [gameplay.md](gameplay.md#the-touch-stick) |
| `?controls=classic` | Joystick mode's stick and pedals as they were: a dark blurred well with a dark knob, and the NES B and A discs, instead of plain translucent white glass discs with a springy press | | ported | [gameplay.md](gameplay.md#steering) |
| `?locobutton=classic` | Joystick mode's row of three — brake, a green gas pedal and Loco on its own button — instead of gas and Loco in one pill | | ported | [gameplay.md](gameplay.md#steering) |
| `?steer=rails` | The queued-turn stick (snap to a street, turn at the next corner, flick to overtake) instead of free driving | | n/a | [gameplay.md](gameplay.md#steering) |
| `?god` | Nothing ends the run on its own, for testing: hits from cars, walls and police rams still bump but cost no HP, a rider whose clock runs out walks off without a strike, and the police never bust you. The shift's buzzer still ends a shift. A `?god` run is unranked: it goes on neither the local score table nor Game Center | | n/a | [gameplay.md](gameplay.md) |
| `?bridgewall=classic` | Joystick mode's river walls stand at the bank streets' kerbs and each bridge's road edge, two units inside the railings drawn on the embankment walks and the bridge footways, instead of at the railings themselves | | ported | [gameplay.md](gameplay.md) |
| `?skateride=classic` | Joystick mode meets the skate park's quarter pipes and funbox as walls (their whole footprints), instead of riding up the transitions, over the decks and across the funbox | | ported | [gameplay.md](gameplay.md) |
| `?pilotless=classic` | Joystick mode's corner pilot flies every turn the stick asks for, instead of leaving the steering to the player whenever the stick's own swing is clear of walls and traffic (and finishing it if the stick is let go mid-swing) | | ported | [gameplay.md](gameplay.md) |
| `?favourturn=classic` | Joystick mode reads a push between a side street and straight behind as whichever street it is nearest, a reversal included, instead of as the side street unless it is within 23° of straight behind | | ported | [gameplay.md](gameplay.md) |
| `?pilotown=classic` | Joystick mode's corner pilot lets go of a turn 30° short of the street and lane assist and the turn detent finish it, instead of the pilot flying the turn onto its lane and lane assist easing back in after | | ported | [gameplay.md](gameplay.md) |
| `?pilotgap=classic` | Joystick mode's corner pilot flies its own lane onto the new street whatever is in it, instead of picking the clear opening (its lane, the centre gap or the oncoming lane) past a car in the way | | ported | [gameplay.md](gameplay.md) |
| `?driveviz` | Free driving opens with the steering debug overlay on: the stick ring, magnet windows, raw/corrected/final headings and road keeping round the taxi, and, while a pad steers, the stick and its numbers in the top-left corner, and the turn detent in magenta with a pill saying when it holds and why it let go. `?driveviz=turn` draws only the turn detent; `?driveviz=walls` draws only the free-driving collider's walls over the city (red where the car meets them, faint yellow where its centre stops; `&walls` adds them to another overlay); `?driveviz=pilot` draws only the corner pilot (exit lane, aim cross, arc), the nose and the stick's heading, with its numbers in the pill and a panel of the run clock, the stick and the pedals; under `npm run dev` it also records the drive to `drive-logs/` ([testing.md](testing.md#recording-a-drive--drivevizpilot-and-drivereplaymjs)). `V` toggles it | | n/a | [gameplay.md](gameplay.md#the-camera-in-free-driving) |
| `?freeassist=off` | Free driving without the heading magnet that pulls a push within 16° of a street onto it | | n/a | [gameplay.md](gameplay.md#steering) |
| `?drift=classic` | Joystick mode's drift back to the tap: a quick brake tap mid-turn, back on the gas, straighten up to kick, instead of the handbrake (tapped or held) then the gas | | ported | [gameplay.md](gameplay.md#steering) |
| `?lanethrough=classic` | Joystick mode's lane assist lets go at the end of the lane at the Y and the V instead of following the junction's own path onto the road that carries on | | ported | [gameplay.md](gameplay.md#steering) |
| `?lanesettle=classic` | Joystick mode's lane assist pulls toward the lane while the car is still sliding out of a corner, swinging the nose past the street, instead of waiting for the slide to end | | ported | [gameplay.md](gameplay.md#steering) |
| `?pushturn=classic` | Joystick mode: sliding the thumb on after a turn, without lifting it, is judged from the street before the turn, so a wide push for a side street can spin the taxi round and a shallow one be ignored | | ported | [gameplay.md](gameplay.md#steering) |
| `?wallhold=classic` | Joystick mode: a wall the taxi is pushed against swings the nose along itself while the stick turns it back, which can drive it off sideways from a still thumb, instead of the nose staying on the stick | | ported | [gameplay.md](gameplay.md#steering) |
| `?onepush=classic` | Joystick mode: the side street a push is for is judged again every frame, and from an older street when corners are chained, so the taxi can swing away from a still thumb; lane assist pulls a held stick up to 22° instead of 8° | | ported | [gameplay.md](gameplay.md#steering) |
| `?flick=classic` | Joystick mode: a quick flick against a turn swings the nose at the full rate and pushing back goes the short way round, which can spin the taxi out of the turn it was in | | ported | [gameplay.md](gameplay.md#steering) |
| `?thumbroll=classic` | Joystick mode: sliding the thumb on round the rim in the middle of a turn can swing the taxi back round the other way | | ported | [gameplay.md](gameplay.md#steering) |
| `?bankcut=classic` | Joystick mode: the corner pilot holds the taxi on the road until a corner opens, instead of cutting across open ground (a park, a plaza, a river bank) to the street | | ported | [gameplay.md](gameplay.md#steering) |
| `?passassist=classic` | Joystick mode: a flick with a slower car ahead only steers, and moving over, getting by and moving back are the thumb's | | ported | [gameplay.md](gameplay.md#steering) |
| `?laneassist=classic` | Joystick mode's lane assist back to its old strength (0.8, 15° of bend, 2.5/s) from full (1, 22°, 3.5/s) | | ported | [gameplay.md](gameplay.md#steering) |
| `?freestops=classic` | Joystick mode without driving into the stops: the drive-throughs and the garage only take the taxi on a tap, and the garage door stays shut until the visit | | ported | [gameplay.md](gameplay.md#steering) |
| `?routelive=classic` | Joystick mode's route band stays fixed from the pickup rather than re-routing from the taxi as it drives | | ported | [gameplay.md](gameplay.md#steering) |
| `?candycane=classic` | Santa's route band painted in the fare's clock colour like any other, not red and white candy cane stripes | | ported | [gameplay.md](gameplay.md#the-route-band-wears-it-too) |
| `?pathline=classic` | The route drawn as a lane-wide glowing band with arrowheads, not a torn strip of yellow paper that falls apart toward the drop-off (the Drop-off path row in Settings, held) | | ported | [gameplay.md](gameplay.md#steering) |
| `?routedir=classic` | Joystick mode's route band without the arrowheads flowing toward the drop-off | | ported | [gameplay.md](gameplay.md#steering) |
| `?offmarkers=classic` | Joystick mode's off-screen arrows at the old size and 36px from the edge, rather than bigger and 72px in | | ported | [gameplay.md](gameplay.md#steering) |
| `?creep=classic` | Joystick mode's stick does nothing to a car off the gas, instead of creeping it toward where the stick points | | ported | [gameplay.md](gameplay.md#steering) |
| `?reverse=classic` | Joystick mode backs up on the brake alone once stopped, without the stick pulled back | | ported | [gameplay.md](gameplay.md#steering) |
| `?leafair=classic` | Mega Air off the drawbridge pays its full lip kick, 10.5 floor and double flip off a leaf that has barely moved, rather than in proportion to the leaf's angle below 8° | | ported | [river.md](river.md#jumping-it-mega-air) |
| `?armbreak=classic` | A drawbridge gate arm the taxi goes through is flung up and drops back 1.6s later, rather than snapping into pieces | | ported | [river.md](river.md#jumping-it-mega-air) |
| `?bridgesmash=classic` | Joystick mode's drawbridge arms give only while the leaves are rising through 8°–45°, as on the rails, rather than whenever the leaves are below 45° | | ported | [gameplay.md](gameplay.md#steering) |
| `?freebridge=classic` | Joystick mode drives straight across the drawbridge whatever it is doing: the arms are not a wall and there is no Mega Air | | ported | [gameplay.md](gameplay.md#steering) |
| `?freeair=classic` | Joystick mode without Big Air off the arched bridges (or Mega Air off the drawbridge): the taxi drives over the hump flat, kick or not | | ported | [gameplay.md](gameplay.md#steering) |
| `?turnassist=classic` | Joystick mode with the turn detent back on (off by default since 2026-12-24): a nose coming round a corner is held on the street rather than going wherever the stick points | | ported | [gameplay.md](gameplay.md#steering) |
| `?locozoom=classic` | Joystick mode keeps Loco's camera push-in (off there, since Loco is the gas and always held) | | ported | [gameplay.md](gameplay.md#steering) |
| `?driftice=classic` | Joystick mode's held drift back to the handbrake that scrubbed speed first and then gripped, instead of keeping its speed and sliding tail out for as long as the brake is held | | ported | [gameplay.md](gameplay.md#steering) |
| `?driftboost=classic` | Every taxi's drift pays its boost, not only one on the garage's chrome wheels | | ported | [gameplay.md](gameplay.md#steering) |
| `?driftkick=classic` | Joystick mode's drift is a slide that pays nothing: no exit kick, no Loco refund, no chain | | ported | [gameplay.md](gameplay.md#steering) |
| `?wallsparks=classic` | Joystick mode's walls throw no sparks: no spray on a building or river-wall hit (nor the bump sound and shake from 7 u/s) and no stream while sliding along one | | ported | [gameplay.md](gameplay.md#steering) |
| `?foliagefx=classic` | Joystick mode drives through trees and median flower beds without knocking any leaves or petals loose | | ported | [gameplay.md](gameplay.md#steering) |
| `?bighits=classic` | Smaller hits: a post box tips over where it stands with a few letters and one puff of dust, trees swing about half as far and lose a third of the leaves, and the fences, hydrants, graveyard and roadworks throw less. The default knocks props flying over the taxi, all scaled with speed. The app has no switch back. Headless tools take `BIGHITS=` | | ported | [city.md](city.md#the-post-box-and-the-hot-dog-cart) |
| `?freeprops=classic` | Joystick mode drives straight through the post boxes and the hot dog cart instead of knocking them over | `FREEPROPS=classic` | ported | [gameplay.md](gameplay.md#steering) |
| `?skatewall=classic` | Joystick mode drives through the skatepark's quarter pipes and funbox instead of stopping against them | | ported | [gameplay.md](gameplay.md#steering) |
| `?treesway=classic` | Joystick mode stops against the park and courtyard trees' trunks (posts of radius 0.6), and nothing shakes, instead of driving through the trees and setting them swaying | | ported | [gameplay.md](gameplay.md#steering) |
| `?signsway=classic` | Joystick mode stops against the gas station's pylon sign as a solid post, instead of driving through it and setting it waggling | | ported | [gameplay.md](gameplay.md#steering) |
| `?kerblean=classic` | Joystick mode lifts the taxi flat onto a pavement instead of wheel by wheel, so it no longer tilts with one side up on the kerb | | ported | [traffic.md](traffic.md#the-taxis-suspension) |
| `?suspension=classic` | The taxi corners bolt upright in Joystick mode and rides a perfectly smooth road, instead of leaning out of its turns and rocking over road bumps | | ported | [traffic.md](traffic.md#the-taxis-suspension) |
| `?ltrainposts=classic` | Joystick mode drives through the L train's columns instead of being slid round them | | ported | [gameplay.md](gameplay.md#steering) |
| `?pilot=classic` | Joystick mode leaves a turn to the stick, instead of the corner pilot steering it onto the street the stick asks for (holding off a turn pushed too early, scrubbing speed for one pushed too late) | | ported | [gameplay.md](gameplay.md#steering) |
| `?corners=classic` | Joystick mode meets a building corner or a bridge end it is about to clip as a wall (a dead stop when clipped near square) instead of sliding round it | | ported | [gameplay.md](gameplay.md#steering) |
| `?copwall=classic` | Joystick mode drives through the cruiser parked at the donut shop instead of sliding round a rounded capsule on it | | ported | [gameplay.md](gameplay.md#steering) |
| `?pondsplash=classic` | Joystick mode drives across the duck pond without a splash, spray or wet tracks out | | ported | [gameplay.md](gameplay.md#steering) |
| `?turf=classic` | Joystick mode drives across a lawn as if it were tarmac: no ruts, clods, soil dust, mud prints or rougher ride | | ported | [gameplay.md](gameplay.md#steering) |
| `?edgewall=classic` | Joystick mode's island edge back at the ring road's outer kerb, instead of 21.5 units past the ring road's centreline, halfway into the fade (5-by-6 city only; the big city always keeps the old line) | | ported | [gameplay.md](gameplay.md#steering) |
| `?freetraffic=classic` | Traffic does not see the free-driven taxi: a car comes up behind it stopped in a lane and drives into it, instead of queuing behind it | | ported | [gameplay.md](gameplay.md#steering) |
| `?pedals=classic` | Free driving's cruise and Loco: hands off holds cruise and Loco is a boost on top, instead of gas and brake where hands off rolls to a stop | | ported | [gameplay.md](gameplay.md#steering) |
| `?steer=swipe` | Pac-Man steering by swiping on the map (the prototype's first cut) instead of the stick bottom left; the pedals go back to the middle and the map stops panning | | n/a | [gameplay.md](gameplay.md#steering) |
| `?steerline=off` | Hides the stick's debug line off the taxi's nose (thin white = raw thumb, yellow = the street it snapped to) | | n/a | [gameplay.md](gameplay.md#steering) |
| `?stickpass=classic` | Under the stick, keeps the overtake on the Loco blip combo instead of a flick left round a car and a flick right back in | | ported | [gameplay.md](gameplay.md#steering) |
| `?orient=classic` | The game no longer locked to landscape: the iOS app upright unless Joystick mode is on, and a phone browser held upright plays in portrait instead of being asked to turn | | ported | [gameplay.md](gameplay.md#steering) |
| `?landscape=classic` | A phone held sideways frames the city the old way, the whole map squeezed into the short side, and stops panning and following | | ported | [gameplay.md](gameplay.md#steering) |
| `?padview=classic` | A game controller in use keeps the desktop framing (whole city, no follow) instead of the landscape phone's | | ported | [gameplay.md](gameplay.md#a-game-controller) |
| `?steer=classic` | Tap-a-rider auto-routing, the game before Joystick mode became the default (2026-12-06), for the load, whatever the Settings switch says. Any other `?steer=` value (`free`, `rails`, `swipe`) turns steering on for the load regardless of the switch | | ported | [gameplay.md](gameplay.md#steering) |
| `?route=classic` | The route stops dead at the rider's kerb, with no stub past the pickup | #480 | ported | [gameplay.md](gameplay.md) |
| `?newmove=classic` | The New Move cards, cut from the game, back after the run. `=midrun` shows them a beat after a drop-off instead (web only) | #493 | ported | [gameplay.md](gameplay.md) |
| `?moveexit=classic` | The after-run New Move card closes back onto the run-end table and its Play again, instead of starting the next run | | ported | [gameplay.md](gameplay.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards) |
| `?cashstack=classic` | No pile of notes beside the cash counter. `=side` looks at the pile nearly edge-on instead of from above | | ported | [gameplay.md](gameplay.md#the-cash-stack) |
| `?edgepie=classic` | A waiting rider off screen gets the flat pin with a copy of their pie, rather than their own 3D icon slid to the frame edge | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?edgearrow=classic` | A small arrow beside every rider's icon parked at the frame edge, and the icons parked in the pointers' own band (72px in under Joystick mode) instead of 30px from the glass | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?edgesize=classic` | Every off-screen rider's icon drawn at one size and solid, rather than smaller and fainter the farther the rider is from the taxi | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?pinhide=classic` | A waiting rider's off-screen pin stays up until their disc is inside the arrows' edge band (72px in under Joystick mode), rather than coming down as soon as the rider is on screen | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?markers=classic` | Waiting riders' off-screen marks are arrows like the drop-off's, rather than a pin with the rider's pie in it | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?arrowpulse=classic` | The off-screen fare arrows hold still at the frame edge, with no slow swell and lean toward their mark | | ported | [rendering.md](rendering.md#off-screen-fare-pointers) |
| `?slicepulse=classic` | The rider's pie (and its off-screen arrow) does not knock when it loses a slice. Headless tools take `SLICEPULSE=classic` | | ported | [rendering.md](rendering.md#the-fare-marker--gamefaremarkerjs) |
| `?cardcombo=classic` | The New Move card without the combo meter and purple combo word over its clip, and without the ring on the key to press next | | ported | [gameplay.md](gameplay.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards) |
| `?overtakekeys=classic` | The Overtake card's old key row: both A keys orange once pressed, instead of grey unless held with a ring filling round the held one | | ported | [gameplay.md](gameplay.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards) |
| `?movecard=classic` | The New Move card's clip bare with rounded corners (not on polaroid paper), and its pedal keys drawn as the HUD buttons (not flat) and greyed until pressed | | ported | [gameplay.md](gameplay.md#new-move-unlocked-the-overtake-u-turn-and-drift-cards) |
| `?garageplace=classic` | The depot can land on the block straight behind the L (the column whose door faces the track), where the deck and a passing train hide the door and the drive-out | | ported | [city.md](city.md#the-depot-block) |
| `?garage=classic` | The garage without its shop: a flat $25 repair behind the door, damaged taxis only, and no parts on the taxi (default: a visit goes inside, to repairs and upgrades) | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?shophours=classic` | The garage is open all run, on shift too (default: shut until the shift is cleared, repairs included) | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?garageroom=classic` | The inside of the garage as a page of its own in a frame, with its own renderer and shiny materials (default: a room the game draws itself, with a deck of cards) | | n/a | [gameplay.md](gameplay.md#the-garage-shop) |
| `?ink=classic` | The city and the garage without the comic-book ink (default: the Yours look, with an Ink row in Settings to change it or turn it off) | | ported | [rendering.md](rendering.md#ink--gamegpuinkjs) |
| `?garageui=bill` | The garage's menu as a paper invoice down the left that sells four parts and a roll of the dice (default: a deck of upgrade cards, right to try on and left for the next, with a pack of two more) | | n/a | [gameplay.md](gameplay.md#the-garage-shop) |
| `?itempage=classic` | The one-use item over the gas as a round button with a yellow rim. The default is a tiny newspaper front page that slaps in and rips off | | ported | [gameplay.md](gameplay.md#the-item-slot) |
| `?tilt=classic` | The garage's stack of cards holds still when the phone is tilted (default: its cards shift with the gyroscope, as if at different depths). `?tilt=ask` lets an iPhone's browser ask to read the gyroscope, on the first touch in the garage; the app never has to | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?shop` | Straight into the garage with $600 of made-up money and a dented taxi, for trying its menu. `&parts=monster,glove,bar` drives in with them worn out. With `&title=off&intro=classic&tutorial=off` | | n/a | [gameplay.md](gameplay.md#the-garage-shop) |
| `?host` | `/garage/` only, set by the game on the frame it opens: wait to be told who has come in, and hide the debug buttons | | n/a | [gameplay.md](gameplay.md#the-garage-shop) |
| `?ratio=2` | `/garage/` only, likewise: the pixel ratio to draw at | | n/a | [gameplay.md](gameplay.md#the-garage-shop) |
| `?parts=glove` | Shop parts on the taxi without the shop, for testing: a comma list of `bar`, `engine`, `jet`, `tyres`, `monster`, `cham`, `glove`, `magnet`, `oil`, `eject`, `spoiler`, `goose`, `disco`, `skis`, `siren`, `paint`, `sombrero`, `beanie`, `cowboy`, `dog`, `mohawk`, `fez`, `life`, or `all`. In the app: `-parts` | | ported | [gameplay.md](gameplay.md#parts-on-the-street) |
| `?garagetaxi=classic` | With `?garageroom=classic`: the garage's lift carries the detailed close-up taxi (default: the same taxi you drive) | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?taxibody=classic` | The box-built taxi: flat bonnet and boot, black box mirrors, and its own simpler bull bar, motor and wheels (default: the garage's car at street density) | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?taxitrim=classic` | With `?taxibody=classic`: that taxi without its round headlights, tail lamps, plate and wheel-arch lips | | ported | [gameplay.md](gameplay.md#the-garage-shop) |
| `?garageroute=classic` | The depot is reached by a right turn off the near lane only, so a taxi on the far side of the road goes round the block (default: it can also turn left in, waiting for a gap) | | ported | [gameplay.md](gameplay.md#repairs-at-the-depot) |
| `?glint=classic` | No glint off the taxi's front-right fender as it rolls out of the garage (at the top of a run and after a repair) | | ported | [gameplay.md](gameplay.md#the-opening-vignette) |
| `?repairtip=classic` | The depot's repair tip as the New Move-style card with a clip of the visit, once ever, stopping the world (not a line in the speech card, once per run until the depot has been used) | | ported | [gameplay.md](gameplay.md#the-depots-tip) |
| `?sunrays=classic` | No sun rays in a squall's wake: the cell goes over and the sun simply comes back | | ported | [rendering.md](rendering.md#a-squall--the-default-weather-gamesqualljs) |
| `?squallramp=classic` | A squall's edge arriving all at once: shade, rain and city lights over the same few seconds, and the whole sky greying the moment a cell comes on | | ported | [rendering.md](rendering.md#a-squall--the-default-weather-gamesqualljs) |
| `?lightning=classic` | A squall with no lightning: no crossing is a thunderstorm | | ported | [rendering.md](rendering.md#lightning-in-the-squall--gamelightningjs) |
| `?crt=classic` | The clean frame, without the CRT screen ported from Grog (curvature, scanlines, aperture grille, vignette, edge aberration, flicker). `off` works too | | ported | [rendering.md](rendering.md#the-crt-screen--gamecrtjs) |

## Gameplay switches and tuning

| Param | Does | Doc |
|---|---|---|
| `?drag=on` | Turns the route-band drag back on (tap-a-street is the default way to bend a route) | [gameplay.md](gameplay.md) |
| `?chips=on` | The HUD rider chips instead of the edge arrows | [gameplay.md](gameplay.md) |
| `?combo=run` | The combo meter carries across fares instead of cashing per ride | [gameplay.md](gameplay.md) |
| `?combohits=classic` | In Joystick mode a hit that costs HP empties the combo meter again (by default only tap-a-rider resets it on a hit) | [gameplay.md](gameplay.md#the-combo-meter) |
| `?rating=off` | Three strike rings instead of the star rating | [difficulty.md](difficulty.md) |
| `?stars=classic` | Show the star rating under the cash (hidden by default since 2026-10-20; the rating still fires you) | [difficulty.md](difficulty.md) |
| `?hudlayout=classic` | The combo meter top centre, the shift clock under the cash and the 🚨 over Loco Mode, instead of the meter over Loco Mode, the clock top centre and no siren | [gameplay.md](gameplay.md#the-week) |
| `?modes=classic` | With `?story=classic`: the title's one Play, playing whichever mode was last picked | [gameplay.md](gameplay.md#the-week) |
| `?days=classic` | The plain shift with no earnings target and no week, instead of today's day | [gameplay.md](gameplay.md#the-week) |
| `?day=mon` / `?day=reset` | Play that day (`fri`, `sat`, `sun`, `mon`) without saving the week, or send the saved week back to Friday | [gameplay.md](gameplay.md#the-week) |
| `?shift=classic` / `?shift=90` | The endless run instead of a five-minute shift, or a shift of that many seconds (unranked) | [gameplay.md](gameplay.md#the-shift) |
| `?grace=1.6` | How long a newly caught car is tailgated before holding Loco rams it (default `OVERTAKE_GRACE`); `0` is the old rule | [gameplay.md](gameplay.md) |
| `?pressgrace=classic` | No grace on a fresh Loco press behind a car: the combo's first tap from a taxi already sitting behind one can ram it | [traffic.md](traffic.md) |
| `?hitcue=chip` / `edge` / `both` | A cue for how much a hit cost: a bar over the roof, a red edge, or both. Off by default | [gameplay.md](gameplay.md) |
| `?lights=on` | Junctions run their signal phases instead of all-way stops (pair with `?stopbars=on`) | [traffic.md](traffic.md) |
| `?stopbars=on` | Shows the stop bars, hidden by default | [traffic.md](traffic.md) |
| `?blend=additive` | How the route band mixes with the road: `normal`, `additive`, `screen`, `multiply` | [gameplay.md](gameplay.md) |
| `?flatbed=soon` | The flatbed starts shedding crates three seconds in | [traffic.md](traffic.md) |
| `?fire=soon` | A building catches fire early | [traffic.md](traffic.md) |
| `?garbage=soon` | The garbage truck comes on a second in, headed for the pile nearest the taxi | [city.md](city.md#the-bag-piles-and-the-garbage-truck) |
| `?robotaxi=soon` | The robo-taxis come on from the start instead of after the first drop-off (they still leave the first rider alone) | [gameplay.md](gameplay.md#robo-taxis) |
| `?robodebug` | Draws each robo-taxi's route and goal on the map: cyan while it hunts (to the rider it has claimed), magenta while it carries a rider to their drop-off | [gameplay.md](gameplay.md#robo-taxis) |
| `?race=soon` | The street racer turns up a few seconds in rather than after the 2nd-4th drop-off, and comes back ~12s after each race | [gameplay.md](gameplay.md#the-street-race) |
| `?demo` / `?demo=off` | Demo mode on (or off) for this load, overruling the Settings switch and saving nothing; also reveals that switch | [gameplay.md](gameplay.md#demo-mode) |
| `?parcels=0` / `=1` | Packages off / forced on (they are off in shot mode by default) | [gameplay.md](gameplay.md) |
| `?cars=N` | Total vehicles, taxi included. `?cars=1` leaves the taxi alone on the road | [testing.md](testing.md) |
| `?d=0..1` | Pins the difficulty curve instead of the delivery count | [difficulty.md](difficulty.md) |
| `?difficulty=easy\|regular\|hard` | Pins the Settings Difficulty mode for this load, leaving the saved choice alone | [difficulty.md](difficulty.md#modes) |
| `?seed=N` / `=random` | Another city, or a new one each load. The default is **296**, the native app's (`CITY_SEED`, src/util/shot.js), unless the road paint bake locks one (⚙️ Road paint > Lock game to this seed), which also beats shot mode's default; `?seed=` beats the lock | [architecture.md](architecture.md) |
| `?run=N` | Pins the situation (start, riders, events). Random each load otherwise | [architecture.md](architecture.md) |

## Skipping the front of a run

| Param | Does |
|---|---|
| `?backdrop` | The title screen's city alone, wider, with no startup screen, menu, HUD, sound or input, for the marketing site to frame behind its hero; tells the parent frame when it has drawn (game/backdrop.js) |
| `?backdrop=island` | As `?backdrop`, but framed out to the whole island floating in its fog bank, for the light marketing site to fade into its page (game/backdrop.js) |
| `?dev` | Debug mode, past the title screen and the opening vignette, straight into a run |
| `?quick` | Straight into a playable run: no startup screen, no title (so no backstory), the city already standing, the opening vignette settled, no tutorial and no day card. Unlike `?dev` the ⚙️ panel stays shut and the fare clocks run. Plays whichever mode was last picked |
| `?debug` | The ⚙️ panel. Fare clocks are frozen while it is on |
| `?settings` | Same as `?debug` |
| `?audio` | Same as `?debug`, for the Audio sections ([audio.md](audio.md)) |
| `?title=off` | No title screen (the city-build intro plays instead) |
| `?vignette=off` | Settles the opening vignette instead of playing it |
| `?tutorial=off` | No tutorial bubbles |
| `?hometip` | Forces the "Add to Home Screen" tip on any platform |

## Looks and weather

| Param | Does |
|---|---|
| `?roads=classic` | The roads before the grey was broken up: the lighter blue-grey asphalt, the darker pavement and kerb, asphalt bridge decks with no joints, no brick plaza and no asphalt patches |
| `?seamstripes=classic` | The split drawbridge's noses plain concrete with only the black seam line, without the black and yellow hazard stripes either side of it. Striped by default since 2026-10-26 |
| `?bridgemarks=classic` | The dark expansion joint and pale approach slab back across the road at each end of every bridge, in place of the steel finger joints (2026-11-25) |
| `?plazaspot=classic` | The paved plaza on the side-street four-way nearest the middle of the map (beside the garage in most cities) rather than a random one the camera can see. See `placeJunctionPaving` in util/geo.js |
| `?plaza=granite` / `tan` / `classic` | The one paved junction in another stone: warm grey or buff paving in a dark frame, or `classic`, the first plaza's red brick with its faint border. The default is charcoal setts in a pale frame. See `PLAZA_LOOKS` in palette.js |
| `?bridgenormals=classic` | The arched bridge decks lit facet by facet again: ten bands of shading down the carriageway over the hump. By default (2026-10-25) the deck, footways, paint and soffit carry the arch's own smooth normals |
| `?roadtex=classic` | The asphalt as one flat grey, without its colour variation (broad tone, mottle, stains). See `setRoadTexture` in util/geo.js ([rendering.md](rendering.md#roads-bridges-and-the-paved-junction)) |
| `?roadtex=smooth` | The same road variation without the pixel grid: soft runs, wear, stains and grain, as it was before the pixel-art street. See `setRoadPixels` in util/geo.js ([rendering.md](rendering.md#roads-bridges-and-the-paved-junction)) |
| `?roadpx=<n>` | The pixel street's texel in world units: 0.15 as shipped (60 across an ordinary street), 0.5 for chunkier pixels, 0 the same as `?roadtex=smooth` ([rendering.md](rendering.md#roads-bridges-and-the-paved-junction)) |
| `?roadtexamt=<n>` | Scales that variation: 1 is as shipped, 2 twice as strong, 0 the same as `?roadtex=classic` ([rendering.md](rendering.md#roads-bridges-and-the-paved-junction)) |
| `?roadstrokes=classic` | The painted brush strokes back on the streets, each a little lighter or darker and a little red or blue, fading in and out in block-sized patches. Off by default since 2026-10-25 |
| `?painterly=classic` | Without the painterly pass at all: no road strokes even with `?roadstrokes=classic`, and no paved junction |
| `?bloom=off` | No emissive bloom |
| `?ink=off` / `=tone` / `=heavy` / `=yours` / `=quiet` / `=rush` | Holds one look of the comic-book ink (or none), over the Settings screen's Ink row, which sleeps meanwhile |
| `?pathline=paper` / `=rider` / `=yellow` / `=band` | Holds one way of drawing the drop-off path, over the Settings screen's Drop-off path row, which sleeps meanwhile |
| `?grade=<preset>` | Draw this load through one of the colour grade's bundled LUTs (`warm`, `cool`, `teal & orange` as `teal+%26+orange`, `faded film`, `bleach bypass`, `punchy`) without remembering it. See [rendering.md](rendering.md#colour-grade--gamecolorgradejs) |
| `?grade=classic` | The neutral frame: no colour grade at all, as the game shipped before Tyler's look became the default. See [rendering.md](rendering.md#colour-grade--gamecolorgradejs) |
| `?gradesat=<0..2>` | The colour grade's saturation for this load (1 is unchanged), on its own or with `?grade` |
| `?rain` | Rain Mode: overcast, wet streets, rain on the lens |
| `?storm` / `=0.6` / `=night` | The passing storm on a loop, pinned at a point, or the darker storm |
| `?squall=off` / `=0.45` | No squall (on by default) / pinned that far along its crossing |
| `?wet=spray` / `tracks` / `both` / `off` | What the taxi's tyres do on a wet road (default `both`) |
| `?holiday=on` / `=off` | The holiday dressing (the fir, roof lights, frozen rink and skaters, Santa as a rider, the taxi's Santa hat) on or off for this load, whatever the date. Default: on in December and January by the device's date (`HOLIDAY_MONTHS` in util/shot.js) unless the Xmas mode row in Settings says otherwise, off in shot mode. See [rendering.md](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs) |
| `?snow` / `=0.8` / `=off` | The snowstorm and the plow on any run, dressed for the holidays too (on by themselves only on Story's Sunday, the Snow Day) / its cover pinned that deep (0 to 1.1) / no snow on the Snow Day. See [rendering.md](rendering.md#a-snowstorm--the-holiday-weather-gamesnowjs) |
| `?weather=classic` | Every Arcade run gets the squall instead of a chain of rolled weather. See [rendering.md](rendering.md#an-arcade-runs-weather--a-chain-of-rolled-spells-gameweatherjs) |
| `?weather=sun` / `=squall` / `=snow` | Pin an Arcade run's first weather spell to sun, the squall or the spreading snow; the rolls after it carry on |
| `?weatherfast` | An Arcade run's weather clock at 4×, so each spell lasts ~18–33 s (the Settings page's hidden Fast weather row does the same) |
| `?weatherat=` | Seconds: start an Arcade run's weather clock there, e.g. `?weather=snow&weatherat=60` for the snow a minute in (stepped forward through the rolls, so the same run seed lands the same weather) |
| `?snowclear=classic` | No clearing in the falling snow round the taxi (the flakes as thick over the car as anywhere), and flakes sized in world units, growing as the camera zooms in, instead of keeping their play-zoom size on screen. See [rendering.md](rendering.md#a-snowstorm--the-holiday-weather-gamesnowjs) |
| `?snowshader=classic` | The snow cover compiled into the materials only on a snow day, instead of into every prop shader and idle at cover 0. The A/B for its cost on a dry run. See [rendering.md](rendering.md#a-snowstorm--the-holiday-weather-gamesnowjs) |
| `?skating=classic` | The holiday rink's four to six skaters going round in lanes, all in coats, instead of three or four skating freely, the girls in earmuffs and one of them doing spirals, jumps and spins. See [rendering.md](rendering.md#the-holidays--gameholidaylightsjs-the-fir-in-citypropsjs) |
| `?pond=classic` | The lobed round duck pond instead of the rink-shaped one (which freezes into a skating rink under snow). See [city.md](city.md#a-duck-pond) |
| `?fall=off` | Summer trees instead of autumn (under snow the trees are green unless `?fall` is given) |
| `?finishes` | Paints each car finish a flat false colour, to check what the geometry tagged as what |

See [rendering.md](rendering.md) for all of these.

## Renderer budget and diagnostics

| Param | Does |
|---|---|
| `?safe` / `=off` | All four budget flags at their cheapest (no MSAA, 1024 shadows, DPR 1, no AO). On by default on Android; `=off` restores the full budget |
| `?msaa=off` | No multisampling |
| `?shadows=off` / `=1024` | No sun shadows, or that map size (power of two, 256–4096) |
| `?shadowsplit=classic` | One 2048² sun shadow map with PCFSoft, redrawn every frame with every caster, instead of the standing city in a 4096² map drawn once plus a per-frame map of what moves (WebGPU; [rendering.md](rendering.md#two-shadow-maps--gamesplitshadowjs)) |
| `?shadowrecv=classic` | Each lit surface reads the two shadow maps through two whole three `ShadowNode`s (two transforms, four compare taps and a colour-mask read each, 10 texture reads a pixel) instead of one shared lookup with one compare per map (2 reads) (WebGPU; [rendering.md](rendering.md#two-shadow-maps--gamesplitshadowjs)) |
| `?movershadow=classic` | The movers' shadow map island-wide at 2048² instead of 1024² fitted to the camera's view (WebGPU; [rendering.md](rendering.md#two-shadow-maps--gamesplitshadowjs)) |
| `?shadowproxy=classic` | Each person casts into the movers' shadow map piece by piece (nine draws) instead of as one merged proxy that follows the same pose ([game/shadowproxy.js](../src/game/shadowproxy.js)) |
| `?shadowrate=half` / `=classic` | The movers' shadow map (traffic, the taxi, people, boats, the train) drawn every other frame, the frame between reusing the last one, except while the taxi is above 1.25 × cruise. **On by default on a touch screen**, off with a mouse; `=half` forces it, `=classic` draws every frame (WebGPU; [rendering.md](rendering.md#two-shadow-maps--gamesplitshadowjs)) |
| `?shadowexp=` | Shadow measuring knobs for the phone loop, comma-separated, each one losing something: `castoff` stops redrawing the movers' map, `half` is `?shadowrate=half`, `recvoff` keeps both passes but draws no shadow, `onemap` reads the standing city's map only, `dynonly` the movers' only ([game/splitshadow.js](../src/game/splitshadow.js)) |
| `?shadowcull=classic` | Every shadow caster on the island is drawn into the shadow map every frame, instead of only the ones whose shadow can reach the view ([game/shadowcull.js](../src/game/shadowcull.js), [rendering.md](rendering.md#lighting)) |
| `?dpr=N` | Caps `devicePixelRatio` (0.5–4, default 2) and pins it against the Quality setting |
| `?scale=N` / `=classic` | Regular quality's render scale (0.5–2). **Default 1.7**: the canvas draws at 1.7x and the OS compositor stretches it to the screen, as it already did from 2x on a 3x iPhone. `=classic` is Regular's 2x. Ultra keeps 3x; `?dpr=` beats both ([game/gpusharpen.js](../src/game/gpusharpen.js)) |
| `?sharpen=N` / `=off` | Strength (0–1, default 0.5) of the RCAS sharpen pass the render scale adds on WebGPU, while the scale is below 2 (inside AO's last pass when AO is on, its own pass when not) |
| `?ao=on` / `=off` | Ambient occlusion. **On by default in the game** (2026-11-29, with the 1.7x render scale; on WebGPU its frame target also carries the bloom, CRT screen and rim line). Off by default in shot mode, the workshop and the lab (2026-11-28) |
| `?aohalf=classic` | WebGPU: run the occlusion estimator on every pixel of the frame, as before 2026-11-29, instead of at half resolution with a bilinear upsample (game/gpuframe.js) |
| `?aoest=off` | WebGPU, measurement only: keep the AO frame target and its pass but skip the estimator, to split the occlusion's own cost from the target's |
| `?gputime` | WebGPU: timestamp queries on every render pass, read by `__taxi.gpuTime()`; `tools/gputime.mjs` drives it on a real GPU |
| `?overdraw` / `=order` / `=all` | WebGPU: draws the overdraw view instead of the frame, a heat map of fragments shaded per pixel with a legend and live numbers. Bare `?overdraw` models a tiled GPU (iPhone, Mac: opaque sorted for free, cut and blended layers each shade), `=order` an immediate-mode GPU in three's draw order, `=all` every fragment with no depth test. Also in ⚙️ Visuals › Draw calls ([game/overdraw.js](../src/game/overdraw.js), [testing.md](testing.md#how-many-times-each-pixel-is-shaded--the-overdraw-view)) |
| `?opaque=classic` | The see-through canvas: the drawing buffer keeps an alpha channel and the OS compositor blends it over the page every frame. Default is an opaque canvas |
| `?fps=30` | Caps the frame rate, overriding the Settings choice |
| `?fixedstep` | Every frame is exactly 1/60 s of game time, whatever the display does. Off by default; for the native port's parity traces ([native.md](native.md)) |
| `?seedrandom=N` | Replaces `Math.random` with a seeded mulberry32 before any module runs (`util/determinism.js`). Off by default; for the native port's parity traces |
| `?governor=off` | Holds the resolution where the budget put it, instead of stepping down when hot (Ultra never below 2x, Regular's 1.7x to 1.28x) |
| `?govfloor=classic` | The governor's floor before 2026-12-05: a cap under 2x (Regular's 1.7x) is its own floor, so Regular never steps down ([game/governor.js](../src/game/governor.js)) |
| `?thermalgov=classic` | The governor before 2026-12-05 in the iOS app: ignores the phone's thermal state and steps down only once frames slip. Default steps at fair (one step), serious (two), critical (the floor), and lifts after a minute cooler ([util/thermal.js](../src/util/thermal.js)) |
| `?diag` | The on-screen renderer readout |
| `?warmup=classic` | Skips the boot frame that draws every mesh once, so first draws land mid-run again ([game/warmup.js](../src/game/warmup.js)) |
| `?hitch` | The hitch logger: late frames, how long their JS took, shader links, resizes, and hitches a minute with and without a speech card up ([game/hitch.js](../src/game/hitch.js)) |
| `?perf` | The on-device profiler: every frame's gap, JS time by phase, shader links, buffer and texture uploads, resizes and tags, plus a startup timeline, saved into the iOS app's container (or `__perfCapture.last` in a browser). `?perf=nobackdrop` also turns every CSS backdrop blur off and `?perf=nohud` hides everything but the canvas, for A/Bs of the compositor's share for `node tools/ios-perf.mjs pull` ([game/perf.js](../src/game/perf.js), [testing.md](testing.md#profiling-on-the-phone)) |
| `?bot` / `=loco,drift` | The scripted session for profiling (with `&steer=free`, in the landscape Joystick-mode view, still driving by route): fares, Loco, a drift, Big Air, the bank job, a patrol chase and a wreck on a fixed clock, each marked in the `?perf` capture; the taxi can't lose until the wreck. A list plays only those scenes. Driven from the Mac by `tools/ios-perfloop.mjs` ([game/perfbot.js](../src/game/perfbot.js), [testing.md](testing.md#the-unattended-loop)) |
| `?bench` | The step-by-step GPU benchmark |
| `?br=` | Internal to `?bench`: the rows measured so far, carried across its reloads |
| `?soak` / `=20` | The battery and heat soak, in minutes |
| `?st=` | Internal to `?soak`: elapsed time, carried across its reloads |
| `?sr=` | Internal to `?soak`: the rows measured so far |

See [rendering.md](rendering.md) and [testing.md](testing.md).

## Screenshots

| Param | Does |
|---|---|
| `?shot=N` | Shot mode: a fixed framing from `SHOTS` in `src/util/shot.js`, with the city and run seeds pinned and the HUD hidden |
| `?view=x,z,zoom` | Re-frames any shot without adding one |
| `?introAt=1.9` | With an L train shot, freezes the L's intro that many seconds in |
| `?wreckAt=0.4` | With a wreck shot (12, 17, 37), freezes the crash that many seconds in instead of the shot's own beat. `tools/wreckreel.mjs` films from `0` |

See [testing.md](testing.md).
