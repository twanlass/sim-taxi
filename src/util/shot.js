import { ROAD_PAINT_BAKE } from '../city/roadpaintbake.js';
// Deterministic review framings. ?shot=N pins the seed, warms the sim up a fixed amount, freezes
// it and fixes the camera, so before/after screenshots differ only by the change under review.
//
// `select` and `route` put the game into the state a given shot is meant to show — a screenshot
// of an unselected taxi says nothing about whether selection or routing renders correctly.

import { snowDayAtBoot } from '../game/days.js';
import { createDemo } from '../game/progress.js';

export const SHOTS = [
  { name: 'city', description: 'whole city, taxi and waiting fare', target: [0, 0], zoom: 52, warmup: 12 },
  { name: 'routed', description: 'taxi selected with its route drawn', target: [0, 0], zoom: 52, warmup: 12, select: true, route: true },
  { name: 'close', description: 'close on the selected taxi', target: [0, 0], zoom: 26, warmup: 12, select: true, route: true },
  { name: 'pin', description: 'unclaimed passenger — white, not yet aboard', target: [18, 18], zoom: 26, warmup: 12 },
  { name: 'riding', description: 'taxi carrying a fare: its clock overhead and the drop-off ring in the same colour', target: [0, 0], zoom: 44, warmup: 12, select: true, untilPickup: true },
  { name: 'riding-close', description: 'close on the taxi with its roof sign lit', target: [0, 0], zoom: 24, warmup: 12, select: true, untilPickup: true },
  // Asset-inspection framing: close enough to judge vehicle detail that is a couple of pixels
  // wide at play zoom. Cheaper than guessing whether a change to the model actually landed.
  { name: 'vehicles', description: 'extreme close-up for vehicle detail', target: [0, 0], zoom: 9, warmup: 12, select: true, untilPickup: true },
  { name: 'police', description: 'the patrol cruiser out on patrol, bar swinging red and blue, in traffic', target: [0, 0], zoom: 30, warmup: 12, untilPolice: true },
  { name: 'rider', description: 'waiting rider on the kerb', target: [0, 0], zoom: 11, warmup: 12, atPassenger: true },
  // The route band is the one element a short hop tells you nothing about: with the fare two
  // blocks away the two end fades meet in the middle. This one sends the taxi to the far corner
  // instead, so a full-length band with several turns is in frame.
  //
  // Both this and `route-grab` below show the band in `PALETTE.routeLine`'s fallback yellow rather
  // than in a fare's urgency colour, and that is not a bug to fix here: there *is* no fare, since
  // the whole point is a destination further away than any rider. `?shot=1` frames a band that is
  // actually spending someone's clock.
  { name: 'route-far', description: 'the route band, taxi to the far corner', target: [0, 0], zoom: 22, warmup: 12, select: true, routeFar: true },
  // The drop-off, framed on the kerb corner it sits on. It used to be the shot for the pin *before*
  // it was tapped, back when there was such a state, and then for the pin's floating head; the
  // marker is a ring on the road now, and this is the only framing that shows it close up.
  { name: 'dropoff', description: 'the drop-off ring the taxi is driving at', target: [0, 0], zoom: 18, warmup: 12, untilPickup: true, atDropoff: true },
  // The endgame board, at play zoom. `fares.js` records that three *waiting* riders was tried once
  // and "the board stops being readable at play zoom before it stops being solvable" — the ramp
  // now goes to four, so that judgement has to be re-made rather than inherited. It is the one
  // question a screenshot answers better than an assertion, and the only way to reach it otherwise
  // is to play ten fares, so this shot pins the curve at its top and fills the board.
  { name: 'busy', description: 'a full late-game board at play zoom', target: [0, 0], zoom: 52, warmup: 12, difficulty: 1, untilBoardFull: true },
  // The wreck is the only thing in the game with no steady state: it fires once, ends the run, and
  // is over in a second and a half. Without a staged framing the only way to look at the explosion
  // was to crash in a live run and hope to catch the right frame. `wreckAt` is where in the blast's
  // own life the shot freezes — 0.22s of sim time, which is the fireball at full size with the
  // shockwave still crossing the road under it. Zoom matches WRECK_ZOOM, since that is what the
  // camera actually pulls into.
  { name: 'wreck', description: 'the crash blast, frozen at its peak', target: [0, 0], zoom: 26, warmup: 12, wreckAt: 0.22 },
  // The ambient flyover, at play zoom — which is the question it has to answer, since the whole
  // brief is "noticeable without being a distraction". It has the same problem the wreck does:
  // it is up for a few seconds every minute or so, so there is no steady state to point a camera
  // at. 5.3s in is the middle of the run, with the plane over the city.
  { name: 'flyover', description: 'the ambient plane crossing the city', target: [0, 0], zoom: 52, warmup: 12, flyoverAt: 5.3 },
  // The construction zone, close enough to read the cones. It is forty seconds into a run before
  // one appears and it only ever appears once, so like the wreck and the flyover there is no way
  // to look at it without staging it. `roadworkAt` is seconds after it is placed: 1.4 is past the
  // 1.1s rise, so the props are opaque and standing rather than halfway out of the road.
  // The river, and the one span on it that moves. Both have the wreck's problem — a lift is up for
  // a dozen seconds once or twice a session — so `drawbridgeAt` is seconds into the bridge's own
  // cycle, stepped through the real state machine rather than posed. The timings track the cycle
  // and have to be re-derived whenever it moves: barriers take BARRIER_SECONDS (2.2), `clearing`
  // takes as long as it takes to empty the deck (a second, typically, and unbounded by design),
  // and the leaf takes LIFT_SECONDS (6.8). So 6.5 lands the leaf around half way up — the frame
  // that says what the thing is — and 13.0 is past the top with the tug going through.
  { name: 'river', description: 'the river, its bridges and the boats on it', target: [0, 0], zoom: 34, warmup: 12, drawbridgeAt: 13.0 },
  { name: 'drawbridge', description: 'the leaf half way up, with the tug waiting', target: [0, 0], zoom: 17, warmup: 12, drawbridgeAt: 6.5 },
  { name: 'drawbridge-open', description: 'the leaf fully up and the tug going through', target: [0, 0], zoom: 17, warmup: 12, drawbridgeAt: 13.0 },
  // The coast at the river mouth, close enough to judge it. This is the one part of the map where
  // two different kinds of edge have to agree — the island's rim, which dissolves, and the channel,
  // which is a cutting — and every failure there has been a bright speck of sky a few pixels across
  // that a wide framing simply cannot resolve. Pinned on the -x mouth; the two are mirror images.
  { name: 'mouth', description: 'the river running off the coast', target: [-58, 10.67], zoom: 15, warmup: 12 },
  // A boat under way, close enough to see its wake. Worth its own framing because the wake shipped
  // wound upside down and therefore did not draw at all, and *no* wider shot could have shown that:
  // at play zoom a wake is a few pale pixels, and a few pale pixels missing looks exactly like a
  // feature nobody got round to. `drawbridgeAt` is what puts the tug in motion rather than holding
  // station — a boat stopped at a shut span correctly has no wake.
  { name: 'wake', description: 'a boat under way, with its wake', target: [4, 10.67], zoom: 8, warmup: 12, drawbridgeAt: 13.0 },
  { name: 'roadwork', description: 'a street closed for roadworks', target: [0, 0], zoom: 22, warmup: 12, roadworkAt: 1.4 },
  // And the taxi going through it. Same argument as the wreck: the smash has no steady state —
  // it is over in three quarters of a second and it needs the player to have driven at it — so
  // without a staged framing the only way to look at it is to play until a zone appears and then
  // find it. `smashAt` is seconds after the barricade goes: 0.34 is the taxi near the top of its
  // arc with the trestle still cartwheeling and the cones in the air.
  { name: 'roadwork-smash', description: 'the taxi launching off a barricade', target: [0, 0], zoom: 15, warmup: 12, roadworkAt: 0, smashAt: 0.34 },
  // The zone close enough to judge it by. `roadwork` above is at play zoom, which is the right
  // framing for "does this read in a game" and useless for the three decisions that actually needed
  // looking at: the ramp's pitch, the two rows of cones, and whether anything is fighting the road
  // at the barricade line. At 22 the whole zone is about ninety pixels wide.
  { name: 'roadwork-close', description: 'the closed street, close enough to inspect', target: [0, 0], zoom: 11, warmup: 12, roadworkAt: 1.4 },
  // The other half of the wreck. Shot 12 freezes the flash, which is the fire's beat and says
  // nothing about the smoke collar ringing it — that one is thrown outward and only reads once it
  // has travelled, by which time the fireball is gone. 1.15s is a couple of frames past the last
  // flame, so this is the picture the player is left looking at while the retry banner comes up.
  { name: 'wreck-smoke', description: 'the wreck after the fire, its smoke collar still up', target: [0, 0], zoom: 26, warmup: 12, wreckAt: 1.15 },
  // Appended rather than filed next to the flyover it is a sibling of. Shots are addressed by
  // *index* — `?shot=12`, and the comment four lines up names one — so slotting a new entry into
  // the middle silently renumbers every shot after it and every reference to one.
  //
  // The park flock, framed on the park it lives in. Same problem the flyover has — it walks about
  // for most of a run and the departure is over in two seconds — so the take-off is staged. 0.75s
  // in is the leap: the last birds are still leaving the grass while the first are a couple of
  // units up with their wings at full stretch, which is the frame that has to be judged. Zoom 18
  // puts the whole park in shot at a size where a bird is about twenty pixels.
  { name: 'birds', description: 'the park flock going up', target: [0, 0], zoom: 18, warmup: 12, birdsAt: 0.75 },
  // The route band with a finger on it. The drag flourish is the one part of that feature a
  // screenshot answers better than an assertion — whether the lift, the bloom and the handle read
  // as *one* response to a touch or as three things switching on — and it is also the one part
  // that cannot be reached any other way: it exists only while a pointer is down, and shot mode
  // has no pointer. `grabAt` is the fraction along the band the flourish is centred at.
  //
  // Framed on the taxi at the same zoom as `route-far`, and routed to the far corner for the same
  // reason: the bloom is 11 units wide and a two-block hop would be all bloom.
  { name: 'route-grab', description: 'the route band held under a finger', target: [0, 0], zoom: 22, warmup: 12, select: true, routeFar: true, grabAt: 0.4 },
  // The helicopter on the pad, in its own dust. Staged for the reason every other ambient thing is
  // — it visits once every couple of minutes and the landing itself lasts three seconds — and
  // framed close, because at play zoom the machine is thirty pixels on a roof and the question this
  // shot is asked to answer is whether the wash, the skids and the blade read at all. `heliAt` is
  // seconds into the visit: 11.6 is a moment after touchdown, with the dust still going up and the
  // rotor still winding down off flight rpm.
  { name: 'heli', description: 'the helicopter settling onto a rooftop pad', target: [0, 0], zoom: 14, warmup: 12, heliAt: 11.6 },
  // And the same visit at play zoom, which is the other half of the brief the flyover's shot has:
  // an ambient event has to be noticeable without being a distraction, and that is not a judgement
  // a close-up can make. 4.4s in is the turn onto final — out over the city, at full bank.
  { name: 'heli-far', description: 'the helicopter banking onto final, at play zoom', target: [0, 0], zoom: 52, warmup: 12, heliAt: 4.4 },
  // The package courier (game/parcels.js). **Both need `?parcels=1`** — the layer is off in shot mode
  // by default, and `untilParcel` has nothing to frame without it.
  //
  // Appended after the helicopter's pair rather than filed with them, for the reason stated above the
  // `birds` entry: shots are addressed by *index*, so inserting anywhere but the end silently
  // renumbers every shot after it. These moved from 20-22 to 22-24 when the two `heli` framings landed
  // on main, which is the cost of that rule being paid rather than a reason to break it.
  //
  // Two distances because the two questions are at different distances. Close: does a kraft box read
  // as a *parcel* at all, and does the tape strip and its label survive at this size? At play zoom: is
  // the pad's rounded square distinguishable from a fare's disc, which is the whole of "shape says
  // what a thing is" and the one claim no assertion can make.
  { name: 'parcel', description: 'a package waiting on its pad — needs ?parcels=1', target: [0, 0], zoom: 11, warmup: 12, untilParcel: true },
  { name: 'parcel-board', description: 'a courier pad against the fare board at play zoom — needs ?parcels=1', target: [0, 0], zoom: 30, warmup: 12, untilParcel: true },
  // The weather ringing the island (game/clouds.js). Appended, for the index-addressing reason
  // stated above the `birds` entry.
  //
  // Framed on the map's **far corner** rather than on the middle of it, and that is the whole point
  // of the shot: at play zoom the island is 221 x 120 on screen against a frame 104 tall, so what
  // the player ever sees of the sky is the wedge between the map's edge and the corner of the frame
  // — 91% of it within 30 units of the edge — and a cloud that is not against that edge is a cloud
  // nobody is ever going to see. The question this framing asks is whether the band sits where the
  // sky actually is.
  { name: 'clouds', description: 'the weather ringing the island', target: [-38, -38], zoom: 52, warmup: 12 },
  // The duck pond (city/pond.js, game/ducks.js). Appended, for the index-addressing reason stated
  // above the `birds` entry.
  //
  // Two framings, and the pair is the whole brief an ambient thing gets round here. Close: does the
  // water read as *water* — a shore, a dark middle, birds sitting in the surface rather than on it
  // — at a size where a duck is ten pixels. At play zoom: is it a landmark you notice while driving
  // past, or a blue smudge on a lawn? Nothing here is staged: a pond does not have a moment, and
  // the ducks are posed the instant they are built precisely so a frozen frame has birds on it.
  { name: 'pond', description: 'the duck pond, close', target: [0, 0], zoom: 9, warmup: 12, atPond: true },
  { name: 'pond-far', description: 'the duck pond at play zoom', target: [0, 0], zoom: 52, warmup: 12, atPond: true },
  // The burger joint and the drive-through running through it (city/burgerjoint.js,
  // game/drivethru.js). Appended, for the index-addressing reason stated above the `birds` entry.
  //
  // Two framings, the same pair every ambient thing round here gets. Close: does a stack of five
  // cylinders on a pole read as a *burger*, does the lane read as a lane, and is the car at the
  // window still visible from under its own canopy — which is a clearance worked out on paper in
  // `CANOPY_Y` and the one thing a screenshot can settle better than an assertion. At play zoom:
  // is it a landmark you notice while driving past, or a red smudge on a block?
  //
  // Neither needs a `burgerAt`, because the lot has no *moment* — but both do need it filled, and
  // `driveThru.settle()` is what does that: a shot ticks the world once, so a drive-through left
  // to fill itself is photographed empty. See the note over `settle` in game/drivethru.js.
  { name: 'burger', description: 'the drive-through, close', target: [0, 0], zoom: 11, warmup: 12, atBurger: true },
  { name: 'burger-far', description: 'the burger joint at play zoom', target: [0, 0], zoom: 52, warmup: 12, atBurger: true },
  // There were two more here, `parcel-aboard` and `parcel-flight`, and both photographed a load that
  // has since left the world: the box no longer rides on the taxi's rear deck and no longer crosses
  // the road to get there — it flies into the HUD (game/cargochip.js), and shot mode hides the HUD.
  // Removed from the **end** of the list rather than blanked in place, which is the one edit the
  // index-addressing rule above allows without renumbering anything that survived.
  //
  // The depot (city/garage.js), which had no shot of its own for as long as the only thing anybody
  // looked at it for was the vignette — and the vignette frames itself. It has a livery now, so
  // there is something to look at from outside the cut scene. Same pair as everything else here.
  // Close: do the yellow band and the chequer course under it read as a *livery* rather than as a
  // stripe, and does the thing turning on the roof read as a sign. At play zoom: is the depot a block you can
  // pick out of the skyline, which is what all that paint is for.
  //
  // The door is shut in both. Shot mode never stages the taxi, so `setDoor(0)` is what main.js
  // leaves it at — see the note there.
  { name: 'depot', description: 'the taxi depot, close', target: [0, 0], zoom: 11, warmup: 12, atDepot: true },
  { name: 'depot-far', description: 'the depot at play zoom', target: [0, 0], zoom: 52, warmup: 12, atDepot: true },
  // The courier's other load: a food order on its pad (geometry/food.js). Appended, for the
  // index-addressing reason stated above the `birds` entry — and **needs `?parcels=1`**, like the two
  // `parcel` framings it is the sibling of.
  //
  // `cargoKind` is the whole reason this is a separate entry rather than a re-run of `parcel` at a
  // lucky seed: which load a package is carrying is a coin flip inside the run seed, so without a pin
  // half of every sweep photographs a box under a name that says food.
  //
  // One framing rather than the usual pair. The play-zoom question — is a courier pad tellable from a
  // fare's disc — is about the *pad*, and both loads stand on the same one, so `parcel-board` already
  // answers it. What is only answerable close up is this shot's own question: do a burger and a cup
  // read as food at all at this size, and does the straw survive being two pixels.
  //
  // It frames itself on the **drive-through**, without being asked to: a food order is collected at
  // the burger joint and nowhere else (game/parcels.js), and `untilParcel` points the camera at
  // whichever corner the package landed on. So the second thing this shot answers for free is
  // whether a cyan pad sitting on that lot reads as part of the restaurant or as litter on it.
  { name: 'food', description: 'a food order waiting on its pad — needs ?parcels=1', target: [0, 0], zoom: 11, warmup: 12, untilParcel: true, cargoKind: 'food' },
  // The third of the wreck's shots, and the one the other two exist against now. 12 freezes the
  // flash and 17 the smoke; this is what is left once both have gone — two crumpled, scorched cars
  // lying in the road, which is the whole of what game/wreckage.js was written to put there.
  //
  // It has to be a separate entry because it answers a different question. 12 and 17 ask whether
  // the crash reads as an *event*; this one asks whether the wreck reads as a *pair of cars* — can
  // you tell, from the still, which car you hit and what colour it was — and that is only askable
  // once the fire is out. At `wreckAt` 3.2 the fireball, the shards and the collar are all spent,
  // the settle is long finished, and what is on screen is what the player looks at for the rest of
  // the run-end hold.
  //
  // Appended rather than filed beside 17 because inserting one renumbers every shot after it, and
  // those numbers are what docs/testing.md and every review habit refer to.
  { name: 'wreck-rest', description: 'the two wrecks lying in the road, after the fire', target: [0, 0], zoom: 26, warmup: 12, wreckAt: 3.2 },
  // An arterial's planted island, close enough to see what is standing on it. Worth a framing of
  // its own for the reason `mouth` is: everything on a median is decided by a sightline measured in
  // fractions of a unit — how far a bed sits off the spine, whether a small tree's crown reaches
  // the far lane — and at play zoom the whole island is a green smudge fourteen pixels long.
  // The probe asserts the clearances; this is for looking at the planting.
  //
  // Pinned on the +x end of the x-line-3 arterial in the shot city, which is one of the 8.4-unit
  // runs — the length that carries two trees rather than one — with a park across the road, so the
  // ornamental and the broadleaf it is deliberately not are in the same frame.
  //
  // Appended, for the reason given above `parcel` and `wreck-rest`: shots are addressed by index.
  { name: 'median', description: 'the arterial median, its bedding and its small trees', target: [20, 0], zoom: 11, warmup: 12 },
  // The basketball court (city/blacktop.js, game/hoopers.js). Appended, for the index-addressing
  // reason stated above the `birds` entry. The pond's pair of framings: close, do the lines and
  // the hoops read as a court and the figures as players with a ball; far, is it a place
  // you notice while driving past.
  { name: 'court', description: 'the basketball court, close', target: [0, 0], zoom: 10, warmup: 12, atCourt: true },
  { name: 'court-far', description: 'the basketball court at play zoom', target: [0, 0], zoom: 52, warmup: 12, atCourt: true },
  // The trash barge and its gulls, close. Staged through the drawbridge cycle because that is what
  // puts a barge on the river at all (`boats.settle()`), then framed on the barge rather than the
  // span — the gulls are a few pixels each and only a close framing says whether they read.
  { name: 'barge', description: 'the trash barge and its gulls', target: [0, 0], zoom: 9, warmup: 12, drawbridgeAt: 13.0, onBarge: true },
  // The gates close up, with the leaf on its way up behind them: the warning lamps on the arms are
  // a few pixels each at play zoom, and this is the framing that shows whether they read as lamps.
  { name: 'drawbridge-gate', description: 'the gate arms down and their lamps flashing', target: [0, 0], zoom: 9, warmup: 12, drawbridgeAt: 4.0 },
  // The skatepark (city/skatepark.js, game/skaters.js), on the court's pair of framings. Appended,
  // for the index-addressing reason stated above the `birds` entry.
  { name: 'skatepark', description: 'the skatepark, close', target: [0, 0], zoom: 10, warmup: 12, atSkatepark: true },
  { name: 'skatepark-far', description: 'the skatepark at play zoom', target: [0, 0], zoom: 52, warmup: 12, atSkatepark: true },
  // The band carrying on past a waiting rider's kerb (`ONWARD_LEN` in game/routeline.js), framed
  // on the kerb: the question is whether the dim stub reads as "and then this way" without
  // reading as part of the trip. Appended, for the index-addressing reason stated above `birds`.
  { name: 'lookahead', description: 'the route band looking ahead past the pickup', target: [0, 0], zoom: 26, warmup: 12, select: true, route: true, atPassenger: true },
  // The elevated train (game/ltrain.js) — these two turn it on even under `?ltrain=classic`. Close, does
  // the structure read as an L and the train as a train; at play zoom, how much of the arterial and
  // its kerbs the deck hides. Appended, for the index-addressing reason stated above `birds`.
  { name: 'ltrain', description: 'the elevated train, close', target: [0, 0], zoom: 14, warmup: 12, atLTrain: true },
  { name: 'ltrain-far', description: 'the elevated train at play zoom', target: [0, 0], zoom: 52, warmup: 12, atLTrain: true },
  // The graveyard (city/graveyard.js), on the usual pair. Close: do the stones read as headstones
  // and the railings as railings. At play zoom: is it a landmark or a grey smudge on a lawn.
  // Appended, for the index-addressing reason stated above `birds`.
  { name: 'graveyard', description: 'the graveyard, close', target: [0, 0], zoom: 11, warmup: 12, atGraveyard: true },
  { name: 'graveyard-far', description: 'the graveyard at play zoom', target: [0, 0], zoom: 52, warmup: 12, atGraveyard: true },
  // The harbor at the river's east mouth (city/harbor.js): the cranes, the moored ship and the
  // basin close up, and then at play zoom with the city beside it, which is where it has to read.
  { name: 'harbor', description: 'the harbor: cranes, ship and the dock basin', target: [82, 2], zoom: 22, warmup: 12 },
  { name: 'harbor-far', description: 'the harbor at play zoom, beside the city', target: [66, 8], zoom: 52, warmup: 12 },
  // The south shore (city/southshore.js): the harbor's rocks carried on round the south end, the
  // strip of park in front of them, close and then at play zoom.
  { name: 'south-shore', description: 'the south shore: rocks, lawn, walkway and trees', target: [-10, 84], zoom: 20, warmup: 12 },
  { name: 'south-shore-far', description: 'the south shore at play zoom, beside the city', target: [10, 72], zoom: 52, warmup: 12 },
  // The car wash (city/carwash.js) and the tube man on its corner (game/tubeman.js): do the tunnel,
  // the brushes and the sign read as a car wash, and does it survive play zoom — then the tube man
  // close enough to see his face. Appended, for the index reason.
  { name: 'carwash', description: 'the car wash and its tube man', target: [0, 0], zoom: 18, warmup: 12, atCarWash: true },
  { name: 'carwash-far', description: 'the car wash at play zoom', target: [0, 0], zoom: 52, warmup: 12, atCarWash: true },
  { name: 'tubeman', description: 'the tube man, close', target: [0, 0], zoom: 7, warmup: 12, atTubeMan: true },
  // A manhole cover (city/manholes.js), on the usual pair. Appended, for the index reason.
  { name: 'manhole', description: 'a manhole cover, close', target: [0, 0], zoom: 3, warmup: 12, atManhole: true },
  { name: 'manhole-far', description: 'a manhole cover at play zoom', target: [0, 0], zoom: 52, warmup: 12, atManhole: true },
  // The post box and the hot dog cart (game/streetprops.js): close, at play zoom, and each one
  // half a second after the taxi swiped it, mid-spray. Appended, for the index reason.
  { name: 'mailbox', description: 'a post box on the kerb, close', target: [0, 0], zoom: 5, warmup: 12, atStreetProp: 'mailbox' },
  { name: 'hotdogcart', description: 'the hot dog cart, close', target: [0, 0], zoom: 5, warmup: 12, atStreetProp: 'cart' },
  { name: 'streetprops-far', description: 'the hot dog cart at play zoom', target: [0, 0], zoom: 52, warmup: 12, atStreetProp: 'cart' },
  { name: 'mailbox-smash', description: 'a post box half a second after the swipe', target: [0, 0], zoom: 9, warmup: 12, atStreetProp: 'mailbox', streetPropSmash: 0.45 },
  { name: 'hotdogcart-smash', description: 'the hot dog cart half a second after the swipe', target: [0, 0], zoom: 9, warmup: 12, atStreetProp: 'cart', streetPropSmash: 0.45 },
  // Steam out of a manhole cover (game/manholesteam.js): close, and at play zoom. Appended, for the
  // index reason.
  { name: 'steam', description: 'a steaming manhole cover, close', target: [0, 0], zoom: 12, warmup: 12, atManhole: 'steam' },
  { name: 'steam-far', description: 'a steaming manhole cover at play zoom', target: [0, 0], zoom: 52, warmup: 12, atManhole: 'steam' },
  // The bag piles and the garbage truck (game/garbage.js): a pile close, the truck parked at one
  // with the lid up and a bag in the air, and the same at play zoom. Appended, for the index reason.
  { name: 'trash-pile', description: 'a pile of bags on the kerb, close', target: [0, 0], zoom: 5, warmup: 12, atTrashPile: true },
  { name: 'garbage-truck', description: 'the garbage truck taking a pile, close', target: [0, 0], zoom: 9, warmup: 12, atTrashPile: true, garbageAt: 0.95 },
  { name: 'garbage-truck-far', description: 'the garbage truck taking a pile at play zoom', target: [0, 0], zoom: 52, warmup: 12, atTrashPile: true, garbageAt: 0.95 },
  // The one paved junction (`setJunctionPaving`, util/geo.js): close, and at play zoom. `?plaza=`
  // picks the look. Appended, for the index reason.
  { name: 'plaza', description: 'the brick plaza junction, close', target: [0, 0], zoom: 14, warmup: 12, atPlaza: true },
  { name: 'plaza-far', description: 'the brick plaza junction at play zoom', target: [0, 0], zoom: 52, warmup: 12, atPlaza: true },
  // The rooftop billboard (city/billboard.js): close enough to read the strap line, and at play
  // zoom, where only the headline has to. Appended, for the index reason.
  { name: 'billboard', description: 'the robo-taxi billboard, close', target: [0, 0], zoom: 12, warmup: 12, atBillboard: 1 },
  { name: 'billboard-far', description: 'the robo-taxi billboard at play zoom', target: [0, 0], zoom: 52, warmup: 12, atBillboard: 1 },
  { name: 'billboard-movie', description: 'the action movie billboard, close', target: [0, 0], zoom: 12, warmup: 12, atBillboard: 2 },
  { name: 'billboard-movie-far', description: 'the action movie billboard at play zoom', target: [0, 0], zoom: 52, warmup: 12, atBillboard: 2 },
  // The donut shop (city/donutshop.js): the donut on the roof and the cruiser parked under it, close
  // and at play zoom, both framed on the point between the two. Appended, for the index reason.
  { name: 'donut', description: 'the donut shop and its parked cruiser, close', target: [0, 0], zoom: 13, warmup: 12, atDonut: true },
  { name: 'donut-far', description: 'the donut shop at play zoom', target: [0, 0], zoom: 52, warmup: 12, atDonut: true },
  // A donut order on the donut shop's corner (geometry/donutorder.js), close and at play zoom —
  // `food`'s question for the second shop: does a donut and a coffee read as food, and as *that*
  // shop's, at this size. `untilParcel` frames it on the shop for the reason it frames `food` on the
  // drive-through. Appended, for the index reason.
  { name: 'donut-order', description: 'a donut order waiting on the donut shop\u2019s corner — needs ?parcels=1', target: [0, 0], zoom: 11, warmup: 12, untilParcel: true, cargoKind: 'donut' },
  { name: 'donut-order-far', description: 'a donut order on the donut shop\u2019s corner at play zoom — needs ?parcels=1', target: [0, 0], zoom: 52, warmup: 12, untilParcel: true, cargoKind: 'donut' },
  // The construction crane (city/crane.js): close on the mast and jib, and at play zoom, where the
  // whole of it has to read as a crane over the rooftops. `__craneStep` films it. Appended.
  { name: 'crane', description: 'the construction crane, close', target: [0, 0], zoom: 16, warmup: 12, atCrane: true },
  { name: 'crane-far', description: 'the construction crane at play zoom', target: [0, 0], zoom: 52, warmup: 12, atCrane: true },
  // The trash barge's other half (`barge`, above), the cargo barge with the flatbed's crates, framed the same way.
  { name: 'barge-cargo', description: 'the cargo barge and its crates', target: [0, 0], zoom: 9, warmup: 12, drawbridgeAt: 13.0, onBarge: 'crates' },  // The courtyard block (city/buildings.js `buildCourtyard`), framed on its yard: close, and at play
  // zoom. Appended, for the index reason.
  { name: 'courtyard', description: 'the courtyard block, close', target: [0, 0], zoom: 16, warmup: 12, atCourtyard: true },
  { name: 'courtyard-far', description: 'the courtyard block at play zoom', target: [0, 0], zoom: 52, warmup: 12, atCourtyard: true },
  // The pigeon roof (city/pigeonloft.js): close on the shed and its keeper, and at play zoom, where
  // the flock has to carry it. `__pigeonStep` films it. Appended.
  { name: 'pigeons', description: 'the rooftop pigeon loft, close', target: [0, 0], zoom: 9, warmup: 12, atPigeons: true },
  { name: 'pigeons-far', description: 'the rooftop pigeon loft at play zoom', target: [0, 0], zoom: 52, warmup: 12, atPigeons: true },
];

