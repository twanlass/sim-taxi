import * as THREE from 'three';

// Single source of colour truth, same discipline as the terrain prototype: per-instance variety
// comes from small HSL jitters around these bases, never from free colour choices.

/** The comic-book ink's black (game/gpuink.js). */
export const INK_BLACK = '#0E0D16';

/** The ring the ink draws round what is yours, and round the police. */
export const INK_SIGNALS = { mine: '#FFFFFF', law: '#FF3B30' };

export const PALETTE = {
  // Light sky blue overhead, going paler — not white — at the horizon.
  //
  // This used to be golden hour: the same blue falling into a warm beige haze. The haze read as
  // smog against pale asphalt and dragged the whole frame towards sepia, which is a strange look
  // for a bright, toy-coloured city. The sun and the hemisphere fill are still warm, so the light
  // on the buildings is unchanged — only what's behind them moved.
  //
  // Must be kept in step with the 16.4 keyframe in game/daylight.js, which is where the parked
  // sky actually comes from: createDaylight() applies its keyframe over these on construction.
  skyTop: '#8CC4E8',
  skyBottom: '#DCEDF7',
  // The distance haze at the parked hour — see `hazeColor()` in game/scene.js, which is what
  // computes this and what keeps it in step with the sky all day. Deliberately **not** `skyBottom`,
  // which is where it started: that near-white has 27 points of spread between its channels, and a
  // haze with no chroma of its own can only take chroma away — the far city came out grey rather
  // than distant. This is `skyTop` sampled 0.73 up the dome and pushed back to full saturation:
  // the same hue, 136 points of spread between red and blue.
  //
  // Derived, never picked — `hazeColor(skyTop, skyBottom)` at `HAZE_SKY_H` 0.73 and
  // `HAZE_SATURATION` 2.5 returns exactly this. Move either of those and this has to be recomputed
  // from them, not nudged by eye.
  fog: '#77CFFF',

  // The clouds ringing the island — see game/clouds.js. Two colours rather than one because a
  // white lump under a directional sun comes back as a white lump: at 28.5° of elevation the top
  // of a cloud and its flanks are lit within a few percent of each other, and the only thing left
  // to say "this is a body and not a cut-out" is the gradient baked into it (geometry/cloud.js).
  //
  // Neither is pure white, for the reason the roadworks' bands aren't (see `coneBand`): a cloud
  // sits against the palest thing in the game — the sky at the top of the dome is #8CC4E8 and its
  // horizon is a near-white — and at #FF the two ends of the gradient stop separating from it and
  // from each other. The lit colour is a shade *cool* on top of that, which is what keeps it
  // reading as white rather than as cream.
  //
  // The shade is a proper cool blue, not a grey: it is standing in for the sky the underside is
  // being lit by, and the hemisphere fill it actually gets down there is the ground's warm brown
  // (`hemiGround`). Left grey, the underside of every cloud came out the colour of the sidewalk.
  cloudLit: '#F4F8FC',
  cloudShade: '#A9C0DA',

  sun: '#CFBD8C',
  // Where the shade goes when the tint is turned up — see `SHADOW_UNIFORMS` in util/geo.js. A cool
  // blue against a warm sun, which is the oldest trick in the book and the reason the control
  // exists: the hemisphere fill alone lights shade in the *sun's* family of hues, so the city has
  // no colour contrast between what the sun reaches and what it doesn't. Applied at `SHADOW_TINT`
  // (0.65) out of the box, so this is a colour the shipped game shows.
  shadowTint: '#6E8CC8',
  hemiSky: '#F0C79B',
  hemiGround: '#6B5A48',

  // Tyler's pick in ⚙️ Road paint > Asphalt colour (2026-11-29), a step lighter than the #4B525D it
  // replaced. The colours that sit on the road with it (`asphaltEdge`, `asphaltPatch`, `manholeLid`)
  // moved with it by the same ratio the picker applied to them live, so they ship as he saw them.
  // #636972 under `?roads=classic`, see ROADS_CLASSIC below.
  asphalt: '#676C74',
  // The startup screen's void (game/splash.js), and the page, the web view and the iOS launch
  // screen before it: what a cold start shows while the game loads, so it has to be the same black
  // everywhere or the hand-offs between them flash.
  splashVoid: '#000000',
  // The load bar under the word (game/loadbar.js): a dim track and the taxi's own yellow filling it.
  // Flat, no gloss — the HUD's rule (no white shine) holds for the one thing on screen at boot too.
  loadTrack: '#2A2A2E',
  loadFill: '#F5C130',
  // Arcade's shift bar (game/shiftbar.js): a dim, see-through track over the city, the taxi's yellow
  // for the drop-offs made, dark notches between riders, and a mini taxi riding the front. Flat, the
  // same no-gloss rule as the load bar.
  shiftBarTrack: 'rgba(18, 19, 24, 0.55)',
  // The item slot (game/itemslot.js): the newsprint its photo is on (the rest of the page is `press*`), and the old
  // button's (`?itempage=classic`) face, its rim, and the rim while the item is going.
  itemPagePhoto: '#B9B29C',
  itemSlotFace: '#1C3350', itemSlotRim: '#FFF6DC', itemSlotHot: '#FFC21A', itemSlotEdge: '#A86A00',
  shiftBarFill: '#F5C130',
  // The same track on the start screen's black, where the dark one vanishes (game/shiftstart.js).
  shiftStartTrack: '#5A5D68',
  shiftBarNotch: '#121318',
  shiftBarTaxi: '#F5C130',
  shiftBarInk: '#121318',
  // Fare Thieves (src/thieves/): one paint a player, far enough apart in hue and in lightness to tell
  // four cabs apart from a couch. The first is the taxi's own yellow.
  thieves: ['#F5C130', '#E5483F', '#3E8BFF', '#5BC46A'],
  thievesGoal: '#FFFFFF',
  // The shift meter (game/shiftmeter.js): taxi checkers in ink and the taxi's yellow for the fares made,
  // two greys for the ones to go, the same two in red while the clock is up, green once the quota is in.
  shiftMeterInk: '#121318',
  shiftMeterOn: '#F5C130',
  shiftMeterMade: '#6BE08A',
  shiftMeterOff: '#5A5D68',
  shiftMeterOffDark: '#3B3E49',
  shiftMeterLate: '#FF5A4A',
  shiftMeterLateDark: '#C93A2E',
  shiftMeterTick: '#FFFFFF',
  // The getaway's heat meter (game/heatmeter.js): seen by a cop, and out of sight and cooling.
  heatSeen: '#FF5A4A',
  heatHidden: '#7FD3FF',
  // The stick's debug line off the taxi's nose (game/steerline.js): the raw thumb, and the street it
  // snapped to in the taxi's yellow.
  steerLineStick: '#FFFFFF',
  steerLineStreet: '#F5C130',
  // …and what the taxi itself is going to do at the junction ahead.
  steerLinePlan: '#4FD1FF',
  // The startup screen's logo (game/splashlogo.js): white faces, and the cool grey its extrusion's
  // sides fall to away from the light. Lit by its own neutral light rather than the scene's: the
  // late-afternoon sun and the warm fill turned even pure white into cardboard tan.
  splashLogo: '#FFFFFF',
  splashLogoShade: '#4C5468',
  asphaltEdge: '#72767E',
  // Tyre rubber on the road. Not black: pure black over a blue-grey asphalt read as a hole cut in
  // the road rather than something lying on it, and a touch of warm brown is what rubber smeared
  // into tarmac actually is.
  skidRubber: '#1E1A18',
  // The squall's tyre tracks (game/skidmarks.js, the wet instance): where a tyre has pressed the
  // water film off a wet street, the road stops mirroring the sky and goes darker — and on dry road
  // past the cell's trail, a wet tread prints darker too. Cool rather than the rubber's warm brown,
  // so the two never read as the same mark.
  wetTrack: '#1A2228',
  // A tyre on a lawn (game/turf.js, `turfTyres` in main.js). The track is grass pressed flat and
  // torn: darker and browner than `park` #6F9A5A so it reads on it at play zoom, short of the
  // rubber's near-black, which would read as tarmac paint on a lawn. The clods are the sod (a shade
  // under the lawn, so a chunk reads against it) and the soil under it; `turfMud` is both in a
  // squall. `mudTrack` is what the treads carry back onto the road. The first cut, #3B4423 at 0.55
  // alpha, was lost under the tufts standing over it; the track wants to be the darkest thing on a lawn.
  // Then #2C3318 read as mud (Tyler, 2026-12-24), so it is a deep crushed-grass green now, not a brown.
  turfTrack: '#2E4A1E',
  turfClod: '#557F3E',
  turfSoil: '#5A4430',
  turfMud: '#3A2C20',
  // The clippings (game/turf.js): the lawn's tufts' greens, brighter than `park` so a blade in the
  // air reads against the lawn behind it.
  turfBlade: '#7DB24A',
  // The dust a lawn kicks up: a dry pale khaki-green, not the soil's brown, which read as mud.
  turfDust: '#A9B283',
  turfBladeLight: '#A6CC5E',
  mudTrack: '#3D3226',
  // Water thrown off the tyres (game/spray.js). A pale cool white, short of the dust's pure white:
  // white is dust, and this has to read as water against a grey wet street under a rain cell.
  waterSpray: '#DCEAF2',
  waterSprayGlow: '#5E7280',
  // And the same tracks on a street that is still wet: a tyre's groove holds a line of water that
  // catches the sky, so on the darkened wet asphalt the trail reads as a pale sheen.
  wetSheen: '#A9BFCC',
  laneMark: '#D6D2C4',
  // Manhole covers (city/manholes.js). The lid is cast iron, darker than the asphalt round it so the
  // disc reads at play zoom; the frame is the worn steel ring tyres polish, lighter than the road,
  // which is what still says "metal" once the light has gone (the shader's glint goes with the sun).
  manholeLid: '#494C50',
  manholeFrame: '#8C9097',
  crosswalk: '#DAD7CB',
  // A bike lane down the length of the block (city/markings.js): a dull brick red, darker than the
  // paint and warmer than the asphalt, so it reads as coloured surfacing rather than as a mark.
  bikeLaneFill: '#6F4A45',
  // The bike box ahead of one stop line (city/markings.js): a muted green, the one green on the road.
  bikeBox: '#4F8A5B',
  // The hatched box junction: amber rather than `hazardYellow`, so it reads as road paint and not as
  // the drawbridge's warning plates.
  cautionHatch: '#D98E2B',
  // The TAXI rank outside the garage: the taxi's own yellow family, paler, as paint.
  taxiRank: '#E8C341',
  // The cobbled bridgeheads (city/markings.js): warm grey setts a step lighter than the asphalt, so the
  // joints read, in a pale soldier course like the plaza's frame.
  cobble: '#6E6964',
  cobbleFrame: '#A39C90',
  // The one paved junction's colours are a look of their own, PLAZA_LOOKS below.
  sidewalk: '#CDBFA6',
  // A cooler, greyer stone than the warm pavement it edges, and a step darker, so a block reads
  // as kerb plus pavement rather than one tan slab (Tyler, 2026-11-25: "a subtle color shift to
  // create some structure"). `?markings=classic` keeps #B3A994, the pavement's own hue a step down.
  kerb: '#999891',
  // The few painted kerbs (city/markings.js): red for no parking, green for loading.
  kerbRed: '#D8412F',
  kerbGreen: '#3DB05A',
  kerbYellow: '#E5B92E',
  park: '#6F9A5A',
  // The tips of the parks' long grass (city/grass.js); the roots are `park` itself so a tuft grows
  // out of the lawn rather than sitting on it. Lighter and warmer — sun through a blade's tip.
  grassTip: '#AEC664',

  // Building envelopes — deliberately muted so height and massing read before colour does.
  concrete: '#B7B2A6',
  pale: '#D2CFC5',
  tan: '#C6B189',
  brick: '#A06A57',
  glass: '#7B93A8',
  slate: '#767B85',
  // The brownstones (city/brownstones.js), a brown a house from the +X end of the row. Not in BUILDING_COLORS:
  // the generator never draws one.
  brownstone: ['#9C6450', '#B08566', '#8A5547'],
  roof: '#565A61',
  rooftop: '#6B6F76',

  // Windows stay dark in every lighting condition, which is what sells scale on a blocky mass.
  // This is the *bottom* of a pane now rather than the whole of it — see `windowSky`.
  window: '#3A424C',
  // What a pane catches of the sky. Glass is lerped from `window` toward this across each opening
  // and across each façade, which is the whole of the reflection: no envelope map, no second
  // material, no texture — just a vertex colour that interpolates. See `bakeColors` in util/geo.js
  // for why that works on a flat-shaded mesh at all.
  //
  // Nowhere near `skyTop` (#8CC4E8), and deliberately: this is a **reflection coefficient**, not
  // the sky. Glass returns a few percent of what hits it and the rest is the dark room behind, so
  // a pane painted the colour of the sky reads as a hole cut in the building. It also has to
  // survive the rule above — windows sell a building's scale by staying dark, and a façade lerped
  // all the way to this at the top still averages darker than the old flat `window` did, because
  // the streak that reaches full strength covers about a fifth of a face.
  //
  // It had two blues to stay clear of and cleared both on saturation rather than hue: the old
  // `policeBody` (#2E5FA8, since repainted white) at 226° and the blue car (#4E7FC0) at 222°, against
  // this one's 217°. Nine degrees and
  // five is nothing — what separates them is 0.47 saturation against 0.87 and 0.75, and the fact
  // that both of those are *moving boxes on a road* while this is a grid of eight-pixel rectangles
  // ruled across a wall. A first pass at 0.33 was safer still and read as grey lightening rather
  // than as sky.
  windowSky: '#6E8CB0',
  // The ground floor is a different animal from the storeys above it: one continuous pane rather
  // than a punched hole, so it is a stop lighter than `window` (L 0.10 against 0.06) — a shopfront
  // catches the sky where a recessed window catches the room behind it. Keeping it a separate
  // entry is also what lets the base of a building read as a base at play zoom, where a window
  // upstairs is eight pixels and the shopfront band is the whole width of the façade.
  shopfront: '#4C5A67',
  // The door — the one warm note on a façade, a door being the part of a building made of
  // something other than glass and stone.
  //
  // It sits at hue 23° where getHSL measures (the working space, not the colour picker's — see the
  // long note on `cone`), which is the urgency ramp's own family at 20° and four degrees off the
  // trunk of every tree in the city. What keeps it out of that vocabulary is **value, not hue**:
  // at L 0.05 against the ramp's 0.42 it is very nearly black, and seven pixels of near-black brown
  // cannot be read as "this fare is running out of time" however warm it technically is.
  door: '#4A3D33',
  // The canopy over a door, and the frame around the door itself. A canvas grey — awnings want to
  // be striped scarlet and cannot be here, for the reason above.
  awning: '#8A8478',
  // The café on the little flatiron's ground floor (city/flatiron.js) and its tables on the square: a
  // bottle-green stripe and a canvas white, kept off the hot dog cart's red and yellow.
  cafeGreen: '#3F6B58',
  cafeCanvas: '#E8E2D2',
  cafeSteel: '#6B6A66',
  // The newspaper boxes on the same pavement: the red one and the blue one.
  newsRed: '#B4483A',
  newsBlue: '#3E6FA8',
  newsprint: '#DCD9CF',
  // The tank on a rooftop water tower. Weathered cedar, which is what those are actually made of,
  // and the one thing up there that isn't grey — a skyline of nothing but `rooftop` boxes reads as
  // one repeated smudge rather than as roofs with things on them. Deliberately the trunk's own
  // family (23° against 22°, saturation 0.61 against 0.61): a water tank and a tree are the two
  // wooden things in this city and there is nothing to gain from giving them separate browns.
  watertank: '#7C5C3E',
  // The hoop bands around that tank, its legs, and the fan grilles on the AC units. One dark for
  // every piece of rooftop ironwork, same argument as `birdBill`.
  rooftopIron: '#43484F',

  // --- The taxi garage --------------------------------------------------------
  // The one building the player owns, and the only one the tower generator doesn't draw. Its
  // envelope stays *outside* BUILDING_COLORS on purpose: a depot is a shed among offices, and
  // giving it a family of its own is what stops it reading as one more block of flats with a hole
  // in the front.
  //
  // It is painted in the company's colours, which is the biggest exception in this file to "yellow
  // is reserved for the taxi" below — a whole building of it. The rule survives because of what it
  // is actually protecting: the read of a *yellow car on a road*, which is a small moving rectangle
  // at play zoom. This is a static mass sitting up on a block, and every seed puts it somewhere
  // different, so there is no learned "the yellow thing is the taxi" to break.
  //
  // What it does have to survive is the opening vignette, where a yellow car drives out of this
  // building — and that is the whole of why it is **#DDA62F and not `taxiBody`'s #F5C130**. Ten
  // points of lightness and four degrees of hue below the car, measured where `getHSL` does (the
  // working space, not the colour picker's — see the long note on `door`), which is enough for the
  // taxi to read as a separate object against its own depot rather than as a hole in it. The bay
  // itself stays `garageBay` dark for the same reason it always did: the reveal is a bright thing
  // coming out of a dark hole, and the hole is what the wall's colour must not become.
  garageWall: '#DDA62F',
  // Parapet cap, door frame, shutter drum. One dark for every piece of the building's ironwork,
  // the same argument as `rooftopIron` above.
  garageTrim: '#5E6167',
  // The depot's roof deck inside the coping: lighter and bluer than the ironwork so the flat lid
  // reads as its own surface (the workshop bench, 2026-11-28; was the trim shaded to 0.86).
  garageRoof: '#686E78',
  // The shutter curtain. Pale, because the whole read of a roller door is the horizontal line
  // between one slat and the next — on a dark curtain those lines are shadow on shadow.
  garageDoor: '#B9BCC0',
  // Its bottom rail: the leading edge, and the one part of the door the eye tracks while it opens.
  garageDoorRail: '#4E5257',
  // Everything lining the bay. Dark enough that the taxi inside is the light thing in the hole,
  // which is the entire point of the reveal.
  garageBay: '#3B3E44',
  // The strip light on the bay ceiling. Unlit (see `unlitMaterial`) — it *is* a light source, and
  // a pale box standing in its own shadow reads as grey paint.
  garageLight: '#FFE7B8',
  // The exit lamp beside the door (city/garage.js), flashing while it is open. Pushed past the
  // wall's own #DDA62F toward orange so the two are not one colour; the trim housing does the rest.
  garageExitLamp: '#FF8A1C',
  // The paint on the forecourt: two guide lines out of the bay, and the only thing left wearing
  // this since the envelope above went yellow. It was a fascia band over the door for a long time
  // and then a course under the coping; on a yellow wall a yellow band is not a band.
  //
  // A stop brighter and more saturated than `garageWall`, because it has to be paint rather than a
  // patch of the building lying down — and it is on asphalt rather than on the wall, so the two
  // never touch. This *is* `taxiBody`'s own hex, which the wall deliberately is not: two lines on
  // the ground under a car, where the car is about to be, are the one place in this city where
  // reading the taxi's yellow is the point.
  garageSign: '#F5C130',
  // Paint on a lot paved in `sidewalk` (the drive-through's, Tyler 2026-10-26). `garageSign` and `laneMark` both vanish there: the yellow sits at luma 192 against
  // the pavement's 192, the white at 211, so a line on concrete was a change of hue and nothing
  // else. A deeper amber at luma ~160 keeps the hue and buys back the value step.
  drivewayPaint: '#E09A1C',
  // The chequer course under the parapet, and the depot's one nod at a cab company's own livery.
  //
  // An off-white and a charcoal rather than #FFF and #000. A true black square against a true white
  // one is the highest-contrast pair available anywhere in this game, and each of these squares is
  // about three and a half pixels wide at play zoom — at that size maximum contrast does not read
  // as a chequer, it fizzes. These two are 0.80 apart in lightness where `getHSL` measures (the
  // working space, not the colour picker's — see the long note on `door`) against the 1.00 they
  // would be, which is still the widest pair on the building and a step back off the edge.
  //
  // Both carry the ironwork's own blue cast — 216° and 217° against `garageTrim`'s 221° — rather
  // than being neutral greys. That was contrast against a grey wall and it is complement against a
  // yellow one: a warm chequer on `garageWall` would read as two more shades of the building.
  //
  garageWhite: '#E9EBEE',
  garageCheck: '#33373D',
  // The wrench turning over the roof (city/garage.js). Steel, on the vehicles' metal finish, which
  // multiplies this by 0.7 and adds sky — so it is picked well under `bumperChrome` and keeps the
  // ironwork's blue cast rather than going neutral: the reflection does the brightening. #C3CBD4
  // was tried first and read as pale plastic once the sky had been added to it.
  wrenchSteel: '#6E7782',
  // The neon round the taxi cutout that replaced it. Blue, Tyler's pick over the first cut's pink
  // (#FF4FB0); warmer hues are spoken for anyway — the taxi's yellow is the thing being outlined, and
  // amber, red and green all mean a fare's clock. Pushed toward cyan, 198° against `sirenBlue`'s
  // 214°, so a steady glow on a roof is not read as a cruiser's lamp. Unlit, so it reads by day as a
  // flat line of colour and blooms at night.
  depotNeon: '#38C6FF',

  // --- The burger joint -------------------------------------------------------
  // The city's one drive-through (city/burgerjoint.js). Like the depot above it, its envelope
  // stays **outside** BUILDING_COLORS: the whole read of a roadside restaurant is that it is not
  // one of the boxes around it — a low pale shed under a coloured band, sitting in its own apron
  // of asphalt, where every neighbour is a tower in a muted concrete.
  burgerWall: '#E4DCCB',
  // The mansard band around the parapet, and the fascia the sign's pole stands out of. This is the
  // one saturated thing on the block and it has to survive the same audit `garageSign` did: red is
  // not spoken for anywhere in this game's vocabulary — the urgency ramp ends at #D8503C but on a
  // *rider's crystal nine units in the air*, never on a wall — and a band a unit tall on a
  // single-storey building cannot be read as a fare running out of time.
  burgerBand: '#C4453A',
  // Door frames, the parapet cap, the canopy's edge and the window surrounds: one dark for every
  // piece of the building's ironwork, the same argument as `rooftopIron`.
  burgerTrim: '#4F5259',
  // The recessed roof deck inside the parapet: a cooler, lighter slate than the trim ring (was #3A3D43, darker) so the inset reads as a surface.
  burgerRoof: '#5C6475',
  // The kitchen's vent on that roof: galvanised steel, its flanges a step darker, a sooty mouth, and the
  // smoke, which is `steam` gone warm and a little brown so it reads as the grill and not a manhole.
  burgerVent: '#A6B8CC',
  burgerVentSeam: '#7C8DA0',
  burgerVentMouth: '#2A2B2E',
  burgerSmoke: '#D9CEC2',
  // The glass front door: brushed aluminium frame, glass a shade lighter and bluer than `shopfront`
  // so it reads as a door and not another pane, a pale sheen standing in for the sky's reflection
  // (the same faux reflection the tower windows use), and a steel push bar.
  burgerDoorFrame: '#B9BEC4',
  burgerDoorGlass: '#6F94AA',
  burgerPushBar: '#E8EAEC',
  // What is behind the pickup window and the menu board's panel. A warm interior glow rather than
  // the depot's `garageBay` dark: the bay is a hole the taxi is the light thing inside, and this is
  // a lit room seen through a hatch. Unlit, for the reason `garageLight` is.
  burgerGlow: '#EAB362',
  // The neon tracing the roofline: a tube of it tucked under the parapet cap, on the two faces
  // this camera can ever see. Unlit for the reason the two panels above it are — it is a light —
  // which is also what makes it read as neon rather than as a painted stripe: it stays the same
  // colour on the flank the sun has left, where every surface around it has gone to shadow.
  //
  // Amber rather than the band's own red, and that is contrast rather than taste. A red tube on a
  // #C4453A band is 12° of hue and a tenth of lightness away from what it is fixed to, which at
  // play zoom — the whole tube is about a pixel and a half tall — is no line at all. This sits 35°
  // off the band and a fifth lighter.
  //
  // It has to answer "yellow is reserved for the taxi" below, and it answers it the way
  // `garageSign` does: what that rule is protecting is the read of a *car on the road* at play
  // zoom. This is a 0.2-unit line four and a half units up a building, and the one other warm thing
  // on the block is the light already behind its windows.
  burgerNeon: '#FFC24A',

  // The sign itself: a burger, turning on a pole above the roof. Five colours because it is built
  // as five slices and the whole gag is that they are legible as one at play zoom, where the thing
  // is about fourteen pixels across — so each is picked for *separation from its neighbours* under
  // a warm sun rather than for being the most accurate photograph of a bun.
  //
  // The first pass had the bun at #D9A05B and the cheese at #F0A93C — 22° apart in hue and both of
  // them orange — and the whole sign came back from a screenshot as one orange blob with a green
  // rim. What separates a slice of cheese from the bun it is under is that it is **yellow**, so the
  // cheese moved to 44° and the buns moved *away* from it rather than the other way: a paler,
  // browner bun is still a bun, and a lemon-yellow one is a mistake.
  bunTop: '#DFAE6C',
  bunBase: '#D2A163',
  patty: '#54321F',
  cheese: '#F7C63C',
  lettuce: '#7FB050',
  // A tomato slice between the cheese and the lettuce: a saturated red so the ring reads as a
  // third filling and not a darker patty, and clear of `burgerBand`'s brick.
  tomato: '#E0412F',
  sesame: '#F7EDD6',

  // A getaway checkpoint's ring and its pulsing centre dot (geometry/targetring.js). White, off
  // the urgency scale on purpose: the clock is cashed at the drop-off, not here.
  waypoint: '#FFFFFF',
  // The Daily Fare (game/newsprint.js): the newspaper a run ends on and the strips torn off it for a shift's
  // start, end and miss. Newsprint, printer's ink, the torn edge's white, and one ink per kind of news.
  pressPaper: '#E8E2D0', pressFold: '#CFC8B2', pressInk: '#1B1A17', pressTorn: '#F7F3E8',
  pressYellow: '#F5C130', pressGreen: '#3FCB5C', pressRed: '#E5402F', pressRider: '#3ECF5A',
  // The banknote (game/billart.js), in the pile beside the counter and in the street behind a getaway:
  // pale sage paper, dark green ink, a mid green for the tint round the portrait. The pile was once
  // one solid green and read as bricks (Tyler, 2026-12-24); what says money is dark ink on pale paper.
  billPaper: '#DDEBCB',
  billTint: '#9CCB9B',
  billInk: '#1F6B3F',
  // What the note in the street is multiplied by (times cashtrail.js's `BILL_LIFT`), and the counter's
  // is not. The city's sun is gold, and takes pale sage paper to olive: this is the sun's complement,
  // so on the road at golden hour the note comes out the pale mint it is on the counter. It was a green
  // (#C9FFE8) with no lift, which cured the olive and left the notes far greener than the counter's.
  billLight: '#C2DEFF',
  // The paper band round a wrapped bundle of notes: white, like a real currency strap. It was a warm
  // cream (#F4DDA0), but lit on a green brick at play zoom the cream read as a yellow stripe, or as
  // nothing, and Tyler asked for a white money band.
  cashBand: '#F7F7F2',

  // --- The bank ---------------------------------------------------------------
  // The city's one bank (city/bank.js), and the third building the tower generator does not draw.
  // Unlike the depot and the burger joint its envelope stays **inside** the muted family every
  // other building is in: it is a bank among offices, not a shed or a roadside box, and the thing
  // that has to make it findable from across the map is its *silhouette* — a colonnade under a
  // pediment with a dome behind it — rather than a colour nothing else is wearing. A bank painted
  // to shout would have read as one more special-case block and taken the shape's job away from it.
  //
  // So the stonework is `pale` (#D2CFC5) pushed a little lighter and warmer, which puts it at the
  // top of the building range without leaving it: luma 214.2 against pale's 206.9 and concrete's
  // 178.2.
  bankStone: '#DCD6C7',
  // The columns and the pediment a shade lighter again, because a colonnade is only a colonnade if
  // the gaps between the columns read — and what reads at play zoom, where a column is three pixels
  // wide, is the column standing *against* the wall behind it rather than the shadow between them.
  // Seventeen points of luma (231.2 against 214.2) is the whole of that separation, and it survives
  // the sun moving because it is a difference in the paint rather than in the shading.
  bankColumn: '#EDE7D8',
  // The steps and the plinth, darker than both so the building looks like it is standing on
  // something. Off `statuePlinth` (#8E8A80) deliberately — a stone base under a pale stone object
  // is the same problem the statue already solved, and solving it twice with two colours is two
  // things to keep in step.
  bankStep: '#A9A499',
  // The dome: patinated copper. The statue's note (`statueStone`) records why a verdigris bronze
  // was refused there — the obvious patina (~#7A8B6E) lands a few points off `park` (#6F9A5A), and
  // a figure standing on grass in the colour of grass is a figure nobody sees. A dome stands on a
  // roof, so that particular collision cannot happen; what is still true is that a yellow-green
  // reads as foliage wherever it is. This one is pulled round to the **blue** side of green —
  // 158.7° against park's 104.6°, measured where `getHSL` measures — so it reads as weathered metal
  // against sky and never as a tree that has got onto a roof.
  bankDome: '#7FA89B',
  // The doorway under the portico, and the one dark thing on the building. `window` (#3A424C) is
  // the city's own glass, and this is darker and flatter than it — luma 48.9 against 65.0 at
  // saturation 0.18 against 0.26 — because a bank's door is a shadowed reveal rather than a pane
  // with a room behind it.
  bankDoor: '#2E3138',

  // Yellow is reserved for the taxi. An amber car used to sit in this list and was genuinely
  // mistakable for the player's vehicle at play zoom, where both are a few pixels of warm colour.
  carBody: ['#C9503F', '#2F8F94', '#4E7FC0', '#E4E1DA', '#3F8A63', '#8A6BB0', '#D9D2C3', '#455160'],
  // The ghost rim worn by a nearby vehicle while it is hidden behind a building — see
  // game/carghosts.js. Index-aligned with carBody, so a vehicle's `colorIndex` addresses both and
  // each ghost is unmistakably *that* vehicle rather than a generic hazard mark. Box trucks read
  // from this same list: a truck's cab is painted from carBody at its own index (see truckBox
  // below), so the outline that traces it is that cab's paint lightened, exactly as a car's is.
  //
  // Each one is its own paint with the lightness pulled 70% of the way to 0.74 and **hue and
  // saturation left exactly alone**. Two things that rule is doing:
  //
  //   - Pulled *toward* a target, not lifted by a fixed amount. The slate (#455160) sits at L 0.32
  //     and needs the whole lift to read at all from the shadowed side of a tower; the off-white
  //     (#E4E1DA) sits at L 0.87 and a fixed lift would take it to pure white, which stops being
  //     that car's paint and starts being a generic glare. One target normalises both.
  //   - Saturation must NOT rise, which is the one that bites. #E4E1DA and #D9D2C3 are hue 42° and
  //     41° — *yellow* — and only read as off-white because their saturation is 0.16 and 0.22.
  //     Push it up and both become pale gold, sitting in taxiGhost's own hue family (48°) where a
  //     2px outline is indistinguishable from the player's own car. Yellow is reserved; leaving
  //     saturation where it is, is what reserves it. tools/probe.mjs asserts the clearance.
  carBodyGhost: ['#DA887D', '#71CDD2', '#85A7D4', '#D0CABE', '#80C5A1', '#AC96C7', '#D0C7B4', '#8D9BAD'],
  carGlass: '#2E3640',
  // Wing mirror housings and stalks (geometry/mirrors.js): black plastic on every car, so the mirror
  // is a different material from the paint it sticks out of and reads as a part, not a lump of body
  // (Tyler, 2026-11-24). Lifted off pure black so the chamfers still shade.
  mirrorBlack: '#18191C',
  // The inside of a wheel arch (geometry/wheels.js): the well's back wall, seen past the tyre. Darker
  // than the tyre (linear 0.08, `TYRE` in geometry/wheels.js) so the tread still has an edge against it, and
  // dark enough that the fleet's instance tint leaves it dark on every paint.
  wheelWell: '#1E2024',
  // Hubcaps (geometry/wheels.js), on the metal finish. Light enough to read as steel inside the
  // tyre's near-black. The fleet's paint tint is kept off metal (util/geo.js), so it stays steel.
  hubcap: '#C4C8CC',
  // The bumpers (geometry/bumpers.js) — metal too, and a step brighter than the hubcaps: chrome.
  bumperChrome: '#E6EAEE',
  // The robo-taxi (geometry/robotaxi.js): a rounded retro bubble car in brushed silver on the metal
  // finish, so the sky and the skyline slide across it — the one car in town that is all mirror.
  // Its glass a shade bluer than the fleet's so the band reads as tinted, its sensor dark, and its
  // status lamps a cold cyan that no other light in the game uses: cyan means "robot".
  roboSilver: '#BCC2C9',
  roboTrim: '#8E969E',
  roboGlass: '#2B3C4E',
  roboSensor: '#22262C',
  roboGlow: '#3FE9FF',
  // The robo-taxi fleet (geometry/robofleet.js): white card, near-black glass and trim, a red tail to
  // tell its back from its front, and the white of a headlamp, a lit passenger and an open cabin.
  roboShell: '#EEF1F4',
  roboPane: '#141B24',
  roboInk: '#1B2027',
  roboTail: '#FF3B30',
  roboLit: '#F4FDFF',
  roboCabin: '#7FCFDB',
  roboArc: '#BFE9FF',
  // Its depot's ramp (city/robodepot.js): the deck, and the walls from the street down to the light at the bottom.
  roboDepotDeck: '#2A3038',
  roboDepotDark: '#18222C',
  roboDepotLight: '#3FB9CC',
  // A robo-taxi the taxi rammed, standing down (game/robotaxi.js DOWN_SECONDS): its lamps blink this.
  roboDown: '#FF8A1F',
  // Ghost outline (geometry/ghostoutline.js): the silver itself, already at the lightness the
  // other vehicles' ghosts are lifted to.
  roboGhost: '#BCC2C9',
  // `?robodebug` (game/robodebug.js): a robo-taxi's route while it hunts, and while it carries.
  roboDebugHunt: '#3FE9FF',
  roboDebugRide: '#FF4FD8',
  // The Edit mode material editor (game/matedit.js): a soft blue over what a Cmd-click would take
  // (Tyler, 2026-12-05: white read as nothing over pale walls), and gold over what it took.
  matEditHover: '#4DA6FF',
  matEditPick: '#FFD23F',
  // Its Save button's report (game/tunesave.js): written, and refused.
  tuneSaveOk: '#7FE08A',
  tuneSaveError: '#FF7A6B',
  // Its frog-eye lamps: a pale glass lens in a chrome cup.
  headlightLens: '#EEF4FA',
  // A box truck's cab is painted from carBody, same colorIndex and everything — one taxi-company
  // fleet's palette covers both, and it is what makes a truck read as "one more vehicle in this
  // traffic" rather than a prop dropped in from elsewhere. Only the cargo box breaks from that: it
  // is baked at this one fixed tan/white rather than tinted per instance, because a real box
  // truck's box is bare aluminium or cardboard-coloured regardless of the cab up front. It gets no
  // ghost variant of its own even though a truck does wear a ghost outline: the rim traces the
  // whole vehicle as one hull in one colour (carBodyGhost at the cab's index), because the outline
  // says "there is a vehicle there", not "these are its panels".
  truckBox: '#DDD4BE',
  // carBody paints a box truck's cab may not wear. Green belongs to the garbage truck (Tyler,
  // 2026-10-24: "make sure box trucks can't be green; we'll reserve that color for the garbage
  // truck"), and a green box truck at play zoom is a garbage truck that never stops. A truck that
  // rolls one takes the next carBody entry instead (`truckPaint` in sim/traffic.js).
  truckCabBarred: ['#3F8A63'],
  // The inset rear door panel on that box: barely a shade under it, so it reads as a panel at play
  // zoom without becoming a hold-door of its own (that one is truckHold).
  truckBoxDoor: '#C9BC9C',
  // The two rare classics (geometry/classics.js). The convertible's body is tinted from carBody
  // like any car; its folded hood is dark canvas under that tint.
  convertibleHood: '#2E2F33',
  // Its interior and driver (`convertibleInteriorGeometry`) are NOT tinted — a mesh of their own —
  // so these are the colours that show. Brown leather, so the cockpit stands out from the paint
  // on every car: tinted, the seats were the body's own colour and the hollow read as a dent
  // (Tyler, 2026-10-13). A white tee, the riders' skin and hair, dark shades.
  convertibleTub: '#3A2A20',
  convertibleSeat: '#8A5533',
  convertibleShirt: '#F1EEE7',
  convertibleSkin: '#E8B78C',
  convertibleHair: '#4A3A2E',
  convertibleShades: '#1B1C20',
  // The Westfalia is NOT tinted (its instance colour is white): a T3 camper's whole identity is the
  // two-tone, an ivory upper over a coloured lower with a black rub strip on the split, and a
  // per-instance multiply would tint the ivory as well. One colourway, a burnt orange off the
  // taxi's yellow by 26° of hue (18° against #F5C130's 44°) — at one or two on the map it reads as *the* camper.
  westfaliaLower: '#B5603C',
  westfaliaUpper: '#EDE6D4',
  westfaliaRoof: '#F4F1EA',
  westfaliaTrim: '#25272A',
  // The skis on its rack: a red off the body's burnt orange and far from the taxi's yellow, so they
  // read as cargo on the white pop-top.
  westfaliaSki: '#D8344A',
  // The rack's crossbars: a mid grey metal, on the paint finish. FINISH.METAL is a mirror, and on bars
  // this small it was all sky: pale blue whatever grey was under it.
  westfaliaRackBar: '#85868A',
  // A rammed box truck's rear doors (game/boxspill.js): the leaves are the box's own colour, the
  // latch bar down each free edge is dark steel, and the hold the doors open on is a deep shadow —
  // nothing inside is lit, and a hold the colour of the box reads as the doors having opened on a
  // wall.
  truckDoorBar: '#4A5058',
  truckHold: '#2B2723',
  // The flatbed that sheds its load (game/flatbed.js). Timber crates rather than cardboard on
  // purpose: the courier's parcels are cardboard browns (parcelBox below), and a box lying in the
  // road that looked like one would read as a package to collect. Slatted pine with darker
  // battens is a different object at a glance. The deck is weathered planking, the headboard dark
  // steel like the cab it guards.
  flatbedDeck: '#8A6E52',
  flatbedRail: '#3C434C',
  crate: '#D9B477',
  crateBatten: '#9C7445',
  crateStencil: '#4E3A26',
  // Per-crate multipliers on the two above (geometry/crate.js `crateLook`), so the stack is not one
  // crate over and over. Kept near white: the darkest still reads as pine, not as kraft cardboard.
  crateTintFresh: '#FFFFFF',
  crateTintDark: '#CBB8A2',
  crateTintGrey: '#BCBAB3',
  crateTintWarm: '#F2C8AA',

  // --- Game entities. Deliberately higher-chroma than anything in the city so they read
  // instantly against the muted buildings and grey roads.
  // The police two-tone, after the 1980s NYPD cruiser: a light-blue body under a white cab. It
  // used to be a solid blue (#2E5FA8) a few steps off the ordinary blue car (#4E7FC0), which at
  // play zoom made a cop one blue car among several. This blue is lighter and a good deal more
  // cyan than that civilian, but the body alone still would not carry it — the white cab is the
  // half no civilian has (every other car's cabin is dark glass), and it is what says police.
  // See policeCabGeometry() in sim/traffic.js. (A first pass ran it the other way round, white
  // under baby blue; a pastel cab rendered grey-teal under the low warm sun.)
  policeBody: '#0091FF',
  // A cop running from the taxi, and the orb that does it to them (game/spook.js): ghost purple
  // with a white face (Tyler, 2026-12-27). It was a candy pink, and the city has pink cars.
  copSpooked: '#5A3BFF',
  spookFace: '#FFFFFF',
  spookEye: '#1B1050',
  spookShell: '#4A2BFF',
  spookSoul: '#B08CFF',
  spookOrb: '#B68CFF',
  spookGlow: '#9B5CFF',
  // The patrol cruiser's ghost outline: policeBody at its own hue and saturation, lightness raised
  // from 0.50 to 0.72 — the carBodyGhost rule.
  policeGhost: '#70C1FF',
  // Cooler and brighter than the two cream civilians (#E4E1DA, #D9D2C3).
  policeCab: '#F2F4F7',
  // The wire fence beside the police station (city/chainlink.js), galvanised.
  chainlink: '#C3CACD',
  // The police station (city/policestation.js): red brick over pale stone, the joints between the stone's courses
  // a step darker, with the green sashes and door of the precinct it is drawn from and its garage's blue doors. The
  // green and the blue are far lighter than the photos': the front is in shade, where the real ones go black here.
  policeStone: '#D8D2C2',
  policeJoint: '#A39C8B',
  policePlinth: '#8E8A80',
  policeBrick: '#94423A',
  policeGreen: '#3A8F72',
  policeDoor: '#3D8BFF',
  policeRoof: '#9AA3A8',
  policeNavy: '#22386B',
  // The hospital (city/hospital.js): white, with one coral accent on both halves. Its crosses are teal because a red
  // one is a protected emblem.
  hospitalWhite: '#F2F0EA',
  hospitalFrame: '#C9CCCB',
  hospitalGlass: '#3F7F92',
  hospitalCoral: '#E4674A',
  hospitalTeal: '#2F8F86',
  hospitalRoof: '#9AA3A8',
  hospitalRed: '#D9433B',
  hospitalPad: '#4A5059',
  hospitalPadRing: '#F0C23B',
  // The ambulance and its crew (geometry/ambulance.js) wear the hospital's colors; these are the rest.
  ambulanceGhost: '#F3B0A0',
  stretcherFrame: '#8D969C',
  castWhite: '#F4F2EC',
  stretcherPillow: '#DCE7E8',
  paramedicTrousers: '#2C3A4A',
  paramedicShoe: '#1F1D22',
  paramedicSkinA: '#D9A47C',
  paramedicHairA: '#3A241A',
  paramedicSkinB: '#6B4430',
  paramedicHairB: '#1C1614',
  // The city's flag (city/cityflag.js).
  cityFlagSky: '#2E8FE6',
  cityFlagGold: '#F7C52B',
  cityFlagNavy: '#1D2F5E',
  cityFlagCloud: '#FFFFFF',
  policeLampGreen: '#4FE07A',

  // --- The building fire (game/fire.js) -----------------------------------------------------
  //
  // The engine is a fire-engine red a step deeper than `lightRed`, so the lamps on its roof still
  // read as lamps against the bodywork carrying them, with a white band down each flank and the
  // ladder in bare aluminium. The flames run hot yellow at the core to orange at the tips and are
  // drawn additive, so their colours are what they *add* to the facade behind them, not what they
  // cover it with. Smoke is a warm soot rather than a neutral grey, and turns to `steam` where the
  // water is landing — the one colour change that says the hose is winning.
  // The street race (game/race.js): the rival's paint and wing, and the chequered flag. Violet
  // because nothing else on the road is — the fleet's paints are muted, the cops are blue and the
  // engine is red — and it is the drift flame's colour, the game's word for showing off.
  racerBody: '#7B3CFF',
  racerWing: '#1B1726',
  racerStripe: '#F6F4EE',
  // The racer's ghost outline (geometry/ghostoutline.js): racerBody at the same hue and full
  // saturation, lightness raised from 0.62 to 0.75 so a 2.7px trace reads behind a shadowed tower.
  racerGhost: '#AA80FF',
  // The underglow: an electric cyan, the colour opposite the violet paint, so the pad reads as a
  // light under the car rather than as the car's own reflection on the road.
  racerGlow: '#2FE6FF',
  raceFlagPole: '#D9D9DE',
  raceFlagDark: '#17171C',
  raceFlagLight: '#F6F4EE',
  fireTruckBody: '#C8261E',
  // Its ghost outline: same hue and saturation, lightness 0.45 to 0.72 (the carBodyGhost rule).
  fireTruckGhost: '#EC8883',
  fireTruckTrim: '#F3EFE6',
  fireTruckLadder: '#3D72AE',
  fireTruckLocker: '#9E1E18',
  flameCore: '#FFC04A',
  flameTip: '#FF6A1A',
  smoke: '#3B3633',
  steam: '#E6ECEF',
  hoseWater: '#CFEBFF',

  // The ambient flyover — see geometry/plane.js. A white aeroplane against a pale sky is a blank
  // shape, so it carries a cheatline; red because it is the one hue in the game with nothing else
  // to say (yellow is the taxi's, purple is a VIP's, and the urgency scale owns the rest of the
  // warm end — both ends of a trip and the band between them). Deliberately a shade off
  // `carBody[0]`, which is a red car: at play zoom the two never share a frame region, but nothing
  // is gained by making them the same paint.
  planeBody: '#EDEEF0',
  planeStripe: '#C0524A',
  planeProp: '#33383F',

  // The helicopter that visits a rooftop pad — see geometry/helicopter.js. Near-white with a warm
  // cast, and the reason is the deck it parks on: this machine spends half its vignette sitting
  // eleven storeys down on `roof`/`rooftop` rather than up against the sky, and the dark slate it
  // used to wear (#4A5462) was within 1.11 contrast of `roof` — the two were the same value, which
  // is why a parked helicopter read as a smudge on the deck rather than a thing standing on it.
  // Against the same greys this beige is 6.03 and 4.39. The beige rather than the plane's neutral
  // white because everything else on a roof is cold grey and a warm body is the cheapest way to
  // sit apart from it.
  //
  // That does put it near the aeroplane's value, which the two used to be told apart by. They are
  // told apart by paint now — the plane's single red cheatline against this one's orange-over-gold
  // pair — and by where they are: a plane is only ever a shape crossing open sky at 30 units, and
  // this is only ever a shape on or just above a roof.
  heliBody: '#F3EFE4',
  // The two cheatline bands, orange over gold. Neither can be checked against the body alone —
  // they sit stacked, so the pair has to separate from the white *and* from each other, and the
  // gold is the one under pressure from both sides: 1.60 against the body, 1.83 against the
  // orange. Lightening it wins the second and loses the first.
  heliStripeOrange: '#D96F22',
  heliStripeGold: '#EDB733',
  // The rotors, a stop lighter than `planeProp` — a main rotor is 5 units of blade sweeping over a
  // pale deck rather than a 2-unit bar against the sky, and at the plane's near-black it read as a
  // crack in the roof.
  heliRotor: '#3C424B',
  // Painted tips, the way a real machine wears them, and here they earn it twice over: they are
  // what makes the blade legible as *turning* at 40 pixels, and on a near-white airframe the
  // outboard third of a dark bar otherwise vanishes the moment it swings over the fuselage (4.01
  // against `heliBody`). A stop deeper than `heliBeacon` so the fin's lamp stays the brighter red.
  heliRotorTip: '#D9382F',
  // The anti-collision beacon on the tail. Pure and bright rather than the traffic light's
  // `lightRed`: it is drawn unlit at four pixels across and has to survive being that small, and a
  // signal red at this size reads as a brake light on a car parked on a roof.
  heliBeacon: '#FF2E2E',
  // The getaway's police helicopter (game/policeheli.js) has no colours of its own: it is painted
  // the cruisers' `policeCab` white with a `policeBody` stripe (LIVERIES in geometry/helicopter.js),
  // so the machine overhead is plainly the same fleet as the cars under it. Its tail lamps are
  // `heliBeacon` and `sirenBlue`. (It used to be a solid blue a stop deeper than the cars, with a
  // white-over-navy band; Tyler asked for it all white with the cars' blue as the stripe.)

  // The park flock — see geometry/bird.js. These bases are kept near-neutral on purpose: a bird
  // is a couple of pixels of moving colour, which is exactly the description of a fare marker,
  // and the way to keep the eye from reading a takeoff as something it has to act on is to give
  // it almost nothing to read. (Per-bird pigeon morphs — pale, blue-grey, green-sheen — exist,
  // but as muted instance-tint *multipliers* over these, in `birdTint` in game/birds.js; the hue
  // budget and the marker argument for keeping them greyed are documented there.) The bases
  // still have to separate from two backgrounds a bird
  // is guaranteed to sit on — the park (#6F9A5A) and the sky (#8CC4E8 → #DCEDF7) — and both are
  // lighter than these, so a dark bird reads against the grass it walks on and against the sky it
  // leaves in. `birdWing` is a stop darker than the body so a spread wing separates from the flank
  // it grew out of; `birdPale` is the one value break, on the head, so a walking bird is a shape
  // rather than a pebble.
  //
  // Lifted 20 points of luma over the first pass, which had them at 98/77 and reading as gravel.
  // **This is as light as they go**, and the ceiling is the lawn rather than taste: the grass is
  // luma 134, so a body much past 118 loses the value break it stands on and is left separating
  // from the park by hue alone. Everything else visibility asks for is spent on size instead — a
  // fifth longer, see `BIRD_SCALE` — because a bird can grow without walking into the grass.
  birdBody: '#6E7688',           // luma 118, against grass at 134 and sky at 183 → 233
  birdWing: '#5A6070',           // 96
  birdPale: '#D8DEE8',           // 221 — the patch on the head, and the whole of how a bird reads
  // Bill, legs and feet. One dark for every hard part — a warm bill would be correct for a pigeon
  // and would also be four pixels of amber in a palette where amber means "this fare is running
  // out of time". See the note on `cone` for the same argument made at length. Lifted with the
  // rest, and by less: it is the shadow line under a lighter bird and wants to stay a dark.
  birdBill: '#343943',           // 57

  taxiBody: '#F5C130',
  taxiTrim: '#2B2B30',
  // What the garage bolts on (geometry/taxiparts.js). The iron is a step lighter than the tyres, or
  // the bar and the wheels under it are one black lump.
  partSteel: '#A9ADB6', // the plates the glove and the magnet are bolted down by
  partIron: '#3B3E45',
  partChromeWarm: '#FFD9AE', // what the street taxi's chrome leans toward, against the sky it mirrors
  partBlock: '#8B9097',
  partRed: '#D5281F',
  // The oil slick (geometry/oilcan.js, game/oilslick.js): black with a cold cast, so it is not a shadow on the
  // road, and the rainbow a thin film of it turns round the rim.
  oilInk: '#0E0F16',
  oilFilmGold: '#E0A63C',
  oilFilmPink: '#D8479A',
  oilFilmViolet: '#5B45D6',
  oilFilmTeal: '#1E9C9C',
  oilShine: '#DCE8F4',
  // The chrome wheels' power slide, a colour a step (game/slidesparks.js): orange, blue, pink (Tyler, 2027-01-02).
  slideCharge1: '#FF6A00',
  slideCharge2: '#0A78FF',
  slideCharge3: '#FF1FA8',
  magnetZap: '#8FE3FF', // the arc between the rider magnet's tips; the bloom takes its middle to white
  // The shop's roof parts (geometry/rooftoys.js).
  gooseBody: '#FFFFFF',
  gooseWing: '#DDDDE2',
  gooseBill: '#F28A1E',
  gooseEye: '#1D1D22',
  gooseBrow: '#A9A9B6',
  gooseNail: '#7A3A12', // the hard tip of the bill, the nostrils and the line of the mouth
  gooseMouth: '#8E2436',
  gooseTongue: '#F07C86',
  discoBright: '#FFFFFF',
  discoSilver: '#C3CBD6',
  discoDark: '#7F8AA0',
  discoPink: '#FF5FC4',
  discoBlue: '#4FC3FF',
  discoGold: '#FFC94A',
  discoGreen: '#5CF08B',
  // What the ball's tiles see of the street (geometry/mirrorball.js): deeper than the real thing, since a
  // tile next to a white one is what makes it flash.
  discoGrout: '#14161C',
  discoHaze: '#F4EFE4',
  discoRoad: '#59606C',
  discoWallA: '#C98A5E',
  discoWallB: '#5E6E8C',
  discoWallC: '#E3CFA8',
  // The extra life (geometry/halo.js, game/extralife.js): a halo paler than the taxi's yellow so it reads as
  // light over the roof, and the ghost of a wrecked taxi, its body and its rim.
  halo: '#FFE98A',
  soul: '#8FC6F7',
  soulRim: '#FFFFFF',
  sombreroStraw: '#E2B45C',
  sombreroRed: '#D2382B',
  sombreroGreen: '#2F9E5B',
  // The paint exhaust (game/painttrail.js), a new one each shift in this order. Off the taxi's yellow, and off the
  // red a rider's clock runs out in, which the route band has to say over the top of any of them; and no green, which is what a waiting rider wears.
  // No blue either: a shift's worth of it on every street read as a flood off the river.
  trailInks: ['#FF1FA8', '#8A3DFF', '#FF7A1A'],
  // The other two hats. Neither may go near the taxi's yellow or the sombrero's straw, or it reads as roof.
  beanieKnit: '#2C6FC4',
  beanieWool: '#F6F1E6',
  beanieRed: '#D8402F',
  cowboyFelt: '#8B5230',
  cowboyBand: '#33211A',
  // The dog ears: a beagle's, darker than the cowboy's felt. The tongue is the vet clinic's dog's (`dogTongue`).
  slobber: '#BFE3F2',
  slobberGlow: '#5E8FA6',
  pupFur: '#A9632F',
  pupBlaze: '#F7EEDD',
  pupEar: '#6B3A20',
  pupLining: '#E79C8C',
  pupCrease: '#D8466A',
  // The mohawk (geometry/mohawk.js): hot pink, dark at the root and pale at the tip, on a shaved head.
  mohawkScalp: '#3A3442',
  mohawkRoot: '#E3148A',
  mohawkHair: '#FF45AC',
  mohawkTip: '#FFC6E6',
  // The fez (`fezGeometry` in geometry/rooftoys.js): deep red felt, and black silk (geometry/fez.js).
  fezFelt: '#C2202E',
  fezHem: '#8E1522',
  fezTassel: '#221C26',
  partGold: '#E0A93A',
  partFog: '#FFE9A8',
  partTail: '#B3231C',
  // The chameleon paint's stops (`COATS`, geometry/taxiparts.js).
  mysteryGreen: '#2FE04A',
  mysteryTeal: '#12C79A',
  mysteryBlue: '#2B7BFF',
  mysteryPurple: '#8A3DFF',
  mysteryPink: '#FF2F9E',
  taxiSign: '#F2F0E8',
  plateNavy: '#1D3C8F',   // the taxi's license plate, its rim and letters
  // The painted flame on the depot's cutout taxi (city/garage.js): hot-rod sign paint, red to
  // yellow, and deliberately *not* the Loco plume's locoFlame* — that is the player's boost, and
  // the roof is a sign. The core is a lemon rather than `taxiBody` so it does not merge into the
  // board it sits against.
  signFlameOuter: '#E23A22',
  airStream: '#F6FBFF',  // the air behind a rider leaving by the ejector seat
  signFlameMid: '#FF8A1C',
  signFlameCore: '#FFE14D',
  // The ghost outline traced where the taxi is hidden behind a building — see
  // geometry/ghostoutline.js. The body yellow lightened a touch: it has to say "your taxi is
  // here" while sitting on the dark side of a tower, where the body colour itself goes muddy.
  // Deliberately close to `routeLine` — both are the taxi's own yellow speaking from under other
  // geometry — but not the same entry, so the band can be retuned without moving the ghost.
  taxiGhost: '#FFDD55',
  // A waiting passenger is deliberately colourless — before pickup any taxi could take any rider,
  // so a colour there would imply a commitment that doesn't exist yet.
  passenger: '#FFFFFF',

  // A VIP fare's diamond and disc — a fixed purple, never drawn from the urgency scale, so "this
  // one is a VIP" is never confusable with how much time it has left. High-chroma like every other
  // game-entity colour here: it has to read against muted buildings from across the board.
  vip: '#A64DFF',
  // What a VIP says on their way out of a cab that didn't get them there in time — the outburst
  // bubble in geometry/cursebubble.js.
  //
  // **The bubble is filled with the `vip` purple above, not outlined in it.** A white bubble with a
  // purple rim put the identity in a 2px border and the mass in a colour that says nothing: at 57px
  // across, most of what reaches the eye was blank paper, and the thing it had to say — *that was
  // your VIP* — was the thinnest part of it. Filled, the shape itself carries the identity and the
  // glyphs read as white-on-purple, which is also the higher-contrast way round at 7px a mark.
  //
  // So these two are the *other* two colours: the outline that separates a saturated bubble from a
  // pale sky or a dark road, and the grawlix inside it. The text is a whisker off pure white, which
  // belongs to the waiting rider and nothing else (see `passenger`) — at this size the difference is
  // invisible and the rule stays intact.
  // The special riders' glyphs and their discs (geometry/riderglyph.js, game/specialriders.js).
  // Fixed hues outside everything above for the `vip` reason — a special rider has no clock to
  // report — and outside each other, because the shape says *what* and the hue has to say
  // "not an ordinary rider" from across the board: a group's teal or blue, a thrill seeker's hot pink, a
  // celebrity's gold. The gold sits warmer and deeper than the taxi's yellow so the two never
  // read as one thing when the star rides the roof.
  // Heads count along one ramp, green to blue (Tyler, 2026-12-26): a rider alone wears the fresh
  // clock's green (`urgency[4]`, below), two a sea green, three the blue. The step between sits on the
  // green side of halfway: a true teal's disc glowed to the same cyan as `roboGlow`, which is what a
  // rider a robo-taxi has claimed turns.
  specialGroup2: '#1DBE94',
  specialGroup3: '#3D7BFF',
  specialThrill: '#FF3D9A',
  specialCeleb: '#FFB020',
  // The celebrity's photographers (game/paparazzi.js): black cars, the darkest paint on the road
  // but lifted off pure black so the body still shades and the gloss has something to sit on.
  paparazziBody: '#1C1E23',
  // Their camera flashes: the glint's star in a cold white, a flashgun rather than the sun.
  paparazziFlash: '#F2F6FF',
  // The photographer standing out of the roof (geometry/shooter.js): a pale shirt the black car sets off.
  shooterShirt: '#F4EBDD',
  shooterSkin: '#D9986B',
  shooterHair: '#3A2418',
  shooterCamera: '#2A2D34',
  shooterLens: '#5B86B8',
  curseText: '#F6F2FA',
  curseRim: '#241C2E',

  // The package courier — see game/parcels.js.
  //
  // `parcel` is the hue of both of a package's discs (the corner it waits on and the pad it is
  // going to) and of the route band while the taxi is driving at either. Fixed, and outside the
  // urgency scale, on exactly the argument `vip` above is made on: a package carries **no clock**,
  // so painting it green-through-red would be reporting a countdown that does not exist. Cyan
  // because nothing else here is — clear of urgency's red-to-green, the VIP purple, and the
  // taxi/routeLine yellow, all of which can be on the board at the same moment. (The old
  // `destination` teal noted below was the nearest neighbour, and it is free again.)
  parcel: '#22C3D6',
  // The box itself, built to read as 📦: kraft card, a darker lid slab for the top seam, one
  // semi-white tape strip and a white shipping label. Muted browns on purpose — the parcel is *found*
  // by the cyan pad under it, and a box in the pad's own colour would read as part of the marker
  // rather than as cargo sitting on it.
  //
  // The tape is off-white rather than the darker brown it started as: at ~15px a dark strip on dark
  // card is a shadow, and the strip is the single part that says "parcel" rather than "crate". The
  // label is whiter still, being the one bright mark on the box and the last thing to survive as it
  // shrinks into the taxi. Both are kept off pure white — that belongs to the waiting rider
  // (`passenger` above), and nothing else in the game should reach for it.
  parcelBox: '#C69A63',
  parcelLid: '#A87F4C',
  parcelTape: '#DED6C4',
  parcelLabel: '#F2F0E8',

  // The courier's other load: an oversized burger and a soda cup (geometry/food.js). **Two colours,
  // and neither of them is the burger's** — that whole stack is the drive-through's own mesh and
  // arrives already painted out of `bunTop`/`bunBase`/`patty`/`cheese`/`lettuce`/`sesame` above. The
  // city has one burger, tuned once; a second set of slice colours mixed for the same object at half
  // the size is how two things that should match drift apart.
  //
  // The cup: an off-white body under a **red** lid, and the lid is the working half. Paper and bun
  // are near neighbours under this sun, so an off-white cap on an off-white cup was one shade of one
  // colour and the drink did not read at all until the thing capping it was neither. It is a shade
  // off `burgerBand` rather than the same red, so the lid and the pale straw coming out of it stay
  // two objects at 10px.
  //
  // The body is kept off pure white for the reason the parcel's label is: white belongs to the
  // waiting rider, and nothing else in the game should reach for it.
  foodCup: '#EFEBDF',
  foodCupLid: '#B0433B',

  // The donut order's coffee (geometry/donutorder.js): the same off-white cup body as the soda, so
  // the two orders read as one chain of takeaway, under a kraft sleeve and a dark roast lid. The lid
  // does the soda lid's job — the part of the cup that is neither paper nor the thing beside it —
  // and dark rather than red so a coffee is never mistaken for the burger's soda at 10px.
  coffeeSleeve: '#A9773F',
  coffeeLid: '#3B2A22',

  // Urgency, indexed by how much of the clock is left, in quarters. Deliberately not a ramp: a
  // colour that changes imperceptibly tells the player nothing, so it snaps at each quarter lost.
  // 1 and 0 share red — by then there is nothing redder to go to.
  //
  // This is what a fare's diamond and the disc under its rider are painted in, and it is the only
  // thing those markers say. A four-segment bar used to carry it, where the count of lit blocks was
  // the level and the colour merely agreed with the count; a hue on a single crystal says it in a
  // glance rather than in a read.
  urgency: ['#E8433A', '#E8433A', '#E8922E', '#E0D233', '#3ECF5A'],

  // The hourglass's two end plates (geometry/diamond.js). Walnut rather than the honey wood an
  // hourglass usually wears, because honey sits right on top of the urgency orange and the frame
  // would melt into the sand for a quarter of every clock. Dark enough to frame the hue, light
  // enough to stay off the black rim around it.
  hourglassFrame: '#7A5233',

  // **There is no drop-off colour any more.** A `destination` teal (#5FE0D9) lived here, worn by
  // the ring on the tarmac and by the off-screen pointer that stands in for it, on the argument
  // that the marker had no clock of its own and so had to sit outside the urgency scale entirely.
  // (It wore the taxi's yellow before that, and teal-until-tapped before *that*.) Both ends of a
  // trip and the band between them are painted from `urgency` now: the deadline the drive is
  // spending is the rider's, whichever end of the trip you are looking at. See game/urgency.js.

  // The taxi's own yellow, lightened. This used to be `select` as well, worn by a pool on the road
  // marking the taxi as selected; that pool is gone, and what still wears it is the route band on
  // a route with no fare behind it — the recovery re-route. Yellow rather than white because white
  // is the unclaimed-passenger marker.
  routeLine: '#FFE873',
  // The hand-painted route line and its disc with the Drop-off path row on Yellow. Deeper than `routeLine`, which
  // was picked to be added to the road and goes pale laid on it as paint.
  dropLine: '#FFD21F',
  // The torn paper route and its white torn edge (`PAPER` in game/routeline.js).
  paperRoute: '#F5C130',
  paperRouteRim: '#F7F3E8',

  // The crash — see game/blast.js. Three stops of one ramp rather than three separate effects:
  // every fireball puff walks core → flame → smoke over its own life, so the cluster carries the
  // hot centre, the flame front and the smoke tail at the same time. It is drawn unlit, which is
  // why the smoke stop is a lit-looking grey rather than a true black: nothing here picks up the
  // sun, so the colour has to arrive already looking like it did.
  // The ember stop is not decoration, it is what keeps the ramp out of the mud: lerped straight
  // from flame to smoke a puff spends its whole tail somewhere around #9A603D, which is the brick
  // in the building list — a fireball dying the colour of the wall behind it. Going through a deep
  // ember first is both how fire actually dies and a colour that cannot be mistaken for masonry.
  blastCore: '#FFF3C4',
  blastGold: '#FFA828',
  blastFlame: '#FF7A1F',
  blastEmber: '#8C3A12',
  blastSmoke: '#4B4B55',
  // The shockwave on the tarmac. A pale warm yellow rather than white — white on this asphalt
  // reads as a lighting artefact, and the ring belongs to the fireball above it.
  blastRing: '#FFE9A8',
  // The big-air landing's ring (`blast.shock`): the colour of the dust the slam throws up beside
  // it, so it reads as the ground taking the hit rather than as fire. The dust itself is pure white
  // under Lambert and lands a touch below white once lit; the ring is unlit, so it is set there by
  // hand.
  landRing: '#ECEAE4',
  // The light the burning wreck throws on the road round it (the `burn` style's ground glow,
  // game/blast.js). Drawn additively, so this is the colour of the light rather than of a thing: a
  // deep orange, because added to grey asphalt anything paler reads as a spotlight, not as fire.
  blastGlow: '#FF6A1A',
  // The burning wreck's smoke column. Nearly black and a little warm: the fireball's own
  // `blastSmoke` is a lit-looking grey because those puffs are unlit, and these are shaded — sky on
  // top, fire under — so they can start from the colour soot actually is.
  burnSmoke: '#2A2624',
  burnSmokeTop: '#77726D',

  // The tailpipe flame Loco Mode burns for as long as it is held — see game/locoflame.js. Three
  // stops read as one nested cutout: the outer tongue, the gold under it, and the near-white at the
  // pipe itself.
  //
  // Its own three rather than a borrow of the crash's, and the difference is which end is hot. A
  // fireball is a cluster cooling *outward over time*, so `blastCore`→`blastFlame` is a ramp each
  // puff walks; this is a jet, hottest where it leaves the pipe and coolest at the tip, so the ramp
  // is a fact about *position* and all three stops are on screen at once. That also lets the core
  // go whiter than a puff's ever does — a still-burning nozzle against a car, rather than the
  // hottest instant of something that is on its way to smoke.
  //
  // The middle stop is the one that had to be argued with. `taxiBody` is #F5C130 — hue 44°, 80%
  // saturated — and the first gold here came out at 42° and 82%, which is the taxi's own paint
  // burning two units behind the taxi's own paint: it read as a lit panel rather than as fire.
  // Pulling it to 35° puts it in the fireball's neighbourhood (`blastGold` is 36°) and nine degrees
  // clear of the car. The core is at 46° and looks nothing like either, because at 15% saturation
  // it is white with a warm cast rather than a yellow.
  locoFlameOuter: '#FF5D18',
  locoFlameMid: '#FF9E12',
  locoFlameCore: '#FFF6D8',
  // The drift kick's double-barrelled plume (game/locoflame.js `surge`): the same three tongues in
  // violet, so the combo reads as a different fire from the ordinary Loco one at a glance. Same
  // ramp shape — saturated outside, pale at the pipe — so it still reads as a flame and not a light.
  locoFlameDriftOuter: '#9B3DFF',
  locoFlameDriftMid: '#C77DFF',
  locoFlameDriftCore: '#F3E6FF',
  // ...and up a drift chain (DRIFT_CHAIN in sim/traffic.js), cooling as it climbs: blue at the
  // second kick, teal at the third. Same ramp shape again.
  locoFlameChain2Outer: '#2F6BFF',
  locoFlameChain2Mid: '#6FA0FF',
  locoFlameChain2Core: '#E3EEFF',
  locoFlameChain3Outer: '#00BFA6',
  locoFlameChain3Mid: '#4DE8D0',
  locoFlameChain3Core: '#E0FFF9',

  // Sparks off the underside of the taxi as it lands a jump — see game/sparks.js. Two stops, one
  // per end of a shower rather than a ramp each spark walks: a spark is on screen for half a second
  // and fading the whole time, so what a spread across the *shower* buys is metal at several
  // temperatures at once, which is what a real one looks like.
  //
  // Hues below are as `getHSL` reads them, which is the working space (linear-sRGB) and not what a
  // colour picker shows. The hot end sits on `locoFlameCore`'s own hue (45°) four points lighter at
  // l 0.88 — white with a warm cast rather than a yellow, which is what struck metal is and what
  // survives being drawn additive on top of itself where two sparks cross. The tail is 19°, a
  // degree off `locoFlameMid`, and that closeness is deliberate: the tailpipe is often burning two
  // units away from this, and two warm effects a few degrees apart read as one car doing one thing.
  // What it must clear is `taxiBody` at 34°, so a shower under the car never reads as the car's own
  // paint coming off.
  sparkHot: '#FFF8E2',
  sparkTail: '#FF9A22',
  // The comic starburst a bump pops at the point of contact — see game/impact.js. A warm yellow
  // body round a near-white core, the "POW" of a cartoon rather than anything physical, so it is
  // kept off both spark stops above: a burst the same hue as the sparks under it reads as more
  // sparks. The rim is a dark warm brown, the one thing that holds its edge against pale asphalt.
  impactBody: '#FFD23F',
  impactCore: '#FFFBEA',
  impactRim: '#6B2E12',
  // The collar of smoke thrown out around a wreck — the construction zone's dust, tinted. It is
  // set against the **road**, not against `blastSmoke` beside it, and that is the whole of why it
  // is this light. The fireball is unlit, so its smoke stop can be a dark #4B4B55 and still read;
  // this pool is Lambert (game/dust.js), it is lying on `asphalt` #636972, and the first attempt
  // at #6E6259 — a sensible smoke grey by eye — came out at the same value as the tarmac under it
  // and vanished for the whole of the fire, leaving smoke that only appeared once the flame had
  // gone. Roughly 1.8× the road's value is what it takes to be seen against it. Warm and well
  // short of the dust's pure white: white here is a dust cloud, and this is what is burning.
  wreckSmoke: '#C9C2BB',
  // The depot at work, behind a door left a fifth open — game/repairfx.js. The arc is a welder's
  // blue-white rather than the sparks' warm white: the flash is the one thing in the shot that has
  // to read as *electric* rather than as fire, and a warm glow under a yellow building reads as the
  // building's own paint lit up. The grit is the collar's warm grey a step darker, because it comes
  // out onto the pale forecourt asphalt low and thin rather than as a wall of smoke.
  weldFlash: '#BCD6FF',
  // The glint off the taxi's front-right fender as it leaves the garage — game/glint.js. Warm
  // rather than pure white: it is the sun off yellow paint, and a cold white star on a yellow car
  // reads as a UI sticker rather than as light.
  glint: '#FFF4D6',
  repairDust: '#B3ACA4',
  // The damaged taxi's bonnet smoke — game/taxidamage.js — walked from the first stop to the second
  // as the last third of its hit points goes. Both are set against the **road**, because that is
  // what a puff over a moving car is seen against from this camera: the first cut ran to #45403D,
  // "burning oil", and on dark asphalt that is no smoke at all — the red tier's billows and the
  // critical plume were both drawn and neither could be found in a screenshot. So the dark end is a
  // grey that still clears the asphalt by a clear step in lightness, and "worse" reads as denser and
  // faster rather than as blacker.
  damageSmokeLight: '#F4F1ED',
  // The taxi's paint as it takes damage (game/taxidamage.js): a multiply on the body, eased in off
  // the first hit, so a yellow car goes mustard and then brown-yellow as its HP runs down. Warm
  // rather than grey because a grey multiply on #F5C130 reads as the car being in shadow.
  taxiGrime: '#7A6450',
  // The paint chipped to the metal (geometry/taxiscratches.js, the default since 2026-10-21).
  taxiBareMetal: '#C9CED4',
  // The same up close, on the garage's lift (garage/scrapes.js): darker than the paint, with a darker edge.
  scrapeSteel: '#8A939E',
  scrapeEdge: '#3A2A1C',
  // The flash on the body when a hit lands — an emissive, added on top of the paint for a fifth of a
  // second. Red because it is the one moment the car may say "hurt" in a hue: the white lift
  // (`setHighlight`, geometry/taxi.js) already means "accepted".
  taxiHitFlash: '#FF3A26',
  damageSmokeDark: '#A8A19B',

  // What a wreck's paint is pulled toward as it scorches — see SCORCH_MIX in game/wreckage.js. Only
  // a fifth of the way, and behind a plain multiply that does most of the darkening, because the
  // whole reason the two cars are left lying on the road is so the player can see *what they hit*:
  // a lerp far enough to read as charred takes the hue with it and both wrecks come out the same
  // dark grey. Warm rather than neutral — this is soot over paint, and the pull is doing the last
  // fifth of the work on top of a multiply that has already taken a third of the value off.
  wreckChar: '#3A322C',

  lightRed: '#E24B3C',
  // The blue half of a police light bar, paired with `lightRed` above. Brighter and bluer than
  // `policeBody` on purpose: the bar has to read as a lamp against the car carrying it, not as more
  // bodywork. `game/sirenglow.js` washes both over the frame edge while the cruiser is off-screen,
  // so the same two colours have to be nameable from more than one place.
  sirenBlue: '#4D9BFF',
  // The box a cop car's bar is bolted into — what stays on the roof once the lamps go off, so a
  // stood-down cop still reads as police. See sirenBaseGeometry() in geometry/lights.js.
  sirenHousing: '#23262D',
  // The bar's two lenses while it is *off*: red one side, blue the other, painted rather than lit.
  // Deep enough that a lit lamp is plainly a change of state and not the same colour a bit brighter,
  // saturated enough that a parked cop's roof still says red-and-blue at 4px a lens.
  sirenRedOff: '#8E2A22',
  sirenBlueOff: '#23489A',
  // The 🚨 in the HUD while the police are after the taxi (game/chasesiren.js): a red lens on a
  // steel base with a pale lamp turning inside it, and the rays the emoji draws either side of it.
  // The lens is `lightRed` rather than a red of its own — it is the same lamp the cruiser's bar
  // carries, pulled out of the city and made big enough to read.
  chaseSirenBase: '#5B6470',
  chaseSirenLip: '#C9D0D8',
  // The one on the taxi's roof (geometry/roofsiren.js), in the colors of its picture on the button and the card.
  roofSirenFoot: '#23262F',
  roofSirenCollar: '#F4F6FB',
  roofSirenLens: '#C4231A',
  chaseSirenLamp: '#FFF4D6',
  chaseSirenRay: '#FFD25A',
  lightYellow: '#F0B23A',
  lightGreen: '#4FBF63',
  // An ambient car's turn signal — deliberately more orange than lightYellow above so a blinking
  // indicator doesn't read as a stop-bar amber lifted onto a car.
  turnSignal: '#FF8A1E',
  // Headlights, and the beam each one throws — Rain Mode only (`?rain`). A warm white rather than a
  // pure one: under the overcast grade a pure white lamp reads as a hole in the frame. The lens is
  // a deeper amber than the beam because it draws unlit and then blooms, and both push it toward
  // white: at '#FFF1CF', and even at the beam's own '#FFE2A6', it rendered as plain white next to a
  // warm beam. This value lands on screen at roughly the beam's colour.
  headlight: '#FFD98C',
  headlightBeam: '#FFE2A6',
  // Street lamps (game/citylights.js): the post, and the sodium-ish glow of the head and its pool.
  // The post was #2E3238 and read as a black stroke against the asphalt (#636972); a galvanised
  // grey a step above the road keeps it a thin dark line once its shaded faces are lit.
  lampPost: '#7A818A',
  lampHead: '#FFD38A',
  lampPool: '#FFB85C',
  // Lit windows, drawn from at random: mostly warm rooms, a few cool screens.
  litWarm: '#FFC56E',
  litPale: '#FFE4AE',
  litCool: '#A9D2FF',
  lightOff: '#333940',
  pole: '#4C5158',

  trunk: '#6B4E35',
  foliage: '#4F8F4A',
  // Autumn (`autumnBase` in city/props.js): the colours a broadleaf turns. Still spread across
  // value as well as hue so a park reads as several trees rather than one tree in four tints — gold
  // above the green's luma 116, rust under it, orange between — but held to a narrow band. The
  // first set ran luma 88 to 163 and saturation up to 0.68 with a red at hue 6°, and the red trees
  // read as stop signs against the rest of the city: "the red is too extreme". These sit at luma
  // 96 / 121 / 148, saturation 0.50-0.55, hue 15-40°, so the whole season is one warm family and
  // the darkest of it is a rust rather than a red.
  foliageGold: '#BE9137',
  foliageOrange: '#B26A34',
  foliageRed: '#994D33',
  // The first autumn, behind `?foliage=classic`.
  foliageGoldClassic: '#D4A12A',
  foliageOrangeClassic: '#CC6A27',
  foliageRedClassic: '#A9382C',

  // The duck pond — see city/pond.js. The only water in the game, so these three have nothing to
  // agree with and two things to stay clear of.
  //
  // **Value, not hue, is what separates water from lawn.** The first pass at this was a handsome
  // #5E88B4, and it is luma 130 against the park's 140 — the same trap `birdBody` documents one
  // entry up, and worse here because the pond is a 45-pixel *area* rather than a moving speck. A
  // pond has to read as a hole in the green from across the map, which means going properly dark:
  // `pondWater` is luma 101 and `pondShallow` 84, both a long way under the grass they sit in.
  //
  // Two of them because the water is drawn as a fan with a centre vertex (see `pondParts`), and
  // what that buys is depth for the price of a vertex colour: the open middle catches the sky and
  // the shallows round the rim go dark under the bank. One flat blue read as a painted disc.
  //
  // Hue is the same 216° in both, which is the free window between the courier cyan at 192° and the
  // VIP purple at 260° — 24° clear of the nearer one, on the same clearance rule the blooms and the
  // roadworks orange are held to, and `tools/probe.mjs` asserts it beside them. Saturation stays
  // under the blooms' own ceiling for the same reason: nothing in a park may read as a thing the
  // player has to act on.
  pondWater: '#456A8E',
  pondShallow: '#3A5876',
  // The shore. Damp earth rather than stone — a municipal pond is a hole in a lawn with a mown
  // edge, not a fountain basin. It sits at 34°, which is the taxi's own hue, and is kept apart from
  // it exactly the way `spoil` (31°) is: at 0.28 saturation against the taxi's 0.80 it is a brown,
  // and a brown ring 0.4 units wide is not a car. Darker than both the grass it interrupts (128
  // against 140) and the `sidewalk` a park's walk is paved in (156), so the pond has an edge
  // against everything it touches.
  pondBank: '#8C7F6B',
  // The north park (city/northpark.js): gravel paths and a grey stone wall along the ring road.
  parkPath: '#BDB29A',
  parkWall: '#8E877C',
  parkWallCap: '#A39C90',
  // The pylons shutting its drive: a school-bus yellow, held off the taxi's 34° at ~46° and darker
  // than a highlighter, so a row of them reads as posts and not as six tiny cabs. The band is the
  // dark of a bollard's reflector collar.
  parkPylon: '#E2B72A',
  parkPylonBand: '#2B2D30',

  // The basketball court — see city/blacktop.js. A sports court has to read as *paved* inside a
  // lawn, which is a value break before it is a hue: the blacktop at luma ~80 is a dark slab against
  // the park's 140, the same way the pond is a hole. The playing surface inside the lines is a brick
  // red rather than the textbook green or blue, because green vanishes into the lawn and blue is
  // what this game paints water — and it stays well under the saturation of anything the player is
  // meant to tap. The keys go a step lighter so the two ends read as ends from across the map.
  courtTop: '#4A4F57',
  courtPaint: '#93594A',
  courtKey: '#B0735A',
  courtLine: '#E6E1D5',
  // The hoops: a dark steel pole, a white board, an orange rim, a white net.
  hoopPole: '#3B444F',
  backboard: '#EDEDEA',
  backboardMark: '#B8473A',
  rim: '#D5642A',
  net: '#DCDCBC',
  // The players and their ball (game/hoopers.js). Muted jerseys for the fare-marker reason: a
  // saturated figure on a kerb is the description of a rider. One light, one dark, so the two are
  // told apart at 24px.
  hooperA: '#E4E0D6',
  hooperB: '#A84A3E',
  hooperShorts: '#33363F',
  basketball: '#D06A2C',
  // The boom box by the court (game/boombox.js): an eighties silver body with black speakers. A
  // dark body was tried first and vanished — the box sits in the court's shadow as often as not,
  // and charcoal in shade on a lawn at play zoom is a speck. The tape window is the one warm accent.
  // The notes it puts out are unlit orange, two shades of it (Tyler's call, over a first cut in
  // cream and sky blue), which reads against the lawn, the blacktop and the night alike.
  boomboxBody: '#BCC0C6',
  boomboxTrim: '#2C2F36',
  boomboxCone: '#17191D',
  boomboxCap: '#8E939B',
  boomboxTape: '#D9A441',
  // The post box and the hot dog cart on the kerb (geometry/streetprops.js, game/streetprops.js).
  // The box is the US mail's blue, a shade lighter than the real one so it does not go black in a
  // tower's shadow at play zoom; the umbrella is the red and yellow every cart in the world has.
  mailboxBlue: '#2A5DB8',
  mailboxTrim: '#1B2E5C',
  mailboxSlot: '#0E1424',
  mailboxLabel: '#EEF1F6',
  envelope: '#F4EFE2',
  cartSteel: '#C9CDD3',
  cartSteelDark: '#8D939B',
  cartBand: '#D8432F',
  cartTrim: '#3A3D44',
  cartTyre: '#1D1F24',
  umbrellaA: '#E23A2C',
  umbrellaB: '#FFB81C',
  ketchup: '#C8281E',
  mustard: '#F2C21B',
  bun: '#D9A35E',
  sausage: '#A9452C',
  musicNoteA: '#FF8F2E',
  musicNoteB: '#FFB45E',
  // The bag piles on the kerb and the garbage truck that clears them (geometry/garbage.js,
  // game/garbage.js). The bags are a blue-black rather than black, so a pile in a tower's shadow
  // still has a shape, with a white streak of sheen across each one so it reads as plastic. The
  // truck is a municipal green body behind a white cab, with an amber beacon that is dark while it
  // drives and flashes `garbageBeaconLit` while it collects.
  trashBag: '#272B33',
  trashBagSheen: '#5A6474',
  garbageBeacon: '#8A6A1E',
  garbageBeaconLit: '#FFC21A',
  garbageBody: '#46A05A',
  // Its ghost outline: same hue and saturation, lightness 0.45 to 0.72 (the carBodyGhost rule).
  garbageGhost: '#9CD4A8',
  garbageHopper: '#2D6A3A',
  garbageCab: '#EEEDE6',
  garbageStripe: '#F3EFE6',
  garbageMouth: '#121417',
  garbageMetal: '#AEB4BC',
  // The parked flatbed with its bed tilted down (geometry/ramptruck.js): the cab's paint, kept to one
  // colour so the two in a city are known on sight, and its steel bed.
  // Bluer than it looks: the sun is warm enough that a neutral grey came out khaki on a matte plate.
  rampTruck: '#E2553A',
  rampBed: '#AEB9DA',
  rampBedTread: '#8A96B5',
  rampBedRail: '#8792B0',
  // The exhaust stack on the cab roof: a cool blue-grey steel, flat-shaded.
  garbageStack: '#929FB5',
  // The diesel puff out of that stack (game/garbage.js), through the Lambert dust pool. Sooty and a
  // touch warm. Unlike `wreckSmoke` it does not have to beat the tarmac: it leaves a mouth three
  // units up, so it is seen against the truck's own green body, a roof or the road, and on every one
  // of those it reads as a dark puff, which is the whole point of a diesel.
  dieselSmoke: '#4E4A46',
  // The car wash (city/carwash.js): a white shed with a bright blue fascia and soap bubbles on it,
  // a pale concrete lot so it reads as a different paved thing from the road, and brushes in the
  // two colours every wash in the world uses.
  carWashBlue: '#F0EACC',
  carWashWall: '#A7A4A0',
  carWashTrim: '#72757E',
  // The vacuum bays' parking lines (the workshop bench, 2026-11-28; were the white lane paint).
  carWashBayLine: '#F2C230',
  carWashBubble: '#F4FAFF',
  carWashLot: '#68727D',
  carWashFloor: '#A8A194',
  carWashRail: '#F2C230',
  carWashVacuum: '#A3A3A3',
  carWashBrushA: '#3FA3F0',
  carWashBrushB: '#F065B4',
  carWashBrushCore: '#2A2D33',
  carWashGlow: '#E9F6FF',
  carWashSignBlue: '#2F86E0',
  carWashSignCar: '#5CBBF5',
  carWashSignText: '#FFF1CC',
  carWashSignEye: '#14161A',
  carWashSignWhite: '#FFFFFF',
  carWashSignWood: '#EE8F2B',
  carWashSignBristle: '#F7D24F',
  carWashNeon: '#FF2D9B',
  // The gas station (city/gasstation.js), the roadside block's other business: a green canopy
  // with a yellow stripe — green rather than red so the red tube man in front of it still reads —
  // a cream brick store, white pumps, and the bright underside every forecourt canopy has at night.
  // Red since 2026-11-29 (Tyler: "swap teal for a red"; was #2EACEA). Toned down 2026-12-04 from
  // #D9342B (HSL 3/70/51), which read as neon at play zoom (Tyler), to 5/53/48: same hue, less chroma.
  gasGreen: '#BC4639',
  gasStripe: '#F5C531',
  gasWhite: '#F1F0EA',
  gasStoreWall: '#D8C7A6',
  gasTrim: '#637692',
  gasLot: '#636363',
  gasIsland: '#C9C6BE',
  gasPumpScreen: '#22262C',
  gasBollard: '#FFDF3D',
  gasGlow: '#FFD561',
  // The store's parking lines.
  gasParkingLine: '#FFDF3D',
  // The pumps' lit screens: a yellow-green, so they read apart from the amber store windows.
  gasPumpGlow: '#DDF07F',
  // The unit on the store roof: its own entry so it can be recoloured apart from the roof (`gasTrim`).
  // Kept a different hex from `gasTrim` on purpose: the bench's colour swatch groups surfaces by exact
  // hex, so an identical value made the unit and the roof one group.
  gasRoofUnit: '#666E7A',
  // The price board's neon: the vet clinic's OPEN-sign red, on a dark board.
  gasNeon: '#FF3348',
  // The movie theater (city/movietheater.js), workshop-only for now: a deep teal brick fly tower over a
  // cream lobby, a red marquee and carpet, a bulb-ringed sign, and posters either side of the doors.
  cinemaWall: '#2F6270',         // deep teal: the complement of the red marquee and carpet
  cinemaLobby: '#E8D9BC',
  cinemaTrim: '#2B2630',
  cinemaRoofUnit: '#6C8A93',   // the plant room on the roof: pale enough to read against the dark coping
  cinemaMarquee: '#D63A3A',
  cinemaCarpet: '#B01E2B',
  cinemaGold: '#F2C14E',
  cinemaPosterA: '#3FA3F0',
  cinemaPosterB: '#F08A3F',
  cinemaPosterC: '#8DD36B',
  cinemaGlow: '#FFE9B0',
  // The vet clinic (city/vetclinic.js): a golden cartoon dog's head on a pole over an ordinary shop,
  // with brown ears, a cream muzzle, a pink tongue, and a collar in the OPEN sign's neon blue. The
  // blue is deeper than `depotNeon` so the two signs don't read as one chain's; the red is the
  // sign's one stroke of warm colour, and at 8px it is too small to be read as a fare's clock.
  dogFur: '#E0A24E',
  dogMuzzle: '#F6E2BF',
  dogEar: '#8B4F26',
  dogNose: '#1E1A1C',
  dogEye: '#FFFFFF',
  dogMouth: '#5A1E24',
  dogTongue: '#FF6F8E',
  dogCollar: '#2F7BFF',
  dogTag: '#F2C14E',
  vetNeonBlue: '#3D8BFF',
  vetNeonRed: '#FF3348',
  // The donut shop (city/donutshop.js): a cake donut, the paler band round its middle where it
  // floated in the fryer, strawberry frosting, and sprinkles in five colours. The frosting is a
  // pink well off the dog's tongue (`dogTongue`) so a seed that puts the two shops near each other
  // does not paint them as one chain's.
  donutCake: '#C2803F',
  donutBand: '#E8C38A',
  donutFrosting: '#FF74B4',
  donutSprinkleA: '#FFF6E0',
  donutSprinkleB: '#FFD23F',
  donutSprinkleC: '#3DB2FF',
  donutSprinkleD: '#5FD068',
  donutSprinkleE: '#FF6A3D',
  // Its bubble-letter DONUTS sign, lit white. And the glass front door: a brushed aluminium frame,
  // glass a shade lighter and bluer than `shopfront` so it reads as glass and not as the dark `door`
  // it covers, and a pale steel push bar across it.
  donutSignText: '#FFFFFF',
  donutDoorFrame: '#B9BEC4',
  donutDoorGlass: '#6F94AA',
  donutPushBar: '#E8EAEC',
  // The rooftop billboards (city/billboard.js; the posters' own colours are in city/billboardart.js,
  // which paints them). The steel is painted a dark bottle green, as hoarding structures often are:
  // galvanised grey was `rooftop` to within 3 in every channel and the frame vanished into the roof
  // (Tyler, 2026-11-04). Paper is the headless stand-in for the art.
  billboardPaper: '#F2EDE2',
  billboardBack: '#22302B',
  billboardSteel: '#2E4038',
  billboardWalk: '#3A4C44',
  billboardLamp: '#FFF2CC',
  // The lamps' beams, additive: warm, and dim, because they add to whatever is behind them.
  billboardBeam: '#4A3D24',
  // The robo-taxi company's board (city/roboboard.js): dark, so its cyan edge reads as lit at noon,
  // teal behind the car, and the light the tubes throw on the roof, additive.
  boardNight: '#0B1526',
  boardField: '#14566E',
  boardSpill: '#154452',
  // The action movie's board (city/movieboard.js): the same scheme in red, the blast from its smoky rim
  // in to its core, and the hero dark against it.
  movieNight: '#1C0610',
  movieField: '#A3121A',
  movieNeon: '#FF7A1E',
  movieSpill: '#6A2A06',
  movieTitle: '#FFF3D6',
  movieLine: '#FFB43A',
  movieBlastRim: '#8E1F12',
  movieBlastRed: '#FF5A14',
  movieBlastOrange: '#FFA51E',
  movieBlastCore: '#FFE97A',
  heroCoat: '#2B2531',
  heroDark: '#17141C',
  heroSkin: '#E3A46F',
  heroShirt: '#F3EEE4',
  heroHair: '#5A3218',
  heroMouth: '#7A3B2A',
  // The graffiti (city/graffiti.js): spray-can colours a notch off full saturation, so a piece
  // reads as paint on a wall in the city's own toy palette rather than as a sticker on it. Each
  // fill has a deep partner for the lower half of its letters. No white: the light outline is a
  // warm cream, and nothing is drawn as a highlight (no gloss, Tyler).
  graffitiInk: '#1F2229',
  graffitiCream: '#EDE4CF',
  graffitiPink: '#E2679A',
  graffitiPinkDeep: '#B2457A',
  graffitiTeal: '#2DB0A2',
  graffitiTealDeep: '#1C7F78',
  graffitiOrange: '#EE8A3C',
  graffitiOrangeDeep: '#C25E28',
  graffitiPurple: '#7C5EC8',
  graffitiPurpleDeep: '#55409C',
  graffitiYellow: '#F0C04C',
  graffitiBlue: '#3D80D6',
  // The tube man at the car wash (game/tubeman.js), off the photo Tyler sent: a fire-engine
  // red tube, a shock of yellow streamers for hair and the same yellow on the cuffs, a white
  // cartoon face, and a dark blower box under him.
  tubeManBody: '#E3342B',
  tubeManHair: '#FFD43B',
  tubeManFace: '#FFFFFF',
  tubeManPupil: '#1B1B1F',
  tubeManBlower: '#3B3F47',
  tubeManGrille: '#8E939B',

  // The skatepark — see city/skatepark.js. Poured concrete rather than blacktop, so it reads as a
  // *different* paved thing from the court across the park: pale (luma ~170) where the court is
  // dark, which holds against the lawn's 140 from the other side. The ramps are a shade lighter
  // than the floor so their curved faces separate from it under a flat sun, and the funbox and the
  // rail carry the only colour — a painted yellow, kept muted for the fare-marker reason.
  skateFloor: '#B4B0A6',
  skateRamp: '#C6C1B5',
  skateRampSide: '#9E998F',
  skateCoping: '#7F868E',
  skatePaint: '#C9A23E',
  // The skaters and their boards (game/skaters.js). One light top and one dark, like the hoopers.
  skaterA: '#5E7A8C',
  skaterB: '#D8D2C4',
  skaterPants: '#3A3832',
  // The rest of the crew (`?skaters=classic` is one rider in A or B): a rust tee, denim and two
  // more decks, so three riders on one ramp read as three people and not one person thrice.
  skaterC: '#B5553F',
  skaterPantsB: '#4F5F70',
  skateDeck: '#A4573C',
  skateDeckB: '#34404A',
  skateDeckC: '#C99A3A',
  skateTruck: '#9AA0A6',
  skateWheel: '#E5DFCF',

  // --- The river ------------------------------------------------------------
  //
  // Same 216° family as the pond, and deliberately so: this game has exactly one idea of what
  // water looks like and a second one would read as a different substance. What differs is scale.
  // A pond is a 45-pixel hole in a lawn; the river is a 90-unit band across the whole map with
  // roads either side of it, so the two colours it has to hold against are `asphalt` (luma 105)
  // and the pale `sidewalk` — not grass.
  //
  // **That inverts the pond's rule.** The pond goes dark because it must read as a hole in
  // something bright; the river sits in something already dark, so going darker still would make
  // the map's biggest feature its least visible one. `riverWater` is luma 112 against asphalt's
  // 104 — a shade *lighter* than the road, which is what a sky-lit surface actually is, and enough
  // separation to read from across the city without the band shouting.
  //
  // Two of them for the pond's reason: the channel is drawn with its open middle catching the sky
  // and its edges going dark under the walls, which is depth for the price of a vertex colour.
  riverWater: '#4E7699',
  riverDeep: '#3C5C7B',
  // What the water is seen *through* to (city/riverwater.js): silt and rubble at the foot of the
  // walls. Never drawn as a surface — it only ever arrives through a few units of water, which
  // takes most of the red out of it, so it is chosen warm and olive to land green-brown rather
  // than as a second blue.
  riverBed: '#6B6648',
  // The channel wall, and the parapet standing on the kerb line above it. Engineering concrete
  // rather than the `kerb` a block is edged in: a river wall is a poured retaining structure and a
  // kerb is a laid stone, and at 0.75 units tall the parapet is the one piece of street furniture
  // in this city big enough for that distinction to show. At luma 139 it is a shade off the `kerb`
  // it stands on (136) and a long way under `concrete` (178), so a sunlit parapet cannot be
  // mistaken for the pale façade of a building behind it.
  riverWall: '#8D8B84',
  // The sandbar in the middle of the river and what stands on the two banks (city/sandbar.js). Dry sand
  // well under the pavement's own cream, so the beach is not one more sidewalk; wet sand a step darker.
  sandbarDry: '#D9C08A',
  sandbarWet: '#A8925F',
  sandbarGrass: '#7D9F55',
  sandbarTrees: ['#4F8F4A', '#3F7F52', '#6E9A56'],
  // The café umbrellas on the riverwalk, brighter than the square's green one: they stand alone on pale paving.
  riverwalkRed: '#D9534F',
  riverwalkYellow: '#E9B23C',
  riverwalkBlue: '#3F8FA8',
  // The iron grates its street trees grow through.
  treeGrate: '#4A4E52',
  // The ledge along the foot of the river's walls: silt and gravel, paler than `riverBed`, so the shallows
  // come up green against the deep channel. And the foam where the water laps.
  riverShelf: '#A8A078',
  riverFoam: '#E6EEEA',
  riverDock: '#8A6A45',
  // The tide mark the wall is mixed toward at the waterline (city/grime.js): wet concrete with silt
  // and algae in it, so dark and a little green-brown rather than a darker grey, which read as a
  // shadow line instead of weathering.
  riverGrime: '#3F4234',
  // The bridge deck. Asphalt, because it is road, and near enough the `asphalt` slab it continues
  // to be the same material — a shade darker, which is what a span in the shadow of its own
  // parapets is, and no more than that. The first cut went to luma 92 against the road's 104 and
  // came out looking like a hole in the map rather than a crossing over one; the deck sits inside
  // a two-unit-deep channel, so ambient occlusion is already taking a bite out of it before any
  // colour choice does.
  //
  // Light pavement grey since the roads went dark (`?roads=classic` keeps #5E656E): every crossing,
  // fixed or lifting, now reads as one material that is plainly *not* the street, so the river row
  // breaks the run of tarmac instead of continuing it.
  bridgeDeck: '#A9A9A5',
  // Its edge beam and parapet: the same poured concrete as the river wall, lightened, so the deck
  // is outlined against both the water under it and the road either end of it. It is doing the
  // work the kerb does on an ordinary block — telling you where the road stops — against a drop
  // rather than a step, so it is pushed further from the surface it edges: luma 170 against the
  // deck's 108, where a block's kerb is only 32 clear of its pavement.
  // Lifted from #AFACA4 (`?roads=classic`) when the decks went light, so it still outlines them.
  bridgeTrim: '#C9C6BD',
  // The **underside**, and it is a much bigger decision than a soffit sounds like — because when the
  // drawbridge stands up, the underside is the whole of what the camera sees. Raised to 70 degrees
  // the leaf turns its belly through the view axis, so a soffit in `bridgeTrim`'s pale concrete
  // presented a blank panel the size of a block, at the same value as the buildings behind it: the
  // one moment in the game with a bridge standing on end read as a flat card lying on the skyline.
  //
  // At luma 74 it is the darkest surface in the city bar the trench a roadworks zone digs, which is
  // right twice over — a soffit is the one face of a bridge the sun never reaches, and a raised leaf
  // has to be legible from across the map as a *thing that has moved*.
  bridgeSoffit: '#4A4844',
  // The **lifting** span's running surface, and it is the one deck that is not asphalt.
  //
  // A bascule leaf is a steel grid — the road stops being road where the machinery starts, and that
  // is worth saying in colour because it is the one thing the player has to recognise from across
  // the map *before* it moves. In `bridgeDeck` it was a stripe of street lying over the water like
  // the other three, and the only tell that this one was different was a counterweight house the
  // size of a bus shelter.
  //
  // Cool where the asphalt is warm-grey, and light where the asphalt is dark: luma 136 against
  // `bridgeDeck`'s 100 and the road's own 104, which reads as galvanised plate under this sun
  // without going pale enough to be mistaken for the concrete trim it is bolted to at 172.
  // Under the dark roads it wears the same light deck as the fixed spans (`?roads=classic`: #87888C);
  // the counterweight houses and the gate still say which one lifts.
  drawbridgeDeck: '#A9A9A5',
  // The **lifting** span's underside, which is what the far leaf turns to the camera when it stands
  // up. It was `bridgeSoffit`'s luma 74 for legibility, and raised it read as a black slab — a
  // missing face rather than a moving bridge (Tyler, 2026-10-26: "the black looks like a rendering
  // bug"). Poured concrete instead, at luma ~150: under the deck's 169 so the belly still reads as
  // the shaded side, and well under `bridgeTrim`'s 198 so the edge beams keep outlining it — the
  // pale-trim belly that read as a flat card on the skyline was that 198 with no outline at all.
  // The fixed spans and the water's soffit reflection keep `bridgeSoffit`.
  drawbridgeSoffit: '#9A968D',
  // The line down the middle where the two leaves of the split drawbridge meet: the last sliver of
  // each nose beam (geometry/bridge.js), so the break reads as a crack raised or lowered.
  drawbridgeSeam: '#151618',
  // The hazard plate on each leaf's nose either side of that seam (geometry/bridge.js). Not pure black,
  // which goes to a hole on the shaded side, and a warm sign yellow rather than `gasStripe`'s so the
  // band reads as a warning and not as the gas station's livery.
  hazardDark: '#222327',
  hazardYellow: '#F2BE1C',
  // Where a deck meets the road (`abutmentParts`, geometry/bridge.js): a steel expansion joint at
  // the bank line and a pale concrete approach slab on the road side of it, so the change from
  // tarmac to deck is a seam you can see rather than two surfaces butting.
  bridgeJoint: '#3A3D42',
  // A mended cut in a lane (city/asphaltpatch.js): newer tarmac a step darker than the road, and the
  // crack seal poured round its edge. Tyler's reference photo puts the contrast in the seal, not the
  // patch: a tar line far darker than anything else on the street round a fill barely off the road.
  asphaltPatch: '#4C5055',
  asphaltSeal: '#050506',
  bridgeApproach: '#C4C0B6',
  // The steel finger joint that replaced them (2026-11-25, Tyler: "a little transition ... a shiny
  // dark metal"): steel plates on the gloss material, the slots between the fingers near black.
  // The plates first went down at #2C3035 and vanished at whichever end was in sun: lit dark steel
  // lands on the lit asphalt's own value, so only the end in shadow showed (Tyler: "why is one side
  // so much darker"). Mid steel keeps the plates lighter than the road in sun and shade alike, and
  // the near-black slots carry the dark.
  bridgeSteel: '#6E747C',
  bridgeSteelSlot: '#121417',

  // --- Boats ----------------------------------------------------------------
  //
  // A boat is about twenty pixels long at play zoom on a band of dark water, so what has to carry
  // is **value against the river**, not hue. `riverWater` renders around luma 112 and `riverDeep`
  // 87, so the barge's hull goes dark and its deck and load go pale, and the sailboat is white from
  // the waterline up: either way a boat reads as a value step against the water under it.
  //
  // Neither is allowed near the warm end. The taxi owns 34 degrees, the urgency ramp owns
  // everything from 1 to 126 and the roadworks orange sits at 6 — a working boat in red or orange
  // is a thing the player would look at twice on a board where warm means "act on this".
  // The trash barge (geometry/boat.js). Rust is a warm hue, so it is spent the only way this board
  // allows a warm one: at low saturation and low value, where it reads as dirty steel rather than
  // as an orange. The hull stays dark against the water (luma ~70 against the river's 87-112) and
  // the heap is where the variety lives — black bags, a muted green one held at 145 degrees (the
  // urgency ramp ends at 126), grey cardboard, a blue drum, a few white scraps that catch the sun.
  trashHull: '#4F4843',
  trashGrime: '#3E3B37',
  // The mound the rubbish sits in, lighter than the bags so they read as bags against it.
  trashHeap: '#6B655C',
  trashTyre: '#26272A',
  trashBag: '#2B2E33',
  trashBagGreen: '#4C6B55',
  trashBox: '#8E8576',
  trashJunk: '#6E7378',
  trashBarrel: '#3B5F8C',
  trashWhite: '#C9CCC8',
  // The wheelhouse is hunter green, flat and weathered — "ocean rusty and grimy" (Tyler, 2026-10-08,
  // replacing the working-boat red of 2026-10-07). Hunter green proper is #355E3B; this is a step
  // lighter because the hull's flat material lands it at about half value in the river's shade,
  // and at #355E3B the roof read black. The rust and grime are pieces over it, not a tint on it.
  trashHouse: '#43754A',
  // Rust bleeding from the window frames, and the scum line round the foot of the house.
  trashRust: '#7A4A2C',
  trashStack: '#2F3236',
  // The cargo barge, the trash barge's other half (geometry/boat.js `load: 'crates'`): the same
  // scow carrying the flatbed's timber crates. Told apart from the trash barge at a glance by its
  // load first and its paint second — a slate-blue hull rather than rusty brown, still dark against
  // the water, and an off-white wheelhouse instead of hunter green, so two barges in frame never
  // read as one boat twice.
  cargoHull: '#3A4654',
  cargoDeck: '#4A4F55',
  cargoHouse: '#C9CCC4',
  // --- The pigeon loft (city/pigeonloft.js) -------------------------------------
  //
  // Old blue-green paint gone chalky, off-white trim and grey tin: cool and faded, so a shed on a
  // roof is never the warm thing a player's eye goes to. The rag is a deep blue, dark enough to show
  // against the street and nothing like the white birds round it.
  loftPaint: '#6FA096',
  loftTrim: '#E6E1D3',
  loftDark: '#2C3336',
  loftWire: '#B9BDB8',
  loftTin: '#A9B0B2',
  loftTinRib: '#8D9598',
  loftPole: '#B59B72',
  loftRag: '#3E57A0',
  homerBody: '#EEF0F0',
  homerWing: '#D3D9DE',
  homerHard: '#8C7A78',
  // --- The construction crane (city/crane.js) -----------------------------------
  //
  // Held to the harbor's rule: warm means "act on this", and a crane is the opposite of that. So
  // the classic tower-crane yellow goes in dusty — a mustard well under the taxi's saturation, so
  // the eye that is scanning for the one yellow car does not snag on a girder over the rooftops.
  // The beam is in red-oxide primer, which is what steel arrives on site wearing, held down the
  // same way.
  craneYellow: '#C4A456',
  craneWeight: '#8E8B84',
  craneGlass: '#3F5363',
  // Steel cable in daylight is a light grey; black read as a scratch on the screen.
  craneRope: '#9A9EA4',
  craneLoad: '#8A5040',
  // Unlit: a lamp, not paint. The bloom picks it up at night.
  craneLamp: '#E04A3A',
  // The operator's cab: blue steel, so it reads as a different thing from the yellow frame.
  craneCab: '#4C74A0',
  // Raw concrete, cool and a step darker than any finished wall in the city, so the new storey reads
  // as unfinished rather than as more of the building under it (Tyler, 2026-11-23).
  siteConcrete: '#9A9FA3',
  siteRebar: '#6B4B3B',
  siteFormwork: '#A88A62',
  // --- The harbor (city/harbor.js) -------------------------------------------
  //
  // Same rules as the boats: value against the water and the concrete, and no warm hue above low
  // saturation, because warm on this board means "act on this". The cranes are white with a slate
  // machinery house — the light frame reads against the dark basin and the dark ship. The
  // containers are where the colour lives, all dusty: rust and maroon held down at low saturation
  // the way the trash barge's rust is, beside slate blue, teal, green and grey.
  quay: '#9A978E',
  quayEdge: '#C9C7BF',
  craneFrame: '#DCDAD3',
  craneHouse: '#4E6478',
  craneDark: '#2F3338',
  shipHull: '#2E3B48',
  shipBoot: '#5B3B37',
  shipDeck: '#6A6D70',
  shipHouse: '#E4E2DC',
  bollard: '#2B2D30',
  // The rock tipped along the seawall's foot: a cool grey a step under the wall, so the line of it
  // reads as stone at the waterline rather than as more wall.
  riprap: '#6C6E6C',
  containerColors: ['#8A5242', '#6E4248', '#4A6E91', '#367A78', '#587B5A', '#A3A097', '#7E6847', '#3F5D7B', '#C4C2BA'],
  // The gulls (game/gulls.js): white bodies, grey backs, and nothing else — a yellow bill would be
  // a warm speck at full saturation and would not survive the 3 pixels it occupies anyway.
  gullBody: '#EEF0F0',
  gullWing: '#A7ADB3',
  // The boat that asks for the lift is a sailboat now, and it is the one **white** thing on the
  // water — a light hull is value against the river, which is what this whole section is about.
  sailHull: '#ECECE8',
  // The coachroof's own entry, so the cabin can be coloured apart from the hull.
  sailCabin: '#BCE6EB',
  // The one saturated thing on the water, and it is a small one: the sailboat's boot stripe and
  // its sail cover. 213 degrees sits inside the same blue window the pond and the river already
  // occupy, 27 clear of the courier cyan — so it is a *boat* colour rather than a marker one.
  sailTrim: '#37698F',
  mast: '#C8CCD0',
  rigging: '#5E636A',
  boatDeck: '#B6B2A6',
  // The wake. Unlit and half transparent, so what reaches the screen is this lifted toward whatever
  // the water under it is doing — a foam white would blow out to a solid arrow at noon and vanish
  // at dusk, and a wake has to read the same at both.
  wake: '#DCE8EF',

  // Flower beds on the arterials' medians — see `flowerBedParts` in city/props.js. Blooms are drawn
  // from this per *flower*, not per bed, so one bed carries four or five of them.
  //
  // **The set is the whole free space on the wheel, and it is smaller than it looks.** Measured
  // where `getHSL` measures (linear-sRGB, not what a colour picker shows for the same hex), the
  // urgency ramp runs 1° → 126°, the taxi sits at 34°, the route yellow at 46°, the courier cyan at
  // 192° and the VIP purple at 260°. Requiring 20° of clearance either side leaves exactly four
  // windows: 71–106°, 146–172°, 212–240° and 280–341°.
  //
  // The first two are unusable for a different reason — they are greens, and a green flower on a
  // green mound on green grass is a flower nobody sees. So the planting lives in the other two:
  // blue at 223–230°, then violet, magenta and pink from 287° round to 331°. Nearest approach to
  // anything the player acts on is 27°, and the loudest of them is 0.66 saturated against the
  // 0.86–1.00 of every marker on the board. Both are asserted in tools/probe.mjs, the same way the
  // roadworks orange is.
  //
  // That the range comes out cool and slightly wild is a consequence of the constraint rather than
  // a choice, and it happens to suit municipal bedding — cornflower, lavender, phlox, cosmos.
  bloom: [
    '#9DB6E8',   // pale blue   223°
    '#6E86D6',   // cornflower  230°
    '#B968C9',   // orchid      287°
    '#9E5490',   // plum        315°
    '#BE5C9C',   // magenta     327°
    '#D97BB0',   // rose        331°
    '#E2A3CB',   // pale pink   325°
  ],

  // Park furniture. A bench's slats are timber and stand within a couple of units of a trunk, so
  // the one colour they must clearly not be is `trunk` (#6B4E35) — a bench painted the wood of the
  // tree beside it reads as a fallen branch. This is the same hue two steps lighter and a shade
  // less red, which is also what keeps it off `plywood` (#B98A54): that one is a bare board
  // propped against a barricade and this one is finished furniture. The frame reuses `pole` — it
  // is the same painted metal every other piece of street furniture in the city stands on.
  benchSlat: '#A2733F',

  // The hot dog cart on the south shore's walkway (city/southshore.js). Brushed steel for the box
  // so it reads as a cart and not as a bin, a red skirt band, and the umbrella in red and mustard
  // segments, the one loud thing on a strip that is otherwise lawn, path and rock.
  cartSteel: '#C9CDD0',
  cartTrim: '#B8352B',
  cartUmbrellaRed: '#D44A3A',
  cartUmbrellaMustard: '#E8B63A',

  // The statue. Pale limestone for the figure and a greyer stone under it, and the split matters
  // more than either colour: the figure is the thing to see from across the map, so it takes the
  // lightest value in the park — 20 points above the plinth, which is itself darker than the
  // `sidewalk` (#9E9C94) the plaza around it is paved in, so a statue never dissolves into its own
  // base or its own paving. Deliberately *not* a verdigris bronze, however classical: the obvious
  // patina green (~#7A8B6E) lands a few points off `park` (#6F9A5A) and a figure standing on grass
  // in the colour of grass is a figure nobody sees.
  statueStone: '#C9C3B4',
  statuePlinth: '#8E8A80',
  // The open courtyard's paving (city/buildings.js): a cooler, greyer stone than the block's warm
  // `sidewalk` (#CDBFA6) outside the railing, so the yard reads as its own ground and not as the
  // pavement carrying on through a gap in the building.
  courtPaving: '#B4B0A6',

  // Roadworks. The warm end of the wheel is already spoken for twice over — the taxi owns yellow
  // outright and the urgency scale owns the ambers below it. Measured where `getHSL` measures,
  // which is the working colour space (linear-sRGB) rather than the one a colour picker shows for
  // the same hex: taxiBody lands at 34° and urgency[2] at 20°. A construction orange has to sit
  // clearly *redder* than both or it reads as "that fare is running out of time" at play zoom,
  // where a cone is about eight pixels tall. 6° is the answer — 28° clear of the taxi and 14°
  // clear of the urgency ramp. tools/probe.mjs asserts that clearance the same way it asserts the
  // ghost car's.
  cone: '#EE5B24',
  // Bands and stripes are an off-white rather than pure white, which on this asphalt under a
  // golden-hour sun blows out into the same flat sheet the lane markings already are.
  coneBand: '#EDE9DF',
  barrier: '#E5551D',
  barrierBand: '#EDE9DF',
  // The drawbridge gate's warning lamps (game/drawbridge.js). Lit, they are the signal's own amber
  // (`lightYellow`) — a lamp telling you to stop is the same lamp wherever it is mounted. Off, they
  // are this: a dark brown-amber lens, deep enough against the orange arm that a lit lamp is
  // plainly a change of state rather than the same colour a bit brighter, and still a lens rather
  // than a hole when the arm is standing idle.
  gateLampOff: '#3A2A16',
  // The gate arms' diagonal stripes. Black and white rather than the roadworks' `barrier` orange:
  // the drawbridge gate is a railway-style crossing arm, and the stripes are what make it read as
  // one. Not pure black, which goes to a hole on the shaded side, and the light stripe is the same
  // off-white as the other bands so it does not blow out under a golden-hour sun.
  gateStripeDark: '#26282C',
  gateStripeLight: '#EDE9DF',
  // The vest is *more* saturated than the cones and lighter, so a worker still reads as a figure
  // against the props standing around them rather than as one more cone.
  hiVis: '#FF7A33',
  // The cabbie thrown through the windscreen in a hard wreck (game/ejection.js). A work-shirt blue
  // so they separate from both the taxi's yellow and the fireball's orange they fly out of, and a
  // dark cap — the hat is most of what says *driver* rather than *another rider* at this size.
  driverShirt: '#4F7BC0',
  driverCap: '#33333C',
  // The windscreen going with them (game/windshield.js). Pale and a touch cool so a shard reads as
  // glass against asphalt (L 0.42) and against the fireball's orange, and a glint that is plain
  // white — the flash is what says *glass* rather than *grit* at four pixels across.
  windscreenGlass: '#BFE3EE',
  glassGlint: '#FFFFFF',
  // The pane left in the taxi's frame (geometry/taxi.js `breakScreen`): crazed safety glass goes
  // milky, so the cabin's dark `carGlass` turns pale where the screen was. Greyer than the flying
  // shards so the two read as one glass, broken, rather than as a second white thing.
  crazedGlass: '#B9CCD3',
  hardHat: '#F0ECE0',
  // Dug-up spoil: the road base under the asphalt, not garden soil. Browner than the kerb and
  // darker than the sidewalk, so the heap has an edge against both.
  spoil: '#7C6A52',
  // Broken-up road in the closed street's lanes, which the taxi bounces over: chunks of the asphalt
  // a little paler than the road they came out of, so a pile has an edge against it.
  rubble: '#6F7178',
  // The hole the spoil came out of, painted flat on the road.
  trench: '#3E3B37',
  // The ramp leaning on the barricade. It borrowed the spoil's brown at first and read as a mud
  // patch on the tarmac rather than as a board propped against something — the eye needs it to be
  // *timber* for the taxi launching off it to make sense. Warm and light enough to separate from
  // both the asphalt and the heap standing next to it.
  plywood: '#B98A54',

  // The fences the taxi drives through (game/fencesmash.js): new pine boards on a darker frame.
  // Lighter than it looks it should be: the sun is behind every one of them, so the side the camera sees
  // is always in shade, and cedar (#B57C48) came out a purple brown that sank into the pavement.
  fenceWood: '#F7B25C',
  fenceFrame: '#CC8440',

  // The fire hydrants (game/hydrants.js), and the deeper of the two blues their water is mixed from; the
  // paler is `waterSpray`.
  hydrantRed: '#D93A2B',
  hydrantCap: '#F3D9A0',
  hydrantDark: '#8E2A22',
  hydrantPipe: '#2B2A2C',
  hydrantWater: '#7FBFE6',
  hydrantGlow: '#7D939F',
  hydrantPuddle: '#46606F',

  // Rain Mode (`?rain`, game/rain.js). An overcast grade laid over whatever hour the day clock is
  // at, so the sky is a lid of cloud rather than a colour: blue-grey overhead, a paler wash at the
  // horizon, a sun that has lost most of its colour, and a fill that has turned cool. The haze
  // follows the sky through `hazeColor` like it always does.
  rainSkyTop: '#5B6878',
  rainSkyBottom: '#9AA5AF',
  rainSun: '#C9CCD2',
  // A lightning bolt in the squall (game/lightning.js): drawn additive, so a pale violet-white.
  lightningBolt: '#E4E2FF',
  rainHemiSky: '#9FB0C4',
  rainHemiGround: '#3A3F46',
  // A snowstorm (game/snow.js). A brighter lid than the rain's: snow light is flat and pale, and
  // the ground bounces more of it back up (`snowHemiGround` is the snow itself, seen from below).
  snowSkyTop: '#8E9BAA',
  snowSkyBottom: '#C9D1D9',
  snowSun: '#E4E8EE',
  snowHemiSky: '#B9C6D4',
  snowHemiGround: '#9AA3AD',
  // The cover itself, a touch blue of white so a sunlit roof does not clip to paper; and the flakes.
  snowCover: '#E2E8EE',
  snowFlake: '#F2F5F8',
  // The holidays (game/holidaylights.js): the fir in the park, its star, and the bulbs on it and on
  // the rooflines. Saturated on purpose: they are lamps, and a lamp at 2 px has only its hue.
  firNeedles: '#2F5A3A',
  holidayStar: '#FFD25A',
  holidayRed: '#FF3B3B',
  holidayGreen: '#3BFF6A',
  holidayGold: '#FFC23B',
  holidayBlue: '#3B9BFF',
  holidayWhite: '#FFF4D6',
  // The greenery hung with them (game/holidaylights.js): fir garland in two greens, wreaths, red bows.
  garlandDark: '#1F4A2C',
  garlandLight: '#2E6B3A',
  wreathGreen: '#25553A',
  wreathBow: '#C42430',
  // The pond frozen into a rink (game/rink.js). The ice a clear step darker and bluer than the snow
  // round it, or the rink is a patch of the same white; the boards white with a red cap, and the
  // skaters in winter coats.
  rinkIce: '#AFC8DA',
  rinkIceEdge: '#97B4CA',
  rinkBoard: '#EEF1F4',
  rinkBoardCap: '#C8343A',
  skaterCoatA: '#B8323A',
  skaterCoatB: '#2F5F8F',
  skaterCoatC: '#3C7A4E',
  skaterCoatD: '#D49A2A',
  skaterCoatE: '#6A4C8C',
  skaterTrousers: '#2C2F38',
  // The rink's girls (game/rink.js): earmuffs, pale and pink so they read off any of the coats at
  // play zoom, and pale tights under a skating dress rather than the trousers.
  earmuffWhite: '#F3EFE8',
  earmuffPink: '#EE86AE',
  skaterTights: '#D9C7BC',
  // The snowplow (geometry/plow.js): a municipal orange truck with a yellow blade, the amber beacon
  // dark in its housing and lit as it works; and Santa, the Snow Day's rider. A pure, saturated
  // orange and not a red-orange: with an orange bed behind it the whole truck read as a fire engine
  // at a glance (Tyler, 2026-11-29).
  plowBody: '#F2700A',
  plowCab: '#FF8414',
  plowBlade: '#F2C230',
  plowBladeEdge: '#3A3C42',
  // The dump bed behind the cab (Tyler, 2026-11-29: "more like a dump truck"), galvanised grey so
  // the orange is the cab's alone, its ribs a shade darker, and the red cinders heaped in it.
  plowBed: '#C4C9CF',
  plowBedRib: '#8E959E',
  cinder: '#B5452A',
  // The snow the blade throws: a shade bluer and greyer than the cover, so a puff reads over it.
  plowSpray: '#A9B8CB',
  cinderDark: '#8A3320',
  plowGhost: '#F5B27A',
  santaRed: '#C8202A',
  // The taxi's Santa hat (geometry/santahat.js): a step brighter than Santa's own coat, which went
  // maroon at ~10px under the snow's grey light and read as a brown lump on the roof.
  santaHatRed: '#E8262E',
  santaFur: '#F4F1EA',
  santaBelt: '#1C1A1A',
  santaSack: '#8A5A2E',
  // Santa's sleigh and the presents it drops off duty (geometry/sleigh.js, game/santarun.js). The
  // sleigh is Santa's own red with a gold trim that reads against it at play zoom; the presents are
  // four saturated wraps a step off the urgency colours, so a present in the road is never a fare.
  sleighTrim: '#E2B33C',
  sleighRunner: '#2A2622',
  sleighSeat: '#5A1E22',
  reindeer: '#8A5C34',
  reindeerBelly: '#D2B08A',
  antler: '#E4D5B5',
  rudolphNose: '#FF2A2A',
  harness: '#6E1E1E',
  presentWraps: ['#D8323C', '#2F8F5B', '#3C6BD8', '#9B4FD0'],
  presentRibbon: '#F6D45E',
  // Santa's route band (game/routeline.js, `setCandy`): a candy cane laid down the lane (Tyler,
  // 2026-12-24). The hat's red rather than the coat's, which sinks to a brown over dark asphalt; the
  // white a touch warm so it reads as sugar, not as
  // the chevrons' highlight.
  candyRed: '#E8262E',
  candyWhite: '#FFF4EC',
  // Riders' luggage (geometry/luggage.js). Saturated and mid-light so a bag reads off the grey
  // pavement at ~20px and never matches the white rider or the urgency colours on the marker.
  luggageTeal: '#2E9AA6',
  luggageCoral: '#E0614F',
  luggageMustard: '#E8B03A',
  luggageBlue: '#4A68C9',
  luggagePlum: '#8E4FA8',
  luggageOlive: '#6E8A3A',
  luggageTrim: '#2A2C33',
  luggageHandle: '#A4AAB2',
  // The streaks and the crowns. Pale and a touch blue, never white: at 0.3 alpha over asphalt a
  // white streak reads as snow.
  rainStreak: '#C8D6E6',
  rainSplash: '#DCE6F0',
  // The glint a ripple throws off a puddle — the sky it is tilting towards.
  rainSheen: '#B8C6D6',
  // What a wet street mirrors where nothing stands over it — the cloud, a long way darker than it
  // looks overhead. See `skyTint` in game/rain.js for why it cannot be the sky's own colour.
  rainReflectSky: '#2C343E',
  // The same, under a sun shower's lighter sky (MOODS.shower in game/rain.js).
  rainReflectShower: '#6A7684',
  // A shaft of sun standing in the rain over a gap in the cloud: warm, and drawn additive.
  sunShaft: '#FFE0A6',

  // The ⚙️ panel's sound rings (game/soundrings.js): debug only, never seen in play. Warm for the
  // full-level circle, cool for where a sound runs out, white for the listener.
  soundNear: '#FFB347',
  soundFar: '#5EC8FF',
  soundEar: '#FFFFFF',

  // The elevated train (`?ltrain=on`, game/ltrain.js). The structure is the L's own riveted steel:
  // a dark green-grey, which is what Chicago paints it and what keeps a 160-unit girder reading as
  // infrastructure behind the toy-coloured traffic rather than as one more thing to look at. Its
  // concrete footings are the kerb's family; the ties are old timber.
  ltrainSteel: '#4F5D58',
  ltrainSteelDark: '#3E4945',
  ltrainFooting: '#A9A59B',
  ltrainTie: '#5C4A3C',
  ltrainRail: '#9A9C98',
  // The train: brushed stainless with a red stripe and a dark window band, like the 5000-series
  // cars. Not white — the body is the biggest bright thing in its block and pure white blooms.
  ltrainBody: '#C4C9CC',
  ltrainRoof: '#8F969A',
  // The air-conditioning box on the roof: a step darker than the roof it stands on, so it reads as
  // its own piece from above.
  ltrainRoofUnit: '#6B7276',
  ltrainStripe: '#C8463B',
  ltrainGlass: '#2C3742',
  ltrainUnder: '#33373A',

  // The graveyard (city/graveyard.js). Its lawn is the park's green taken darker and greyer, so a
  // cemetery reads as a different kind of grass from a park at a glance rather than as one more
  // park. The stone is the kerb's grey family, a step cooler than `statuePlinth`, with a darker
  // weathered pair for variety; the ironwork is one near-black with the same blue cast as
  // `rooftopIron`.
  graveGrass: '#5C7A52',
  graveMound: '#4F6B47',
  graveStone: '#CFCCC2',
  graveStoneDark: '#A19E96',
  gravePath: '#BDB4A2',
  graveIron: '#2A2D33',
  // The fence's plinth and piers: a touch brown, so a pier is masonry and not one more headstone.
  gravePier: '#9C8F7E',
  gravePierCap: '#C4B8A6',
  // The default wall and its piers (`?fence=`): concrete a shade darker than the `sidewalk` beside
  // it and a touch cooler, so the lot's edge doesn't melt into the pavement (Tyler, 2026-10-25:
  // "a little bit of a blue tint, tiny amount").
  graveWall: '#B3B1AB',
  graveWallCap: '#C7C6C1',
  // The graveyard's one tree (`?gravetree=classic`): a dark plum crown, off every colour the season paints the parks.
  graveTree: '#5E3448',
  graveLantern: '#FFC46A',
  graveMist: '#E6EBF2',

  // The model workshop's bench grid (src/workshop/viewer.js), not the game. White drawn at a low
  // alpha over the asphalt pad, so it reads as a faint chalk line rather than a colour of its own.
  benchGrid: '#FFFFFF',
  // ...and the pins it drops on a z-fight (util/zfight.js): a magenta nothing in the city wears.
  benchZFight: '#FF2BD6',

  // The title's words standing in the street (game/titlewords.js): the taxi's yellow for Play, warm
  // white for the rest, and a deeper tone down the sides of the letters so the extrusion reads in shade.
  titlePlay: '#F5C130',
  titlePlaySide: '#D9961A',
  titleWord: '#F7F3E6',
  titleWordSide: '#B9B4C4',
  // The letter hunt's letters in the street (game/letterhunt.js).
  huntLetter: '#FFFFFF',
  // ...and the same white in the shade, for the ones drawn on the HUD (game/letterword.js).
  huntLetterShade: '#8E93A6',

  // The pixel Claude beside its name in the credits (game/titlescreen.js): Anthropic's brand Clay
  // and its near-black, so the sprite is the mascot's own colours rather than a guess at them.
  claudeClay: '#D97757',
  claudeEye: '#141413',
};