export function getActiveShot() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('shot')) return null;
  const index = Number.parseInt(params.get('shot'), 10);
  const shot = SHOTS[Number.isNaN(index) ? 0 : index];
  if (!shot) return null;
  // `&view=x,z,zoom` re-frames any shot without adding one, for looking at a part of the map no
  // preset covers. The state the shot stages is unchanged; only the camera moves.
  const view = (params.get('view') ?? '').split(',').map(Number);
  if (view.length === 3 && view.every(Number.isFinite)) {
    return { ...shot, index, target: [view[0], view[1]], zoom: view[2] };
  }
  return { ...shot, index };
}

/**
 * Total vehicles including the taxi, via ?cars=N. `?cars=1` leaves the taxi alone on the roads,
 * which makes testing the fare loop far easier — note that this genuinely removes the other cars
 * from the simulation rather than just hiding them, so there are no invisible obstacles left to
 * block the taxi.
 */
export function getCarCount(fallback = 12) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('cars');
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : Math.max(1, parsed);
}

/**
 * Whether the package courier layer runs, via `?parcels=0` / `?parcels=1`.
 *
 * Returns **null when unpinned**, the way `getDifficultyPin` does, because the default is not a
 * constant: the layer ships on in an ordinary run and off in shot mode. Every framing in the sweep
 * was composed before packages existed, and a cyan pad wandering into one is a change to a reference
 * image that has nothing to do with whatever is being looked at.
 *
 * So `?parcels=0` clears the board to measure the fare loop alone (the way `?cars=1` clears the
 * roads), and `?parcels=1` forces it back on — including in shot mode, which is the only way to
 * point a camera at a courier job.
 */
export function getParcelsPin() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('parcels');
  if (raw === null || raw === '') return null;
  return !(raw === '0' || raw === 'off' || raw === 'false');
}

/**
 * Pins the difficulty curve via `?d=0..1`, overriding the delivery count that normally drives it.
 *
 * The ramp is worth several minutes of play to reach the far end of, which makes the hard part of
 * the game the awkward part to look at: a screenshot of a four-fare board would otherwise mean
 * playing ten fares first, and a tweak to the late game would mean playing there again to see it.
 *
 * Returns null when unpinned, which is what `difficulty.pinDifficulty` wants.
 */
/**
 * `?difficulty=easy|regular|hard` — the Settings row's mode, pinned for this load without touching
 * the saved choice. Null when absent or unknown, so the saved setting decides.
 */
export function getDifficultyMode() {
  const raw = new URLSearchParams(window.location.search).get('difficulty');
  return raw === null ? null : raw.toLowerCase();
}

export function getDifficultyPin() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('d');
  if (raw === null) return null;
  const parsed = Number.parseFloat(raw);
  return Number.isNaN(parsed) ? null : Math.max(0, Math.min(1, parsed));
}

/**
 * Seed for everything that changes run to run: where the taxi starts, where riders and
 * destinations appear, when the police car runs.
 *
 * Split from the city seed on purpose. The map — streets, arterials, the ring, park districts —
 * stays identical across runs so it stays learnable, which is the entire point of having a road
 * hierarchy. Only the situation you're dropped into is random.
 *
 * `?run=N` pins it for reproducing a specific game, and shot mode always pins it so review
 * framings don't move.
 */