// `?roads=classic`: the road look before the grey was broken up (Tyler, 2026-10-24: "We have a lot
// of gray in the game, largely the roads"). The problem measured as value, not hue: the asphalt
// (#636972), the pavement (#9E9C94) and the kerb sat within a few steps of each other, and under the
// warm low sun all three came out the same khaki, so a block did not separate from its street. The
// road went darker and cooler and the pavement paler and warmer; the junction boxes are paved
// (`setJunctionPaving`, util/geo.js) so the grid reads as runs and squares rather than one sheet.
const ROADS_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('roads') === 'classic';
if (ROADS_CLASSIC) {
  Object.assign(PALETTE, {
    asphalt: '#636972', asphaltEdge: '#6B717A', sidewalk: '#9E9C94', kerb: '#8A887F',
    bridgeDeck: '#5E656E', drawbridgeDeck: '#87888C', bridgeTrim: '#AFACA4',
  });
}
export const roadsClassic = () => ROADS_CLASSIC;
// `?markings=classic` (city/markings.js) keeps the kerb in the pavement's own warm hue.
if (!ROADS_CLASSIC && typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('markings') === 'classic') {
  PALETTE.kerb = '#B3A994';
}

// The one paved junction (`setJunctionPaving` in util/geo.js), one look per `?plaza=`. Each is the
// field's units, the joints between them, the soldier course framing the field, and the outer band
// of kerb stone the course butts against. The band stays well under kerb brightness on purpose:
// the paving is a ratio over the lit asphalt, so a band at kerb value (1.8x the road) was outlined
// in light by the rain's reflections at night.
//
// `classic` is the first plaza (#683): red brick with a faint border course at the road's value.
// It went because it clashed (Tyler, 2026-10-25): the town's commonest wall is `brick` (#A06A57),
// so a red plaza beside a red building read as one smear, and with no edge it stopped where the
// colour did rather than at a frame.
export const PLAZA_LOOKS = {
  granite: { field: '#8E887E', mortar: '#A39C90', soldier: '#4E4C49', band: '#8C867B', style: 1 },
  tan: { field: '#A08865', mortar: '#B5A68C', soldier: '#6C5B48', band: '#8C867B', style: 1 },
  charcoal: { field: '#59585A', mortar: '#6F6D6A', soldier: '#A39C90', band: '#7A756C', style: 1 },
  classic: { field: '#8E5443', mortar: '#9C9283', soldier: '#8A8478', band: '#8A8478', style: 0 },
};
// Charcoal setts in a pale frame, because the frame is the thing asked for and it reads best as the
// lighter of the two; granite and tan both put a dark frame round a light field, which at play zoom
// is a grey (or a beige beside the beige walls) with a smudge round it.
export const PLAZA_DEFAULT = 'charcoal';
export function plazaLook() {
  const key = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('plaza') : null;
  return PLAZA_LOOKS[key] ?? PLAZA_LOOKS[PLAZA_DEFAULT];
}