export function getRunSeed(citySeed, deterministic) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('run');
  if (raw !== null) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (deterministic) return citySeed;
  return (Math.random() * 0xffffffff) >>> 0;
}

/**
 * The one city the game plays, the same as the native app's (`Game.citySeed`, tools/nativecity.mjs):
 * the map being built on by hand (Tyler, 2026-12-30). It was a random city each load until then.
 */
export const CITY_SEED = 296;

/**
 * The city itself. `CITY_SEED` by default, `?seed=N` for another, `?seed=random` for a new one each
 * load. Shot mode pins its own historical default so review screenshots don't move.
 *
 * A road paint bake that carries a `seed` (⚙️ Road paint > Lock game to this seed) beats both
 * defaults: the paint is laid in world space, so it only lines up on the city it was painted on.
 * `?seed=` still wins, which is how the painter looks at other cities.
 */
export function getSeed({ deterministic = false } = {}) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('seed');
  if (raw === 'random') return (Math.random() * 0xffffffff) >>> 0;
  if (raw !== null) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (Number.isInteger(ROAD_PAINT_BAKE?.seed)) return ROAD_PAINT_BAKE.seed;
  return deterministic ? 71624 : CITY_SEED;
}

/** Did somebody ask for that city, rather than roll it? */
export function isSeedPinned({ deterministic = false } = {}) {
  return deterministic || new URLSearchParams(window.location.search).get('seed') !== 'random';
}

/**
 * The renderer budget flags, and why they are URL flags rather than settings.
 *
 * A phone that comes up black has told you almost nothing. There is no console to read, and the
 * three failures that produce exactly that picture all report themselves to one and then carry on:
 * a lost context, a shader the driver refuses to compile, a context that was never created.
 * Nothing throws, so the page keeps running perfectly over a black canvas — the sim ticks, the HUD
 * updates, the tutorial talks. (`index.html` now mirrors those console lines onto the screen, and
 * `?diag` below reports what the device actually granted; this is the third leg.)
 *
 * What is left is bisection, and bisecting a renderer means being able to *ask it for less* from
 * the address bar, on the device, without a rebuild. Each flag drops one of the four things this
 * page asks a GPU for that a plain three.js page does not:
 *
 *   - `?msaa=off`     — the multisampled back buffer. At DPR 2 this is the largest single
 *                       allocation the page makes.
 *   - `?shadows=off`  — the sun's 2048² shadow map, or `?shadows=1024` for a quarter of it.
 *   - `?dpr=1`        — the drawing buffer itself, quartered.
 *   - `?ao=off`       — the depth prepass, its two render targets, and the shader patch carried by
 *                       every material in the city.
 *
 * `?safe` is all four at their cheapest in one load: no MSAA, a 1024 shadow map, DPR 1, no AO. It
 * answers "will this device render *anything*", and it is a playable configuration rather than a
 * diagnostic one — a device that only works this way can still be played this way.
 *
 * **Every getter below takes its fallback from safe mode rather than from a literal**, evaluated
 * per call. One flag therefore moves all of them, an explicit flag still wins over it (`?safe` +
 * `?msaa=on` bisects upward exactly as `?msaa=off` bisects down), and a module that opens a
 * renderer of its own — the tutorial's avatar, the rider-finder chips — reads the effective value
 * without anyone threading it through.
 */