export function color(value) {
  return new THREE.Color(PALETTE[value] ?? value);
}

export function jitterColor(base, rng, { h = 0.01, s = 0.05, l = 0.06 } = {}) {
  const c = base instanceof THREE.Color ? base.clone() : color(base);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return c.setHSL(
    (hsl.h + rng.jitter(h) + 1) % 1,
    THREE.MathUtils.clamp(hsl.s + rng.jitter(s), 0, 1),
    THREE.MathUtils.clamp(hsl.l + rng.jitter(l), 0.05, 0.95),
  );
}

export const BUILDING_COLORS = ['concrete', 'pale', 'tan', 'brick', 'glass', 'slate'];

/**
 * Inside the garage (geometry/garageroom.js): the room the shop is sold in. The company's yellow and
 * the chequer come from the depot's own keys above, so the inside belongs to the outside; what is here
 * is only what the street never sees. Grey-blue shadows and one warm floor light, so the yellow taxi on
 * the lift is the brightest thing in the frame.
 */
export const GARAGE_ROOM = Object.freeze({
  floor: '#7E838A', joint: '#5A5E65', oil: '#3A3B40', oilWet: '#26272B', tread: '#5C6067',
  wall: '#4C5462', wallSide: '#434B59', skirting: '#2F343C',
  hazard: '#F5C130', hazardDark: '#26292F',
  doorSlat: '#B4B9C0', doorBack: '#25282E', drum: '#3E434B', street: '#FFE3B3', sunSpill: '#FFB042',
  neon: '#38C6FF', neonCore: '#D6F4FF', neonFill: '#0E4F73', neonOff: '#5D6A75',
  red: '#FF8652', redDark: '#93241C', cardRed: '#D8301F', steel: '#B7BDC6', iron: '#33373D', rubber: '#1D1F23', chrome: '#DDE3EA',
  blue: '#2F6FD0', blueDark: '#2559A8',
  wood: '#8A6B48', woodDark: '#3E2E20', frame: '#6B4A2C', cork: '#C08A52', handle: '#C98B46',
  paper: '#F7F3E8', paperYellow: '#FFE063', paperGreen: '#CFE6D2', ink: '#1B1C20', inkRed: '#D8352A', sky: '#9FD0FF',
  plateOrange: '#E8792B', plateTeal: '#1F7F78', plateCream: '#FBF3DC',
  can: '#2D7FD6',
  // What a worn out part has turned into (game/partfall.js).
  rust: '#A34F22', rustDark: '#4E2716', dirt: '#8C7A62',
  // The lamp over the lift, and the mist the chameleon paint goes on in.
  lamp: '#FFE3B3', fill: '#F3B67C', bounce: '#B5BBA5', mist: ['#7D5CFF', '#38C6FF', '#5BE3A1', '#FF6FC2'],
  // The repair's dust: a lump's lit side and its shaded one, tinted from the cloud's top to its foot, and what the taxi smears into inside it.
  stormLit: '#FFF6E6', stormShade: '#7F7276', stormTop: '#E2CDAE', stormFoot: '#9A8D92', stormLine: '#FFF3DC',
  whirlTyre: '#17181C', whirlGrey: '#5B6068', whirlTrim: '#D5DAE0', whirlGlass: '#1B2531', whirlSign: '#F6E3B0', whirlCham: '#8A3DF0',
  // The sealed pack's print (tools/cardprops.js).
  packPurple: '#8A4BC9', packRay: '#7A3FB6', packInk: '#2A1546', packYellow: '#F7BD1C', packSide: '#D98A12',
  driver: '#E23B2E', cone: '#FF7A1A', conePale: '#F4F1E8', brass: '#C9A23A',
});