/**
 * Android, as well as this can be asked.
 *
 * `userAgentData` is the one that is actually specified to answer this and is what Chromium hands
 * over without a string to parse; everything else still needs the user-agent string. **Chrome's
 * "Desktop site" toggle defeats both** — it sends a Linux x86_64 UA with no Android hint at all —
 * which is the same shape of trap as the iPad one in `game/homescreen.js`. The consequence here
 * is mild and the right way round: a phone in desktop mode gets the full budget rather than a
 * desktop being needlessly turned down, and `?safe` is one tap away if it comes up black.
 *
 * Read at call time rather than at import so the module still loads under `npm run check`.
 */
export function isAndroid() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.platform === 'Android') return true;
  return /Android/i.test(navigator.userAgent ?? '');
}

/**
 * Why the reduced budget is on: `'url'` for an explicit `?safe`, `'android'` for the platform
 * default below, `null` for neither. Reported by the diagnostics panel, because "safe mode is on"
 * and "safe mode is on *and nobody asked for it*" are different things to be looking at.
 */
export function safeModeSource() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('safe')) return isOff(params.get('safe')) ? null : 'url';
  return isAndroid() ? 'android' : null;
}

/**
 * **Android defaults to the reduced budget**, and this is a holding measure rather than a
 * conclusion.
 *
 * What is actually known: one Android device — a Pixel on a PowerVR D-Series (Tensor G5), a GPU
 * vendor no previous Pixel used — rendered the city correctly for about a second and then lost
 * the WebGL context, over and over. `?safe` holds on it. Which *one* of the four flags is the
 * trigger is not known yet, and the four single-variable loads that would settle it have not been
 * run, so this gives up all four rather than guessing at one.
 *
 * It is deliberately blunt in two directions. It is wider than the evidence — one device, not a
 * platform — and it is a real quality cost: no multisampling and half the pixel ratio on every
 * Android phone, most of which were rendering this fine. That trade is taken on purpose, because
 * the failure it avoids is not "slightly soft" but "black screen, no game", and `game/recovery.js`
 * can only climb *down* from a budget, never up.
 *
 * **`?safe=off` is the escape hatch and is what the narrowing will be done through** — it restores
 * the full budget on Android, so the single-variable loads (`?safe=off&msaa=off`, and so on) still
 * work on the device that has the bug. Replace this default with whichever one flag turns out to
 * be responsible as soon as that is known.
 */
export function getSafeMode() {
  return safeModeSource() !== null;
}

/**
 * Screen-space ambient occlusion: **off by default** everywhere (Tyler, 2026-11-28, against the
 * phone's frame rate), `?ao=on` to turn it on, `?ao=off` / `?ao=0` to be explicit.
 *
 * A flag rather than a setting because it is decided before anything is meshed: with AO off the
 * shader patch is never installed on a single material, so switching it at runtime would mean
 * recompiling every program in the city. It is here so the cost can be measured on a real phone
 * by loading the same URL twice.
 */
export function getAmbientOcclusion(fallback = false) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('ao');
  if (raw === null) return fallback;
  return !isOff(raw);
}

/**
 * The passing storm, via `?storm` — the ordinary afternoon clouds over into a sun shower, and clears
 * again, on a loop (game/storm.js). `?storm=0.6` pins it at that point instead, for a still frame;
 * `?storm=night` runs the darker storm (MOODS in game/rain.js). Returns null when off, otherwise
 * `{ pin, mood }`, with `pin` null for the running cycle.
 */
export function getStorm() {
  const raw = new URLSearchParams(window.location.search).get('storm');
  if (raw === null || isOff(raw)) return null;
  if (raw === 'night') return { pin: null, mood: 'night' };
  const pin = Number(raw);
  return {
    pin: raw !== '' && Number.isFinite(pin) ? Math.min(1, Math.max(0, pin)) : null,
    mood: 'shower',
  };
}

/**
 * What the taxi's tyres do on a wet road — `?wet=spray`, `?wet=tracks`, `?wet=both` or `?wet=off`.
 * Spray is water thrown off the rear tyres (game/spray.js); tracks are dark wet streaks left behind
 * every tyre, which follow the car a little way out onto dry road (`wetTracks` in main.js). Either
 * replaces the boost's dust while the road under the car is wet. Defaults to `both`.
 */
export function getWetTyres() {
  const raw = new URLSearchParams(window.location.search).get('wet');
  if (raw === null) return { spray: true, tracks: true };
  if (isOff(raw)) return { spray: false, tracks: false };
  return { spray: raw === 'spray' || raw === 'both', tracks: raw === 'tracks' || raw === 'both' };
}

/**
 * A squall — one rain cell crossing a sunny city and leaving a wet trail behind it
 * (game/squall.js). **On by default**: it was a flag nobody loaded, so nobody saw it. `?squall=off`
 * turns it off, `?squall=0.45` pins the cell that far along a crossing, trail and all, for a still
 * frame. The default stands down for shot mode (screenshots shouldn't move under the weather), for
 * `?rain`/`?storm` (the sky over everything wins over one cell in it), and in safe mode, whose
 * whole point is the cheapest frame — the squall brings the mirror pass and the wet shader with it.
 * Returns null when off, otherwise `{ pin }`.
 */
export function getSquall(
  fallback = !getSafeMode() && getActiveShot() === null && getRain() === null && getStorm() === null
    && getSnow() === null,
) {
  const raw = new URLSearchParams(window.location.search).get('squall');
  if (raw === null) return fallback ? { pin: null } : null;
  if (isOff(raw)) return null;
  const pin = Number(raw);
  return { pin: raw !== '' && Number.isFinite(pin) ? Math.min(1, Math.max(0, pin)) : null };
}

/**
 * How a squall's edge arrives — `?squallramp=classic` brings back the one that arrived all at once:
 * the shade, the rain and the lights over the same ~6s of the cell's edge, the sky greying the
 * moment a cell came on anywhere. Anything else is the graded front (`RAMP` in game/squall.js).
 */
export function getSquallRampClassic() {
  return new URLSearchParams(window.location.search).get('squallramp') === 'classic';
}

/** `?lightning=classic` — a squall with no lightning (game/lightning.js). */
export function getLightningClassic() {
  return new URLSearchParams(window.location.search).get('lightning') === 'classic';
}

/** `?snowclear=classic` — no clearing in the falling snow round the taxi (game/snow.js). */
export function getSnowClearClassic() {
  return new URLSearchParams(window.location.search).get('snowclear') === 'classic';
}

/**
 * `?skating=classic` — the rink's four to six skaters in coats going round in lanes, all one way,
 * instead of three or four skating freely, the girls in earmuffs and one of them doing tricks
 * (game/rink.js).
 */
export function getSkatingClassic() {
  return new URLSearchParams(globalThis.window?.location?.search ?? '').get('skating') === 'classic';
}

/** `?pond=classic` — the lobed round duck pond instead of the rink-shaped one (city/pond.js). */
export function getPondClassic() {
  return new URLSearchParams(globalThis.window?.location?.search ?? '').get('pond') === 'classic';
}

/** `?sunrays=classic` — no sun rays in a squall's wake (`SUN_RAYS` in game/rain.js). */
export function getSunRaysClassic() {
  return new URLSearchParams(window.location.search).get('sunrays') === 'classic';
}

/**
 * Autumn — `?fall=off` puts the trees back in summer green and keeps their leaves on in a squall.
 * On by default. The colours are a hash of each trunk's position (`autumnBase` in city/props.js),
 * so the switch moves no tree. The leaves are game/leaves.js.
 */
export function getFall() {
  const raw = new URLSearchParams(window.location.search).get('fall');
  // Under snow the trees default to green: snow on gold reads as a mistake, snow on green as winter.
  if (raw === null) return getSnow() === null;
  return !isOff(raw);
}

/**
 * The holiday season the city is dressed for, as months of the device's date (0 = January): the fir
 * where the statue stands, the lights on the rooflines, the frozen rink and its skaters, Santa as a
 * rider and the taxi's Santa hat. Tyler, 2026-12-21: "enable all the Christmas stuff when the month
 * is December and January". The dressing only; the snow keeps its own day (`getSnow`).
 */
export const HOLIDAY_MONTHS = [11, 0];

/** What the calendar alone says (`HOLIDAY_MONTHS`): the Settings row's own default (game/menupage.js). */
export const holidayByDate = (now = new Date()) => HOLIDAY_MONTHS.includes(now.getMonth());

/** Whether the URL decides the dressing for this load, over the Settings row. */
export function holidayForced() {
  const params = new URLSearchParams(window.location.search);
  const snow = params.get('snow');
  return params.get('holiday') !== null || (snow !== null && !isOff(snow));
}

/**
 * Whether this load is dressed for the holidays: `?holiday=on|off` decides, then `?snow` (any form
 * but off) dresses it so a snow preview looks the way it always has, then the Xmas mode row in
 * Settings (`xmas`, game/settings.js; null is nobody's choice), then the device's month
 * (`HOLIDAY_MONTHS`). Shot mode stays undressed unless pinned, so a still does not change with the
 * calendar or the row. Read once at boot: the fir and the lights are built with the city.
 */
export function getHoliday(xmas = null, now = new Date()) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('holiday');
  if (raw !== null) return !isOff(raw);
  const snow = params.get('snow');
  if (snow !== null && !isOff(snow)) return true;
  if (getActiveShot() !== null) return false;
  return xmas ?? holidayByDate(now);
}

/**
 * The snowstorm (game/snow.js), in place of the squall. **On for Story's Snow Day** (days.js
 * `snow`, Sunday) and under `?snow`, which forces it on any run; `?snow=0.8` pins the cover that
 * deep for a still frame, and `?snow=off` drops it. It was on by the device's date from 1 December
 * to 6 January at first, which made every Story run in that season harder against targets tuned
 * dry (Tyler, 2026-11-25: "Kill the device date thing").
 *
 * A Snow Day stands down where the squall does — shot mode, safe mode, `?rain`/`?storm`, an
 * explicit `?squall` — and in demo mode (`snowAllowed`). Returns null when off, otherwise `{ pin }`.
 */
export function snowAllowed() {
  const params = new URLSearchParams(window.location.search);
  const squall = params.get('squall');
  return !(getSafeMode() || getActiveShot() !== null || getRain() !== null || getStorm() !== null
    || (squall !== null && !isOff(squall)) || createDemo().on());
}
/** Whether `?snow` (in any form) decides the snow for this load, overriding the day. */
export const snowForced = () => new URLSearchParams(window.location.search).get('snow') !== null;
export function getSnow() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('snow');
  if (raw !== null) {
    if (isOff(raw)) return null;
    const pin = Number(raw);
    return { pin: raw !== '' && Number.isFinite(pin) ? Math.min(1.1, Math.max(0, pin)) : null };
  }
  if (!snowAllowed()) return null;
  let store = null;
  try { store = globalThis.localStorage ?? null; } catch { /* plays as Friday would */ }
  return snowDayAtBoot(window.location.search, store) ? { pin: null } : null;
}

/**
 * `?snowshader=classic` compiles the snow cover into the materials only on a snow day, as it first
 * shipped; by default it is in every prop shader and idle at cover 0 (`setSnow` in util/geo.js).
 */
export function getSnowShaderClassic() {
  return new URLSearchParams(window.location.search).get('snowshader') === 'classic';
}

/**
 * The autumn palette — `?foliage=classic` brings back the first, higher-contrast set (a red at hue
 * 6° and a gold at luma 163); anything else is the softer one (palette.js).
 */
export function getFoliageClassic() {
  return new URLSearchParams(window.location.search).get('foliage') === 'classic';
}

/**
 * The car paint — `?paint=classic` brings back the white flaked sheen with its square flake and
 * almost no clear coat; anything else is built on the layered paint (util/geo.js, FINISH_DEFAULTS),
 * with `getPaintLook` below picking which look goes on top of it.
 */
export function getPaintClassic() {
  return new URLSearchParams(window.location.search).get('paint') === 'classic';
}

/**
 * Every other vehicle's paint — `?vehiclepaint=classic` takes the plane, the helicopters, the boats,
 * the ships and the L train back off the cars' paint onto the plain flat material (util/geo.js,
 * `setVehiclePaint`).
 */
export function getVehiclePaintClassic() {
  return new URLSearchParams(window.location.search).get('vehiclepaint') === 'classic';
}

/** `?paint=layered|chameleon|satin|toon|rim|real` — null means the default, real (util/geo.js, PAINT_LOOKS). */
export function getPaintLook() {
  return new URLSearchParams(window.location.search).get('paint');
}