/**
 * The people (geometry/people.js): riders, neighbors, players, and the few with something else for a
 * head. `cast` is each named person's own colors; the lists under it are what a dealt stranger draws
 * from. Skins run the whole range on purpose, and clothes stay off the taxi's yellow and the riders'
 * gold (see `passenger`), so nobody standing about reads as a marker.
 */
export const PEOPLE = Object.freeze({
  skin: ['#F5CDB0', '#EEC39E', '#E2A982', '#D9A47C', '#B9825A', '#A8714A', '#84543A', '#6B4430', '#523324'],
  /** From this index on, only the two darkest hair colors are dealt. */
  deepSkinFrom: 5,
  hair: ['#1C1614', '#241713', '#4A2C1C', '#8A4A22', '#D1622B', '#D9B26A', '#D5D2CD'],
  top: ['#1F9C8F', '#C23B30', '#F2EFE6', '#A24A78', '#EA6A2C', '#2B3A63', '#6F9B7C', '#E98A9C', '#3F6FB0', '#24232B', '#8A6BB0'],
  legs: ['#2F3140', '#39465C', '#5A4A6E', '#4A5A8A', '#C7A16B', '#59534E', '#3F6FB0'],
  suit: ['#2B3A63', '#4A4D57', '#6A4A3A', '#2D6F73'],
  shoe: ['#F3EFE6', '#5B3A22', '#221D1C', '#C0392B', '#3F6FB0'],
  hijab: ['#3A6EA5', '#A24A78', '#2F7A63', '#C98A3A', '#3B3A4A'],
  turban: ['#E07B2A', '#B83A4A', '#2F7A8C', '#6B5BA8'],
  mohawk: ['#E0468A', '#3FB6A8', '#8A6BB0', '#EA6A2C'],
  ink: '#120E0C', soleDark: '#17120F', solePale: '#CFC7B8', lip: '#8D4A3A', trim: '#F2EFE6',
  packFlap: '#B5362B', turbanPin: '#C9661D', earring: '#F0B428', bead: '#B98A3E',
  hat: '#F5B81F', hatRidge: '#FFD257', band: '#F7F4E6', chefHat: '#FBF8F1', button: '#F2E6D8',
  // The pigeon keeper (game/pigeonkeeper.js), over the grandpa's build.
  keeper: { skin: '#B9825A', hair: '#DEDAD3', tash: '#DEDAD3', cap: '#5B6470', top: '#F2EFE6', shirt: '#8B5E4A', legs: '#46506B', shoe: '#3A2A22' },
  cast: {
    tall: { skin: '#6B4430', hair: '#1C1614', top: '#1F9C8F', legs: '#2F3140', shoe: '#F3EFE6' },
    big: { skin: '#EFC09C', hair: '#8A4A22', beard: '#8A4A22', top: '#C23B30', check: '#7D211C', legs: '#39465C', shoe: '#5B3A22' },
    round: { skin: '#A8714A', hair: '#1D1917', tash: '#1D1917', top: '#F2EFE6', tie: '#D9482F', legs: '#5A4A6E', shoe: '#221D1C' },
    long: { skin: '#B67A52', hair: '#241713', top: '#D4562F', dress: '#D4562F', legs: '#B67A52', shoe: '#2B3A63' },
    hijab: { skin: '#D9A47C', hair: '#3A6EA5', top: '#E9E2D3', dress: '#E9E2D3', legs: '#E9E2D3', shoe: '#7A4A34' },
    gran: { skin: '#EEC39E', hair: '#D5D2CD', glasses: '#8A2F3C', top: '#A24A78', dress: '#5D6470', legs: '#EEC39E', shoe: '#4A3030' },
    afro: { skin: '#84543A', hair: '#231815', top: '#EA6A2C', legs: '#3F6FB0', shoe: '#F7F3EA' },
    turban: { skin: '#B9825A', hair: '#E07B2A', beard: '#2A211D', top: '#2B3A63', shirt: '#F2EFE6', tie: '#E07B2A', legs: '#2B3A63', shoe: '#2A1C16' },
    kid: { skin: '#F5CDB0', hair: '#D1622B', top: '#F7F3EA', check: '#3F8F5B', pack: '#E0483A', legs: '#4A5A8A', shoe: '#3F6FB0' },
    suit: { skin: '#E2A982', hair: '#2A1B18', top: '#3D4F7C', lapel: '#2F3D63', shirt: '#F2EFE6', legs: '#3D4F7C', shoe: '#1F1B1C' },
    locs: { skin: '#5D3A29', hair: '#1F1613', top: '#E8523F', stripe: '#F6E3BD', legs: '#C7A16B', shoe: '#F3EFE6' },
    hood: { skin: '#F0C4A0', hair: '#3A2A22', top: '#6F9B7C', legs: '#2F3140', shoe: '#E8523F' },
    builder: { skin: '#A9704B', hair: '#241A16', top: '#4B5A6B', vest: '#F07A26', legs: '#5A4A3A', shoe: '#C08A44' },
    mohawk: { skin: '#F2CBB0', hair: '#E0468A', top: '#24232B', stripe: '#E0468A', legs: '#4C5E8C', shoe: '#24232B' },
    grandpa: { skin: '#D8A27C', hair: '#DEDAD3', tash: '#DEDAD3', cap: '#7A6A4C', top: '#9A7B4F', shirt: '#F2EFE6', legs: '#59534E', shoe: '#3A2A22' },
    expecting: { skin: '#F1C9A5', hair: '#17141A', top: '#E98A9C', legs: '#46506B', shoe: '#F3EFE6' },
    chef: { skin: '#7A4C34', hair: '#1B1512', top: '#FBF8F1', apron: '#D9482F', legs: '#6D7683', shoe: '#24232B' },
    tv: { skin: '#F2EFE6', top: '#2D6F73', legs: '#2D6F73', shirt: '#F2EFE6', tie: '#EA6A2C', shoe: '#2A1A14' },
    cactus: { skin: '#4F9A57', top: '#C9A04A', legs: '#C9A04A', shirt: '#F2EFE6', tie: '#3D7D4C', shoe: '#7A4326' },
    toaster: { skin: '#E7B48E', top: '#F2EFE6', check: '#E48A9A', legs: '#4A5A8A', shoe: '#E0483A' },
    light: { skin: '#A8714A', top: '#4B5A6B', vest: '#9CC23A', legs: '#2F3140', shoe: '#5B3A22' },
    robber: { skin: '#E2A982', hair: '#1D1917', top: '#2B2E38', mask: '#1A1A1E', cap: '#23232A', eye: '#F4F1EA', legs: '#23242C', shoe: '#17181C', sack: '#DDD6C0' },
  },
  heads: {
    tvCase: '#D9652B', tvFrame: '#3A2418', tvKnob: '#F6E6C8', tvScreen: '#C5EAD6', tvAerial: '#B9B3A8',
    pot: '#C8643A', potRim: '#D9754A', cactus: '#4F9A57', cactusRib: '#3C7F49', spine: '#FFF6D8', petal: '#F0569A', pollen: '#FFD23E',
    toaster: '#8FC7C4', toasterTrim: '#3B4A52', slot: '#1F1A18', crust: '#B9752F', bread: '#F0CF95',
    light: '#E8A81F', lightFace: '#23262B', red: '#FF4A36', redOff: '#57211C', amberOff: '#57461A', green: '#4FE08A', greenOff: '#1D4A30',
  },
});

/** The alarm clock a shift's last seconds turn into (game/shiftclock.js; the first three are tools/shiftclockmodel.js's). */
export const SHIFT_CLOCK = Object.freeze({
  enamel: '#1F66C2', chrome: '#1F66C2', hammer: '#1C1E27',
  ink: '#121318', face: '#FFF6DC', wedge: '#FFA092', wedgeMade: '#9BE8AE', burst: '#FFFFFF', burstAlt: '#F5C130',
});