/**
 * `?rimtune=width:6,strength:1.5,…` — the rim light's live numbers (util/geo.js `RIM_TUNING`), which
 * the model workshop passes through on Play so the game opens on what the bench's sliders show.
 * Unknown keys and non-numbers are skipped by the caller.
 */
export function getRimTune() {
  const raw = new URLSearchParams(window.location.search).get('rimtune');
  if (!raw) return [];
  return raw.split(',').map((pair) => pair.split(':')).map(([key, v]) => [key, Number(v)]);
}

/** `?rim=off|magenta|cyan|gold|white` — the paint's rim line; null is each car's own hue (util/geo.js). */
export function getRimColor() {
  return new URLSearchParams(window.location.search).get('rim');
}

/** `?flip=<amount>|off` — the paint's flip colour; null keeps the look's own (util/geo.js). */
export function getFlip() {
  return new URLSearchParams(window.location.search).get('flip');
}

/**
 * The river's surface — `?water=classic` brings back the faceted first build; anything else is the
 * smooth one, with the shelving bed and the lip at the walls (city/riverwater.js).
 */
export function getWater() {
  return new URLSearchParams(window.location.search).get('water') === 'classic' ? 'classic' : 'smooth';
}

/**
 * Rain Mode, via `?rain` — overcast light, wet reflective streets, falling rain, drops on the lens,
 * softer brakes. Off by default: an exploration, see `game/rain.js`. A flag rather than a setting
 * because the ground's wet shader is compiled into its material before the first frame.
 */
export function getRain() {
  const raw = new URLSearchParams(window.location.search).get('rain');
  if (raw === null || isOff(raw)) return null;
  return { pin: 1, mood: raw === 'night' ? 'night' : 'shower' };
}

/**
 * The emissive bloom, via `?bloom=off`.
 *
 * **On by default**, because it is not a look being judged — it is spill around lamps that are already part of the shipped picture. The flag is here
 * to take it away: a like-for-like A/B on a real device, and one more thing to bisect when a phone
 * renders nothing (see `?safe`).
 *
 * It does not follow safe mode. The pass is a dozen draw calls at half res plus five small
 * fullscreen blits, and it allocates about 1.3MB at DPR 2 — less than the AO prepass safe mode is
 * actually there to drop. A device that cannot render an RGBA16F target at all falls back to RGBA8
 * inside the pass rather than needing the flag (see `createBloom`).
 */
export function getBloom(fallback = true) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('bloom');
  if (raw === null) return fallback;
  return !isOff(raw);
}

/**
 * The wreck fireball's cut, via `?wreck=classic|quick|flat|burn` — see WRECK_STYLES in game/blast.js.
 * Returned as the raw name; `blast.setStyle` falls back to the default on anything it does not know.
 * The fallback is burn, the lit fire with the wrecks left burning — `?wreck=flat` brings back the
 * ring of flat fire it replaced, and `?wreck=classic` the original fireball.
 */
export function getWreckStyle(fallback = 'burn') {
  return new URLSearchParams(window.location.search).get('wreck') ?? fallback;
}

/**
 * The bootleg's cut, via `?uturn=classic` — the first U-turn, which turned round on the spot. The
 * fallback is the handbrake turn: a drift round a long hairpin. See `handbrakePath` in
 * sim/traffic.js.
 */
export function getUturnStyle(fallback = 'handbrake') {
  return new URLSearchParams(window.location.search).get('uturn') ?? fallback;
}

/**
 * Multisampling, via `?msaa=off`.
 *
 * Not the same request as the stencil buffer, even though the two ride in the same back buffer:
 * `main.js` keeps asking for stencil with MSAA off, because the ghost outlines need it and a
 * device that declines it has a documented, visible symptom of its own (see `docs/rendering.md`).
 */
export function getMsaa(fallback = !getSafeMode()) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('msaa');
  if (raw === null) return fallback;
  return !isOff(raw);
}

/**
 * The sun's shadow map, in texels a side, via `?shadows=off` or `?shadows=<size>`. Returns 0 for
 * "no shadows", which `createScene` reads as "don't ask for the depth pass at all".
 *
 * Clamped to a power of two between 256 and 4096: a shadow map is a texture allocation, and an
 * arbitrary number here would be a quietly rounded one.
 */
export function getShadowMapSize(fallback = getSafeMode() ? 1024 : 2048) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('shadows');
  if (raw === null) return fallback;
  if (isOff(raw)) return 0;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;
  const clamped = Math.max(256, Math.min(4096, parsed));
  return 2 ** Math.round(Math.log2(clamped));
}

/**
 * The ceiling on `devicePixelRatio`, via `?dpr=N`.
 *
 * The default of 2 is a budget rather than a resolution: past DPR 2 the flat facets this game is
 * made of gain nothing an eye can see at arm's length, and the drawing buffer grows with the
 * square. Clamped to 0.5–4 so a typo cannot ask for a buffer no device will allocate.
 */
export function getPixelRatioCap(fallback = getSafeMode() ? 1 : 2) {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('dpr');
  if (raw === null) return fallback;
  const parsed = Number.parseFloat(raw);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(0.5, Math.min(4, parsed));
}

/**
 * The Regular quality's render scale, via `?scale=N` (0.5–2): the pixel ratio Regular draws at in
 * place of 2. Defaults to 1.7 — 28% fewer pixels than 2x for a stretch the compositor was already
 * doing (an iPhone is 3x) — and `?scale=classic` is Regular's 2x as it was. Ultra keeps its 3x, and
 * `?dpr=` still beats both. See game/gpusharpen.js.
 */
export const RENDER_SCALE = 1.7;
export function getRenderScale(fallback = RENDER_SCALE) {
  const raw = new URLSearchParams(window.location.search).get('scale');
  if (raw === null) return fallback;
  if (raw === 'classic') return null;
  const parsed = Number.parseFloat(raw);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(0.5, Math.min(2, parsed));
}

/**
 * The render scale's sharpen strength, via `?sharpen=N` (0–1) or `?sharpen=off`. 0.5 by default;
 * only applied while the scale is below 2 and the frame goes straight to the canvas on WebGPU.
 */
export const SHARPEN = 0.5;
export function getSharpen(fallback = SHARPEN) {
  const raw = new URLSearchParams(window.location.search).get('sharpen');
  if (raw === null) return fallback;
  if (isOff(raw)) return 0;
  const parsed = Number.parseFloat(raw);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(0, Math.min(1, parsed));
}

/**
 * The on-screen renderer readout, via `?diag`. What it says and why each line is in it are in
 * `game/diag.js`.
 */
export function getDiagnostics() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('diag')) return false;
  return !isOff(params.get('diag'));
}

/**
 * The CRT screen (game/crt.js) — on by default, `?crt=classic` (or `off`) for the clean frame. The
 * game's own: the workshop's bench never asks, because a model on a bench is not on a screen.
 */
export function getCrt(fallback = true) {
  const raw = new URLSearchParams(window.location.search).get('crt');
  if (raw === null) return fallback;
  return raw !== 'classic' && !isOff(raw);
}

/** `off` / `0` / `false` — the spelling every switch above takes. */
function isOff(raw) {
  return raw === 'off' || raw === '0' || raw === 'false';
}
