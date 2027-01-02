import { keepPipelines, pinWarmedNodes } from './util/warmvariants.js';
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { gpuCompat, unported } from './game/gpucompat.js';
import { GPU, fallBackToWebGL, gpuNote } from './util/gpu.js';
import { createLoadGuard, backgroundDropsGpuWork } from './game/loadguard.js';
import { installVarsToLets } from './util/wgsllets.js';
import { installNodeMemo } from './util/nodememo.js';
import { installShaderText } from './util/shadertext.js';
import { installFadeShader } from './util/fadeshader.js';
import { installNormalShader } from './util/normalshader.js';
import { createGpuCapture } from './game/gpucapture.js';
import { createGpuSharpen } from './game/gpusharpen.js';
import { createGpuFrame, STRENGTH as GPU_AO_STRENGTH } from './game/gpuframe.js';
import { createGpuCrt } from './game/gpucrt.js';
import { inkLookFor } from './game/gpuink.js';
import { RING_R } from './geometry/targetring.js';
import { inkAs, inkState } from './game/inkclass.js';
import { enableGlow, glowState } from './game/gpubloom.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
// First, before anything builds a material: it patches three's fog chunk for every program.
import { EDGE_FOG, createEdgeFogFloor, grassInFog, setEdgeFogLine, tickEdgeFog } from './game/edgefog.js';
import { makeRng } from './util/rng.js';
import { findZFighting, describeZFighting } from './util/zfight.js';
import { createScene, sinkShadowCaster, setHazeTop, HAZE_TOP } from './game/scene.js';
import { createRain, GRIP } from './game/rain.js';
import { createStorm } from './game/storm.js';
import { createComboMeter, comboScope, comboValue, driftLevel, formatMult } from './game/combometer.js';
import { createSquall, RAMP, RAMP_CLASSIC, CELL_EDGE } from './game/squall.js';
import { createLightning } from './game/lightning.js';
import { createSnow, GRIP as SNOW_GRIP, SNOW_DARK, SNOW_HAZE, SNOW_ROUTE_OPACITY } from './game/snow.js';
import {
  createWeatherTurn, RATE as SNOW_RATE, SPREAD as SNOW_SPREAD, COVER_MAX as SNOW_COVER_MAX,
} from './game/weather.js';
import { createHolidayLights } from './game/holidaylights.js';
import { setSantaHat } from './geometry/santahat.js';
import { pedalZones as growPedalZones, pedalAfterMove } from './game/pedalzones.js';
import {
  collectPanes, litWindows, streetLamps, entrances, lampKeepOff, switchedLights, createTaxiHeadlights, setCityLights,
} from './game/citylights.js';
import {
  createCityCamera, attachDragPan, VIEW_DIR, PLAY_ZOOM, PHONE_PX_PER_UNIT, LOCO_PUNCH_HOLD, RIGHT,
} from './game/camera.js';
import { createLayout } from './city/layout.js';
import { VJUNCTION_CLASSIC, YJUNCTION_CLASSIC } from './city/yjunction.js';
import { createGround, KERB_H } from './city/ground.js';
import { MATROAD_CLASSIC, patchProc, tagProcSets } from './city/procmat.js';
import { createManholes } from './city/manholes.js';
import { createManholeSteam, createVentSmoke } from './game/manholesteam.js';
import { createAsphaltPatches } from './city/asphaltpatch.js';

import { createRiver, bridgeLines, bridgeSpan, deckHeightAt, waterEdges } from './city/river.js';
import { createGraffiti, planGraffiti, viaductOpen, hideGraffiti, GRAFFITI_CLASSIC } from './city/graffiti.js';
import { createHarbor } from './city/harbor.js';
import { createNorthPark } from './city/northpark.js';
import { createSouthShore } from './city/southshore.js';
import { createParkShore } from './city/parkshore.js';
import { createWestEdge } from './city/westedge.js';
import { createHorizon } from './city/horizon.js';
import { tickRiverWater, bindRiverDrawbridge, setWaterStyle } from './city/riverwater.js';
import { createDrawbridge, drawbridgeWalls } from './game/drawbridge.js';
import { createBoats } from './game/boats.js';
import { createHarborShips } from './game/harborships.js';
import { createBridge, jointParts, BRIDGE_NORMALS_CLASSIC } from './geometry/bridge.js';
import { edgeLotsOf, fogLineOf, planSwaps, layByOf, riverBendOf, sweepsOf } from './city/blockswaps.js';
import { createBuildings } from './city/buildings.js';
import { FENCES_MODE, planFences } from './city/fences.js';
import { createPlacedProps, STREET_KINDS } from './city/placedprops.js';
import { createFences } from './game/fencesmash.js';
import { HYDRANTS_MODE, planHydrants } from './city/hydrants.js';
import { bankFloor, planRiverwalk } from './city/riverwalk.js';
import { createHydrants } from './game/hydrants.js';
import { createProps, parkPlots, setAutumn, setHoliday } from './city/props.js';
import { createLeaves } from './game/leaves.js';
import { createTreeSway, TREE_SWAY } from './game/treesway.js';
import { BIG_HITS, hitForce } from './game/bighits.js';
import { createGrass, lawnMask, lawnTest } from './city/grass.js';
import { createCanopyFuzz } from './city/canopyfuzz.js';
import { createGarage, LANDMARK as GARAGE_LANDMARK } from './city/garage.js';
import { createBurgerJoint, SIGN_SPIN, LANDMARK as BURGER_LANDMARK } from './city/burgerjoint.js';
import { createVetClinic, VET_CLASSIC } from './city/vetclinic.js';
import { createDonutShop, DONUT_CLASSIC } from './city/donutshop.js';
import { createChainlink } from './city/chainlink.js';
import { createPoliceYard } from './city/policestation.js';
import { createHospitalBridge } from './city/hospital.js';
import { createRoboRun } from './game/roborun.js';
import { createRoboDepot } from './city/robodepot.js';
import { BASE as LOT_BASE } from './city/lots/kits.js';
import { createBillboard, BILLBOARD_CLASSIC } from './city/billboard.js';
import { createCrane, CRANE_CLASSIC } from './city/crane.js';
import { createPigeonLoft, PIGEONS_CLASSIC } from './city/pigeonloft.js';
import { createPigeonKeeper } from './game/pigeonkeeper.js';
import { createGraveyard, LANDMARK as GRAVEYARD_LANDMARK, wallFaces as graveWallFaces, WALL_DIMS as GRAVE_WALL } from './city/graveyard.js';
import { createWallBreak } from './game/wallbreak.js';
import { createExtraLife } from './game/extralife.js';
import { plantedCrowns } from './city/props.js';
import {
  createTraffic, placeCar, TRUCK_CHANCE, CLASSIC_CHANCE, TRUCK_LEN, TRUCK_W, laysPassRubber, copLaysRubber, SPEED,
  ROAD_Y, CAR_LEN, CAR_W, wheelAnchors,
  boostCruise, locoTuning, setLocoTuning, resetLocoTuning, locoRamp, LOCO_DEFAULTS, driftTaxi, kickDrift, driftHolds, DRIFT_CHAIN,
  onDriftLaunch, hopProgress, setSpinStyle, setBarrelRoll, setMegaFlip, setBridgeStunt, setPassTurnGate, setPassPace, setHopStyle, setBigAirStyle, setAirPhysics, setLeafAir, setBridgeAir, airProgress, megaFlipsAt, setFreeTraffic, setDodge, setOvertakeStyle, setPeek, setTaxiScatter, setSuspension,
  configureSignals, setGrip, setRunningLights, setRunningLightsAt, runningLightsAt, isLaneClosed, FISHTAIL_TIME,
  airborneHeight, setSlip,
} from './sim/traffic.js';
import { createCollisions, TAXI_HP, setCrush, setCrushSplash, impactDamage } from './sim/collisions.js';
import { createVanish } from './game/vanish.js';
import { createCrushSlowMo } from './game/crushslowmo.js';
import { createRollover } from './game/rollover.js';
import { createPolice, parkedCruiser } from './sim/police.js';
import {
  createFareSystem, cornerFor, intersectionCentre, kerbFor, setFareSeconds, getFareSeconds, isFareClockPinned, BURGER_PRICE, REPAIR_PRICE,
  gasPriceFor, GAS_PRICE,
  BOARD_SECONDS, MAX_STRIKES, RATING_FLOOR, ratingFor, SHIFT_SECONDS,
  setTapSites,
} from './game/fares.js';
import { createDebugPanel } from './game/debugpanel.js';
import { createDrawCallInspector } from './game/drawcalls.js';
import { createOverdrawView } from './game/overdraw.js';
import { createPhoneFrame } from './game/phoneframe.js';
import { createDriveThru } from './game/drivethru.js';
import { createGasBoost, GAS_BOOST_PRICE, GAS_RUSH, GAS_RUSH_DWELL } from './game/gasboost.js';
import { createBurgerRun } from './game/burgerrun.js';
import { createDepotRun } from './game/depotrun.js';
import {
  createBoost, BOOST_FARE_REWARD, BOOST_PARCEL_REWARD, BOOST_BURGER_REWARD, BOOST_DURATION,
} from './game/boost.js';
import { createBoostMeter } from './game/boostmeter.js';
import { bandPath as fuelBandPath, frontAt as fuelFrontAt, glintAt as fuelGlintAt, RIM as FUEL_RIM, CAP as FUEL_CAP, useClassicArc as useClassicFuelArc, useClassicGap as useClassicFuelGap, flameRadius as fuelFlameRadius, bendFlame as fuelBendFlame, flameAngle as fuelFlameAngle } from './game/fuelarc.js';
import { createImpact } from './game/impact.js';
import { createTaxiDamage, SMOKE_FRACTION, BOOT_FRACTION } from './game/taxidamage.js';
import { createHitCue, hitCueMode } from './game/hitcue.js';
import { createCarDamage } from './game/cardamage.js';
import { cashStackOn, createCashStack } from './game/cashstack.js';
import { createTaxiDoor } from './game/taxidoor.js';
import { flyEnergyToBoost } from './game/energybits.js';
import { createSkidMarks, createTyreTrail } from './game/skidmarks.js';
import { createTurf } from './game/turf.js';
import { createDust, DUST_ROAD_Y } from './game/dust.js';
import { createSpray } from './game/spray.js';
import { createCityEntry } from './game/cityentry.js';
import { createBlast, WRECK_STYLES, DEFAULT_WRECK_STYLE } from './game/blast.js';
import { createFlames } from './game/flames.js';
import { createSparks } from './game/sparks.js';
import { createRepairFx } from './game/repairfx.js';
import {
  createLocoFlame, setFlameStyle, tongueOutline, FLAME_FRAMES, FLAME_FRAME_TIME, FLAME_LAYER_SCALES, FLAME_LEN,
} from './game/locoflame.js';
import { createWreckage } from './game/wreckage.js';
import { createEjection, EJECT_CLOSING } from './game/ejection.js';
import { createWindshield } from './game/windshield.js';
import { createTape, createCrashReplay, REPLAY_SHOTS } from './game/replay.js';
import { CARRY_DRAG, carrySpeed, carryTravel } from './util/carry.js';
import { createFlyover } from './game/flyover.js';
import { createAirTrails } from './game/airtrails.js';
import { createSoundRings } from './game/soundrings.js';
import { createSoundPins } from './game/soundpins.js';
import { createChopper } from './game/chopper.js';
import { createPoliceHeli } from './game/policeheli.js';
import { createBirds, chooseRoosts } from './game/birds.js';
import { createDucks } from './game/ducks.js';
import { createHoopers } from './game/hoopers.js';
import { createNeighbors, planNeighbors, NEIGHBORS_CLASSIC } from './game/neighbors.js';
import { SCATTER, createTaxiWatch } from './game/scatter.js';
import { createRink } from './game/rink.js';
import { createBoombox } from './game/boombox.js';
import { createTubeMan } from './game/tubeman.js';
import { createCarWash, LANDMARK as CARWASH_LANDMARK } from './city/carwash.js';
import { createGasStation, LANDMARK as GAS_LANDMARK } from './city/gasstation.js';
import { roadsideKind } from './city/roadside.js';
import { createLTrain, planLTrain, LTRAIN_DIMENSIONS } from './game/ltrain.js';
import { courtRect } from './city/blacktop.js';
import { pondKeepOut, pondDist, POND_WATER_Y } from './city/pond.js';
import { createSkaters } from './game/skaters.js';
import { createClassicSkaters } from './game/skatersclassic.js';
import { skateRect, skateSolids, skateHeight } from './city/skatepark.js';
import { createClouds, CLOUDS_CLASSIC } from './game/clouds.js';
import { createCarGhosts } from './game/carghosts.js';
import { createRoadwork } from './game/roadwork.js';
import { createStreetProps, planParkBenches, planStreetProps, planSquareProps, SQUARE_KINDS, STREETPROPS_MODE } from './game/streetprops.js';
import { createFire } from './game/fire.js';
import { createAmbulance } from './game/ambulance.js';
import { createGarbage, planTrashPiles, PROP_KEEP_OUT } from './game/garbage.js';
import {
  planRampTrucks, createRampTrucks, rampTruckLaunches, rampTruckCapsules, parkRampTrucks, underRampTruck,
} from './game/ramptruck.js';
import { createPlow, PLOWED } from './game/plow.js';
import { createRoboTaxis, shiftRobos } from './game/robotaxi.js';
import { createRideShare } from './game/rideshare.js';
import { createRoboDebug } from './game/robodebug.js';
import { FLEET_LOOKS } from './geometry/robofleet.js';
import { createRace, WIN_PAY, LOSE_COST, TANK_FLOOR, COUNT_STEP, COUNTDOWN } from './game/race.js';
import { createPaparazzi } from './game/paparazzi.js';
import { CELEB_TIP, SPECIALS_OFF, FORCED as FORCED_SPECIAL, perShift as specialsPerShift } from './game/specialriders.js';
import { createSpeech } from './game/speech.js';
import { MARKER_BASE } from './game/faremarker.js';
import { createFlatbed } from './game/flatbed.js';
import { createBoxSpill, boxesFor } from './game/boxspill.js';
import { showRunEnd } from './game/runend.js';
import { showFrontPage, PHOTO_W, PHOTO_H } from './game/frontpage.js';
import { SHOP_PAGES, showShopPage, warmShopPage } from './game/shoppage.js';
import { headlineFor, CLOSE as CLOSE_MISS } from './game/headlines.js';
import { createPrinter, loadPressFonts } from './game/newsprint.js';
import { createShiftStrips, freshFor } from './game/shiftstrips.js';
import { createEventPrize, prizeHop } from './game/eventprize.js';
import { createGasCard, gasCardDue } from './game/gascard.js';
import { initGameCenter, submitArcadeScore } from './util/gamecenter.js';
import { createSnapshot, PHOTO, STILL_ASPECT } from './game/polaroid.js';
import { createSpotter, createShelf, createReel, wreckMoment, END_HOLD } from './game/highlights.js';
import { createReelShare, canFilm, SHARE_W, SHARE_H, SHARE_FPS } from './game/reelshare.js';
import { createReelFrame, REEL_W, REEL_H } from './game/reelframe.js';
import { createIris, IRIS_HOLD_MS, IRIS_SHUT_MS, IRIS_BLACK_MS } from './game/iris.js';
import { recordRun, lastName, clearScores, loadScores, SHIFT_TABLE } from './game/highscores.js';
import { loadLocoTuning, saveLocoTuning, clearLocoTuning } from './game/locostash.js';
import {
  TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_SIDE_PIPES, TAXI_ROCKET_PIPE, TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK,
  TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK, TAXI_SCALE,
  PARTS_HOLD,
} from './geometry/taxi.js';
import { createPartLoss } from './game/partloss.js';
import { createDaylight, DAY_SECONDS } from './game/daylight.js';
import { createPicker } from './game/pick.js';
import { createRiderFinder } from './game/riderfinder.js';
import { createTaxiFinder } from './game/taxifinder.js';
import { createTaxiMarker } from './game/taximarker.js';
import { createCargoChip } from './game/cargochip.js';
import { createChaseSiren } from './game/chasesiren.js';
import { createTutorial, LOCO_HINT_HOLD } from './game/tutorial.js';
import { createHail } from './game/hail.js';
import { createOpening, entryPath } from './game/opening.js';
import { createGlint } from './game/glint.js';
import { createWipe, IN_MS as WIPE_IN_MS } from './game/wipe.js';
import { createFarePointers, readSafeInsets } from './game/farepointers.js';
import { createSirenGlow } from './game/sirenglow.js';
import { createRobberyGlow } from './game/robberyglow.js';
import { createRouteLine, routePath, pointAlongPath, ROUTE_OPACITY, ROUTE_BLEND_DEFAULT, pathLook, pathPaint, setPathLook } from './game/routeline.js';
import { markOccluder } from './game/ssao.js';
import { BLOOM_DEFAULTS, markEmissive } from './game/bloom.js';
import { renderBudget, decideLooks, createRenderPath } from './game/renderpath.js';
import {
  propMaterial, setGlossCity, setGlossGlobal, PAINT_UNIFORMS, placeJunctionPaving,
  tuneRoadTexture,
  setLampSnow, SNOW_UNIFORMS, CLOUD_UNIFORMS,
} from './util/geo.js';
import * as difficulty from './game/difficulty.js';
import { PLAN_CLASSIC, carsFor, planned } from './game/shiftplan.js';
import { createWaves, quotaFor, timedQuotaFor, shiftClockFor, patrolsFor, BREATHER } from './game/waves.js';
import { createBreakEvents, EVENTS as BREAK_EVENTS } from './game/breakevents.js';
import { createLunchRush, LUNCH_VISIT } from './game/lunchrush.js';
import { createLookDeck } from './geometry/people.js';
import { createSantaRun } from './game/santarun.js';
import { createLetterHunt, letterBridges, letterStreets, HUNT_WORD, BUZZ_SECS } from './game/letterhunt.js';
import { createLetterWord } from './game/letterword.js';
import { PARCEL_COLOR } from './game/urgency.js';
import { DAYS, dayByKey, loadWeek, clearDay, resetWeek, spendBank, modeAtBoot, storyKept } from './game/days.js';
import { wallArmored, createTaxiParts, itemOn, partOf, REPAIR_ID } from './game/upgrades.js';
import { partsFromUrl, createGlove, landingKick } from './game/streetparts.js';
import { createMagnet } from './game/magnet.js';
import { createGoose } from './game/goose.js';
import { createOilSlick, createOilPuddles } from './game/oilslick.js';
import { createSquawk } from './game/squawk.js';
import { createPaintTrail } from './game/painttrail.js';
import { createSpook } from './game/spook.js';
import { createDisco, dancingAt } from './game/disco.js';
import { createFakeSiren, createSirenDrop } from './game/fakesiren.js';
import { createDog } from './game/dog.js';
import { createSlobber, drool } from './game/slobber.js';
import { createMohawk } from './game/mohawk.js';
import { createFez } from './game/fez.js';
import { burgerHatOn, hatDrop, DROP_TIME, HAT_CLEAR } from './game/burgerhat.js';
import { createBobbles } from './game/bobbles.js';
import { ROOF_BACK, DISCO } from './geometry/rooftoys.js';
import { createSlideSparks } from './game/slidesparks.js';
import { createEjector } from './game/ejector.js';
import { createJet } from './game/jet.js';
import { createGarageShop } from './game/garageshop.js';
import { createGarageVisit } from './game/garageroom.js';
import { createGarageBill } from './game/garagebill.js';
import { showDayCard } from './game/daycard.js';
import { createShiftBar } from './game/shiftbar.js';
import { createShiftMeter } from './game/shiftmeter.js';
import { createShiftPaper } from './game/shiftpaper.js';
import { createHeatMeter } from './game/heatmeter.js';
import { createItemSlot } from './game/itemslot.js';
import { createRideChip } from './game/ridechip.js';
import { createShiftDone } from './game/shiftdone.js';
import { createNearMissCard, nearMissScale, nearMissShot, rollShort, NEAR_BEATS, NEAR_EASE } from './game/nearmiss.js';
import { createShiftStart } from './game/shiftstart.js';
import { createHomeScreenTip } from './game/homescreen.js';
import { createTitleScreen, TITLE_CAM } from './game/titlescreen.js';
import { TITLE_WORDS, createTitleWords } from './game/titlewords.js';
import { titleTrack } from './game/titletrack.js';
import { kerbTraffic } from './game/titlespots.js';
import { bikeLines } from './city/markings.js';
import { BACKSTORY_VOICES, backstoryMode, backstoryVoiced, tellBackstory, wantsBackstory } from './game/backstory.js';
import { createTitleReel } from './game/titlereel.js';
import { splashCovers, SPLASH_SKIP_KEY } from './game/splash.js';
import { BACKDROP } from './game/backdrop.js';
import { createSettings, INKS, qualityOf, QUALITIES } from './game/settings.js';
import { createPause } from './game/pause.js';
import { createInspect } from './game/inspect.js';
import { createMatEdit } from './game/matedit.js';
import { createTuneSave } from './game/tunesave.js';
import { createMapShape } from './game/mapshape.js';
import { tagFx, createCleanView } from './game/cleanview.js';
import {
  findRoute, findRouteVia, findRouteOnto, findRouteAlong, planOrigin, crossingOrigin, carryOn, setBigAirRoute,
} from './game/route.js';
import { streetAt, routeDrives, STREET_TAP_MAX_DETOUR } from './game/streettap.js';
import { createPathDrag } from './game/pathdrag.js';
import { getActiveShot, getSeed, isSeedPinned, getRunSeed, getCarCount, getDifficultyPin, getDifficultyMode,
  getSafeMode, safeModeSource, getPixelRatioCap, getRenderScale, getSharpen,
  getDiagnostics, getParcelsPin, getRain, getStorm, getSquall, getSnow, getHoliday, snowAllowed, snowForced, getSquallRampClassic, getLightningClassic, getSnowClearClassic, getSkatingClassic, getSunRaysClassic, getWetTyres, getWreckStyle, getFall, getFoliageClassic, getWater, getUturnStyle, getCrt } from './util/shot.js';
import { createParcelSystem, TAP_MAX_DETOUR } from './game/parcels.js';
import { createRobbery } from './game/robbery.js';
import { createRadio, LOST_CALL, ROBBERY_CALL } from './game/radio.js';
import { createRadioCue, RADIO_CUE_LEAD } from './game/radiocue.js';
import { createDepotCall, DEPOT_CALL_LINE, DEPOT_CALL_DRIVE_LINE } from './game/depotcall.js';
import { createOrderTalk, HANDOVER_AT } from './game/ordertalk.js';
import {
  createPatrol, createPin, holdArrest, ramOf, ESCAPE_HOLD, SIGHT_HOLD,
} from './game/patrol.js';
import { createCopShout } from './game/copshout.js';
import { createRobberLine, ROBBER_LINES } from './game/robberline.js';
import { createBankJob } from './game/bankjob.js';
import { createCopLights } from './game/coplights.js';
import { createCashTrail, TRAIL_SCALE } from './game/cashtrail.js';
import { setCityOccluders, sightlineClear, buildHeightField, fieldHeight, heightAt } from './game/sightline.js';
import { createBootleg, COMBO_GAP_MS as BOOTLEG_GAP_MS } from './game/bootleg.js';
import { createSteer, decisionLane } from './game/steer.js';
import { createJoystick, KNOB_TRAVEL as STICK_TRAVEL, DEAD_ZONE as STICK_DEAD_ZONE, STICK_FEEL, STICK_MODES } from './game/joystick.js';
import { createFreeDrive, FREE_TUNING, PAD_STEER, boxDistance, buildingBoxes } from './game/freedrive.js';
import { QUARTER_VIEW } from './game/camera.js';
import { createDriveDebug } from './game/drivedebug.js';
import { createDriveTune } from './game/drivetune.js';
import { createGamepad, STICK_DEAD as PAD_DEAD } from './game/gamepad.js';
import { createKeySteer } from './game/keysteer.js';
import { askOrientation, orientClassic, installRotatePrompt } from './util/orientation.js';
import { createSteerLine } from './game/steerline.js';
import { createSteerTip } from './game/steertip.js';
import { createOvertakeCombo, OVERTAKE_GRACE } from './game/overtake.js';
import { createNewMove, createSeenFlag, MOVES, REPAIR, SHOW_DELAY } from './game/newmove.js';
import { demoMode } from './game/progress.js';
import { createUturnClip, pickStreet, clipKeys as uturnKeys, LANDS_AT as UTURN_LANDS } from './game/uturnclip.js';
import { createDriftClip, pickCorner, clipKeys as driftKeys, LANDS_AT as DRIFT_LANDS } from './game/driftclip.js';
import { createOvertakeClip, pickOvertakeStreet, clipKeys as overtakeKeys, LANDS_AT as OVERTAKE_LANDS } from './game/overtakeclip.js';
import { createRepairClip, clipKeys as repairKeys } from './game/repairclip.js';
import { SKYLINE_CEILING } from './city/buildings.js';
import { popHighlight, POP_TIME } from './game/selectpop.js';
import { createDiagnostics, describeGpu } from './game/diag.js';
import { createHitchLogger, getHitchLogger } from './game/hitch.js';
import { createPerfCapture, perfMark, perfPhase } from './game/perf.js';
import { warmFirstDraws, warmFirstDrawsInSteps, awaitPrograms } from './game/warmup.js';
import { createShadowCull } from './game/shadowcull.js';
import { createSplitShadow } from './game/splitshadow.js';
import { LOADER, warmStep, compileProgress } from './game/loadbar.js';
import { createBench } from './game/bench.js';
import { createSoak } from './game/soak.js';
import { createGovernor } from './game/governor.js';
import { onThermal } from './util/thermal.js';
import { createViewport } from './util/viewport.js';
import { isNative } from './util/platform.js';
import { tap as haptic, setHapticPrefs } from './util/haptics.js';
import { createSfx, DASH, MUSIC_FADE_AT_HINT } from './game/sfx.js';
import { attachContextRecovery } from './game/recovery.js';
import { isCityConnected, riverBanks, GRID_I, GRID_J, MAX_SPAN, lineX, lineZ, opposite, nodeX, nodeZ } from './city/grid.js';
import { installRoadPaint, createRoadBrush, brush as roadBrushState, roadViewKeep } from './game/roadpaint.js';
import { cityNetwork } from './city/roadnet.js';
import { PALETTE, color as paletteColor, roadsClassic } from './palette.js';
import { createPerfBot } from './game/perfbot.js';
import { FIXED_STEP, SEED_RANDOM } from './util/determinism.js';

// `?bot` — the scripted session for profiling (game/perfbot.js). Declared up here, ahead of the
// fare system and the robbery whose callbacks ask it about the bank, and built in `startRun`.
let perfBot = null;

// `?god` — nothing ends the run on its own: no damage from cars, walls or police rams, no rider strikes
// and no arrest (Tyler, 2026-12-24: "add a god mode … so we can test easier"). The hits still land —
// the bump, the sound, the shake — they just cost nothing. The shift's buzzer still ends a shift.
const GOD = new URLSearchParams(window.location.search).has('god');

// Caches the app shell so a Home Screen launch still opens with no connection — see public/sw.js.
// Skipped under `npm run dev`: Vite's dev server rewrites module URLs on every change, and a
// worker caching those responses would serve stale code back at the page mid-session. Production
// (`npm run build` + `preview`, or the real deploy) is a static bundle, which is what the worker
// is for.
//
// Skipped in the native shell too, and there the reason is sharper than "unnecessary". The .ipa
// already carries the whole bundle — there is no connection to survive the loss of — so the worker
// buys nothing, and what it costs is a cache that outlives an App Store update: the shipped files
// change under it while its `CACHE_NAME` does not, and a cache-first worker keeps serving the old
// build to a player who has already installed the new one. `public/sw.js` bumps that name by hand
// on the web, which works because a deploy is one atomic thing we control; an app update is not.
if (!import.meta.env.DEV && !isNative() && 'serviceWorker' in navigator) {
  // Caught, because a registration that fails (no connection for the update check) only costs
  // the offline copy, and left unhandled it would put the error panel over a game that is running.
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('sw: not registered', err));
  });
}

const shot = getActiveShot();
// One city (`CITY_SEED`), or `?seed=N` for another and `?seed=random` for a fresh one; shot mode
// always pins to a known layout so screenshots stay comparable. On the ~1-in-a-lot chance a random
// pair of park closures makes some corner unreachable, reroll until the router can plan any
// (from, to) — the fare loop depends on that never being false.
let seed = getSeed({ deterministic: Boolean(shot) });
const seedPinned = isSeedPinned({ deterministic: Boolean(shot) });
let layout;
let attempts = 0;
const PAIR_TRIES = 300;
while (true) {
  attempts += 1;
  // A random city also rerolls until it has its angled junctions (city/yjunction.js): a Y one side of
  // the river and a V catty-corner from it, which one seed in 70 has room for. A city turned down costs
  // about half a millisecond (300 rolls in Node on a desktop core: 25 ms in the middle, 160 at the 99th
  // percentile); past 300 tries, one load in 75, it settles for the Y, which 73% of seeds have. A pinned
  // seed keeps the city it names, with or without.
  const wanted = seedPinned || YJUNCTION_CLASSIC ? 0
    : attempts <= PAIR_TRIES && !VJUNCTION_CLASSIC ? 2
    : attempts <= PAIR_TRIES + 16 ? 1 : 0;
  layout = createLayout(makeRng(seed), { accept: (bends) => bends.length >= wanted, sweeps: sweepsOf(seed), bend: riverBendOf(seed), lots: edgeLotsOf(seed), bay: layByOf(seed) });
  if (layout && isCityConnected()) break;
  if (attempts > PAIR_TRIES + 32) throw new Error('city seed generator kept producing disconnected layouts');
  seed = (Math.random() * 0xffffffff) >>> 0;
}
setEdgeFogLine(fogLineOf(seed));   // before the trees and the grass, which keep out of the fog
planSwaps(layout, seed);    // the buildings put there by hand (city/blockswaps.js)
const runSeed = getRunSeed(seed, Boolean(shot));    // this run's situation — random unless pinned
// The courier layer: on in an ordinary run, off in shot mode, and `?parcels=0`/`?parcels=1` beats
// both — see getParcelsPin for why the default is not a constant.
const parcelsEnabled = getParcelsPin() ?? !shot;

// `?d=0..1` freezes the difficulty curve, so the late game can be looked at without playing ten
// fares to reach it. Applied before anything constructs, because the car count is read off the
// curve and the fare system budgets its first clock from it.
//
// A shot that is *about* a point on the curve carries its own pin, so `./shots.sh` reproduces it
// without every caller having to remember the query parameter. An explicit `?d=` still wins.
difficulty.pinDifficulty(getDifficultyPin() ?? shot?.difficulty ?? null);

// What this page asks a GPU for, gathered in one place so it can be read off the diagnostics
// panel and turned down from the address bar. `?safe` sets all four at their cheapest at once and
// each individual flag still overrides it — see the long note in `util/shot.js` for why a device
// that renders nothing can only be bisected this way.
// The player's settings, read this early because one of them is part of the renderer budget below:
// the Resolution choice is the pixel-ratio cap. Shot mode ignores it, so a stored 1.5 on the machine
// taking screenshots cannot soften every reference image.
const settings = createSettings();
// Demo mode (game/progress.js): every once-ever moment shows again, and nothing is written. Read
// live — it is a switch on the title screen's Settings page, flipped moments before Play.
const demo = demoMode();
// The tutorial tips, which Demo mode holds on: a demo is for showing the tips off.
const tipsOn = () => demo.on() || settings.get().tips;

// Joystick mode (the Settings page's hidden rows, `joystick` in game/settings.js): the player steers
// (game/steer.js, free driving below) rather than tapping a rider for the taxi to drive to. On by
// default since 2026-12-06; off is tap-a-rider. `?steer=` on the URL outranks the switch either way:
// `classic` is off, `free`, `rails` or `swipe` is on in that style. Off wherever nothing is holding
// the phone — a still, the headless bench and soak, the perf bot — all of which drive by routing.
// The one exception is `?bot&steer=free`: the perf bot in the landscape Joystick-mode view, still
// driving by route (`botSteers` below), so a capture measures the frame a Joystick player sees.
const botSteers = (() => {
  const params = new URLSearchParams(window.location.search);
  return params.has('bot') && ['free', 'rails', 'swipe', 'on'].includes(params.get('steer'));
})();
const steerOn = (() => {
  const params = new URLSearchParams(window.location.search);
  const asked = params.get('steer');
  if (asked === 'classic' || shot) return false;
  if (botSteers) return true;
  if (['bot', 'bench', 'soak'].some((k) => params.has(k))) return false;
  return asked ? true : settings.get().joystick;
})();
// Held sideways, whichever way the taxi is driven (util/orientation.js): the iOS app locks to
// landscape and a phone browser held upright is asked to turn. `?orient=classic` puts back the app
// held sideways only while steering, upright otherwise, and the web either way up. Not for a
// still or the headless bench, soak and bot, which pick their own viewport.
askOrientation(orientClassic() ? steerOn : true);
if (!orientClassic() && !shot
  && !['bot', 'bench', 'soak'].some((k) => new URLSearchParams(window.location.search).has(k))) {
  installRotatePrompt();
}
// Steered with the stick bottom left (game/joystick.js), the default; `?steer=swipe` reads swipes on
// the map instead, the first cut of the prototype (Tyler: "No swipe", 2026-11-24).
const fuelLimited = new URLSearchParams(window.location.search).get('fuel') === 'limited';
const steerStick = steerOn && new URLSearchParams(window.location.search).get('steer') !== 'swipe';
// Free driving (game/freedrive.js): the stick is a heading and the taxi a body, off the lanes
// altogether. The default under the stick; `?steer=rails` puts back the queued-turn steering.
const steerFree = steerStick && new URLSearchParams(window.location.search).get('steer') !== 'rails';
if (steerStick) document.body.classList.add('steer-stick');
// The stick and the pedals drawn as translucent white glass (Tyler, 2026-12-04: "make it kind of like
// translucent white so that it doesn't obscure as much of the screen"), in place of the dark blurred
// well and the NES discs — see `body.controls-glass` in index.html. `?controls=classic` keeps those.
if (steerStick && new URLSearchParams(window.location.search).get('controls') !== 'classic') {
  document.body.classList.add('controls-glass');
}
/** `routeTo` for the trips that drive themselves even when the player steers — see `routeTo`. */
// The trips that drive themselves hand the taxi back to the job they interrupted by routing at it
// (`handBack` in game/burgerrun.js and game/depotrun.js); steered, that job is the player's to drive,
// so a fare's or a package's own corner goes through the plain gate and plans nothing.
function scriptedRouteTo(target, opts = {}) {
  const job = fares.state.fares.some((f) => f.target === target || f.dropoff === target)
    || Boolean(parcels?.state.parcels.some((p) => p.target === target || p.pickup === target
      || p.dropoff === target));
  return routeTo(target, { ...opts, scripted: !job });
}
// The Difficulty row (Easy / Regular / Hard). Applied here, before the fare system budgets its first
// clock, and live from then on: a change takes effect from the next rider to spawn. `?difficulty=`
// pins it for the load and leaves the saved choice alone; shot mode holds Easy, so a stored Hard on
// the machine taking screenshots cannot move a reference image.
const difficultyPinned = shot ? 'easy' : getDifficultyMode();
difficulty.setMode(difficultyPinned ?? settings.get().difficulty);
// Only on an actual change of mode: any other setting moving would otherwise reset the tuning, and
// wipe whatever the ⚙️ panel's sliders had dialled in.
settings.onChange((v) => {
  if (!difficultyPinned && v.difficulty !== difficulty.getMode()) difficulty.setMode(v.difficulty);
});
const resolutionPinned = new URLSearchParams(window.location.search).has('dpr');
// The render scale (`?scale`, util/shot.js): Regular draws at 1.7x rather than 2x, with a sharpen
// on the way to the canvas (game/gpusharpen.js). Ultra's 3x is a look someone chose, and keeps it.
const renderScale = getRenderScale();
const resolutionOf = (values) => {
  const { resolution } = qualityOf(values);
  return renderScale && resolution === QUALITIES.regular.resolution ? renderScale : resolution;
};
const budget = {
  safe: getSafeMode(),
  // 'url' | 'android' | null — see `safeModeSource`. The panel reports it, because a budget the
  // player asked for and one the platform default imposed are different things to be looking at.
  safeSource: safeModeSource(),
  pixelRatioCap: getPixelRatioCap(getSafeMode() ? 1 : shot ? 2 : resolutionOf(settings.get())),
  // msaa, shadowMapSize, ao, bloom: the shared render path's (game/renderpath.js).
  ...renderBudget(),
  // The CRT screen (game/crt.js) — the game's alone, so not in the shared `renderBudget`.
  crt: getCrt(),
};
// The canvas is opaque unless `?opaque=classic`. Both renderers otherwise ask for a see-through
// drawing buffer (three's WebGPU backend defaults `alpha: true`; WebGLRenderer hardcodes
// `alpha: true` in its context attributes whatever it is passed), which makes the OS compositor blend
// the whole canvas over the page every frame rather than handing it to the display as an opaque
// layer. The compositor was ~28% of GPU time in a Metal trace on an iPhone (2026-11-22). The sky
// dome covers every pixel, so nothing was meant to show through anyway.
const OPAQUE_CANVAS = new URLSearchParams(window.location.search).get('opaque') !== 'classic';
// The Antialiasing setting, as it stood at launch (MSAA is a context attribute). `?msaa=` beats it,
// as `?dpr=` beats Quality, and shot mode keeps MSAA so screenshots don't depend on a saved setting.
if (!shot && !new URLSearchParams(window.location.search).has('msaa')) {
  budget.msaa = budget.msaa && settings.atLaunch().antialias;
}
// Occlusion is back on in the game itself (Tyler, 2026-11-29, with the render scale): the frame
// target it draws into is also what carries the bloom, the CRT screen and the rim line on WebGPU,
// and the 1.7x scale pays for it. Shot mode, the workshop and the lab keep #844's off; `?ao=` and
// `?safe` still decide.
if (!shot && !budget.safe && !new URLSearchParams(window.location.search).has('ao')) budget.ao = true;

// WebGPU has its own occlusion (game/gpuframe.js); the WebGL pass and its prepass stay off.
const gpuAo = GPU && budget.ao && !budget.msaa;
// Bloom rides the same target (game/gpubloom.js), so it is on where that is. Decided here, before
// the first material is built: every node material writes its glow or none does.
const gpuBloom = gpuAo && budget.bloom;
// The CRT screen wraps the frame's last pass (game/gpucrt.js), so it needs that pass too.
const gpuCrtOn = gpuAo && budget.crt;
if (gpuBloom) enableGlow();
if (GPU) Object.assign(budget, { gpu: true, ao: false, bloom: false, crt: false });
// WebGLRenderer only honours an opaque buffer if it is handed a context made that way: it reads
// `alpha` back off the context it is given, and asks for `alpha: true` on any it makes itself.
const glCanvas = !GPU && OPAQUE_CANVAS ? document.createElement('canvas') : null;
const glContext = glCanvas?.getContext('webgl2', {
  alpha: false, depth: true, stencil: true, antialias: budget.msaa,
  premultipliedAlpha: true, preserveDrawingBuffer: Boolean(shot), powerPreference: 'default',
}) ?? null;
// `?gputime`: timestamp queries on every pass, read back by `__taxi.gpuTime()` (WebGPU only). Off
// otherwise — the queries split passes a tile-based GPU would rather have left alone.
const GPU_TIME = GPU && new URLSearchParams(window.location.search).has('gputime');
const renderer = GPU ? new WebGPURenderer({ antialias: budget.msaa, stencil: true, alpha: !OPAQUE_CANVAS, trackTimestamp: GPU_TIME }) : new THREE.WebGLRenderer({
  ...(glContext ? { canvas: glCanvas, context: glContext } : {}),
  antialias: budget.msaa,
  // Three defaults the stencil buffer OFF since r163. The taxi's ghost outline stamps its mask
  // into it every frame (see geometry/ghostoutline.js); without the buffer the stencil test
  // silently passes everywhere and the "outline" fills the whole hull. Asked for regardless of
  // `?msaa` — the two ride in the same back buffer but they are not the same request, and a run
  // with multisampling off should still get its outlines.
  stencil: true,
  preserveDrawingBuffer: Boolean(shot),
});
// Safari refuses any WGSL function whose `var`s add up past 8 KB, and three declares one for every
// node it caches: see util/wgsllets.js.
if (GPU) installVarsToLets(renderer);
// Three's node builder asks the same type questions of the same nodes thousands of times per
// material, and that — not the GPU — is most of a WebGPU boot: see util/nodememo.js.
if (GPU && new URLSearchParams(window.location.search).get('nodememo') !== 'classic') installNodeMemo(renderer);
if (GPU && new URLSearchParams(window.location.search).get('shadertext') !== 'classic') installShaderText(renderer);
if (GPU && new URLSearchParams(window.location.search).get('fadeshader') !== 'classic') installFadeShader();
if (GPU && new URLSearchParams(window.location.search).get('normalshader') !== 'classic') installNormalShader(renderer);
perfMark('renderer');
// A switch to another app mid-load: on a phone the OS throws away the GPU work the load exists to
// do, and the city comes up missing whatever it was drawing at the time — so the warm-up holds
// while hidden and the page reloads on return (game/loadguard.js). A lost WebGPU device reloads the
// same way. `afterHidden` is filled in once the static shadow map exists, further down.
let afterHidden = () => {};
const loadGuard = createLoadGuard({ enabled: backgroundDropsGpuWork(), onReturn: () => afterHidden() });
if (GPU) {
  const lose = renderer.onDeviceLost.bind(renderer);
  renderer.onDeviceLost = (info) => { lose(info); loadGuard.deviceLost(info); };
}
// NOT `window.innerWidth/innerHeight`: on an installed iOS app those stop short of the physical
// bottom of the screen, and the strip the canvas doesn't cover shows as bare sky under the game.
// See util/viewport.js for the measurement that is actually right.
const viewport = createViewport();
if (GPU) {
  // Every node material writes display values itself (see `installNodeGrade`, game/gpufog.js), so
  // three is told there is nothing to convert: it then draws straight to the canvas instead of to
  // a target it copies across each frame, and blending happens where WebGL does it.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  await renderer.init();
  keepPipelines(renderer);
}
const gpuCapture = GPU ? createGpuCapture(renderer, { samples: budget.msaa ? 4 : 0 }) : null;
const gpuCrt = gpuCrtOn ? createGpuCrt(renderer, { still: Boolean(shot) }) : null;
const sharpenAmount = getSharpen();
const sharpenOn = sharpenAmount > 0 && budget.pixelRatioCap < 2;
// The comic-book ink (game/gpuink.js), in the look the Settings row picked. It lives in the frame's last pass, so
// it needs that pass; `?ink=classic` builds none of it, and `?ink=<look>` outranks the row.
const inkParam = new URLSearchParams(window.location.search).get('ink');
const inkOn = gpuAo && inkParam !== 'classic';
let gpuFrame = gpuAo ? createGpuFrame(renderer, { crt: gpuCrt, sharpen: sharpenOn ? sharpenAmount : 0, ink: inkOn }) : null;
inkState.on = inkOn;
// Where the taxi is and how far into Loco, for the ink's speed lines.
const inkScene = { x: 0, z: 0, rush: 0, time: 0 };
let inkPinned = Object.hasOwn(INKS, inkParam ?? '') ? inkParam : null;
// The render scale's sharpen: inside the occlusion's last pass where there is one (above), its own
// pass where the frame goes straight to the canvas. Decided at launch; a Quality change to Ultra
// mid-run leaves it on, which costs four taps a pixel and sharpens nothing much.
const gpuSharpen = GPU && !gpuFrame && sharpenOn
  ? createGpuSharpen(renderer, { amount: sharpenAmount, samples: budget.msaa ? 4 : 0 }) : null;
// A validation error on the device does not throw: the frame is just black from then on. Before
// the game is up the page reloads on WebGL (`fallBackToWebGL`), since a shader that failed to
// compile leaves its material undrawn whatever happens next. After, the frame's target is the
// newest and least travelled path here, so the first such error drops it (the city then draws
// straight to the canvas, without occlusion) and says what it was.
if (GPU) {
  renderer.backend.device?.addEventListener('uncapturederror', (event) => {
    if (fallBackToWebGL(`device: ${event.error?.message}`)) return;
    const wasFrame = Boolean(gpuFrame);
    gpuFrame = null;
    // The event lands between frames, with the frame's two attachments still set from `begin()`.
    // Left set, every pipeline after it was built for two targets and drawn into one.
    renderer.setMRT(null);
    renderer.setRenderTarget(null);
    gpuNote(`WebGPU error${wasFrame ? ', occlusion switched off' : ''}: ${String(event.error?.message).slice(0, 300)}`);
  }, { once: true });
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, budget.pixelRatioCap));
renderer.setSize(viewport.width(), viewport.height());
renderer.shadowMap.enabled = budget.shadowMapSize > 0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Named for the stylesheet: the title's intro blurs this canvas and no other (game/titlescreen.js).
renderer.domElement.classList.add('city-canvas');
document.body.appendChild(renderer.domElement);

// AO, painterly, the paint look, the rim and cloud shadows: all baked into the
// shader `propMaterial()` builds, so all decided here, before a single mesh exists. In
// game/renderpath.js because the model workshop's bench takes the same decisions.
decideLooks(budget, seed);
const aoEnabled = budget.ao;
// Which brush a static mesh wears (see PAINT_FRAGMENT): 1 buildings, 2 ground (lawns only).
const brush = (mesh, kind) => {
  mesh.material.userData.brush = kind;
  return mesh;
};
// AO, bloom and the CRT, and the order a frame runs them in — game/renderpath.js, shared with the
// workshop's bench.
const renderPath = createRenderPath(renderer, budget, {
  // Shot mode pins the CRT's flicker, so a still does not depend on when it was taken.
  still: Boolean(shot),
});
const { bloom } = renderPath;
// The ⚙️ panel's AO controls, whichever renderer draws it. Under WebGPU the WebGL prepass is off
// (`budget.ao` was cleared above) and the occlusion is gpuFrame's, so the panel was handed a dead
// pass and greyed its slider out on every WebGPU load. `hint` is what the panel says turns it on:
// WebGPU's occlusion is also off under MSAA, which `?ao=on` alone cannot fix.
const ao = !GPU ? { ...renderPath.ao, hint: '?ao=on' } : (() => {
  const state = { enabled: Boolean(gpuFrame), depth: false, strength: GPU_AO_STRENGTH };
  return {
    state,
    hint: budget.msaa ? '?msaa=off' : '?ao=on',
    setStrength(value) {
      state.strength = value;
      gpuFrame?.setStrength(value);
    },
  };
})();
// One interface for the panel and `__taxi.crt`, whichever renderer draws the screen.
const crt = gpuCrt ?? renderPath.crt;
// The weather. `?storm` runs a storm across the afternoon and back on a loop (game/storm.js);
// `?rain` is the same storm pinned at its peak. Either way the whole wet city is built up front —
// see game/rain.js — and `applyWeather` below turns each part of it up and down with the clock.
//
// The squall is the other kind of weather, and the default one: not the whole sky changing, but one
// rain cell crossing a sunny city (game/squall.js), `?squall=off` to drop it. An explicit `?squall`
// wins over the other two — they are both "the sky over everything" — but the *default* steps aside
// for either (`getSquall`). Run seed, so `?run=` replays the same crossings.
const squallFlag = getSquall();
const stormFlag = squallFlag ? null : (getRain() ?? getStorm());
const storm = stormFlag ? createStorm(stormFlag) : null;
const squallRng = makeRng(runSeed + 733);
// `?squallramp=classic`: the first front, which brought the shade, the rain and the lights in
// together. The graded one is described at `RAMP` in game/squall.js.
const squallRampClassic = getSquallRampClassic();
const squall = squallFlag ? createSquall({
  ...squallFlag, rng: () => squallRng.next(), ramp: squallRampClassic ? RAMP_CLASSIC : RAMP,
}) : null;
// The snowstorm (game/snow.js): in place of the squall for the whole run, on Story's Snow Day
// (days.js `snow`) or under `?snow`. `getSquall` already stood down for it. Its cover is compiled
// into the materials, so crossing between a snow day and a dry one is a reload (`snowMismatch`).
const snowFlag = getSnow();
const snowDay = Boolean(snowFlag);
// The holiday dressing goes by the calendar instead, December and January (`HOLIDAY_MONTHS` in
// util/shot.js) unless the Xmas mode row in Settings says otherwise, in every mode and whatever the weather: the fir, the lights, the rink, Santa and
// the hat. It used to come with the snow and so only on Story's Sunday. Built with the city, but it
// only changes between runs when that row was flipped, which costs one reload (`holidayMismatch`).
const holiday = getHoliday(settings.get().xmas);
// ...and the taxi wears a Santa hat for it (geometry/santahat.js), told before traffic builds the car.
setSantaHat(holiday);
// An Arcade run's weather (game/weather.js): a chain of spells — sun, the squall, or snow spreading
// from a corner — each rolled as the last runs out, on a clock that starts with the pedals (and again
// on Play again, once out of the garage). A held snow, at nothing until the clock brings it in, and no
// holiday dressing. Not under a pinned squall (a still); `?weather=classic` keeps the squall every
// run, `?weather=sun|squall|snow` pins the first spell. `?weatherfast` or the hidden Fast weather row runs the clock at `FAST`.
const weatherParam = new URLSearchParams(location.search).get('weather');
const weatherFastParam = new URLSearchParams(location.search).has('weatherfast');
// Run seed: the roll and the corner the snow sets off from are the situation.
const weatherRng = makeRng(runSeed + 367);
const weatherTurn = squall && squallFlag.pin === null && weatherParam !== 'classic'
  ? createWeatherTurn({
    fast: () => weatherFastParam || settings.get().fastWeather,
    pick: () => weatherRng.next(),
    kind: weatherParam,
  }) : null;
// `?snowclear=classic`: the flakes fall as thick round the taxi as anywhere else.
const snowClear = !getSnowClearClassic();
const snow = snowFlag ? createSnow({ ...snowFlag, clear: snowClear })
  : weatherTurn ? createSnow({ held: true, clear: snowClear }) : null;
const rain = createRain(renderer, {
  enabled: Boolean(storm || squall),
  mood: stormFlag?.mood,
  // The WebGPU lens is the frame's last pass while the glass is wet, so it draws the CRT screen.
  crt: gpuCrt,
});
if (squall) {
  // Sun rays in the cell's wake, as it passes (`SUN_RAYS` in game/rain.js); `?sunrays=classic` none.
  rain.attachSquall(squall, { sunRays: !getSunRaysClassic() });
  // A car's headlights come on as the cell reaches it — from a third of the way into the soft edge
  // — rather than across the city at once.
  // Headlights with the city's lights, half way through them — under the first front, with the rain.
  setRunningLightsAt(squallRampClassic
    ? (x, z) => THREE.MathUtils.smoothstep(squall.rainAt(x, z), 0.15, 0.5)
    : (x, z) => THREE.MathUtils.smoothstep(squall.lightAt(x, z), 0.3, 0.6));
}

// `?diag`. A no-op without the flag; with it, the one readout that can tell a lost context from a
// scene that submitted nothing from a scene that drew and came out black. See `game/diag.js`.
// `budget.ao` is the WebGL prepass, switched off above under WebGPU; the panel reports the AO that
// is actually drawing.
const diag = createDiagnostics(renderer, { enabled: getDiagnostics(), flags: GPU ? { ...budget, ao: gpuAo, bloom: gpuBloom, crt: gpuCrtOn } : budget });

// True once the GPU warm-up has finished and the run has started. `window.__taxi` is published
// before that (the warm-up is sliced over frames, game/warmup.js), so a tool drawing a line between
// "boot" and "the run" has to wait for this rather than for `__taxi` (tools/links.mjs).
let warmedUp = false;

const { scene, sun, hemi, sky, fog } = createScene({ shadowMapSize: budget.shadowMapSize });
// The overdraw view (game/overdraw.js): fragments shaded per pixel as a heat map, in place of the
// frame. `?overdraw` (tiled GPU, the phone's), `?overdraw=order` or `?overdraw=all`; the ⚙️ panel's
// Draw calls section switches it live. Inert until switched on.
const overdraw = GPU ? createOverdrawView({ renderer, scene }) : null;
{
  const want = new URLSearchParams(window.location.search).get('overdraw');
  if (overdraw && want !== null) overdraw.setMode(want === '' ? 'tiled' : want);
}
// Lightning in some of the squall's crossings (game/lightning.js): not under a pinned squall (a
// still would catch it or not at random), and `?lightning=classic` has none.
const lightning = squall && squallFlag.pin === null && !getLightningClassic()
  ? createLightning({ squall, rng: makeRng(runSeed + 739), scene }) : null;
gpuFrame?.setSun(sun);   // the rim line on the cars follows it (game/gpuframe.js)
// The shadow pass draws only the casters whose shadow can reach the view, instead of every caster on
// the island (game/shadowcull.js). `?shadowcull=classic` draws them all, as before.
const shadowCull = createShadowCull(scene, sun);
// The road paint's Road only and the inspect freeze take the HUD and the effects off — game/cleanview.js.
const cleanView = createCleanView(scene);
if (new URLSearchParams(location.search).get('shadowcull') === 'classic') shadowCull.setEnabled(false);
// Two shadow maps (WebGPU): the standing city drawn once at twice the resolution, and only what moves
// drawn every frame (game/splitshadow.js). `?shadowsplit=classic` is the one 2048² map that redrew
// the whole island every frame. `busy` is the classic entrance wave, which grows static geometry in
// its vertex shader — declared further down, so read through a function.
let frameCamera = null;
let islandShadow = null;   // half its width, kept while the garage borrows it
const splitShadow = GPU && sun.castShadow
  && new URLSearchParams(location.search).get('shadowsplit') !== 'classic'
  ? createSplitShadow(sun, {
    staticSize: Math.min(4096, budget.shadowMapSize * 2),
    dynamicSize: budget.shadowMapSize,
    // Whichever camera the frame is drawn through: fitted to the street's while the garage was up, the map
    // missed the room, and on WebGPU nothing in there had a shadow (2026-12-28).
    viewCamera: () => frameCamera ?? camera,   // declared further down
    busy: () => cityEntry.running() || Boolean(ltrain?.intro?.running()),
    // Touch screens draw the movers' map every other frame, except while the taxi is fast enough
    // for a frame-old shadow to show (above 1.25 x cruise: 2.7 px of lag at 30 fps; boost's 22.1
    // u/s would be 5.7 px). `traffic` is declared further down too.
    fast: () => (traffic?.taxi?.v ?? 0) > SPEED * 1.25,
  })
  : null;
if (splitShadow) shadowCull.skipStatic(splitShadow.isStatic);
// A frame in flight as the app left could have been the static map's one draw; see game/loadguard.js.
if (splitShadow) afterHidden = () => splitShadow.invalidate('back from hidden');

// The bloom composite, over the city and under every read-out.
renderPath.addOverlays(scene);

// The falling rain, and the two overlays that must stay out of its mirror pass.
rain.addTo(scene);
if (snow) scene.add(snow.flakes);
rain.hideInMirror(bloom.overlay, scene.getObjectByName('sky'));

// A GPU that takes the context away gets the budget turned down rather than the player getting a
// black screen for the rest of the run — see `game/recovery.js` for the two steps and why the
// split between them is where it is. Attached after the sun exists, since step one shrinks its
// shadow map.
attachContextRecovery({ renderer, sun, budget, onNotice: (text) => diag.note(text) });
// Steps the pixel ratio down when a warm phone starts dropping frames (Ultra never below 2x, Regular's
// 1.7x to 0.75 of itself), and back up
// once it can keep up again. `?governor=off` holds it where the budget put it. See game/governor.js.
const governor = createGovernor({
  renderer,
  budget,
  enabled: !shot && new URLSearchParams(window.location.search).get('governor') !== 'off',
  lowCapSteps: new URLSearchParams(window.location.search).get('govfloor') !== 'classic',
  thermal: new URLSearchParams(window.location.search).get('thermalgov') !== 'classic',
  onChange: (text) => diag.note(text),
  targetMs: () => 1000 / Math.min(60, frameRateCap()),
});
// In the iOS app, the phone's thermal state sets a floor on the governor's step (fair one step down,
// serious two) so it sheds heat before the GPU throttles; a browser never answers. See game/governor.js.
onThermal((state) => {
  diag.note(`thermal ${state}`);
  governor.heat(state);
});
// The Quality setting's resolution, live: the cap moves and the governor re-derives its ratio from
// it. Not while `?dpr=` pins it, nor under `?safe`, whose whole point is the cheapest budget. The
// frame-rate half needs nothing here: `frameRateCap` reads the setting every frame.
settings.onChange((v) => {
  const resolution = resolutionOf(v);
  if (shot || resolutionPinned || budget.safe || resolution === budget.pixelRatioCap) return;
  budget.pixelRatioCap = resolution;
  governor.reset();
  renderer.setPixelRatio(governor.ratio());
  // A ratio change resizes the canvas, which empties it — and this is usually changed from the pause
  // screen, where the city is drawn once and then left. Redraw it under the veil.
  stillDrawn = false;
});

/**
 * The one place the frame is drawn. Three callers reach it — the live loop, shot mode's single
 * render, and `__taxi.redraw()` — and the AO prepass has to run before every one of them or a
 * frozen shot renders against whatever the previous frame left in the texture.
 *
 * The main render is untouched by the pass in front of it: still the default framebuffer, still
 * its own MSAA, still its own stencil buffer for the ghost outlines.
 */
/**
 * One frame of the city. `cam` is the city camera unless the New Move card is filming its U-turn
 * clip through a camera of its own (game/uturnclip.js), which wants the whole frame — the AO, the
 * bloom, the haze — and not a lesser render of its own.
 */
/**
 * Three's own timestamp resolve *sums* each pass's begin-to-end, and on a tile-based GPU passes
 * overlap, so a frame with more passes reads longer whether or not it is: the first Mac run put
 * bloom at +21 ms that way. The span from the first pass's start to the last one's end is what the
 * frame actually took, so that is what this makes `resolveTimestampsAsync('render')` answer
 * (`span`), with the sum beside it. `?gputime` only; once per page.
 */
function spanTimestamps() {
  const pool = renderer.backend.timestampQueryPool?.render;
  if (pool && !pool.spanPatched) {
    pool.spanPatched = true;
    pool._resolveQueries = async function () {
      const offsets = [...this.queryOffsets.values()];
      const count = this.currentQueryIndex;
      this.currentQueryIndex = 0;
      this.queryOffsets.clear();
      if (!count || this.resultBuffer.mapState !== 'unmapped') return this.lastValue;
      const encoder = this.device.createCommandEncoder();
      encoder.resolveQuerySet(this.querySet, 0, count, this.resolveBuffer, 0);
      encoder.copyBufferToBuffer(this.resolveBuffer, 0, this.resultBuffer, 0, count * 8);
      this.device.queue.submit([encoder.finish()]);
      await this.resultBuffer.mapAsync(GPUMapMode.READ, 0, count * 8);
      const times = new BigUint64Array(this.resultBuffer.getMappedRange(0, count * 8));
      let start = null; let end = null; let sum = 0;
      for (const at of offsets) {
        const a = times[at]; const b = times[at + 1];
        if (!a || !b || b < a) continue;
        if (start === null || a < start) start = a;
        if (end === null || b > end) end = b;
        sum += Number(b - a) / 1e6;
      }
      this.resultBuffer.unmap();
      this.lastValue = { span: start === null ? 0 : Number(end - start) / 1e6, sum, passes: offsets.length };
      return this.lastValue;
    };
  }
}

function renderFrame(cam = camera) {
  frameCamera = cam;
  // `?perf`: everything `tick` did before this is the frame's `sim`; the passes name themselves.
  perfPhase('pre');
  // Casters whose shadow cannot reach this camera's view sit the shadow pass out (game/shadowcull.js).
  shadowCull.cull(cam);
  // The pass order lives in game/renderpath.js, shared with the workshop's bench; the weather and
  // the diagnostics are the game's own and ride in with it.
  if (GPU) gpuCompat(scene);
  try {
    // The overdraw view replaces the frame outright: a diagnostic picture, not an overlay.
    if (overdraw?.on()) {
      gpuCapture?.begin();
      overdraw.render(cam, gpuCapture?.target ?? null);
      return;
    }
    // With occlusion the city goes to the frame's own target and one triangle puts it on the canvas
    // (or on the capture target, headless); without, straight to wherever it is going.
    if (gpuFrame) {
      gpuCapture?.begin();   // sizes the capture target; the frame takes the renderer from here
      gpuFrame.begin();
      if (inkOn) gpuFrame.setInk(inkLookFor(inkPinned ?? settings.get().ink, cam !== camera), cam === camera ? inkScene : null);
      renderPath.render(scene, cam, { rain, rainLightsOn, diag });
      // Drops on the glass: while it is wet the frame ends in the lens's own target and the lens
      // puts it on the destination (`lensSource` in game/rain.js). Only on this path; without the
      // frame target (MSAA, or after a WebGPU error) the glass stays dry.
      const destination = gpuCapture?.target ?? null;
      const wetGlass = rain.lensSource();
      gpuFrame.end(cam, wetGlass ?? destination, { screen: !wetGlass });
      if (wetGlass) {
        renderer.setRenderTarget(destination);
        rain.renderLens({ from: wetGlass });
        renderer.setRenderTarget(null);
      }
      return;
    }
    gpuCapture?.begin();
    gpuSharpen?.begin();
    renderPath.render(scene, cam, { rain, rainLightsOn, diag });
    gpuSharpen?.end(gpuCapture?.target ?? null);
    gpuCapture?.end();
  } finally {
    shadowCull.restore();
  }
}

// Weather, ringing the island — see game/clouds.js. Scenery on the same terms as the aeroplane and
// the flocks, and placed by where it lands **on screen** rather than by where it is in the world:
// the one thing a cloud must never do under this camera is come over the city and sit on the taxi.
// Off since 2026-12-30 (Tyler: "I think we can remove the geo 3d clouds from the map"): the fog of war is the
// sky's edge now, and a solid cloud standing in it read as a second kind of cloud. `?clouds=classic` flies them.
// Run seed, like the flyover: which way the sky is moving today is part of the situation.
//
// Built here, out of order with the rest of the scenery, because the clock below tints it: the
// clouds are the one unlit thing in the sky and `daylight.apply()` is the only thing that moves
// their colour over a day.
const clouds = CLOUDS_CLASSIC ? createClouds(scene, makeRng(runSeed + 277)) : null;

// The clock that drives the sky. Parked at golden hour for now — the cycle works, but the night
// end of it needs more tuning before it earns its place, so it's off until the ⚙️ panel turns it
// on. Screenshots keep it frozen regardless: a rendered shot has to be reproducible.
const daylight = createDaylight({ sun, hemi, sky, fog, clouds });
daylight.setDayLength(DAY_SECONDS);
daylight.setCycling(false);
if (rain.grade) daylight.setGrade(rain.grade);
if (snowDay) daylight.setGrade(snow.grade);
// The squall's grade, and the snowstorm's laid over it as far as the weather has turned.
else if (weatherTurn) daylight.setGrade((look) => { rain.grade?.(look); snow.grade(look, weatherTurn.state.snow); });

/**
 * Hand the storm's three levels (game/storm.js) to everything that reads them. Every frame while a
 * storm is on, and once here so a pinned `?storm=` or `?rain` is in place before the first render.
 *
 * - `dark` grades the sky (through `daylight.apply`, which calls `rain.grade`), thickens the haze,
 *   switches the city's windows and lamps on one at a time, and puts the headlights on — all
 *   together over a short stretch of it, the way drivers do once it is properly gloomy.
 * - `rain` is the streaks, the splashes and the drops on the lens (inside `rain.setWeather`).
 * - `wet` is the ground's gloss and the mirror pass, and the grip: every car brakes softer on a
 *   wet road and plans its stops against the softer brake.
 */
// The taxi's own headlights (game/citylights.js), and the level every set of headlights is at. Both
// hoisted up here because the first `applyWeather` below runs before the taxi exists; the pair is
// built with the rest of the taxi's lamps and handed this level then.
let taxiHeadlights = null;
let runningLevel = 0;
// The taxi, for the squall's per-position grip and headlights — set once traffic exists.
let taxiNow = null;

/**
 * Switch the taxi's headlights to `level`, unless its nose is inside the depot. The cones reach
 * 5.4 units past the bumper and are drawn additive without writing depth, so with the taxi parked
 * behind a shut door they came straight out through it — a pool of light on the forecourt and two
 * glowing lamps seen through the curtain. A parked car has its lights off anyway, so they fade up
 * as the nose crosses the curtain on the way out (and down on the way back in), over 1.5 units.
 * Read off `garage.site` rather than the door's state so the answer does not depend on which of
 * the vignette, the depot run or the tip happens to be holding the door this frame.
 */
function setTaxiHeadlights(level) {
  if (!taxiHeadlights) return;
  const car = taxiNow?.();
  let inDepot = 0;
  if (car && garage) {
    const { curtainX, doorZ, doorW, bayX } = garage.site;
    if (Math.abs(car.z - doorZ) < doorW / 2 + 1 && car.x > bayX - 1) {
      const noseX = car.x + Math.cos(car.yaw) * TAXI_TAILPIPE_BACK;
      inDepot = 1 - THREE.MathUtils.smoothstep(noseX, curtainX, curtainX + 1.5);
    }
  }
  taxiHeadlights.setLevel(level * (1 - inDepot));
}
// How present the squall is, eased: a cell crossing the city greys the whole sky a little.
let squallPresence = 0;

/**
 * How near the cell is to the middle of the frame, for that grey: 1 with it overhead, 0 from
 * `SQUALL_NEAR` units outside its shade. The first front greyed the whole sky over 4s the moment a
 * cell came on outside a corner, wherever the player was — the grey arrived with nothing to explain
 * it, and then the rest of the storm arrived on top of it. Read by distance, it builds over ~30s
 * as the cell comes closer and goes the same way, which is the sky ahead of a storm darkening.
 */
const SQUALL_NEAR = 60;
function squallNearness(cell, c) {
  if (!cell.on) return 0;
  const d = Math.hypot(cell.x - c.x, cell.z - c.z);
  const far = cell.r * 1.18 + CELL_EDGE * squall.ramp.shadeOut + SQUALL_NEAR;
  return cell.strength * (1 - THREE.MathUtils.smoothstep(d, cell.r, far));
}

/**
 * The squall's half of `applyWeather`. Nothing here is city-wide except a faint grade while a cell
 * is on the map: the rain, the wet ground, the cloud shade and the city's lights all follow the
 * cell, through the uniforms `rain.attachSquall` wired up. What is left to do on the CPU is what
 * only one place can have — the grip under the taxi, the taxi's own headlights, and the drops on the
 * lens, which are on while the taxi is under the rain.
 */
function applySquall(dt) {
  squall.update(dt);
  if (lightning) CLOUD_UNIFORMS.uCellFlash.value = lightning.update(dt, snowCamera).flash;
  const turn = weatherTurn ? turnWeather(dt) : null;
  const { cell } = squall;
  const presence = squallRampClassic ? (cell.on ? 1 : 0) : squallNearness(cell, rain.centre);
  squallPresence += (presence - squallPresence) * Math.min(1, dt / 4);
  // The lens follows the taxi, not the frame: it is the taxi's windscreen. Before the taxi exists
  // (the opening, a still) it falls back to the ground under the middle of the frame.
  const c = taxiNow?.() ?? rain.centre;
  rain.setWeather({
    dark: SQUALL_GREY * squallPresence,
    rain: cell.on ? 1 : 0,
    wet: squall.state.maxWet,
    lens: squall.rainNear(c.x, c.z, LENS_REACH),
    lensWet: LENS_WET,
    lensDry: LENS_DRY_SQUALL,
  }, dt);
  if (taxiNow) {
    const t = taxiNow();
    setGrip(Math.min(THREE.MathUtils.lerp(1, GRIP, squall.wetAt(t.x, t.z)), turn?.grip ?? 1));
    setTaxiHeadlights(Math.max(runningLightsAt(t.x, t.z), turn?.lights ?? 0));
  }
  runningLevel = turn?.lights ?? 0;
  setRunningLights(runningLevel);
  setCityLights(turn ? SNOW_DARK * turn.snow : 0, dt);
  setHazeTop(fog, THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(HAZE_TOP, rain.mood.haze, SQUALL_GREY * squallPresence), SNOW_HAZE, turn?.snow ?? 0));
  daylight.apply();
  rain.setSunDir(sun.position);
  // Off the sun's own power, as the heli's searchlight reads night: no rays without a sun.
  rain.setSunRays(THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
}

/**
 * An Arcade run's weather (game/weather.js), a chain of rolled spells on top of the squall: the
 * squall closed through sun and snow, and its clock restarted each time a squall spell begins (so the
 * cell comes in from outside a corner); the snow spreading out from one corner and melting back — its
 * cover (`uSnowFront`, so the shader lays it deepest where it started), flakes around its edge,
 * tracks, sky and lights. Answers
 * what the squall's half folds in: the grip under the taxi, the headlights' level and how far the
 * snow's sky is in.
 */
const turnOut = { grip: 1, lights: 0, snow: 0 };
let squallOpened = 0;
function turnWeather(dt) {
  const w = weatherTurn.update(dt);
  if (w.running && w.opened !== squallOpened) {
    squallOpened = w.opened;
    squall.restart();
    squall.begin();
  }
  squall.close(w.closed);
  snow.state.level = w.depth;
  snow.state.fallScale = w.snow;
  SNOW_UNIFORMS.uSnowFront.value.set(w.front.x, w.front.z, SNOW_RATE / SNOW_SPREAD, SNOW_COVER_MAX);
  if (w.depth > 0) snowTracks?.();
  snow.update(dt, snowCamera, THREE.MathUtils.clamp(0.35 + 0.5 * hemi.intensity + 0.1 * sun.intensity, 0.35, 1), taxiNow?.(), viewport.height());
  // The grip and the slide off the cover under the taxi, as the squall's are off the wet under it.
  const t = taxiNow?.();
  const deep = t ? Math.min(1, weatherTurn.coverAt(t.x, t.z)) : 0;
  const plowed = deep > 0 && taxiPlowed();
  setSlip(plowed ? 0 : deep);
  turnOut.grip = THREE.MathUtils.lerp(1, SNOW_GRIP, deep);
  turnOut.lights = THREE.MathUtils.smoothstep(SNOW_DARK * w.snow, 0.25, 0.42);
  turnOut.snow = w.snow;
  setLampSnow(w.snow);
  snowBand?.(w.snow > 0.5);
  return turnOut;
}
// The route band's snow look (set once the band exists, below), switched as the snow comes and goes.
let snowBand = null;
/**
 * Start the weather's clock with the squall's, in Arcade only: Story has its own weather to keep.
 * `?weatherat=` steps it forward to that many seconds.
 */
function beginWeatherTurn() {
  if (!weatherTurn || runMode !== 'arcade' || weatherTurn.state.running) return;
  weatherTurn.begin();
  const at = Number(new URLSearchParams(location.search).get('weatherat'));
  if (at > 0) weatherTurn.seek(at);
}

/** How far the whole sky greys while a squall's cell is on the map — the rest of the city is sunny. */
const SQUALL_GREY = 0.2;

/**
 * Seconds for the lens drops to come in as the taxi drives under the squall, and to clear once it
 * drives out, and how far outside the rain's own edge they start. The storm's 12s dry-off left drops
 * on the glass a block into the sunshine; 1.5s and the rain's own footprint (#445) went too far the
 * other way — a cell crosses about once every 100s and covers part of the city, so the drops read
 * as gone. 5s lets them trail the taxi out of the rain, and `LENS_REACH` (a cell 20 ± 4 across its
 * core) widens the patch of city that catches them by about a block. A short ease in keeps them
 * from popping on at boost speed.
 */
const LENS_WET = 0.5;
const LENS_DRY_SQUALL = 5;
const LENS_REACH = 15;

/**
 * The snowstorm's half of `applyWeather`: one city-wide overcast, so everything here is a level.
 * The tyre tracks are pressed by `snowTracks`, which needs the traffic and so is set once it exists.
 */
let snowTracks = null;
// The bulbs on the rooflines and the fir (game/holidaylights.js), once the city exists.
let holidayLights = null;
// The camera, once it exists: the first `applyWeather` below runs before it does.
let snowCamera = null;
// Whether the taxi is on a lane the snowplow has just cleared (game/plow.js), once the traffic
// exists: no slide there.
let taxiPlowed = () => false;
function applySnow(dt) {
  snowTracks?.();
  holidayLights?.update(dt);
  setSlip(taxiPlowed() ? 0 : Math.min(1, snow.state.level));
  // The flakes dim with the light, so a dusk flake is not a white dot on a dark street.
  snow.update(dt, snowCamera, THREE.MathUtils.clamp(0.35 + 0.5 * hemi.intensity + 0.1 * sun.intensity, 0.35, 1), taxiNow?.(), viewport.height());
  const cover = Math.min(1, snow.state.level);
  setGrip(THREE.MathUtils.lerp(1, SNOW_GRIP, cover));
  runningLevel = THREE.MathUtils.smoothstep(SNOW_DARK, 0.25, 0.42);
  setRunningLights(runningLevel);
  setTaxiHeadlights(runningLevel);
  setCityLights(SNOW_DARK, dt);
  setHazeTop(fog, SNOW_HAZE);
  daylight.apply();
}

// The storm's one city-wide wetness, for the tyres (`groundWetAt`).
let stormWet = 0;
function applyWeather(dt = 0) {
  if (!snowDay) holidayLights?.update(dt);
  if (snowDay) { applySnow(dt); return; }
  if (squall) { applySquall(dt); return; }
  if (!storm) return;
  const w = storm.update(dt);
  stormWet = w.wet;
  rain.setWeather(w, dt);
  setGrip(THREE.MathUtils.lerp(1, GRIP, w.wet));
  runningLevel = THREE.MathUtils.smoothstep(w.dark, 0.25, 0.42);
  setRunningLights(runningLevel);
  // The taxi's own pair on the same level as the fleet's: dark in the sun, on once it is gloomy.
  setTaxiHeadlights(runningLevel);
  setCityLights(w.dark, dt);
  setHazeTop(fog, THREE.MathUtils.lerp(HAZE_TOP, rain.mood.haze, w.dark));
  daylight.apply();
  rain.setSunDir(sun.position);
}
applyWeather();

// Every generator draws from its own stream so that changing one system doesn't reshuffle the
// others — editing building code shouldn't move the parks. `layout` was already produced above
// so the connectivity guard could reroll before we spent time meshing.
// `markOccluder` is what puts a mesh into the AO depth prepass. The rule it enforces is that
// anything lit by `propMaterial()` has to be in there: a mesh that receives AO without casting it
// samples the occlusion of whatever stands behind it. See `game/ssao.js`.
// `roadView` keeps it on screen when the road paint's Road only hides the rest (game/roadpaint.js).
scene.add(inkAs(markOccluder(rain.wetGround(brush(roadViewKeep(createGround(makeRng(seed + 11), layout)), 2))), 'ground'));
// A few manhole covers in the streets (city/manholes.js). City seed, its own stream. Wet in the rain
// like the asphalt they sit in; not brushed, because iron under a road stroke reads as road.
// Seven or eight, three of them venting steam (game/manholesteam.js); `?manholes=classic` is the
// four or five that stood there before, with no steam.
const manholes = createManholes(makeRng(seed + 193),
  { classic: new URLSearchParams(location.search).get('manholes') === 'classic' });
if (manholes) scene.add(markOccluder(rain.wetGround(roadViewKeep(manholes))));
// The ground past the coast, for the fog of war to swallow — game/edgefog.js.
if (EDGE_FOG) scene.add(createEdgeFogFloor());

// The river, and the spans that get over it. Its own stream, like every other generator, so that
// moving a bridge cannot reshuffle a park.
//
// The water is **not** an occluder: `markOccluder` puts a mesh in the AO depth prepass, and the
// contract there is that anything lit by `propMaterial()` casts as well as receives. The channel's
// walls and parapets do both; the water is two units down at the bottom of a hole with nothing
// under it to crease, and putting a translucent surface in a depth prepass writes its depth over
// whatever it is meant to be seen through.
setWaterStyle(getWater());
const river = createRiver(makeRng(seed + 44), layout);
if (river) {
  scene.add(river.group);
  markOccluder(river.shell);
  if (river.ramps) markOccluder(river.ramps);
  if (river.sandbar) markOccluder(river.sandbar.mesh);

  const bridgeRng = makeRng(seed + 55);
  for (const line of bridgeLines()) {
    const span = bridgeSpan(line);
    // The lifting span is `game/drawbridge.js`'s: it needs its leaf as an object it can turn, not
    // as geometry merged into a static city mesh.
    if (span.kind !== 'fixed') continue;
    // Smooth so the deck lights off the arch's own normals rather than facet by facet; the parts that
    // should stay hard carry face normals (`BRIDGE_NORMALS_CLASSIC` in geometry/bridge.js).
    const mesh = new THREE.Mesh(
      createBridge(span, bridgeRng), patchProc(propMaterial({ smooth: !BRIDGE_NORMALS_CLASSIC })),
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // A deck is a shell a third of a unit thick that both casts and receives, which is the one
    // shape the sun's shadow map cannot separate from its own underside. See `sinkShadowCaster`.
    sinkShadowCaster(mesh);
    mesh.name = `bridge-${line}`;
    // Wet like the street either side of it, with the hump handed over so the carriageway still
    // reads as road two metres up — see `wetGround`.
    rain.wetGround(mesh, { deck: (x, z) => deckHeightAt(x, z).y });
    // Tyre tracks in the snow up on the deck too (Tyler, 2026-11-29): read the track map at any height.
    mesh.material.userData.snowDeck = true;
    scene.add(markOccluder(mesh));
  }

  // The joints where every bridge, the drawbridge included, meets the road (`jointParts` in
  // geometry/bridge.js). Road paint, so it receives shadows and never casts them. Its own stream.
  const jointRng = makeRng(seed + 58);
  const joints = bridgeLines().flatMap((line) => jointParts(bridgeSpan(line), jointRng));
  if (joints.length) {
    // Steel (the default) shines: the gloss material reads each vertex's `FINISH.METAL`. The classic
    // painted strips carry no finish and keep the plain one.
    const jointGeo = mergeGeometries(joints, false);
    const steel = !!jointGeo.attributes.aFinish;
    const jointMesh = new THREE.Mesh(jointGeo, steel ? propMaterial({ gloss: { geometry: jointGeo } }) : propMaterial());
    joints.forEach((part) => part.dispose());
    jointMesh.receiveShadow = true;
    jointMesh.name = 'bridge-joints';
    scene.add(markOccluder(rain.wetGround(jointMesh)));
  }
}
// The harbor at the river's east mouth: quays, yards, cranes and a moored ship, all outside the ring
// road (city/harbor.js). Its own stream. Null under `?harbor=classic`.
const harbor = createHarbor(makeRng(seed + 47));
if (harbor) scene.add(markOccluder(harbor.mesh));
// The big park past the north ring road, where the map ends (city/northpark.js). Its own stream.
// Null under `?northpark=classic`.
const northPark = createNorthPark(makeRng(seed + 53));
if (northPark) {
  scene.add(markOccluder(brush(northPark.mesh, 2)));
  scene.add(northPark.water);
  scene.add(northPark.fade);
}
// The ground between the north park and the seawall that now runs on north beside it
// (city/parkshore.js). Null under `?parkshore=classic`.
const parkShoreStrip = createParkShore();
if (parkShoreStrip) {
  scene.add(markOccluder(parkShoreStrip.mesh));
  scene.add(parkShoreStrip.fade);
}
// The harbor's rocky shore carried on round the south end, with a strip of park between the ring
// road and the water (city/southshore.js). Its own stream. Null under `?southshore=classic`.
const southShore = createSouthShore(makeRng(seed + 61));
if (southShore) {
  scene.add(markOccluder(southShore.mesh));
  scene.add(southShore.fade);
}
// Held onto for its `pad`: exactly one roof in the city carries a landing circle, and the
// helicopter below has to be told which one — see `choosePad` in city/buildings.js.
// The neighbors queue at the shop doors it finds (game/neighbors.js), so a dry city collects them too.
const stopPanes = rain.enabled || !NEIGHBORS_CLASSIC ? collectPanes() : null;
// The season, before anything plants a tree: the parks, the medians and the courtyards all grow the
// same broadleaf, and autumn is one fact about the whole city (`autumnBase` in city/props.js).
const fall = getFall();
setAutumn(fall, { classicColours: getFoliageClassic() });
// The holidays (`holiday`, by the calendar): the fir in the park where the statue stands (city/props.js).
setHoliday(holiday);
const city = createBuildings(makeRng(seed + 22), layout);
// The donut shop's site, or null (city/donutshop.js). Read this early because the street lamps,
// post boxes and bag piles below keep off its parked cruiser; built further down beside the vet.
const donutSite = DONUT_CLASSIC ? null : city.donut;
scene.add(markOccluder(city.mesh));
// The window frames: not occluders, on purpose (`frameMesh` in city/facade.js).
if (city.frames) scene.add(city.frames);
// The bank's patinated dome is a glossy mesh of its own, not part of the merged one (city/bank.js).
if (city.domeMesh) scene.add(markOccluder(city.domeMesh));
// The windows, on the same reflection as the cars' paint (`glassMeshes` in city/buildings.js).
// Not occluders: the wall a hair behind each pane already is.
for (const glass of city.glass) scene.add(glass);
// The high rises past the west ring road, the streets carrying on to them and the barricades shutting
// them off (city/westedge.js). Built before the panes are collected, so Rain Mode lights their windows
// too. Its own stream. Null under `?westedge=classic`.
const westEdge = createWestEdge(makeRng(seed + 59));
if (westEdge) scene.add(markOccluder(brush(westEdge.ground, 2)), markOccluder(westEdge.towers), ...westEdge.glass);
if (westEdge?.frames) scene.add(westEdge.frames);
// The northwest corner's asphalt skirt (`?westcorner=classic` drops the corner). Transparent, so not
// an occluder.
if (westEdge?.fade) scene.add(westEdge.fade);
// The city carrying on past the edge of the map and fading into the sky (city/horizon.js,
// `?horizon=classic` for the bare edge). Not an occluder and not in the entrance wave: it is the
// world the island stands in, so it is already there while the island builds itself.
const horizon = createHorizon(makeRng(seed + 63), sky.uniforms);
if (horizon) scene.add(horizon.mesh);

// Rain Mode's city lights — lit windows over the panes just built, and street lamps. A wet street
// is a mirror for lamps, and a daytime city has almost none. See game/citylights.js. Their own
// streams, so switching the rain on cannot move a building.
const cityFaces = stopPanes ? stopPanes() : [];
const paneFaces = rain.enabled ? cityFaces : null;
const litPanes = paneFaces ? litWindows(makeRng(seed + 391), paneFaces) : null;
if (litPanes) scene.add(litPanes);
// Held onto for the entrance animation below — the trees rise out of the parks the same way the
// buildings rise out of their lots — and for its `pond`: exactly one park in the city has water in
// it, and the ducks floating on it have to be told which one. Null on a city with no park big
// enough, which the chain below handles rather than guards against. See city/pond.js.
const props = createProps(makeRng(seed + 33), layout);
const propsMesh = props.mesh;
scene.add(markOccluder(propsMesh));
// The street lamps, built after the props so they can keep off the court, the skatepark and the
// pond — a park's lamp stands on its walk, and any of the three can run right up to it. A lamp
// pole once stood in the middle of a basketball court.
const lamps = rain.enabled
  ? streetLamps(makeRng(seed + 392), layout, entrances(paneFaces ?? [], city.bank), [...lampKeepOff(props), ...(donutSite ? [donutSite.carRect] : [])])
  : null;
if (lamps) {
  scene.add(markOccluder(lamps.posts), lamps.heads, lamps.pools);
  rain.hideInMirror(lamps.pools);
}
// Dark until the entrance wave has finished: the city arrives, then switches its lights on. Set
// once the wave exists, at the bottom of the scenery; read in `renderFrame`.
let rainLightsOn = null;
for (const mesh of [litPanes, lamps?.pools]) if (mesh) mesh.visible = false;
// The pond's water, which wears the river's surface and so rides outside the merge — and outside
// the AO prepass, for the river water's reasons (`pondWaterMesh` in city/pond.js). Null under
// `?water=classic`, whose flat fan is still in `propsMesh`.
if (props.pondMesh) scene.add(props.pondMesh);
// The wooden fences behind the café and beside the court, which the taxi drives through.
// What was put down or taken away by hand (`PLACED_PROPS`), over what each of the planners says.
const placedProps = createPlacedProps(seed, (x, z) => propFloor(x, z));
const fences = createFences(placedProps.settle(['fence'], planFences(layout, props, city.mesh), FENCES_MODE === 'on'), { roadY: ROAD_Y, airborne: airborneHeight });
scene.add(fences.group);

// The graveyard — the third block `createLayout` took out of the tower generator's hands. Scenery
// only: not tappable, nothing routes into it. `null` on `?graveyard=classic` or a city with no
// room, and nothing below needs to know. See city/graveyard.js.
// Built here rather than beside the depot and the burger joint because its tree has to be planted
// before the leaf cards below are dressed onto every tree, and its stones placed before the grass
// below keeps off them.
const graveyard = layout.graveyardBlock
  ? createGraveyard(layout.graveyardBlock, makeRng(seed + 131)) : null;
if (graveyard) {
  scene.add(graveyard.group);
  graveyard.meshes.forEach(markOccluder);
}
// Tufts of long grass on the same lawns, kept out of the furniture `createProps` just placed. Its own
// stream, so retuning the grass moves no tree. **Not** `markOccluder`: the AO prepass would draw
// every card as a solid quad. See city/grass.js.
// The edge lawns (north park, park shore, south shore) grow the same tufts in the same mesh, off
// a stream of their own and kept off the L's columns where it walks across them. The graveyard's
// lawn grows them last, off a third stream (`?gravegrass=classic` leaves it flat).
const lColumns = new URLSearchParams(window.location.search).get('ltrain') !== 'classic'
  ? (() => { const plan = planLTrain(); return plan ? plan.columns.map((a) => plan.world(a)) : []; })() : [];
const grass = createGrass(makeRng(seed + 122), layout, props, {
  rng: makeRng(seed + 123),
  // Thinned to nothing under the fog of war (`grassInFog`, game/edgefog.js).
  areas: [northPark?.grass, parkShoreStrip?.grass, southShore?.grass, ...(river?.sandbar?.grass ?? [])].filter(Boolean).map(grassInFog),
  avoid: (x, z, reach) => lColumns.some((c) => Math.abs(x - c.x) < LTRAIN_DIMENSIONS.FOOTING_W / 2 + reach
    && Math.abs(z - c.z) < LTRAIN_DIMENSIONS.FOOTING_W / 2 + reach),
}, graveyard ? { area: graveyard.grass, rng: makeRng(seed + 124) } : null);
// Wet under a squall like the lawn it stands in (`wetFoliage` in game/rain.js).
scene.add(rain.wetFoliage(grass.mesh));
// The same lawns as a test, for the tyres (`turfTyres` below).
// Two halves: every surface the lawn shader paints (`lawnMask`, so a new lawn is turf by being
// tagged), and the hand-listed lawns that predate the tag (`lawnTest`). Built after the ground and
// every park, which is everything with grass on it.
const LAWN_MASK_T0 = performance.now();
const onShaderLawn = lawnMask(scene);
const onListedLawn = lawnTest(layout, props,
  [northPark?.grass, parkShoreStrip?.grass, southShore?.grass, graveyard?.grass]);
const onGrass = (x, z) => onShaderLawn(x, z) || onListedLawn(x, z);
const LAWN_MASK_MS = performance.now() - LAWN_MASK_T0;
// Leaf cards round every tree crown — the parks', the medians' and the courtyard's — on the same
// terms as the grass. See city/canopyfuzz.js.
// Every tree in the city, whoever planted it (`plantedCrowns`, city/props.js) — so a new kind of
// tree can't come out without its leaves.
const canopyFuzz = createCanopyFuzz(makeRng(seed + 144), plantedCrowns());
scene.add(canopyFuzz.mesh);
// The basketball court's hoops, which ride outside the merged props mesh so the fare board's
// sightline field never sees them (see `courtParts`) — and the people shooting around on the court. Run seed for the players, like the ducks:
// where the court is is the map, who is out on it is the situation. Built here rather than beside
// the ducks because the entrance wave below has to be handed them. See city/blacktop.js and
// game/hoopers.js.
if (props.courtMesh) scene.add(markOccluder(props.courtMesh));
// The people playing in the parks get out of the taxi's way (game/scatter.js): one watch on the
// taxi, measured once a frame, shared by the hoopers, the skaters and the rink. `?scatter=classic`
// hands them none and the taxi drives through them.
const scatterWatch = SCATTER ? createTaxiWatch() : null;
const hoopers = createHoopers(scene, makeRng(runSeed + 313), props.court, { watch: scatterWatch });
// At the holidays the rink-shaped pond is frozen (city/pond.js) and people skate on it instead of
// ducks floating on it (game/rink.js). Run seed, like the ducks: who is out on the ice is the
// situation.
const frozenPond = holiday && props.pond?.shape === 'rink' ? props.pond : null;
const rink = createRink(scene, makeRng(runSeed + 353), frozenPond, { watch: scatterWatch, classic: getSkatingClassic() });
// And the boom box on the lawn beside it, playing to them. Where it stands is the map's
// (`planBoombox`, in the props stream without a draw); which notes it puts out is the run's.
const boombox = createBoombox(scene, makeRng(runSeed + 317), props.boombox);
// And the skatepark beside it, on the same two terms: its rail and coping ride outside the props
// mesh, and who is riding it is the run seed's. See city/skatepark.js and game/skaters.js;
// `?skater=classic` brings back the first cut's pair of riders (game/skatersclassic.js).
if (props.skateMesh) scene.add(markOccluder(props.skateMesh));
// `?skater=stiff` is the default rider in #461's pose, before it learned to bend.
const skaterFlag = new URLSearchParams(window.location.search).get('skater');
const skaters = (skaterFlag === 'classic' ? createClassicSkaters : createSkaters)(
  scene, makeRng(runSeed + 349), props.skatepark, {
    stiff: skaterFlag === 'stiff',
    // `?skatepush=classic`: no pushing — the rider only ever pumps, as it did before the kick.
    push: new URLSearchParams(window.location.search).get('skatepush') !== 'classic',
    // The session (2026-11-27, Tyler): a crew of two or three taking turns, coping grinds, sparks,
    // bails, deeper knees. `?skaters=classic` is the one rider before it.
    deep: new URLSearchParams(window.location.search).get('skaters') !== 'classic',
    // Grind sparks through the shared pool, built further down — only ever called from the frame
    // loop (the skaters' own warm-up throws none), by which time it exists.
    sparks: { burst: (...args) => sparks.burst(...args) },
    watch: scatterWatch,
    // Riders anywhere on the slab get out of the way: the taxi rides the ramps (`SKATE_RIDE` below).
    ramps: new URLSearchParams(window.location.search).get('skateride') !== 'classic',
  });

// The elevated train down the north-south arterial's median and west along the east-west one's
// (`?ltrainwest=classic`: straight on south; `?lroute=classic`: the east-west one only) — see game/ltrain.js. On by default
// since 2026-10-11 (Tyler); `?ltrain=classic` takes it out for comparison. Built here rather than beside the boats because the entrance wave below has to
// be handed it. Run seed: where the line runs is the arterial's, so the map's already; which way
// the first train goes and how long the line stands empty is the situation.
// The city opens already standing (Tyler, 2026-11-25): no buildings growing out of the ground, no L
// track being laid. The garage door is the opening shot. `?entry=classic` is the old entrance wave.
// Off, `createCityEntry` patches no material at all, which is the point: measured headless (WebGPU,
// seed 7), 25 fewer shader modules (247 -> 222) and ~0.8 s off `taxi:ready` (11.0 -> 10.2 s median).
const CITY_ENTRY = new URLSearchParams(window.location.search).get('entry') === 'classic';
const ltrain = new URLSearchParams(window.location.search).get('ltrain') !== 'classic' || shot?.atLTrain
  ? createLTrain(scene, makeRng(runSeed + 421), {
    // Wheel sparks through the shared pool, which is built further down — only ever called from
    // the frame loop, by which time it exists.
    sparks: { burst: (...args) => sparks.burst(...args) },
    // Headlights and tail lamps (2026-10-13, Tyler); `?trainlights=classic` runs it unlit.
    lights: new URLSearchParams(window.location.search).get('trainlights') !== 'classic',
    // Its own intro, bents then track (2026-10-13, Tyler); `?trainintro=classic` grows the whole
    // structure with the city's wave instead. Started and driven beside `cityEntry` below.
    // Off with the city's own entrance (`?entry=classic` brings both back).
    intro: CITY_ENTRY && new URLSearchParams(window.location.search).get('trainintro') !== 'classic',
  }) : null;

// The taxi's garage — the block `createLayout` took out of the tower generator's hands, and the
// subject of the opening vignette below. `null` on a city with nowhere to put one, which is a
// state the whole chain below handles rather than one to guard against here: no depot, no
// vignette, and the run opens the way it always did. See city/garage.js.
// `?depot=model` puts the 3D taxi on its roof in place of the cutout, `?depot=classic` the wrench.
const depotFlag = new URLSearchParams(window.location.search).get('depot');
const garage = layout.garageBlock
  ? createGarage(layout.garageBlock, makeRng(seed + 99), {
    sign: depotFlag === 'classic' || depotFlag === 'model' ? depotFlag : 'cutout',
    // `?depotneon=classic`: no blue tube round the roofline.
    trim: new URLSearchParams(window.location.search).get('depotneon') !== 'classic',
    // `?signflames=classic`: no tailpipe on the cutout and no backfire out of it.
    flames: new URLSearchParams(window.location.search).get('signflames') !== 'classic',
    // `?driveway=classic`: the forecourt in asphalt with its yellow guide lines.
    driveway: new URLSearchParams(window.location.search).get('driveway') === 'classic' ? 'classic' : 'paved',
    // `?garagelight=classic`: no amber lamp flashing beside the door while it is open.
    exitLamp: new URLSearchParams(window.location.search).get('garagelight') !== 'classic',
  })
  : null;
if (garage) {
  scene.add(garage.group);
  garage.meshes.forEach(markOccluder);
  // ...and tappable, on the burger joint's terms (see below): a damaged taxi sent back here is
  // repaired, by the opening vignette played backwards and forwards again. See game/depotrun.js.
  garage.group.userData.pickable = 'depot';
}
// The depot's office windows, lit with the rest of the city when night or a squall comes over — so
// only in a city with weather, like `litPanes`, and dark until the entrance wave is done the same
// way. `?depotwindows=classic` leaves them dark.
const depotPanes = garage && rain.enabled
  && new URLSearchParams(window.location.search).get('depotwindows') !== 'classic'
  ? switchedLights(garage.litWindows, 'depotWindows') : null;
if (depotPanes) {
  scene.add(depotPanes);
  depotPanes.visible = false;
}

// The burger joint — the second block `createLayout` took out of the tower generator's hands, and
// the one building in the city with something on it that moves. `null` on a city with nowhere to
// put one, exactly as the depot is, and handled the same way all the way down: no joint, no
// drive-through, and nothing else notices. See city/burgerjoint.js.
// `?driveway=classic` lays the drive-through's lot (and the depot's forecourt) in asphalt.
const burger = layout.burgerBlock ? createBurgerJoint(layout.burgerBlock, makeRng(seed + 111), {
  driveway: new URLSearchParams(window.location.search).get('driveway') === 'classic' ? 'classic' : 'paved',
}) : null;
if (burger) {
  scene.add(burger.group);
  // The shell and the lit windows, not the sign: `markOccluder` is the AO prepass, and a burger
  // turning three units above a roof has nothing under it to crease.
  burger.occluders.forEach(markOccluder);
  // ...and the whole joint is tappable, which is the secret: it sends the taxi through the
  // drive-through for a splash of boost (game/burgerrun.js). Tagged on the root group, so the walk
  // up the ancestors that `createPicker` already does answers for the shell, the lit windows and
  // the turning burger alike — a player aiming at this is aiming at the sign as often as not.
  //
  // No invisible hit box, unlike every fare marker on the board. Those are a few pixels of geometry
  // standing on a corner and their targets have to be *drawn* rather than raycast, with all the
  // trouble that brings (see `BILLBOARD` in game/camera.js). A building occupying most of a block is
  // 150px across at play zoom and already exactly the shape it looks like — and raycasting the real
  // mass is the one version that can never cover a marker the player can see past it.
  burger.group.userData.pickable = 'burger';
}
// The vet clinic: an ordinary shop `createBuildings` built and then picked out, with a dog's head on
// its roof and an OPEN sign in its window (city/vetclinic.js). Scenery only. Null on `?vet=classic`
// or a city with no shop that fits.
const vet = city.vet && !VET_CLASSIC ? createVetClinic(city.vet) : null;
if (vet) {
  scene.add(vet.group);
  markOccluder(vet.shell);
}
// The donut shop: another ordinary corner shop with a cake donut stood on its roof and a cruiser
// parked out front, two wheels on the kerb, bar dark (city/donutshop.js). Scenery only — the car is
// not in the traffic model and nothing drives into it, because it is parked clear of the lane.
const donut = donutSite ? createDonutShop(donutSite, { makeCruiser: parkedCruiser }) : null;
if (donut) {
  scene.add(donut.group);
  donut.occluders.forEach(markOccluder);
}
// The police station's lamps and its two parked cruisers (city/policestation.js); the building is in the city's mesh.
const policeYard = createPoliceYard({ makeCruiser: parkedCruiser, y: LOT_BASE });
if (policeYard) {
  scene.add(policeYard.group);
  policeYard.occluders.forEach(markOccluder);
}
// The robo-taxis' depot, past the north ring road, and the ramp down under it.
const roboDepot = createRoboDepot({ y: LOT_BASE });
if (roboDepot) {
  scene.add(roboDepot.group);
  roboDepot.occluders.forEach(markOccluder);
}
const chainlink = createChainlink(LOT_BASE);   // across the alley beside it
if (chainlink) scene.add(chainlink.mesh);
// The hospital's bridge over the street and its lit signs (city/hospital.js); its two buildings are in the city's mesh.
const hospital = createHospitalBridge({ y: LOT_BASE });
if (hospital) {
  scene.add(hospital.group);
  markOccluder(hospital.mesh);
}
// The rooftop billboards: the robo-taxi company's and the action movie's, on the widest flat roofs (city/billboard.js).
// Scenery only, and in the sightline field below, so no fare lands on a corner it hides. Null on
// `?billboard=classic` or a city with no roof that fits.
const billboards = BILLBOARD_CLASSIC ? [] : city.billboards.map((site) => createBillboard(site));
for (const board of billboards) {
  scene.add(board.group);
  board.solids.forEach(markOccluder);
}
// The construction crane: a mid-rise adding a storey, with a tower crane up through it swinging a
// beam about (city/crane.js). Where is the city's; where the beam goes is the run's. Scenery only,
// and its mast and jib are left out of the sightline field: a lattice is see-through. The storeys go in. Null on `?crane=classic` or a city
// with no roof that fits.
const crane = city.crane && !CRANE_CLASSIC ? createCrane(city.crane, makeRng(runSeed + 547)) : null;
if (crane) {
  scene.add(crane.group);
  crane.meshes.forEach(markOccluder);
}
// The pigeon loft on a low roof (city/pigeonloft.js), and who lives there: a keeper with a long pole
// and the birds they fly (game/pigeonkeeper.js). Where is the city's, when is the run's. Scenery only.
// Null on `?pigeons=classic` or a city with no roof that fits.
const loft = city.loft && !PIGEONS_CLASSIC ? createPigeonLoft(city.loft) : null;
const pigeons = loft ? createPigeonKeeper(city.loft, makeRng(runSeed + 971)) : null;
if (loft) {
  scene.add(markOccluder(loft.mesh));
  scene.add(pigeons.group);
}
// The roadside business — the fourth block `createLayout` took from the towers, a car wash or a gas
// station as the city seed rolls it (`?roadside=carwash` / `=gas` pins one) — and the inflatable tube man flailing on its corner, which is what
// it is there for. Scenery only: not tappable, nothing routes into it. `null` on
// `?roadside=classic` or a city with no room. See city/roadside.js. The tube man is
// not tappable either: 4.5 units of tall thin target is exactly the shape that steals taps from a
// marker up-screen of it (CLAUDE.md). Where he stands is the map's; how he flails is the run's.
const roadside = !layout.roadsideBlock ? null
  : (roadsideKind(seed) === 'gas' ? createGasStation : createCarWash)(layout.roadsideBlock, makeRng(seed + 141));
if (roadside) {
  scene.add(roadside.group);
  roadside.meshes.forEach(markOccluder);
  // The gas station's pylon, which leans when the taxi goes through it (`kickSign`): out of `meshes`
  // so the free-drive collider and the entrance wave leave it alone, but it still shades the AO.
  roadside.movers?.forEach(markOccluder);
}
// The gas station is tappable when it has a pump lane (`site.path`; `?gas=classic` and a block with
// a closed road have none): a tap sends the taxi through to fill up (`gasRun` below). On the root
// group, the burger joint's way, so the store, the canopy and the sign all answer.
const gasPump = roadside?.site.path ? roadside : null;
if (gasPump) gasPump.group.userData.pickable = 'gas';
// The buildings a tap answers on their real mass, handed to the fare board so no rider or drop-off
// pin is staked where its tap target would overlap one (`onTapSite` in game/fares.js). Measured
// here, at construction, before the entrance wave has scaled anything.
setTapSites(
  garage && new THREE.Box3().setFromObject(garage.group),
  burger && new THREE.Box3().setFromObject(burger.group),
  gasPump && new THREE.Box3().setFromObject(gasPump.group),
);
const tubeMan = createTubeMan(scene, makeRng(runSeed + 331), roadside?.site.tubeMan ?? null, roadside?.entry ?? null);
// Steam out of three of the manhole covers (game/manholesteam.js). Which covers is the city's (the
// plan marks them); which way the wind leans the plumes is too, on a stream of its own.
const manholeSteam = createManholeSteam(scene, manholes?.userData.spots, makeRng(seed + 194));
// ...and the smoke off the burger joint's grill, out of the vent on its roof, on the same wind.
const burgerSmoke = burger ? createVentSmoke(scene, burger.site.vent, { wind: manholeSteam.wind, clock: burger.entrySite.rand * 100 }) : null;

// Which kerb corners this camera can see, settled once now that everything permanent is standing.
// The board consults it when it places a marker — a rider, a drop-off ring or a courier pad on a
// corner with a tower in front of it is a job the player cannot find. See game/sightline.js, and
// `cornerSeen` in game/fares.js. Everything that can stand in front of a mark goes in: the towers,
// the trees, and the depot. Nothing transient does — a construction zone is 3 units of barrier and
// comes and goes, and the boards would have to be re-asked every time one moved.
const occluders = setCityOccluders(
  city.mesh, ...(city.domeMesh ? [city.domeMesh] : []), propsMesh, ...(garage?.meshes ?? []),
  ...(burger?.meshes ?? []), ...(graveyard?.meshes ?? []), ...(roadside?.meshes ?? []),
  ...(roadside?.sign ? [roadside.sign.shell] : []),
  ...(vet ? [vet.shell] : []), ...(donut ? [donut.sign] : []), ...billboards.flatMap((b) => b.solids),
  ...(crane ? [crane.solid] : []), ...(roboDepot ? [roboDepot.shell] : []),
);
// The same field is what the cars' paint reflects (`propMaterial({ gloss })`, util/geo.js).
setGlossCity(occluders, SKYLINE_CEILING);
// A few pieces of graffiti on walls the camera can see (city/graffiti.js), placed now because the
// sightline field above is what says which walls those are. One mesh; null on `?graffiti=classic`.
const graffiti = GRAFFITI_CLASSIC ? null : createGraffiti(planGraffiti({
  towers: city.towers,
  edges: river ? waterEdges() : null,
  bridges: bridgeLines().map((i) => { const s = bridgeSpan(i); return { x0: s.cx - s.outer, x1: s.cx + s.outer }; }),
  skatepark: props.skatepark,
  graveyard: graveyard ? graveWallFaces(graveyard.site) : [],
  columns: ltrain ? (() => {
    const plan = planLTrain();
    if (!plan) return [];
    return plan.columns.map((a) => ({ ...plan.world(a), ...plan.frame(a) })).filter((c) => c.x > lineX(0) && c.x < lineX(GRID_I)
      && c.z > lineZ(0) && c.z < lineZ(GRID_J)).map((c) => ({
      x: c.x, z: c.z, hx: c.hx, hz: c.hz, w: LTRAIN_DIMENSIONS.COLUMN_W, base: KERB_H,
      top: LTRAIN_DIMENSIONS.CAP_UNDERSIDE,
    }));
  })() : [],
  clear: sightlineClear,
  open: ltrain ? viaductOpen(planLTrain(), {
    under: LTRAIN_DIMENSIONS.DECK_UNDERSIDE - 0.3, top: LTRAIN_DIMENSIONS.DECK_TOP + 3.6,
    half: LTRAIN_DIMENSIONS.DECK_HALF_W + 0.4,
  }) : undefined,
}));
if (graffiti) scene.add(graffiti);
// Five to seven mended cuts in a side street's lane (city/asphaltpatch.js), its own stream, each one
// where the camera can see all of it — hence here, after the sightline field. Part of the road look,
// so `?roads=classic` leaves them out. The procedural asphalt (city/procmat.js) draws repair patches
// of its own in the road's shader, so where it runs (WebGPU, not `?matroad=classic`) these are left
// out too: a mesh and a draw call fewer (Tyler, 2026-12-04). The WebGL renderer still gets them.
const asphaltPatches = createAsphaltPatches(makeRng(seed + 197), {
  enabled: !roadsClassic() && !(GPU && !MATROAD_CLASSIC), visible: (x, z) => sightlineClear(x, 0.05, z),
});
if (asphaltPatches) scene.add(markOccluder(rain.wetGround(roadViewKeep(asphaltPatches))));
// The paved plaza goes to a random side-street junction the camera can see, on its own stream, now
// that the sightline field exists (`placeJunctionPaving`, util/geo.js). `?plazaspot=classic` keeps it
// on the one nearest the middle, which was beside the garage in most cities.
if (new URLSearchParams(location.search).get('plazaspot') !== 'classic') {
  placeJunctionPaving(makeRng(seed + 198), (x, z) => sightlineClear(x, 0.05, z));
}

// Density is on the difficulty curve, so the run opens at its bottom and the instanced meshes are
// sized for its top — an InstancedMesh cannot be resized once built. An explicit `?cars=N` beats
// the curve at both ends, the way `?seed=` beats a random city: a pinned density is a pinned
// density, and a tool that asked for one car should get one car for the whole run.
const pinnedCars = getCarCount(null);
// The rare classics — the convertible and the Westfalia (CLASSIC_CHANCE in sim/traffic.js).
// `?classics=classic` is the fleet without them; a number is the chance of each, so `?classics=0.3`
// puts several on the map to look at.
const classicsFlag = new URLSearchParams(window.location.search).get('classics');
const classicChance = classicsFlag === 'classic' ? 0
  : Number.isFinite(Number.parseFloat(classicsFlag))
    ? Math.min(0.5, Math.max(0, Number.parseFloat(classicsFlag))) : CLASSIC_CHANCE;
const traffic = createTraffic(
  makeRng(runSeed + 44), scene,
  pinnedCars ?? difficulty.carCount(0),
  pinnedCars ?? difficulty.carCount(Infinity),
  TRUCK_CHANCE,
  // At least one, so the flatbed (game/flatbed.js) always has a truck to load. See createTraffic.
  1,
  classicChance,
);
// Experiment: the stop bars are the only thing on screen that shows a signal, so hiding them
// leaves the traffic model obeying lights the player cannot see. Hidden by default while we look
// at the city without them; `?stopbars=on` brings them back for an A/B. `visible` rather than
// removing the mesh: the per-frame colour writes keep running and nothing else has to know.
traffic.barMesh.visible = new URLSearchParams(window.location.search).get('stopbars') === 'on';
// Experiment, the other half of the one above: with nothing on screen showing a signal, the
// signalised junctions run as all-way stops (see `stopSigns` in sim/traffic.js). `?lights=on` puts
// the sim back on the phase plan — pair it with `?stopbars=on` to see the lamps it is obeying.
if (new URLSearchParams(window.location.search).get('lights') === 'on') {
  configureSignals({ stopSigns: false });
}
// `reserved` is how the fare loop learns about the courier's corners without importing it. `parcels`
// is declared just below and this closure is only ever *called* from the frame loop, long after — the
// same forward reference `pathDrag`'s `canGrab` makes to `pause`.
// The combo meter (game/combometer.js): combos landed on a job build a multiplier, and the fare
// loop asks it for the verdict at the drop-off. Per ride by default; `?combo=run` keeps it across
// fares.
const combo = createComboMeter({ scope: comboScope(new URLSearchParams(window.location.search)) });
// `?combohits=classic`: a hit empties the meter in Joystick mode too (see the bump handler).
const comboHitsClassic = new URLSearchParams(window.location.search).get('combohits') === 'classic';
// The strikes read as a driver's star rating by default; `?rating=off` puts the three rings back.
// See RATING_START in game/fares.js.
const ratingOn = new URLSearchParams(window.location.search).get('rating') !== 'off';
// The run is a timed shift by default (SHIFT_SECONDS in game/fares.js); `?shift=classic` is the
// endless run, and `?shift=N` pins the length in seconds for tuning. Shifts rank on a table of their
// own (SHIFT_TABLE), which every read and write of the scores below goes through.
//
//
// The title's one Play is **Arcade**, the shifts (Tyler, 2026-12-25: "we're cutting story mode").
// `?story=classic` is the two ways to play that were picked there (Tyler, 2026-11-04): **Story** is the week — the shift is a
// day (game/days.js), with its own clock, an earnings target, a difficulty floor and its events —
// and **Arcade** is the endless run, ended only by a wreck, a bust or the rating, on the old score
// table. The pick is remembered (`MODE_KEY`), so Play again, which skips the title, plays the same
// mode. `?days=classic` is the plain five-minute shift in Story; `?day=mon` plays that day without
// saving the week (and implies Story); `?day=reset` sends the week back to Friday. No day in shot
// mode (a still has no week) or demo mode (which scripts its own robbery).
const weekStore = (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
const MODE_KEY = 'simtaxi.mode';
// The garage shop (Tyler, 2026-12-22): a visit goes inside, and what is bought there goes on the taxi
// and into how it drives. The stock is game/upgrades.js, the room src/garage/. `?garage=classic` is the
// flat $25 repair behind the door, and a taxi nothing can be bolted to.
const garageShopOn = new URLSearchParams(window.location.search).get('garage') !== 'classic';
// The garage opens between shifts only, repairs and all (`shopHours`). `?shophours=classic` is a garage open all run.
const shopHoursClassic = new URLSearchParams(window.location.search).get('shophours') === 'classic';
// The deck of cards sells a pack of two more parts; the menus before it (`?garageui=bill`, `?garageroom=classic`) roll dice.
const garagePack = new URLSearchParams(window.location.search).get('garageui') !== 'bill'
  && new URLSearchParams(window.location.search).get('garageroom') !== 'classic';
const garageParts = createTaxiParts(weekStore, { pack: garagePack });
// A stop at the gas station is a short speed boost (game/gasboost.js). `?gasboost=classic` sells fuel, as it did.
const gasBoost = new URLSearchParams(window.location.search).get('gasboost') !== 'classic' ? createGasBoost() : null;
// The drift's boost needs the chrome wheels (Tyler, 2026-12-28). `?driftboost=classic` pays it to every taxi, and
// so does `?garage=classic`, which has no shop to buy them in.
const driftBoostFree = !garageShopOn || new URLSearchParams(window.location.search).get('driftboost') === 'classic';
// The page that says what the chrome wheels do, as they are bought (game/shoppage.js): once a run (the coordinator's
// call, unanswered by Tyler, 2026-12-29). Not where they change nothing: every drift pays, or the taxi drives by the
// route, whose drift never asked for the wheels. `?driftpage=classic` buys them with nothing said.
const driftPageOn = steerFree && !driftBoostFree && new URLSearchParams(window.location.search).get('driftpage') !== 'classic';
let driftTaught = false;
// And the two items the player taps: the first time each is ever bought on this device, so nobody has to read it twice
// (the coordinator's suggestion, 2026-12-30). `?itemhelp=classic` buys them with nothing said.
const itemPagesOn = new URLSearchParams(window.location.search).get('itemhelp') !== 'classic';
const ITEMS_TAUGHT = 'simtaxi.itemstaught';
const itemsTaught = new Set((() => {
  try { return JSON.parse(weekStore?.getItem(ITEMS_TAUGHT) ?? '[]'); } catch { return []; }
})());
/** Which parts still have their page to come. */
const lessonDue = (id) => (id === 'tyres' ? driftPageOn && !driftTaught : itemPagesOn && id in SHOP_PAGES && !itemsTaught.has(id));
/** The pages to show for what was just bought, one after another (`onLesson`, game/garageroom.js). */
const shopLesson = (ids, save = true) => ids.filter(lessonDue).map((id) => {
  if (id === 'tyres') driftTaught = true;
  else {
    itemsTaught.add(id);
    if (save) try { weekStore?.setItem(ITEMS_TAUGHT, JSON.stringify([...itemsTaught])); } catch { /* shown again next time */ }
  }
  return (parent, on) => showShopPage(id, parent, on);
});
/** What the taxi drives by this moment: the parts bolted on, and what is in the tank. */
const taxiGear = () => {
  const gear = driftBoostFree ? { ...garageParts.gear(), kick: true } : garageParts.gear();
  return gasBoost?.gear(gear) ?? gear;
};
/** The boost's clock, and the places the sim and the flame read it off the car. */
function tickGasBoost(dt) {
  if (!gasBoost) return;
  const { taxi } = traffic;
  if (!taxi.staged) gasBoost.update(dt);
  const gear = taxiGear();
  taxi.motor = gear.top * gear.loco;
  taxi.gasBoost = gasBoost.active();
  document.body.classList.toggle('gas-boost', taxi.gasBoost);
}
// `?parts=glove,magnet` (or `all`): parts on the taxi without the shop, for testing (game/streetparts.js).
// Laid over whatever the shop fitted, every run, until the shop puts something else in the same spot.
const urlParts = partsFromUrl(window.location.search) ?? {};
/** Everything on the taxi this moment, the shop's parts and the URL's, a level each. */
let wornParts = {};
let extraLife = null;
// The one-use item it carries, and the slot that shows it (game/itemslot.js). One with `tap` in the stock goes off when
// the player taps the slot, through its line in ITEM_FIRE, which says whether it did. An item calls `startItem` with how much
// of it is left while it is going, if it goes on for a while, and `useItem` once, when it is used up.
const ITEM_FIRE = { oil: () => oil.fire(), siren: () => fakeSiren.fire() };
const itemSlot = createItemSlot(document.getElementById('item-slot'), { onTap: tapItem });
function tapItem() {
  if (fares.state.gameOver || hudAway || parked() || pause?.state.paused || replay?.active()) return false;
  return Boolean(ITEM_FIRE[itemOn(wornParts)]?.());
}
const startItem = (id, left = 1) => { if (itemOn(wornParts) === id) itemSlot.using(left); };
function useItem(id) {
  if (itemOn(wornParts) !== id) return;
  itemSlot.spend();
  garageParts.lose(id);
  wearParts();
}
const shopRng = makeRng(runSeed + 751);
/** Which break this is, to the shop: one offer stands for all of it. */
const shopBreak = () => (today ? `day ${today.index}` : `shift ${waves.state.wave}`);
/** The parts this run starts with, onto the taxi: the saved car in Story, a stock one in Arcade. */
function fitSavedParts() {
  driftTaught = false;
  garageParts.load(garageShopOn && runMode !== 'arcade' && !shot && !demo.on(), today !== null && !today.pinned);
  garageParts.put(urlParts);
  wearParts();
}
/** Put what is fitted on the drawn taxi, and in the places the sim reads it off the car. */
function wearParts() {
  const gear = taxiGear();
  wornParts = garageParts.parts();
  traffic.setTaxiParts(wornParts);
  itemSlot.show(itemOn(wornParts));
  extraLife?.rest();
  traffic.taxi.armor = gear.armor;
  traffic.taxi.monster = garageParts.level('monster') > 0;
  traffic.taxi.motor = gear.top * gear.loco;
  traffic.taxi.archAir = gear.archAir;
  traffic.taxi.noseReach = traffic.taxiNoseReach();
  traffic.taxi.sidePipes = garageParts.level('jet') ? TAXI_ROCKET_PIPE : garageParts.level('engine') ? TAXI_SIDE_PIPES : null;
}
/** The cash banked by earlier days, where this run may spend it: a pinned day neither has it nor saves. */
const bankedCash = () => (today !== null && !today.pinned && runMode !== 'arcade' ? loadWeek(weekStore).bank : 0);
/** Pay the garage: banked cash first, so the day's own till is the last thing touched. Answers what the till paid. */
function payGarage(amount) {
  const banked = bankedCash() > 0 ? spendBank(weekStore, amount) : 0;
  return fares.invest(amount - banked);
}
function planDay(mode) {
  const dayParams = new URLSearchParams(window.location.search);
  if (mode === 'arcade' || shot || demo.on() || dayParams.get('days') === 'classic' || dayParams.get('shift') === 'classic') return null;
  if (dayParams.get('day') === 'reset') { resetWeek(weekStore); garageParts.clear(); }
  const pin = dayByKey(dayParams.get('day'));
  const index = pin >= 0 ? pin : loadWeek(weekStore).day;
  return { index, pinned: pin >= 0, ...DAYS[index] };
}
function planShift(day, mode) {
  const raw = new URLSearchParams(window.location.search).get('shift');
  if (raw === 'classic') return null;
  const n = Number(raw);
  if (raw && Number.isFinite(n) && n > 0) return n;
  if (mode === 'arcade') return null;
  return day?.seconds ?? SHIFT_SECONDS;
}
// `?wave=N`: Arcade opens on shift N, for testing what arrives late (robo-taxis from 4). It always
// opens Arcade, whatever mode was played last, and the run is unranked. Not `?shift=`: Story owns that one.
const startWave = (() => {
  const n = Math.floor(Number(new URLSearchParams(window.location.search).get('wave')));
  return Number.isFinite(n) && n > 1 ? n : 1;
})();
let runMode = (() => {
  if (startWave > 1) return 'arcade';
  // A still and a scripted demo are neither: they keep the plain shift Story gives them.
  if (shot || demo.on()) return 'story';
  return modeAtBoot(window.location.search, weekStore);
})();
let today = planDay(runMode);
let shiftSeconds = planShift(today, runMode);
difficulty.setFloor(today?.floor ?? 0);
fitSavedParts();
let scoreTable = shiftSeconds === null ? undefined : SHIFT_TABLE;
const shiftScores = {
  load: (store) => loadScores(store, scoreTable),
  record: (run, store) => recordRun(run, store, scoreTable),
  clear: (store) => clearScores(store, scoreTable),
};
// Arcade's rider race (game/fares.js RACE_WAITING, Tyler, 2026-11-26): three riders on the kerb on
// different patience, robo-taxis visibly locking on and racing for them, and a rider passed over
// walking off free. Arcade only, live because the title picks the
// mode after this is built; `?riders=classic` is Arcade as it was.
const ridersClassic = new URLSearchParams(window.location.search).get('riders') === 'classic';
const riderRace = () => !ridersClassic && runMode === 'arcade' && !shot && !demo.on();
// Arcade survival (game/waves.js, Tyler, 2026-12-05): the race in waves — each a number of
// drop-offs, each on a bigger kerb and shorter clocks than the last, with a hidden tuner that leans
// on a player with room and eases off one who is struggling. `?arcade=classic` is the continuous
// race as it was.
const arcadeClassic = new URLSearchParams(window.location.search).get('arcade') === 'classic';
// The break between waves (waves.js BREAK_SECONDS, Tyler, 2026-12-05): "Shift 3 done!", a countdown
// with every clock held, then "Shift 4". `?wavebreak=classic` is the first cut: a four-second beat,
// the clocks running and a "Shift N" pop.
const waveBreakClassic = new URLSearchParams(window.location.search).get('wavebreak') === 'classic';
// Arcade's waves are *shifts* to the player (Tyler, 2026-12-05: "like a taxi driver has a shift"),
// counted on a notched bar with a mini taxi top centre and announced by compact cards
// (game/shiftbar.js). `?shiftbar=classic` brings back the "SHIFT 3  4 TO GO" text under the cash and
// the full-size cards. The code keeps calling them waves: Story already owns `shift` for its clock.
const shiftBarClassic = new URLSearchParams(window.location.search).get('shiftbar') === 'classic';
const shiftCard = (word, sub) => showDayCard(document.body, word, null, sub, { compact: !shiftBarClassic });
// Timed shifts (game/waves.js SHIFT_CLOCK, Tyler, 2026-12-24): no rider clocks, a two-minute clock
// and a quota per shift, the run a maximiser with a floor. `?timedshift=classic` is the per-rider
// clocks, strikes and tuner it replaced.
const timedShiftClassic = new URLSearchParams(window.location.search).get('timedshift') === 'classic';
const waves = createWaves({
  ...(waveBreakClassic ? { breather: BREATHER, holdClocks: false } : {}),
  timed: !timedShiftClassic,
  start: startWave,
});
const wavesOn = () => riderRace() && !arcadeClassic;
// A shift's start, end and miss as strips torn out of the newspaper (game/shiftstrips.js, Tyler,
// 2026-12-28), over the stopped city. `?shiftstrips=classic` is the two black screens and no strip on a miss.
const shiftStrips = !shot && !timedShiftClassic && !waveBreakClassic
  && new URLSearchParams(window.location.search).get('shiftstrips') !== 'classic'
  ? createShiftStrips() : null;
// When (performance.now) a missed shift's strip lands, or null.
let failStripAt = null;
// A finished shift says so and counts itself up, then a Shop button stands bottom centre for
// the rest of the break (game/shiftdone.js, Tyler, 2026-12-26). `?shiftdone=classic` is the compact
// card and no button. Timed shifts only.
const shiftDone = !shot && !timedShiftClassic && !waveBreakClassic
  && new URLSearchParams(window.location.search).get('shiftdone') !== 'classic'
  ? createShiftDone({ strips: shiftStrips, onShop: () => { shopDue = true; } }) : null;
// Shop has been pressed, and the jump waits for the taxi to be down on the road (`updateShiftDone`).
let shopDue = false;
// The shift whose break has had its visit, driven in or jumped to: the button does not come back in it.
let shopVisited = 0;
// Everything earned by the last shift's end, so the next can say what it made.
let shiftEarnedFrom = 0;
// Has this player ever finished a ride? A saved score says so for anyone who played before the flag.
const firstRideClassic = new URLSearchParams(window.location.search).get('firstride') === 'classic';
const rideFlag = createSeenFlag({ key: 'simTaxi.firstRideDone' });
const scoredBefore = [undefined, SHIFT_TABLE].some((table) => loadScores(undefined, table).some((e) => e.fares > 0));
const rodeBefore = () => rideFlag.get() || (scoredBefore && !demo.on());
// When (performance.now) the start screen of a shift that has just begun may come up, or null
// (game/shiftstart.js; built beside the shift bar, which it flies into).
let shiftStartDue = null;
// ...and that shift was started on the way out of the garage, so the screen comes up over its shut door
// with the taxi still inside (`leaveForShift`).
let shiftAtDoor = false;
// Shift 1 has been started by `beginFirstShift` and its strips are not up yet: `firstShiftComing`.
let firstShiftCued = false;
// Story's set pieces stay in Story (Tyler, 2026-12-05: "the bank robbery and the street racer, we
// shouldn't spawn these during arcade mode"). Arcade is the kerb and nothing else: no bank rider
// (so no robbery), no violet racer. Live, because the title picks the mode after this is built.
// `?arcadeevents=classic` lets both turn up in Arcade as they did.
const arcadeEventsClassic = new URLSearchParams(window.location.search).get('arcadeevents') === 'classic';
// Demo mode scripts a robbery of its own, and can be switched on from an Arcade title.
const storyOnlyEvents = () => runMode === 'arcade' && !arcadeEventsClassic && !demo.on();
// ...except off duty (Tyler, 2026-12-24: "in between shifts, we bring back the world events"): each
// break between timed shifts offers one of them (game/breakevents.js). `?breakevents=classic` is
// breaks with the garage and nothing else.
const breakEventsClassic = new URLSearchParams(window.location.search).get('breakevents') === 'classic';
// Which events this city can offer: the lunch rush needs the burger joint, Santa the holidays.
// `?lunchrush=classic`, `?santaevent=classic` and `?letterhunt=classic` leave one out.
const lunchRushClassic = new URLSearchParams(window.location.search).get('lunchrush') === 'classic';
const santaEventClassic = new URLSearchParams(window.location.search).get('santaevent') === 'classic';
const letterHuntClassic = new URLSearchParams(window.location.search).get('letterhunt') === 'classic';
const breakEvents = createBreakEvents({
  rng: makeRng(runSeed + 7401),
  names: BREAK_EVENTS.filter((name) => (name !== 'lunch' || (burger && !lunchRushClassic))
    && (name !== 'santa' || (holiday && !santaEventClassic)) && (name !== 'letters' || !letterHuntClassic)),
  shift: () => waves.state.wave,
  onBreak: () => !breakEventsClassic && storyOnlyEvents() && wavesOn() && waves.timed
    && waves.breakLeft(fares.state.elapsed) > 0,
});
const eventShut = (name) => storyOnlyEvents() && !breakEvents.open(name);
// The next shift starts as soon as the break has been used: an event taken and over, won or lost, or
// something bought in the garage (Tyler, 2026-12-26: "I want to kill the awk idle time after you repair
// your taxi and emerge with time on the clock"). Leaving the garage with nothing bought leaves the break
// running. `?breakend=classic` runs what is left of the 20 s after either.
const breakEndClassic = new URLSearchParams(window.location.search).get('breakend') === 'classic';
// How long an event's result gets before the shift's screen takes over: its card and its money.
const EVENT_BEAT = 2.5;
// ...and one with a newspaper of its own: out of time the clock springs open, the paper stops the game until a tap
// (game/shiftstrips.js `event`), and the rest, in sim time, is that paper gone before the next shift's lands.
const PAPER_BEAT = BUZZ_SECS + 0.6;
// A win's paper lets the last hand-over be seen first.
const WIN_BEAT = 0.9;
// ...and a delivered robber's starts once they are in a police car, if the player stays to watch: the arrest
// is the end of that event. About 11 s; driving off out of sight of it starts the beat there and then. This
// is the most it waits, and ARREST_START the most with nobody at the corner yet: no car goes into a junction
// the taxi is parked in.
const ARREST_WATCH = 14;
const ARREST_START = 8;
/** Has an off-duty event got the taxi? From the tap to the line, or to the drop-off, or its last pad. */
const offDutyEventOn = () => getaway() || Boolean(race?.active())
  || Boolean(lunchRush?.active()) || Boolean(santaRun?.active()) || Boolean(letterHunt?.active());
function callBreak(after) {
  if (breakEndClassic || fares.state.gameOver) return false;
  // Nothing else is offered in the beat.
  const called = waves.endBreak(fares.state.elapsed, after);
  if (called) breakEvents.take();
  return called;
}
/**
 * Exit, behind its black, with something bought: the next shift's screen comes up over the shut door once
 * the street has faded in, and the door waits for it to go (`holdDoor`). Tyler, 2026-12-28: "fade to black,
 * fade in, show the next round UI, then show the taxi leaving the shop". It came up after the drive out,
 * which it stopped dead. The shift's clock is held until the taxi is the player's (`holdFareClocks`).
 * False when there is no shift to start here, and the visit ends as it did.
 */
function leaveForShift() {
  if (!shiftStart || !callBreak(0)) return false;
  // `showWaveHud`'s cue, taken here.
  waveOnBreak = false;
  shiftAtDoor = true;
  shiftStartDue = performance.now() + WIPE_IN_MS;
  haptic('perfect');
  return true;
}
/** From Exit until that screen is sent off. */
const shiftHoldsDoor = () => shiftAtDoor && (shiftStartDue !== null || shiftStart.waiting() || roboIntro !== null);
let eventWasOn = false;
// Seconds left of ARREST_WATCH. The break's countdown stands still for them (`errand`).
let arrestWatch = 0;
/** Is there a robber on the corner with their hands up, in frame? */
const arrestInShot = () => {
  const figure = robbery?.arrest.figure();
  return Boolean(figure) && inShot(figure.x, figure.z);
};
/** Every live frame, after the events have had theirs: one that has just ended ends the break. */
function endBreakAfterEvent(dt) {
  const on = offDutyEventOn();
  // From the frame before it: the letter hunt pays for its first letter on the frame that starts it.
  if (on && !eventWasOn) { eventCashFrom = eventCashLast; eventWon = null; }
  eventCashLast = fares.state.money + fares.state.invested;
  if (eventWasOn && !on && callBreak(eventPaper ? PAPER_BEAT : EVENT_BEAT)) arrestWatch = ARREST_WATCH;
  eventWasOn = on;
  const late = arrestWatch < ARREST_WATCH - ARREST_START && robbery?.arrest.state.phase === 'converge';
  arrestWatch = arrestInShot() && !late ? Math.max(0, arrestWatch - dt) : 0;
}
/**
 * A new shift starts with no police on the road (Tyler, 2026-12-29: "we need to call off all the cops and
 * sort of like reset the game board"): no chase, no arrest still going on or junction held for it, no
 * cruiser half way across town, and the helicopter goes home with nothing to follow. The shift's own
 * patrols come in fresh, on the opening's cooldowns. Done while the city stands still under the shift's strips, so nobody sees them go.
 */
function callOffPolice() {
  if (getaway()) return;
  robbery?.callOff();
  patrols.forEach((p, k) => { p.reset(); p.state.cooldown += k * 12; });
  traffic.clearPolice();
  getawayPin.reset();
}
// Who a robo-taxi is after, filled in once the robo-taxis exist (they are built off the board, so
// after it). A locked rider's clock holds; `?riders=classic` lets it run.
let roboClaimOf = () => null;
// Which rider a robo-taxi is after goes unmarked (Tyler, 2026-12-28, from a playtest: "we can cut the
// robo taxi path lines and teal highlighted riders"): no route line per car, no cyan on the claimed
// rider or their off-screen mark, and no Snatched! for beating one there, since nothing says a robot
// was coming. `?roboclaim=classic` brings all of it back.
const roboClaimShown = new URLSearchParams(window.location.search).get('roboclaim') === 'classic';
// The rider magnet (shop part `magnet`, game/magnet.js): riders fly to the trunk and hang there.
const magnet = createMagnet({
  taxi: traffic.taxi, group: traffic.taxiGroup, mount: traffic.magnetFrame, rock: traffic.rockMagnet,
  fitted: () => wornParts.magnet > 0,
});
scene.add(magnet.beam);
const MAGNET_SPARK = new THREE.Color(PALETTE.magnetZap);
markEmissive(magnet.zap, 'flame');
markEmissive(magnet.beam, 'flame');
// The ejector seat (shop part `eject`, game/ejector.js): riders ride on the trunk, and leave it on fire.
const ejector = createEjector({
  taxi: traffic.taxi, group: traffic.taxiGroup, frame: traffic.seatFrame, fitted: () => wornParts.eject > 0,
  heightAt, setSeat: traffic.setTaxiSeat,
});
scene.add(ejector.stream);
for (const tongue of [...ejector.flame, ...ejector.blast]) markEmissive(tongue, 'flame');
// The rocket engine (shop part `jet`, game/jet.js): Loco Mode's fire off the trunk, in place of the plume.
const jet = createJet({ taxi: traffic.taxi, group: traffic.taxiGroup, ...traffic.taxiJet, fitted: () => wornParts.jet > 0, inks: () => locoFlame.materials.map((m) => m.color) });
for (const flame of traffic.taxiJet.flames) markEmissive(flame, 'flame');
// Hit hard enough, low enough, the taxi loses whichever of the three it has (game/partloss.js).
const partLoss = PARTS_HOLD ? null : createPartLoss({
  taxi: traffic.taxi, group: traffic.taxiGroup, load: traffic.trunkLoad, setLoose: traffic.setTrunkLoose,
  carried: () => (['magnet', 'eject', 'spoiler', 'jet'].find((id) => wornParts[id]) ?? null),
  busy: () => magnet.busy() || ejector.busy(),
  // Off the car's books at once, and still on the drawn one until it has landed.
  lose: (id) => { garageParts.lose(id); wearParts(); traffic.setTaxiParts({ ...wornParts, [id]: 1 }); },
  done: () => traffic.setTaxiParts(wornParts),
  roadY: ROAD_Y, maxHp: TAXI_HP,
  onTear: ({ at }) => {
    sparks.burst(at.x, at.y - 0.5, at.z, traffic.taxi.yaw + Math.PI, 14, 7);
    dust.burst(at.x, at.z, traffic.taxi.yaw + Math.PI, 8, 0.5);
    haptic('smash');
  },
  onLand: ({ at, speed }) => {
    sparks.burst(at.x, ROAD_Y + 0.1, at.z, speed, 6, 4);
    dust.burst(at.x, at.z, 0, 6, 0.35);
  },
});
// Shifts with robo-taxis leave fewer riders on the street (shiftplan.js `streetFor`), wherever robo-taxis do come.
const roboHails = ['robotaxi', 'shiftrobos'].every((name) => new URLSearchParams(window.location.search).get(name) !== 'classic');
const fares = tagFx(scene, () => createFareSystem(makeRng(runSeed + 55), scene, {
  race: riderRace,
  waves: () => (wavesOn() ? waves : null),
  taxiHealth: () => Math.max(0, traffic.taxi.hp / TAXI_HP),
  magnet,
  ejector,
  dancingAt,
  clockHeld: (fare) => !ridersClassic && Boolean(roboClaimOf(fare)),
  hailer: roboHails ? () => robotaxis?.hailer() ?? null : null,
  rating: ratingOn,
  god: GOD,
  // When the next rider turns up around a drop-off — BEAT_WEIGHTS in game/fares.js.
  beatRng: makeRng(runSeed + 57),
  // Who is carrying luggage — LUGGAGE_SHARE in game/fares.js.
  luggageRng: makeRng(runSeed + 58),
  specialRng: makeRng(runSeed + 59),
  chromies: () => taxiGear().kick,
  looksRng: makeRng(runSeed + 60),
  shift: shiftSeconds,
  target: today?.target ?? null,
  // Santa (game/fares.js, SANTA_PAYOUT) is about for the holidays (`holiday`, December and January).
  santaOn: () => holiday,
  breakBank: () => breakEvents.open('bank'),
  // The race from the tap to the line, the getaway to its drop-off (and the arrest there), the garage from the door in.
  errand: () => offDutyEventOn() || arrestWatch > 0 || prizeHolds() || Boolean(opening?.visiting()),
  bankOpen: () => !eventShut('bank') && (today === null || today.bank !== 'off'),
  // The bank rider's coin loads with every one who rides — BANK_ROBBER_STEP in game/fares.js.
  risingOdds: new URLSearchParams(window.location.search).get('robberyodds') !== 'classic',
  // Demo mode: every bank rider is the robbery, whatever BANK_ROBBER_ALWAYS says. Read live, since
  // the switch is in Settings and flips mid-session.
  forceRob: () => demo.on() || today?.bank === 'force' || Boolean(perfBot?.wantsBank()),
  // ...and the bank rider is the first spawn after BANK_MIN_DELIVERED rather than a 30% chance,
  // so the robbery comes up inside the first four rides.
  forceBank: () => demo.on() || today?.bank === 'force' || Boolean(perfBot?.wantsBank()),
  reserved: () => parcels?.occupiedSpots() ?? [],
  judgeRun: () => combo.judge(),
}));
// The package courier — see game/parcels.js. Its own stream off the run seed, so adding this layer
// does not reshuffle where every rider spawns. `?parcels=0` turns it off.
//
// 255 rather than the 233 this shipped on: the helicopter landed on main using 233 too, and the merge
// resolved both files cleanly while leaving two systems drawing the *same* sequence — `makeRng` is
// seeded, so equal offsets are not independent streams, they are identical ones. `tools/probe.mjs`
// now asserts every offset in this file is distinct, because nothing about the collision was visible:
// no crash, no failing check, just a package board silently correlated with a helicopter.
//
// `foodPickups` are the two food shops' own corner junctions, and they are the whole of what that
// module knows about the city: a burger order is collected at the joint's, a donut order at the donut
// shop's, and nowhere else (see game/parcels.js). For the joint, the
// **+X+Z** corner of the joint's block, because `cornerFor` puts a kerb pin on the −X−Z side of its
// junction — so junction (bi + 1, bj + 1) is the one whose pin stands on the joint's *own* slab
// rather than across the road from it. It is also the corner the drive-through's exit crosses, which
// is as close to "at the window" as a mark on a junction can be. A city that failed to place a joint
// (`chooseBurgerBlock` can come back empty) passes null, and its food all comes from the other shop.
const parcels = parcelsEnabled
  ? tagFx(scene, () => createParcelSystem(makeRng(runSeed + 255), scene, {
    foodPickups: {
      food: burger ? { i: burger.site.bi + 1, j: burger.site.bj + 1 } : null,
      // The donut shop's own corner, which city/donutshop.js works out the same way (`pickup`).
      donut: donutSite?.pickup ?? null,
    },
    towardHud: towardCargoDock,
  }))
  : null;
// The lunch rush, an off-duty event (game/lunchrush.js): through the drive-through for a load of orders, then
// to the people waiting for them all over town before they go cold.
const LUNCH_LOOKS = 10;
const lunchRush = burger && !shot && !lunchRushClassic
  ? createLunchRush({
    scene,
    rng: makeRng(runSeed + 7411),
    pickup: { i: burger.site.bi + 1, j: burger.site.bj + 1 },
    window: { x: burger.site.wall.x1, z: burger.site.pickupZ },
    look: createLookDeck(makeRng(runSeed + 7412), LUNCH_LOOKS, { strange: 0 }).next,
    classic: new URLSearchParams(window.location.search).get('lunchdrive') === 'classic',
  })
  : null;
// Santa's sleigh, the holidays' off-duty event (game/santarun.js): a present on a corner near the
// taxi, then the sleigh over the city throwing presents into the snowy streets.
const santaRun = holiday && !shot && !santaEventClassic
  ? tagFx(scene, () => createSantaRun({ scene, rng: makeRng(runSeed + 7421) }))
  : null;
// Seconds since the taxi's flourish was fired, or null when it is not running. See the frame loop —
// it lights the whole car for the length of a select pop.
//
// Three things fire it, and they are the same claim about the car: *this one, here*. A courier box
// landing in it is an acknowledgement that the thing arrived; the camera riding back to it (see
// `panToTaxi`) is a player who had lost the car being handed it again, at the moment it lands in
// frame; and a tap on the car itself (the picker, below). Reusing one flourish rather than
// inventing a second is the point — the player learns the gesture once.
//
// Its own clock rather than `fares.state.elapsed`, which it used to be stamped against: the fare
// loop is held through the opening and the first-rider beat (`fareLoopHeld`), so its clock stands
// still there — and that is exactly when new players tap the car. A flash stamped on a stopped
// clock never retires, and the taxi stayed lit until the first rider was picked up.
let taxiFlashAge = null;
const flashTaxi = () => { taxiFlashAge = 0; };
// The drive-through, if the city has a joint to run one. Given the cars array for the same reason
// the police cruiser is: it has to see who is on the road it is pulling cars off and back onto.
// On the **run** seed rather than the city's — which cars stop for lunch is part of the situation,
// not part of the map. See game/drivethru.js.
const driveThru = burger
  ? createDriveThru({ site: burger.site, cars: traffic.cars, rng: makeRng(runSeed + 311) })
  : null;

// ...and the player's own trip through it, which is the tap on the joint. It owns the route to the
// mouth and what happens to the job the detour interrupted; the lot itself drives the taxi exactly
// as it drives everybody else. See game/burgerrun.js.
//
// `routeTo` is a hoisted function declaration further down this file, and the two callbacks below
// are only ever *called* from the frame loop — the same forward reference `fares`'s `reserved`
// closure makes to `parcels`.
const burgerHats = burgerHatOn();
// The burger hat is paid for at the window and comes down as the taxi gets out from under the awning, which it would fall
// through. `hatFall` is the seconds since it was let go of.
let hatDue = false;
let hatFall = DROP_TIME;
function tickBurgerHat(dt) {
  if (hatDue) {
    const out = burger.site.path.at(burger.site.holdS);
    if (burgerRun.holdsTaxi() && Math.hypot(traffic.taxi.x - out.x, traffic.taxi.z - out.z) > HAT_CLEAR) return;
    hatDue = false;
    garageParts.fit(['burger']);
    wearParts();
    hatFall = 0;
    popLabel('Burger hat!');
    haptic('card');
  } else if (hatFall >= DROP_TIME) return;
  else hatFall += dt;
  traffic.setHatUp(hatDrop(hatFall));
}
const burgerRun = driveThru
  ? createBurgerRun({
    site: burger.site,
    lot: driveThru,
    taxi: traffic.taxi,
    routeTo: scriptedRouteTo,
    // Driven up to by hand, it takes the taxi only once the player lets go of the gas (game/burgerhat.js).
    willing: burgerHats ? () => !gasHeld && !boost.state.held : null,
    // Both halves of the counter transaction, on the frame the order is handed over. The boost
    // arrives on the same energy bit a delivery pays with (`flyEnergyToBoost`), so the reward reads
    // as the reward rather than as a meter that moved on its own — it is the smallest top-up in the
    // game, see BOOST_BURGER_REWARD — and the money leaves on the same flight a fare's payout
    // arrives on, just wearing the other sign.
    //
    // The two travel in opposite directions across the screen on purpose: the bit flies *to* the
    // pill and the price flies *to* the counter, and a player who never reads a number still sees
    // one thing bought with another. `charge` returns what it could actually take (see fares.js), so
    // a near-empty till pops the number that really left rather than the price on the board.
    onServed: () => {
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        onArrive: () => boost.topUp(BOOST_BURGER_REWARD),
      });
      const paid = fares.charge(BURGER_PRICE);
      if (paid > 0) popEarning(-paid);
      haptic('burger');
      hatDue = burgerHats && !wornParts.burger;
    },
    onFinish: (handBack) => resumeJob(handBack),
  })
  : null;

// The gas station's pump lane, driven by the drive-through's own lot code (game/drivethru.js) with
// one stop instead of two, and the taxi's trip to it by the burger run's (game/burgerrun.js) — the
// lane is laid out to the joint's numbers, so everything from the tap to the kerb is the same
// problem. Ambient cars fill up too, less often than they stop for a burger, so a player sees the
// pump in use now and then before they think to try it. The run seed's stream, as the joint's.
//
// The taxi's stop is the pour: served on the frame it stands at the pump (`serveOnArrival`), and
// under `?gasboost=classic` 2.4s there is the pour's own length from empty (half a tank a second,
// `POUR_RATE` in boost.js) plus a beat, so the dial is full before the car pulls away. By default there is
// no pour to wait for: the whole visit is 2 to 3 seconds (`GAS_RUSH`).
// Some stops deal a free oil slick as well (game/gascard.js), into an empty item slot and with nothing stopped for it.
const gasCardRng = makeRng(runSeed + 7451);
const gasCard = gasBoost && garageShopOn && !shot ? createGasCard({
  taxiAt: () => projectToScreen(traffic.taxiGroup.position.x, 1.2, traffic.taxiGroup.position.z),
  slotAt: () => itemSlot.middle(),
  onTurn: () => haptic('card'),
  onLand: (id) => {
    // Something else may have been fitted on the way: what is carried is never knocked off for a free one.
    if (fares.state.gameOver || itemOn(wornParts)) return;
    garageParts.fit([id]);
    wearParts();
    haptic('fit');
  },
}) : null;
const GAS_ENTER_CHANCE = 0.2;
const GAS_DWELL = 4.0;
const GAS_TAXI_DWELL = gasBoost ? GAS_RUSH_DWELL : 2.4;
const gasLot = gasPump
  ? createDriveThru({
    site: gasPump.site,
    cars: traffic.cars,
    rng: makeRng(runSeed + 319),
    enterChance: GAS_ENTER_CHANCE,
    dwells: { ambient: [GAS_DWELL], taxi: [GAS_TAXI_DWELL] },
    serveOnArrival: true,
    rush: gasBoost ? GAS_RUSH : null,
  })
  : null;
/** What the tank is missing, 0..1, counting fuel already pouring in. */
const tankMissing = () => Math.max(0, 1 - (boost.state.fuel + boost.state.pending) / BOOST_DURATION);
/** Below this the pump refuses: a tank this full has nothing worth a dollar to put in it. */
const GAS_FULL = 0.02;
const gasRun = gasLot
  ? createBurgerRun({
    site: gasPump.site,
    lot: gasLot,
    taxi: traffic.taxi,
    routeTo: scriptedRouteTo,
    // Fill what is missing *at the pump* — a player who boosted on the way there pays for that too —
    // and charge `gasPriceFor` it. Poured straight into the tank rather than flown in on an energy
    // bit: the car is standing at the pump, and the dial filling while it stands there is the read.
    //
    // **The pump pours what the till can pay for, and no more.** It first took `charge`'s
    // empty-till rule from the burger — pay what you have, get the goods anyway — and a run opens
    // on $0, so the first visit of every run was a free tank (Tyler, 2026-11-29: "it filled up my
    // loco, but it didn't cost me any money"). The burger can afford that rule because 2.25s of
    // boost is a treat; a whole tank is not. So the fill is capped at `money / GAS_PRICE` of a tank,
    // and the tap is refused on an empty till (`canFuel`).
    //
    // That is `?gasboost=classic`. The boost is $5 flat, with a full tank thrown in where there is a tank
    // to fill, and never on credit either: nobody short of it gets this far (`canFuel`).
    onServed: () => {
      const money = fares.state.money;
      if (gasBoost) {
        if (money < GAS_BOOST_PRICE) return;
        gasBoost.start();
        boost.topUp(tankMissing());
        popEarning(-fares.charge(GAS_BOOST_PRICE));
        popLabel('Turbo gas!');
        haptic('burger');
        if (gasCard && !gasCard.isUp() && gasCardDue(gasCardRng, itemOn(wornParts), window.location.search)) gasCard.deal();
        return;
      }
      const missing = Math.min(tankMissing(), money / GAS_PRICE);
      if (missing < GAS_FULL / 2) return;
      boost.topUp(missing);
      const paid = fares.charge(Math.min(gasPriceFor(missing), money));
      if (paid > 0) popEarning(-paid);
      haptic('burger');
    },
    onFinish: (handBack) => resumeJob(handBack),
  })
  : null;
// The two lot trips, asked about together wherever the answer is "is a lot driving the taxi" rather
// than "which one".
const lotRuns = [burgerRun, gasRun].filter(Boolean);
const lotRunActive = () => lotRuns.some((run) => run.active());
const lotRunHolds = () => lotRuns.some((run) => run.holdsTaxi());
const activeLotRun = () => lotRuns.find((run) => run.active()) ?? null;

// ...and the trip back to the depot for repairs, which is the tap on the garage. Same shape as the
// burger run: it owns the route to the driveway and catches the taxi there, and the visit itself is
// the opening vignette played backwards and then forwards again (`enter` in game/opening.js).
// Nothing in shot mode, where the vignette is never built.
//
// The fare board's clocks are held for the whole visit, from the turn in off the lane to the camera
// being handed back — the cost of a repair is the drive there, not the cut scene. See
// `holdFareClocks`.
// `?garageroute=classic` is the depot reached by its right turn in only — the lap round the block
// whenever the taxi comes down the far side of the road (see the header of game/depotrun.js).
// Inside is a room of the game's own, drawn by the game (game/garageroom.js). `?garageroom=classic` is the
// page it replaced: a second renderer in a frame over the game (game/garageshop.js, src/garage/).
const garagePage = new URLSearchParams(window.location.search).get('garageroom') === 'classic';
const garageShop = garagePage || !garageShopOn || shot
  ? createGarageShop({ ratio: () => Math.min(window.devicePixelRatio || 1, 2), keep: !backgroundDropsGpuWork() })
  : createGarageVisit({
    scene, sun, hemi, viewport, insets: readSafeInsets,
    group: traffic.taxiGroup, taxi: traffic.taxi, setParts: traffic.setTaxiParts, partMesh: traffic.taxiPartMesh,
    updatePaint: traffic.updateTaxiPaint, rideHeight: traffic.taxiRideHeight,
    // Built further down; nothing here is touched before the taxi first turns in.
    damage: { preview: (on) => taxiDamage.preview(on), smoke: (...args) => taxiDamage.smoke(...args), flash: (dt) => taxiDamage.flash(dt) },
    dust: { add: (...args) => dust.add(...args), burst: (...args) => dust.burst(...args), update: (dt) => dust.update(dt) },
    sparks: { burst: (...args) => sparks.burst(...args), update: (dt) => sparks.update(dt) },
    flame: { update: (...args) => locoFlame.update(...args) },
    setHeadlights: (level) => taxiHeadlights?.setLevel(level),
    setGlove: traffic.setTaxiGlove, setDog: traffic.setDog, setMohawk: traffic.setMohawk, setFez: traffic.setFez, setBobbles: traffic.setBobbles,
    testJet: (dt, on) => jet.test(dt, on), testMagnet: (dt, since) => magnet.test(dt, since),
    setShadowRoom: (half) => {
      splitShadow?.setRoom(half);
      // The one map of the WebGL frame covers the island: 0.14 units a texel, for a room 14 across.
      const cam = sun.shadow.camera;
      islandShadow ??= cam.right;
      cam.right = cam.top = half ?? islandShadow;
      cam.left = cam.bottom = -cam.right;
      cam.updateProjectionMatrix();
    },
    // WebGPU only: the WebGL frame has no depth of everything drawn to blur by.
    setFocus: (range, distance) => gpuFrame?.setFocus(range, distance),
    // How much of the bloom reaches the frame and how far it spreads; null for the street's.
    setBloom: (look) => {
      const { strength, reach } = look ?? BLOOM_DEFAULTS;
      Object.assign(glowState, { strength, reach });
      bloom.set('strength', strength);
      bloom.set('reach', reach);
    },
    glint: { fire: (view) => glint?.fire(view), update: (dt) => glint?.update(dt) },
    cut: (atBlack) => { if (!wipe?.cut(atBlack)) atBlack(); },
    // `?garageui=bill` is the paper invoice down the left, in place of the deck of cards.
    ...(new URLSearchParams(window.location.search).get('garageui') === 'bill' ? { createMenu: createGarageBill } : null),
  });
let garageVisits = 0;
/** `?shop`: stood in the garage with made-up money, for trying its menu on a phone. Leaving opens the next offer. */
function shopBench() {
  const parts = createTaxiParts(null, { pack: garagePack });
  parts.load(false);
  // `?shop&parts=monster` drives in with them on, a shift old.
  // `?shop&eventcard=tyres` has one waiting that was won and kept for later.
  const won = new URLSearchParams(window.location.search).get('eventcard');
  const visit = () => { parts.put(urlParts); if (won) parts.keep(won); open(parts.wearOut(`bench ${garageVisits}`)); };
  const open = (worn) => garageShop.open({
    cash: 600, parts: parts.parts(), offer: parts.offer(`bench ${garageVisits}`, shopRng), health: 0.5, no: 417 + garageVisits++, worn,
  }, {
    onPay: (ids) => parts.fit(ids.filter((id) => id !== REPAIR_ID)),
    onLesson: (ids) => shopLesson(ids, false),
    onReroll: () => parts.reroll(shopRng),
    onLeave: () => { parts.load(false); driftTaught = false; itemsTaught.clear(); visit(); },
  });
  visit();
}
/** The taxi as good as new. */
function mendTaxi() {
  traffic.taxi.hp = TAXI_HP;
  partLoss?.reset();
  taxiDamage.reset();
  hitCue?.clear();
}
const garageRouteClassic = new URLSearchParams(window.location.search).get('garageroute') === 'classic';
const depotRun = garage && !shot
  ? createDepotRun({
    site: garage.site,
    mouth: entryPath(garage.site).mouth,
    farMouth: garageRouteClassic ? null : entryPath(garage.site, 'far')?.mouth ?? null,
    cars: traffic.cars,
    taxi: traffic.taxi,
    routeTo: scriptedRouteTo,
    onArrive: (s0, handBack, side, free = false) => {
      // What the visit took out of this shift's till, popped once the car is back outside.
      let bill = 0;
      // Anything bought, a repair included: the break ends as the taxi is handed back (`callBreak`).
      let bought = false;
      // Driven in by a free taxi (`freeStops`) rather than tapped: what the tap would have done.
      if (free && opening && !opening.visiting() && opening.phase() === 'done') {
        haptic('pick');
        depotCall?.hide();
        repairUsed.set();
      }
      if (!opening?.enter(s0, {
        side,
        // Behind the shut door, so nobody sees the damage go. With the shop it is bought in there.
        onRepair: () => { if (!garageShopOn) { mendTaxi(); bought = true; } },
        onShop: !garageShopOn ? null : (resume) => {
          const health = Math.max(0, traffic.taxi.hp / TAXI_HP);
          let worked = false;
          sfx?.duckMusic(true);
          const buy = (ids) => {
            worked = true;
            bought = true;
            bill += payGarage(garageParts.bill(ids, health));
            if (ids.includes(REPAIR_ID)) mendTaxi();
            garageParts.fit(ids.filter((id) => id !== REPAIR_ID));
            wearParts();
          };
          // The strips stand in for the welding: they are what is over the door while the player finds the street again.
          const out = () => { sfx?.duckMusic(false); resume(!(bought && leaveForShift()) && worked); };
          const inside = () => {
            // What was good for one shift comes off first, so it can be dealt again (game/partfall.js).
            const worn = garageParts.wearOut(shopBreak());
            if (worn.length) wearParts();
            open(worn);
          };
          const dealt = (offer) => { offer.ids.filter(lessonDue).forEach(warmShopPage); return offer; };
          const open = (worn) => garageShop.open({
            worn,
            cash: bankedCash() + fares.state.money,
            parts: garageParts.parts(),
            offer: dealt(garageParts.offer(shopBreak(), shopRng)),
            health,
            day: today?.name ?? 'Today',
            no: 417 + garageVisits++,
          }, {
            onPay: buy,
            onLesson: shopLesson,
            onReroll: (price) => { bought = true; bill += payGarage(price); return dealt(garageParts.reroll(shopRng)); },
            onLeave: out,
            // No room to show: the garage does what it did before it had one.
            onFail: () => { if (health < 1) buy([REPAIR_ID]); out(); },
          });
          // Already black when the visit was a jump off the Shop button (`jumpToShop`).
          if (!wipe?.cut(inside)) inside();
        },
        // The car is back on the lane, 5.5 units short of a junction: put a job under it before it
        // gets there. A route the player planned while it was inside stands — `stageCar` never saw
        // it, and the lane it was planned from is the one the car is released onto.
        onRelease: () => {
          if (!traffic.taxi.pendingTarget) resumeJob(handBack);
          // The bill, as the car comes back out onto the road: the red `−$25` rises off the taxi
          // and flies to the counter, the burger's charge on a bigger number. Here rather than
          // behind the door so the player sees what the repair cost on the car it bought. See
          // REPAIR_PRICE in game/fares.js. The shop's bill was paid inside and lands the same way.
          const paid = garageShopOn ? bill : fares.charge(REPAIR_PRICE);
          if (paid > 0) popEarning(-paid);
        },
        holdDoor: shiftHoldsDoor,
        onDone: () => { shiftAtDoor = false; holdFareClocks(); if (bought) callBreak(0); },
      })) return false;
      shopVisited = waves.state.wave;
      // The roll in and the door coming down are the time the room has to build itself in.
      if (garageShopOn && garagePage) garageShop.warm();
      // `stageCar` has already emptied the route; the target goes with it, so the band comes down
      // and nothing reads the depot as still being where the taxi is headed.
      traffic.taxi.pendingTarget = null;
      holdFareClocks();
      // The depot is a hideout: a chase on the taxi's tail is called off the frame it turns in.
      // `patrol` is built further down, but this only ever runs from the frame loop.
      patrol.hideout();
      return true;
    },
  })
  : null;

// The bank robbery — see game/robbery.js. `city.bank` is null on a city with nowhere to put a
// bank (38 seeds in 40 have one), and the whole layer simply does not exist behind that: same
// shape as the depot, the burger joint and the courier, and for the same reason — a city that
// cannot host a feature should still be a playable city.
//
// Off in shot mode alongside the courier, for the same reason that one is: a screenshot warms the
// sim forward on a scripted path, and an event that fires off *where the taxi happens to be* would
// put a robber in half the shot list at random.
// Dispatch breaking in when the robber gets in — the one thing that says this pickup is not a fare
// on the frame it happens. See game/radio.js. Built whether or not the city has a bank, because the
// patrol cruiser's chase talks on the same channel (game/patrol.js).
const radio = !shot ? createRadio({ project: projectToScreen, viewport }) : null;
// The taxi's "♪ ♫ (turns up the radio)" as it first rolls out after the backstory, tying dispatch's
// story to the station opening out of the dash. See game/radiocue.js; `?radiocue=classic` is without.
const radioCue = !shot && new URLSearchParams(window.location.search).get('radiocue') !== 'classic'
  ? createRadioCue({ project: projectToScreen, viewport, taxi: traffic.taxi }) : null;
// Set when the backstory is told; the cue goes up on the first frame after Play that the taxi is out
// of its garage (the same test as the dash radio's `openDash`), and clears.
let radioCueDue = false;
// Seconds the pedals and the HUD wait after the cue starts to leave, so it is on its way out before
// they rise in under it (`RADIO_CUE_LEAD`); 0 otherwise.
let radioCueLeaving = 0;
// The depot's repair tip: a line in the speech card with its tag on the garage door, the first time
// the taxi smokes in a run, until the player has once sent it in. `?repairtip=classic` is the New
// Move-style card with the clip that it replaced. See game/depotcall.js.
const repairTipClassic = new URLSearchParams(window.location.search).get('repairtip') === 'classic';
const depotCall = !shot && garage && !repairTipClassic
  ? createDepotCall({
    project: projectToScreen, viewport, site: garage.site,
    // In free driving a tap does nothing, so the line says to drive there.
    line: () => (tapsDrive() ? DEPOT_CALL_LINE : DEPOT_CALL_DRIVE_LINE),
    // Its tag at the screen edge rides the camera to the garage.
    onEdgeTap: () => lookAtTalker(garage.site.focus, () => Boolean(depotCall?.state.open || depotCall?.state.marked), () => {
      depotCall.extend();
    }),
    edgeTappable: () => isNarrow(),
  }) : null;
// The drive-through's conversation as subtitles, line by line with the speaker clip — started and
// stopped beside it in `driveThruSpeaker`. See game/ordertalk.js.
const orderTalk = !shot && burger
  ? createOrderTalk({ project: projectToScreen, viewport, site: burger.site })
  : null;
// Seconds of game time until dispatch breaks in, once the robber's line has been cleared; 0 when
// nothing is pending. A beat after the police come on rather than with them, so the tap that
// clears the robber's bubble does not also land a second bubble on the same frame.
const RADIO_DELAY = 1.5;
let radioIn = 0;
// The robber boarded and is still running for the cab — the robber's line opens the frame they are
// in. Null when nothing is waiting on it.
let robberBoarding = null;
// The robber's door is shut when the world comes back, not on the boarding clock. The line opens on
// the frame the figure is in — BOARD_SECONDS, the very moment `boardSound` schedules the close — and
// its freeze suspends the audio context a frame later, so the close got a few milliseconds out
// before the hold cut it: a lone blip under the bubble, and the rest of the slam after it. Set when
// the robber boards, cleared by the slam on the first unheld frame.
let robberDoorOpen = false;
// The robber's line: the world stops while it is up — see game/robberline.js and the early return
// in `frame()`. Its dismissal is what calls the police.
const robberLine = city.bank && !shot
  ? createRobberLine({
    viewport,
    taxi: traffic.taxi,
    project: projectToScreen,
    pixelsPerUnit: () => viewport.height() / (2 * controller.viewZoom()),
    pickLine: (() => {
      const rng = makeRng(runSeed + 419);
      return () => rng.pick(ROBBER_LINES);
    })(),
    onDone: () => {
      robbery?.raiseAlarm();
      radioIn = RADIO_DELAY;
      // The cut's door slams and its camera comes home as the getaway starts.
      bankJob?.release();
    },
  })
  : null;
// The robbery opens on a cut (`?robbery=classic` for the old drive-past) — the alarm, the robber out of the door, a
// bystander shoved over, the run to the cab — before the robber's line. See game/bankjob.js; the
// module itself is built further down, once the cash trail it sheds notes into exists.
const robberyIntro = new URLSearchParams(window.location.search).get('robbery') !== 'classic';
// ...framed on the screen around everything in it, with the L's deck thinned over the shove
// (`frameCut` in game/bankjob.js). `?robberycam=classic` is the first framing, averaged in the ground
// plane round the cab, which put the bank at the edge of an upright phone whenever the cab was
// picked up across the street.
const classicRobberyCam = new URLSearchParams(window.location.search).get('robberycam') === 'classic';
// ...and it starts with the bank rider: a fare on the bank's steps, a coin tossed when they spawn,
// and the robber taking their seat on tails (BANK_CHANCE in game/fares.js). `?bankfare=classic`
// keeps the drive-past, with a bystander always outside and the alarm always on the building.
const bankFare = robberyIntro && new URLSearchParams(window.location.search).get('bankfare') !== 'classic';
// Playtest shortcut: start every run on the getaway. Unranked — see `isRankedRun`.
const GETAWAY_NOW = new URLSearchParams(window.location.search).get('getaway') === 'now';
// One city in seven has nowhere to put a bank (11 of 80 sampled), which would leave the shortcut doing
// nothing. A random city loads again for another; a pinned one is the city that was asked for.
if (GETAWAY_NOW && !city.bank && !seedPinned && !shot) window.location.reload();
const robbery = city.bank && !shot
  ? createRobbery({
    site: city.bank,
    taxi: traffic.taxi,
    fares,
    traffic,
    // The bank job owns the run to the cab, so the fare loop's boarding animation stands down.
    scripted: robberyIntro,
    trigger: bankFare ? 'fare' : 'drive',
    slip: () => garageParts.gear().slip,
    // The police wait for the robber's line to be cleared — see `robberLine` above.
    holdAlarm: true,
    // ...and the robbery waits for a patrol chase to be over — see `busy` in game/robbery.js.
    // Arcade counts as busy too, which also shuts the `?bankfare=classic` drive-past (`storyOnlyEvents`).
    busy: () => patrol.busy() || eventShut('bank'),
    // Demo mode waives the fairness gates, so the bank rider is the robbery every time.
    forced: () => demo.on() || Boolean(perfBot?.wantsBank()),
    // Never take a cop off the map where the player can see it — see `inShot` in game/robbery.js.
    inShot,
    // Delivered: the nearest cop comes after the taxi as an ordinary patrol chase — caught on a
    // touch, lost two and a half blocks out — while the rest fan out round the robber on the corner
    // (game/arrest.js). The robber is delivered, so the chase can end the run: that is the trade
    // the drop-off asks for, and the full tank the robber boarded with is what pays for it.
    // Not between timed shifts: the drop-off is the end of the event, and the next shift is seconds away.
    handOff: (cops) => { if (!(wavesOn() && waves.timed)) patrol.pursueNearest(cops); },
    // The police have lost the taxi: the drop-off is on the map now, so drive at it.
    onCooled: (fare) => {
      spotter?.lost(simClock, 1.25);
      popLabel('Lost them!');
      haptic('perfect');
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
      dispatchToDropoff(fare);
    },
    // Seen again on the way there: no drop-off any more, so no route to it either.
    onRespotted: () => {
      popLabel('Spotted!');
      haptic('bump');
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
    },
    // The frame the robber is in the car. It is the ordinary `'pickup'` handler's job, said once
    // here rather than smuggled into the event loop: the seat is full, the route the taxi was
    // driving is void, and the getaway dispatches itself exactly as any other drop-off does.
    onBoard: (fare) => {
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
      traffic.setTaxiOccupied(true);
      dispatchToDropoff(fare);
      // ...and a burger run, if one was going, is called off rather than put back in front of the
      // car the way the `'pickup'` handler does: the drive-through is shut for the getaway
      // (`getaway()` below), and a detour to it with four cop cars behind is not a standing
      // instruction anybody would want kept.
      lotRuns.forEach((run) => run.abandon());
      // A full tank for the getaway, poured the way a VIP's reward is: exactly what is missing,
      // read when the bits land. The event is imposed — it takes the seat whatever the meter says —
      // and a getaway opened on a dry pill is a slow chase the player never chose, with every cop
      // on the street cruising faster than an unboosted taxi.
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        onArrive: () => boost.topUp(1 - boost.fraction()),
      });
      // Not the depot, though: a repair is refused with anyone aboard, so the drop-off just
      // dispatched stands and `depotRun.update` sees its target gone and stands down.
      haptic('pick');
      robberDoorOpen = true;
      robberBoarding = fare;
      // The bank job's cut plays first, with the world stopped, and opens the door itself as the
      // robber reaches it.
      if (bankJob) {
        bankJob.begin(fare, traffic.taxi, (f, at) => {
          fares.boardScripted(f, at.x, at.z);
          robberIn();
        });
        return;
      }
      sfx?.play('doorOpen');
      // Not the radio, and not the robber's line yet: the figure is still running down the bank's
      // steps for the cab (BOARD_SECONDS in game/fares.js), and the line is about them being *in*
      // it. The frame loop opens it once they are.
      robberBoarding = fare;
    },
  })
  : null;

/**
 * The robber is in the car: stop the world and let them speak. From the frame loop once the
 * boarding run is over, or from the bank job's cut once its robber has hopped in.
 */
function robberIn() {
  robberBoarding = null;
  // No bubble to show (its markup missing) is no reason to have no police.
  if (!robberLine.open()) { robbery.raiseAlarm(); radioIn = RADIO_DELAY; bankJob?.release(); }
}

/**
 * A rider getting in: the door opens on the frame the taxi reaches them and shuts once they are in,
 * which is the BOARD_SECONDS run from the kerb (game/fares.js). Scheduled on the audio clock, so a
 * pause mid-boarding holds the door open with the rest of the world.
 */
function boardSound() {
  sfx?.play('doorOpen');
  sfx?.play('doorClose', { delay: BOARD_SECONDS });
}

// The sound — see game/sfx.js. Silent in shot mode, which renders stills and has nobody listening.
// Its own stream, which draws the take each one-shot plays (the designer's A/B/C variants).
// `menuMusic`: the radio stays off the air under the title menu and Play opens it on the announcer
// (`goOnAir` in `beginRun`); with no title screen, `beginRun` runs at boot and the radio opens on
// the intro as ever. The menu itself is effects only; `?titlemusic=classic` plays songs under it
// until Play cuts them. `?menumusic=classic` opens on the intro under the menu instead.
// No sound at all under `?backdrop` (game/backdrop.js), so none of it is fetched.
const sfx = shot || BACKDROP ? null : createSfx({
  rng: makeRng(runSeed + 811),
  menuMusic: new URLSearchParams(window.location.search).get('menumusic') !== 'classic',
  menuSongs: new URLSearchParams(window.location.search).get('titlemusic') === 'classic',
  // The DJ talks over the edges of the songs; `?radiofade=classic` cuts hard between tracks.
  radioFade: new URLSearchParams(window.location.search).get('radiofade') !== 'classic',
  // The dash radio sits 6 dB down until the car rolls out and cranks it; `?radioswell=classic` is
  // without (`DASH.carLevel` in game/sfx.js).
  radioSwell: new URLSearchParams(window.location.search).get('radioswell') !== 'classic',
});
// The dash radio (`DASH` in game/sfx.js): Play puts the station in the taxi's own speakers, and it
// opens out into the full mix when the car rolls out of its garage. `?radiointro=classic` keeps the
// station full-range from Play.
const dashRadio = new URLSearchParams(window.location.search).get('radiointro') !== 'classic';
// The vignette beats the car is still in its garage for, so the radio stays in the dash. Anything
// else — `roll` onward, a skip, `?vignette=off`, a city with no depot — opens it.
const DASH_PHASES = new Set(['wait', 'approach', 'settle', 'door', 'reveal']);
// The ⚙️ panel's handle once it exists (`createDebugPanel` at the bottom of the file), so the frame
// can ask whether it is open — the sound rings below show only then.
let debugPanel = null;
// The title screen's Settings, remembered across visits (game/settings.js). The two volumes are
// applied to the engine here and on every change; the tips on Play, and again if the pause screen's
// copy switches them off mid-run (`dropTutorial`).
sfx?.setVolumes(settings.get());
settings.onChange((v) => sfx?.setVolumes(v));
setHapticPrefs(settings.get());
settings.onChange(setHapticPrefs);

// The one mute, as the Settings pages on the title and pause screens see it. M flips it from a
// keyboard; the choice is remembered (localStorage, soft — see game/sfx.js). The pages re-read it
// each time they come up, so M needs to tell nobody.
const soundSwitch = {
  isOn: () => Boolean(sfx && !sfx.state.muted),
  set: (on) => { sfx?.setMuted(!on); },
};
window.addEventListener('keydown', (event) => {
  if (event.key !== 'm' && event.key !== 'M') return;
  // Not while typing initials, where M is a letter — the pause key's rule.
  if (event.target instanceof HTMLInputElement) return;
  sfx?.toggleMuted();
});

// The patrol cruiser's look (sim/police.js) and its life (game/patrol.js): a police car that
// crosses town edge to edge with its bar dark, and comes after you, lights going, if you boost in
// front of it. "Pull over!" goes up over its roof the moment it does (game/copshout.js).
// Its bar stays dark on patrol and lights only for a chase; `?coplights=classic` swings it on patrol.
const patrolLights = new URLSearchParams(window.location.search).get('coplights') === 'classic';
const police = createPolice(scene, { patrolLights });
// ...and the extra cruisers the harder Difficulty modes put on patrol (`extraPatrols` in
// game/difficulty.js), one per patrol the hardest mode can have. All built up front, so a mode
// switched from the pause screen has its cars ready; until one wears a car it is a hidden shell and
// costs no draw. No lamps on these: see `createPolice`.
const cruisers = [police, ...Array.from(
  { length: Math.max(...Object.values(difficulty.MODES).map((m) => m.tuning.extraPatrols ?? 0)) },
  () => createPolice(scene, { lamps: false, patrolLights }),
)];
// The cops no longer talk during a chase — no "pull over" on spotting, no "lost the suspect" when
// they give up (Tyler, 2026-10-13): the bar, the strobe and the chirp already say both. The bubbles
// come back with `?copchat=classic`. The robbery's dispatch call went the same way on
// 2026-12-28 (Tyler, on the police bubbles: "i think we should cut these from the game"): the heat meter
// says "Lose the cops" by then.
const copChat = new URLSearchParams(window.location.search).get('copchat') === 'classic';
const copShout = shot || !copChat ? null : createCopShout({ project: projectToScreen, viewport });

/**
 * Is a getaway on? The robbery owns the run while it is: the depot and the drive-through both
 * refuse the taxi (`canRepair`, `sendForBurger`, the picker's stand-in rule), since a repair or a
 * burger mid-chase is a pause button with cops waiting outside it.
 */
const getaway = () => Boolean(robbery?.state.active);
// The street race (game/race.js), built further down beside the fire; declared here because the
// gates below read it.
let race = null;
/**
 * ...and the wider version the tips are held behind: a getaway, or the chase its drop-off hands to
 * the patrol (`handOff`). Tyler got "Head to the shop for repairs" over the road mid-getaway. A
 * held tip is *deferred*, not dropped — see the depot's card (`newMoveCalm`) and `quiet` in
 * game/tutorial.js.
 */
const hushTips = () => getaway() || patrol.busy() || Boolean(race?.active());
// How the police end a run (game/patrol.js, "The capture model"): a hit on a cop is a hit on a car,
// and "Busted!" is being pinned — stopped with a chasing cop's bumper on you — by the patrol or by a
// getaway's fleet alike. `?capture=classic` keeps the three rules it replaced: any patrol touch is
// the bust, a boosted hit on any cop is the wreck, and a getaway's cops never arrest anybody.
const captureClassic = new URLSearchParams(window.location.search).get('capture') === 'classic';
const getawayPin = createPin(traffic.taxi);
const makePatrol = (cruiser, k) => createPatrol({
  // The first keeps the stream it always had, so an Easy run is the run it was.
  rng: makeRng(k === 0 ? runSeed + 66 : runSeed + 6600 + k),
  police: cruiser,
  traffic,
  taxi: traffic.taxi,
  slip: () => garageParts.gear().slip,
  // A robbery owns the streets while it runs, and its cops are still in the shared fleet while
  // they drive off afterwards — see `busy` in game/robbery.js for the other half of this.
  blocked: () => Boolean(robbery?.state.active) || traffic.policeCars.some((cop) => !cop.patrol),
  onSpotted: (cop) => {
    copShout?.show(cop);
    haptic('pick');
    sfx?.play('chirp', { at: placeAt(cop.x, cop.z) });
  },
  onCaught: (cop, ram) => bustByPolice(ram),
  capture: !captureClassic,
  // A cop that loses you goes back on patrol, bar swinging; `?standdown=classic` has it go dark and
  // drive off the map instead.
  resume: new URLSearchParams(window.location.search).get('standdown') !== 'classic',
  // A ram at speed is a hit like any other, charged through the same path a boosted one is.
  onRammed: (cop) => { collisions.strike(cop); },
  // Said by the cruiser that lost you, from over its own roof — `?copchat=classic` only.
  onLost: (cop) => {
    if (copChat && !fares.state.gameOver) radio?.show(LOST_CALL, cop);
    spotter?.lost(simClock, 1);
  },
  onHid: (cop) => { if (copChat && !fares.state.gameOver) radio?.show(LOST_CALL, cop); },
});
/**
 * Every patrol, behind the one-patrol interface the rest of this file was written against. Each runs
 * its own life (its own cruiser, cooldown, chase and pin), and `difficulty.patrolCount()` says how
 * many may be out: one on Easy, two on Regular, three on Hard. One that drops out of the count
 * mid-run (the mode switched down) finishes whatever it is doing before it stops.
 *
 * `state` is the busy patrol's when there is one, so the chase siren and the tips read the chase,
 * and the first patrol's otherwise.
 */
const patrols = cruisers.map(makePatrol);
// A run opens with a patrol due (5-12s); the extras come in later and a little apart, rather than
// three cruisers arriving in the same breath.
patrols.forEach((p, k) => { p.state.cooldown += k * 12; });
// Timed shifts set their own count, by shift (waves.js `patrolsFor`).
const patrolsOut = () => (wavesOn() && waves.timed ? patrolsFor(waves.state.wave) : difficulty.patrolCount());
const patrolOut = (p, k) => k < patrolsOut() || p.state.phase !== 'off';
const patrol = {
  get state() { return (patrols.find((p) => p.busy()) ?? patrols[0]).state; },
  update(dt, opts) { patrols.forEach((p, k) => { if (patrolOut(p, k)) p.update(dt, opts); }); },
  setCooldownRange(range) { for (const p of patrols) p.setCooldownRange(range); },
  // A getaway's cop handed over goes to a patrol with no car of its own first, so the hand-off
  // does not take a cruiser off the road mid-crossing; failing that, to the first, as it always did.
  pursueNearest(cops) {
    const free = patrols.filter((p, k) => patrolOut(p, k) && !p.state.cop);
    for (const p of free.length ? free : [patrols[0]]) {
      const cop = p.pursueNearest(cops);
      if (cop) return cop;
    }
    return null;
  },
  rammed(cop) { for (const p of patrols) p.rammed(cop); },
  hideout() { return patrols.map((p) => p.hideout()).some(Boolean); },
  busy: () => patrols.some((p) => p.busy()),
};
// Boost, then two quick taps of the brake: the taxi spins round onto the far lane. See game/bootleg.js.
setSpinStyle(getUturnStyle());
// The drift launch rolls the taxi a full turn in mid-air; `?barrelroll=classic` flies it level.
setBarrelRoll(new URLSearchParams(window.location.search).get('barrelroll'));
// Mega Air front-flips the taxi twice over the drawbridge; `?megaflip=classic` flips it once.
setMegaFlip(new URLSearchParams(window.location.search).get('megaflip'));
setBigAirRoute(new URLSearchParams(window.location.search).get('bigairroute'));
// The taxi waits for a car already turning left before pulling out round it; `?passturn=classic`
// pulls out anyway and grinds along its flank, as before.
setPassTurnGate(new URLSearchParams(window.location.search).get('passturn'));
// The overtake combo throws the taxi into the oncoming lane the moment it is thrown, with no
// judgement about what is there; `?overtake=classic` puts the judgement back.
setOvertakeStyle(new URLSearchParams(window.location.search).get('overtake'));
setPeek(new URLSearchParams(window.location.search).get('peek'));
// The drift kick's twin plumes run parallel; `?flames=classic` splays them into the old V.
setFlameStyle(new URLSearchParams(window.location.search).get('flames'));
// Ambient traffic no longer flees the boosting taxi; `?scatter=classic` puts the flee back.
setTaxiScatter(new URLSearchParams(window.location.search).get('scatter'));
setSuspension(new URLSearchParams(window.location.search).get('suspension'));
// A swinging-out taxi keeps its pace instead of matching the car it is going round, and a truck it
// is passing stops holding it back through junctions; `?passpace=classic` puts both back.
setPassPace(new URLSearchParams(window.location.search).get('passpace'));
// The overtake combo also swerves round a car stopped or creeping in the junction ahead;
// `?swerve=classic` keeps it for leaders only.
setDodge(new URLSearchParams(window.location.search).get('swerve'));
// A hop always comes down; `?hop=classic` lets the brake park the taxi in mid-air again.
setHopStyle(new URLSearchParams(window.location.search).get('hop'));
setBigAirStyle(new URLSearchParams(window.location.search).get('bigair'));
// Big Air flown as a projectile off the launch speed (sim/traffic.js, AIR_G); `?airphysics=classic`
// is the old fixed arc.
setAirPhysics(new URLSearchParams(window.location.search).get('airphysics'));
// Mega Air's kick, floor and flip paid in proportion to the leaf's angle (sim/traffic.js `megaRamp`);
// `?leafair=classic` pays them in full off a leaf that has barely moved.
setLeafAir(new URLSearchParams(window.location.search).get('leafair'));
// Both bridge jumps flown off the taxi's own speed and the ramp's own angle, with no flip on Mega Air
// (sim/traffic.js `planJump`); `?bridgeair=classic` is the assisted flights with it.
setBridgeAir(new URLSearchParams(window.location.search).get('bridgeair'));
// A hop off a leaf too low for the flip gets no slow-mo hang: there is nothing in the air to watch.
// Read off the plan once the taxi is off the tip and off the leaf's live angle on the way up it.
const leafHop = (car) => car.hopKind === 'bridge'
  && !(car.megaPlan ? car.megaPlan.flip : megaFlipsAt(drawbridge?.stunt?.angle() ?? Math.PI));
setFreeTraffic(new URLSearchParams(window.location.search).get('freetraffic'));
const bootleg = createBootleg({
  taxi: traffic.taxi,
  destination: () => traffic.taxi.pendingTarget ?? null,
  plan: (target) => {
    const origin = planOrigin(traffic.taxi);
    const route = findRoute(origin, target);
    return route && carryOn(route, target, onwardFrom(target), origin.d);
  },
  // It has to land like a hit: the screech, a jolt of shake, a buzz, and all four wheels marking the
  // road on the frame it starts. `layRubber` carries the streak on from there.
  onSpin: () => {
    sfx?.play('skid');
    haptic('uturn');
    controller.kickShake(0.55);
    stampAllRubber(traffic.taxi);
    if (!fares.state.gameOver) landCombo('uturn');
  },
});
// Loco behind a car, a blip off the pill and back on: the taxi goes round. See game/overtake.js.
function overtakeGrace(params) {
  const asked = params.get('grace');
  return asked !== null && Number.isFinite(Number(asked)) ? Math.max(0, Number(asked)) : OVERTAKE_GRACE;
}
// A car the taxi has just caught is tailgated for OVERTAKE_GRACE before it can be rammed, so there
// is time to throw the combo (Tyler, 2026-10-07: "feels better"). `?grace=1.6` tries another
// length and `?grace=0` is the old rule, rammed the moment you catch it.
const overtake = createOvertakeCombo({
  taxi: traffic.taxi,
  grace: overtakeGrace(new URLSearchParams(window.location.search)),
  // A fresh press behind a car is tailgated for OVERTAKE_PRESS_GRACE, so the combo's first tap
  // from a taxi already sitting behind one is not itself a ram. `?pressgrace=classic` drops it.
  ...(new URLSearchParams(window.location.search).get('pressgrace') === 'classic' ? { pressGrace: 0 } : {}),
});
// The vehicles, so a car reads as sitting *on* the road rather than pasted over it. The stop bars
// are left out deliberately — they are 0.05-unit road paint, and their own outline is not a
// contact. The ghost outlines hung off the taxi are filtered out inside `markOccluder`.
markOccluder(traffic.mesh);
for (const classic of traffic.classicDrawn) markOccluder(classic);
markOccluder(traffic.wheelMesh);
markOccluder(traffic.truckMesh);
markOccluder(traffic.truckWheelMesh);
markOccluder(traffic.truckBoxMesh);
markOccluder(traffic.bumperMesh);
markOccluder(traffic.truckBumperMesh);
markOccluder(traffic.taxiGroup);
for (const cruiser of cruisers) markOccluder(cruiser.group);

// --- What glows ---------------------------------------------------------------------------
// The bloom's draw list, marked here for the reason the AO occluders are: `sim/` may not import
// from `game/`, so the two vehicle modules hand their light meshes back instead. This is the whole
// selector — there is no luminance threshold anywhere in the pass, deliberately, because at golden
// hour a fare's timer ring is exactly as bright as a brake light and only one of them is a lamp.
// See `game/bloom.js`.
//
// The intensity is per *kind* rather than per mesh, and it is per kind because spill is a total
// rather than a peak: a four-pixel pod and a menu board forty times its area do not want the same
// number. See BLOOM_INTENSITY.
// Each mesh names its own kind — a brake pod blooms at `pod`, a cop car's light bar at the
// cruiser's own `siren`. Read off the mesh rather than stated here, so a new lamp arrives in the
// bloom at the right strength by being built rather than by being remembered in two places.
for (const mesh of traffic.emissiveMeshes) markEmissive(mesh, mesh.userData.bloomKind ?? 'pod');
if (litPanes) markEmissive(litPanes, 'window');
// The taxi's own headlights and their cones, hung on its group so they ride the body. The group is
// also what becomes the wreck (see `wreckShell` in sim/traffic.js), so they go dark while it is one.
taxiHeadlights = rain.enabled || snow ? createTaxiHeadlights() : null;
if (taxiHeadlights) {
  taxiNow = () => traffic.taxi;
  setTaxiHeadlights(runningLevel);
  traffic.taxiGroup.add(taxiHeadlights.group);
  markEmissive(taxiHeadlights.pods, 'pod');
}
if (lamps) markEmissive(lamps.heads, 'bay');
// Every car's tyres in the snow, each frame (game/snow.js). Bridge decks are left clean: the map is
// read at street level, and a deck is not.
if (snow) {
  const tracked = [traffic.taxi];
  snowTracks = () => {
    tracked.length = 1;
    for (const car of traffic.cars) tracked.push(car);
    // Cars on a bridge deck stamp too: the deck reads the map at its own height (`snowDeck`).
    snow.stamp(tracked, { airborne: airborneHeight });
  };
}
if (holiday) {
  holidayLights = createHolidayLights({ decks: city.decks, eaves: city.eaves, tree: props.holidayTree, crowns: plantedCrowns() });
  scene.add(holidayLights.group);
  for (const mesh of holidayLights.meshes) markEmissive(mesh, 'pod');
  if (holidayLights.star) markEmissive(holidayLights.star, 'pod');
}
for (const mesh of cruisers.flatMap((c) => c.emissiveMeshes)) markEmissive(mesh, 'siren');
if (ltrain?.lamps) markEmissive(ltrain.lamps, 'pod');
// The landmarks name their own lit meshes (`LANDMARK.glow` in each module), the same list the
// workshop's bench blooms, so a landmark cannot glow on one and not the other. One mesh can be
// three lit things: the burger joint's pickup window, menu board and roofline neon are all merged
// into its `glow`, so the neon arrived in the bloom with nothing to wire.
for (const [built, landmark] of [
  [burger, BURGER_LANDMARK], [graveyard, GRAVEYARD_LANDMARK], [garage, GARAGE_LANDMARK],
  [roadside, roadsideKind(seed) === 'gas' ? GAS_LANDMARK : CARWASH_LANDMARK],
]) {
  if (built) for (const [mesh, kind] of landmark.glow(built)) markEmissive(mesh, kind);
}
if (depotPanes) markEmissive(depotPanes, 'window');
// The vet's OPEN sign, at the strength the depot's and the burger joint's neon bloom at.
if (vet) markEmissive(vet.glow, 'window');
// ...and the donut shop's, which is the same sign.
if (donut?.glow) markEmissive(donut.glow, 'window');
if (policeYard) markEmissive(policeYard.glow, 'window');
if (hospital) markEmissive(hospital.sign, 'window');
if (roboDepot) for (const [mesh, kind] of roboDepot.glow) markEmissive(mesh, kind);
// Dub Burger's three lamps, the same, and AUTO MATE's neon and face.
for (const board of billboards) for (const [mesh, kind] of board.glow) markEmissive(mesh, kind);
// The crane's two aircraft-warning lamps, the same.
if (crane) markEmissive(crane.lamps, 'window');
// The riders. They receive AO through `propMaterial()` either way, so leaving them out of the
// prepass would paint the kerb's own contact line across whoever is standing in front of it.
// Only the figure is taken — `markOccluder` filters out the translucent target disc under them.
for (const slot of fares.slots) markOccluder(slot.passenger.group);
// One fixed 3/4 framing of the whole city, plus drag-to-pan. The framing is still the default and
// the game is playable without ever touching it on a desktop — but in portrait the frustum is
// sized by height, so a phone cuts off both sides of the map and panning stops being optional.
const aspect = () => viewport.width() / viewport.height();
// A phone held sideways (Tyler, 2026-11-24: "support a landscape mode so we can see if that's more
// comfortable"). The frustum is sized by height, so PLAY_ZOOM's 104 units squeezed into a landscape
// phone's ~390px drew the whole city at under half the portrait scale — a map, not a street. Sideways,
// the frame keeps the portrait phone's pixels per unit (844px for `2 * PLAY_ZOOM`), so the taxi and
// the riders are the size they always were and the extra width is simply more city either side.
// `?landscape=classic` draws it the old way. The iOS app turns sideways in Joystick mode (docs/ios.md);
// the web build can't lock orientation, so portrait still plays.
const landscapeOn = new URLSearchParams(window.location.search).get('landscape') !== 'classic';
const LANDSCAPE_MAX_H = 600;
// A game controller (game/gamepad.js) — the PS4 pad on a TV. Built this early because it changes
// the framing below: a TV is a big landscape screen, so on the desktop rules it would get the whole
// city at once with the taxi a few pixels long from the sofa. Once the pad is in use the frame is
// the landscape phone's instead — the same slice of city, scaled up to the screen's height — and
// the camera follows the taxi as it does on a phone. A finger on the glass hands back to touch.
// `?padview=classic` keeps the desktop framing with a pad in hand.
const padViewOn = new URLSearchParams(window.location.search).get('padview') !== 'classic';
// The two sticks' dead zones, live: the Drive panel (game/drivetune.js) tunes each on its own, the
// thumb on glass and the pad's spring being different things to tune (Tyler, 2026-12-03: "joystick
// feels diff on mobile vs my ps4 controller"). `touch` in CSS px of thumb, `pad` 0..1 of the stick's
// throw; and `throw`, the touch stick's own, in CSS px. The two touch numbers are for the stick that
// lands under the thumb; `?stick=classic` keeps its own (game/joystick.js).
const STICK_DEAD_DEFAULT = Object.freeze({ touch: STICK_FEEL.dead, pad: PAD_DEAD, throw: STICK_FEEL.travel });
const stickDead = { ...STICK_DEAD_DEFAULT };
// Tells the Drive panel which stick is steering, once the panel exists (`useInput` there).
let useStickInput = () => {};
const gamepad = shot ? null : createGamepad({
  travel: STICK_TRAVEL, minLen: STICK_DEAD_ZONE, dead: () => stickDead.pad,
});
const isCouch = () => padViewOn && Boolean(gamepad?.active()) && viewport.width() > viewport.height();
const isLandscapePhone = () => landscapeOn && !shot
  && viewport.width() > viewport.height() && (viewport.height() < LANDSCAPE_MAX_H || isCouch());
const landscapeFit = () => (isLandscapePhone() ? viewport.height() / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT) : 1);
// The ¾ views' zoom in free driving (game/camera.js, `QUARTER_VIEW`), as a scale on the frame:
// eased toward `1 / quarterView.zoom` while the player drives freely and back to 1 otherwise, in the
// frame loop. Through `fit` rather than `state.zoom`, which a wreck, a shot and the opening all own.
const quarterView = { ...QUARTER_VIEW };
let quarterScale = 1;
const controller = createCityCamera(aspect(), {
  zoom: shot?.zoom ?? PLAY_ZOOM,
  target: shot?.target ?? [0, 0],
  fit: () => landscapeFit() * quarterScale,
});
const { camera } = controller;
snowCamera = camera;
controller.update(aspect());

// Below this viewport width the frustum is sized by height, so the city runs off both sides and
// the fixed framing stops working — that's where drag-to-pan and boost-follow earn their keep.
// Above it (any typical desktop or landscape tablet) the whole city already fits, so both would
// only move things around for no reason. Live viewport width rather than a media query lets a
// resize flip modes without a reload.
const NARROW_VIEWPORT = 768;
// A phone held sideways is wider than this and is still a phone: same follow, same pan.
const isNarrow = () => viewport.width() < NARROW_VIEWPORT || isLandscapePhone();

// The camera trails the taxi from the first frame of the run, and keeps doing it until the player
// takes the framing over — a swipe, or a tap on a rider-finder chip. Both are the player saying
// where they want to look, and a camera that slides back off it is fighting them.
//
// It exists for the same reason the boost-follow does: on a narrow viewport the fixed framing has
// already given up, so a run opens with the taxi somewhere off-screen and the player's first job is
// hunting for their own car. The follow is *gentler* than the boost's 3.2 — this one is ambient and
// runs for as long as the player leaves it alone, where the boost chase is a burst that ends with
// the button. At 1.5 the camera reads as drifting after the taxi rather than locked to it, and a
// turn at the edge of frame doesn't whip the city round.
//
// Narrow only, like the boost-follow: on a desktop the whole city is in frame at all times, and
// drag-to-pan is switched off there — so a follow would slide the map around under a player with
// no way to stop it.
const START_FOLLOW_SMOOTHING = 1.5;
const BOOST_FOLLOW_SMOOTHING = 3.2;

// Is the frame currently pushed in for Loco Mode (see LOCO_PUNCH in game/camera.js)? Latched rather
// than recomputed from the button every frame, because it has to survive the release: `isEngaged()`
// is the hold *plus* the momentum tail, so feathering the pill — letting go and grabbing it again
// inside the second the taxi is still at full tilt — holds the frame where it is instead of
// breathing it out and back in under the player. Earning it still takes a hold, every time: the
// latch can only stay on through the tail, never switch on during one.
let locoPunched = false;
const locoZoomClassic = new URLSearchParams(window.location.search).get('locozoom') === 'classic';

/**
 * What both follows aim past the taxi at — the heading it is travelling, and how much of the lead
 * that heading has earned. See camera.js's LEAD_FRACTION for the framing itself.
 *
 * The strength is the speed against the Loco Mode cruise ceiling, which is what makes one number
 * serve both follows: at the boost top the frame is fully open ahead, at ordinary cruise it is
 * about 45% of that, and a taxi held at a red drops back to centred — where there is no "ahead" to
 * look down and the player is reading the junction they are sitting in. It also means the two
 * follows never fight over the framing at the moment Loco Mode engages: the offset is already
 * part-way out, and the press extends it rather than starting it.
 *
 * `car.yaw` is a sim yaw, not a bearing — forward is `(cos yaw, -sin yaw)`, as everywhere else that
 * reads it (see the wreck's tyre fan).
 */
const followAim = (car) => ({
  x: Math.cos(car.yaw),
  z: -Math.sin(car.yaw),
  gain: Math.min(car.v / boostCruise(), 1),
  speed: car.v,
});

let cameraTakenOver = false;
// Was Loco Mode held last frame? A press is the edge, and the edge is what hands the camera back.
let wasBoosting = false;
// Assigned further down, once the fare board and the picker it reads exist. Declared here because
// the handover below is the one thing that has to reach it, and a swipe cannot arrive before the
// module has finished evaluating.
let tutorial = null;
// The opening vignette, built at the very bottom of this file: it has to be constructed *after*
// the traffic warm-up, because the first thing it does is take the taxi off the road and park it
// in the garage, and the warm-up would drive it straight back out. Null in shot mode and on a
// city with no depot. See game/opening.js.
let opening = null;
// Is the tutorial talking? One of the two things that hold the board's clocks — see holdFareClocks.
let tutorialTalking = false;

// Debug mode: the ⚙️ panel's flags (`?debug`, `?settings`, or `?audio`). Decided up here rather than
// beside the panel because two things well before it read it: a tuning session runs with no
// tutorial and with the fare clocks held, so the game can be left open behind the panel without
// having to be played to stay alive.
// `?dev` is the working shortcut: debug mode, straight past the title screen and the opening
// vignette, into a run — the three flags a playtest of anything in the ⚙️ panel wants together.
const devMode = new URLSearchParams(window.location.search).has('dev');
// `?quick` — straight into a playable run, for testing (Tyler, 2026-12-24: "skips the intro, skips the
// story stuff, etc and just gets to the game"): no startup screen (game/splash.js), no title and so no
// backstory, the city already standing, the opening vignette settled, no tutorial and no day card.
// Unlike `?dev` it leaves the ⚙️ panel shut and the fare clocks running, so the run is a real one.
const QUICK = new URLSearchParams(window.location.search).has('quick');
const debugMode = (() => {
  const params = new URLSearchParams(window.location.search);
  return !shot && (devMode || params.has('debug') || params.has('settings') || params.has('audio'));
})();

// The hand-painted road (game/roadpaint.js): the bake sized to this island before the first frame,
// and in debug mode a map to paint into and the brush that paints it (⚙️ Visuals > Road paint).
// Plus the procedural wear stamped into the same map — dirt in the gutters and round the medians,
// a stain round each manhole, grit where the bridges land (game/roadwear.js). City seed: it is a
// fact about the streets. `?roadwear=classic` leaves the road clean.
const roadWearOn = new URLSearchParams(location.search).get('roadwear') !== 'classic';
const roadPaintReady = installRoadPaint({
  always: debugMode,
  wear: roadWearOn ? { blocks: layout, manholes: manholes?.userData.spots ?? [], seed } : null,
});
const roadBrush = debugMode ? createRoadBrush({
  camera, canvas: renderer.domElement, scene, active: () => roadBrushState.on, cleanView,
  onChange: () => debugPanel?.syncRoadPaint?.(),
}) : null;

/** The robo-taxis' arrival scene (`cueRoboIntro`): `{ phase: 'due' | 'in' | 'on' | 'out', t, home }`, or null when it is not on. */
let roboIntro = null;

/**
 * Freeze or free every fare's countdown. Three things hold it and any is enough: debug mode, for
 * good; the tutorial while it talks; and a repair visit to the depot. One place decides, so none
 * can release a hold another still wants — a visit landing mid-lesson would otherwise start the
 * clocks the tutorial had stopped.
 */
function holdFareClocks() {
  fares.setPaused(debugMode || tutorialTalking || Boolean(opening?.visiting()) || Boolean(lockBeat)
    || Boolean(extraLife?.waiting()) || roboIntro !== null);
}
const releaseCameraToPlayer = () => {
  cameraTakenOver = true;
  // A swipe during the tutorial takes the framing off it too. It keeps talking — the lesson is
  // still worth reading — it just stops moving the map while the player reads it.
  tutorial?.releaseCamera();
};

// Screenshots frame themselves, and a shot run has no user to drag anything.
//
// On a desktop the whole city fits and nothing pans (NARROW_VIEWPORT) — except in debug mode, where
// the map drags on any screen: the placed sounds are heard from the middle of the screen (`placeAt`),
// and auditioning the court's falloff means being able to put the court there.
const pan = shot
  ? null
  : attachDragPan(controller, renderer.domElement, aspect,
    () => (isNarrow() || debugMode) && !(steerOn && !steerStick),
    releaseCameraToPlayer);

// The shift strips are up, or a run's first are on their way, and the stick and pedals hidden: see
// `followControlsHidden`.
const controlsHidden = () => Boolean(shiftStrips?.hidesControls()) || Boolean(eventPrize?.hidesControls())
  || firstShiftComing() || roboIntro !== null;
// Pac-Man steering (game/steer.js): a swipe on the map queues the taxi's next turn, and the map
// stops panning so the same thumb can do it — the camera follows the car. Live only while the car
// is the player's to drive: not held at the street race's line (`holdsTaxi` in game/race.js), and with
// nothing that drives itself (the race's staged finish) holding a `pendingTarget`.
const steerLive = () => steerOn && runBegun && pedalsLive() && !fares.state.gameOver
  && !traffic.taxi.pendingTarget && !race?.holdsTaxi() && !pause?.state.paused
  // Free, the stick goes quiet instead (`stick` below): the car stays the player's, and coasts.
  && (steerFree || !controlsHidden());
const steerToScreen = (dx, dz) => {
  const t = traffic.taxi;
  const a = projectToScreen(t.x, 0, t.z);
  const b = projectToScreen(t.x + dx, 0, t.z + dz);
  return { x: b.x - a.x, y: b.y - a.y };
};
const steer = steerOn ? createSteer({
  dom: renderer.domElement,
  taxi: traffic.taxi,
  toScreen: steerToScreen,
  canSteer: steerLive,
  swipe: !steerStick,
  // The overtake moves to the stick with it: flick left round a car, flick right to tuck back in.
  // `?stickpass=classic` keeps the Loco blip combo instead.
  laneFlick: steerStick && !steerFree
    && new URLSearchParams(window.location.search).get('stickpass') !== 'classic',
}) : null;
// The route to the drop-off, planned once at the pickup and then left alone — "a Google Maps route
// to your drop-off" (Tyler, 2026-11-24). It does not follow the player's detours; it is a
// suggestion drawn on the city, re-planned only when the ride's target itself moves (a getaway's
// next checkpoint). `pendingTarget` on the stand-in car is what keys the band's one rollout sweep.
//
// **Free driving re-routes it from the taxi, GPS-style** (Tyler, 2026-12-03: "the path needs to
// route from the taxi as it moves"). A free taxi leaves the suggested route the moment the player
// takes a different street, and a fixed path then pointed back at a corner the car had left. Now the
// band is drawn from the taxi's own lane every frame (so it is trimmed behind the car), and the
// route under it is re-planned only when the lane the taxi is on changes — keyed on the plan's
// endpoints, not re-planned every frame (CLAUDE.md, "Re-planning a route every frame") — and only
// once that lane has held for `GUIDE_SETTLE`, so a car crossing a junction box, where the nearest
// lane flips between arms for a frame or two, does not flick the band between routes.
// `?routelive=classic` keeps the fixed path.
const GUIDE_LIVE = new URLSearchParams(window.location.search).get('routelive') !== 'classic';
const GUIDE_SETTLE = 0.35;
const ROUTE_CHEVRONS = new URLSearchParams(window.location.search).get('routedir') !== 'classic';
let rideGuide = null;
function steerGuide(dt = 0) {
  // In the street race, the way to the flag and then home: the cab is empty, and nothing drives it there.
  const goal = race?.goal() ?? null;
  const riding = goal ? { target: goal } : fares.carrying();
  // No drop-off to guide to while a thrill seeker keeps it to themselves.
  if (!riding || riding.hot || riding.veiled) { rideGuide = null; return null; }
  const taxi = traffic.taxi;
  if (rideGuide?.target !== riding.target) {
    const origin = planOrigin(taxi);
    const route = findRoute(origin, riding.target);
    rideGuide = {
      target: riding.target,
      car: { pendingTarget: riding.target },
      route,
      key: `${origin.i},${origin.j},${origin.d}`,
      pending: null,
      held: 0,
      path: route ? routePath(taxi, route, { onward: false }) : null,
      full: null,
      at: 0,
    };
  } else if (GUIDE_LIVE && freeDrive?.active() && taxi.lane && !taxi.staged) {
    const origin = planOrigin(taxi);
    const key = `${origin.i},${origin.j},${origin.d}`;
    if (key === rideGuide.key) rideGuide.pending = null;
    else if (key !== rideGuide.pending) { rideGuide.pending = key; rideGuide.held = 0; }
    else if ((rideGuide.held += dt) >= GUIDE_SETTLE) {
      const route = findRoute(origin, riding.target);
      if (route) {
        rideGuide.route = route;
        rideGuide.key = key;
        rideGuide.full = routePath(taxi, route, { onward: false });
        rideGuide.at = 0;
      }
      rideGuide.pending = null;
    }
    // The band shrinks smoothly from the car (Tyler, 2026-12-03: the band "snaps" as chunks
    // disappear). It was rebuilt from the taxi's projected lane each frame, which holds still while
    // a new lane settles and then lets a whole junction go at once. Now the path laid at each plan
    // is kept whole and cut, every frame, at the point on it nearest the car — searched forward from
    // the last cut, so a route that passes the same corner twice cannot jump to its second visit.
    // The stand-in car keeps its `pendingTarget`, so redrawing does not replay the band's sweep.
    rideGuide.full ??= rideGuide.path;
    if (rideGuide.full) {
      const cut = trimPathFrom(rideGuide.full, taxi.x, taxi.z, rideGuide.at ?? 0);
      rideGuide.at = cut.at;
      rideGuide.path = cut.path;
    }
  }
  return rideGuide.path ? rideGuide : null;
}
// How many segments past the last cut `trimPathFrom` looks for the car: a straight is one segment
// and a turn eight, so this is several junctions of road.
const TRIM_LOOK = 60;
/** `path` from the point on it nearest (x, z), looking forward from segment `from`. */
function trimPathFrom(path, x, z, from) {
  let best = { d: Infinity, k: from, t: 0 };
  for (let k = from; k < Math.min(path.length - 1, from + TRIM_LOOK); k++) {
    const a = path[k];
    const b = path[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (d < best.d) best = { d, k, t };
  }
  const a = path[best.k];
  const b = path[best.k + 1] ?? a;
  const head = { x: a.x + (b.x - a.x) * best.t, z: a.z + (b.z - a.z) * best.t };
  return { at: best.k, path: [head, ...path.slice(best.k + 1)] };
}
const stickEl = document.getElementById('stick');
// How the stick is held (`STICK_MODES` in game/joystick.js): `?stick=`, or the Settings page's Stick row.
const stickAsked = STICK_MODES.find((m) => m === new URLSearchParams(window.location.search).get('stick'));
const stickMode = () => stickAsked ?? settings.get().stick ?? STICK_MODES[0];
const paintStickMode = () => document.body.classList.toggle('stick-lands', stickMode() !== 'classic');
paintStickMode();
settings.onChange(paintStickMode);
const stick = steerStick && stickEl ? createJoystick({
  el: stickEl,
  toScreen: steerToScreen,
  // Free, the stick queues nothing: it is read as a heading every frame (`freeDrive` below), and
  // a push only counts toward the tip.
  onPush: steerFree
    ? (() => { let last = null; return (dir) => { if (dir != null && dir !== last) steer.count(); last = dir; }; })()
    : (dir) => steer.push(dir),
  back: () => { const at = decisionLane(traffic.taxi); return at ? opposite(at.d) : null; },
  mode: stickMode,
  feel: () => ({ travel: stickDead.throw, dead: Math.min(stickDead.touch, stickDead.throw - 1) }),
}) : null;
fares.setSteered(steerOn);
// What a free taxi cannot drive through: the buildings, and nothing smaller. A field of its own
// rather than the sightline's, which has every tree and lamp post in it — Tyler on the first cut:
// "it gets stuck on everything". Anything under `FREE_SOLID_H` is a kerb, a forecourt or a lawn.
const FREE_SOLID_H = 1.2;
// The graveyard is in it only under `?wallsmash=classic`: its wall breaks (`graveWall` below), and
// nothing else there stops the car.
// The gas station's pylon is out of `roadside.meshes` and driven through (`driveThroughSign`);
// `?signsway=classic` puts it back.
const SIGN_SWAY = new URLSearchParams(window.location.search).get('signsway') !== 'classic';
const freeSolid = steerFree && stick ? buildHeightField(
  city.mesh, ...(city.domeMesh ? [city.domeMesh] : []), ...(garage?.meshes ?? []),
  ...(burger?.meshes ?? []), ...(graveyard && !graveyard.wall ? graveyard.meshes : []), ...(roadside?.meshes ?? []),
  ...(!SIGN_SWAY && roadside?.sign ? [roadside.sign.shell] : []),
  ...(vet ? [vet.shell] : []), ...(roboDepot ? [roboDepot.shell] : []),
) : null;
// And two things smaller than a building that still stop it (Tyler, 2026-12-02: "skate park ramps
// need collision", "big trees should prob get collision"). The skatepark's two quarter pipes and its
// funbox, as boxes beside the buildings' (`skateSolids`, city/skatepark.js; `?skatewall=classic`
// drives through them).
//
// The big trees are driven through and shake (game/treesway.js; Tyler, 2026-12-02: "it doesn't feel
// good to like run into little poles"). Under `?treesway=classic` their trunks are posts again:
// every tree the city planted whose biggest lobe is at least `BIG_TREE_R` across, which is every
// park and courtyard tree (crown 1.09 and up, `treeShape` in city/props.js) and none of the median's
// ornamentals (0.62 at most). A trunk is drawn 0.2 to 0.3 thick; `TRUNK_POST_R` is that and the
// slack for the drawn nose, which reaches past the body's circle (`bodyR`).
//
// And the cruiser parked at the donut shop (Tyler, 2026-12-02: "give the parked cop car ... collision
// ... a little smooth collision box around it so the taxi can kind of roll around it"): a capsule
// down its length, `COP_CAPSULE_R` round — its 0.85 half-width and a little — so its ends are
// round and the taxi slides off them, blended into the kerb beside it (`capsules` in
// `createCollider`). `?copwall=classic` drives through it.
const SKATE_WALL = new URLSearchParams(window.location.search).get('skatewall') !== 'classic';
// ...and, by default, not boxes at all: the taxi rides the bowl (Tyler, 2026-12-24: "easy to get
// stuck in the skate park; maybe we make it possible to drive through the bowl?"). The boxes were
// the pipes' whole footprint, so their open faces were walls and the floor between them a pen; now
// each wheel stands on the park's own surface (`skateHeight` in city/skatepark.js, `groundAt` in
// game/freedrive.js) — up a transition, over the deck and off its back, across the funbox — and
// nothing in the park stops the car. The deck's back, a 1.6 drop to the lawn from the inside, is
// popped up onto from outside at the kerb's climb rate rather than walled: a wall there is the
// one face in the park a car could still pin itself on. `?skateride=classic` is the boxes.
const SKATE_RIDE = new URLSearchParams(window.location.search).get('skateride') !== 'classic';
const TREE_WALL = !TREE_SWAY;
const COP_WALL = new URLSearchParams(window.location.search).get('copwall') !== 'classic';
const LTRAIN_POSTS = new URLSearchParams(window.location.search).get('ltrainposts') !== 'classic';
const COP_CAPSULE_R = 1.0;
const copCapsule = (() => {
  if (!COP_WALL || !donutSite?.carRect) return null;
  const r = donutSite.carRect;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  // The footprint is the car's length plus 0.4 at each end; the capsule's segment stops a radius
  // short of each bumper, so its rounded ends land on them.
  const alongX = r.x1 - r.x0 > r.z1 - r.z0;
  const half = Math.max(0, (alongX ? r.x1 - r.x0 : r.z1 - r.z0) / 2 - 0.4 - COP_CAPSULE_R);
  return alongX
    ? { ax: cx - half, az: cz, bx: cx + half, bz: cz, r: COP_CAPSULE_R }
    : { ax: cx, az: cz - half, bx: cx, bz: cz + half, r: COP_CAPSULE_R };
})();
const BIG_TREE_R = 0.9;
const TRUNK_POST_R = 0.6;
const bigTrunks = (() => {
  const trunks = new Map();
  for (const c of plantedCrowns()) {
    const key = `${c.tx},${c.tz}`;
    trunks.set(key, Math.max(trunks.get(key) ?? 0, c.r));
  }
  return [...trunks].filter(([, r]) => r >= BIG_TREE_R).map(([key]) => {
    const [x, z] = key.split(',').map(Number);
    return { x, z, r: TRUNK_POST_R };
  });
})();
// The drawbridge, once it exists (it is built further down): free driving meets its arms as a wall
// and its rising leaves as Mega Air (`bridgeGate` in game/freedrive.js).
let freeBridge = null;
// WASD for a desktop with no pad (game/keysteer.js): W gas, S brake, A/D the street to the left or
// right. Declared before free driving so its `stick` can read it; it reads `freeDrive.tune` lazily.
const keySteer = steerFree && stick && !shot ? createKeySteer({
  taxi: traffic.taxi, toScreen: steerToScreen, travel: STICK_TRAVEL,
  correct: () => freeDrive?.tune.stickCorrect ?? 0,
}) : null;
// The parked ramp trucks: a flatbed with its bed tilted down, coned off at the kerb, that traffic goes
// round and the taxi goes up and off (game/ramptruck.js). City seed, on a stream of its own, and planned
// here: after the height field that says what the camera can see, before free driving and before the
// piles, props, fire and roadworks that all have to keep off its lane. `?ramptruck=classic` has none.
const rampTruckPlan = planRampTrucks(makeRng(seed + 811), layout, {
  keepOut: [...lColumns.map((c) => ({ x: c.x, z: c.z, r: LTRAIN_DIMENSIONS.FOOTING_W })),
    ...(donutSite?.carPoints ?? []).map((p) => ({ ...p, r: 4 }))],
});
parkRampTrucks(rampTruckPlan);
// It is half up on the pavement, so the lamp that stood there goes; the people walk round it (`NEIGHBOR_POINTS`).
lamps?.fell((x, z) => underRampTruck(rampTruckPlan, x, z, 0.3));
// Where big letters may stand in the street: the title's words and the letter hunt. What the camera sees
// past, and what is already in the road.
const lettersSeen = (() => {
  const { withTrain, bare } = titleTrack(ltrain ? planLTrain() : null);
  return {
    clear: (x, y, z) => sightlineClear(x, y, z) && withTrain(x, y, z),
    clearTrack: (x, y, z) => sightlineClear(x, y, z) && bare(x, y, z),
  };
})();
const standingInRoad = [
  ...(ltrain ? (() => { const plan = planLTrain(); return plan ? plan.columns.map((a) => ({ ...plan.world(a), r: 1.2 })) : []; })() : []),
  // Wide enough to keep a word off a parked ramp truck's stretch of street altogether: pale letters
  // in front of a pale ramp were the one place they stopped reading.
  ...rampTruckPlan.flatMap(({ capsule: c }) => [0, 0.33, 0.67, 1].map((u) => (
    { x: c.ax + (c.bx - c.ax) * u, z: c.az + (c.bz - c.az) * u, r: 3.6 }))),
  ...kerbTraffic({ burger: burger?.site, donut: donutSite }),
];
// The letter hunt, an off-duty event (game/letterhunt.js): a word in the streets, a letter at a time.
const letterHunt = !shot && !letterHuntClassic
  ? tagFx(scene, () => createLetterHunt({
    scene, rng: makeRng(runSeed + 7431), streets: letterStreets({ clear: lettersSeen.clearTrack, blocked: standingInRoad }), bridges: letterBridges(),
  }))
  : null;
const letterWord = letterHunt && document.getElementById('letter-word')
  ? createLetterWord(document.getElementById('letter-word'), HUNT_WORD) : null;
// `?bridgewall=classic`: the river's walls at the bank streets' kerbs and each bridge's road edge, two
// units inside the railings drawn on the walks and the footways (`RAIL_WALL` in game/freedrive.js).
const BRIDGE_WALL = new URLSearchParams(window.location.search).get('bridgewall') !== 'classic';
// One box per cluster of buildings, off their height field (`buildingBoxes` in game/freedrive.js).
const freeBoxes = steerFree && stick ? [
  ...buildingBoxes(freeSolid, { minH: FREE_SOLID_H, outlines: city.flatironWall ? [city.flatironWall] : [] }),
  ...(SKATE_WALL && !SKATE_RIDE && props.skatepark ? skateSolids(props.skatepark) : []),
  ...(chainlink ? [chainlink.box] : []), ...(roboDepot ? [roboDepot.box] : []),
] : [];
const freeDrive = steerFree && stick ? createFreeDrive({
  drawbridge: () => freeBridge,
  groundAt: SKATE_RIDE && props.skatepark ? (x, z) => skateHeight(props.skatepark, x, z) : () => null,
  boxes: freeBoxes,
  posts: TREE_WALL ? bigTrunks : [],
  // The L's columns are steered round, not hit (`nudgeRoundPosts` in game/freedrive.js);
  // `?ltrainposts=classic` drives through them as before.
  nudgePosts: LTRAIN_POSTS ? lColumns.map((c) => ({ x: c.x, z: c.z, r: LTRAIN_DIMENSIONS.COLUMN_W / 2 })) : [],
  // ...and the drawbridge's corner pillars, with the walls beside them ramped (`drawbridgeWalls`).
  capsules: [
    ...(copCapsule ? [copCapsule] : []),
    ...rampTruckCapsules(rampTruckPlan),
    ...drawbridgeWalls({ stunt: new URLSearchParams(window.location.search).get('bridgejump') !== 'classic' }),
  ],
  ramps: rampTruckLaunches(rampTruckPlan),
  breakables: graveyard?.wall ?? null,
  onSmash: (hit) => smashGraveWall(hit),
  gear: taxiGear,
  locoSpeed: () => boostCruise(),
  // The burn, not `taxi.boost`: that one carries the boost's one-second tail for the rules.
  locoHeld: () => boost.isActive() && !traffic.taxi.staged,
  // The gas pedal (`gasPedal`), Loco having a button of its own. A thumb left on Loco once the burn
  // ends is a foot on the gas, not a car rolling to a stop.
  gasHeld: () => (gasHeld || boost.state.held) && !traffic.taxi.staged,
  taxi: traffic.taxi,
  // Read only, for the corner pilot to pick an opening past (`PILOT_RUN` in game/freedrive.js);
  // `?pilotgap=classic` flies its own lane whatever is in it.
  nearby: new URLSearchParams(window.location.search).get('pilotgap') === 'classic' ? () => [] : () => traffic.cars,
  // The pad's left stick first, in the touch stick's own units (game/gamepad.js), then WASD
  // (game/keysteer.js), then the touch stick. Which one last steered picks the Drive panel's
  // steering profile (`useInput`); the keys drive on the pad's, both being a desk and not a thumb.
  stick: () => {
    if (controlsHidden()) return null;
    const p = gamepad?.vector();
    if (p) { useStickInput('pad'); return p; }
    const k = keySteer?.vector();
    if (k) { useStickInput('pad'); return k; }
    const v = stick.vector();
    if (!v || v.len < STICK_DEAD_ZONE) return null;
    useStickInput('touch');
    return v;
  },
  toScreen: steerToScreen,
  live: steerLive,
  assist: new URLSearchParams(window.location.search).get('freeassist') !== 'off',
}) : null;
// A free taxi can run on past the ring road into the fog (`EDGE_REACH`); the chase follows it half
// of the way, which keeps the car framed without spending the screen on empty sky.
if (freeDrive) controller.setFollowMargin(freeDrive.collider.edgeReach * 0.5);
// The drift's exit kick and refund (`DRIFT_KICK_DEG` in game/freedrive.js); `?driftkick=classic`
// leaves the drift a slide that pays nothing.
if (freeDrive && new URLSearchParams(window.location.search).get('driftkick') === 'classic') {
  freeDrive.tune.driftKick = 0;
}
// Lane assist is turned up in Joystick mode (`laneAssist`, `keepMax`, `laneRate` in FREE_TUNING);
// `?laneassist=classic` puts back the strength it had.
const LANE_ASSIST_CLASSIC = { laneAssist: 0.8, keepMax: 15, laneRate: 2.5 };
if (freeDrive && new URLSearchParams(window.location.search).get('laneassist') === 'classic') {
  Object.assign(freeDrive.tune, LANE_ASSIST_CLASSIC);
}
// Lane assist through the Y and the V (`LANE_THROUGH` in game/freedrive.js): hands off, it follows the
// junction's own path onto the road carrying on; `?lanethrough=classic` lets go at the end of the lane.
if (freeDrive && new URLSearchParams(window.location.search).get('lanethrough') === 'classic') {
  freeDrive.tune.laneThrough = 0;
}
// Lane assist waits for a corner's slide to end before it pulls on a held stick (`LANE_SETTLE` in
// game/freedrive.js); `?lanesettle=classic` pulls mid-slide, which swung the nose past the street.
if (freeDrive && new URLSearchParams(window.location.search).get('lanesettle') === 'classic') {
  freeDrive.tune.laneSettle = 0;
}
// A slide of the thumb after a turn is a new push (`PUSH_SETTLED` in game/freedrive.js);
// `?pushturn=classic` judges it from the street the car was on when the thumb came down.
if (freeDrive && new URLSearchParams(window.location.search).get('pushturn') === 'classic') {
  freeDrive.tune.pushTurn = 0;
}
// Against a wall the stick keeps the nose (`WALL_SQUARE` in game/freedrive.js); `?wallhold=classic`
// lets the wall swing it, which turned the taxi off sideways from a thumb held still.
if (freeDrive && new URLSearchParams(window.location.search).get('wallhold') === 'classic') {
  freeDrive.tune.wallHold = 0;
}
// One reading per push, and a gentler lane pull under a held stick (`PUSH_REST`, `KEEP_HELD` in
// game/freedrive.js); `?onepush=classic` reads the push again every frame.
if (freeDrive && new URLSearchParams(window.location.search).get('onepush') === 'classic') {
  freeDrive.tune.onePush = 0;
  freeDrive.tune.keepHeld = 0;
}
// A flick inside a turn is a small correction (`FLICK_TIME` in game/freedrive.js); `?flick=classic` takes
// it as a full push the other way.
if (freeDrive && new URLSearchParams(window.location.search).get('flick') === 'classic') {
  freeDrive.tune.flick = 0;
}
// A thumb rolled round the rim keeps the taxi turning the way it leads (`ROLL_RIM` in game/freedrive.js);
// `?thumbroll=classic` always takes the short way round.
if (freeDrive && new URLSearchParams(window.location.search).get('thumbroll') === 'classic') {
  freeDrive.tune.thumbRoll = 0;
}
// The pilot cuts across open ground to the street (`CUT_FROM` in game/freedrive.js);
// `?bankcut=classic` waits for the corner to open.
if (freeDrive && new URLSearchParams(window.location.search).get('bankcut') === 'classic') {
  freeDrive.tune.bankCut = 0;
}
// A flick round the car ahead is a whole pass, out, by and back (`PASS_STILL` in game/freedrive.js);
// the Pass assist row in Settings, live, and `?passassist=classic` leave it to the thumb.
if (freeDrive) {
  const passForced = new URLSearchParams(window.location.search).get('passassist') === 'classic';
  const setPassAssist = (v) => { freeDrive.tune.passAssist = v.passAssist && !passForced ? 1 : 0; };
  setPassAssist(settings.get());
  settings.onChange(setPassAssist);
}
// The turn detent (`turnDetent` in game/freedrive.js) is off by default since Tyler, 2026-12-24
// ("turn off 'turn' by default; lane and pilot feel good"): lane assist and the corner pilot square
// a turn up between them. `?turnassist=classic` puts it back, holding a nose that comes round a corner
// on the street.
if (freeDrive && new URLSearchParams(window.location.search).get('turnassist') === 'classic') {
  freeDrive.tune.turnDetent = 1;
}
// Corners clipped by the edge of the body are steered round, not snagged on (`nudgeRoundCorners` in
// game/freedrive.js); `?corners=classic` meets them as walls.
if (freeDrive && new URLSearchParams(window.location.search).get('corners') === 'classic') {
  freeDrive.tune.cornerReach = 0;
}
// The corner pilot steers a turn onto the street the stick asks for (`PILOT_*` in game/freedrive.js);
// `?pilot=classic` leaves the turn to the stick.
if (freeDrive && new URLSearchParams(window.location.search).get('pilot') === 'classic') {
  freeDrive.tune.pilot = 0;
}
// `?pilotown=classic`: the pilot lets go 30° short of the street and lane assist takes the rest, as
// it first did (`PILOT_DONE` in game/freedrive.js).
if (freeDrive && new URLSearchParams(window.location.search).get('pilotown') === 'classic') {
  freeDrive.tune.pilotOwn = 0;
}
// `?pilotless=classic`: the pilot flies every turn it is asked for, rather than only stepping in when
// the stick's own swing would hit something (`PILOT_LESS` in game/freedrive.js).
if (freeDrive && new URLSearchParams(window.location.search).get('pilotless') === 'classic') {
  freeDrive.tune.pilotLess = 0;
}
if (freeDrive && !BRIDGE_WALL) freeDrive.tune.bridgeWall = 0;
// `?favourturn=classic`: a push past a side street toward straight behind rounds to the nearest street,
// a reversal included, rather than to the side street unless it is within 23° of behind (`reverseCone`).
if (freeDrive && new URLSearchParams(window.location.search).get('favourturn') === 'classic') {
  freeDrive.tune.reverseCone = 0;
}
// Off the arch (`bigAir` in game/freedrive.js): the hop, and Big Air with a kick in hand.
// `?freeair=classic` drives over the arches flat.
if (freeDrive && new URLSearchParams(window.location.search).get('freeair') === 'classic') {
  freeDrive.tune.bigAir = 0;
}
// The creep (`creep` in game/freedrive.js): the stick alone, off the gas, moves the car a little.
// `?creep=classic` leaves a parked car parked until the gas goes down.
if (freeDrive && new URLSearchParams(window.location.search).get('creep') === 'classic') {
  freeDrive.tune.creep = 0;
}
// Reverse (`reverseStick` in game/freedrive.js): the brake with the stick pulled back.
// `?reverse=classic` backs up on the brake alone.
if (freeDrive && new URLSearchParams(window.location.search).get('reverse') === 'classic') {
  freeDrive.tune.reverseStick = 0;
}
// The drawbridge (`bridgeGate`): its arms a wall, its rising leaves Mega Air. `?freebridge=classic`
// drives across it whatever it is doing, as free driving first did.
if (freeDrive && new URLSearchParams(window.location.search).get('freebridge') === 'classic') {
  freeDrive.tune.bridgeGate = 0;
}
// Smashing the arms (`bridgeSmash` in game/freedrive.js): on the gas, the arms give whenever the
// leaves are below 45°, rising or falling. `?bridgesmash=classic` keeps the rails' window: rising
// through 8°–45° only.
if (freeDrive && new URLSearchParams(window.location.search).get('bridgesmash') === 'classic') {
  freeDrive.tune.bridgeSmash = 0;
}
// The handbrake drift (`driftHold` in game/freedrive.js): hold the brake through a turn to slide,
// let go to kick. `?drift=classic` puts back the tap: a quick brake tap mid-turn, back on the gas,
// straighten up.
if (freeDrive && new URLSearchParams(window.location.search).get('drift') === 'classic') {
  freeDrive.tune.driftHold = 0;
}
// ...and how it slides (`driftIce`): keeping its speed, tail out, for as long as the brake is held.
// `?driftice=classic` puts back the handbrake that scrubbed speed first and gripped again on its own.
if (freeDrive && new URLSearchParams(window.location.search).get('driftice') === 'classic') {
  freeDrive.tune.driftIce = 0;
}
// Gas and brake is the default (`gasPedal` in FREE_TUNING); `?pedals=classic` puts back cruise and
// Loco, where hands off holds cruise and Loco is a boost on top.
if (freeDrive && new URLSearchParams(window.location.search).get('pedals') === 'classic') {
  freeDrive.tune.gasPedal = 0;
}
// What the URL switched above, so the Save button (game/tunesave.js) does not bake a `?…=classic`
// into FREE_TUNING. Read before the Drive panel puts its stash back, which is a different thing.
const freeUrlKeys = freeDrive ? Object.keys(FREE_TUNING).filter((k) => freeDrive.tune[k] !== FREE_TUNING[k]) : [];

// The steering debug overlay, a tool for tuning free driving.
// Both tools under `?dev` or `?debug` (or `?driveviz`, which asks for the overlay outright), and
// whenever Joystick mode is switched on in the debug settings — which is the only way to them in the
// iOS app, where there is no URL to add a flag to (Tyler, 2026-12-03: tune the turning "while playing
// on mobile"). A player who never turns Joystick mode on gets neither the 🎛 button nor the overlay,
// and drives on the shipped values — what the panel saved on this device is only put back when the
// panel is there to show it.
const driveTools = !shot && (devMode || new URLSearchParams(window.location.search).has('debug')
  || new URLSearchParams(window.location.search).has('driveviz') || settings.get().joystick);
const driveDebug = freeDrive && driveTools ? createDriveDebug({
  scene, taxi: traffic.taxi, freeDrive,
  on: new URLSearchParams(window.location.search).has('driveviz')
    && new URLSearchParams(window.location.search).get('driveviz') !== 'walls',
  // `?driveviz=turn`: only the turn detent's layer, for judging when it is holding a corner.
  only: new URLSearchParams(window.location.search).get('driveviz') === 'turn' ? 'turn'
    : new URLSearchParams(window.location.search).get('driveviz') === 'pilot' ? 'pilot' : null,
}) : null;
// `?driveviz=walls`: the collider's walls drawn over the city (game/wallviz.js) — red where the car
// meets them, faint yellow where its centre stops — to see where they and the drawn city disagree.
// `&walls` beside another overlay draws it too, so a recorded drive (`?driveviz=pilot`) can show it.
if (freeDrive && (new URLSearchParams(window.location.search).get('driveviz') === 'walls'
  || new URLSearchParams(window.location.search).has('walls'))) {
  import('./game/wallviz.js').then(({ createWallViz }) => {
    const viz = createWallViz({ scene, collider: freeDrive.collider, bodyR: () => freeDrive.tune.bodyR });
    window.__taxi && (window.__taxi.wallViz = viz);
  });
}
// The drive recorder (game/driverec.js): every free-driving step to `drive-logs/` while the pilot
// view is up. Dev server only — behind `import.meta.env.DEV` the import is dropped from the build.
let driveRec = null;
if (import.meta.env.DEV && driveDebug && new URLSearchParams(window.location.search).get('driveviz') === 'pilot') {
  import('./game/driverec.js').then(({ createDriveRecorder }) => {
    driveRec = createDriveRecorder({
      freeDrive, taxi: traffic.taxi, cars: () => traffic.cars,
      header: () => ({
        url: window.location.href, citySeed: seed, runSeed,
        graveWall: graveyard?.wall ? graveyard.wall.chunks.map((c) => ({ cx: c.cx, cz: c.cz, hx: c.hx, hz: c.hz,
          alongX: c.alongX, nx: c.nx, nz: c.nz, pier: Boolean(c.pier), alive: c.alive !== false })) : null,
      }),
    });
  });
}
// The Drive panel (game/drivetune.js): live sliders over `freeDrive.tune` and `quarterView`. `T`
// or the 🎛 button opens it. Not in a still, which has no one driving.
const driveTune = freeDrive && driveTools ? createDriveTune({
  car: freeDrive.tune, carDefault: FREE_TUNING,
  gameLoco: () => boostCruise(),
  quarter: quarterView, quarterDefault: QUARTER_VIEW,
  dead: stickDead, deadDefault: STICK_DEAD_DEFAULT,
  input: gamepad?.active() ? 'pad' : 'touch',
  padDefault: PAD_STEER,
  debugViz: { on: () => driveDebug?.on() ?? false, set: (on) => driveDebug?.set(on) },
}) : null;
driveDebug?.onToggle(() => driveTune?.refresh());
if (driveTune) useStickInput = driveTune.useInput;
// ...and its 🎛 button can be switched off in the ⚙️ panel (`driveButton`), live.
if (driveTune) {
  driveTune.setShown(settings.get().driveButton);
  settings.onChange((v) => driveTune.setShown(v.driveButton));
}
const dust = tagFx(scene, () => createDust(scene, camera, makeRng(seed + 77)));
const spray = tagFx(scene, () => createSpray(scene, makeRng(seed + 78)));
const turf = tagFx(scene, () => createTurf(scene, makeRng(seed + 79)));

// A post box and a hot dog cart on the kerb, which an overtake up onto the pavement takes out — see
// game/streetprops.js. City seed for where they stand, after the sightline field exists (they only
// go where the camera can see them) and clear of the rain's street lamps. Run seed for the spray.
const lampSpots = lamps?.spots.map((p) => ({ x: p.px, z: p.pz })) ?? [];
const streetPropPlan = planStreetProps(makeRng(seed + 211), layout, [...lampSpots, ...(donutSite?.carPoints ?? [])])
  .filter((p) => !underRampTruck(rampTruckPlan, p.x, p.z, 0.8));
// The square by the V's (café tables, newspaper boxes) and the riverwalk's go after the plan the native bake reads.
const riverwalk = planRiverwalk();
// Edit mode can put down kinds this city has none of (game/propplace.js).
const placingProps = Boolean(import.meta.env.DEV && devMode);
const streetProps = createStreetProps(scene, placedProps.settle(STREET_KINDS,
  [...streetPropPlan, ...planSquareProps(layout), ...riverwalk.props, ...planParkBenches(props)], STREETPROPS_MODE === 'on'),
{
  dust, rng: makeRng(runSeed + 212), live: placingProps,
  // Not down on top of a building (`hit.slide` in game/streetprops.js).
  solidAt: (x, z) => freeBoxes.some((b) => boxDistance(x, z, b) < 0.6),
});
// A park's bench is in the parks' own mesh: one taken away by hand is folded out of it.
for (const p of placedProps.dropped) p.plan.standIn?.(false);
const standingBenches = props.benches.filter((b) => !placedProps.took('bench', b.x, b.z));

// Bags piled on the kerb at street corners, and the garbage truck that drives round collecting them
// — see game/garbage.js. City seed for where the piles stand (clear of the lamps and the street
// props' swipe), run seed for the bags and the truck. The truck is a car in traffic like the fire
// engine, and holds off in shot mode and through the opening vignette. `?garbage=soon` brings it on
// a second in; `?garbage=classic` has neither.
// The Snow Day's snowplow (game/plow.js): a car in traffic working the main roads, clearing the
// lane behind its blade, where the taxi gets its grip back. Run seed; off the snow, nothing.
// The cover it waits for: the Snow Day's settled 0.6 less a margin, well past the first patches.
const PLOW_COVER = 0.45;
const plow = createPlow({
  rng: makeRng(runSeed + 359), scene, traffic, snow,
  // Its own pool for the spray off the blade (game/plow.js, SPRAY_STEP); none on a dry day.
  // Named apart from the taxi's `dust`, which the native port fills by name (docs/native.md).
  spray: snow ? tagFx(scene, () => {
    const pool = createDust(scene, camera, makeRng(runSeed + 361));
    pool.mesh.name = 'plow-spray';
    return pool;
  }) : null,
  // Not until there is a good cover to clear (Tyler, 2026-12-02: "let's not spawn the snowplow until
  // there's a good snow cover on the ground"). In an Arcade snow spell that is the cover at the
  // middle of the city, so the snow has spread over about half of it: ~115 s into the spell from a
  // start 0.7 of the way to a corner (measured off `coverAt`), so a 180-240 s spell always
  // gets it, for its second half. A Snow Day opens on 0.6 and never waits.
  blocked: () => Boolean(shot) || traffic.taxi.staged
    || (weatherTurn !== null ? weatherTurn.coverAt(0, 0) : snow?.state.level ?? 0) < PLOW_COVER,
});
for (const mesh of plow.emissiveMeshes) markEmissive(mesh, 'siren');
if (snow) taxiPlowed = () => snow.trackAt(traffic.taxi.x, traffic.taxi.z) >= PLOWED;

const garbage = createGarbage({
  rng: makeRng(runSeed + 731), scene, traffic,
  plan: planTrashPiles(makeRng(seed + 733), layout,
    [...lampSpots, ...streetPropPlan.map((p) => ({ x: p.x, z: p.z, r: PROP_KEEP_OUT })),
      ...(donutSite?.carPoints ?? []).map((p) => ({ ...p, r: PROP_KEEP_OUT }))]),
  blocked: () => Boolean(shot) || traffic.taxi.staged,
  soon: new URLSearchParams(window.location.search).get('garbage') === 'soon',
  // Diesel puffs out of its stack, off the shared dust pool; `?truckpuff=classic` for none.
  exhaust: { dust, rng: makeRng(runSeed + 737) },
});
// The beacon blooms at the cruiser's bar's strength.
for (const mesh of garbage.emissiveMeshes ?? []) markEmissive(mesh, 'siren');

// The robo-taxis: driverless cabs in traffic that crawl about town and steal waiting riders — see
// game/robotaxi.js. They turn up after the first delivery and hold off in shot mode and through
// the opening vignette, like the garbage truck. `?robotaxi=soon` brings them on from the start;
// `?robotaxi=classic` has none.
const roboParam = new URLSearchParams(window.location.search).get('robotaxi');
// Arcade goes without them for now (Tyler, 2026-12-05: "hide robos for now, keep em for story
// mode"), so its rider race is three riders, patience and walk-offs, with nobody to lock on.
// `?arcaderobos=classic` puts them back on Arcade's road as the race had them.
const arcadeRobos = new URLSearchParams(window.location.search).get('arcaderobos') === 'classic';
// ...until the shifts bring them (Tyler, 2026-12-24): how many is the shift's (shiftplan.js), and every
// shift makes them a little keener (robotaxi.js SHIFT_ROBOS). `?shiftrobos=classic`
// keeps Arcade without them, as above.
const shiftRobosOn = new URLSearchParams(window.location.search).get('shiftrobos') !== 'classic';
const shiftFleet = () => (shiftRobosOn && wavesOn() ? shiftRobos(waves.state.wave) : null);
// Ramming one with a rider aboard pops the rider out onto the kerb for the taxi to take (fares.js
// `robotSpill`, Tyler, 2026-12-24). `?robospill=classic` leaves them riding.
const roboSpill = new URLSearchParams(window.location.search).get('robospill') !== 'classic';
// Ride share (game/rideshare.js, Tyler, 2026-11-29): a hidden tally of how the race is going. Your
// drop-offs pull it your way by their combo, theirs push it back, and the fleet follows it — more
// robo-taxis out while you are winning, fewer while you are not. Ramming or Big Air takes one out
// (`robotaxis.disable`, the crash path). It was drawn as a bar that ended the run when it emptied
// ("Replaced!"); Tyler cut both on 2026-11-30 and kept the fleet. `?share=classic` is the race
// without it: the drop-off ramp, and no ram-to-disable.
const shareClassic = new URLSearchParams(window.location.search).get('share') === 'classic';
const rideShare = createRideShare();
const shareOn = () => riderRace() && !shareClassic && Boolean(robotaxis);
const shareSparkRng = makeRng(runSeed + 762);
// Which of the three bodies each one wears (geometry/robofleet.js), shuffled a run so the first to
// turn up is not always the same car, on a stream of its own. `?robolook=classic` is the silver pod;
// `?robolook=blade` (or arrow, prism, or a list) dresses all of them in what it names.
const roboLookParam = new URLSearchParams(window.location.search).get('robolook');
const roboLooks = (() => {
  if (roboLookParam === 'classic') return null;
  const asked = (roboLookParam ?? '').split(',').filter((look) => FLEET_LOOKS.includes(look));
  if (asked.length) return asked;
  const rng = makeRng(runSeed + 763);
  return FLEET_LOOKS.map((look) => ({ look, key: rng.next() })).sort((a, b) => a.key - b.key).map((l) => l.look);
})();
const ROBO_ARC = paletteColor('roboArc');
const ROBO_HOT = paletteColor('roboDown');
// Up out of their depot and back down into it (game/roborun.js, Tyler, 2027-01-01: "hook it up for robos to come and go
// naturally"). `?robodepot=classic` has them come on anywhere off screen and fade out where they stand, as a city without
// a depot does, and no scene when they first arrive.
const roboRun = roboDepot && new URLSearchParams(window.location.search).get('robodepot') !== 'classic'
  ? createRoboRun({ site: roboDepot.drive, traffic }) : null;
const robotaxis = roboParam === 'classic' ? null : createRoboTaxis({
  depot: roboRun,
  looks: roboLooks,
  rng: makeRng(runSeed + 761), scene, traffic, fares,
  // Story keeps them off the road until a day says otherwise (days.js `robo`): they roll out at
  // Monday's buzzer, and no day after it is built yet. Arcade has them as before; `?robotaxi=soon`
  // brings them in on any day, for looking at them.
  blocked: () => Boolean(shot) || traffic.taxi.staged
    || (today !== null && !today.robo && roboParam !== 'soon')
    || (runMode === 'arcade' && !arcadeRobos && !shiftFleet() && roboParam !== 'soon'),
  soon: roboParam === 'soon',
  shiftFleet,
  spill: roboSpill,
  // Off duty between shifts the board is the break's (its race or robbery), not theirs.
  offDuty: () => Boolean(shiftFleet()) && waves.breakLeft(fares.state.elapsed) > 0,
  race: riderRace,
  // The teal heads (or the cyan pie) over a car with a rider aboard; `?riders=classic` goes without, as before.
  occupiedPie: !ridersClassic,
  claimRing: roboClaimShown || ridersClassic,
  fleetSize: shareClassic ? null : () => rideShare.fleet(),
  spawnGap: shareClassic ? null : () => rideShare.spawnGap(),
  // The first one of a race comes on beside a rider, for the follow-cam to show it picking them up
  // (`startLockBeat`).
  spawnNear: () => riderRace() && lockBeatOn && !lockTaught,
  onDelivered: () => { if (shareOn()) rideShare.roboDelivered(); },
  // Down after a ram: a shower off the roof as it goes down, then a pop every half second or so,
  // thrown any which way (two bursts back to back, so it reads as a short-out, not a single spit).
  onSpark: (car, robo, big) => {
    const yaw = shareSparkRng.next() * Math.PI * 2;
    const { signX, signY } = robo.rig;
    if (signY) {
      // The fleet's come out of the sign (geometry/robofleet.js), up and over, and bounce on the road:
      // a fountain all the way round on the hit, then a spit one way or another as it shorts.
      const y = ROAD_Y + signY;
      const x = car.x + Math.cos(car.yaw) * signX;
      const z = car.z - Math.sin(car.yaw) * signX;
      const up = { floor: ROAD_Y + 0.05, fine: 0.62 };
      const jets = big ? 8 : 2;
      for (let k = 0; k < jets; k++) {
        const way = yaw + (big ? k / jets : shareSparkRng.next()) * Math.PI * 2;
        sparks.burst(x, y, z, way, big ? 10 : 8, 0,
          { ...up, reach: big ? 1.05 : 0.7, lift: big ? 2.6 : 2.1, tint: k % 2 ? ROBO_HOT : null });
      }
      // And some of the arc's own colour among the hot metal.
      sparks.burst(x, y, z, yaw, big ? 14 : 4, 0, { ...up, reach: 0.5, lift: 3, tint: ROBO_ARC });
      return;
    }
    const count = big ? 18 : 9;
    sparks.burst(car.x, ROAD_Y + 1.4, car.z, yaw, count, big ? 6 : 4.5);
    sparks.burst(car.x, ROAD_Y + 1.1, car.z, yaw + Math.PI * (0.6 + 0.8 * shareSparkRng.next()), count, big ? 5 : 3.5);
  },
});
if (robotaxis) roboClaimOf = robotaxis.claimOf;
for (const mesh of robotaxis?.emissiveMeshes ?? []) markEmissive(mesh, 'siren');
// `?robodebug`: each robo-taxi's route and goal drawn on the map (game/robodebug.js).
const roboDebug = robotaxis && new URLSearchParams(window.location.search).has('robodebug')
  ? createRoboDebug(scene, robotaxis) : null;

// The people who live here (game/neighbors.js): walking round their block, in line at a shop, on the
// park benches, talking on the grass. Built here because it is the first point where everything they
// have to keep off is standing: the sightline field, the lamps, the street props, the bags. Run seed
// for who is out and where. `?neighbors=classic` for none.
const NEIGHBOR_AREAS = [...lampKeepOff(props), ...(donutSite?.carRect ? [donutSite.carRect] : [])];
const NEIGHBOR_POINTS = [
  ...lampSpots.map((p) => ({ ...p, r: 0.2 })), ...streetPropPlan.map((p) => ({ x: p.x, z: p.z, r: 0.7 })),
  ...garbage.piles.map((p) => ({ x: p.x, z: p.z, r: 1 })),
  ...(props.statue ? [{ x: props.statue.x, z: props.statue.z, r: 3 }] : []),
  ...(props.boombox ? [{ x: props.boombox.x, z: props.boombox.z, r: 0.8 }] : []),
  ...standingBenches.map((p) => ({ x: p.x, z: p.z, r: 0.9 })),
  ...rampTruckPlan.flatMap(({ capsule: c }) => [0, 0.2, 0.4, 0.6, 0.8, 1].map((u) => (
    { x: c.ax + (c.bx - c.ax) * u, z: c.az + (c.bz - c.az) * u, r: c.r }))),
];
/** What a neighbor can stand next to: a kerb, a bench, a lawn. Taller than this is in the way. */
const NEIGHBOR_STEP = 0.9;
/** Up on a block rather than out in the road. */
const onBlock = (x, z) => layout.some(({ bounds: b, type }) => type !== 'river' && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
/** Nothing standing within `r` of here. The field's cells are half a unit, so a ring of eight will do. */
function neighborClear(x, z, r) {
  for (const p of NEIGHBOR_POINTS) if (Math.hypot(p.x - x, p.z - z) < p.r + r) return false;
  for (const a of NEIGHBOR_AREAS) {
    if (a.r !== undefined ? Math.hypot(a.x - x, a.z - z) < a.r + r
      : x > a.x0 - r && x < a.x1 + r && z > a.z0 - r && z < a.z1 + r) return false;
  }
  if (heightAt(x, z) > NEIGHBOR_STEP) return false;
  for (let k = 0; k < 8; k++) {
    if (heightAt(x + Math.cos(k * Math.PI / 4) * r, z + Math.sin(k * Math.PI / 4) * r) > NEIGHBOR_STEP) return false;
  }
  return true;
}
// The fire hydrants the taxi takes off at the bolts (game/hydrants.js). City seed for where, off everything
// already on the kerb, and the neighbors walk round them.
const hydrantPlan = planHydrants(makeRng(seed + 827), layout, (x, z, r) => neighborClear(x, z, r)
  && !streetPropPlan.some((p) => Math.hypot(p.x - x, p.z - z) < 2.5)
  && !rampTruckPlan.some((p) => Math.hypot(p.x - x, p.z - z) < 7) && !underRampTruck(rampTruckPlan, x, z, 0.8));
NEIGHBOR_POINTS.push(...hydrantPlan.map((p) => ({ x: p.x, z: p.z, r: 0.45 })));
// Off the end of the list on purpose: a hydrant put down by hand moves none of the ones above.
NEIGHBOR_POINTS.push(...placedProps.points());
const hydrants = createHydrants(scene, placedProps.settle(['hydrant'], [...hydrantPlan, ...riverwalk.hydrants], HYDRANTS_MODE === 'on'),
  { rng: makeRng(runSeed + 829), airborne: airborneHeight, live: placingProps });
const NEIGHBOR_DOORS = NEIGHBORS_CLASSIC ? [] : entrances(cityFaces);   // the shop doors, for the lines
const neighborRng = makeRng(runSeed + 941);
const neighbors = NEIGHBORS_CLASSIC ? null : createNeighbors(scene, neighborRng, planNeighbors(neighborRng, {
  blocks: layout, benches: standingBenches, clear: neighborClear,
  doors: NEIGHBOR_DOORS,
}), {
  watch: scatterWatch, clear: neighborClear, dancingAt, benchUp: streetProps.benchUp,
  // Following its lanes the taxi is only ever on the pavement during an overtake that chose it, and
  // nobody should jump at a car turning a corner. Steered, it can come from anywhere.
  reachable: () => steerFree || onBlock(traffic.taxi.x, traffic.taxi.z),
  ridersAt: () => fares.waitingAll().map((f) => f.slot.passenger.group.position),
  groundAt: (x, z) => (onBlock(x, z) ? KERB_H + 0.01 : ROAD_Y),
});

// The city's entrance: buildings and trees rise out of the ground in a wave that spreads from the
// taxi's spawn — the run starts where the player's car is, and the city builds itself outward from
// them — with a puff of dust off each building's footprint as it lands. See game/cityentry.js. It
// borrows the boost trail's dust pool rather than building one of its own: the entrance runs out
// in the opening seconds, long before anything else can be spending slots. Shot mode settles it
// below, next to the markers — a frozen frame of half-grown city is never the screenshot anybody
// asked for.
const cityEntry = createCityEntry({
  enabled: CITY_ENTRY,
  // The garage rises with everything else, shell and shutter alike — both are stamped with the one
  // anchor, so it comes up as a building rather than as a building and a door.
  meshes: [city.mesh, ...city.glass, ...(city.frames ? [city.frames] : []), ...(city.domeMesh ? [city.domeMesh] : []), ...(westEdge ? [westEdge.towers, ...westEdge.glass] : []), ...(westEdge?.frames ? [westEdge.frames] : []), propsMesh, grass.mesh, canopyFuzz.mesh, ...(garage?.meshes ?? []),
    ...(burger?.meshes ?? []), ...(graveyard?.meshes ?? []), ...(roadside?.meshes ?? []),
    ...(vet?.meshes ?? []), ...(donut?.meshes ?? []), ...(policeYard ? [policeYard.glow] : []), ...(hospital ? [hospital.mesh, hospital.glass, hospital.sign] : []), ...(chainlink ? [chainlink.mesh] : []), ...billboards.flatMap((b) => b.meshes), ...(crane?.meshes ?? []), ...(loft ? [loft.mesh] : []),
    ...(lamps ? [lamps.posts, lamps.heads] : []),
    ...(props.courtMesh ? [props.courtMesh] : []), ...(props.skateMesh ? [props.skateMesh] : []),
    ...(props.pondMesh ? [props.pondMesh] : []), ...(graffiti ? [graffiti] : [])],
  // The two things in the city the wave's vertex shader cannot reach, because they turn: the
  // depot's sign and the burger over the drive-through. See the `objects` note in
  // game/cityentry.js.
  objects: [...(garage ? [garage.entryObject] : []), ...(burger ? [burger.entryObject, { ...burger.entryObject, object: burgerSmoke.mesh }] : []),
    ...(vet ? [vet.entryObject] : []), ...(donut?.entryObjects ?? []), ...(policeYard?.entryObjects ?? []), ...(roboDepot ? [roboDepot.entryObject] : []), ...(crane ? [crane.entryObject] : []), ...(pigeons ? [pigeons.entryObject] : []),
    ...(graveyard ? [graveyard.entryObject] : []),
    ...hoopers.entryObjects, ...rink.entryObjects, ...boombox.entryObjects, ...skaters.entryObjects,
    ...(neighbors?.entryObjects ?? []),
    ...tubeMan.entryObjects, ...(roadside?.entryObjects ?? []), ...(ltrain?.entryObjects ?? []),
    ...streetProps.entryObjects, ...garbage.entryObjects, ...fences.entryObjects, ...hydrants.entryObjects],
  sites: [...city.entrySites, ...(garage ? [garage.entrySite] : []),
    ...(burger ? [burger.entrySite] : []), ...(graveyard ? [graveyard.entrySite] : []),
    ...(roadside ? [roadside.entrySite] : [])],
  dust,
  // The spawn point for now — the wave is re-aimed at the taxi's *post-warmup* position at the
  // bottom of this file, which is where the player actually first sees the car.
  from: { x: traffic.taxi.x, z: traffic.taxi.z },
});
// The L's intro runs on the city entry's wave and levers, but on its own clock, since the track
// is still being laid after the last building has landed.
const replayLTrainIntro = (from) => ltrain?.intro?.start(from, cityEntry.tuning());
// Play again opens on the standing city; `?rerunentry=classic` grows it again every run (see `rerun`).
const RERUN_ENTRY = new URLSearchParams(window.location.search).get('rerunentry') === 'classic';
replayLTrainIntro(traffic.taxi);
if (litPanes || lamps || depotPanes) {
  rainLightsOn = () => {
    if (cityEntry.running()) return;
    for (const mesh of [litPanes, lamps?.pools, depotPanes]) if (mesh) mesh.visible = true;
    rainLightsOn = null;
  };
}
// The whole crash detonation — shockwave, fireball and shards — behind one `fire()` per car. One
// pool serves both cars: nothing here is re-shot from a stored position, so a second call cannot
// drag the first car's wreckage across to the second the way the old debris pools could.
const blast = tagFx(scene, () => createBlast(scene, makeRng(runSeed + 88)));
blast.setStyle(getWreckStyle(DEFAULT_WRECK_STYLE));
const flames = tagFx(scene, () => createFlames(scene, makeRng(runSeed + 133)));
// Sparks off the underside of the car as it lands a jump — see game/sparks.js and `landedHard`
// below. Run seed, like the flames: which way a shower scatters is part of the situation, and a
// stunt landing is not something a screenshot is ever staged on.
const sparks = tagFx(scene, () => createSparks(scene, makeRng(runSeed + 134)));
// The depot at work during a repair visit: arc light, sparks and grit out from under a door left a
// fifth open. Off the same two pools as everything else — see game/repairfx.js. Not in shot mode,
// which never builds the vignette that drives it.
const repairFx = garage && !shot
  ? tagFx(scene, () => createRepairFx({ scene, site: garage.site, sparks, dust, rng: makeRng(runSeed + 135) }))
  : null;
// A glint off the front-right fender as the taxi rolls out of the garage, at the top of a run and
// after every repair — see game/glint.js. `?glint=classic` leaves the car plain.
const glint = garage && !shot && new URLSearchParams(window.location.search).get('glint') !== 'classic'
  ? tagFx(scene, () => createGlint({ scene, taxiGroup: traffic.taxiGroup }))
  : null;
// The red and blue a cop car throws on the road during a robbery — the half of a siren that the
// bar on the roof cannot do. Two point lights, parked on the nearest cop cars each frame; off
// under `?safe`, where the bars keep flashing on their own. See game/coplights.js.
const copLights = createCopLights(scene, { enabled: !budget.safe });
// Banknotes off the back of a boosting getaway — the one part of the robbery that pays the player
// back while the risk is being taken rather than at the drop-off. See game/cashtrail.js.
const cashTrail = tagFx(scene, () => createCashTrail(scene, makeRng(runSeed + 211)));
// The bank job's cut — see `robberyIntro` above and game/bankjob.js. Null under `?robbery=classic`,
// and on a city with no robbery.
const bankJob = robbery && robberyIntro
  ? createBankJob({
    scene,
    site: city.bank,
    cashTrail,
    controller,
    setDoor: traffic.setTaxiDoor,
    play: (name, x = null, z = null) => sfx?.play(name, x === null ? {} : { at: placeAt(x, z) }),
    scenery: !bankFare,
    skippable: new URLSearchParams(window.location.search).get('robberyskip') === 'classic',
    classicFraming: classicRobberyCam,
    // Stopped with the world for the cut, so the robber runs round them (`wayRound`).
    cars: traffic.cars,
  })
  : null;
if (bankJob && bankFare) {
  fares.setBankStop({
    junction: robbery.junction,
    x: bankJob.home.x,
    z: bankJob.home.z,
    away: bankJob.along,
    swapReady: (fare) => robbery.swapReady({ promised: Boolean(fare?.quest) }),
    canOffer: () => robbery.canOffer(),
    // Collected level with the steps, routed down the bank's own street (BANK_REACH_ALONG in
    // game/fares.js). `?bankpickup=classic`: the junction's ARRIVE_RADIUS, from any side.
    tight: new URLSearchParams(window.location.search).get('bankpickup') !== 'classic',
  });
}
// The other half of the tailpipe: `flames` is the bark on the press, this is the plume that burns
// for as long as the button is held. No seed — the flicker is a flipbook on a clock, and a flame
// that came out differently on two runs of the same seed would take the screenshots with it.
const locoFlame = tagFx(scene, () => createLocoFlame(scene));
// The wind off its back corners through Big Air's barrel roll (game/airtrails.js). `?airtrails=classic`
// flies it without.
const airTrails = new URLSearchParams(window.location.search).get('airtrails') === 'classic' ? null
  : tagFx(scene, () => createAirTrails(scene, { keeps: () => (shelf ? shelf.clips().map((m) => m.clip) : []) }));
// The street racer's Loco Mode (Tyler: "racer should use loco, show flames out tailpipe"). Its pace is
// its own (`RIVAL_CHASE`, a lifted cruise ceiling), so what it shows is when it is spending it: lit
// above RACER_FLAME_SPEED, out as it brakes for a corner, the way the player's thumb goes on and off
// the pill. Off an ordinary car body, so the pipe is at the back of its bumper rather than the taxi's.
const racerFlame = tagFx(scene, () => createLocoFlame(scene, { back: (CAR_LEN / 2 + 0.05) * TAXI_SCALE, name: 'racer-flame' }));
// 1.5× ordinary cruise (8.5): well clear of anything traffic does, and reached a second or so off
// every corner on the racer's 21.7 ceiling.
const RACER_FLAME_SPEED = 12.75;
const NO_CAR = { x: 0, z: 0, yaw: 0, crashed: true };
// Where the two wrecked cars end up: crumpled, scorched and **left on the road** rather than faded
// out from under their own fireballs. See game/wreckage.js for why the fade went — the short of it
// is that a crash has to answer "what did I just hit" for as long as the shot is held, and the
// half-second of flame it used to be answered by is long gone by the time the retry card arrives.
//
// The smoulder goes through the same dust pool the boost trail and the barricade share, off the
// wreck's own heading so it trails behind it. `traffic.taxi.yaw` is frozen from the impact frame
// on — a crashed car is skipped by every loop in traffic.js — so this reads the crash's heading
// however long the wisps go on for.
const wreckage = createWreckage({
  smoke: (x, y, z) => dust.add(x, z, traffic.taxi.yaw, 0.5, 0.45, PALETTE.wreckSmoke, y),
});

// The driver, thrown through the windscreen by a hard enough wreck — see game/ejection.js and
// EJECT_CLOSING. Each time they hit the road: a small grey puff, and the taxi's own landing thud
// turned down (there is no recording of a person landing; the jump's is the softest impact in the
// set).
const ejection = tagFx(scene, () => createEjection(scene, {
  roadY: ROAD_Y,
  onLand: (x, z, hard) => {
    dust.burst(x, z, traffic.taxi.yaw, 4 + Math.round(hard * 6), 0.35 + hard * 0.3,
      { tint: PALETTE.wreckSmoke, linger: 0.6 });
    sfx?.play('land', { gain: 0.25 + hard * 0.45 });
  },
}));
// And the windscreen they went through: a spray of glass along the throw, left glinting on the
// road. See game/windshield.js.
const windshield = tagFx(scene, () => createWindshield(scene, { rng: makeRng(runSeed + 919), roadY: ROAD_Y }));
// And the car the taxi hit loses its glass too, on every wreck rather than only an ejection: it is
// the one that took the blow. Blown out along the taxi's heading, the way its shell slides, with no
// flash — one burst of light per crash is the taxi's.
const struckGlass = tagFx(scene, () => createWindshield(scene, {
  rng: makeRng(runSeed + 921), roadY: ROAD_Y, withFlash: false, name: 'struck-glass',
}));

// The highlight reel in the run-end card's frame (game/highlights.js). `?reel=classic` is the card
// with only the still of the ending in it.
const reelClassic = new URLSearchParams(window.location.search).get('reel') === 'classic';
const reelShareClassic = new URLSearchParams(window.location.search).get('reelshare') === 'classic';
// The crash replay's recording and its director — see game/replay.js, and REPLAY_LEAD for how the
// two endings fit together. The boats' wake is left off the tape because the boats are: the world
// is frozen for the replay, and a wake playing back behind a boat standing still is a wake coming
// off nothing.
let fareSlots = [];            // filled once the fare loop has built them
let flatbedDeck = null;       // and once the crate truck has (game/flatbed.js)
const tape = shot ? null : createTape(scene, {
  // The taxi's group and every group a car has worn in place of its instance — the cruisers, the
  // racer, the fire engine — kept by traffic as they are dressed (`wearSkin`). Live, so a skin
  // added later is taped from its first frame; a hand-kept list here is how the racer came to pop
  // in with its own fireball.
  //
  // With the highlight reel, the drawbridge, the boats and the L too: its clips play back minutes
  // later, when a Mega Air would otherwise fly over a bridge that has long since come down.
  roots: {
    * [Symbol.iterator]() {
      yield* traffic.drawnRoots;
      yield* locoFlame.tapeRoots;
      yield* racerFlame.tapeRoots;
      if (reelClassic) return;
      if (drawbridge) yield drawbridge.group;
      if (boats?.group) yield boats.group;
      if (ltrain?.group) yield ltrain.group;
      // The riders, so a drop-off has somebody getting out of it.
      yield* fareSlots;
      // The crate truck's deck: its crates are instances and already on the tape, the deck is a mesh
      // that rides the truck's matrix, and off the tape it hung in the air where the truck is now.
      if (flatbedDeck) yield flatbedDeck;
    },
  },
  exclude: (mesh) => reelClassic && mesh.name === 'boat-wake',
  onApply: () => { locoFlame.fromTape(); racerFlame.fromTape(); jet.paint(); traffic.taxiStockWheels(); },
});
const replayOverlay = document.getElementById('replay');
// The iris-out that closes every run (game/iris.js) took the polaroid's place (Tyler, 2026-12-05:
// "instead of a Polaroid do a looney toons circle zoom in"). `?iris=classic` is the card with the
// print, and no iris.
const irisClassic = new URLSearchParams(window.location.search).get('iris') === 'classic';
const replay = tape && createCrashReplay({
  tape, controller, aspect, wreckage, taxiGroup: traffic.taxiGroup, overlay: replayOverlay,
  // The bang again on each cut, a little under the live one: it is the same crash being shown,
  // and at full gain each cut reads as another collision.
  onImpact: () => sfx?.play('crash', { gain: 0.75 }),
  hide: [clouds?.group, airTrails?.mesh].filter(Boolean),
  scrub: [ejection, windshield, struckGlass],
  lastHold: irisClassic ? null : (IRIS_HOLD_MS + IRIS_SHUT_MS + IRIS_BLACK_MS) / 1000,
});
// A tap anywhere skips to the card, and so does any key — a replay is a reward for looking, and a
// player who wants the retry button should not have to sit through it to get there.
function skipReplay(event) {
  if (!replay?.active()) return;
  event?.preventDefault();
  replay.skip();
  crashBannerAt = performance.now() + REPLAY_TAIL;
}
replayOverlay?.addEventListener('pointerdown', skipReplay);
replayOverlay?.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
window.addEventListener('keydown', (e) => { if (replay?.active()) skipReplay(e); });

// A light aircraft crossing the city every minute or so. Scenery and nothing else — see
// game/flyover.js. On the run seed rather than the city seed: which way it crosses and when is
// part of the situation, not part of the map.
const flyover = createFlyover(scene, makeRng(runSeed + 155));

// And a helicopter dropping onto the city's one rooftop helipad every couple of minutes — see
// game/chopper.js. Run seed rather than city seed, like the aeroplane: *which* way it comes in and
// when is part of the situation. The pad it lands on is the map, and that comes from `city`.
//
// The wash goes through the dust pool the boost trail and the barricade already share, which is why
// it arrives as a callback rather than as this module handing `game/chopper.js` the pool: a puff
// this far off the ground is the only thing about it the pool did not already know how to do.
const chopper = createChopper(scene, makeRng(runSeed + 233), city.pad, {
  onWash: (x, z, y, yaw, power, count, startSize) => {
    if (count > 1) {
      // Opened out around the circle, so the burst reads as air pushed off a deck rather than as a
      // cloud sitting on top of the machine that made it — the wreck collar's argument, at a
      // twentieth of its size.
      dust.burst(x, z, yaw, count, power, { ring: city.pad.r * 0.8, linger: 1.25, startSize, y });
    } else {
      dust.add(x, z, yaw, power, 0.3, null, y);
    }
  },
});

// The getaway's police helicopter — see game/policeheli.js. In with the alarm (under
// `?getaway=classic`, at the first checkpoint), its searchlight on the cab to the drop-off; then over the
// robber on the corner through the arrest, after the car that takes them away for a few seconds,
// and home. Cinematic only: nothing in the robbery or the patrol reads it. Null with no robbery.
const HELI_FROM_CHECKPOINT = 1;
const HELI_TAIL_SECONDS = 6;
const policeHeli = robbery
  ? createPoliceHeli(scene, makeRng(runSeed + 457), {
    groundY: (x, z) => deckHeightAt(x, z).y,
    // The first searchlight, before it was softened — see LOOKS in game/policeheli.js.
    classic: new URLSearchParams(window.location.search).get('helispot') === 'classic',
  })
  : null;
// The car the robber was put in, once the arrest has handed it back to traffic: `{ car, left }`.
let heliTail = null;

/** What the helicopter is watching this frame, or null to send it home. See `update` there. */
function heliTarget(dt) {
  if (!robbery || fares.state.gameOver) return null;
  if (robbery.state.active) {
    if (!robbery.state.alarmed) return null;
    const f = fares.state.fares.find((r) => r.robber && r.stage === 'riding');
    if (!f || f.checkpointsTotal - f.checkpoints.length < Math.min(HELI_FROM_CHECKPOINT, f.checkpointsTotal)) {
      return null;
    }
    const t = traffic.taxi;
    // A heat chase: the searchlight is on the cab while a cop can see it and holds over the junction
    // it was last seen at while none can, so breaking the line loses the helicopter too.
    const last = robbery.state.lastSeen;
    if (robbery.state.heatChase && !robbery.state.seen && last) {
      return { x: nodeX(last.i, last.j), z: nodeZ(last.i, last.j) };
    }
    return { x: t.x, z: t.z, yaw: t.yaw, moving: t.v > 1 };
  }
  const { arrest } = robbery;
  if (arrest.active()) {
    const figure = arrest.figure();
    if (figure) return figure;
    const car = arrest.boarder();
    if (car) heliTail = { car, left: HELI_TAIL_SECONDS };
    else if (!heliTail) {
      // The robber is still climbing out on the scene's first frames: hold over the corner rather
      // than turning for home and straight back.
      const J = arrest.state.phase === 'converge' ? arrest.junction() : null;
      return J ? { x: nodeX(J.i, J.j), z: nodeZ(J.i, J.j) } : null;
    }
  }
  if (!heliTail) return null;
  const { car } = heliTail;
  heliTail.left -= dt;
  if (heliTail.left <= 0 || car.crashed || !traffic.policeCars.includes(car)) {
    heliTail = null;
    return null;
  }
  return { x: car.x, z: car.z, yaw: car.yaw, moving: car.v > 1 };
}

// Flocks in the parks, walking about until something puts them up — see game/birds.js. Scenery on
// the same terms as the aeroplane, with one thread back to the game: the taxi coming past is what
// startles them. That runs one way only, so nothing about a run changes if it never happens.
//
// Run seed rather than city seed, like the flyover: *which* park they are in and when they leave is
// part of the situation. The parks themselves are the map, and those come from `layout`.
//
// **Two of them**, on separate offsets of that seed so they live separate lives — one is on the
// grass while the other is halfway across the city, which is what a five-by-five map with two to
// five parks in it needs to stop feeling like one lawn with something on it and four without. Each
// is told where the others are and picks a different green; `avoid` is called with the asking
// flock's own `state` so it can drop itself out of the list by identity. Built in a loop with
// `push` rather than `map` because `createBirds` settles the flock before it returns — it calls
// `avoid` during construction, so the array it closes over has to already exist.
//
// The pond is the one thing on a lawn a walking bird cannot be allowed to cross, so both flocks are
// handed it as a keep-out. A little wider than the water itself: the outline never exceeds the
// pond's nominal radius, and the rest is a bird's own length, so one stops *beside* the water
// rather than with its tail over it.
//
// And a few flat roofs they can land on as well — see `chooseRoosts`. City seed, not run seed:
// which roofs the pigeons use is part of the map, the same way which lawns there are is. Shared by
// both flocks as the *same objects*, because `avoid` keeps them apart by identity.
const roosts = chooseRoosts(city.decks, makeRng(seed + 155));
const flocks = [];
for (const offset of [199, 211]) {
  flocks.push(createBirds(scene, makeRng(runSeed + offset), layout, {
    avoid: (state) => flocks.filter((f) => f.state !== state).map((f) => f.state.area),
    keepOut: [
      ...(props.pond ? [pondKeepOut(props.pond, 0.7)] : []),
      // And the basketball court, with the same bird's length to spare.
      ...(props.court ? [courtRect(props.court, 0.5)] : []),
      ...(props.skatepark ? [skateRect(props.skatepark, 0.5)] : []),
    ],
    roosts,
  }));
}

// And the birds that are already on it. Their own life, and a much smaller one than a flock's: they
// paddle about, sit, dabble, and never leave. Run seed like the flocks — which park has the water
// in it is the map, and what the birds on it are doing is the situation. See game/ducks.js.
const ducks = createDucks(scene, makeRng(runSeed + 299), frozenPond ? null : props.pond);
// Leaves the squall strips off the park trees (game/leaves.js). Park crowns only — a median tree
// shedding onto a carriageway is litter rather than autumn, and a courtyard's falls where no one
// sees it. Run seed: which leaf comes off when is the situation, not the map.
const leafPlots = parkPlots(layout).map((p) => p.bounds);
// Drive-through foliage (Tyler, 2026-12-02: "we need some tree / bush vfx when you drive through"):
// a free-driven taxi crosses lawns and medians and so goes straight through the trees and the
// flower beds, which have no collision on purpose (main.js `FREE_SOLID_H`: "it gets stuck on
// everything"). Driving into one throws a handful of its leaves up out of it — the squall's leaf
// pool below, through its `burst`. Every tree the city planted (`plantedCrowns`, one entry per trunk
// off its biggest lobe) and every median bed. `?foliagefx=classic` drives through without a leaf.
const FOLIAGE_FX = new URLSearchParams(window.location.search).get('foliagefx') !== 'classic';
const foliageHits = freeDrive && FOLIAGE_FX ? (() => {
  const trees = new Map();
  for (const c of plantedCrowns()) {
    const key = `${c.tx},${c.tz}`;
    const t = trees.get(key);
    if (!t || c.r > t.r) trees.set(key, { kind: 'tree', x: c.tx, z: c.tz, y: c.y, r: c.r, color: c.color });
  }
  for (const t of river?.sandbar?.planted ?? []) {
    const tree = trees.get(`${t.x},${t.z}`);
    if (tree) tree.bank = true;
  }
  for (const t of trees.values()) t.post = TREE_WALL && t.r >= BIG_TREE_R ? TRUNK_POST_R : 0;
  const beds = (props.beds ?? []).map((b) => ({
    kind: 'bed', x: b.x, z: b.z, y: KERB_H + b.radius * 0.6, r: b.radius, color: new THREE.Color(PALETTE.foliage),
  }));
  return [...trees.values(), ...beds].map((f) => ({ ...f, inside: false }));
})() : [];
// The park trees shake as the car goes through them (game/treesway.js), on the two meshes every
// park tree is drawn in: the props, and the leaf cards over them. After `cityEntry`, which may have
// moved the same vertices already, so the shake composes on top of it. At the holidays the bulbs in
// the crowns and on the fir go with them, and the fir's star (game/holidaylights.js).
const treeSway = foliageHits.length && TREE_SWAY
  ? createTreeSway([propsMesh, river?.sandbar?.mesh, canopyFuzz.mesh, ...(holidayLights?.meshes ?? [])]) : null;
if (holidayLights && treeSway) holidayLights.sway = treeSway;
const leaves = (fall && squall) || foliageHits.length
  ? createLeaves(scene, makeRng(runSeed + 337), fall && squall ? props.crowns.filter((c) =>
    leafPlots.some(({ x0, z0, x1, z1 }) => c.tx >= x0 && c.tx <= x1 && c.tz >= z0 && c.tz <= z1)) : [],
  leafPlots, fall ? squall : null, { burstRng: makeRng(runSeed + 383) })
  : null;
// How close the taxi's middle has to come to a tree's trunk or a bed's middle to be "in" it: the
// body's own radius (`bodyR`, game/freedrive.js) plus this much of the crown's. Inside the canopy,
// not brushing its rim — a burst off a tree the car visibly missed reads as the tree exploding. It
// fires once on the way in and re-arms `FOLIAGE_REARM` units further out, so a car parked in a
// hedge does not keep shedding it.
const FOLIAGE_REACH = 0.55;
const FOLIAGE_TRUNK_SLACK = 0.3;
const FOLIAGE_REARM = 1.5;
// Below this, u/s, the car rolls through a bed rather than through it — nothing comes loose.
const FOLIAGE_MIN_V = 1.5;
// Where a knocked-off leaf lands: on the lawn or the median's grass, both a kerb up (see
// PARK_REST_Y in game/leaves.js).
const FOLIAGE_GROUND_Y = KERB_H + 0.09;
const bloomTint = new THREE.Color();

// A big hit (game/bighits.js) on a tree or a bed. Every tree swings, the street's as well as the parks': the
// bed at a median tree's foot shares its anchor, and at bed height the bend is a fiftieth of the crown's.
// The leaves come in two lots, the shower the car tears off and the ones the crown shakes loose after it
// has gone. The dust is off the ground at the foot, where the wheels went.
function bigFoliageHit(f, speed, vx, vz) {
  const k = hitForce(speed);
  const opts = { vx, vz, groundY: FOLIAGE_GROUND_Y };
  if (f.kind === 'tree') {
    // Bigger crowns have more to lose: a park tree's lobe is about 1.2 across, a median tree's 0.7.
    const size = Math.min(1.2, Math.max(0.6, f.r / 1.1));
    treeSway?.shake(f.x, f.z, vx, vz, k, f.y + f.r);
    leaves.burst(f.x, f.y, f.z, f.r, f.color, Math.round(56 * k * size), { ...opts, power: 1 + 0.7 * k });
    leaves.shake(f.x, f.y, f.z, f.r, f.color, Math.round(24 * k * size), 1.3, { ...opts, vx: vx * 0.2, vz: vz * 0.2 });
    dust.burst(f.x, f.z, traffic.taxi.yaw, Math.round(7 * k), 0.3 + 0.2 * k);
    controller.kickShake(0.35 * k * size);
    return;
  }
  // A bed is leaves and petals: half its own green, half off its blooms' palette.
  const n = Math.round(14 * k);
  leaves.burst(f.x, f.y, f.z, f.r, f.color, n, { ...opts, power: 0.8 + 0.6 * k });
  for (let i = 0; i < n; i++) {
    bloomTint.set(PALETTE.bloom[(i + Math.floor(Math.abs(f.x * 7 + f.z * 13))) % PALETTE.bloom.length]);
    leaves.burst(f.x, f.y, f.z, f.r, bloomTint, 1, { ...opts, power: 0.8 + 0.6 * k });
  }
}

function driveThroughFoliage() {
  if (!leaves || !foliageHits.length || !freeDrive?.active()) return;
  const car = traffic.taxi;
  const body = freeDrive.tune.bodyR;
  const speed = Math.abs(car.v ?? 0);
  const vx = Math.cos(car.yaw) * (car.v ?? 0);
  const vz = -Math.sin(car.yaw) * (car.v ?? 0);
  for (const f of foliageHits) {
    // A trunk the car stops against (`bigTrunks`) is never reached by its middle: what counts there is
    // coming up against it, `FOLIAGE_TRUNK_SLACK` past the post's own radius.
    const reach = Math.max(body + f.r * FOLIAGE_REACH, f.post ? body + f.post + FOLIAGE_TRUNK_SLACK : 0);
    const dx = car.x - f.x;
    const dz = car.z - f.z;
    if (Math.abs(dx) > reach + FOLIAGE_REARM || Math.abs(dz) > reach + FOLIAGE_REARM) { f.inside = false; continue; }
    const d = Math.hypot(dx, dz);
    if (d > reach + FOLIAGE_REARM) { f.inside = false; continue; }
    if (f.inside || d > reach) continue;
    f.inside = true;
    if (car.staged || speed < FOLIAGE_MIN_V) continue;
    if (BIG_HITS) {
      bigFoliageHit(f, speed, vx, vz);
      continue;
    }
    if (f.kind === 'tree') {
      // A park tree bends away along the car's travel, harder the faster it went through: a third
      // at a crawl, full at 16 u/s (the gas top), and on up to `STRENGTH_MAX` at the Loco top (18.7).
      // Only the big ones — a median tree's crown and its bed share an anchor, so the bed would bend
      // with it.
      // The river banks' trees are all smaller than that, and stand clear of their planters' flowers.
      if (treeSway && (f.r >= BIG_TREE_R || f.bank)) treeSway.kick(f.x, f.z, vx, vz, 0.35 + speed / 16);
      // 9 at a crawl to 25 at the Loco top: a crown torn through at speed is a shower.
      leaves.burst(f.x, f.y, f.z, f.r, f.color, Math.min(25, 8 + Math.round(speed * 0.9)),
        { vx, vz, groundY: FOLIAGE_GROUND_Y });
    } else {
      // A bed is leaves and petals: half its own green, half off its blooms' palette.
      const n = Math.min(8, 3 + Math.round(speed * 0.25));
      leaves.burst(f.x, f.y, f.z, f.r, f.color, n, { vx, vz, groundY: FOLIAGE_GROUND_Y });
      for (let k = 0; k < n; k++) {
        bloomTint.set(PALETTE.bloom[(k + Math.floor(Math.abs(f.x * 7 + f.z * 13))) % PALETTE.bloom.length]);
        leaves.burst(f.x, f.y, f.z, f.r, bloomTint, 1, { vx, vz, groundY: FOLIAGE_GROUND_Y });
      }
    }
  }
}

// The gas station's pylon is not solid (Tyler, 2026-12-22: "make the sign not collidable"; it is out
// of `roadside.meshes`, which is what the collider's height field is built from) and leans away
// when the taxi goes through it, as the park trees do (`kickSign`, city/gasstation.js). The same
// reach as a tree trunk the car comes up against: the body's radius, the pole's, and
// `FOLIAGE_TRUNK_SLACK`; it fires once on the way in and re-arms `FOLIAGE_REARM` further out.
// `?signsway=classic` keeps the pole a post the car stops on (`freeSolid` above).
const gasSign = SIGN_SWAY && roadside?.sign ? { ...roadside.sign.at, r: roadside.sign.poleR, inside: false } : null;
function driveThroughSign() {
  if (!gasSign || !freeDrive?.active()) return;
  const car = traffic.taxi;
  const reach = freeDrive.tune.bodyR + gasSign.r + FOLIAGE_TRUNK_SLACK;
  const d = Math.hypot(car.x - gasSign.x, car.z - gasSign.z);
  if (d > reach + FOLIAGE_REARM) { gasSign.inside = false; return; }
  if (gasSign.inside || d > reach) return;
  gasSign.inside = true;
  const speed = Math.abs(car.v ?? 0);
  if (car.staged || speed < FOLIAGE_MIN_V) return;
  // Along the car's travel, a third at a crawl, full at the gas top, more under Loco — the trees' curve.
  roadside.kickSign(Math.cos(car.yaw) * car.v, -Math.sin(car.yaw) * car.v, 0.35 + speed / 16);
}

// The one span that lifts, and the only thing in this game that changes the road network mid-run.
// See game/drawbridge.js. `null` on a city with no river, which the chain below handles rather than
// guards against — the same contract the depot and the burger joint keep.
//
// **City seed, not run seed**, unlike the roadworks below it: which span lifts is a fact about the
// map, decided by `planRiver` alongside the rest of the layout, and the map has to stay learnable.
// What runs on the run seed is *when* it lifts, which is the boat's business (game/boats.js).
//
// `replan` is the callback shape `pathdrag` uses for the same reason: main.js owns `routeTo`, and
// a module that reached in to assign `car.route` itself would skip everything else that function
// does to a route already part-driven.
// Split down the middle, and the leaves on their way up are a ramp the taxi can jump: Mega Air (see
// `gate` in game/drawbridge.js). `?bridgejump=classic` is the one long leaf and the old re-route.
const bridgeJump = new URLSearchParams(window.location.search).get('bridgejump') !== 'classic';
const drawbridge = createDrawbridge(scene, makeRng(seed + 66), {
  wet: rain.wetGround,
  stunt: bridgeJump,
  // The taxi snaps the gate arms into pieces (game/armbreak.js); `?armbreak=classic` flings them up.
  armBreak: new URLSearchParams(window.location.search).get('armbreak') !== 'classic',
  // A pole going, not a trestle: the roadworks smash's crash turned down and pitched up further,
  // half its shake, and a small puff where it broke. The first arm of a lift is a half step on the meter.
  onSnap: ({ x, z, dir, arms }) => {
    if (arms === 1 && !fares.state.gameOver) landCombo('gate');
    smashed('gate');
    controller.kickShake(0.55);
    haptic('smash');
    sfx?.play('crash', { gain: 0.35, rate: 1.45 });
    dust.burst(x, z, dir > 0 ? -Math.PI / 2 : Math.PI / 2, 8, 0.6);
  },
  // The leaf coming home is the one moment in the cycle with an impact in it, and it was landing in
  // silence. A puff at each abutment, out of the same pool the roadworks smash and the boosting
  // taxi both throw — a bridge dropping a hundred tonnes onto a stone seat kicks up what a car
  // scrubbing its tyres does, and it is the same dust either way.
  //
  // Smaller and shorter than a barricade smash (which runs `power` well over 1): this is a heavy
  // thing settling, not something exploding. Aimed along the span so the two collars spread down
  // the road rather than out over the water.
  onLand: (feet) => {
    for (const foot of feet) dust.burst(foot.x, foot.z, Math.PI / 2, 14, 0.7, { linger: 1.3 });
  },
  replan: () => {
    // Unconditional, and it does not need to ask whether the old route used the span. By the time
    // this fires the two lanes are already in `setBlockedLanes`, so `findRoute` cannot return them
    // — a route that never went near the river re-plans to itself, and one that crossed comes back
    // going round. Passing the **same target object** is what keeps that free: the band's rollout
    // sweep keys off `pendingTarget`'s identity, so an unchanged route does not restart the draw.
    const car = traffic.taxi;
    if (car.pendingTarget) routeTo(car.pendingTarget);
  },
});
if (drawbridge) bindRiverDrawbridge(() => drawbridge.state.lift);
freeBridge = drawbridge;
setBridgeStunt(drawbridge?.stunt ?? null);

// Traffic on the river, and the thing that asks the span to lift — see game/boats.js. Run seed,
// unlike the bridge itself: a barge every twenty seconds or so and a tug every minute and a half
// is the situation, not the map. Null wherever the drawbridge is null, and for the same reason.
const boats = createBoats(scene, makeRng(runSeed + 401), drawbridge);
// The container ships that come in to the harbor's berth and go back out to sea
// (game/harborships.js). Run seed: when one arrives is the situation.
const harborShips = createHarborShips(scene, makeRng(runSeed + 431), harbor?.berth);

// A street closed for roadworks, once per run, forty seconds or so in — see game/roadwork.js.
// Ambient traffic routes around it and the taxi has never heard of it, so the closed street is the
// emptiest road in the city with a ramp at each end. Run seed, like the flyover: which street and
// when is part of the situation rather than part of the map.
const roadwork = createRoadwork(makeRng(runSeed + 177), scene, camera, { keepClear: donutSite?.carPoints ?? [] });
// The ramp trucks planned beside free driving, and their cones, which go flying (game/ramptruck.js).
const rampTrucks = createRampTrucks(scene, rampTruckPlan, makeRng(runSeed + 813));
for (const mesh of rampTrucks.emissiveMeshes) markEmissive(mesh, 'siren');
rampTrucks.onKnock(({ v }) => {
  haptic('knock');
  sfx?.play('bump', { gain: Math.min(0.35, 0.12 + v * 0.008), rate: 1.25 + Math.random() * 0.2 });
});
// Stuntman (Tyler, 2026-10-14): smashing through a barricade is a combo, and pays Loco back the way
// a drift's first kick does. Any smash counts, at any speed — the taxi only gets there by being
// routed down a street the city has closed, which is the choice; the hop off the trestle is what
// it earns. `?stuntman=classic` keeps the smash as scenery and nothing else.
const stuntman = new URLSearchParams(window.location.search).get('stuntman') !== 'classic';
const STUNTMAN_FUEL = DRIFT_CHAIN.fuel[0];
// Big Air pays a sixth of the tank back on touchdown, the stuntman's refund (Tyler, 2026-10-23: "it
// also requires you to boost a lot to get around a corner and make a jump"). Once per landing:
// Crushin' It is the end of the same Big Air, so a car underneath adds its combo step and no more
// fuel. `?bigairfuel=classic` lands with nothing.
const bigAirFuel = new URLSearchParams(window.location.search).get('bigairfuel') !== 'classic';
const BIG_AIR_FUEL = DRIFT_CHAIN.fuel[0];
roadwork.onSmash(({ x, z, exit }) => {
  // Once per street: the trestle at the far end is smashed on the way *out* now that there is no
  // ramp to hop it (`?roadworks=classic` has the hop), and paying the combo twice would make every
  // closed street worth two of anything else on the meter.
  if (!exit) spotter?.smashed(simClock, 'Roadworks', traffic.taxi.v, 0.5);
  if (stuntman && !exit && !fares.state.gameOver) {
    flyEnergyToBoost({
      from: taxiScreenPos,
      to: fuelScreenPos,
      delay: 0,
      onArrive: () => boost.topUp(STUNTMAN_FUEL),
    });
    landCombo('stuntman');
  }
  smashed('roadworks');
  haptic('smash');
  // Just under half the wreck's 2.4. It was 0.55, which is the shake a *kerb* would earn — this is
  // a trestle exploding across the windscreen, and the camera has to admit that something happened.
  // Still short of the wreck, because the wreck ends the run and this does not.
  controller.kickShake(1.1);
  // The crash, turned down and pitched up: a trestle going, not a car.
  sfx?.play('crash', { gain: 0.5, rate: 1.25 });
  // A proper burst. Two ordinary puffs was what a boosting taxi lays down in two frames, so the
  // impact read as exhaust rather than as hitting something. See `dust.burst`.
  if (BIG_HITS) dust.burst(x, z, traffic.taxi.yaw, 34, 1.15);
  else dust.burst(x, z, traffic.taxi.yaw);
});
// Rubble and the sawhorses round the hole: the taxi's body bounces (game/roadwork.js), and this
// is the sound and the nudge of camera that go with it — a kerb's worth, not a barricade's.
roadwork.onBump(({ amp }) => {
  haptic('scrape');
  controller.kickShake(0.35 * amp);
  sfx?.play('bump', { gain: 0.35 + 0.25 * amp, rate: 0.9 + Math.random() * 0.2 });
});
// A post box or a hot dog cart knocked off the kerb (game/streetprops.js). Half a step on the meter,
// on top of the overtake that carried the taxi into it: it is a lucky line through a pass rather
// than a move of its own. The shake and the crash are the barricade's, turned down further —
// a box of letters, not a trestle.
//
// The square's furniture (`SQUARE_KINDS`) is one combo however much of it goes: six things stand within a
// taxi's length of each other there, and a half step each would be +3 for one line across it.
const SQUARE_COMBO_GAP = 4;
let squareComboAt = -Infinity;
streetProps.onSmash(({ kind }) => {
  const square = SQUARE_KINDS.includes(kind);
  const again = square && Math.abs(fares.state.elapsed - squareComboAt) < SQUARE_COMBO_GAP;
  if (square && !again) squareComboAt = fares.state.elapsed;
  // A bench is for the fun of it: no combo (Tyler, 2026-12-28).
  if (!fares.state.gameOver && !again && kind !== 'bench') landCombo(square ? 'square' : kind === 'cart' ? 'hotdog' : 'mailbox');
  smashed(kind);
  haptic('smash');
  controller.kickShake(BIG_HITS ? 1 : 0.7);
  sfx?.play('crash', { gain: BIG_HITS ? 0.42 : 0.35, rate: kind === 'cart' ? 1.35 : 1.6 });
});
// ...and coming down again, for one that was sent flying. The steel boxes strike sparks off the pavement on both
// bounces (Tyler, 2026-12-31: "when the metal boxes hit the ground, we could throw some sparks"): most of
// them on ahead the way the box is skidding, the rest back, and higher than a wheel's so they clear the dust.
const STEEL_PROPS = ['mailbox', 'newsbox'];
streetProps.onLand(({ kind, x, y, z, yaw, k, first }) => {
  if (first) sfx?.play('bump', { gain: 0.3 * k, rate: 1.3 });
  if (!STEEL_PROPS.includes(kind)) return;
  const n = (first ? 22 : 10) * k;
  const spray = { reach: 1.1, lift: first ? 2.4 : 1.6 };
  sparks.burst(x, y, z, yaw + Math.PI, Math.round(n * 0.65), 0, spray);
  sparks.burst(x, y, z, yaw, Math.round(n * 0.35), 0, spray);
});
// Touchdown, off whichever ramp — the roadworks barricade or the crest of an arched bridge under
// Loco Mode. One handler for both, because it is one event: `traffic.onTaxiLand` fires on the frame
// the arc ends and hands over where it landed, how fast, and how high the surface under it is.
//
// Three things come out of it, and they are stacked in order of what they say. The **shake** says
// the car hit something; the **dust** says it was heavy; the **sparks** say it was hard enough to
// drag metal along the road, which is the half that was missing while the only ramp in the game was
// one a taxi could crawl over at walking pace.
//
// Everything scales on `hit`, which is 0 at cruise and 1 at the Loco top — a barricade can be
// taken at any speed and a bridge only ever at overdrive, so the same landing has to read at both.
// At 0 it is exactly what the barricade landing has always been (14 puffs at 0.7, a 0.7 shake);
// at 1 it is half again as much and still under the barricade *smash*'s 1.1, which is the beat it
// must not upstage on the one ramp where the two happen a second apart.
traffic.onTaxiLand(({ x, z, yaw, v, deck, big, kind }) => {
  // Over the drawbridge the route was bent straight on at the far bank so the flight could cross
  // it (sim/traffic.js, `stuntVerdict`). Plan the rest of the trip from where the taxi came down.
  if (kind === 'bridge' && traffic.taxi.pendingTarget) routeTo(traffic.taxi.pendingTarget);
  // `boostCruise()` rather than a constant: the Loco top is a tunable (the ⚙️ panel moves it), and
  // a landing measured against a number that has stopped being the top speed reads wrong at both
  // ends of the slider.
  const hit = Math.max(0, Math.min(1, (v - SPEED) / Math.max(1e-6, boostCruise() - SPEED)));
  // The drift launch comes down from ten units, and is allowed to be the loudest landing in the
  // game: there is no barricade smash a second before it to upstage. Shake at the wreck's end of
  // the range, a body thud under the tyres' land, and the dust thrown out in a ring the way the
  // helipad's downdraft is, which is what reads as weight arriving rather than exhaust.
  if (big) {
    if (!fares.state.gameOver) landCombo(kind === 'bridge' ? 'megaair' : 'launch');
    // Not into a bottomless tank (Joystick mode), whose gauge is hidden: the bits would fly at nothing.
    if (bigAirFuel && !fares.state.gameOver && !document.body.classList.contains('fuel-bottomless')) {
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        delay: 0,
        onArrive: () => boost.topUp(BIG_AIR_FUEL),
      });
    }
    // Came down on a car on the way: Crushin' It is called after the Big Air it was the end of.
    if (crushOwed) {
      crushOwed = false;
      if (!fares.state.gameOver) landCombo('crush');
      // ...and the cars it took with it, if they have all gone up already.
      if (pileupOwed) {
        if (!fares.state.gameOver) landCombo('pileup', pileupOwed);
        pileupOwed = 0;
      }
    }
    controller.kickShake(1.6);
    haptic('land-big');
    sfx?.play('land', { gain: 1 });
    sfx?.play('crash', { gain: 0.35, rate: 0.7 });
    dust.burst(x, z, yaw, 30, 1.2, { y: DUST_ROAD_Y + deck, ring: 2.2, linger: 1.3 });
    // The wreck's shockwave ring, smaller and in the dust's colour rather than the wreck's yellow,
    // with none of the fire — so the slam reads as weight and never, at a glance, as the run
    // ending. Tyler's call over the drift flame's colour, which was the first cut. See `shock` in
    // game/blast.js.
    blast.shock(x, z, { y: deck, tint: PALETTE.landRing, yaw, speed: v });
  } else {
    controller.kickShake(0.7 + hit * 0.3);
    haptic('land');
    sfx?.play('land', { gain: 0.7 + hit * 0.3 });
  }
  // The rear spoiler (shop part `spoiler`): it comes down going, on the drift's first kick. Steered by the
  // route there is no kick to hand it, and Loco fuel is what buys speed.
  const kick = wornParts.spoiler > 0 && !fares.state.gameOver && !traffic.taxi.crashed
    ? landingKick({ v, big }, freeDrive?.tune.loco ?? boostCruise(), SPEED) : null;
  if (kick && freeDrive && !botSteers) {
    freeDrive.kick(kick.seconds, kick.speed);
    traffic.taxi.v = Math.max(traffic.taxi.v, kick.speed);
    haptic('drift-kick');
  } else if (kick) boost.topUp(DRIFT_CHAIN.fuel[0]);
  // The same burst the smash throws, turned down rather than a smaller hand-tuned one, and lifted
  // onto the deck: a landing on the hump of a bridge that puffed at road level would leave its dust
  // hanging in the channel two units under the car.
  dust.burst(x, z, yaw, 14 + Math.round(hit * 6), 0.7 + hit * 0.25,
    { y: DUST_ROAD_Y + deck });
  // Off all four contact patches rather than the two the boost trail uses. The trail comes off the
  // driven wheels because that is where traction breaks; a landing lands on everything at once, and
  // two streaks under the back of a car reads as a wheelspin rather than as an impact — the same
  // argument the brake's four-wheel skid is made from.
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);
  const rx = Math.sin(yaw);
  const rz = Math.cos(yaw);
  const perWheel = big ? 12 : 4 + Math.round(hit * 2);
  for (const [along, track] of [[TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK],
    [-TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK]]) {
    for (const side of [-1, 1]) {
      sparks.burst(
        x + fx * along + rx * side * track,
        ROAD_Y + deck,
        z + fz * along + rz * side * track,
        yaw, perWheel, v,
      );
    }
  }
});
// Aim the next fare's drop-off at one end of the closed street. The router already prices those
// lanes low (see EDGE_COST.roadwork), which wins the zone any trip that passes nearby; this is what
// gets a trip to pass nearby in the first place. Neither alone is enough — measured over 24 runs,
// the discount by itself finds the zone in 67% of them and the aimed drop-off by itself in 50%,
// against 33% for neither and 96% for both (tools/roadwork-pull.mjs).
//
// The player is still not being steered: what moved is where the rider wants to go, not how the
// taxi chooses to get there, and they can take any route to it they like.
roadwork.onPlaced(({ ends }) => { fares.aimNextDropoff(ends); });

// A flatbed shedding its load — see game/flatbed.js. One of the city's trucks carries a stack of
// crates, and some while in it starts going over bumps and dropping them. Anything that drives
// into one smashes it; the taxi does too, for free — the crates are not in sim/collisions.js.
// Run seed like the roadworks: which truck and when is the situation. `?flatbed=soon` starts the
// shedding three seconds in, for looking at it.
const flatbed = createFlatbed(makeRng(runSeed + 523), scene, traffic, camera, {
  soon: new URLSearchParams(window.location.search).get('flatbed') === 'soon',
});
flatbedDeck = flatbed.deck;
flatbed.onSmash(({ x, z, yaw, byTaxi }) => {
  if (byTaxi) {
    smashed('crate', SMASH_RUN);
    // Well under the barricade's 1.1: a crate is a lighter thing than a trestle, and it happens
    // eight times rather than once. Enough that the taxi feels it went through something.
    controller.kickShake(0.45);
    haptic('knock');
    sfx?.play('crash', { gain: 0.3, rate: 1.6 });
    dust.burst(x, z, yaw, 12, 0.6);
  } else {
    // Ambient cars smash them too — it is that or drive through them — but quietly: the city's
    // business, not the player's.
    dust.burst(x, z, yaw, 6, 0.4);
  }
});
// A crate hitting the road kicks up a little of what it lands on.
flatbed.onLand(({ x, z }) => { dust.burst(x, z, 0, 5, 0.3); });

// Ram a box truck and its back doors burst open and some of its load pours out — more of it the
// harder the hit (game/boxspill.js). Fired from the bump and the wreck below. Scenery: no HP, no
// blocking; a car that drives into a box knocks it on down the road.
const boxSpill = createBoxSpill(makeRng(runSeed + 529), scene, traffic);
boxSpill.onLand(({ x, z, v }) => { if (v > 1.5) dust.burst(x, z, 0, 4, 0.3); });
boxSpill.onPunt(({ x, z, yaw, byTaxi }) => {
  dust.burst(x, z, yaw, byTaxi ? 6 : 3, 0.35);
  if (byTaxi) { haptic('knock'); sfx?.play('bump', { gain: 0.18 }); }
});

// A building on fire, and the engine that comes and puts it out — see game/fire.js. The engine is a
// car in traffic (`enterGuest`): it drives to the fire, stops in its lane with the cars behind it
// queueing, and puts its ladder up. Run seed like the roadworks; held off while the taxi is in a cut
// scene or a robbery is on, so it never upstages either, and never in shot mode, where nothing
// should move under an unrelated change. `?fire=soon` starts one three seconds in.
const fire = createFire({
  rng: makeRng(runSeed + 611), scene, blocks: layout, traffic,
  blocked: () => Boolean(shot) || traffic.taxi.staged || Boolean(robbery?.state.active)
    || fares.state.gameOver,
  soon: new URLSearchParams(window.location.search).get('fire') === 'soon',
  // Not under the squall's cell, nor on its way; and rain that reaches one puts it out.
  ...(squall && { rainAt: squall.rainAt, rainSoon: squall.rainSoon }),
});
// The engine's bar blooms at the cruiser's strength; the flames bloom on their own (`flame`).
for (const mesh of fire.emissiveMeshes) markEmissive(mesh, 'siren');

// A skater goes down at the skatepark and the hospital's ambulance comes for them — see game/ambulance.js. On
// the fire engine's terms, and never while one is out. Only in a city with both the park and the hospital.
// `?ambulance=classic` has none of it, `?ambulance=soon` has somebody fall over as soon as the taxi is near.
const ambulanceParam = new URLSearchParams(window.location.search).get('ambulance');
const ambulance = shot || ambulanceParam === 'classic' ? null : createAmbulance({
  rng: makeRng(runSeed + 617), scene, traffic, skaters, hospital: hospital?.at, watch: scatterWatch,
  blocked: () => traffic.taxi.staged || Boolean(robbery?.state.active) || fares.state.gameOver
    || fire.active() || race?.state.phase === 'racing',
  soon: ambulanceParam === 'soon',
});
if (ambulance?.plan) for (const mesh of ambulance.emissiveMeshes) markEmissive(mesh, 'siren');

// The street race: with the cab empty, a violet racer turns up and tails the
// taxi, calling out the stakes (game/race.js). Tap it and the screen cuts to the two of them side by
// side, the camera looks at the finish and comes back, and it is three, two, one; from the tap the
// board steps aside the way it does for a getaway (`setHold`). `?race=classic` has no racers in the
// city; `?race=soon` brings the first one a few seconds in.
const raceParam = new URLSearchParams(window.location.search).get('race');
// No "Ready?" to tap (Tyler cut it): the count starts as soon as the camera is back from the
// finish. `?racetap=classic` keeps it — the count waits on a tap on the racer's "Ready?".
const raceTapClassic = new URLSearchParams(window.location.search).get('racetap') === 'classic';
const raceOfferClassic = new URLSearchParams(window.location.search).get('raceoffer') === 'classic';
race = shot || raceParam === 'classic' ? null : createRace({
  rng: makeRng(runSeed + 743), scene, traffic, routeTo: scriptedRouteTo,
  soon: raceParam === 'soon',
  // Steered, the player drives it (Tyler, 2026-12-26: "the old fixed routed non joystick mode gets
  // triggered"): no route, and the two starts put on the free car. The early one is the lane model's
  // swing, which holds the speed down whoever is steering.
  steered: Boolean(freeDrive) && !botSteers,
  launch: freeDrive && !botSteers ? {
    kick: () => {
      const v = boostCruise() * DRIFT_CHAIN.exit[0];
      freeDrive.kick(DRIFT_CHAIN.carry[0], v);
      traffic.taxi.v = Math.max(traffic.taxi.v, v);
    },
  } : {},
  // The racer's body bounces on hydraulics in the race's scenes (game/hydraulics.js).
  hydraulics: new URLSearchParams(window.location.search).get('hydraulics') !== 'classic',
  // `?racetap=classic`: the racer asks "Ready?" once the camera is back, and the tap on it is the start.
  readyGate: raceTapClassic,
  // The finish goes down as the camera arrives on it, rather than before the pan.
  lateReveal: new URLSearchParams(window.location.search).get('racereveal') !== 'classic',
  snapCut: new URLSearchParams(window.location.search).get('racecut') !== 'classic',
  // Demo mode: the first racer turns up after the first drop-off rather than the 2nd to 4th.
  firstDue: demo.on() ? 1 : null,
  dueNow: () => (storyOnlyEvents() ? breakEvents.open('race') : null),
  // A break is 20 seconds, so its racer offers at once from wherever it is. `?raceoffer=classic`: once
  // it has wandered within three blocks, or into view, as in Story.
  atOnce: () => !raceOfferClassic && storyOnlyEvents() && breakEvents.open('race'),
  // The rocket start: Loco pressed on the count's "2" and held to the green launches on the drift's
  // tier-1 kick. `?rocketstart=classic` has no such thing.
  loco: () => boost.state.held,
  rocketStart: new URLSearchParams(window.location.search).get('rocketstart') !== 'classic',
  // ...and one held from the "3" fishtails off the line instead. `?racefishtail=classic`: a plain start.
  fishtail: new URLSearchParams(window.location.search).get('racefishtail') !== 'classic',
  // The turnaround is the ring alone, the flag only over the finish. `?raceflag=classic` flags both.
  midFlag: new URLSearchParams(window.location.search).get('raceflag') === 'classic',
  // The underglow pulses to whatever the music is doing (game/sfx.js, `bass`).
  bass: () => sfx?.bass?.() ?? 0,
  // Nothing turns up over anything that owns the run, or over a trip the taxi is already on to the
  // depot or the drive-through.
  blocked: () => (today !== null && !today.race) || eventShut('race') || traffic.taxi.staged || getaway() || patrol.busy() || fares.state.gameOver
    || fareLoopHeld() || tutorialTalking || Boolean(tutorial?.holdsCamera())
    || Boolean(lotRunActive() || depotRun?.active()),
  // ...but once one is on screen only something that owns the run outright takes it away. The tap
  // it waits for has to keep working through a tutorial tip or a trip to the burger joint, or the
  // racer is a car that ignores the player (Tyler: "if I tap on the purple racer, nothing happens").
  interrupted: () => traffic.taxi.staged || getaway() || patrol.busy() || fares.state.gameOver,
  // An empty cab: the tap is refused with a rider aboard.
  canStart: () => !fares.carrying(),
  // Two units inside the frame to come up, two outside to go, so a car on the edge does not flick.
  seen: (car, keep) => inShot(car.x, car.z, keep ? 2 : -2),
  delivered: () => fares.state.delivered,
  onEvent: onRaceEvent,
});
fares.setHold(() => Boolean(race?.holdsBoard()));
// A celebrity's photographers (game/paparazzi.js): two black cars on the taxi's tail for the ride.
// Shake them off and the celebrity tips, paid at the drop-off with the fare.
const paparazzi = shot ? null : createPaparazzi({
  scene, traffic, rng: makeRng(runSeed + 61),
  seen: (x, z, margin) => inShot(x, z, margin),
  onLost: () => {
    const tip = fares.tipAboard(CELEB_TIP);
    haptic('perfect');
    popLabel(tip > 0 ? `Lost them! Tip +$${tip}` : 'Lost them!', 'is-special');
  },
});
// The rival's speech bubble — the challenge, with the stakes on it, pinned to its roof.
const raceTalkRoot = document.getElementById('race-talk');
const raceTalk = race && raceTalkRoot ? createSpeech(raceTalkRoot, {
  viewport,
  // At the screen edge the tag rides the camera onto the car and asks — the same first tap it
  // always was, plus the pan — so the second tap, on the racer itself, takes it on.
  onEdgeTap: () => {
    if (!race?.offering() || fares.state.gameOver) return false;
    let last = race.rivalAt();
    const rival = () => { last = race?.rivalAt() ?? last; return last; };
    return lookAtTalker(rival, () => Boolean(race?.offering()), () => { if (!race.state.asked) race.ask(); });
  },
  edgeTappable: () => isNarrow(),
}) : null;
// The tag answers a tap too, and the card under it: the racer can be off screen when it offers,
// and then the tag at the edge is the only thing there is to tap. On a narrow screen an edge tag's
// press is taken by `onEdgeTap` above and never reaches this; on a wide one, where there is no pan
// to hand over, the edge tag still asks from where it is.
raceTalkRoot?.addEventListener('pointerup', (e) => {
  if (!e.target.closest('.speech-tag-pin, .speech-card')) return;
  // Once it has asked, the answer is the "Yep" or the "Nope" and nothing else (`raceAsking`).
  if (raceAsking()) return;
  if (race?.state.phase === 'ready') race.ready();
  else acceptRace();
});
// "Wanna race?" is answered with two reply bubbles under the card, "Yep" and "Nope" (Tyler: "that
// becomes the only thing that you can tap to either dismiss the race or start the race"): the card,
// the racer and the map stop answering taps while they are up. `?raceask=classic` keeps the old
// answer — a second tap on the racer or its card takes it on, a tap anywhere else turns it down.
const raceAskClassic = new URLSearchParams(window.location.search).get('raceask') === 'classic';
/** Is the racer's question up, waiting on "Yep" or "Nope"? */
const raceAsking = () => !raceAskClassic && Boolean(race?.offering() && race.state.asked);
// And the world freezes while it waits, the way it does under the bank robber's line (Tyler: "this
// could work like the bank robber vignette. We could just freeze frame and have you tap the
// bubbles"): the taxi can be driving when the racer is tapped — an empty cab still has a rider to go
// and get — and running on it would carry on into whatever is ahead, with every rider's clock
// running down, for as long as the player takes to read two words. See the freeze in `tick`.
const raceAskReplies = [
  { label: 'Yep', onTap: () => acceptRace() },
  { label: 'Nope', onTap: () => race?.decline() },
];
const raceTalkAt = () => {
  const at = race?.rivalAt();
  // Just over the roof: it used to clear the flag the racer flew there, which put it 3.6 up.
  return at ? projectToScreen(at.x, 2.2, at.z) : null;
};

// The purple side-quest "!" (Tyler, 2026-10-21): the racer's offer, the garage door while the taxi
// smokes (game/depotcall.js), and the bank rider in place of the pie (game/fares.js hides it).
// `?questmark=classic` keeps the dots and the pie.
const questMarks = new URLSearchParams(window.location.search).get('questmark') !== 'classic';
const bankMarkRoot = document.getElementById('bank-mark');
const bankMark = questMarks && !shot && bankMarkRoot ? createSpeech(bankMarkRoot, { viewport }) : null;
let bankMarkFare = null;
/**
 * The "!" over the bank rider while they wait, pointing where the pie's underside would be: at the
 * marker's anchor, not its group, which is slid to the frame edge and up toward the camera while they are out
 * of frame (`edgePie`). Read off that at the road's height, the "!" stood in the fog over nobody (Tyler, 2026-12-26).
 */
function updateBankMark(dt) {
  if (!bankMark) return;
  const fare = fares.waitingAll().find((f) => f.quest && f.slot.marker.group.visible) ?? null;
  if (fare !== bankMarkFare) {
    bankMarkFare = fare;
    if (fare) {
      const at = fare.slot.marker.anchorPoint();
      bankMark.showTag(() => projectToScreen(at.x, MARKER_BASE, at.z), { quest: true });
    } else bankMark.hide();
  }
  bankMark.update(dt);
  bankMarkRoot.classList.toggle('at-edge', bankMark.atEdge());
}

// The off-duty events' own "!" (the lunch rush's order, Santa's present), the bank mark's speech tag
// on a root of its own so the two never fight over one bubble. Unlike the bank's it stays up at the
// screen edge: nothing else points at these.
const eventMarkRoot = document.getElementById('event-mark');
const eventMark = questMarks && !shot && eventMarkRoot ? createSpeech(eventMarkRoot, { viewport }) : null;
let eventMarkAt = null;
function updateEventMark(dt) {
  if (!eventMark) return;
  const at = (lunchRush?.offering() ? lunchRush.offerAt() : null)
    ?? (santaRun?.offering() ? santaRun.offerAt() : null)
    ?? santaRun?.homeAt() ?? letterHunt?.offerAt() ?? null;
  if (at?.x !== eventMarkAt?.x || at?.z !== eventMarkAt?.z) {
    eventMarkAt = at;
    if (at) eventMark.showTag(() => projectToScreen(at.x, MARKER_BASE, at.z), { quest: true });
    else eventMark.hide();
  }
  eventMarkRoot.classList.toggle('can-tap', Boolean(lunchRush?.pickables().length));
  eventMark.update(dt);
}
/** Anything that owns the taxi or the run keeps an off-duty event from being offered. */
const offDutyBlocked = () => traffic.taxi.staged || getaway() || patrol.busy() || fares.state.gameOver
  || fareLoopHeld() || Boolean(lotRunActive() || depotRun?.active() || race?.busy()) || Boolean(fares.carrying());
/**
 * Into the drive-through for the lunch rush: the taxi drove up to it, or the player tapped any part of the
 * offer (the "!", the order under it, the joint), wherever the taxi is. That tap is the one that takes the
 * car in Joystick mode too (Tyler, 2026-12-29). Behind the shop button's cut to black, and pulled in close for
 * the visit; no cut for a taxi that has already turned in.
 */
// The cut is on its way to black. The offer stands through it, though a cut holds the street (`offDutyBlocked`).
let lunchCut = false;
function startLunch() {
  if (!lunchRush?.offering() || lunchRush.classic || !burgerRun || wipe?.covering()) return false;
  const go = () => {
    lunchCut = false;
    const taxi = traffic.taxi;
    const inLot = burgerRun.holdsTaxi();
    if (fares.state.gameOver || taxi.crashed || (taxi.staged && !inLot) || !lunchRush.order()) return;
    breakEvents.take();
    burgerRun.express(LUNCH_VISIT);
    if (inLot) return;
    raceZoomHome ??= controller.state.zoom;
    quarterScale = 1;
    controller.cutTo(burger.site.laneX, burger.site.pickupZ, raceZoomHome * LUNCH_ZOOM, controller.state.yaw, aspect());
    cameraTakenOver = false;
  };
  lunchCut = Boolean(wipe) && !burgerRun.holdsTaxi();
  if (lunchCut) wipe.cut(go); else go();
  return true;
}
/**
 * No packages from the offer to the last bag (Tyler, 2026-12-29: "we should hide the package pickups as well ...
 * just food drop-offs"). One already aboard waits: its pad comes back when the rush is over.
 */
/**
 * How fast the courier's jobs come: a timed shift's own (shiftplan.js), none until the shift that brings
 * them. `wave` moves on as a shift is cleared, so the break still goes by the shift behind it, or a pad
 * would be out before "New this shift" has said a word.
 */
const parcelRate = () => (wavesOn() && waves.timed
  ? planned('parcels', waves.state.wave - (waves.breakLeft(fares.state.elapsed) > 0 ? 1 : 0)) : 1);
const lunchHasBoard = () => Boolean(lunchRush && !lunchRush.classic && (lunchRush.offering() || lunchRush.active()));
/** The load chip back to a package that was aboard before, or to nothing. */
function lunchChipOff() {
  const held = parcels?.carrying();
  cargoChip?.setCarrying(Boolean(held), held?.kind);
}
/** How much of the player's zoom the visit is seen at. */
const LUNCH_ZOOM = 0.5;
eventMarkRoot?.addEventListener('pointerup', (e) => {
  if (e.target.closest('.speech-tag-pin') && startLunch()) haptic('pick');
});

/** The lunch rush's frame: offered while the break says so, cash and cards off its events. */
function updateLunchRush(dt) {
  if (!lunchRush) return;
  const taken = [...fares.occupiedSpots(), ...(parcels?.occupiedSpots() ?? [])];
  const open = lunchCut || (breakEvents.open('lunch') && !offDutyBlocked());
  const lot = burgerRun ? { holds: burgerRun.holdsTaxi(), window: burgerRun.atWindow() } : null;
  for (const e of lunchRush.update(dt, traffic.taxi, { open, taken, over: fares.state.gameOver, lot })) {
    if (e.type === 'reached') startLunch();
    else if (e.type === 'loaded') {
      haptic('parcel-in');
      cargoChip?.setCarrying(true, 'food', e.count);
    }
    else if (e.type === 'started') {
      breakEvents.take();
      shiftCard('Lunch rush!', lunchRush.classic ? `${e.bags} orders before they go cold` : `Drop off ${e.bags} orders`);
      haptic('parcel-in');
      flashTaxi();
      cargoChip?.setCarrying(true, 'food', e.bags);
    } else if (e.type === 'delivered') {
      fares.credit(e.value);
      popEarning(e.value);
      haptic('parcel-out');
      if (e.left) cargoChip?.setCarrying(true, 'food', e.left);
    } else if (e.type === 'finished') {
      if (e.bonus > 0) {
        fares.credit(e.bonus);
        popEarning(e.bonus);
      }
      const of = e.delivered + (e.cold ?? 0);
      if (e.cleared) winEvent('LUNCH IS SERVED!');
      if (!eventWon) eventPaper = { title: e.cleared ? 'LUNCH IS SERVED!' : 'LUNCH WENT COLD!', line: `${e.delivered} of ${of} delivered`, good: e.cleared, of: lunchRush, age: 0 };
      haptic(e.cleared ? 'perfect' : 'perfect-lost');
      lunchChipOff();
    } else if (e.type === 'withdrawn') lunchChipOff();
  }
  // Nobody else pulls in while it is on offer: the taxi is wanted in there.
  driveThru?.hold(lunchRush.offering() && !lunchRush.classic);
}

/** Santa's frame: the snow called in with the offer, a dollar pop per present. */
function updateSantaRun(dt) {
  if (!santaRun) return;
  const taken = [...fares.occupiedSpots(), ...(parcels?.occupiedSpots() ?? [])];
  const open = breakEvents.open('santa') && !offDutyBlocked();
  for (const e of santaRun.update(dt, traffic.taxi, { open, taken, over: fares.state.gameOver })) {
    if (e.type === 'offered') {
      // "even more fun if the ground is covered in snow!!" It sweeps in while the break runs.
      if (runMode === 'arcade') weatherTurn?.snowIn(COLLECT_SNOW_HOLD);
    } else if (e.type === 'started') {
      breakEvents.take();
      shiftCard('Ho ho ho!', `Bring Santa back his ${e.presents} presents`);
      haptic('perfect');
      flashTaxi();
    } else if (e.type === 'collected') {
      haptic('parcel-in');
      flashTaxi();
    } else if (e.type === 'returned') {
      // Paid on the hand-back (Tyler: "help return presents to santa!").
      fares.credit(e.value);
      popEarning(e.value);
      popLabel('Ho ho ho!');
      haptic('perfect');
    } else if (e.type === 'finished') {
      const good = e.lost === 0;
      if (good) winEvent('PRESENTS SAVED!');
      if (!eventWon) eventPaper = { title: good ? 'PRESENTS SAVED!' : "SANTA'S GONE!", line: `${e.returned} of ${e.thrown} returned`, good, of: santaRun, age: 0 };
      haptic(e.lost === 0 ? 'perfect' : 'perfect-lost');
    }
  }
}

/** An event's newspaper: out of time, held until the clock it would cover has sprung open and gone (its `timer`), and `WIN_BEAT` on a win. */
let eventPaper = null;
function updateEventPaper(dt) {
  if (!eventPaper) return;
  eventPaper.age += dt;
  const { title, line, good, of, age } = eventPaper;
  if (!fares.state.gameOver && (good ? age < WIN_BEAT : !(of.timer()?.spent ?? true))) return;
  eventPaper = null;
  if (fares.state.gameOver) return;
  if (shiftStrips) shiftStrips.show({ kind: 'event', title, line, good });
  else shiftCard(title.charAt(0) + title.slice(1).toLowerCase(), line);
}
/**
 * A won event's card (game/eventprize.js): a part off the garage's shelf, free, put on where the taxi stands or kept there. It is
 * the break's own, so an event in the middle of a shift (`?getaway=now`) pays its cash and no more, unless a part is
 * asked for. `?eventcard=classic` is cash alone, `?eventcard=tyres` is always that part, and `?eventwon` ends a
 * robbery two seconds into the run, to look at it.
 */
const EVENT_CARD = new URLSearchParams(window.location.search).get('eventcard');
const EVENT_CARD_PINNED = EVENT_CARD && partOf(EVENT_CARD) ? EVENT_CARD : null;
const EVENT_WON_NOW = new URLSearchParams(window.location.search).has('eventwon');
// Seconds of the break still to go as it comes up: EVENT_BEAT less the money's flight to the counter. The break is
// held from here (`prizeHolds`), and a held one reads up to a frame over it, hence the 0.1 in `updateEventPrize`.
const PRIZE_AT = 1.5;
// ...and as it lets go: the next shift's strips come down on a street that has just started moving again.
const PRIZE_AFTER = 0.6;
// The camera on the taxi while the part goes on: about 130 px of car on a phone held sideways, a little under the
// middle (PRIZE_LEAD, world units up the screen on each axis) so the top of the hop stays in the frame.
const PRIZE_ZOOM = 16;
const PRIZE_LEAD = 1.5;
const PRIZE_HOP = 1.9;
// A hit's flash is a whiteout, and here the thing to look at is what has just changed on the car.
const PRIZE_FLASH = 0.35;
const PRIZE_AXIS = new THREE.Vector3(0, 1, 0);
const prizeRng = makeRng(runSeed + 7441);
/** The headline of the event just won, until its card is up. */
let eventWon = null;
/** What had been earned when the event started. */
let eventCashFrom = 0;
let eventCashLast = 0;
let eventWonIn = null;
function winEvent(title) {
  if (!eventPrize || !(EVENT_CARD_PINNED || waves.breakLeft(fares.state.elapsed) > 0)) return;
  eventWon = title;
}
/** The break waits for a card that is due: a taxi still in the air, or an arrest being watched. */
const prizeHolds = () => Boolean(eventWon) && waves.breakLeft(fares.state.elapsed) <= PRIZE_AT;
/** The taxi as it stood at Equip, and how far into the hop it is. */
let prizePose = null;
const eventPrize = garageShopOn && !shot && EVENT_CARD !== 'classic' ? createEventPrize({
  taxiAt: () => projectToScreen(traffic.taxiGroup.position.x, 1.2, traffic.taxiGroup.position.z),
  garageAt: () => projectToScreen(garage.site.curtainX, 2, garage.site.doorZ),
  onEquip: () => {
    const { position, quaternion, scale } = traffic.taxiGroup;
    prizePose = { at: position.clone(), turn: quaternion.clone(), scale: scale.clone(), ride: traffic.taxiRideHeight(), ms: 0 };
    raceZoomHome ??= controller.state.zoom;
    haptic('pick');
  },
  onHit: (id) => {
    garageParts.fit([id]);
    wearParts();
    const { x, y, z } = traffic.taxiGroup.position;
    dust.burst(x, z, traffic.taxi.yaw, 16, 0.5, { ring: 1.1, y: y + 0.3, startSize: 0.5 });
    flashTaxi();
    haptic('fit');
  },
  onLand: () => {
    const { x, y, z } = prizePose.at;
    dust.burst(x, z, traffic.taxi.yaw, 20, 0.6, { ring: 1.5, y: y + 0.12 });
    glint?.fire();
    haptic('smash');
  },
  onKeep: (id) => { garageParts.keep(id); haptic('card'); },
  onDone: (id, equipped) => {
    if (prizePose) traffic.taxiGroup.scale.copy(prizePose.scale);
    prizePose = null;
    // One kept for later has its page when it goes on, in the garage.
    const [lesson] = equipped ? shopLesson([id]) : [];
    if (lesson) prizeLesson = lesson(document.body, { onClose: () => { prizeLesson = null; } });
    waves.endBreak(fares.state.elapsed, PRIZE_AFTER);
  },
}) : null;
// The page on what the part does (game/shoppage.js), for the ones that have one: the same as after buying it.
let prizeLesson = null;
/** Every live frame: the card, once its event is quite over and the taxi is on the road. */
function updateEventPrize() {
  if (EVENT_WON_NOW && eventPrize && runBegun && !fareLoopHeld() && !firstShiftComing() && !shiftStrips?.isUp()) {
    eventWonIn ??= simClock + 2;
    if (eventWonIn > 0 && simClock >= eventWonIn) { eventWonIn = -1; eventCashFrom = fares.state.money + fares.state.invested; fares.credit(140); eventWon = 'CLEAN GETAWAY!'; }
  }
  if (!eventWon) return;
  const { taxi } = traffic;
  if (fares.state.gameOver) { eventWon = null; return; }
  if (offDutyEventOn() || arrestWatch > 0 || waves.breakLeft(fares.state.elapsed) > PRIZE_AT + 0.1) return;
  if (taxi.staged || taxi.crashed || taxi.hopFrom != null || airborneHeight(taxi) > 0 || wipe?.covering()) return;
  const title = eventWon;
  eventWon = null;
  const id = EVENT_CARD_PINNED ?? garageParts.prize(prizeRng);
  if (!id) return;
  if (lessonDue(id)) warmShopPage(id);
  haptic('perfect');
  eventPrize.show({ id, title, earned: Math.max(0, fares.state.money + fares.state.invested - eventCashFrom) });
}
/** A frame of it going on, with the city stood still: only the taxi, the camera and what flies off it move. */
function prizeFrame() {
  const ms = eventPrize.since();
  if (ms === null || !prizePose) return false;
  const dt = (ms - prizePose.ms) / 1000;
  prizePose.ms = ms;
  const { taxi, taxiGroup } = traffic;
  const { up, turn, squash } = prizeHop(ms);
  const { at, scale } = prizePose;
  taxiGroup.position.set(at.x, at.y + up * PRIZE_HOP + traffic.taxiRideHeight() - prizePose.ride, at.z);
  taxiGroup.quaternion.setFromAxisAngle(PRIZE_AXIS, turn * Math.PI * 2).multiply(prizePose.turn);
  taxiGroup.scale.set(scale.x * (1 + squash * 0.5), scale.y * (1 - squash), scale.z * (1 + squash * 0.5));
  controller.focusOn(taxi.x - PRIZE_LEAD, taxi.z - PRIZE_LEAD, PRIZE_ZOOM, dt, aspect(), 6);
  taxiMarker?.update(false);
  dust.update(dt);
  sparks.update(dt);
  glint?.update(dt);
  if (taxiFlashAge !== null) {
    traffic.setTaxiHighlight(taxiFlashAge >= POP_TIME ? 0 : popHighlight(taxiFlashAge) * PRIZE_FLASH);
    taxiFlashAge = taxiFlashAge >= POP_TIME ? null : taxiFlashAge + dt;
  }
  return true;
}
/** The letter hunt's frame: a dollar pop and a letter of the word on screen for each. */
function updateLetterHunt(dt) {
  if (!letterHunt) return;
  const taxi = traffic.taxi;
  const taken = [...fares.occupiedSpots(), ...(parcels?.occupiedSpots() ?? [])].map(({ i, j }) => intersectionCentre(i, j));
  const open = breakEvents.open('letters') && !offDutyBlocked();
  const at = { x: taxi.x, z: taxi.z, air: airborneHeight(taxi) };
  for (const e of letterHunt.update(dt, at, { open, taken, over: fares.state.gameOver })) {
    if (e.type === 'started') {
      breakEvents.take();
      letterWord?.show([]);
    } else if (e.type === 'letter') {
      fares.credit(e.value);
      popEarning(e.value);
      letterWord?.take(e.n, letterHunt.state.got);
      haptic('parcel-in');
      flashTaxi();
    } else if (e.type === 'finished') {
      if (e.whole) {
        fares.credit(e.bonus);
        popEarning(e.bonus);
        popLabel(`${letterHunt.word}!`);
        winEvent('WORD PERFECT!');
      } else eventPaper = { title: 'OUT OF TIME!', line: `${e.got} of ${e.of} letters`, good: false, of: letterHunt, age: 0 };
      letterWord?.finish(e.whole);
      haptic(e.whole ? 'perfect' : 'perfect-lost');
    } else if (e.type === 'withdrawn') letterWord?.hide();
  }
  letterWord?.update(dt);
}
/** How long the snow called in for Santa lasts at least, in seconds: the event and a shift after. */
const COLLECT_SNOW_HOLD = 90;

/**
 * Everything the player sees off the race: the bubble, the count, the money. game/race.js knows a
 * race happened; what a run's cash and a tank are for is this file's.
 */
function onRaceEvent(type, detail) {
  if (type === 'available') {
    // In reach with an empty cab: just the talker's "!" tag until the player taps it (`race.ask`) —
    // pointing in from the screen edge when the car is off it. No horn: the racer makes no sound of
    // its own anywhere in the vignette (Tyler: "remove all the horn sounds"). Without a
    // tag (`?bubbles=classic`/`dock`), a card with only the dots on it.
    if (raceTalk && !raceTalk.showTag(raceTalkAt, { quest: true })) {
      raceTalkRoot?.classList.add('is-ellipsis');
      raceTalk.show('', '…', raceTalkAt);
    }
  } else if (type === 'asked') {
    haptic('snap');
    raceTalkRoot?.classList.remove('is-ellipsis');
    raceTalk?.show('Street racer', 'Wanna {race}?', raceTalkAt, null,
      { replies: raceAskClassic ? null : raceAskReplies, headline: true });
  } else if (type === 'unavailable') {
    // Out of reach, a rider aboard, or something owning the run: gone until that changes.
    raceTalk?.hide();
  } else if (type === 'accepted') {
    fares.undirect();
    // Answered on the frame of the tap, before the cut: the racer's own word. The
    // first build only hid the bubble and started the wipe, so the first thing the player could
    // see was the next bubble half a second later (Tyler: "I tap it and then a little while later
    // I see a little chat bubble... What's the delay for?") — and on a phone browser the haptic,
    // the one thing that did land on the tap, does not exist.
    haptic('pick');
    raceTalk?.show('Street racer', "You're {on!}", raceTalkAt);
    // ...and then the cut to the start, once that has been heard: both cars are put side by side
    // under the black (game/race.js, `stage`). The bubble sits under the wipe, so cutting at once
    // would black it out before it had finished growing.
    setTimeout(() => {
      if (race?.state.phase !== 'cut') return;
      if (wipe) wipe.cut(() => race?.stage(), RACE_CUT_HOLD); else race.stage();
    }, RACE_CUT_DELAY);
  } else if (type === 'staged') {
    // Open on the two of them, close up — the faceoff — and hold it until the look at the finish.
    raceShot = { x: detail.x, z: detail.z };
    raceZoomHome ??= controller.state.zoom;
    controller.cutTo(detail.x, detail.z, RACE_SHOT_ZOOM, controller.state.yaw, aspect());
    raceTalk?.show('Street racer', 'Round the flag and back.', raceTalkAt);
  } else if (type === 'declined') {
    raceShot = null;
    raceTalkRoot?.classList.remove('is-ellipsis');
    raceTalk?.show('Street racer', 'Next time, then.', raceTalkAt);
    // ...and gone once it has been read, unless the offer is back up by then.
    setTimeout(() => { if (race && !race.offering() && !race.busy()) raceTalk?.hide(); }, RACE_DECLINE_MS);
  } else if (type === 'lined-up') {
    raceShot = null;
    // The bubble is pinned to the rival, which the camera is about to leave behind.
    raceTalk?.hide();
    // Go and look at the finish, and come back to the taxi; the count starts when the camera is
    // home. The rider-finder chip's move (`panToRider`), with the faceoff's zoom easing back out
    // beside it. A swipe mid-pan drops the callback and the race counts in on its own clock
    // (REVEAL_MAX in game/race.js).
    releaseCameraToPlayer();
    controller.peekAt(detail.x, detail.z, () => traffic.taxi, () => {
      cameraTakenOver = false;
      race?.countIn();
    }, { onLook: () => race?.revealFinish(), hold: RACE_PEEK_HOLD });
  } else if (type === 'ready') {
    // Back from the finish, side by side: the racer's "Ready?", and the tap on it starts the count.
    haptic('snap');
    raceTalk?.show('Street racer', '{Ready}?', raceTalkAt);
  } else if (type === 'ready-nag') {
    // Not tapped: once more (READY_NAG), before it counts in on its own (READY_MAX).
    raceTalk?.show('Street racer', 'Tap me when you\'re {ready}!', raceTalkAt);
  } else if (type === 'readied') {
    haptic('pick');
    raceTalk?.hide();
  } else if (type === 'count') {
    raceTalk?.hide();
    popLabel(String(detail.n), raceCountClass, COUNT_STEP * 1000, raceCountAt);
    haptic('snap');
    // A full tank for the race, flown in on the "3" the way the getaway's is (Tyler: "fully top up
    // the player's loco meter so it's 100% so they can at least have a fighting chance"). On the
    // count rather than the tap so it is seen landing; the taxi is parked until the green, so none
    // of it can be spent on the way. `?racetank=classic` keeps the old floor at the green.
    if (raceFullTank && detail.n === COUNTDOWN) {
      flyEnergyToBoost({ from: taxiScreenPos, to: fuelScreenPos, onArrive: () => boost.topUp(1 - boost.fraction()) });
    }
  } else if (type === 'go') {
    popLabel('Go!', raceCountClass, LABEL_RISE_MS, raceCountAt);
    haptic('loco');
    // Enough in the tank to race on — full, or TANK_FLOOR under `?racetank=classic`. Poured straight
    // in rather than flown: the player's thumb is already on the pill, and anything the count's
    // flight has not landed yet is made good here.
    const floor = raceFullTank ? 1 : TANK_FLOOR;
    if (boost.fraction() < floor) boost.topUp(floor - boost.fraction());
  } else if (type === 'rocket-start') {
    // The pill went down on the "2" and stayed down: the taxi is already doing the drift's tier-1
    // kick (game/race.js, ROCKET_COUNT). Said the way a drift kick says it: the bark of fire, the
    // shake, the whoosh. No word on screen (Tyler: "No rocket start label"): the launch says it.
    const car = traffic.taxi;
    haptic('drift-kick');
    controller.kickShake(0.5);
    sfx?.locoOn();
    stampAllRubber(car);
    barkFlames(car);
  } else if (type === 'fishtail') {
    // Held from the "3": the tail steps out and back before it goes (sim/traffic.js,
    // `launchFishtail`). The squeal and a patch of rubber; the flame is already burning off the hold.
    const car = traffic.taxi;
    haptic('snap');
    sfx?.play('skid');
    stampRearRubber(car);
    launchSkidT = Math.max(launchSkidT, FISHTAIL_TIME);
  } else if (type === 'rounded') {
    // Halfway: the flag has just jumped back to the start line, which is easy to miss on a phone.
    popLabel('Head back!', 'is-count', RACE_LABEL_MS);
    haptic('snap');
  } else if (type === 'home') {
    // The first one is over the line, and the screen cuts to black at once (game/race.js,
    // WINNER_HOLD; `?racecut=classic` lets it pull up first). Nothing on
    // screen says who yet: that waits for the loser to be in (Tyler's steps 1-5, `updateFinale`).
    haptic('snap');
  } else if (type === 'arrival-cut') {
    // Step 3: cut to the loser, a block out — under the black, like the start.
    if (wipe) wipe.cut(() => race?.stageArrival(), RACE_CUT_HOLD); else race?.stageArrival();
  } else if (type === 'arrival') {
    // ...and open on it, rolling in at RACE_WATCH_ZOOM, followed until it has stopped beside the
    // winner and the money has moved (`settleRaceWatch`).
    raceWatch = detail.loser;
    raceZoomHome ??= controller.state.zoom;
    cameraTakenOver = false;
    controller.cutTo(detail.loser.x, detail.loser.z, RACE_WATCH_ZOOM, controller.state.yaw, aspect());
  } else if (type === 'skid') {
    // Step 4's skid: the squeal, and rubber off the back wheels while it slides (`raceRubber`).
    raceSkid = detail.car;
    sfx?.play('skid', { at: placeAt(detail.car.x, detail.car.z) });
  } else if (type === 'decided') {
    // Step 5: pulled up beside the winner — the word. The money is RESULT_HOLD later ('won'/'lost').
    raceSkid = null;
    // Centred across the screen rather than over the taxi: the camera is following the loser in by
    // now, so the taxi stands off to one side and the word popped there sat off-centre (Tyler,
    // 2026-11-04). Same height as the countdown, which already clears the roofs.
    popLabel(detail.winner === 'taxi' ? 'You won!' : 'You lost!', 'is-count', RACE_LABEL_MS, raceWordAt);
    haptic(detail.winner === 'taxi' ? 'pick' : 'snap');
    raceWatch ??= detail.loser;
    raceZoomHome ??= controller.state.zoom;
  } else if (type === 'won') {
    fares.credit(WIN_PAY);
    popEarning(WIN_PAY);
    winEvent('FIRST PLACE!');
    haptic('pick');
    settleRaceWatch();
  } else if (type === 'lost') {
    // Through `charge`, so an empty till pays what it has (see BURGER_PRICE's note in fares.js).
    // Flown to the racer rather than up into the counter: it is the racer's money now.
    const paid = fares.charge(LOSE_COST);
    if (paid > 0) {
      const car = detail.car;
      popEarning(-paid, () => (car ? projectToScreen(car.x, 1, car.z) : null));
    }
    settleRaceWatch();
  } else if (type === 'void') {
    raceShot = null;
    raceWatch = null;
    raceSkid = null;
    popLabel('Race off');
  }
}

// The cut to the start: the skip's own beat of black (game/wipe.js). It was 250ms, to read as a
// scene change, and that read as lag instead: 160 + 250 + the fade back before anything answered
// the tap. The close-up it opens on — tighter than the wreck's 26, since
// the two cars are side by side in the middle of it. At 30 the first browser pass read as barely
// closer than play.
const RACE_CUT_HOLD = 90;
// How long "You're on!" gets before the screen goes: its ten letters type in 0.26s (speech.js).
const RACE_CUT_DELAY = 500;
// The race's words ("Head back!", "You won!") rise for twice an ordinary label's 1.4s: Tyler, "hold
// messages longer". "You won!" then sits through RESULT_HOLD (2.2s) before the money moves.
const RACE_LABEL_MS = 2800;
// Where the three, two, one stand: one fixed point, a third of the way down the screen, rather than
// over a taxi the camera is still easing back to — which moved each digit sideways from the last.
const raceFullTank = new URLSearchParams(window.location.search).get('racetank') !== 'classic';
const raceCountClassic = new URLSearchParams(window.location.search).get('racecount') === 'classic';
const raceCountClass = raceCountClassic ? 'is-count' : 'is-count is-countdown';
const raceCountAt = () => ({ x: viewport.width() / 2, y: viewport.height() * (raceCountClassic ? 0.36 : RACE_COUNT_Y) });
// Where "You won!" / "You lost!" stand: the middle of the screen, at the countdown's height.
const raceWordAt = () => ({ x: viewport.width() / 2, y: viewport.height() * RACE_COUNT_Y });
// The count's height on screen, as a fraction of it. Not quite the middle Tyler asked for: the
// camera is back on the taxi when it counts, so dead centre (0.5) put each 80px digit squarely over
// the two cars on the line, which on a 390x844 phone stand at ~0.47-0.51. At 0.4 the digit's
// bottom clears the roofs by ~60px and is still the middle of everything above them.
const RACE_COUNT_Y = 0.4;
// The look at the finish holds long enough to watch it go down: the ring's 0.3s grow (RING_GROW_TIME)
// and then a beat over the 0.9 an ordinary peek gives a rider.
const RACE_PEEK_HOLD = 1.4;
// How long "Next time, then." stays up: its 16 letters type in ~0.4s (speech.js), then a beat to read.
const RACE_DECLINE_MS = 1800;
const RACE_SHOT_ZOOM = 22;
// The faceoff's framing, while it holds the camera; and the zoom to walk back to after it.
let raceShot = null;
let raceZoomHome = null;
// The loser, followed home after the winner is in ('decided'), at RACE_WATCH_ZOOM.
let raceWatch = null;
const RACE_WATCH_ZOOM = 30;
// The finale's loser while it skids in to stop beside the winner — see `raceRubber`.
let raceSkid = null;
let raceSkidAt = -Infinity;
// How long the camera stays on the line once the money is up: popEarning's pop and flight
// (560 + 380ms), so the zoom back out starts as the money lands. Bills (`burstIntoBills`) are half way
// to the pile by then, and it is HUD they are flying to, so the camera need not wait for them.
const RACE_MONEY_MS = 940;
let raceWatchTimer = 0;
function settleRaceWatch() {
  clearTimeout(raceWatchTimer);
  raceWatchTimer = setTimeout(() => { raceWatch = null; }, RACE_MONEY_MS);
}

/** A tap on the racer: the first one asks what it wants, the second takes it on. */
function acceptRace() {
  if (!race || fares.state.gameOver || !race.offering()) return;
  raceTalkRoot?.classList.remove('is-ellipsis');
  if (fares.carrying()) {
    raceTalk?.show('Street racer', 'Drop your fare off first.', raceTalkAt);
    return;
  }
  if (!race.state.asked) race.ask();
  else race.accept();
}

// Occluded-only outlines on the traffic nearest the taxi, faded in with Loco Mode — the one mode
// where a car hidden behind a tower is a crash rather than a surprise. See game/carghosts.js.
const carGhosts = createCarGhosts(scene, traffic);

// Collision detection between the taxi and ambient cars. Only fires while boosting — see
// src/sim/collisions.js. Every hit but the one that empties the taxi's HP is a bump (`onBump`,
// below the handler); on the last one *both* cars are wrecked: each detonates where it stands and
// each shell slides out of the blast, crumples and is left lying in the road, the camera shakes and
// pulls into a close-up, the sim drops into slow-mo, boost is released, and the fare system flips
// into game-over — but the run-end banner is held for CRASH_BANNER_DELAY (wallclock, so the delay
// is unaffected by the slow-mo).
const CRASH_BANNER_DELAY = 2600;
const WRECK_ZOOM = 26;
const SLOW_MO_MIN = 0.18;                // sim runs at this fraction of real time at impact
const SLOW_MO_DURATION = 2100;           // ms wallclock to ramp back to 1.0

// The bust runs the same cinematic on its own dial, and a shallower one: nothing hit the taxi, so
// there is no blast to stretch out, and the thing worth a look is the cop that has just pulled it
// over. It used to hold the banner for the cruiser to *drive* to the arrest (up to 4.8s); the
// arrest is now the end of a chase the player watched, so the cop is already there when it fires
// (game/patrol.js) and the banner only has to wait for the camera to come in.
const BUST_BANNER_DELAY = 2000;
const BUST_SLOW_MO_MIN = 0.42;

// The catch is a ram: the cop's nose into the taxi, played as a bump (the starburst, the bump
// recording, sparks off the seam, a dent) before the banner. Measured over the probe's staged
// catches the cop arrives at 3–12 u/s closing, median ~9, and the low end makes a starburst the
// size of a nudge — so the effects read off at least RAM_MIN_CLOSING, which is what keeps the end
// of a chase from looking softer than a bump the player shrugged off a minute earlier.
const RAM_MIN_CLOSING = 10;
const RAM_SHAKE = 1.2;
// And the taxi is knocked along the hit, on util/carry.js's drag rather than frozen where it was
// touched: `closing × RAM_SHOVE` u/s at launch, so ~1.8 units of slide at RAM_MIN_CLOSING. The
// shells' SHELL_CARRY (0.26) is the same idea one size up.
const RAM_SHOVE = 0.3;
let ramShove = null;

// And the third ending gets the same beat on its own dial again. A fare's clock running out has
// nothing happening *to the taxi* to look at — nothing hit it and nothing pulled it over — so the
// subject of the shot is the rider instead: they get out where they are, swear about it and go
// (`beginBail` in game/fares.js, the same animation a missed VIP has always had). The camera comes
// in on wherever that happens — the taxi for a rider aboard, their own kerb corner for one who gave
// up waiting — which is what `fares.state.failSpot` names.
//
// Shallower slow-mo than a wreck and a wider stop on the zoom, for the same reason in both cases:
// there is no blast to stretch out and no cruiser on its way in, so what the beat is doing is
// holding a look at a junction rather than replaying an event. At wreck depth the city around the
// marker crawls with nothing to justify it, and at wreck zoom the marker fills the frame and the
// junction it stands on — half of what makes it a place — is cropped away.
//
// **The delay is sized off that animation, in the sim's time rather than its own.** It is wallclock
// and the bail is 2.2 seconds of BAIL_SECONDS, which the slow-mo stretches: the ramp spends its
// first SLOW_MO_DURATION = 2100ms at an average scale of (0.4 + 1) / 2, so 1.47s of sim time goes by
// in it, and the remaining 0.73s runs at 1.0. 2200ms of sim is therefore ~2830ms on the clock, and
// 3000 clears it with a beat to spare. It was 2400 while the shot was a standing pin, which nothing
// but the zoom was moving — at that number the retry screen now slides over a rider still running.
const TIMEOUT_BANNER_DELAY = 3000;
// The end of a shift (game/fares.js `closeShift`). Long enough for a combo payout on the last
// drop-off to pop, punch and land on the counter before the card covers it.
const SHIFT_BANNER_DELAY = 2600;
const TIMEOUT_ZOOM = 30;
const TIMEOUT_SLOW_MO_MIN = 0.4;

// Where the camera holds for whichever ending the run got, and how far in it pulls. Set by all
// three: a wreck and a bust put it on the taxi, a timeout on the corner the taxi never reached.
let endSpot = null;
let endZoom = WRECK_ZOOM;
let crashBannerAt = null;
let slowMoUntil = 0;
let slowMoMin = SLOW_MO_MIN;

// The drift launch's hang (sim/traffic.js, DRIFT_LAUNCH_LEN). Twenty units at a 31 u/s kick is
// 0.65s of flight, which is over before it reads as one; slowed toward the apex it is ~1.1s on the
// clock. Keyed to how far through the arc the taxi is rather than to a wall-clock ramp like the
// wreck's, so it cannot outlive the flight, and full speed at both ends: the takeoff keeps its
// punch and the slam comes down at real time, which is the half that has to hit hard.
const LAUNCH_SLOW_MO_MIN = 0.4;
// Mega Air, off the drawbridge, hangs longer: its flight is ~25 units against twenty and it has a
// double front flip to show, so the bottom of the curve goes lower rather than the curve going longer.
const MEGA_SLOW_MO_MIN = 0.28;
// The drawbridge's physics flight (sim/traffic.js `planJump`) lasts 0.8-1.6s of sim on its own, against the
// assisted ones' 0.65, so it gets a lighter hang, over the air alone: the climb up the leaf is at full speed.
const JUMP_SLOW_MO_MIN = 0.7;
const jumpFlown = (car) => Boolean(car.stuntFree && car.hopKind === 'bridge');
const launchTimeScale = (u, min = LAUNCH_SLOW_MO_MIN) => 1 - (1 - min) * Math.sin(Math.PI * u) ** 2;

// The wreck's replay (game/replay.js): after the live beat, three quick cuts on the moment of
// impact from a recording, then the retry card. The live beat is shortened to make room for it —
// it was the whole CRASH_BANNER_DELAY and is now REPLAY_LEAD — and it has a floor that is not a
// matter of taste: the replay can only show what the tape recorded, and the tape records the
// seconds after the impact *during* this beat. Under the slow-mo ramp (SLOW_MO_MIN 0.18 rising
// over 2100ms) 1.55s of wall clock is ~0.75s of sim, against the REPLAY_POST (0.7) the longest
// shot plays out past the hit — the last cut's, lengthened by a second of wall clock; at 1.2 the
// live beat recorded 0.49 and that shot was capped at 0.45. A shot asking for more than was recorded is cut short, not broken.
//
// Not in shot mode — a still has no replay to show — and not for a bust or a timeout: nothing
// happened fast enough in either to be worth seeing twice.
const REPLAY_LEAD = 1550;
// The breath between a tap that skips the replay and the card arriving — long enough that the tap
// has let go before the card is there to take it as a tap on the tally. A replay that plays out
// has no tail: its last slow-mo frame jump cuts straight to the card. It used to hand back to the
// live wreck for 350ms first (1100ms when the driver was ejected, to watch them land), and a beat
// of real-time wreck after three slow-mo cuts read as an anticlimax rather than an ending.
const REPLAY_TAIL = 350;
let replayAt = null;
// The sim clock the tape is stamped in: the sum of every dilated `dt` the world has been stepped by.
let simClock = 0;
// Set by the impact handler so the tape takes a sample on the impact frame itself — see `record`.
let tapeImpact = false;

// The polaroid on the run-end card (game/polaroid.js), and the new card layout it comes with:
// `?gameover=classic` is the card without a print and with "Tap to continue" over the retry slot.
const gameOverClassic = new URLSearchParams(window.location.search).get('gameover') === 'classic';
// `?statcount=classic` is the quicker stat roll with the values in yellow beside their labels.
const statCountClassic = new URLSearchParams(window.location.search).get('statcount') === 'classic';
// `?playagain=classic` ends the card on the yellow Play again pill instead of "Tap to continue".
const playAgainClassic = new URLSearchParams(window.location.search).get('playagain') === 'classic';
// `?runendfit=classic` is the full-size print and gaps, with nothing held back for the foot hint.
const runEndFitClassic = new URLSearchParams(window.location.search).get('runendfit') === 'classic';
// `?musicfade=classic` fades the music as the run-end card appears, instead of letting it play
// under the stats and fading it once "Tap to continue" comes up.
const musicFadeClassic = new URLSearchParams(window.location.search).get('musicfade') === 'classic';
// The still under the card's title: the frame the iris closed down onto, as a 16:10 cut of the
// game (Tyler, 2026-12-21: "still frame the zoom in and place it here below the wreck text").
// `?wreckstill=classic` is the card with no picture on it, as the iris first shipped; under
// `?iris=classic` it is the polaroid over the title instead.
const wreckStillClassic = new URLSearchParams(window.location.search).get('wreckstill') === 'classic';
const snapshot = gameOverClassic ? null
  : irisClassic ? createSnapshot(renderer.domElement)
  : wreckStillClassic ? null
  : createSnapshot(renderer.domElement, { wide: true });
/** The frame just drawn, if the iris has closed down onto it: the card's still, framed on the circle. */
function grabIrisHold() {
  if (!snapshot || !iris?.held() || snapshot.rank() >= PHOTO.HOLD) return false;
  return snapshot.grab(PHOTO.HOLD, iris.frame());
}
// A run of timed shifts ends on the front page of the newspaper (game/frontpage.js, Tyler, 2026-12-28).
// `?frontpage=classic` is the card on black, which is still how a Story day ends.
const frontPageClassic = new URLSearchParams(window.location.search).get('frontpage') === 'classic';
const frontPageOn = () => !frontPageClassic && wavesOn() && waves.timed;
const printer = frontPageClassic || shot ? null : createPrinter();
if (printer || shiftStrips) loadPressFonts();
/** The frame just drawn, whole: the city behind the front page, which the reel's canvas cannot also be. */
function copyFrame(maxW = 1400) {
  const source = renderer.domElement;
  const copy = document.createElement('canvas');
  copy.width = Math.min(maxW, source.width);
  copy.height = Math.max(1, Math.round((copy.width * source.height) / Math.max(1, source.width)));
  copy.getContext('2d').drawImage(source, 0, 0, copy.width, copy.height);
  return copy;
}
/** The ending's still as the paper prints it. */
function printPhoto(still) {
  if (!still) return null;
  const photo = document.createElement('canvas');
  photo.width = PHOTO_W;
  photo.height = PHOTO_H;
  const h = Math.min(still.height, (still.width * PHOTO_H) / PHOTO_W);
  const w = (h * PHOTO_W) / PHOTO_H;
  printer.draw(photo.getContext('2d'), still, (still.width - w) / 2, (still.height - h) / 2, w, h, PHOTO_W, PHOTO_H);
  return photo;
}
// Whose turn it is of the jokes a badly missed shift rotates, from one visit to the next.
const MISSED_TURN_KEY = 'simTaxi.missedHeadline';
function nextMissedTurn() {
  let turn = 0;
  try {
    turn = Math.max(0, Number.parseInt(localStorage.getItem(MISSED_TURN_KEY) ?? '0', 10) || 0);
    localStorage.setItem(MISSED_TURN_KEY, `${turn + 1}`);
  } catch { turn = Math.floor(Math.random() * 4); }
  return turn;
}
/** What the paper says of this run, `scores` being `collectScores`'s. */
function runNews(s, scores) {
  const missed = s.shiftMissed;
  const cash = s.money + s.invested;
  const ending = missed ? 'missed' : s.busted ? 'busted' : 'wrecked';
  // The best of more than one: a first run is the best by default, which is not news.
  const record = scores?.rank === 1 && scores.entries.length > 1 && cash > 0;
  const far = missed && !record && missed.need - missed.got > CLOSE_MISS;
  return headlineFor({ ending, record, cash, shift: waves.state.wave, ...(missed ?? {}), turn: far ? nextMissedTurn() : 0 });
}
// The run's highlights (game/highlights.js), played over that still and full screen on a tap. Built
// only where there is a still to play over.
const reelOn = Boolean(tape && snapshot && !irisClassic && !reelClassic);
const shelf = reelOn ? createShelf(tape) : null;
if (reelOn) fareSlots = scene.children.filter((o) => /^fareSlot/.test(o.name));
const spotter = reelOn ? createSpotter({
  onMoment: (moment) => shelf.add(moment), onClaim: (worth) => shelf.claim(worth),
}) : null;
/** The cops after the taxi just now, or null: a getaway's fleet, or a patrol giving chase. */
const copsChasing = () => {
  const cops = getaway() ? traffic.policeCars.filter((c) => !c.crashed)
    : patrols.filter((p) => p.state.phase === 'chase').map((p) => p.state.cop).filter(Boolean);
  return cops.length || getaway() ? cops : null;
};
// Live, since the title picks the mode: a Story day's reel plays on its card, in colour.
const paperReel = () => Boolean(printer) && frontPageOn();
const reelFrame = reelOn ? createReelFrame({
  source: renderer.domElement,
  printer: () => (paperReel() ? printer : null),
  printH: PHOTO_H,
  onOpen: () => { if (!reel.active()) shelf.finish(simClock); reel.start(); sizeForReel(); reel.rewind(); },
  // Its size changes under it, so the cut is drawn again in the same task: a canvas emptied by the
  // resize would otherwise be copied blank.
  onClose: () => sizeForReel(),
}) : null;
const reel = reelOn ? createReel({
  tape, shelf, controller, wreckage, taxiGroup: traffic.taxiGroup,
  scrub: [ejection, windshield, struckGlass],
  thrown: () => (ejection.active() ? ejection.group.position : null),
  aspect: () => (filming ? SHARE_W / SHARE_H : reelFrame.open() ? aspect() : paperReel() ? PHOTO_W / PHOTO_H : STILL_ASPECT),
  // The L is not in the height field the sightlines march through, and its deck runs the length of
  // the city: is the line from here to the camera cut by it, truss and all?
  blocked: (x, y, z, dir) => {
    const line = ltrain?.plan;
    if (!line) return false;
    for (let h = LTRAIN_DIMENSIONS.DECK_UNDERSIDE; h < LTRAIN_DIMENSIONS.DECK_TOP + 3; h += 0.75) {
      if (h < y) continue;
      const k = (h - y) / dir.y;
      if (line.nearest(x + dir.x * k, z + dir.z * k).d < LTRAIN_DIMENSIONS.DECK_HALF_W + 0.6) return true;
    }
    return false;
  },
  // The board as the run left it (pins, the route band) and the clouds, which are placed by
  // where they land on the screen of the fixed view.
  hide: () => [clouds?.group, routeLine.mesh, rivalLine?.mesh,
    ...scene.children.filter((o) => /^(fareMarker|parcel|squawk|paparazzi-flash)/.test(o.name)),
    // Aboard, a rider's pie rides under their own slot rather than the scene.
    ...fareSlots.flatMap((o) => [o.getObjectByName('fareDestination'), o.getObjectByName('fareMarker')])],
  onCut: (moment) => reelFrame.show(moment),
  onFrame: (t, view) => airTrails?.draw(t, view),
  // In the card the still of the ending shows between laps; full screen there is none to show.
  endHold: () => (reelFrame.open() ? 0 : END_HOLD),
}) : null;
// A wreck that threw the driver is taped until they have come down, which is after the crash replay (sim clock).
let tapeUntil = -Infinity;
function keepWreck(closing) {
  if (!shelf) return;
  const moment = wreckMoment(simClock, ejection.airTime(), closing);
  shelf.add(moment);
  tapeUntil = moment.to + 0.1;
}
// The reel being drawn as a video (game/reelshare.js) has the canvas, at the video's size, and the frame loop waits.
let filming = false;
const reelShare = reelOn && !reelShareClassic && canFilm() ? createReelShare({
  begin: () => {
    shelf.finish(simClock);
    if (!reel.start()) return null;
    reelAt = null;
    filming = true;
    if (renderer.getPixelRatio() !== 1) reelSmall ??= renderer.getPixelRatio();
    reelSmall ??= 1;
    renderer.setPixelRatio(1);
    renderer.setSize(SHARE_W, SHARE_H, false);
    reel.rewind();
    return {
      seconds: reel.seconds(),
      film: async (draw) => {
        while (reel.progress()?.kind !== 'end') {
          renderFrame();
          if (!await draw(renderer.domElement)) return;
          reel.update(1 / SHARE_FPS);
        }
      },
    };
  },
  end: () => {
    if (!filming) return;
    filming = false;
    reel.rewind();
    sizeForReel();
  },
}) : null;
if (reelShare) reelFrame.addShare(reelShare.button());
// When the reel takes the frame over from the still, on the wall clock, or null.
let reelAt = null;
// The still opens at ~0.7s into the card and takes 0.72s: this leaves it a second to be looked at.
const REEL_DELAY = 2400;
// The paper is down at 0.9s: the same second with the photo.
const PAPER_REEL_DELAY = 1900;
let reelSmall = null;           // the pixel ratio to go back to, while the canvas is the frame's size
/**
 * The canvas at the little frame's size while the reel plays in the card, and the screen's again
 * full screen and afterwards: the city is behind a blackout, and drawing three million pixels to
 * copy out four hundred thousand is heat for nothing.
 */
function sizeForReel() {
  if (filming) return;
  const small = Boolean(reel?.active() && !reelFrame.open());
  if (small) {
    reelSmall ??= renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(REEL_W, paperReel() ? PHOTO_H : REEL_H, false);
  } else if (reelSmall !== null) {
    renderer.setPixelRatio(reelSmall);
    renderer.setSize(viewport.width(), viewport.height());
    reelSmall = null;
  }
  reel?.redraw();
}
/** Give the world and the canvas back: something else wants them, or the run is being put away. */
function stopReel() {
  reelAt = null;
  if (!reel) return;
  reelFrame.close();
  reel.stop();
  sizeForReel();
}
// Where the iris closes: on a wreck, the taxi's own mesh, read every frame (Tyler, 2026-12-05:
// "make sure the circle cut is centered in the taxi mesh") — the impact point sat a car's length
// off it, and the taxi slides and spins through the replay. Through the replay that is the tape's
// pose, which is what is on screen. `endSpot` for everything else, the closing shot's subject.
let irisSpot = null;
const irisTaxiAt = new THREE.Vector3();
const irisOnTaxi = () => {
  traffic.taxiGroup.getWorldPosition(irisTaxiAt);
  return { x: irisTaxiAt.x, y: irisTaxiAt.y + 0.6, z: irisTaxiAt.z };
};
// How far past the impact, in sim seconds, the replay's last cut is photographed: far enough for
// the fireball to have bloomed over both cars, not so far that the smoke has swallowed them. Every
// frame of that cut from the impact on is taken until one lands past this, because the cut can only
// run as far past the hit as the live beat recorded — a slow device records less — and the last
// frame it has is a better print than none. The live beat's last frame, taken as the replay cuts
// in, is the fallback for a replay tapped past before it gets there.
const PHOTO_AFTER = 0.14;
let replayPhotoDone = false;

// What the two shells keep of the taxi's speed as they slide out of the impact — the drift and the
// slew in game/wreckage.js, both on util/carry.js's drag.
//
// The shells are where the momentum reads hardest, because they are the only recognisable objects
// in the wreck: a fireball is an abstraction and can be forgiven for standing still, a car cannot.
//
// The two are **not** given the same numbers, and that asymmetry is the point of doing it at all:
// the taxi hit something and loses more of its speed to it, the car it hit is shoved. Give both the
// same drift and the pair travels as a rigid unit, which is a wreck being panned across rather than
// one car hitting another.
//
// SHELL_CARRY was 0.62 while the shells faded out under their own fireballs, and **the number had
// to be more than halved when they stopped doing that**, for no change in what is on screen. A
// fading shell only ever spent the first 0.34s of the drag curve, which is `carryTravel` = 0.245 of
// its 0.588 bound; a shell that stays spends all of it, so the same fraction buys 2.4× the ground.
// At the old number a boost-speed wreck slid 6.4 units to rest and shunted the car it hit ten —
// half a block, which is a car being launched down the road rather than a crash coming to a stop.
// 0.26 puts the taxi at the 2.7 units the collapsing shell used to show and the struck car at 4.2.
const SHELL_CARRY = 0.26;
const STRUCK_SHOVE = 1.25;      // the shunted car keeps this much more than the base share
const TAXI_KEEP = 0.8;          // and the taxi this much less, for having hit something

// How hard each one is slewed off its own line, in rad/s on the same decaying curve. These are
// **not** rescaled alongside the drift, and for the same reason the drift had to be: run to the end
// of the curve they now turn the taxi 20° and the car it shunted 64°, against the 8° and 27° the
// fade used to cut them off at. That is the whole difference between a car parked askew and a car
// spun out — a wreck at rest wants to be sideways across the road it stopped on.
//
// Signed away from the impact below: a car struck on its left is turned to the right, and the taxi
// the opposite way, so the two shells open apart instead of both swinging the same way.
const SHELL_SPIN = 0.6;
const STRUCK_SPIN = 1.9;

// A police car is priced like any other car (the capture model, above). Under `?capture=classic`,
// ramming one is the wreck whatever the taxi's HP (`lethalPolice` in sim/collisions.js, #466) —
// unless `?cop=classic` as well, which was the rule before that.
// And a hit the taxi delivers stops it until the next press of Loco (BUMP_STOP in
// sim/collisions.js); `?bumpstop=classic` keeps 45% of the speed and drives on into it.
const collisions = createCollisions(traffic.cars, traffic.taxi, {
  lethalPolice: captureClassic && new URLSearchParams(window.location.search).get('cop') !== 'classic',
  bumpStop: new URLSearchParams(window.location.search).get('bumpstop') !== 'classic',
  // A hit is priced by how much of it lands *into* the other car, so a glance is cheap, and a glance
  // does not stop the taxi dead (GLANCE_* in sim/collisions.js). `?hits=classic` prices off closing
  // speed alone, with the old 12 HP floor and the old smoke lines (game/taxidamage.js).
  hitType: new URLSearchParams(window.location.search).get('hits') !== 'classic',
  // Where the ram bar can shove a car: not into a shop front, or the river (the glove's own rule).
  room: (x, z) => heightAt(x, z) < 0.8 && !overRiver(x, z),
});

// Hit points. Arming `hp` is what turns every contact but the last into a bump rather than the
// wreck — see TAXI_HP in sim/collisions.js. A retry reloads the page, so this is also the refill.
traffic.taxi.hp = TAXI_HP;
// Read by sim/collisions.js, which zeroes every hit's damage under `?god` (see GOD).
traffic.taxi.god = GOD;
const impact = tagFx(scene, () => createImpact(scene, camera));
// What the car wears for it — a crushed corner and a crooked sign, then a boot lid up and a bumper
// dragging sparks, then smoke, a sputtering sign and a list. Tiered off the HP bar's own steps; see
// game/taxidamage.js.
const taxiDamage = createTaxiDamage({
  damage: traffic.taxiDamage, group: traffic.taxiGroup, taxi: traffic.taxi, maxHp: TAXI_HP,
  sparks, dust, roadY: ROAD_Y, onHeart: () => haptic('heart'),
  // The ladder before the first hit was made to show (flash, grime and steam): see the top of
  // game/taxidamage.js.
  classic: new URLSearchParams(window.location.search).get('damage') === 'classic',
  // The paint dulling toward `taxiGrime` instead of chipping to the metal (geometry/taxiscratches.js).
  tint: new URLSearchParams(window.location.search).get('taxidamage') === 'classic',
  // The body beating red at critical health. Off under the old ladder too.
  pulse: new URLSearchParams(window.location.search).get('critpulse') !== 'classic'
    && new URLSearchParams(window.location.search).get('damage') !== 'classic',
});
// Every hit the taxi takes goes through `hit`, so the pad's rumble hangs off it here rather than
// beside each of its callers.
{
  const hit = taxiDamage.hit;
  taxiDamage.hit = (...args) => { gamepad?.rumble(0.8, 220); hit(...args); partLoss?.hit(); };
}
// ...and what the cars it hits wear: the same lids, lamps and bumper, on a pool of rigs. See
// game/cardamage.js.
const carDamageRng = makeRng(runSeed + 137);
const carDamage = createCarDamage({
  scene, traffic, sparks, roadY: ROAD_Y, rng: () => carDamageRng.next(),
});
for (const mesh of carDamage.meshes) markOccluder(mesh);
// The rear door, swung open on the kerb side while a rider hops in. See game/taxidoor.js.
const taxiDoor = createTaxiDoor({ setDoor: traffic.setTaxiDoor });

// A survivable hit: the struck car is launched or spun off its line (sim/collisions.js `bump`),
// the taxi loses most of its speed, and here is the noise — a comic starburst on the contact
// point (game/impact.js), a shake a fraction of the wreck's, sparks sprayed out along the contact
// normal and a small puff. Sized off the closing speed so a nudge and a T-bone are told apart
// without the bar.
const BUMP_SHAKE = 0.35;
const BUMP_SHAKE_PER_UNIT = 0.03;
// What the hit cost, up for a second and a half and then gone (game/hitcue.js). Off unless
// `?hitcue=chip|edge|both`.
const hitCue = shot ? null : createHitCue({
  mode: hitCueMode(new URLSearchParams(window.location.search)),
  project: projectToScreen, maxHp: TAXI_HP, lowAt: SMOKE_FRACTION, midAt: BOOT_FRACTION,
});
// The chrome wheels' power slide (shop part `tyres`, game/slidesparks.js): what the held drift has charged.
const slideSparks = createSlideSparks({ sparks, group: traffic.taxiGroup, onStep: () => haptic('charge') });
// The boxing glove (shop part `glove`, game/streetparts.js): a car about to take the taxi's nose is
// punched out of its line instead, and the taxi pays nothing. It is a bump for everything but the
// HP and the star: the bump's sound, a smaller shake, the dent on the car it lands on, a box truck's load, and a
// robo-taxi taken offline and its rider freed, as a ram does.
const KERB_TOP = 0.35;
/** Over the river and off its bridges, where a thrown car comes back off the railing. */
function overRiver(x, z) {
  const banks = riverBanks();
  if (!banks || z < banks.z0 || z > banks.z1) return false;
  return !bridgeLines().some((i) => { const s = bridgeSpan(i); return Math.abs(x - s.cx) < s.outer; });
}
const glove = createGlove({ cars: traffic.cars, taxi: traffic.taxi, fitted: () => wornParts.glove > 0,
  group: traffic.taxiGroup,
  room: (x, z) => heightAt(x, z) < 0.8 && !overRiver(x, z),
  // The pavement or the road: a bench or a bin under it is not somewhere to stand.
  ground: (x, z) => (heightAt(x, z) > 0.2 ? KERB_TOP : 0) + deckHeightAt(x, z).y });
// The roof goose (shop part `goose`, game/goose.js): after anything on the taxi's tail.
const goose = createGoose({
  taxi: traffic.taxi, fitted: () => wornParts.goose > 0, pose: traffic.poseGoose, back: ROOF_BACK,
  riders: () => fares.waitingAll().map((fare) => fares.kerbFor(fare)),
  // Cops, and a celebrity's photographers (`paparazzi`, game/paparazzi.js). `chase` alone is not enough:
  // a fire engine and a street racer drive on it too, and neither is after the taxi.
  chasers: () => traffic.cars.filter((car) => car.chase > 0 && !car.spooked && (car.police || car.paparazzi)),
  // The getaway's helicopter, while it has the taxi in its light. It is only for show, so this is too.
  flyers: () => (policeHeli?.state.mode === 'track' && (policeHeli.state.light > 0.5 || policeHeli.state.stun > 0) ? [policeHeli.flyer] : []),
});
// The squawk: the boom box's notes out of its bill, a rattle of the screen, dust off whoever it stuns.
const squawk = createSquawk(scene);
const gooseBill = { at: new THREE.Vector3(), way: new THREE.Vector3(), carry: new THREE.Vector3() };
function updateSquawk(dt) {
  const jaw = goose.loud() ? traffic.taxiPartMesh('goose')?.getObjectByName('taxi-part-goose-jaw') : null;
  if (!jaw) { squawk.update(dt); return; }
  const { taxi } = traffic;
  jaw.parent.updateWorldMatrix(true, false);
  gooseBill.way.set(1, 0, 0).transformDirection(jaw.parent.matrixWorld);
  gooseBill.at.set(0.5, -0.05, 0).applyMatrix4(jaw.parent.matrixWorld);
  gooseBill.carry.set(Math.cos(taxi.yaw) * taxi.v, 0, -Math.sin(taxi.yaw) * taxi.v);
  squawk.update(dt, gooseBill);
}
goose.listen('stun', (hit) => {
  if (hit.y === undefined) dust.burst(hit.x, hit.z, 0, 10, 0.5);
  controller.kickShake(BUMP_SHAKE);
  haptic('honk');
});
// The dog ears and the tongue (shop part `dog`, game/dog.js).
const dog = createDog({ taxi: traffic.taxi, group: traffic.taxiGroup, fitted: () => wornParts.dog > 0, pose: traffic.setDog });
const slobber = tagFx(scene, () => createSlobber({ scene }));
// The oil slick (shop part `oil`, game/oilslick.js): the player taps the item slot, the plate flips up, and
// whoever drives onto what it pours goes round. A cop that does is out of the chase, whichever one it was in.
const oilPuddles = tagFx(scene, () => createOilPuddles(scene));
rain.hideInMirror(oilPuddles.mesh);
const oil = createOilSlick({
  cars: traffic.cars, taxi: traffic.taxi, fitted: () => wornParts.oil > 0, pose: traffic.poseOil,
  // Flat road only: not a lawn, a kerb, or an arched bridge, which it would lie through.
  road: (x, z) => heightAt(x, z) < 0.05 && !onGrass(x, z) && Math.abs(deckHeightAt(x, z).y) < 0.02 && !overRiver(x, z),
  room: (x, z) => heightAt(x, z) < 0.8 && !overRiver(x, z),
  onOut: (cop) => {
    if (!patrols.some((p) => p.spunOut(cop))) robbery?.spunOut(cop);
    spotter?.lost(simClock, 1);
    // The spin itself is the better picture, with the cop in it.
    spotter?.smashed(simClock + 0.35, 'Oiled a cop', traffic.taxi.v, 1.15, { x: cop.x, z: cop.z });
  },
});
// Rubber along each tire of whatever is going round, a squeal, and dust where it stops.
const OIL_TYRES = wheelAnchors(CAR_LEN, CAR_W).map((w) => [w.x * TAXI_SCALE, w.z * TAXI_SCALE, w.front ? 0.6 : 1]);
const oilTrails = new Map();
oil.listen('fire', () => { startItem('oil'); haptic('oil'); });
oil.listen('spent', () => useItem('oil'));
oil.listen('spin', (car) => {
  oilTrails.set(car, createTyreTrail(car.isTaxi ? undefined : OIL_TYRES));
  if (car.isTaxi) { sfx?.play('skid'); controller.kickShake(BUMP_SHAKE); haptic('uturn'); } else copSquealAt(car.x, car.z);
});
oil.listen('stop', (car) => {
  oilTrails.delete(car);
  if (!car.isTaxi) dust.burst(car.x, car.z, car.yaw, 10, 0.5);
});
oil.listen('hit', (car, { x, z }, other) => {
  if (Math.hypot(x - traffic.taxi.x, z - traffic.taxi.z) < COP_SQUEAL_FAR) sfx?.play('bump', { gain: 0.4 });
  impact.fire(x, z, 8, { size: 0.5, y: ROAD_Y + 1 });
  dust.burst(x, z, 0, 8, 0.5);
  if (other && other !== traffic.taxi) carDamage.hit(other, x, z, { closing: 8 });
  carDamage.hit(car, x, z, { closing: 8 });
});
function updateOil(dt) {
  oil.update(dt);
  for (const [car, trail] of oilTrails) {
    if (car.crashed || !traffic.cars.includes(car)) oilTrails.delete(car); else trail.update(car, stampSkid);
  }
  oilPuddles.update(oil.slicks(), 0.35 + 0.65 * THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
}
// The mohawk's hair (shop part `mohawk`, game/mohawk.js).
const mohawk = createMohawk({ taxi: traffic.taxi, group: traffic.taxiGroup, fitted: () => wornParts.mohawk > 0, pose: traffic.setMohawk });
// The fez's tassel (shop part `fez`, game/fez.js).
const fez = createFez({ taxi: traffic.taxi, group: traffic.taxiGroup, fitted: () => wornParts.fez > 0, pose: traffic.setFez });
// The sombrero's balls (shop part `sombrero`, game/bobbles.js).
const bobbles = createBobbles({ taxi: traffic.taxi, group: traffic.taxiGroup, fitted: () => wornParts.sombrero > 0,
  way: () => (wornParts.eject && !wornParts.goose && !wornParts.disco ? -1 : 1), pose: traffic.setBobbles });
// The getaway's easter egg (game/spook.js): an orb in the road that sets the cops running from the taxi.
// Silent on the orb until there is a recording for it; a cop caught has the bump's own sound.
const spookOn = new URLSearchParams(window.location.search).get('spook') !== 'classic';
const spook = robbery && spookOn ? createSpook({
  scene, taxi: traffic.taxi, traffic, robbery, rng: makeRng(runSeed + 947), fxRng: makeRng(runSeed + 948), inShot,
}) : null;
for (const { mesh, kind } of spook?.emissiveMeshes ?? []) markEmissive(mesh, kind);
const SPOOK_SPARK = new THREE.Color(PALETTE.spookGlow);
const SPOOK_SMOKE = new THREE.Color(PALETTE.spookOrb);
spook?.listen('take', ({ x, z }) => {
  popLabel('Boo!');
  sparks.burst(x, ROAD_Y + 1.4, z, traffic.taxi.yaw, 26, 10, { floor: ROAD_Y, tint: SPOOK_SPARK });
  dust.burst(x, z, 0, 18, 0.8, { tint: SPOOK_SMOKE, ring: 1 });
  controller.kickShake(BUMP_SHAKE * 1.6);
  haptic('perfect');
});
spook?.listen('catch', ({ pay }) => {
  haptic('bump');
  fares.credit(pay);
  popEarning(pay);
});
// The taxi's nose coming down on one, and the cop going pop under it a moment later.
spook?.listen('shut', ({ x, z }) => {
  sfx?.play('bump', { gain: 0.8 });
  sparks.burst(x, ROAD_Y + 0.6, z, traffic.taxi.yaw, 18, 9, { floor: ROAD_Y, tint: SPOOK_SPARK });
  controller.kickShake(BUMP_SHAKE * 1.5);
  haptic('bump');
});
spook?.listen('pop', ({ x, z }) => dust.burst(x, z, traffic.taxi.yaw, 16, 0.6, { tint: SPOOK_SMOKE }));
// The disco ball (shop part `disco`, game/disco.js).
const discoBall = traffic.taxiPartMesh('disco')?.getObjectByName('taxi-part-disco-ball');
const disco = createDisco({ scene, taxi: traffic.taxi, fitted: () => wornParts.disco > 0, setSpin: traffic.spinDisco,
  back: -(DISCO.x - Math.sin(DISCO.tilt) * DISCO.up) * TAXI_SCALE,
  ballAt: (out) => discoBall?.getWorldPosition(out), sun: sun.position,
  // Night off the sun's own power, as the helicopter's searchlight reads it; a storm by the headlights.
  dark: () => Math.max(1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6), taxiNow ? runningLightsAt(traffic.taxi.x, traffic.taxi.z) : runningLevel) });
// The fake siren (shop item `siren`, game/fakesiren.js): goes off on a tap of the item slot, once.
const sirenDrop = createSirenDrop(scene);
const fakeSiren = createFakeSiren({ taxi: traffic.taxi, fitted: () => wornParts.siren > 0,
  rig: traffic.taxiPartMesh('siren'), setLamp: traffic.setBeacon, setWash: traffic.setTaxiWash,
  onStart: () => haptic('siren'),
  onRun: (left) => startItem('siren', left),
  onSpent: () => {
    sirenDrop.drop(traffic.taxiPartMesh('siren'), traffic.taxi);
    useItem('siren');
  } });
markEmissive(traffic.beaconLamp, 'siren');
// The paint exhaust (shop part `paint`, game/painttrail.js). Its own stream off the run seed: which color a run
// opens on is the situation.
const paintTrail = createPaintTrail(scene, makeRng(runSeed + 877));
paintTrail.onInk(traffic.setInk);
function layPaint(dt) {
  const { taxi } = traffic;
  const { x, z } = taxi;
  paintTrail.update(dt, taxi, {
    on: wornParts.paint > 0 && !taxi.crashed && !taxi.staged, up: airborneHeight(taxi),
    floor: (heightAt(x, z) > 0.2 ? KERB_TOP : 0) + deckHeightAt(x, z).y, shift: waves.state.wave,
    // The shift's own black wipes it (`tick`). A run that ends on the way there keeps its paint for the wreck.
    held: Boolean(shiftDone?.isUp()) || fares.state.gameOver,
  });
}
// Somebody lands in the seat: a small thump. No sound until there is a recording of one.
ejector.listen('sit', ({ x, y, z }) => {
  dust.burst(x, z, 0, 5, 0.3, { y: y - 0.3 });
  controller.kickShake(BUMP_SHAKE * 0.5);
  haptic('fit');
});
// It fires: a ring of smoke and sparks round the bang, a kick, smoke under them, and dust where they go in.
ejector.listen('launch', ({ x, y, z }) => {
  dust.burst(x, z, 0, 22, 0.95, { y, ring: 0.8, linger: 1.1 });
  sparks.burst(x, y + 0.2, z, traffic.taxi.yaw + Math.PI, 14, 8, { floor: ROAD_Y });
  controller.kickShake(BUMP_SHAKE * 1.5);
  haptic('eject');
});
ejector.listen('puff', ({ x, y, z }) => dust.burst(x, z, 0, 1, 0.22, { y: y - 0.4, linger: 0.7 }));
ejector.listen('land', ({ x, y, z }, building) => dust.burst(x, z, 0, building ? 16 : 8, building ? 0.7 : 0.4, { y }));
// A rider landing on the magnet: a small thump. No sound until there is a recording of one.
magnet.onSnap(({ x, y, z }) => {
  sparks.burst(x, y, z, traffic.taxi.yaw + Math.PI, 10, 6, { floor: ROAD_Y, tint: MAGNET_SPARK });
  controller.kickShake(BUMP_SHAKE * 0.7);
  haptic('magnet');
});
glove.onPunch(({ other, x, z, closing, nx, nz }) => {
  sfx?.play('bump', { gain: Math.min(1, 0.45 + closing * 0.03) });
  // The bump's comic star, small enough that the glove is still the thing you see, on the knuckles.
  impact.fire(x, z, closing, { size: 0.62, y: ROAD_Y + 1.25 });
  const across = Math.atan2(-nz, nx);
  sparks.burst(x, ROAD_Y + 0.6, z, across, 10, 8);
  dust.burst(other.x, other.z, across, 8, 0.5);
  controller.kickShake((BUMP_SHAKE + closing * BUMP_SHAKE_PER_UNIT) * 0.6);
  haptic('punch');
  carDamage.hit(other, x, z, { closing });
  if (other.robo && shareOn()) robotaxis.disable(other);
  if (other.isTruck && !other.flatbed) boxSpill.hit(other, closing, nx, nz);
});
// What becomes of it after that (game/tumble.js): a thump for each corner it lands on, sparks and grit as
// it skids, and a smaller star for each car it bowls over.
glove.listen('land', (car, speed) => {
  const hard = Math.min(1, speed / 12);
  dust.burst(car.x, car.z, 0, Math.round(5 + 8 * hard), 0.3 + 0.35 * hard);
  controller.kickShake(BUMP_SHAKE * 0.5 * hard);
});
glove.listen('scrape', (car, v) => {
  const way = Math.atan2(-v.z, v.x);
  sparks.burst(car.x, ROAD_Y + 0.15, car.z, way, 2, Math.hypot(v.x, v.z) * 0.5);
  dust.burst(car.x, car.z, way, 1, 0.3);
});
glove.listen('wall', (car, speed, { x, z }) => {
  dust.burst(x, z, 0, 8, 0.4, { y: ROAD_Y + 0.8 });
  sfx?.play('bump', { gain: Math.min(0.6, speed * 0.05) });
});
glove.listen('bowl', (other, speed, { x, z, nx, nz }) => {
  sfx?.play('bump', { gain: Math.min(0.8, 0.3 + speed * 0.03) });
  impact.fire(x, z, speed, { size: 0.45, y: ROAD_Y + 1.1 });
  sparks.burst(x, ROAD_Y + 0.6, z, Math.atan2(-nz, nx), 6, 6);
  carDamage.hit(other, x, z, { closing: speed });
  if (other.isTruck && !other.flatbed) boxSpill.hit(other, speed, nx, nz);
});
collisions.onBump(({ x, z, closing, nx, nz, speed, rearEnd, other, taxiStruck, damage, hp, taxi,
  stalled }) => {
  spotter?.bumped(simClock, {
    v: speed, stalled: stalled || rearEnd,
    slant: Math.abs(Math.cos(traffic.taxi.yaw) * nx - Math.sin(traffic.taxi.yaw) * nz),
  });
  hitCue?.hit({ damage, hp, taxi });
  // Stalled by it: the pill comes up under the thumb, with no momentum tail (`boost.cut`).
  if (stalled) boost.cut();
  const yaw = traffic.taxi.yaw;
  // Ramming the patrol car on the pill is a bump like any other, not a bust — game/patrol.js
  // `rammed`. The collision pass runs before the patrol's, so this lands the same frame. Under the
  // capture model the cop ramming a boosting taxi is the same hit, already charged here, so the
  // patrol is told either way — or it would charge the same contact a second time as its own ram.
  if (other.police && (taxiStruck || !captureClassic)) patrol.rammed(other);
  // Ramming a robo-taxi takes it offline (game/robotaxi.js DOWN_SECONDS) and frees its rider.
  if (other.robo && shareOn()) {
    const { spilled } = robotaxis.state;
    robotaxis.disable(other);
    if (robotaxis.state.spilled > spilled) spotter?.smashed(simClock, 'Rider knocked loose', speed, 0.9);
  }
  // Every bump costs HP. In tap-a-rider mode any HP lost empties the combo meter
  // (game/combometer.js), and when it was showing a streak the hand is told it has gone as the
  // meter falls. In Joystick mode a hit leaves the meter alone (Tyler, 2026-12-18: "let's not reset
  // em when hitting stuff in joystick mode"): steering by hand, the player is the one threading the
  // traffic, and every scrape cost the whole streak. `?combohits=classic` puts the reset back.
  if ((!steerOn || comboHitsClassic) && combo.damage()) {
    comboTag.lost = true;
    haptic('perfect-lost');
  } else haptic('bump');
  controller.kickShake(BUMP_SHAKE + closing * BUMP_SHAKE_PER_UNIT);
  // The designer's bump — light hits against other cars, a recording of its own since Block 1 —
  // scaled by the same closing speed the shake is. 0.3 at a nudge, full at a T-bone at the Loco top.
  sfx?.play('bump', { gain: Math.min(1, 0.3 + closing * 0.04) });
  // At the point of contact (`cx/cz` off the deepest pair of circles in sim/collisions.js), not
  // the midpoint of the two cars' centres — on a T-bone that midpoint sits inside the struck car,
  // a unit and a half from the door the sparks should be coming off.
  impact.fire(x, z, closing);
  // Two sprays fanning out either side of the contact normal, so the sparks come off the seam
  // sideways rather than trailing behind the taxi like a landing's.
  const normalYaw = Math.atan2(-nz, nx);
  const count = 8 + Math.round(closing * 0.5);
  sparks.burst(x, ROAD_Y + 0.6, z, normalYaw + Math.PI / 2, count, speed * 0.5);
  sparks.burst(x, ROAD_Y + 0.6, z, normalYaw - Math.PI / 2, count, speed * 0.5);
  dust.burst(x, z, yaw, 8, 0.5, { tint: PALETTE.wreckSmoke, linger: 0.7 });
  taxiDamage.hit(x, z, { rearEnd });
  carDamage.hit(other, x, z, { closing });
  // Only when the taxi did the hitting: a truck that runs into the taxi has nothing to throw out.
  // The flatbed has no doors: its crates are bucked up off the open deck instead, as many as the
  // same closing speed would pour out of a box truck (`boxesFor`).
  if (taxiStruck) {
    if (other.flatbed) boxSpill.fling(other, flatbed.knockOff(other, boxesFor(closing)), { closing, nx, nz });
    else boxSpill.hit(other, closing, nx, nz);
  }
});

// Crushin' It: Big Air coming down on a car (sim/collisions.js `crush`). The car underneath is
// wrecked and the taxi is not — no HP, no speed, no knock — so it is the wreck's bang on one car
// rather than two: the same `blast.fire` and smoke collar `onImpact` throws for the struck car, so
// a rework of the wreck fire (game/blast.js) reaches this too. Its shell is not left lying in the
// road the way a run-ending wreck's is (game/wreckage.js): the run goes on, traffic would drive
// through it, and so does the taxi. It is consumed under its own fireball instead (game/vanish.js,
// which the passing lab uses for the same reason) and dropped once it has gone.
//
// Landed before the touchdown, the combo waits for it so the labels read "Big Air", then
// "Crushin' It".
//
// The splash (`CRUSH_SPLASH` in sim/collisions.js): every car near the one landed on goes up after
// it, nearest first, one pop every CRUSH_POP_GAP, so it reads as a chain running out from the
// landing rather than one bigger bang. Each pop is the crush's own bang, its shell thrown *away
// from* the car the taxi landed on and spun, and each one shakes harder than the last, up to the
// wreck's 2.4 — the run-ending crash is the one thing it must not outdo. "Pile-Up" lands after the
// last pop, a half per car (game/combometer.js). The pops run on sim time (`updateCrushShells`), so
// they hold under pause and stretch with the crash slow-mo like the rest of the debris.
setCrush(new URLSearchParams(window.location.search).get('crush'));
setCrushSplash(new URLSearchParams(window.location.search).get('crushsplash'));
const CRUSH_POP_FIRST = 0.14;  // s after the crush; a beat for its fireball to open first
const CRUSH_POP_GAP = 0.12;    // s between pops — long enough that three read as three
const CRUSH_POP_THROW = 7;     // u/s outward on the carry curve, on top of the taxi's momentum
const CRUSH_POP_SPIN = 3;      // rad/s
let crushOwed = false;
let pileupOwed = 0;
const crushVanish = createVanish();
const crushShells = [];
const crushPops = [];
// The beat it all plays in (game/crushslowmo.js). `?crushslowmo=classic` runs it at full speed.
const crushSlowMo = createCrushSlowMo({
  enabled: new URLSearchParams(window.location.search).get('crushslowmo') !== 'classic',
});
function crushBang(car, speed, yaw, { driftX, driftZ, spin = 0, shake, gain = 0.8, rate = 1 }) {
  const paint = car.police ? PALETTE.policeBody : PALETTE.carBody[car.colorIndex];
  blast.fire(car.x, car.z, paint, yaw, speed * STRUCK_SHOVE);
  if (blast.wantsCollar()) dust.wreckSmoke(car.x, car.z, yaw, speed);
  struckGlass.fire({ x: car.x, z: car.z, yaw, scale: 0.6, ahead: 0, drop: 0.15 });
  // A box truck in the blast throws out its load like a wrecked one does.
  if (car.isTruck) boxSpill.wreck(car, speed);
  if (car.flatbed) boxSpill.fling(car, flatbed.knockOff(car, Infinity), { closing: speed, wreck: true });
  controller.kickShake(shake);
  sfx?.play('crash', { gain, rate });
  haptic('crush');
  const shell = traffic.wreckShell(car);
  crushShells.push(shell);
  crushVanish.take(shell, { driftX, driftZ, spin });
}
function crushLanding({ speed, other, airborne, splash }) {
  smashed('car');
  if (airborne) crushOwed = true;
  else if (!fares.state.gameOver) landCombo('crush');
  crushSlowMo.start(performance.now());
  spotter?.crushed(simClock, 1 + splash.length);
  const yaw = traffic.taxi.yaw;
  const carry = carrySpeed(speed);
  const fx = Math.cos(yaw) * carry * SHELL_CARRY * STRUCK_SHOVE;
  const fz = -Math.sin(yaw) * carry * SHELL_CARRY * STRUCK_SHOVE;
  crushBang(other, speed, yaw, { driftX: fx, driftZ: fz, shake: splash.length ? 2 : 1.8 });
  splash.forEach(({ car, dist }, k) => {
    // Straight out from the car underneath, plus half the taxi's own carry: the blast throws them
    // clear, and the chain still leans the way the taxi was going.
    const ux = dist > 1e-3 ? (car.x - other.x) / dist : Math.cos(yaw);
    const uz = dist > 1e-3 ? (car.z - other.z) / dist : -Math.sin(yaw);
    const side = Math.sign(Math.cos(yaw) * uz + Math.sin(yaw) * ux) || 1;
    crushPops.push({
      car,
      at: CRUSH_POP_FIRST + k * CRUSH_POP_GAP,
      last: k === splash.length - 1,
      count: splash.length,
      speed,
      yaw,
      opts: {
        driftX: ux * CRUSH_POP_THROW + fx * 0.5,
        driftZ: uz * CRUSH_POP_THROW + fz * 0.5,
        spin: side * CRUSH_POP_SPIN,
        shake: Math.min(2.4, 2.1 + 0.15 * k),
        gain: 0.7,
        // Each one a touch lower than the last, so the chain sounds like it is getting bigger.
        rate: Math.max(0.75, 1.05 - 0.08 * k),
      },
    });
  });
}
collisions.onCrush(crushLanding);
// The monster wheels driving over a car (shop part `monster`, game/rollover.js). No fireball: it goes flat,
// lies there, and pops back up on the spot (Tyler, 2026-12-27). The crash's crunch, short of a wreck's.
const rollover = createRollover({
  taxi: traffic.taxi,
  revive: (car) => (car.police || car.guest || !traffic.cars.includes(car) ? true : traffic.reviveCar(car)),
  room: traffic.flatHasRoom,
  onPop: (car) => {
    dust.burst(car.x, car.z, car.yaw, 18, 0.6, { ring: 1, linger: 0.5 });
    sfx?.play('land', { gain: 0.4, rate: 1.6 });
  },
  onUp: (car, shell) => {
    scene.remove(shell);
    shell.traverse((node) => node.material?.dispose?.());
    traffic.unflatten(car);
  },
  onGone: (car, shell) => {
    car.flat = false;
    dust.burst(shell.position.x, shell.position.z, car.yaw, 10, 0.6);
    crushVanish.take(shell);
    crushShells.push(shell);
  },
  onLand: () => {
    const { x, z, yaw } = traffic.taxi;
    dust.burst(x, z, yaw + Math.PI, 10, 0.55);
    controller.kickShake(BUMP_SHAKE * 1.3);
    haptic('land');
  },
});
collisions.onRoll(({ x, z, speed, other }) => {
  other.flat = true;
  if (other.robo) robotaxis.disable(other, 0);   // no longer than it is flat
  rollover.flatten(other, traffic.wreckShell(other));
  struckGlass.fire({ x: other.x, z: other.z, yaw: traffic.taxi.yaw, scale: 0.7, ahead: 0, drop: 0.15 });
  sparks.burst(x, ROAD_Y + 0.4, z, traffic.taxi.yaw + Math.PI / 2, 9, 6);
  sparks.burst(x, ROAD_Y + 0.4, z, traffic.taxi.yaw - Math.PI / 2, 9, 6);
  dust.burst(other.x, other.z, traffic.taxi.yaw, 6, 0.4, { linger: 0.5 });
  controller.kickShake(BUMP_SHAKE * 2);
  sfx?.play('crash', { gain: 0.4, rate: 1.25 });
  haptic('crush');
  if (!fares.state.gameOver) landCombo('flat');
  smashed('car');
});
function landPileup(count) {
  if (crushOwed) { pileupOwed = count; return; }
  if (!fares.state.gameOver) landCombo('pileup', count);
}
function updateCrushShells(dt) {
  for (let k = crushPops.length - 1; k >= 0; k--) {
    const pop = crushPops[k];
    pop.at -= dt;
    if (pop.at > 0) continue;
    crushPops.splice(k, 1);
    crushBang(pop.car, pop.speed, pop.yaw, pop.opts);
    if (pop.last) landPileup(pop.count);
  }
  if (!crushShells.length) return;
  crushVanish.update(dt);
  for (let k = crushShells.length - 1; k >= 0; k--) {
    const shell = crushShells[k];
    if (shell.visible) continue;
    scene.remove(shell);
    shell.traverse((node) => node.material?.dispose?.());
    crushShells.splice(k, 1);
  }
}

// The extra life (shop part `life`, game/extralife.js): the wreck, with a new taxi on the way instead of the end of
// the run. Everything that watches `taxi.crashed` lets go of the car for the two seconds in between, as it
// would for good, and the fare clocks are held: the player has nothing to drive.
const LIFE_ZOOM = 32;             // wider than the wreck's own 26: there is a ghost to follow up out of it
const LIFE_SLOW = 1500;           // ms of the crash's slow motion, of its SLOW_MO_DURATION
const whiteSign = [];
traffic.taxiGroup.getObjectByName('roofSign')?.traverse((o) => {
  if (o.isMesh && o.material.emissive && !traffic.emissiveMeshes.includes(o)) whiteSign.push(o);
});
extraLife = createExtraLife({
  scene, group: traffic.taxiGroup, halo: traffic.taxiPartMesh('life'),
  // Three of the pick flourish's lifts is white. The roof sign has a paint of its own.
  setWhite: (u) => {
    traffic.setTaxiHighlight(u * 3);
    for (const part of whiteSign) part.material.emissive.setScalar(u);
  },
  onRespawn: newTaxi,
});
extraLife.rest();
markEmissive(extraLife.soul, 'soul');
/** The taxi has just been wrecked (`crashed` is set) at (x, z). True if it had a life in hand, and the ghost is on its way. */
function spendLife({ x, z, speed, side = 1 }) {
  if (!(wornParts.life > 0) || fares.state.gameOver) return false;
  const { taxi } = traffic;
  // Before the wreck crumples it.
  extraLife.start();
  useItem('life');
  taxiDamage.scuff(x, z);
  // Left where it was hit, with a turn on it and no slide: the new one appears on the same spot.
  wreckage.take(traffic.wreckShell(taxi), { spin: -side * SHELL_SPIN, lean: -side });
  endSpot = { x: taxi.x, z: taxi.z };
  raceZoomHome ??= controller.state.zoom;
  endZoom = LIFE_ZOOM;
  slowMoUntil = performance.now() + LIFE_SLOW;
  slowMoMin = SLOW_MO_MIN;
  boost.release();
  holdFareClocks();
  return true;
}
/** Another taxi where that one was: whole, stopped, and pointing the same way. */
function newTaxi() {
  const { taxi } = traffic;
  wreckage.release(traffic.taxiGroup);
  Object.assign(taxi, {
    crashed: false, boost: false, boostEasing: false, braking: false, stalled: false, stun: 0, knock: null, v: 0, hp: TAXI_HP,
    jolt: 0, joltRoll: 0, joltPitch: 0, untouchable: true,
  });
  partLoss?.reset();
  taxiDamage.reset();
  hitCue?.clear();
  wearParts();
  // The wreck put its roof sign out.
  traffic.setTaxiOccupied(Boolean(fares.carrying()), { instant: true });
  endSpot = null;
  endZoom = WRECK_ZOOM;
  holdFareClocks();
  dust.burst(taxi.x, taxi.z, taxi.yaw, 18, 0.7, { ring: 1, linger: 0.8 });
  controller.kickShake(0.5);
  sfx?.play('land', { gain: 0.6 });
  haptic('perfect');
}

collisions.onImpact(({ x, z, speed, closing, other }) => {
  // A wrecked box truck throws out whatever was still aboard.
  boxSpill.wreck(other, closing);
  if (other.flatbed) boxSpill.fling(other, flatbed.knockOff(other, Infinity), { closing, wreck: true });
  // One detonation per car — a shockwave ring on the tarmac, a fireball and a scatter of shards,
  // all of it inside game/blast.js. It used to be four effects stacked at each point plus a third
  // wave on a setTimeout, tuned as a simulation; the beat reads better as one graphic bang per
  // car, and the two of them a couple of units apart already give it the spread the follow-up
  // flare was there to fake.
  // The taxi's heading goes with it, and both cars get the taxi's: it is what throws the wreckage
  // downfield, and it is what the tyres roll away along. So does the speed it arrived at, which is
  // what carries the whole burst along that heading instead of detonating it on the spot — a wreck
  // that blooms out of a stationary origin reads as a car stopping and *then* exploding. See
  // `blast.fire` and util/carry.js.
  const yaw = traffic.taxi.yaw;
  blast.fire(x, z, PALETTE.taxiBody, yaw, speed);
  controller.kickShake(2.4);
  haptic('wreck');
  sfx?.play('crash');
  sfx?.locoOff();

  // The car that was hit detonates at its own centre rather than at the shared impact point. The
  // two are only a couple of units apart, but that is enough to spread the blast across both
  // bodies instead of stacking it on the seam between them — and its shards fly in its own paint,
  // so what comes apart is visibly two cars.
  //
  // It used to spin out, snap back onto a lane and drive away. A boosting taxi arrives at ~19 u/s
  // and the survivor shrugging that off made the player's own wreck look like a rule rather than
  // a crash.
  // In the paint it was actually wearing: a cop is an ordinary car under `policeBody`, and its own
  // `colorIndex` draw is whatever hatchback it would otherwise have been.
  const struckPaint = other.police ? PALETTE.policeBody : PALETTE.carBody[other.colorIndex];
  blast.fire(other.x, other.z, struckPaint, yaw, speed * STRUCK_SHOVE);

  // And a collar of smoke around the pair — the same lit, faceted puffs a barricade throws, tinted
  // grey and opened out into a ring (see `dust.wreckSmoke`). The fireball is unlit flat colour, so
  // on its own it is a bright silhouette that appears and is gone; the dust is Lambert and picks up
  // the sun, which is exactly the contrast that makes the fire read as the hot middle of something
  // bigger. One call for both cars, at the point between them: two collars would have packed grey
  // into the seam where the two fireballs meet, which is the middle of the blast.
  // Not under the default `burn` style, whose own smoke column does this job — see `wantsCollar`.
  if (blast.wantsCollar()) dust.wreckSmoke((x + other.x) / 2, (z + other.z) / 2, yaw, speed);

  // And both cars are left lying there. `wreckShell` takes each one off the road for good and hands
  // its bodywork over as a standalone group; game/wreckage.js slides it out of the impact, crumples
  // it, scorches it and never touches it again. It used to shrink and fade into the fireball
  // instead (game/vanish.js, which the passing lab still uses) — the note at the top of
  // wreckage.js is why that stopped: the run-end hold is 2.6 seconds and the fire is out after
  // one, so the question a crash exists to answer had nothing left on screen to answer it.
  //
  // They slide while still *moving*, along the taxi's heading and at their own share of its
  // speed — saturated here, because these two calls are the only place the speed is done
  // arithmetic with by hand; `blast.fire` and `dust.wreckSmoke` both clamp what they are handed.
  const carry = carrySpeed(speed);
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);

  // Which way each shell is slewed comes off which side of the taxi's line the car it hit was
  // sitting on: the cross product of the heading with the offset between the two centres. A car
  // clipped on its left is turned to the right and the taxi recoils the other way, so the pair
  // opens apart — a glance rather than two objects deleted in formation. Cars meeting dead centre
  // give a cross near zero, and `|| 1` picks a side rather than leaving both shells unturned.
  const struckSide = Math.sign(fx * (other.z - traffic.taxi.z) - fz * (other.x - traffic.taxi.x)) || 1;
  if (spendLife({ x, z, speed, side: struckSide })) {
    // Consumed in its own fireball, as a crushed car is (`crushBang`): the run goes on, and through it.
    struckGlass.fire({ x: other.x, z: other.z, yaw, scale: 0.6, ahead: 0, drop: 0.15 });
    const shell = traffic.wreckShell(other);
    crushShells.push(shell);
    crushVanish.take(shell, { driftX: fx * carry * SHELL_CARRY * STRUCK_SHOVE, driftZ: fz * carry * SHELL_CARRY * STRUCK_SHOVE, spin: struckSide * STRUCK_SPIN });
    return;
  }
  // The last hit's chips, before the wreck takes the shell's colours to scorch from.
  taxiDamage.scuff(x, z);
  const taxiShell = traffic.wreckShell(traffic.taxi);
  wreckage.take(taxiShell, {
    driftX: fx * carry * SHELL_CARRY * TAXI_KEEP,
    driftZ: fz * carry * SHELL_CARRY * TAXI_KEEP,
    spin: -struckSide * SHELL_SPIN,
    // The settle leans the same way the slew turns it, so the two wrecks tip apart as well as
    // opening apart — the pair reads as one impact from either side of it.
    lean: -struckSide,
  });
  // A hard enough hit throws the driver out through the windscreen, away from the struck car's
  // side so they do not land in its fireball. Off the closing speed rather than the taxi's own, so
  // a T-bone or a head-on does it and rear-ending traffic going the same way does not.
  if (closing >= EJECT_CLOSING) {
    ejection.fire({ x: traffic.taxi.x, z: traffic.taxi.z, yaw, closing, side: struckSide });
    windshield.fire({ x: traffic.taxi.x, z: traffic.taxi.z, yaw, scale: ejection.throwScale() });
    traffic.taxiDamage.breakScreen();
    keepWreck(closing);
  }
  // Its glass, out of the side the taxi came into: from its own centre (so `ahead` 0), a little
  // lower than the taxi's screen because its cabin is lower, and carried shorter —
  // shoved rather than thrown. Shards that reach a pavement stay there; nothing walks this track
  // the way ejection.js walks the driver's, because a 0.3-unit plate on a kerb reads as glass.
  struckGlass.fire({ x: other.x, z: other.z, yaw, scale: 0.6, ahead: 0, drop: 0.15 });
  const struckShell = traffic.wreckShell(other);
  wreckage.take(struckShell, {
    // A copy made on this frame: before it, the car was an instance the replay draws instead.
    hideBefore: true,
    driftX: fx * carry * SHELL_CARRY * STRUCK_SHOVE,
    driftZ: fz * carry * SHELL_CARRY * STRUCK_SHOVE,
    spin: struckSide * STRUCK_SPIN,
    lean: struckSide,
    // A truck is 5.6 long against a car's 3.4, which is 6cm more sagitta under the settle pitch —
    // enough to bury a wheel. See the `lift` in game/wreckage.js.
    ...(other.isTruck ? { len: TRUCK_LEN, width: TRUCK_W } : {}),
  });
  // And both keep burning through the hold — flames on the shells, a smoke column, the firelight
  // on the road (`blast.burn`; a no-op under the older `?wreck=` styles). Off the shells rather than
  // the impact point because the shells slide, and fire left behind on the tarmac reads as a spill.
  blast.burn(taxiShell);
  blast.burn(struckShell, { scale: 0.85 });

  // Framed on the middle of the whole picture when the driver was thrown: the throw runs ~16 units,
  // past the edge of a portrait phone at wreck zoom if the shot stays on the wreck. Halfway puts
  // the wreck and the landing each ~8 from the centre.
  const landing = ejection.active() ? ejection.landing() : null;
  endSpot = landing ? { x: (x + landing.x) / 2, z: (z + landing.z) / 2 } : { x, z };
  irisSpot = irisOnTaxi;
  endZoom = WRECK_ZOOM;
  if (replay) {
    replay.arm({ t0: simClock, x, z, yaw });
    tapeImpact = true;
    replayAt = performance.now() + REPLAY_LEAD;
    // Held until the replay hands back, which sets it — see the replay block in `frame()`.
    crashBannerAt = Infinity;
  } else {
    crashBannerAt = performance.now() + CRASH_BANNER_DELAY;
  }
  slowMoUntil = performance.now() + SLOW_MO_DURATION;
  slowMoMin = SLOW_MO_MIN;
  boost.release();
  fares.crash();
});

/**
 * The patrol car has caught you — reuses the wreck cinematic (zoom, slow-mo, delayed banner) so the
 * beat is the same as a collision. The catch is a ram, played as a bump (`ram`, from game/patrol.js:
 * starburst, bump sound, sparks, a dent, the taxi knocked along the hit) rather than the wreck's
 * blast — the taxi survives it and stays in shot. It used to be a bare touch and a freeze, which
 * read as the cop nudging your bumper. The taxi is flagged crashed so it drops out of the sim for
 * the pull-in, and the fare system's title/reason drive the "Busted!" banner.
 *
 * Called by game/patrol.js, the moment a chasing cop touches the taxi (TOUCH_SLACK). It used to
 * fire the moment the taxi boosted within a block of the cruiser, and then send the cruiser after a
 * taxi that was already frozen; the chase is now the part the player gets to play.
 */
// --- The graveyard wall comes down ---------------------------------------------------------------
//
// Tyler, 2026-12-22: "make the graveyard wall destructible. Let the taxi smash through it breaking
// chunks of it, and causing some damage to the taxi". Free driving finds the hit (`breakables` in
// game/freedrive.js: `smashV` straight in, and the car goes on with `smashKeep` of its speed); this
// knocks the lengths out (`wall.smash`, city/graveyard.js), throws the rubble (game/wallbreak.js),
// takes down any graffiti that was on them, and charges the taxi.
//
// Priced as a car hit is, off the speed straight into it (`impactDamage`, sim/collisions.js), at
// `WALL_HIT_SHARE` of it: a wall that gives way is a softer stop than a car that does not. At the
// gas's top (16) that is 6 HP, on Loco (24) 8 (was half a car hit, 15 and 21, until Tyler,
// 2026-12-22: "tune down the damage the cemetery wall causes"). And it stacks like any other hit, so a taxi
// already smoking can wreck on it (Tyler, 2026-10-06: "I want to preserve the big hits going fast
// wreck the taxi"). The hole stays for the run; Play again rebuilds it.
const WALL_HIT_SHARE = 0.2;
const graveWall = graveyard?.wall ?? null;
const wallRubble = graveWall ? createWallBreak({ stone: paletteColor('graveWall'), cap: paletteColor('graveWallCap') }) : null;
if (wallRubble) scene.add(wallRubble.group);
// Where a block of rubble comes to rest: the road, or the kerb's height anywhere off it.
const rubbleGround = (x, z) => (freeDrive?.collider.onRoad(x, z) ? ROAD_Y : KERB_H + 0.01);
// ...and without a stick there is no collider, so the hydrants ask the blocks themselves.
const hydrantGround = (x, z) => bankFloor(x, z) ?? (onBlock(x, z) ? KERB_H + 0.01 : ROAD_Y);
/** Water at (x, z): the river past its bank, or a park's pond. */
const inWater = (x, z) => (bankFloor(x, z) ?? 1) < 0 || overRiver(x, z) || Boolean(props.pond && pondDist(props.pond, x, z) < 0);
/** The ground under what flies off a prop put down by hand: it goes under in water, as the riverwalk's do. */
function propFloor(x, z) {
  if (inWater(x, z)) return Math.min(bankFloor(x, z) ?? 0, 0) - 0.6;
  return freeDrive ? rubbleGround(x, z) : hydrantGround(x, z);
}
const propOnRoad = (x, z) => (freeDrive ? freeDrive.collider.onRoad(x, z) : !onBlock(x, z));
/** What is in the way of putting something down at (x, z), for Edit mode, or null (game/propplace.js). */
function propBlocked(x, z) {
  if (inWater(x, z)) return 'water';
  if (propOnRoad(x, z)) return 'road';
  if (fieldHeight(freeSolid, x, z) > FREE_SOLID_H) return 'wall';
  return null;
}

// The headstones, the statue and the two gates go over under the car like a post box — dust, stone, a thump, and
// nothing off its speed or its HP (Tyler, 2026-12-22). Off the drawn taxi's box, streetprops' own
// (`TAXI_HALF_LEN`/`TAXI_HALF_W` there), and only moving: a car parked against a stone leaves it.
const graveMarkers = graveyard?.markers ?? null;
const MARKER_SMASH_V = 1;
function knockGraveMarkers() {
  const taxi = traffic.taxi;
  if (!graveMarkers || !freeDrive?.active() || taxi.crashed || taxi.staged) return;
  const v = Math.abs(taxi.v ?? 0);
  if (v < MARKER_SMASH_V) return;
  const fx = Math.cos(taxi.yaw);
  const fz = -Math.sin(taxi.yaw);
  const down = graveMarkers.knock({ x: taxi.x, z: taxi.z, fx, fz, halfLen: 2.0, halfW: 1.0 });
  for (const s of down) {
    smashed(s.kind);
    // The statue and the gates are the big ones: more stone, more dust, a heavier thump.
    const statue = s.kind === 'statue' || s.kind === 'gate';
    const colour = s.kind === 'statue' ? 'statueStone' : s.kind === 'gate' ? 'graveWall' : 'graveStone';
    wallRubble.shatter(s.x, s.z, {
      dx: fx, dz: fz, v, foot: s.floor, h: s.height, w: Math.min(s.r * 2, 1.6),
      colour: paletteColor(colour), count: statue ? 6 : 3,
    });
    if (BIG_HITS) dust.burst(s.x, s.z, taxi.yaw, Math.round((statue ? 28 : 16) * hitForce(v)), statue ? 1 : 0.7);
    else dust.burst(s.x, s.z, taxi.yaw, statue ? 16 : 9, statue ? 0.8 : 0.55);
    haptic('smash');
    controller.kickShake(statue ? 0.9 : 0.5);
    sfx?.play('crash', { gain: statue ? 0.45 : 0.3, rate: statue ? 0.9 : 1.2 });
  }
}

// Through a wooden fence (game/fencesmash.js): the post box's terms, nothing off the car. It fires again
// as a car working its way along one takes more boards, so the thump scales and only the first pays.
fences.onSmash(({ first, boards, dx, dz, v, x, z }) => {
  if (first && !fares.state.gameOver) landCombo('fence');
  if (!boards) return;
  smashed('fence', SMASH_RUN);
  const k = Math.min(1, boards / 4);
  if (BIG_HITS) dust.burst(x + dx * 1.6, z + dz * 1.6, Math.atan2(-dz, dx), Math.round((8 + 14 * k) * hitForce(v)), 0.7);
  else dust.burst(x + dx * 1.6, z + dz * 1.6, Math.atan2(-dz, dx), Math.round(4 + 6 * k), 0.5);
  haptic('smash');
  controller.kickShake(0.3 + 0.5 * k + Math.min(v, 20) * 0.01);
  sfx?.play('crash', { gain: 0.2 + 0.2 * k, rate: 1.45 });
});

// A fire hydrant (game/hydrants.js): the post box's terms again, and everybody near it runs from the water.
const HYDRANT_SCARE = 4.5;
hydrants.onSmash(({ x, z, v }) => {
  if (!fares.state.gameOver) landCombo('hydrant');
  smashed('hydrant');
  neighbors?.startle(x, z, HYDRANT_SCARE);
  if (BIG_HITS) dust.burst(x, z, traffic.taxi.yaw, Math.round(14 * hitForce(v)), 0.6);
  haptic('hydrant');
  controller.kickShake(0.7 + Math.min(v, 20) * 0.015);
  // The crash, pitched up to a casting going. The water has no sound: there is no recording of one yet.
  sfx?.play('crash', { gain: 0.42, rate: 1.3 });
});

function smashGraveWall({ chunk, x, z, dx, dz, into, r }) {
  const taxi = traffic.taxi;
  if (!graveWall || taxi.crashed) return {};
  const pieces = graveWall.smash(chunk, { x, z, dx, dz, r });
  smashed('wall', SMASH_RUN);
  const v = Math.abs(taxi.v);
  wallRubble.smash(pieces, { dx, dz, v, ...GRAVE_WALL });
  // A piece painted over a length that went comes down with it.
  for (const site of graffiti?.userData.sites ?? []) {
    if (site.kind !== 'grave' || site.gone) continue;
    const hit = pieces.some((c) => Math.abs((c.cx - site.x) * site.nx + (c.cz - site.z) * site.nz) < 0.6
      && Math.abs((c.cx - site.x) * site.tx + (c.cz - site.z) * site.tz) < site.w / 2 + c.len / 2);
    if (hit) { site.gone = true; hideGraffiti(graffiti, site); }
  }
  // The point of contact, on the wall's face: the body's edge toward it.
  const cx = x + dx * r * 0.8;
  const cz = z + dz * r * 0.8;
  const damage = GOD || taxi.untouchable ? 0 : wallArmored(Math.round(impactDamage(into) * WALL_HIT_SHARE), taxi.armor ?? 0);
  // `?bot` keeps its run alive until it wrecks itself on traffic (game/perfbot.js).
  if (perfBot?.immortal()) taxi.hp = Math.max(1, taxi.hp - damage);
  else taxi.hp = Math.max(0, taxi.hp - damage);
  if (taxi.hp <= 0) {
    wreckOnWall({ x: cx, z: cz, speed: v, closing: into });
    return { wrecked: true };
  }
  // A new taxi still flashing in goes through the wall without a mark on it.
  if (!taxi.untouchable) {
    hitCue?.hit({ damage, hp: taxi.hp, taxi });
    taxiDamage.hit(cx, cz);
  }
  haptic('bump');
  controller.kickShake(BUMP_SHAKE + into * BUMP_SHAKE_PER_UNIT * 1.4);
  // The crash, lower and heavier than a pole going (the drawbridge arm's `rate` 1.45), with the bump
  // under it for the car's own share of the hit.
  sfx?.play('crash', { gain: Math.min(0.8, 0.35 + into * 0.02), rate: 0.85 });
  sfx?.play('bump', { gain: Math.min(1, 0.3 + into * 0.04) });
  // Not the bump's comic starburst (`impact.fire`): that is a car-on-car hit, and on stone it read
  // as cartoon (Tyler, 2026-12-22). The rubble and the dust are the hit.
  // Stone dust: a puff thrown on through the hole, and one hanging where the wall was.
  const yaw = Math.atan2(-dz, dx);
  dust.burst(cx, cz, yaw, BIG_HITS ? 24 : 14, BIG_HITS ? 1.1 : 0.9, { linger: 1.2 });
  dust.burst(cx, cz, yaw + Math.PI, BIG_HITS ? 10 : 6, BIG_HITS ? 0.7 : 0.5, { linger: 1.6 });
  return {};
}

/**
 * The taxi wrecked on the wall: `collisions.onImpact`'s wreck with no car on the other end of it —
 * the blast, the shell left lying in the hole, the driver through the screen on a hard enough hit,
 * the replay and the run-end card.
 */
function wreckOnWall({ x, z, speed, closing }) {
  const taxi = traffic.taxi;
  taxi.crashed = true;
  taxi.boost = false;
  taxi.v = 0;
  const yaw = taxi.yaw;
  blast.fire(x, z, PALETTE.taxiBody, yaw, speed);
  controller.kickShake(2.4);
  haptic('wreck');
  sfx?.play('crash');
  sfx?.locoOff();
  if (blast.wantsCollar()) dust.wreckSmoke(x, z, yaw, speed);
  const carry = carrySpeed(speed);
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);
  if (spendLife({ x, z, speed })) return;
  taxiDamage.scuff(x, z);
  const taxiShell = traffic.wreckShell(taxi);
  wreckage.take(taxiShell, {
    driftX: fx * carry * SHELL_CARRY * TAXI_KEEP,
    driftZ: fz * carry * SHELL_CARRY * TAXI_KEEP,
    spin: SHELL_SPIN,
    lean: 1,
  });
  if (closing >= EJECT_CLOSING) {
    ejection.fire({ x: taxi.x, z: taxi.z, yaw, closing, side: 1 });
    windshield.fire({ x: taxi.x, z: taxi.z, yaw, scale: ejection.throwScale() });
    traffic.taxiDamage.breakScreen();
    keepWreck(closing);
  }
  blast.burn(taxiShell);
  const landing = ejection.active() ? ejection.landing() : null;
  endSpot = landing ? { x: (x + landing.x) / 2, z: (z + landing.z) / 2 } : { x, z };
  irisSpot = irisOnTaxi;
  endZoom = WRECK_ZOOM;
  if (replay) {
    replay.arm({ t0: simClock, x, z, yaw });
    tapeImpact = true;
    replayAt = performance.now() + REPLAY_LEAD;
    crashBannerAt = Infinity;
  } else {
    crashBannerAt = performance.now() + CRASH_BANNER_DELAY;
  }
  slowMoUntil = performance.now() + SLOW_MO_DURATION;
  slowMoMin = SLOW_MO_MIN;
  boost.release();
  fares.crash();
}

function bustByPolice(ram) {
  if (fares.state.gameOver || traffic.taxi.crashed) return;
  // `?bot` keeps its run alive until it wrecks the taxi itself (game/perfbot.js); `?god` always.
  if (GOD || perfBot?.immortal() || traffic.taxi.untouchable) return;
  haptic('bust');
  if (ram) {
    const closing = Math.max(RAM_MIN_CLOSING, ram.closing);
    controller.kickShake(RAM_SHAKE);
    sfx?.play('bump', { gain: 1 });
    impact.fire(ram.x, ram.z, closing);
    const normalYaw = Math.atan2(-ram.nz, ram.nx);
    const count = 8 + Math.round(closing * 0.5);
    sparks.burst(ram.x, ROAD_Y + 0.6, ram.z, normalYaw + Math.PI / 2, count, closing * 0.5);
    sparks.burst(ram.x, ROAD_Y + 0.6, ram.z, normalYaw - Math.PI / 2, count, closing * 0.5);
    dust.burst(ram.x, ram.z, traffic.taxi.yaw, 8, 0.5, { tint: PALETTE.wreckSmoke, linger: 0.7 });
    taxiDamage.hit(ram.x, ram.z);
    const v = closing * RAM_SHOVE;
    ramShove = { x: traffic.taxi.x, z: traffic.taxi.z, vx: ram.nx * v, vz: ram.nz * v, age: 0 };
  } else {
    controller.kickShake(0.9);
  }
  // Where the shove will leave it rather than where it was touched, so the pull-in lands on it.
  endSpot = ramShove
    ? { x: ramShove.x + ramShove.vx / CARRY_DRAG, z: ramShove.z + ramShove.vz / CARRY_DRAG }
    : { x: traffic.taxi.x, z: traffic.taxi.z };
  endZoom = WRECK_ZOOM;
  crashBannerAt = performance.now() + BUST_BANNER_DELAY;
  slowMoUntil = performance.now() + SLOW_MO_DURATION;
  slowMoMin = BUST_SLOW_MO_MIN;
  traffic.taxi.crashed = true;
  traffic.taxi.v = 0;
  boost.release();
  fares.crash("The fuzz caught you slippin'.", 'Busted!');
  fares.state.busted = true;
}


// Orthographic camera: the vertical world span is exactly 2 * zoom, so world-units-per-pixel
// falls straight out of the frustum height.
const boost = createBoost();
const skids = tagFx(scene, () => createSkidMarks(scene));
// The squall's tyre tracks: the rubber's streak machinery, repainted per stamp (`wetTyres` below).
// A bigger pool than the rubber's because it is laid on every straight, not only in a slide: two
// stamps per TRACK_STEP at the 34 u/s Loco top is ~162 a second, ~450 alive across a 2.8s life.
const wetTracks = tagFx(scene, () => createSkidMarks(scene, {
  tint: paletteColor('wetTrack'), max: 512, life: 2.8, alpha: 0.5, width: 0.55, name: 'wet-tracks',
}));
// The lawn's tyre tracks (`turfTyres` below): the same streaks again, longer-lived, laid a kerb up
// on the grass and carried back onto the road as mud. Up to four stamps per TURF_TRACK_STEP at the
// 34 u/s Loco top is ~320 a second; 640 lets a hard drift's ruts last most of their 6s life.
const turfTracks = tagFx(scene, () => createSkidMarks(scene, {
  tint: paletteColor('turfTrack'), max: 640, life: 6, alpha: 0.65, width: 0.7, name: 'turf-tracks',
}));

// Lane-width, so it is sized in world units and needs no pixel factor: it is paint on the road
// rather than an overlay drawn at a constant screen weight.
// Torn paper down the lane (`PAPER` in game/routeline.js), one hand-painted line (`LINE`), or the lane-wide band: the Drop-off path row
// in Settings, and `?pathline=classic`.
setPathLook(settings.get().pathStyle);
const routeLine = tagFx(scene, () => createRouteLine(scene, { paint: pathPaint() }));
// Out of the rain's mirror, like the lamp pools: it is paint on the road, and it sits at exactly the
// mirror's clip height (both 0.03), so whether it made the reflection came down to rounding. Measured
// headless: 3,128 mirror pixels at its own height, none 0.5mm lower. On a phone that tie flipped as
// the camera moved and the band flashed in every wet street and puddle it crossed.
rain.hideInMirror(routeLine.mesh);
// The street racer's route, from the green to the line (Tyler: "a ghost path for the racer too so
// we can see their charted path"): the same band, in the racer's violet and fainter than the
// taxi's, so the two can cross without the player losing which one is theirs.
// 0.22 against the taxi's ROUTE_OPACITY 0.38: where the two bands overlap, the taxi's still reads on top.
const RIVAL_LINE_OPACITY = 0.22;
const rivalLine = race ? tagFx(scene, () => createRouteLine(scene)) : null;
if (rivalLine) {
  rivalLine.setColor(PALETTE.racerBody);
  rivalLine.setOpacity(RIVAL_LINE_OPACITY);
  rain.hideInMirror(rivalLine.mesh);
}

// The robo-taxis' routes (Tyler, 2026-11-27: "a simple route line for the robo taxis ... 3-4px
// wide ... teal, shown on pickup and dropoff just like the taxi"): the same band, one per car, in
// the robot's cyan and thin. 0.25 half-width is 0.5 across, ~3.9px at play zoom (1 unit ~ 7.7px),
// against the taxi's lane-wide band, so the player's own plan stays the loud one. Drawn while a car
// drives at a claimed rider and while it carries one; not while it wanders or stands at a corner.
// A first, lane-wide claim band was cut on 2026-11-26 as "too much noise"; this is the thin retry.
// Opacity is higher than the racer's 0.22 because a thin line has so few pixels to carry it.
// Cut on 2026-12-28 and drawn only under `?roboclaim=classic` (`roboClaimShown`); `?riders=classic`
// goes without either way.
const ROBO_POINTER_COLOUR = paletteColor('roboGlow');
const ROBO_LINE_HALF = 0.25;
const ROBO_LINE_OPACITY = 0.7;
const roboLines = !robotaxis || ridersClassic || !roboClaimShown ? [] : robotaxis.state.robos.map(() => {
  const line = createRouteLine(scene, { halfWidth: ROBO_LINE_HALF });
  line.setColor(PALETTE.roboGlow);
  line.setOpacity(ROBO_LINE_OPACITY);
  rain.hideInMirror(line.mesh);
  return line;
});
function updateRoboLines(dt) {
  robotaxis?.state.robos.forEach((robo, k) => {
    const line = roboLines[k];
    if (!line) return;
    const car = robo.car;
    // Never while it is down after a ram (`disable`): no claim and nowhere to go.
    const going = car && !fares.state.gameOver && car.route?.length && robo.phase !== 'down'
      && ((robo.phase === 'hunt' && robo.target) || robo.phase === 'ride');
    if (going) line.update(car, car.route, dt);
    else line.hide();
  });
}

// `?blend=additive` picks how the band combines with the road. A URL parameter as well as the
// ⚙️ dropdown because a screenshot has to be able to pin it: the panel doesn't exist in shot mode.
const blendParam = new URLSearchParams(window.location.search).get('blend');
if (blendParam) routeLine.setBlend(blendParam);
// On snow the additive band has nothing to add to: white plus green is white, and the band washed
// out to a glare. Painted over the snow instead, and stronger, so it reads as the clock's colour.
else if (snow) {
  let on = null;
  snowBand = (v) => {
    if (v === on) return;
    on = v;
    routeLine.setBlend(v ? 'normal' : ROUTE_BLEND_DEFAULT);
    routeLine.setOpacity(v ? SNOW_ROUTE_OPACITY : ROUTE_OPACITY);
    rivalLine?.setBlend(v ? 'normal' : ROUTE_BLEND_DEFAULT);
    rivalLine?.setOpacity(v ? SNOW_ROUTE_OPACITY * 0.6 : RIVAL_LINE_OPACITY);
  };
  snowBand(snowDay);
}

/**
 * Paint the band in the clock the drive is spending, so the road ahead, the crystal at the end of
 * it and the disc it stops on are one colour. See game/urgency.js.
 *
 * A route with no fare behind it — the recovery re-route, or a target poked in from the console —
 * falls back to the taxi's own yellow, which is what every route wore before this.
 *
 * Called from both the frame loop and the shot path: a shot never runs the loop, and a screenshot
 * of the band in the wrong colour is exactly the review this is here to serve. A band being
 * dragged is painted from the same fare — the grab whitens whatever colour is under it (see
 * `uGrab` in game/routeline.js) rather than replacing it, so a re-route still says whose clock it
 * is spending while the player is holding it.
 */
// `?candycane=classic`: Santa's band wears the clock like any other fare's.
const CANDY_BAND = new URLSearchParams(window.location.search).get('candycane') !== 'classic';
function paintRouteBand() {
  // A route sent *at* a package end — the empty-seat dispatch, see `divertToParcel` — wears the
  // courier's own cyan: a package has no clock, so an urgency hue would be reporting a countdown
  // that does not exist, and the fallback yellow would say "no job here at all". Matched on
  // `pendingTarget`'s identity, the same identity the band's rollout sweep keys off — so a route
  // that merely *bends through* a pad on the way to a fare keeps that fare's colour, because the
  // clock the drive is spending is still the rider's.
  routeLine.setPaint(pathPaint());
  const target = traffic.taxi.pendingTarget;
  if (target && parcels?.state.parcels.some((p) => p.target === target)) {
    routeLine.setCandy(false);
    routeLine.setColor(parcels.colorOf());
    return;
  }
  const job = fares.directed();
  // Santa's trip is a candy cane (Tyler, 2026-12-24), on the way to him and with him aboard; steered,
  // the band only exists once he is in the cab, and no fare is `directed` then. The stripes are
  // multiplied into the band's colour, so it is painted white under them. They stand in for the
  // clock's hue, which costs little: he waits without a pie and costs no strike, and once he is
  // aboard the drop-off disc and crystal still wear the clock.
  const candy = CANDY_BAND && !!fares.job()?.santa;
  routeLine.setCandy(candy);
  if (candy) routeLine.setColor('#FFFFFF');
  // The paper is always yellow; the disc it runs to still wears the rider's own colour.
  else if (pathLook() === 'paper') routeLine.setColor(PALETTE.paperRoute);
  else routeLine.setColor(job ? fares.colorOf(job) : PALETTE.routeLine);
}

/**
 * The steered ride's suggested route (`steerGuide`), as torn paper, the painted line or the band with arrowheads flowing
 * down it toward the drop-off (`setChevrons` in game/routeline.js; `?routedir=classic` is plain).
 */
function drawRidePath(dt) {
  paintRouteBand();
  routeLine.setChevrons(ROUTE_CHEVRONS);
  // Off the lane at the end and up to the disc's rim, which stands on the pavement corner.
  // The race's ring is the junction itself.
  const { i, j } = rideGuide.target;
  const corner = rideGuide.target === race?.goal() ? intersectionCentre(i, j) : cornerFor(i, j);
  routeLine.update(rideGuide.car, null, dt, rideGuide.path, { x: corner.x, z: corner.z, r: RING_R });
}

// The Drop-off path row, live: the ride on screen changes at once, under the pause screen too, whose street is
// drawn once and then left (`stillDrawn`).
settings.onChange((v) => {
  const was = pathLook();
  setPathLook(v.pathStyle);
  if (pathLook() === was) return;
  fares.repaintDropoffs();
  if (steer && routeLine.mesh.visible && rideGuide?.path) drawRidePath(0);
  stillDrawn = false;
});

// Drag the band to send the taxi round a different way. Declared here so the picker and the
// tutorial can both ask whether the click they are about to answer was the end of one; wired up
// below, once `routeTo` exists.
let pathDrag = null;

// --- Selection and routing --------------------------------------------------

// The taxi is permanently selected. There is only ever one, so a selection step was pure
// ceremony: every tap on it was either a no-op or an accidental deselect that made the next tap
// on a fare do nothing. Nothing draws on the road to say so any more either — see taxi.js.
const selected = true;

// `?route=classic`: the route stops dead at a waiting rider's kerb, and the taxi rolls a random
// exit through their junction like it did before the look-ahead (see `onwardFrom`).
const routeLookAhead = new URLSearchParams(window.location.search).get('route') !== 'classic';


/**
 * Where the taxi goes *after* `target`, when that is already decided: the drop-off of the waiting
 * rider `target` belongs to. Null for anything else — a drop-off, a package, the depot — because
 * the next trip after those is the player's to pick.
 *
 * Matched on identity, the same way the band's sweep and `resumeJob` match targets: a rider's
 * `target` is their pickup junction object until `beginRide` swaps it for `dropoff`.
 */
function onwardFrom(target) {
  if (!routeLookAhead) return null;
  const fare = fares.state.fares.find((f) => f.stage === 'waiting' && f.target === target);
  return fare?.dropoff ?? null;
}

/**
 * Route the taxi to an intersection. Planning starts from the intersection the taxi is *heading
 * toward* plus its current heading, because that is the first point at which it can make a choice.
 *
 * `via` forces the route through one more junction on the way — the player dragging the route band
 * sideways (see game/pathdrag.js). It comes through here rather than assigning `car.route`
 * directly because everything else this function does is load-bearing for a route that is
 * *replacing* one already part-driven: `routeConsumed` has to be cleared or the turn the car has
 * already committed to eats the first step of the new plan, and `parked` has to be released.
 *
 * `maxDetour` overrides how much extra route a `via` may cost. Left out it is `MAX_VIA_DETOUR`, the
 * cap written for a dragged waypoint; the courier tap passes its own, because that cap is about a
 * finger that slipped and a tap cannot slip (see `TAP_MAX_DETOUR` in game/parcels.js).
 *
 * `onto` names the *direction* the taxi has to be travelling when it gets there, which turns the
 * destination from a junction into a lane. The burger run and the depot run ask for one — the
 * drive-through's mouth opens off one kerbside lane and a route that arrives from any other side
 * drives past it — and `findRouteOnto` carries why the obvious `via` version does not work. A target
 * can also carry its own: the bank rider's does (`bankApproach` in game/fares.js), so every re-plan
 * of that trip — a tap, a drag, a reset — keeps coming down the bank's street without being told.
 *
 * `along` is a tapped street, `{ a, b }`, which the route has to drive down rather than merely touch
 * — see game/streettap.js. It takes `maxDetour` the way `via` does, and never comes with `onto`:
 * the street tap stands down during the two trips that need a lane (see `tapStreet`).
 *
 * The target object's *identity* is what the band's rollout sweep keys off, so a re-plan that
 * keeps the same destination must pass the same object rather than an equal one — otherwise every
 * frame of a drag replays the sweep and the band never finishes drawing itself.
 */
function routeTo(target, { via = null, along = null, maxDetour, onto = target?.onto ?? null,
  scripted = false } = {}) {
  const car = traffic.taxi;
  // Steered (game/steer.js), the player drives every trip themselves: a rider, a drop-off, a
  // package or a tapped street plans nothing, and answers true so whatever asked carries on as if
  // the trip were under way (the drop-off still marks its fare directed). What still routes is a
  // *scripted* trip — the garage, the drive-through, the depot, the race — which arrives by a lane
  // a thumb cannot be asked to find, and re-plans of the one already running (identified by
  // `pendingTarget`, which steering never sets).
  // `?bot&steer=free` has nobody on the stick, so the bot's trips route as scripted ones do.
  if (steerOn && !scripted && !botSteers && !(car.pendingTarget && target === car.pendingTarget)) return true;
  const plan = (from) => (along
    ? findRouteAlong(from, along, target, { maxDetour })
    : via
    // `undefined` falls through to `findRouteVia`'s own default rather than reading as "no cap".
    ? findRouteVia(from, via, target, { maxDetour, onto })
    : onto !== null
      ? findRouteOnto(from, target, onto)
      : findRoute(from, target));
  const origin = planOrigin(car);
  const route = plan(origin);
  if (!route) return false;
  // Compared on the bare plans: the onward leg is the same Dijkstra from the same junction either
  // way, and its length depends on the heading each plan arrives on, which is not what "does the
  // late turn save a leg" is asking.
  const crossing = crossingOrigin(car);
  const late = crossing && plan(crossing);
  const takeLate = late && late[0] !== car.d && late.length < route.length + 1;
  const onward = onwardFrom(target);
  car.route = carryOn(route, target, onward, origin.d);
  car.routeConsumed = false;
  // A taxi that has only just crossed the hold line going straight can still take the corner in
  // front of it (see `crossingOrigin`). Offered only when turning there saves a whole leg: the
  // late plan's first step is the crossing itself, so it is compared against `route` plus one.
  // `route` stays as the fallback — the swap is the sim's to refuse — so the band is right on
  // every frame whichever way that goes.
  car.lateTurn = takeLate ? carryOn(late, target, onward, crossing.d) : null;
  car.pendingTarget = target;
  // The player has just directed the taxi somewhere, so release the kerb hold even if the route
  // is empty (destination equals the intersection the taxi is already heading toward). Without
  // this the parked check in traffic.js keeps allowed = 0 forever — the taxi never enters the
  // junction, so arrival never fires, and Loco Mode can't help because parked overrides boost.
  car.parked = false;
  return true;
}

/**
 * A rider is in: send the taxi at their drop-off without waiting to be told.
 *
 * The destination was never a decision. It was drawn when they spawned, the price was fixed from
 * it, and its pin is on the map the instant they board — so the tap that used to be required here
 * confirmed a choice with exactly one option while the same flat clock that has to cover the
 * delivery kept draining. The decision this game is actually about — which kerbside rider to grab
 * with two clocks running — is untouched, and it is the seconds for *that* the tap was costing.
 *
 * Nothing is skipped: `directed` is still what resolves the drop-off (see fares.js), it is just
 * set from the pickup rather than from a second tap. And the taxi no longer parks, so a pickup is
 * a pause in a drive rather than a full stop and a restart.
 *
 * The fallback is unreachable in a shipped city — main.js rerolls any seed the router can't solve
 * every pair on — but a taxi that couldn't be routed must still be recoverable by hand rather than
 * cruising on random turns until the rider's clock runs out.
 */
function dispatchToDropoff(fare) {
  // A robber still hot has no drop-off yet (`reveal` in game/fares.js): the taxi keeps rolling and
  // the player picks the streets.
  if (fare.hot) return;
  // A thrill seeker has not named it yet (game/specialriders.js): the taxi drives on as it was.
  if (fare.veiled) return;
  if (routeTo(fare.target)) {
    fares.markDirected(fare);
    return;
  }
  traffic.taxi.parked = true;
}

/**
 * A tap on a package. What it means turns on the seat — see game/parcels.js.
 *
 * **Rider aboard: a detour, never a dispatch.** The seat is a commitment and its clock is the one
 * draining, so nothing may re-aim the taxi at a package while somebody is riding. The tap is
 * `findRouteVia` with the waypoint named rather than aimed at: same origin, same destination, same
 * fare still `directed`, one junction added in the middle. It is exactly what a drag on the route
 * band produces when the finger lands on the box's corner, minus the aiming — which on a phone is
 * the whole difficulty of the gesture and none of the decision.
 *
 * **It does not inherit the drag's detour cap** (`TAP_MAX_DETOUR`, game/parcels.js). It did at first,
 * and at `MAX_VIA_DETOUR`'s 6 legs that silently refused 41% of every tap in the game — the measured
 * median diversion costs exactly 6. A cap on a dragged waypoint is protection against a finger that
 * slipped; a tap lands on one marker and means it.
 *
 * Two things the detour deliberately does not do:
 *
 * - **It does not persist.** The waypoint is spent the moment it is planned; the next thing that
 *   re-plans (a pickup dispatching itself, a tap on another rider) drops it, and the player taps the
 *   box again if they still want it. Re-applying it every frame is the one shape this must not take —
 *   `routeConsumed` is cleared on every re-plan, so a standing diversion means the turn the car has
 *   already committed to never retires from the route and the taxi sits re-deciding the same junction
 *   (measured in `tools/probe.mjs`: $34 earned in seven simulated minutes, nothing delivered).
 * - **It does not check the clock.** The detour is taken exactly as asked, even when it costs the
 *   rider in the back their fare. That is the trade the layer exists to offer, and it is the
 *   player's to make — the same one the drag has always let them make. Uncapped, this is the whole
 *   of what a box costs, which is why it has to be visible: the band redraws through the pad on the
 *   same frame, before a wheel has turned, and tapping the rider re-plans direct again.
 *
 * **Seat empty: a dispatch.** With nobody in the back there is no committed clock for a detour cap
 * to protect, so the box is allowed to be the destination: the taxi is routed straight at it, and
 * the band repaints in the courier's own cyan (`paintRouteBand`) — a package has no urgency, and
 * the hue says so. This replaces whatever the taxi was driving at, including a waiting rider the
 * player had tapped — the same retarget rule every fare tap already follows, applied to one more
 * kind of target, and the waiting rider's clock keeps draining exactly as it would have. The drive
 * retires itself on arrival (the `'pickup'`/`'delivered'` handling in the frame loop), the way a
 * fare's own legs do. It subsumes the old between-jobs case: with no destination at all there was
 * never anything to bend, and the tap has always routed at the box in that beat.
 */
function divertToParcel(parcel) {
  if (!parcel) return;
  const target = traffic.taxi.pendingTarget;
  // Both branches refuse only on a leg the router cannot solve, which a shipped city never has —
  // `main.js` rerolls any seed `findRoute` fails a pair on. When one does, `routeTo` leaves the
  // route exactly as it was and the corner flinches instead of swelling — see `acknowledge`.
  const taken = target && fares.carrying()
    ? routeTo(target, { via: parcel.target, maxDetour: TAP_MAX_DETOUR })
    : routeTo(parcel.target);
  // Keyed on `taken`, not on the tap. A refused detour already answers itself visually — the corner
  // flinches instead of swelling (see `acknowledge`) — and a confirming buzz on top of a refusal
  // says the opposite of what the animation does.
  if (taken) haptic('pick');
  parcels?.acknowledge(parcel, taken);
}

/**
 * A tap on empty road: drive the trip down that street instead. See game/streettap.js.
 *
 * Only ever reached for a tap the picker found nothing under, so every rider, pin, package and
 * building outranks it. Gated like the band drag (`canGrab`): there has to be a trip to bend. And
 * it stands down during a burger run or a repair visit, whose destinations are lanes rather than
 * junctions — their own `reroute` carries that, and a junction-level re-plan would drop it.
 *
 * Refusals are silent, the same as a tap on the sky always was: a tap on a building, on a street
 * the plan already drives, or on one past the detour cap. The last is the one a player might wonder
 * about, and the band not moving is the answer — the same answer a drag gives at the cap.
 */
function tapStreet(ray) {
  if (!ray || !pathDrag || !canBendRoute()) return;
  if (lotRunActive() || depotRun?.active()) return;
  // Same for the bank rider, whose target carries its lane (see `routeTo`): `along` has no `onto`.
  if (traffic.taxi.pendingTarget?.onto != null) return;
  const point = ray.intersectPlane(GROUND_PLANE, tapPoint);
  if (!point) return;
  // A finger on a roof is a finger on the roof. The ray reaches the ground a long way up-screen of
  // where it went in, so without this a tap on a tower re-routes the taxi down a street behind it.
  if (!sightlineClear(point.x, 0.1, point.z)) return;
  const street = streetAt(point.x, point.z);
  if (!street) return;

  const car = traffic.taxi;
  if (routeDrives(planOrigin(car), car.route, street)) return;
  const before = car.route.join(',');
  if (!routeTo(car.pendingTarget, { along: street, maxDetour: STREET_TAP_MAX_DETOUR })) return;
  if (car.route.join(',') === before) return;
  // Same destination, so `pendingTarget`'s identity is unchanged and the band would snap into its
  // new shape with no rollout. Ask for it, the way the double-tap reset does.
  routeLine.replaySweep();
  pathDrag.ping(point.x, point.z);
  haptic('pick');
}
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const tapPoint = new THREE.Vector3();

/**
 * A tap on the burger joint. The one thing on the map that is not a job.
 *
 * It reads like every other dispatch — the taxi is re-aimed and the band redraws on the same frame —
 * and it is deliberately not gated on anything: a rider in the back does not refuse it, an empty
 * tank does not refuse it, and no clock is consulted first. What it costs is time, in front of the
 * player, on whatever clock is already running. See game/burgerrun.js.
 */
function sendForBurger() {
  if (startLunch()) { haptic('pick'); return; }
  if (!tapsDrive() || !burgerRun || getaway() || race?.busy()) return;
  // Same rule as the fare and package taps: the buzz reports that the taxi is now going somewhere
  // else, so it is gated on the route actually being taken.
  if (burgerRun.send()) haptic('pick');
}

/**
 * A tap on the gas station: in for the boost, for `GAS_BOOST_PRICE`, refused on a till without it
 * (`?gasboost=classic`: to fill up, for `gasPriceFor` what the tank is missing, refused on a full one);
 * otherwise as ungated as the burger — a rider in
 * the back rides along and their clock keeps running. See `gasRun`.
 */
function sendForGas() {
  if (!tapsDrive() || !canFuel()) return;
  if (gasRun.send()) haptic('pick');
}
/** Whether a tap on the gas station would be taken right now. */
const canFuel = () => Boolean(gasRun) && !getaway() && !race?.busy()
  && (gasBoost ? fares.state.money >= GAS_BOOST_PRICE : tankMissing() >= GAS_FULL && fares.state.money >= 1);

/**
 * A tap on the depot: in for repairs, and since the shop for parts, so an undamaged car is let in too.
 * (`?garage=classic` refuses one: there was nothing to fix, and a visit holds every clock on the board,
 * so a free one was a pause button with a garage on it. It still is; now it is one worth having.)
 * Refused on shift (`shopHours`), while the depot is busy, which covers the run's own opening, and with a rider
 * aboard — nobody hails a cab to sit in its garage, and the visit's held clocks would pause the very
 * fare that is in the back.
 */
function sendForRepairs() {
  if (!(tapsDrive() && canRepair() && depotRun.send())) return;
  haptic('pick');
  // The tip has been taken: down now, and not again on later runs.
  depotCall?.hide();
  repairUsed.set();
}

// Joystick mode's stops (Tyler, 2026-12-01: "make the drive throughs work on drive through (gas,
// burger); have the depot open its doors when you approach and are damaged and then trigger the scene
// when the taxi pulls up"). A free taxi has no route for a tap to plan, so the stops come to it:
//  - **The drive-throughs.** Within `FREE_LOT_NEAR` of a mouth the lot is held for the taxi
//    (`arm` in game/burgerrun.js), and turning in over the entrance kerb is the turn in (`onTheLot`
//    in game/drivethru.js). Driving past the mouth is not (Tyler, 2026-12-02: "I just drove straight
//    past the burger joint and got sucked into it ... have the player drive up onto the curb").
//  - **The garage.** An empty taxi (only a damaged one under `?garage=classic`, and none on shift, `shopHours`) within `FREE_BECKON` of the door raises it (`beckon` in
//    game/opening.js), and being up either driveway past its kerb, within `FREE_CATCH_IN` of the way
//    in (`nearIn`), starts the repair visit.
// A tap on one does nothing (`tapsDrive`): it used to drive the taxi there by route, which took the car
// out of the player's hands (Tyler, 2026-12-26). `?freestops=classic` leaves only the taps.
const FREE_LOT_NEAR = 24;
const FREE_BECKON = 18;
const FREE_CATCH_IN = 1.6;
let garageLeft = false;
const freeStopsOn = new URLSearchParams(window.location.search).get('freestops') !== 'classic';
/**
 * Does a tap on a building send the taxi there? Not in free driving, where the player drives up to it
 * (`freeStops`). It does where that is not possible: no stick (`?steer=rails|swipe` included), nobody on
 * the stick (`?bot&steer=free`), or `?freestops=classic`.
 */
function tapsDrive() { return !freeDrive || !freeStopsOn || botSteers; }
function freeStops() {
  const t = traffic.taxi;
  const free = freeStopsOn && Boolean(freeDrive?.active()) && !t.staged && !t.crashed && !fares.state.gameOver;
  const near = (site) => Math.hypot(t.x - site.entry.x, t.z - site.entry.z) < FREE_LOT_NEAR;
  const lotsOpen = free && !getaway() && !race?.busy() && !lotRunActive();
  // The hat is what it is for, so a taxi with it on drives across.
  burgerRun?.arm(lotsOpen && near(burger.site) && !(burgerHats && wornParts.burger));
  // Not held for a taxi that cannot pay: it drives across the forecourt like anywhere else.
  gasRun?.arm(lotsOpen && near(gasPump.site) && (!gasBoost || canFuel()));
  if (!depotRun || !opening) return;
  const site = garage.site;
  const range = Math.hypot(t.x - site.kerbX, t.z - site.doorZ);
  // Not for the car that has just come out of it: an undamaged taxi is wanted in now, and the door
  // would go back up behind every drive-out, the run's own included.
  if (opening.running() || opening.visiting()) garageLeft = false;
  else if (range > FREE_BECKON + 6) garageLeft = true;
  const close = free && canRepair() && garageLeft && range < FREE_BECKON;
  opening.beckon(close);
  depotRun.arm(close);
  if (close) {
    const n = opening.nearIn(t.x, t.z);
    // Up the driveway, not just turning off the road toward it: past the kerb (Tyler, 2026-12-02:
    // "have the player drive up onto the curb at least").
    if (n && n.dist < FREE_CATCH_IN && n.s >= n.kerb) depotRun.arrive(n.s, n.side);
  }
}

/**
 * Is the garage open at all? Between shifts only, repairs included (Tyler, 2026-12-26: "close the shop
 * entirely until shift end. That's the challenge. No repairs till you clear your shift"). Where there are
 * no breaks to visit it in (Story, `?wavebreak=classic`) it is open all run, as it was.
 */
function shopHours() {
  return shopHoursClassic || waveBreakClassic || !wavesOn()
    || (waves.breakLeft(fares.state.elapsed) > 0 && !waves.closing(fares.state.elapsed));
}

/** May the Shop button be up: off duty, with the taxi the player's own and the garage free. */
function shopOffered() {
  const taxi = traffic.taxi;
  return garageShopOn && Boolean(depotRun) && opening?.phase() === 'done'
    && wavesOn() && waves.breakLeft(fares.state.elapsed) > 0 && shopVisited !== waves.state.wave
    && !waves.closing(fares.state.elapsed)
    && !fares.state.gameOver && !taxi.crashed && !taxi.staged
    && !getaway() && !race?.busy() && !raceAsking()
    // A lunch rush or Santa's presents run on a clock, and the garage would spend it.
    && !lunchRush?.active() && !santaRun?.active() && !letterHunt?.active();
}

/** A timed shift is made: to black, and what it came to. */
function showShiftDone() {
  // Spent at the garage was still earned (`invested`).
  const total = fares.state.money + fares.state.invested;
  const shift = waves.state.wave - 1;
  shiftDone.show({ shift, quota: timedQuotaFor(shift), fares: waves.state.last, earned: Math.max(0, total - shiftEarnedFrom) });
  shiftEarnedFrom = total;
}

// A shift missed just short of its last drop-off (game/nearmiss.js): `{ since, v, ring, c, reach }` from the
// buzzer until the next run. `ring` is the drop's mark, `c` the junction its reach is measured from.
let nearMiss = null;
const nearMissCard = createNearMissCard();
function beginNearMiss({ feet, target, reach }) {
  const taxi = traffic.taxi;
  const ring = cornerFor(target.i, target.j);
  nearMiss = { since: performance.now(), v: taxi.v, ring, c: intersectionCentre(target.i, target.j), reach };
  endSpot = nearMissShot(taxi, ring);
  endZoom = endSpot.zoom;
  crashBannerAt = nearMiss.since + NEAR_BEATS.hold;
  nearMissCard.show(feet);
}
/** A missed shift's red strip, once its time comes; the run's end waits for it to go (`crashBannerAt`). */
function updateFailStrip() {
  if (failStripAt === null || performance.now() < failStripAt) return;
  failStripAt = null;
  nearMissCard.leave();
  const { need, got } = fares.state.shiftMissed;
  haptic('perfect-lost');
  // The paper is on its way in as they leave.
  const onLeave = () => { crashBannerAt = performance.now() + 250; };
  shiftStrips.show({ kind: 'failed', shift: waves.state.wave, need, got, earned: fares.state.money + fares.state.invested }, { onLeave });
}
// The buzzer's own beat before the strip lands on it: the alarm has just burst.
const FAIL_STRIP_DELAY = 700;
/** Each frame of it: the taxi, out of the player's hands, rolls on and stops short. */
function updateNearMiss(dt) {
  const n = nearMiss;
  if (!n || n.v <= 0) return;
  const taxi = traffic.taxi;
  const roll = rollShort(n.v, Math.hypot(taxi.x - n.c.x, taxi.z - n.c.z) - n.reach, dt);
  n.v = roll.v;
  const x = taxi.x + Math.cos(taxi.yaw) * roll.step;
  const z = taxi.z - Math.sin(taxi.yaw) * roll.step;
  // Not into a wall, nor into the car in front: it is out of the collisions' hands too.
  const shut = freeDrive && freeDrive.collider.distance(x, z) < freeDrive.tune.bodyR
    || traffic.cars.some((car) => car !== taxi && !car.crashed && Math.hypot(car.x - x, car.z - z) < NEAR_MISS_CLEAR);
  if (shut) { n.v = 0; return; }
  // The group by hand: a crashed taxi is not one the traffic draws.
  traffic.taxiGroup.position.x += x - taxi.x;
  traffic.taxiGroup.position.z += z - taxi.z;
  taxi.x = x;
  taxi.z = z;
}
const NEAR_MISS_CLEAR = 4.2;

/** Every live frame: the Shop button up or down, and the jump once it is pressed and safe to make. */
function updateShiftDone() {
  if (!shiftDone) return;
  const offered = shopOffered();
  shiftDone.offer(offered);
  if (!shopDue) return;
  if (!offered) shopDue = false;
  else if (traffic.taxi.hopFrom == null) { shopDue = false; jumpToShop(); }
}

// A new player's shift 1 starts on a drop-off, and its payout gets this long before the black.
const FIRST_SHIFT_WAIT = 1100;

/**
 * Shift 1 starts the moment the taxi is the player's, and its first rider counts (Tyler, 2026-12-26:
 * "why doesn't the first shift start right away?"). It used to wait on an untimed ride, every run.
 * That ride is now for a player who has never finished one (`rodeBefore`). `?firstride=classic` gives it
 * to everyone, as it was.
 */
function beginFirstShift() {
  if (!firstShiftDue() || fareLoopHeld() || cityEntry.running()) return;
  tutorial?.skipRider?.();
  waves.begin();
  firstShiftCued = Boolean(shiftStart);
  // The HUD's own cue that a shift has started, whatever it last drew (`showWaveHud`).
  waveOnBreak = true;
}
/** This run opens on shift 1, and has not got to it yet. */
const firstShiftDue = () => wavesOn() && waves.timed && !waves.begun() && runBegun && !firstRideClassic
  && !fares.state.gameOver && !debugMode && rodeBefore();
/**
 * From Play until shift 1's strips land. The pedals come up at the vignette's handover with its pull-back
 * still running, and the strips only once that is over, so there was a second or so of driving that the
 * strips then stopped dead (Tyler, 2026-12-30: "disable controls until after shift screen is shown").
 * The controls stay hidden and dead across it instead (`controlsHidden`, `body.shift-due`).
 */
const firstShiftComing = () => Boolean(shiftStart && shiftStrips) && (firstShiftCued || firstShiftDue());

// What each timed shift has out, by the strips' own keys, for "New this shift" on the yellow pair
// (shiftstrips.js `freshFor`). The game's own rules and switches, so the news is only ever of what is there.
const SHIFT_BRINGS = {
  cops: patrolsFor,
  vips: (n) => (SPECIALS_OFF || FORCED_SPECIAL ? 0 : specialsPerShift(n)),
  robos: (n) => (shiftRobosOn && robotaxis ? shiftRobos(n).count : 0),
  parcels: (n) => (parcels ? planned('parcels', n) : 0),
};

/** Every live frame: the start screen of a shift that has begun, once the taxi is down on the road. */
function updateShiftStart() {
  if (shiftStartDue === null) return;
  const taxi = traffic.taxi;
  if (fares.state.gameOver || taxi.crashed) { shiftStartDue = null; firstShiftCued = false; return; }
  // None of the wait comes out of the shift.
  waves.rewind();
  // Out of the garage: once the street has faded in, however long the black was held for it.
  if (shiftAtDoor && wipe?.covering()) { shiftStartDue = performance.now() + WIPE_IN_MS; return; }
  if (performance.now() < shiftStartDue || taxi.hopFrom != null || (taxi.staged && !shiftAtDoor)) return;
  shiftStartDue = null;
  firstShiftCued = false;
  const { wave } = waves.state;
  const fresh = freshFor(wave, SHIFT_BRINGS);
  shiftStart.show({ shift: wave, first: wave === startWave, quota: timedQuotaFor(wave), seconds: shiftClockFor(wave), fresh });
  if (fresh === 'robos' && roboRun) cueRoboIntro();
  // A new player has heard it already, on the untimed ride before this.
  if (wave === startWave && fares.state.delivered === 0) hail?.due();
}

// `?shopride=classic`: the Shop button goes through black into the room, without the drive in.
const shopRideClassic = new URLSearchParams(window.location.search).get('shopride') === 'classic';

/**
 * The Shop button: through black from wherever the taxi is to it driving in at the garage door
 * (`opening.ride`), through black again into the room, then out of its door as after any visit. The
 * first of those was a bare jump cut, which Tyler found jarring (2026-12-28). The bank's rider comes along if they are aboard: off duty there is
 * no clock for the visit to hold on them, which is what `canRepair` refuses a drive in for.
 */
function jumpToShop() {
  const go = () => {
    // The city ran on under the fade: a wreck in it, or the shift starting, is where the player is now.
    if (!shopOffered()) return;
    // A trip there by tap is overtaken by this one.
    depotRun.abandon();
    depotRun.arm(true);
    depotRun.arrive(0, 'near');
    // The joystick's wider frame eases off (the frame loop); under a cut it is gone at once.
    quarterScale = 1;
    if (shopRideClassic) opening.goInside();
    else opening.ride(() => { if (!wipe?.cut(opening.goInside)) opening.goInside(); });
  };
  // A press while something else is fading is swallowed, rather than jumping under half a fade.
  if (wipe) wipe.cut(go); else go();
}

/** Whether a tap on the depot would be taken right now — `sendForRepairs`'s refusals, and the picker's. */
function canRepair() {
  if (!depotRun || !opening || opening.running() || opening.visiting()) return false;
  if (!shopHours()) return false;
  // Shut for a getaway — see `getaway` — and for a race the taxi is lined up for or running.
  if (getaway() || race?.busy()) return false;
  // Nor while anything else is driving the car — the drive-through, mostly. A route planned under a
  // staged taxi would be overwritten by the job that trip hands back on the way out.
  if (traffic.taxi.staged || (traffic.taxi.hp >= TAXI_HP && !garageShopOn)) return false;
  return !fares.carrying();
}

/**
 * The trip is over — put the taxi back on the job it was taken off. A burger run and a repair
 * visit both end here.
 *
 * The seat outranks whatever was remembered at the tap. A rider who boarded *during* the detour
 * (the fare loop resolves a pickup on proximity, and the joint's block can be a corner away from a
 * waiting one) leaves a stale `handBack` aimed at their own kerb, and the only drive that makes
 * sense with somebody in the car is the one to their drop-off.
 *
 * Everything else has to still exist. A remembered target is a plain `{ i, j }` belonging to a fare
 * or a package, and both can be delivered, missed or timed out while the taxi is sitting at a
 * window — so it is matched by *identity* against the boards rather than trusted, and a target that
 * has gone leaves the taxi cruising with an empty route, exactly as a delivery does.
 */
function resumeJob(handBack) {
  const riding = fares.carrying();
  if (riding) {
    if (!riding.hot && !riding.veiled && routeTo(riding.target)) fares.markDirected(riding, { pop: false });
    return;
  }
  if (!handBack) return;
  const live = [
    ...fares.state.fares.map((f) => f.target),
    ...(parcels?.state.parcels.map((p) => p.target) ?? []),
  ];
  if (live.includes(handBack)) routeTo(handBack);
}

// The pickables a tap during a repair visit still answers to rather than skipping it — see the top
// of the picker below.
const JOB_KINDS = new Set(['passenger', 'destination', 'parcel', 'parcel-dropoff']);

createPicker(
  camera,
  renderer.domElement,
  () => [traffic.taxiGroup, ...fares.pickables(), ...(parcels?.pickables() ?? []),
    ...(burger ? [burger.group] : []), ...(garage ? [garage.group] : []), ...(gasPump ? [gasPump.group] : []),
    ...(race?.pickables() ?? []), ...(lunchRush?.pickables() ?? [])],
  (kind, hit, ray) => {
    if (fares.state.gameOver) return;

    // The street race: from the second tap to the green the race is on and a tap changes nothing
    // (game/race.js, `locked`); and once the racer has asked, a tap anywhere but on it (or its
    // card, which answers on its own pointerup) turns it down — "Next time, then." — and then does
    // whatever it would have done.
    // `?racetap=classic`: the start waits on a tap on the racer's "Ready?" — on its card, or the car.
    // Nor while it waits on "Yep" or "Nope": those bubbles are the only answer (`raceAsking`).
    if (raceAsking()) return;
    if (kind === 'racer' && race?.ready()) return;
    if (race?.locked()) return;
    if (kind !== 'racer') race?.decline();

    // **A tap skips a repair visit**, behind the opening's own cut to black — unless it lands on a
    // rider, a drop-off or a package. The board is live through a visit (only its clocks are
    // held), and a tap on a rider has to keep meaning the rider: it plans the job the car comes
    // back out to. Anything else — the sky, the depot, the taxi — is the player asking to be let
    // out of the wait. Only once the vignette owns the camera, as the opening's skip is.
    // The Shop button's drive in is on its way to the shop, so a tap there goes inside instead.
    if (opening?.cutIn()) return;
    // And one that sends the next shift's screen off, over the garage door, is not also the skip.
    if (opening?.visiting() && (shiftHoldsDoor() || (shiftStart?.scale() ?? 1) < 1)) return;
    if (opening?.visiting() && opening.holdsCamera() && !JOB_KINDS.has(kind)) {
      if (wipe) wipe.cut(() => opening.skip()); else opening.skip();
      return;
    }

    // **A tap on the taxi honks it.** Playtesters coming from RTS games tap their own car first,
    // expecting to select it before giving it an order — and nothing here is ever selected, a tap
    // on a rider is the whole instruction. Making the car a real first step was considered and
    // turned down: it is a gesture that is only ever made in a player's first few seconds, and a
    // selection state built for it would be a mode everyone else has to carry. So the tap is
    // answered rather than obeyed — the horn, and the same flash a tapped rider gets — which is
    // enough to say "yes, that's yours" and leave the player looking for the next thing to tap.
    // No haptic: every buzz reports an accepted *order* (src/util/haptics.js), and this is not one.
    // Not while the opening runs: a tap there is the skip (`skipVignette`, on the press), and the
    // pointerup that follows it would otherwise honk over the cut to black.
    if (kind === 'taxi') {
      if (opening?.running()) return;
      sfx?.play('horn');
      flashTaxi();
      return;
    }

    if (kind === 'burger') {
      sendForBurger();
      return;
    }
    if (kind === 'gas') {
      sendForGas();
      return;
    }
    if (kind === 'racer') {
      acceptRace();
      return;
    }
    if (kind === 'depot') {
      sendForRepairs();
      return;
    }

    // The courier board answers a tap with a detour rather than a destination, so it is handled
    // before the fare board rather than inside it — there is no fare behind a package and nothing
    // below this line would find one.
    if (kind === 'parcel' || kind === 'parcel-dropoff') {
      divertToParcel(parcels?.parcelFor(hit.object));
      return;
    }

    // Nothing pickable under the finger: if it is on a street, that is a street tap.
    if (kind === null) {
      tapStreet(ray);
      return;
    }

    if (kind !== 'passenger' && kind !== 'destination') return;

    // With two fares on the board, *which* pin was tapped is the whole instruction — routing at
    // "the" target the way the single-fare version did would send the taxi at the wrong one.
    const fare = fares.fareFor(hit.object);
    if (!fare) return;

    // One seat. Refusing the tap outright, rather than driving there and quietly not picking
    // anyone up, is what teaches the rule the first time a second rider appears.
    //
    // Gated on the fare's stage rather than on `kind`: the two agree today, since a waiting fare's
    // only visible marker is its rider, but the rule is about the fare, not about which mesh was hit.
    if (fare.stage === 'waiting' && fares.carrying()) {
      // ...and *say so*. The refusal used to return here with nothing at all, which is the same
      // response as a tap on the sky — see `fares.refuse`, which shakes the rider's crystal and
      // swells the drop-off the player has to clear first. No haptic on purpose: every buzz in this
      // game reports an accepted input (src/util/haptics.js).
      fares.refuse(fare);
      return;
    }

    // Same rule as the package tap above: the buzz reports that the taxi is now going somewhere
    // else, so it is gated on the route actually being taken. The two refusals above this line —
    // a second rider while carrying, a pin with no fare behind it — return without one.
    if (routeTo(fare.target)) {
      haptic('pick');
      fares.markDirected(fare);
      if (fare.stage === 'waiting') rideHomeAfterPick();
    }
  },
  // A gesture that moved the map, or one that pulled the route round, is not also a tap on
  // whatever it happened to finish over — nor is a swipe that steered the taxi.
  () => Boolean(pan?.didPan() || pathDrag?.didDrag() || steer?.didSwipe()),
  // A tap on the depot's or the joint's own wall is a tap on the building, even where a rider's
  // invisible hit box stands in front of it — see the stand-in rule in game/pick.js. The depot only
  // while it would take the car: a tap it would refuse keeps meaning the rider.
  // An undamaged car could go in for parts, but a rider in front of the door is the likelier tap.
  // Nor in free driving, where a tap on a building does nothing (`tapsDrive`).
  (kind) => tapsDrive() && (kind === 'depot' ? canRepair() && traffic.taxi.hp < TAXI_HP
    : kind === 'gas' ? canFuel()
      : kind === 'burger' && Boolean(burgerRun) && !getaway()),
);

// The band is only draggable once there is one: a destination is set, the run is live, and the
// player is not looking at a paused veil or a screenshot.
pathDrag = createPathDrag({
  camera,
  domElement: renderer.domElement,
  scene,
  routeLine,
  getCar: () => traffic.taxi,
  // A burger run's destination is a *lane* rather than a junction (game/burgerrun.js), and a
  // re-plan that forgets which one drops the taxi at the right corner facing the wrong way — so
  // the module that owns the constraint owns the re-plan too. Everything else is the plain one.
  reroute: (via) => (activeLotRun()
    ? activeLotRun().reroute(via)
    : depotRun?.active()
      ? depotRun.reroute(via)
      : routeTo(traffic.taxi.pendingTarget, { via })),
  // `pause` is declared further down and only ever read from a pointer handler, which is long
  // after this module has finished evaluating — same as `homeTip` in the tutorial's guards.
  canGrab: () => routeDragOn && canBendRoute(),
});

// **The band drag is off unless `?drag=on`.** Tyler's call (2026-10-05), to find out what the game
// is like with the street tap as the only way to bend a route (game/streettap.js). The double-tap
// reset lives in pathdrag.js too, so it goes with it: a tapped detour's only undo is tapping the
// destination pin, which re-plans it direct. Everything stays wired so the experiment is one flag to reverse.
const routeDragOn = new URLSearchParams(window.location.search).get('drag') === 'on';

/** Whether the route can be bent by hand right now — the band drag and the street tap alike. */
function canBendRoute() {
  return Boolean(
    !shot && selected && traffic.taxi.pendingTarget
    && !fares.state.gameOver && !traffic.taxi.crashed && !traffic.taxi.staged
    && !pause?.state.paused,
  );
}

// Camera shortcut: frame the waiting rider on demand. At play zoom on a phone the rider is a
// handful of pixels somewhere on a map that no longer fits in one screen, so taking the camera to
// them is faster than hunting for their diamond by hand. Narrow viewports only — see selectRider.
//
// It *pans* rather than cutting. A cut costs the player the one thing the fixed camera was chosen
// to give them: with the whole city no longer in frame, a teleport leaves them re-reading a screen
// of near-identical blocks to work out which way the map just moved, and whether the rider now
// under the chip is the one they tapped. Riding the move across keeps the city continuous, so they
// arrive already knowing where they are and where the taxi was left behind.
//
// And it comes *back*. Showing the rider is a glance, not a destination: the taxi is already
// driving at them, and a camera parked on the kerb leaves the player watching an empty corner
// while their car is somewhere off-screen — so every chip tap used to end with a drag back across
// the map, by hand, on a clock that is draining. The peek holds the rider for a beat and then
// rides home to the taxi (see camera.js's peekAt), which is the same distance the player would
// have dragged, in a move they don't have to make.
function panToRider(fare) {
  if (!fare) return;
  const c = kerbFor(fare);
  // Same as a swipe: the player has aimed the camera somewhere deliberately, so the opening
  // follow-cam stops. Without this the taxi would tow the framing straight back off the rider the
  // chip was pointing at — and here it would do it *during* the pan, which reads as the camera
  // losing its nerve halfway.
  releaseCameraToPlayer();
  controller.peekAt(c.x, c.z, () => traffic.taxi, () => {
    // The return leg landed on the car and is travelling with it, so hand the framing back to the
    // opening follow rather than letting go here — parking the camera would only let the taxi
    // drive out of the frame the peek just spent a second putting it in. Only reached if the whole
    // sequence ran out; a swipe or a boost mid-peek drops the callback and the player keeps the
    // camera they took.
    cameraTakenOver = false;
  });
}

// Dispatch the taxi at that rider — same effect as tapping their pin on the map, without having to
// find it first. A pickup while already carrying someone would be refused at the picker; keep the
// rule consistent here.
function dispatchToRider(fare) {
  if (!fare || fares.state.gameOver) return;
  // Same refusal as the picker's, and it has to answer the same way: a chip and a pin are one
  // instruction wearing two hats, so one of them going quiet would make the rule look conditional.
  if (fares.carrying()) { fares.refuse(fare); return; }
  if (routeTo(fare.target)) {
    fares.markDirected(fare);
  }
}

// One tap on a chip picks that rider. The camera only follows on a narrow viewport, where the
// rider may well be off-screen and framing them is the other half of the job; on a desktop the
// whole city is already in frame, so a pan would shove the map out from under a player who can
// see the rider fine — same reason drag-to-pan and the follow-cams are narrow-only.
//
// The dispatch does not wait for the pan to land: the fare's clock is draining, and a camera move
// that delayed the taxi leaving would be charging the player for the convenience.
function selectRider(fare) {
  if (!fare) return;
  if (isNarrow()) panToRider(fare);
  dispatchToRider(fare);
}

// The same shortcut aimed the other way: back to the taxi, from wherever the player left the
// framing. The camera is theirs for good once they swipe — nothing drags it back onto the car —
// which on a phone means a look across town can leave the taxi off-frame entirely, and the only way
// home was to drag the map until the yellow car turned up. See game/taxifinder.js for when the chip
// that calls this is up.
function panToTaxi() {
  // Already home, by the player's own hand — an arrow's look has nothing left to come back from.
  arrowLookOut = false;
  // Tracked rather than aimed once, for the same reason a peek's ride home is: the car has been
  // driving the whole time the chip was up, and a leg fixed at the tap would land on the road it
  // left. The landing is on the car and already travelling with it, so clearing `cameraTakenOver`
  // hands the framing to the opening follow-cam with no gap to close — and handing it back is the
  // point, since parking the camera on the car would only let it drive out of the frame the move
  // just spent half a second putting it in.
  controller.chaseTo(() => traffic.taxi, () => {
    cameraTakenOver = false;
    // And the car says which one it is, on the same flourish a courier box landing in it fires.
    // **On arrival, not on the tap**: the flash is over in 0.29s and the ride takes up to 0.75s, so
    // firing it at the press would spend the whole thing on a car that is still off-frame — a
    // flourish nobody is in a position to see. Here it lands on the frame the camera stops, which is
    // the frame the player is looking for their taxi in. It rides `onArrive`, so a swipe away
    // mid-ride cancels the flash along with the trip: the player has changed their mind about where
    // to look, and a car lighting up off-screen behind them would be answering a question they
    // withdrew.
    flashTaxi();
  });
}

// The rider race's lock-on, taught once a run. The first time a robo-taxi locks on to a rider, the
// camera goes to the robo-taxi and **follows it to the pickup** (Tyler, 2026-11-30: "pan to the robo
// taxi and follow it for a beat and watch it pick up a rider ... just to comm what they are and they
// will pickup riders"). The rider's disc turns cyan right as the rider comes into frame ("toggle the
// rider ring and pie to teal to draw the connection"), the robo-taxi pulls up and takes them, and
// the camera rides home to the taxi. After that, every lock just paints the disc.
//
// To make that a few seconds rather than a trip across town, the first robo-taxi of a run comes on
// within a block of a rider and set on them (`spawnNear`, game/robotaxi.js `spawnBeside`).
//
// **The world runs**, because the pickup is the point. The beat before this one froze everything
// and toured robo-taxi then rider (Tyler: "freeze frame like the race or robbery vignette"), which
// could show a lock but never a robot doing anything with it. What still holds is everything the
// player would lose by looking away: the fare clocks (`holdFareClocks`) and the taxi, which brakes
// to a stop (`traffic.taxi.braking`) with Loco Mode let go, so nothing drives the cab into a wall
// while the camera is across town.
//
// Still only on a *fresh* lock (`lockSeen`), and not while another cut or a finger owns the
// camera. It ends LOCK_WATCH_AFTER seconds after the robo-taxi pulls away with the rider, the moment
// a finger touches the map,
// if the rider goes some other way (the taxi beat it there, a ram put it down), or at
// LOCK_WATCH_MAX whatever happens.
//
// "In frame" is the rider's kerb inside the viewport by LOCK_IN_VIEW of its size, and only once the
// camera has caught up with the robo-taxi (LOCK_CAUGHT_UP): a rider already on screen at the start
// would otherwise light up on the first frame, before the robot that claimed them has been seen.
//
// Off for now (Tyler, 2026-12-04: "Turn off the robotaxi intro for now"): every lock just paints the
// disc, and the first robo-taxi comes on wherever the others do. `?lockbeat=classic` brings the
// follow-cam back.
const lockBeatOn = new URLSearchParams(window.location.search).get('lockbeat') === 'classic';
const LOCK_WATCH_ZOOM = 32;
const LOCK_WATCH_AFTER = 0.8;
const LOCK_WATCH_MAX = 9;
const LOCK_IN_VIEW = 0.1;
const LOCK_CAUGHT_UP = 3;
let lockTaught = false;
let lockBeat = null;
let lockSeen = new WeakSet();
function startLockBeat(fare, robo) {
  if (fingersOnMap > 0 || controller.isGliding() || opening?.holdsCamera() || tutorial?.holdsCamera()
    || endSpot || raceShot || raceWatch || bankJob?.running() || robberLine?.isOpen() || raceAsking()
    || fares.state.gameOver) return;
  lockTaught = true;
  const beat = { fare, robo, landed: false, caughtUp: false, t: 0, rode: 0 };
  lockBeat = beat;
  // The zoom it eases back to afterwards: the street race's, which does the same thing.
  raceZoomHome ??= controller.state.zoom;
  releaseCameraToPlayer();
  boost.release();
  holdFareClocks();
  // Out to it on the shortcuts' ride (`panToTaxi` uses the same one), which tracks the car as it
  // goes: `focusOn`'s ease alone had not caught up with it 1.1s in, by which time the first
  // headless run's robo-taxi was already boarding. From there `focusOn` follows it (the chain).
  let last = { x: robo.car.x, z: robo.car.z };
  controller.chaseTo(() => {
    if (robo.car) last = { x: robo.car.x, z: robo.car.z };
    return last;
  }, () => { beat.caughtUp = true; });
}

function endLockBeat() {
  if (!lockBeat) return;
  // Never leave it parked: a drag can end the beat before the camera got there.
  const { robo } = lockBeat;
  if (robo.car && robo.phase === 'hunt' && !robo.arrived) robo.car.roadblock = 0;
  lockBeat = null;
  holdFareClocks();
  if (!fares.state.gameOver && !endSpot) panToTaxi();
}

/** Per frame, ahead of the camera: lights the disc, and ends the beat. */
function updateLockBeat(dt) {
  if (!lockBeat) return;
  const beat = lockBeat;
  const { robo, fare } = beat;
  beat.t += dt;
  const car = robo.car;
  const after = car && robo.phase === 'hunt' && robo.target === fare;
  const boarding = car && robo.phase === 'board';
  // Away with them: only once it has boarded *this* rider, which is the only way into `ride` from
  // a hunt for them while the beat is running.
  const riding = car && robo.phase === 'ride' && beat.landed;
  if (riding) beat.rode += dt;
  const over = !(after || boarding || riding) || fingersOnMap > 0 || beat.t > LOCK_WATCH_MAX
    || beat.rode > LOCK_WATCH_AFTER || fares.state.gameOver || endSpot || raceShot || raceWatch
    || bankJob?.running() || robberLine?.isOpen() || raceAsking();
  if (over) { endLockBeat(); return; }
  const target = controller.state.target;
  beat.caughtUp ||= !controller.isGliding() && Math.hypot(target.x - car.x, target.z - car.z) < LOCK_CAUGHT_UP;
  // Parked where it came on (from a standstill, robotaxi.js `spawn`) until the camera is on it, so
  // the drive to the rider happens on screen. Let go only while it has yet to reach the corner,
  // which sets its own roadblock for the stop.
  if (after && !robo.arrived) car.roadblock = beat.caughtUp ? 0 : Infinity;
  if (!beat.landed && (boarding || (beat.caughtUp && kerbInFrame(fare)))) {
    beat.landed = true;
    haptic('snap');
  }
}

function kerbInFrame(fare) {
  const k = kerbFor(fare);
  const p = projectToScreen(k.x, ROAD_Y, k.z);
  const w = viewport.width();
  const h = viewport.height();
  return p.x > w * LOCK_IN_VIEW && p.x < w * (1 - LOCK_IN_VIEW)
    && p.y > h * LOCK_IN_VIEW && p.y < h * (1 - LOCK_IN_VIEW);
}

// The robo-taxis' arrival (Tyler, 2027-01-01: "a little cutscene when the shift comes around where we introduce them, and we'll
// have them sort of kind of flood out of the depot onto the streets"). When the strips that say "New this shift: Robo-taxis"
// have been tapped away it is a cut to the depot's mouth, one of each body up the ramp and off both ways (`introduce`, game/robotaxi.js),
// and a cut back to wherever the taxi is: on the brake in the street, or behind the garage door, which waits (`shiftHoldsDoor`).
// The shift's clock is held for it, and a tap on the city ends it early.
//
// Two cuts rather than a ride across town, since the depot is in the map's far corner. Everybody but the robo-taxis is moved off
// those blocks behind the first black (`clearAround`): with traffic in the street they came out one at a time, waiting for gaps.
const ROBO_INTRO_SECS = 8;
// Where the camera looks, from the mouth, and how wide: in on the ramp, then back and along the street as they spread out.
const ROBO_INTRO_FROM = { x: -4, z: 0, zoom: 13 };
const ROBO_INTRO_TO = { x: 0.4, z: 0.6, zoom: 18.5 };
const ROBO_INTRO_CLEAR = 42;
const roboIntroShows = () => roboIntro?.phase === 'on' || roboIntro?.phase === 'out';
function cueRoboIntro() {
  // With the taxi standing at the mouth they would stay in (`taxiNear`, game/roborun.js), and there is nothing to show.
  if (roboRun.taxiNear() && !shiftAtDoor) return;
  roboIntro = { phase: 'due', t: 0, home: null };
  holdFareClocks();
}
/** Behind the first black. */
function startRoboIntro() {
  if (roboIntro?.phase !== 'in') return;
  const { target, zoom, yaw, pitch } = controller.state;
  roboIntro = { phase: 'on', t: 0, home: { x: target.x, z: target.z, zoom, yaw, pitch } };
  const { kerbX, z } = roboDepot.drive;
  traffic.clearAround(kerbX, z, ROBO_INTRO_CLEAR);
  if (!robotaxis.introduce()) dropRoboIntro();
}
/** Behind the second, or with no black at all when the run is being put back. */
function dropRoboIntro() {
  if (!roboIntro) return;
  const { home } = roboIntro;
  robotaxis.endShow();
  roboIntro = null;
  holdFareClocks();
  if (home) controller.cutTo(home.x, home.z, home.zoom, home.yaw, aspect(), home.pitch);
}
function leaveRoboIntro() {
  if (roboIntro?.phase !== 'on') return;
  roboIntro.phase = 'out';
  if (!wipe?.cut(dropRoboIntro)) dropRoboIntro();
}
/** Per frame, after the robo-taxis. */
function updateRoboIntro(dt) {
  if (!roboIntro) return;
  if (roboIntro.phase === 'due') {
    if (fares.state.gameOver || traffic.taxi.crashed) { dropRoboIntro(); return; }
    if (shiftStart?.waiting() || shiftStart?.scale() < 1) return;
    roboIntro.phase = 'in';
    if (!wipe?.cut(startRoboIntro)) startRoboIntro();
    return;
  }
  if (roboIntro.phase !== 'on' || wipe?.covering()) return;
  roboIntro.t += dt;
  if (roboIntro.t > ROBO_INTRO_SECS) leaveRoboIntro();
}
function frameRoboIntro() {
  const { kerbX, z } = roboDepot.drive;
  const u = Math.min(1, roboIntro.t / ROBO_INTRO_SECS);
  const k = u * u * (3 - 2 * u);
  const at = (key) => ROBO_INTRO_FROM[key] + (ROBO_INTRO_TO[key] - ROBO_INTRO_FROM[key]) * k;
  controller.cutTo(kerbX + at('x'), z + at('z'), at('zoom'), 0, aspect());
}
if (roboRun) renderer.domElement.addEventListener('pointerdown', () => { if (!wipe?.covering()) leaveRoboIntro(); });

// The camera comes home on its own, too. A swipe hands the framing to the player, and for a long time
// nothing took it back: on a phone the city is bigger than the frame, so a look across town ended
// with the taxi lost somewhere in a busy frame or off it entirely, found again by dragging the map
// by hand. This is a fast game and a look is a glance, so once the map has been left alone for
// CAMERA_RETURN_IDLE seconds the camera rides back to the car (`panToTaxi`, flash and all), and the
// follow-cam picks it up from there. Any touch on the map restarts the count, and a finger resting
// on it holds it, so reading the map with a thumb down never gets yanked away.
// `?camreturn=classic` leaves the camera wherever the player put it.
//
// 1.5 seconds is a feel pick after playing the first guess of 3, not a measurement. It is a trade
// with the edge arrow's look-out (below), which was deliberately *not* put on a timer: a player who
// rode out to a fare and is deciding whether to take it can be reading the board, not touching it.
const CAMERA_RETURN_IDLE = 1.5;
const cameraReturns = new URLSearchParams(window.location.search).get('camreturn') !== 'classic';
let cameraIdle = 0;
let fingersOnMap = 0;
if (!shot && cameraReturns) {
  const el = renderer.domElement;
  el.addEventListener('pointerdown', () => { fingersOnMap++; cameraIdle = 0; tipLook = null; });
  const lift = () => { fingersOnMap = Math.max(0, fingersOnMap - 1); cameraIdle = 0; };
  el.addEventListener('pointerup', lift);
  el.addEventListener('pointercancel', lift);
  el.addEventListener('pointermove', () => { if (fingersOnMap > 0) cameraIdle = 0; });
  el.addEventListener('wheel', () => { cameraIdle = 0; }, { passive: true });
}
function updateCameraReturn(dt) {
  if (tipLook) {
    tipLook.left -= dt;
    if (tipLook.left <= 0 || !tipLook.stillUp()) tipLook = null;
  }
  const waiting = cameraReturns && cameraTakenOver && isNarrow() && fingersOnMap === 0 && !tipLook
    && !fares.state.gameOver && !controller.isGliding() && !endSpot && !lockBeat && !roboIntroShows()
    && !title?.holding() && !opening?.holdsCamera() && !tutorial?.holdsCamera();
  if (!waiting) { cameraIdle = 0; return; }
  cameraIdle += dt;
  if (cameraIdle < CAMERA_RETURN_IDLE) return;
  cameraIdle = 0;
  panToTaxi();
}

// A tap on an off-screen fare's edge arrow (see game/farepointers.js): ride the camera to the mark
// the arrow was pointing at. The third of the three camera shortcuts, and the plainest — it is a
// pan the player would otherwise have made by dragging the map in that direction and guessing when
// to stop.
//
// It does *not* dispatch the taxi. An arrow answers "where", and answering "shall I take it" in the
// same press is what the rider-finder chips did and what the board was deliberately rebuilt without
// (see `wantsRiderChips` below). Nor does it come back on its own, unlike `panToRider`: a chip tap
// was a glance at a rider the taxi was already driving at, where this is the player asking to look
// somewhere and then act there — a camera that rode home on a timer would undo the press.
//
// It comes back on the *act* instead. The arrow leaves `arrowLookOut` set, and the pick that takes a
// rider off the board after it (see `rideHomeAfterPick`) rides the camera home to the car: the
// player went out to find a fare, found it, and the trip they just started begins at the taxi —
// which is where every one of those players then dragged the map back to by hand.
let arrowLookOut = false;
function lookAtMark(x, z) {
  // Same as a swipe, and for the same reason it is in `panToRider`: without it the opening
  // follow-cam would tow the framing back onto the taxi *during* the pan.
  releaseCameraToPlayer();
  controller.glideTo(x, z);
  arrowLookOut = true;
}

// A tap on a talker's "…" tag while it waits at the screen edge (game/speech.js, `onEdgeTap`) — the
// garage's repair tip, the street racer's offer: the same ride as an arrow's (Tyler: "tapping the
// little dot, dot, dot pinned to the edge of the screen should work just like a rider off-screen
// indicator"), onto the talker, so the thing it is about is on screen to be tapped. `at` is a point
// or a getter for one that moves (the racer), and `then` runs on the tap — the depot's line holds
// itself up for the trip, the racer asks.
//
// It holds the camera there while the tip is still up (`stillUp`), up to TIP_LOOK_MAX. The idle ride
// home (CAMERA_RETURN_IDLE) would otherwise take it back 1.5s after landing, and a player who has
// just asked to look at the garage is reading the screen with their thumb off it, about to tap —
// which is the very case the idle return cannot tell from a player who has forgotten the camera.
// A touch on the map ends the hold at once (see the listeners below `CAMERA_RETURN_IDLE`), and so
// does the tip going: tapped, timed out, or the racer gone.
const TIP_LOOK_MAX = 8;
let tipLook = null;
function lookAtTalker(at, stillUp, then = () => {}) {
  if (!isNarrow() || fares.state.gameOver) return false;
  releaseCameraToPlayer();
  if (typeof at === 'function') controller.chaseTo(at, null);
  else controller.glideTo(at.x, at.z);
  tipLook = { stillUp, left: TIP_LOOK_MAX };
  then();
  return true;
}

// The second half of an arrow's look: a rider was just dispatched to, so take the camera home.
// A peek at where the camera already *is* — a zero-length travel (see camera.js's updateGlide) —
// so it holds the same `PEEK_HOLD` beat on the rider first: the pick's feedback (the crystal
// flipping to directed, the route band drawing out of the taxi) lands on screen before the map
// moves, rather than the press appearing to have thrown the camera somewhere. Then it is the chip
// peek's ride home, and lands the same way `panToTaxi` does.
//
// Consumed by one pick, and only by a pickup: a drop-off pin is not a fare being found, and a
// refused tap (carrying already) sent the taxi nowhere, so there is no trip to go and watch.
function rideHomeAfterPick() {
  if (!arrowLookOut) return;
  arrowLookOut = false;
  if (!isNarrow()) return;
  const t = controller.state.target;
  controller.peekAt(t.x, t.z, () => traffic.taxi, () => {
    cameraTakenOver = false;
    flashTaxi();
  });
}

// The rider-finder chips, off by default — `?chips=on` brings them back to compare against.
//
// A chip was a portrait of a waiting rider with their own countdown ring and a tap that dispatched
// the taxi at them, so the whole fare loop could be played off the HUD without ever finding a pin
// on the map: the board sorted itself into a row and picking the next fare was choosing the
// reddest ring. Finding the rider *is* the game, so what says "over there, and this urgent" is now
// an edge arrow per rider (see game/farepointers.js) and nothing says "take this one".
const wantsRiderChips = new URLSearchParams(window.location.search).get('chips') === 'on';
const riderFinder = wantsRiderChips
  ? createRiderFinder({ onSelect: selectRider, sun, hemi })
  : { update: () => {} };
// The chip that answers "where did my car go" — up only while the taxi is completely off-frame.
// Off by default since 2026-10-20 (Tyler: "get rid of the taxi button"): the camera already rides
// home on its own after CAMERA_RETURN_IDLE, so the chip only ever covered that 1.5s gap.
// `?taxifinder=classic` brings it back; without it there is no chip and no extra WebGL context.
const wantsTaxiFinder = new URLSearchParams(window.location.search).get('taxifinder') === 'classic';
// The yellow triangle over an empty taxi (game/taximarker.js) — playtests, 2026-11-23: players could
// not tell which car was theirs. `?taximarker=classic` takes it off.
// Projected through the shake-free camera (Tyler, 2026-12-22: "keep it fixed position and not bounce
// around as the taxi hits things"): a hit jolts the picture, and the triangle used to jolt with it,
// a frame behind, which read as it rattling loose. `?taximarker=classic` still takes the whole marker off.
const taxiMarker = new URLSearchParams(window.location.search).get('taximarker') === 'classic'
  ? null : createTaxiMarker({ root: document.body, project: projectSteady, taxi: traffic.taxi });
const taxiFinder = !wantsTaxiFinder ? null : createTaxiFinder({
  sun,
  hemi,
  project: projectToScreen,
  // The frame the renderer actually draws, not `window.inner*` — which is short of it on an
  // installed iOS app, and would report a car in that strip as off-screen when it is on it.
  frame: viewport,
  // Orthographic, so world-units-per-pixel falls straight out of the frustum height: the vertical
  // world span is exactly 2 * the drawn zoom. Read per frame, since a wreck pulls the zoom in under
  // it and Loco Mode's push-in rides on top of that — `viewZoom()` is both.
  pixelsPerUnit: () => viewport.height() / (2 * controller.viewZoom()),
  onTap: panToTaxi,
});
// The courier load, pictured in the HUD's own corner while a package is aboard — see
// game/cargochip.js. Built only when the layer is on, because it opens a WebGL context of its own
// and a run under `?parcels=0` can never have anything to put in it.
const rideChip = createRideChip(document.getElementById('ride-chip'));
const cargoChip = parcels ? createCargoChip({ sun, hemi }) : null;
// The NES pedals (Tyler, 2026-10-15): B and A on plastic buttons with a dished centre, a shorter
// fuel arc, and the 🚨 standing over Loco Mode rather than on the cash row. `?pedals=classic` puts
// back the round pedals with their stop and lightning icons, the wider arc, and the siren beside
// the pause. Both pedal drawings ship in the markup; the body class picks one (index.html).
if (new URLSearchParams(window.location.search).get('pedals') === 'classic') {
  document.body.classList.add('pedals-classic');
  useClassicFuelArc();
  const siren = document.getElementById('chase-siren');
  if (siren) document.getElementById('hud')?.appendChild(siren);
}
// The NES buttons without their white shine (Tyler, 2026-10-20: the glint, its dot and the dish's
// lit rim; index.html `.nes-shine`), and the fuel arc 8 units further off Loco Mode.
// `?buttons=classic` puts back the shine and the arc's old gap. `?pedals=classic` predates both,
// so it takes the old gap too.
if (new URLSearchParams(window.location.search).get('buttons') === 'classic'
  || document.body.classList.contains('pedals-classic')) {
  document.body.classList.add('buttons-classic');
  useClassicFuelGap();
}
// The docked HUD (Tyler, 2026-11-01): the combo meter over Loco Mode on the fuel gauge's crown, the
// shift clock top centre where the meter was, and no 🚨 for now. `?hudlayout=classic` keeps the
// meter top centre, the clock under the cash and the siren over Loco Mode. See index.html.
const hudDock = new URLSearchParams(window.location.search).get('hudlayout') !== 'classic';
if (hudDock) {
  document.body.classList.add('hud-dock');
  const runs = document.getElementById('runs');
  if (runs) document.getElementById('boost-meter')?.appendChild(runs);
}
// The 🚨 over Loco Mode while the police are after the taxi; `?chasesiren=classic` goes without,
// and so does the docked HUD, whose meter stands where it did.
const chaseSiren = !hudDock && new URLSearchParams(window.location.search).get('chasesiren') !== 'classic'
  ? createChaseSiren() : null;
const BIG_POINTERS = steerStick && new URLSearchParams(window.location.search).get('offmarkers') !== 'classic';
const farePointers = createFarePointers({
  camera,
  // Aim at the kerb corner where the mark actually stands, not the intersection centre — a
  // pointer's job is to show where the marker went off-screen, and the marker isn't at the
  // junction.
  pinLocation: cornerFor,
  // The same measurement the renderer trusts, so the arrow clamps to the edge of the frame that
  // is actually drawn — `window.inner*` is short of it on an installed iOS app.
  viewport,
  onTap: lookAtMark,
  // Narrow only, like drag-to-pan and both follow-cams: above this width the whole city is in
  // frame, so no mark is ever off it and there is no pan to hand over. Passed as the predicate
  // rather than a boolean so a resize flips it without a reload.
  tappable: isNarrow,
  // Joystick mode draws them bigger and further in (`body.big-pointers`; Tyler, 2026-12-03: "The
  // offscreen markers could also be bigger, pulled in from the edges too"): the phone is held
  // sideways, the thumbs are on the stick and the pedals at the two bottom corners, and an arrow
  // hugging the frame edge was both small and under a thumb. 72px is the stick's own inset from
  // the edge, so an arrow rides inside the ring the controls make. `?offmarkers=classic` keeps the
  // old size and the 36px edge.
  edgeMargin: BIG_POINTERS ? 72 : undefined,
});
if (BIG_POINTERS) document.body.classList.add('big-pointers');

// The other half of the same problem, aimed the other way: the drop-off is somewhere the player is
// driving to, and the police car is something driving at them. See game/sirenglow.js.
const sirenGlow = createSirenGlow({ camera, viewport });
const nearestLitCruiser = () => {
  let best = police;
  let bestD = Infinity;
  for (const cruiser of cruisers) {
    if (!cruiser.state.lit) continue;
    const at = cruiser.group.position;
    const d = Math.hypot(at.x - traffic.taxi.x, at.z - traffic.taxi.z);
    if (d < bestD) { best = cruiser; bestD = d; }
  }
  return best;
};
// The robbery's version of the same light: round every edge at once while a getaway runs, since
// four cop cars on every side have no one bearing to point at. See game/robberyglow.js.
const robberyGlow = createRobberyGlow({ viewport });

// --- Opening tutorial -------------------------------------------------------

// Two bubbles and nothing else: "this car is you", then "tap that rider". See game/tutorial.js for
// why those two and no more. Off in shot mode — a screenshot has nobody to teach, and the bubble
// would be the loudest thing in every frame — and `?tutorial=off` skips it while iterating on the
// rest of the game.
//
// It runs on every new game, not just the first: the opening is short, it holds the clocks while it
// talks, and it costs nothing to sit through. Remembering it across loads was tried (a
// `localStorage` flag) and taken back out — see docs/gameplay.md.
// Debug mode skips it too — see `debugMode`. Not by writing the title screen's tips setting, which
// is the player's and would stay off after the debug session ended.
const wantsTutorial = !debugMode && !QUICK
  && new URLSearchParams(window.location.search).get('tutorial') !== 'off';
// The same escape hatch for the beat before it — see the opening vignette at the bottom of this
// file, and `?vignette=off` there for why it is a *settle* rather than a skip.
const wantsVignette = !devMode && !QUICK && new URLSearchParams(window.location.search).get('vignette') !== 'off';
// The cut to black the player's own skip happens behind — a tap during the vignette, wired at the
// bottom of this file where the vignette itself is built. Declared here because the tutorial's
// `isBlocked` below has to see it: the skip hands the run over on a frame nobody can see, and a
// bubble that started typing under the black would have spent half its line by the time the screen
// came back. Null in shot mode, which has no vignette to skip. See game/wipe.js.
const wipe = shot ? null : createWipe(document.getElementById('wipe'));
// The pedals come in on their own cue, ahead of the rest of the HUD — see `pedalsDue` in the
// frame loop. `hud-ready` implies them (in the stylesheet), so a run with no tutorial gets
// everything on frame one.
const revealPedals = () => document.body.classList.add('pedals-ready');
const revealHud = () => document.body.classList.add('hud-ready');
let hudAway = false;
const setHudAway = (away) => {
  if (away === hudAway) return;
  hudAway = away;
  document.body.classList.toggle('hud-away', away);
};

// Set the first time that press is *held* past LOCO_HINT_HOLD with the boost actually engaged, and
// never cleared. This is what retires the third beat, because it is the only evidence that the
// player has met the thing the pill does: a tap gives a flicker of boost and hands it straight back,
// so retiring the hint on the first press closed it on the exact gesture it exists to correct.
//
// `isEngaged` rather than `isActive` deliberately, so a hold that ran the tank dry still counts —
// the fuel ending is not the player letting go, and the one-second cooldown tail is where a hold
// that outlasted its tank sits.
let locoHeld = false;
tutorial = shot || !wantsTutorial ? null : createTutorial({
  controller,
  aspect,
  isNarrow,
  taxi: traffic.taxi,
  viewport,
  project: projectToScreen,
  // Orthographic, so world-units-per-pixel falls straight out of the frustum height: the vertical
  // world span is exactly 2 * the drawn zoom. This is what keeps the spotlight the same size on
  // every viewport, and correct when a wreck pulls the zoom in under it or Loco Mode pushes in.
  pixelsPerUnit: () => viewport.height() / (2 * controller.viewZoom()),
  // The third beat points at a control rather than at something in the city: its bubble stands on
  // the pedal's top. Declared after this call; `function` hoisting covers it.
  boostTarget: gasPedalTop,
  // The one the game means by "the waiting fare" — the shortest clock on the kerb. At this point in
  // a run there is only ever one, but pointing at the same rider the rest of the HUD would is free.
  waitingFare: () => fares.waiting(),
  // The kerb corner, not the junction centre: at this zoom the corner building sits squarely
  // between the camera and the figure otherwise. Same aim as panToRider and the drop-off pointer.
  fareLocation: (fare) => kerbFor(fare),
  // Any fare the player has actually sent the taxi at — including one they found and tapped on the
  // map while the first bubble was still up.
  isDispatched: () => Boolean(fares.carrying() || fares.state.fares.some((f) => f.directed)),
  // The third beat waits on this rather than on the dispatch: the Loco Mode hint lands a couple of
  // seconds after the first rider is actually dropped off, once the loop has closed one full turn.
  hasDelivered: () => fares.state.delivered > 0,
  // A player who has already *held* Loco Mode does not need the third beat pointing at it — and one
  // who has only tapped it very much does, which is the whole difference between these two.
  boostHeld: () => locoHeld,
  // The rider's line stands on them, so a tap on its card is a tap on the rider (tutorial.js `onTap`).
  pickRider: (fare) => selectRider(fare),
  isOver: () => fares.state.gameOver,
  // Not a word during a getaway — see `hushTips`. The Loco Mode beat is the one that can still be
  // waiting this late (a player who has never held the pill), and it waits a little longer.
  isQuiet: hushTips,
  // The "Add to Home Screen" screen gets there first on iOS in a tab, and holds the run until it is
  // tapped. `homeTip` is declared further down and only ever read from the frame loop, which is
  // long after this module has finished evaluating. The city's own entrance holds the tutorial the
  // same way: the spotlight dimming a city that is still building itself would upstage the build,
  // and the first bubble should land as the thing that happens *after* the last building does.
  // The 250ms beat between the two is the tutorial's own OPENING_HOLD.
  // ...and the opening vignette holds it after that, so the three queue: the city builds itself,
  // the taxi comes out of its garage, and only then does anything start talking. Each is a claim
  // about the same few seconds and any two of them at once is neither.
  // ...and the wipe holds it across a *skipped* vignette, which is the one case where the sequence
  // stops running while the player still cannot see anything: the hold has to last until the black
  // starts lifting rather than until the vignette ends.
  isBlocked: () => parked() || cityEntry.running()
    || Boolean(opening?.running()) || Boolean(wipe?.covering()),
  // The same guard the picker uses: the click a mouse synthesises at the end of a drag must not
  // count as an answer to the bubble the player was dragging past.
  shouldIgnoreTap: () => Boolean(pan?.didPan() || pathDrag?.didDrag()),
  // Hold every fare's countdown for as long as the tutorial is talking. It ends on the player's
  // tap, so the clock they are taught with is the full sixty seconds.
  onRunning: (running) => {
    tutorialTalking = running;
    holdFareClocks();
    if (!running) revealHud();
  },
});

// "Hey! Taxi!" as shift 1's strips go, on the runs that skip the tutorial's own (game/hail.js).
const hail = shot ? null : createHail({
  viewport,
  project: projectToScreen,
  taxi: traffic.taxi,
  fares: () => fares.state.fares,
  placeOf: (fare) => kerbFor(fare),
});

// "Swipe to turn" over the taxi until the player has the idea, and again at a dead end — see
// game/steertip.js. After the tutorial's pan to the first rider, which is framing somewhere else.
// Not under free driving: it is a lesson in the queued-turn stick, and it dismisses on pushes that
// free driving and the pad never count, so it sat on screen for the whole run (Tyler, 2026-11-25:
// "It just gets stuck on the screen and won't go away").
const steerTip = steer && !steerFree ? createSteerTip({
  project: projectToScreen,
  viewport,
  taxi: traffic.taxi,
  steer,
  canShow: () => steerLive() && tipsOn() && !tutorial?.holdsCamera(),
  stickTop: stick ? stick.top : null,
}) : null;
// The stick's debug line off the taxi's nose — see game/steerline.js. On while the prototype is on
// test; `?steerline=off` hides it.
const steerLine = stick && !steerFree && new URLSearchParams(window.location.search).get('steerline') !== 'off'
  ? createSteerLine({
    project: projectToScreen, toScreen: steerToScreen, taxi: traffic.taxi, stick, steer,
    canShow: () => steerLive() && !traffic.taxi.crashed,
  }) : null;

// The boost meter, the money counter and the rider chips start off their own screen edge and
// slide in together — see the HUD entrance block in index.html. A run used to open with all of them
// already lit, every one reading zero and answering a question nobody had asked yet. They arrive
// when the tutorial stops talking; with no tutorial to wait for (`?tutorial=off`, shot mode) they
// are simply there from the first frame. The two pedals are the exception and come in earlier —
// see `pedalsDue` in the frame loop.
if (!tutorial) revealHud();
// Debug mode holds the fare clocks for the whole session — see `debugMode`.
if (debugMode) holdFareClocks();

// --- HUD --------------------------------------------------------------------

const hud = {
  money: document.getElementById('money'),
  runs: document.getElementById('runs'),
  strikes: document.getElementById('strikes'),
  rating: document.getElementById('rating'),
  shiftClock: document.getElementById('shift-clock'),
  waveHud: document.getElementById('wave-hud'),
  shiftBar: document.getElementById('shift-bar'),
  dayGoal: document.getElementById('day-goal'),
  banner: document.getElementById('run-end'),
};
function showModeHud() {
  if (hud.shiftClock) hud.shiftClock.hidden = shiftSeconds === null;
  if (hud.dayGoal) {
    hud.dayGoal.hidden = today === null;
    if (today) hud.dayGoal.querySelector('.day-name').textContent = today.name.slice(0, 3);
  }
}
showModeHud();

/**
 * The title's Story or Arcade, before the run starts: re-plan the day and the shift for it, hand
 * the fare loop its clock and target, and remember the pick for Play again.
 */
/**
 * Whether the run `mode` would play next disagrees with the snow this page compiled: a Snow Day on
 * a dry page or the other way round. The snow is in every lit material's program, so the only
 * honest way across is a reload into the run (`skipTitleNextLoad`), paid once going into Sunday and
 * once coming out. `?snow` decides for the whole load and never reloads.
 */
function snowMismatch(mode) {
  if (snowForced() || !snowAllowed()) return false;
  return Boolean(planDay(mode)?.snow) !== snowDay;
}

/** Whether the Xmas mode row was flipped since this page built its city, which is only undone by a reload. */
const holidayMismatch = () => getHoliday(settings.get().xmas) !== holiday;

function chooseMode(mode) {
  runMode = mode;
  try { weekStore?.setItem(MODE_KEY, mode); } catch { /* the pick just isn't remembered */ }
  today = planDay(mode);
  shiftSeconds = planShift(today, mode);
  scoreTable = shiftSeconds === null ? undefined : SHIFT_TABLE;
  difficulty.setFloor(today?.floor ?? 0);
  fares.setShift(shiftSeconds, today?.target ?? null);
  fitSavedParts();
  shiftShown = null;
  goalShown = null;
  showModeHud();
}

// The day's name and the cash against its target, under the shift clock. Green once it is made.
let goalShown = null;
function showDayGoal(earned) {
  // Spent at the garage still counts as earned (`invested` in game/fares.js).
  const money = earned + fares.state.invested;
  if (!hud.dayGoal || today === null || money === goalShown) return;
  goalShown = money;
  hud.dayGoal.querySelector('.day-num').textContent = `$${money} / $${today.target}`;
  hud.dayGoal.classList.toggle('is-made', money >= today.target);
  hud.dayGoal.setAttribute('aria-label', `${today.name}: $${money} of $${today.target}`);
}

/**
 * The shift is over, however it ended: a cleared day banks its cash and moves the week on, and
 * anything else leaves the save alone, so the next run is the same day from the top with the
 * failed shift's cash gone (Tyler, 2026-10-31). A pinned `?day=` saves nothing. Answers the line
 * the run-end card adds under its reason on a cleared day, or null.
 */
/**
 * The day's name, big and centred (game/daycard.js), once a run, on the frame the taxi rolls off the
 * garage's kerb at the end of the opening (Tyler, 2026-10-31: "always show the day after the taxi
 * rolls out of the garage") — the same beat on the first run, after the story, and after Play
 * again. A skipped or switched-off opening never drives over the kerb, so `updateHud` puts it up
 * the frame the opening hands over instead. Never for a repair visit's drive-out.
 */
let dayAnnounced = false;
function announceDay() {
  if (dayAnnounced || today === null || QUICK) return;
  dayAnnounced = true;
  showDayCard(document.body, today.name, null, today.snow ? 'Snow Day' : null);
}

/**
 * The run-end card's last prompt (Tyler, 2026-11-07): in Story it names the day the tap plays —
 * the next one after a cleared day, this one again after a fail — and in Arcade it is "Play again".
 */
function retryLabel(s) {
  if (today === null) return 'Play again';
  const last = today.index >= DAYS.length - 1;
  if (s.cleared && !last && !today.pinned) return `Play ${DAYS[today.index + 1].name}`;
  return `Replay ${today.name}`;
}

function closeDay(s) {
  if (today === null) return null;
  // A fail says nothing extra (Tyler, 2026-10-31: cut "Back to the start of Friday.").
  if (!s.cleared) return null;
  if (!today.pinned) clearDay(weekStore, today.index, s.money);
  const last = today.index >= DAYS.length - 1;
  return last ? 'Week cleared! The robo-taxis are rolling out.' : `${DAYS[today.index + 1].name} is next.`;
}

// The shift clock under the rating: whole seconds, rounded up so 0:00 is the buzzer and not the
// second before it. Red for the last SHIFT_LOW seconds, and each of the last SHIFT_TICK of them
// knocks, so the end of a shift is heard in the corner of the eye rather than read.
const SHIFT_LOW = 30;
const SHIFT_TICK = 10;
/** The second of a timed shift the hand was last told (`showWaveHud`). */
let clockFelt = null;
let shiftShown = null;
function showShiftClock(left) {
  if (!hud.shiftClock || left === null) return;
  const whole = Math.ceil(left);
  if (whole === shiftShown) return;
  shiftShown = whole;
  const text = formatRunTime(whole);
  hud.shiftClock.querySelector('.shift-num').textContent = text;
  hud.shiftClock.classList.toggle('is-low', whole <= SHIFT_LOW);
  if (whole <= SHIFT_TICK) {
    hud.shiftClock.classList.remove('is-tick');
    void hud.shiftClock.offsetWidth;
    hud.shiftClock.classList.add('is-tick');
  }
  hud.shiftClock.setAttribute('aria-label', `Shift: ${text} left`);
}

// Arcade survival's counters (game/waves.js): the wave and the drop-offs left in it, with the
// strike rings shown under them. Only while waves are on; the rings go back to whatever the rating
// rule says otherwise.
let waveHudShown = '';
let waveOnBreak = false;
// The robbery getaway's heat, in the shift bar's place while the robber is still hot. Up from the
// alarm, so it does not sit over the bank's cut or the robber's line.
const heatEl = document.getElementById('heat-meter');
const heatMeter = heatEl ? createHeatMeter(heatEl) : null;
const heatOn = () => Boolean(robbery?.state.alarmed && robbery.state.heat > 0) && !fares.state.gameOver;
/** What an off-duty event under way puts on the shift bar in place of the break's countdown. */
const offDutyLabel = () => lunchRush?.label() ?? santaRun?.label() ?? letterHunt?.label() ?? null;
const offDutyClock = () => lunchRush?.seconds() ?? santaRun?.seconds() ?? letterHunt?.seconds() ?? null;
const PRESENT_COLOR = new THREE.Color(PALETTE.presentWraps[0]);
const LETTER_COLOR = new THREE.Color(PALETTE.huntLetter);
const offDutyAim = { offDuty: true, stage: 'riding', target: { i: 0, j: 0 }, colour: PARCEL_COLOR };
/** The stand-in fare the edge arrow aims at while an off-duty event has marks out, or null. */
function offDutyPointer() {
  const drop = lunchRush?.active() ? lunchRush.nearestDrop(traffic.taxi) : null;
  if (drop) {
    offDutyAim.target.i = drop.i;
    offDutyAim.target.j = drop.j;
    offDutyAim.at = null;
    offDutyAim.colour = PARCEL_COLOR;
    return offDutyAim;
  }
  const present = santaRun?.active() ? santaRun.nextMark(traffic.taxi) : null;
  const mark = present ?? letterHunt?.nextMark(traffic.taxi) ?? null;
  if (!mark) return null;
  offDutyAim.at = mark;
  offDutyAim.colour = present ? PRESENT_COLOR : LETTER_COLOR;
  return offDutyAim;
}
// The number and the checkers (game/shiftmeter.js), timed shifts only: with no clock there is nothing for
// the number to say. `?shiftclock=classic` is the notched bar with the mini taxi under one label.
const makeShiftBar = waves.timed && new URLSearchParams(window.location.search).get('shiftclock') !== 'classic'
  ? createShiftMeter : createShiftBar;
// By default both are print: a scrap of the front page with the time and the fares made (game/shiftpaper.js, Tyler,
// 2026-12-28). The old black start screen flies its bar into the HUD's, so it keeps the checkers.
const shiftPaper = makeShiftBar === createShiftMeter
  && new URLSearchParams(window.location.search).get('shiftpaper') !== 'classic'
  && new URLSearchParams(window.location.search).get('shiftstrips') !== 'classic';
const shiftBar = hud.shiftBar && !shiftBarClassic ? (shiftPaper ? createShiftPaper : makeShiftBar)(hud.shiftBar) : null;
// A timed shift opens on its own screen: the fares it needs, its clock, and this bar big under them,
// which then flies up into place (game/shiftstart.js, Tyler, 2026-12-26). `?shiftstart=classic` is the
// compact caption over live play.
const shiftStart = shiftBar && !shot && waves.timed && !waveBreakClassic
  && new URLSearchParams(window.location.search).get('shiftstart') !== 'classic'
  ? createShiftStart({ slot: hud.shiftBar, makeBar: makeShiftBar, strips: shiftStrips }) : null;
function showWaveHud() {
  const on = wavesOn() && runBegun;
  document.body.classList.toggle('waves-on', on);
  // Timed shifts have no strikes: nobody walks off, so the rings would only ever read empty.
  if (hud.strikes) hud.strikes.hidden = on ? waves.timed : ratingOn;
  if (hud.shiftBar) hud.shiftBar.hidden = !on || !shiftBar || heatOn();
  if (!hud.waveHud) return;
  hud.waveHud.hidden = !on || !!shiftBar;
  if (!on) { waveHudShown = ''; waveOnBreak = false; shiftBar?.reset(); return; }
  const { wave, cleared, shiftLeft } = waves.state;
  // Timed: the bar's label carries the shift's clock, and shift 1 starting (`beginFirstShift`, or a
  // new player's untimed drop-off) says "Shift 1" the way the end of a break does.
  const clock = waves.timed && shiftLeft !== null ? Math.ceil(shiftLeft) : null;
  if (waves.timed && shiftLeft === null) waveOnBreak = true;
  // The break: the row counts it down instead, and the frame it runs out says "Shift N".
  // Less a hair: `holdBreak` adds up in floats, and 20.0000001 would count as 21.
  const breakLeft = waveBreakClassic ? 0 : Math.max(0, waves.breakLeft(fares.state.elapsed) - 1e-6);
  // The bar holds the shift just cleared full through the break, then starts the next one empty.
  if (shiftBar) {
    const prev = Math.max(1, wave - 1);
    const quotaOf = waves.timed ? timedQuotaFor : quotaFor;
    shiftBar.set(breakLeft > 0
      ? { shift: wave, done: quotaOf(prev), quota: quotaOf(prev), breakSecs: Math.ceil(breakLeft), event: offDutyLabel(), eventClock: offDutyClock(), timer: lunchRush?.timer() ?? santaRun?.timer() ?? letterHunt?.timer() ?? null }
      : { shift: wave, done: cleared, quota: quotaOf(wave), clock, left: clock === null ? null : shiftLeft });
  }
  // The alarm clock's seconds, in the hand as well, while the shift is still short: the clock's own red.
  if (clock !== clockFelt) {
    clockFelt = clock;
    if (clock >= 1 && clock <= SHIFT_TICK && breakLeft <= 0 && cleared < waves.quota() && !fares.state.gameOver) haptic('tick');
  }
  if (breakLeft > 0) {
    waveOnBreak = true;
    const secs = Math.ceil(breakLeft);
    const key = `break/${secs}`;
    if (key === waveHudShown) return;
    waveHudShown = key;
    hud.waveHud.querySelector('.wave-num').textContent = `Shift ${wave} in ${secs}`;
    hud.waveHud.querySelector('.wave-left').textContent = 'Break';
    hud.waveHud.setAttribute('aria-label', `Break: shift ${wave} in ${secs} seconds`);
    return;
  }
  // Before shift 1's clock starts (the opening, a new player's untimed ride) there is nothing to announce yet.
  if (waves.timed && shiftLeft === null) return;
  if (waveOnBreak) {
    waveOnBreak = false;
    if (!fares.state.gameOver) {
      if (shiftStart) shiftStartDue = performance.now() + (wave === startWave && fares.state.delivered > 0 ? FIRST_SHIFT_WAIT : 0);
      else if (waves.timed) callOffPolice();
      if (!shiftStart) shiftCard(`Shift ${wave}`, waves.timed
        ? `${timedQuotaFor(wave)} ${timedQuotaFor(wave) === 1 ? 'rider' : 'riders'} in ${formatRunTime(shiftClockFor(wave))}`
        : `${quotaFor(wave)} riders`);
      haptic('perfect');
    }
  }
  const left = Math.max(0, waves.quota() - cleared);
  const key = `${wave}/${left}`;
  if (key === waveHudShown) return;
  const turned = waveHudShown && !waveHudShown.startsWith(`${wave}/`);
  waveHudShown = key;
  hud.waveHud.querySelector('.wave-num').textContent = `Shift ${wave}`;
  hud.waveHud.querySelector('.wave-left').textContent = `${left} to go`;
  hud.waveHud.setAttribute('aria-label', `Shift ${wave}, ${left} ${left === 1 ? 'rider' : 'riders'} to go`);
  if (turned) {
    hud.waveHud.classList.remove('is-new');
    void hud.waveHud.offsetWidth;
    hud.waveHud.classList.add('is-new');
  }
}

function updateRunTags() {
  if (hud.runs) updateComboTag(hud.runs);
}

// The combo meter (game/combometer.js): the multiplier, "3x", centred on the screen on
// the cash row, with the tailpipe's flame burning sideways out of its left (Tyler, 2026-10-07).
// There is no bar: the meter has no full state worth drawing, since a ×5 run keeps combo'ing.
//
// The flame is the Loco plume's own silhouette (`tongueOutline` in game/locoflame.js) drawn as
// SVG — three nested tongues, four flipbook frames at the plume's 16fps — in Loco orange, growing a
// little and flaring with each whole step. It climbed the drift chain's colours with the multiplier
// (violet, blue, teal, pink) for one build; Tyler: "the colors right now don't work", orange for now.
//
// It only shows above 1x, the baseline (Tyler), and only while a job is in hand. A step up rolls the
// count: the new number slides up from below and pushes the old one out of the top, landing with a
// bounce, the "x" a beat behind it. A hit that breaks the streak shakes it side to side and drops it
// out of sight. A drop-off cashes it in: the meter flies down into the fare's price and multiplies
// it, and the new total flies to the counter (`popComboPayout`).
const COMBO_FLAME = [PALETTE.locoFlameOuter, PALETTE.locoFlameMid, PALETTE.locoFlameCore];
const COMBO_FLAME_STEPS = 4;
const comboFlameTier = (mult) => Math.max(0, Math.min(COMBO_FLAME_STEPS, Math.floor(mult) - 1));

// The SVG, built once. The tongue's u runs right-to-left here — the pipe is at the number and the
// tip licks away to the left — and the view box is the outer tongue's reach in world units,
// FLAME_LEN long by ±0.9 wide (HALF_W × the ruffle, plus the tip's sway), so it keeps the plume's
// proportions.
function comboFlameSvg() {
  const W = 0.9;
  const frames = Array.from({ length: FLAME_FRAMES }, (_, f) => {
    const phase = (f / FLAME_FRAMES) * Math.PI * 2;
    const outline = tongueOutline(phase);
    const paths = FLAME_LAYER_SCALES.map(([len, wide], layer) => {
      const d = outline.map(([u, y], i) =>
        `${i ? 'L' : 'M'}${(FLAME_LEN * (1 - u * len)).toFixed(3)} ${(y * wide).toFixed(3)}`).join('') + 'Z';
      return `<path class="t${layer}" d="${d}"/>`;
    }).join('');
    return `<g class="f" style="animation-delay:${(f * FLAME_FRAME_TIME).toFixed(4)}s">${paths}</g>`;
  }).join('');
  return `<svg class="combo-flame" viewBox="0 ${-W} ${FLAME_LEN} ${2 * W}" preserveAspectRatio="none" aria-hidden="true">${frames}</svg>`;
}

const comboTag = {
  el: null, roll: null, shown: 1, lost: false, landed: false, lingerUntil: 0, hiddenSince: 0, breaking: false,
};
// How long the meter stays up after a drop-off: until `popComboPayout` lifts it off the HUD, which
// it does as soon as the fare's price has popped (~0.56s). This is only the backstop.
const COMBO_LINGER_MS = 1500;
const COMBO_FADE_MS = 350;   // the CSS opacity fade (0.3s) and a frame's margin

function comboCount(mult) {
  const el = document.createElement('span');
  el.className = 'combo-count';
  el.innerHTML = `<span class="combo-num">${formatMult(mult).slice(0, -1)}</span><span class="combo-x">x</span>`;
  return el;
}

/** Show `mult` on the meter: rolled in with a bounce when `roll`, set in place otherwise. */
function setComboCount(mult, roll) {
  const el = comboTag.el;
  const next = comboCount(mult);
  // Out of hiding at 1x there is nothing on screen to push out of the way.
  const fromHidden = el.classList.contains('is-off-job');
  for (const old of comboTag.roll.querySelectorAll('.combo-count:not(.is-leaving)')) {
    if (!roll || fromHidden) { old.remove(); continue; }
    old.classList.add('is-leaving');
    old.addEventListener('animationend', () => old.remove(), { once: true });
  }
  if (roll) next.classList.add('is-entering');
  comboTag.roll.append(next);
  const tier = comboFlameTier(mult);
  el.style.setProperty('--flame-size', String(1 + 0.12 * tier));
  if (roll && tier > comboFlameTier(comboTag.shown)) {
    el.classList.remove('is-flaring');
    void el.offsetWidth;
    el.classList.add('is-flaring');
  }
  comboTag.shown = mult;
}

function updateComboTag(box) {
  // Only on a job — heading to a rider or carrying one (Tyler, 2026-10-07) — and only above 1x,
  // the baseline. A drop-off holds it up for the payout (`lingerUntil`) until `popComboPayout` flies
  // it into the fare; a break holds it up for its own animation. Either way it never shows a 1x.
  const now = performance.now();
  const mult = combo.state.mult;
  let el = comboTag.el;
  if (!el) {
    if (mult === 1) return;
    el = comboTag.el = document.createElement('div');
    el.className = 'combo-meter is-off-job';
    el.innerHTML = `${comboFlameSvg()}<span class="combo-roll"></span>`;
    const [outer, mid, core] = COMBO_FLAME;
    el.style.setProperty('--flame-outer', outer);
    el.style.setProperty('--flame-mid', mid);
    el.style.setProperty('--flame-core', core);
    comboTag.roll = el.querySelector('.combo-roll');
    box.classList.add('is-combo');
    box.append(el);
    comboTag.lost = false;
  }
  if (comboTag.lost && el.classList.contains('is-off-job')) {
    // Lost out of sight (a bump between fares): nothing to shake, just reset it.
    comboTag.lost = false;
    setComboCount(mult, false);
  }
  if (comboTag.lost) {
    // Shake, then drop out of sight. It stays hidden at 1x until the next combo.
    comboTag.lost = false;
    comboTag.breaking = true;
    el.classList.add('is-broken');
    el.addEventListener('animationend', function done(e) {
      if (e.animationName !== 'combo-broken') return;
      el.removeEventListener('animationend', done);
      comboTag.breaking = false;
      el.classList.add('is-off-job');
      comboTag.hiddenSince = performance.now();
      el.classList.remove('is-broken');
      setComboCount(combo.state.mult, false);
    });
    return;
  }
  if (comboTag.breaking) return;
  const lingering = now < comboTag.lingerUntil;
  const shown = lingering || (mult > 1 && fares.job() && !fares.state.gameOver);
  if (shown === el.classList.contains('is-off-job')) {
    // Roll the number in before the fade starts, so a fresh streak arrives already bouncing.
    if (shown && mult !== comboTag.shown) { setComboCount(mult, true); comboTag.landed = false; }
    el.classList.toggle('is-off-job', !shown);
    el.classList.remove('is-cashed');
    if (!shown) comboTag.hiddenSince = now;
  }
  if (mult === comboTag.shown) return;
  // A drop hidden from view (a cash-in) is set in place once the fade is done; one in view waits
  // for the payout to lift it. The count only ever rolls upward.
  if (mult < comboTag.shown && !comboTag.landed) {
    if (!shown && now - comboTag.hiddenSince >= COMBO_FADE_MS) setComboCount(mult, false);
    return;
  }
  comboTag.landed = false;
  setComboCount(mult, true);
}

/**
 * A combo landed: step the meter and say what it added off the roof. Only on a job —
 * on the way to a rider or carrying one — so a stunt done idling between fares builds nothing.
 */
function landCombo(key, tier) {
  if (!fares.job()) return;
  // A thrill seeker aboard who asked for this move names their drop-off (game/specialriders.js).
  // Before the combo's own gates: a landed move counts for them whatever it adds to the meter.
  fares.moveLanded(key);
  const landed = combo.land(key, tier);
  if (landed?.added > 0) comboTag.landed = true;
  if (landed?.added > 0) popLabel(`${landed.label} ${formatMult(landed.mult)}`, 'run-combo');
}

/**
 * The taxi broke something, for a thrill seeker who asked for smashing (game/specialriders.js). Everything
 * that breaks counts, whether or not it is a combo: a bench is, a second café table is. Bumping traffic is
 * not, which would be paying the player to lose HP; a car flattened or landed on is.
 *
 * `gap` is for what breaks a length at a time (a fence, the graveyard wall, a flatbed's crates): hits of one
 * `kind` closer together than that are one thing smashed.
 */
const SMASH_RUN = 1;
const smashedAt = new Map();
function smashed(kind, gap = 0) {
  if (fares.state.gameOver) return;
  const now = fares.state.elapsed;
  // Either way round: `elapsed` starts again with a new run.
  const again = Math.abs(now - (smashedAt.get(kind) ?? -Infinity)) < gap;
  smashedAt.set(kind, now);
  if (!again) fares.moveLanded('smash');
}

// Light one ring per rider let go on the kerb (see MAX_STRIKES). The newest pops, so the HUD answers
// the rider storming off on the same frame.
function showStrikes(count) {
  if (ratingOn) showRating(count);
  // Kept current even while hidden: survival shows the rings whatever the rating says
  // (`showWaveHud`), and can show them mid-run.
  if (!hud.strikes) return;
  const marks = hud.strikes.querySelectorAll('.strike');
  marks.forEach((mark, k) => {
    const used = k < count;
    mark.classList.toggle('is-used', used);
    if (k === count - 1) {
      mark.classList.remove('is-new');
      void mark.offsetWidth;
      mark.classList.add('is-new');
    }
  });
  const left = MAX_STRIKES - count;
  hud.strikes.setAttribute('aria-label', count === 0 ? 'No riders lost'
    : `${count} ${count === 1 ? 'rider' : 'riders'} lost, ${left} to go`);
}

// The same count as a star rating (see RATING_START): a star off per strike, the new number
// dropping in, and red once one more miss would end the run.
function showRating(count) {
  if (!hud.rating) return;
  const rating = ratingFor(count);
  const text = rating.toFixed(1);
  const num = hud.rating.querySelector('.rating-num');
  if (num.textContent === text) return;
  num.textContent = text;
  hud.rating.classList.toggle('is-last', rating - 1 <= RATING_FLOOR);
  hud.rating.classList.remove('is-drop');
  void hud.rating.offsetWidth;
  hud.rating.classList.add('is-drop');
  hud.rating.setAttribute('aria-label', `Rating ${text} stars`);
}
// The rating row is off the HUD for now (Tyler, 2026-10-20) — the rating still counts, and still
// fires you at RATING_FLOOR, it just isn't drawn. `?stars=classic` puts it back under the cash.
const starsShown = new URLSearchParams(window.location.search).get('stars') === 'classic';
if (hud.strikes) hud.strikes.hidden = ratingOn;
if (hud.rating) hud.rating.hidden = !ratingOn || !starsShown;

// The counter lags the payout on purpose: the flying "$X" rises off the taxi, travels to the HUD,
// and only when it lands does the total tick up — so the payout has a visible path from the world
// into the counter rather than a number silently changing in the corner.
let shownMoney = 0;
let moneyRoll = null;
// The pile of notes beside the counter (game/cashstack.js). Fed `shownMoney`, so it moves with the
// digits, and swung by the taxi's cornering in `tick`.
const cashStack = cashStackOn() && hud.money?.parentElement
  ? createCashStack(hud.money.parentElement, { reducedMotion: reducedMotion() }) : null;

/** A world point in viewport pixels. The one place the NDC-to-pixels arithmetic lives. */
function projectToScreen(x, y, z) {
  return projectThrough(camera, x, y, z);
}

/** projectToScreen with the camera shake left out (`steady` in game/camera.js). */
function projectSteady(x, y, z) {
  return projectThrough(controller.steady, x, y, z);
}

function projectThrough(cam, x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(cam);
  return {
    x: (v.x * 0.5 + 0.5) * viewport.width(),
    y: (-v.y * 0.5 + 0.5) * viewport.height(),
  };
}

/**
 * Which way a collected box should leave the world: from where it stands on screen toward the cargo
 * dock's centre, in pixels with y down (game/parcels.js turns it back into a ground direction).
 *
 * Measured off the dock's *resting* box rather than its live one. Mid-entrance, or with the bottom
 * row slid away (`hud-away`), the dock is translated up to 200% of its height off the bottom edge
 * (index.html), and aiming at that would point the box at somewhere it is not going to be. The
 * `offset*` box ignores transforms and `translate` alike, so it is where the dock rests, and for a
 * `position: fixed` element it is measured from the viewport's origin — the same frame
 * `projectToScreen` answers in. A dock that is not laid out at all (shot mode's `display: none`)
 * measures 0×0 and answers null, which takes the module's own down-and-right.
 */
function towardCargoDock(x, y, z) {
  const dock = document.getElementById('cargo-dock');
  if (!dock || dock.offsetWidth === 0) return null;
  const p = projectToScreen(x, y, z);
  return {
    x: dock.offsetLeft + dock.offsetWidth / 2 - p.x,
    y: dock.offsetTop + dock.offsetHeight / 2 - p.y,
  };
}

/**
 * Could the player be looking at world point (x, z)? On screen, or within `margin` world units of its
 * edge — enough for a car's length and the light bar standing up off its roof. For anything that
 * wants to take a car off the map without being seen doing it (game/robbery.js).
 */
function inShot(x, z, margin = 6) {
  const p = projectToScreen(x, 0, z);
  const m = margin * viewport.height() / (2 * controller.viewZoom());
  return p.x > -m && p.x < viewport.width() + m && p.y > -m && p.y < viewport.height() + m;
}

// The run's closing iris (see `irisClassic`). Built here, beside the projection it centres itself with.
const iris = irisClassic ? null : createIris({
  // A tap on the iris is a tap past the replay too, when it is closing over one.
  onSkip: () => { if (replay?.active()) skipReplay(); },
  project: projectToScreen,
  pxPerUnit: () => viewport.height() / (2 * controller.viewZoom()),
  size: () => ({ width: viewport.width(), height: viewport.height() }),
});
function reducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Screen position of the taxi, for anchoring the earnings pop. */
function taxiScreenPos() {
  return projectToScreen(traffic.taxi.x, 1.4, traffic.taxi.z);
}

/**
 * Centre of the Punch It pill, and the radius of a circle that clears it. The sparks go to the
 * fuel meter (`fuelScreenPos`) and only come here when it can't be measured. Read fresh on every call rather than cached, because the pill's own fill flutter
 * scales it and a resize moves it.
 */
function boostScreenPos() {
  if (!boostButton) return null;
  const r = boostButton.getBoundingClientRect();
  // A hidden pill measures 0×0 — shot mode and the run-end blackout both hide it. Null rather than
  // a rect at the origin, or a delivery landing next to a crash fires its sparks at the top-left
  // corner of the screen.
  if (!r.width) return null;
  return {
    x: r.left + r.width / 2,
    y: r.top + r.height / 2,
    // Half the pill's diagonal plus a margin, so the clear centre of a pool sitting on it leaves
    // some air around the outline rather than cropping it at the border.
    r: Math.hypot(r.width, r.height) / 2 + 20,
  };
}

/**
 * The robbery's cop car nearest the bank's door — the one dispatch's call is pinned on (see
 * game/radio.js). Read when the call goes out, 1.5s after the police come on, so they are already on
 * the road; null if there is no robbery or no cop to point at.
 */
function copNearestBank() {
  const door = robbery?.site.door;
  if (!door) return null;
  let best = null;
  let bestD = Infinity;
  for (const cop of traffic.policeCars) {
    if (cop.patrol) continue;
    const d = Math.hypot(cop.x - door.x, cop.z - door.z);
    if (d < bestD) { bestD = d; best = cop; }
  }
  return best;
}

/** The top of the gas pedal, where the tutorial's Loco Mode bubble points. Null while hidden. */
function gasPedalTop() {
  const r = boostButton?.getBoundingClientRect();
  if (!r?.width) return null;
  return { x: r.left + r.width / 2, y: r.top };
}

/**
 * Where a delivery's boost sparks land: the crown of the fuel gauge arcing over the gas pedal,
 * since that is what they fill. The track's box is the whole arc, so its top edge is the crown.
 * Falls back to the pedal when the meter isn't measurable, so a flight always has somewhere to go.
 */
function fuelScreenPos() {
  const arc = boostMeterEl?.querySelector('.boost-track');
  const r = arc?.getBoundingClientRect();
  if (!r?.width) return boostScreenPos();
  return { x: r.left + r.width / 2, y: r.top + 3, r: r.width / 2 + 20 };
}

/** Where a payout pops: the middle of the screen, a little above centre so it clears the pedals' row of thumbs. */
function payoutScreenPos() {
  return { x: viewport.width() / 2, y: viewport.height() * 0.42 };
}

/** Centre of the money counter in viewport coordinates — the flight's target. */
function counterScreenPos() {
  // Anchor on the `.money` wrapper rather than the `#money` span so the flight lands on the
  // whole "$X" unit, `$` prefix and all, rather than just the digits.
  const box = hud.money?.parentElement;
  if (!box) return null;
  const r = box.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * Roll the counter from its current value to `target`. Uses rAF rather than a CSS tween so a
 * second delivery landing mid-roll simply re-aims the same animation at the new total instead of
 * two counters racing. The bump class is toggled off then on across a reflow, because a class that
 * stays put doesn't re-fire the keyframe.
 *
 * **It rolls both ways.** This used to snap on any `delta <= 0`, which was safe only while nothing
 * in the game could take money *off* the player: the burger's counter charge (`BURGER_PRICE`) is
 * the first thing that can, and left alone it would have landed as digits silently dropping — the
 * exact side effect the two-phase flight exists to prevent. Same tween, same rate, and the bump
 * carries the sign: green for money arriving, red for money leaving.
 *
 * `up` is the *event's* sign and not the roll's, which are not the same question. The roll is aimed
 * at whatever the total is now, so a charge landing while a payout is still in the air computes a
 * positive delta and would otherwise bump green for money the player just spent. What the counter
 * is reacting to is the thing that flew into it, and only the caller knows which that was.
 */
function rollMoneyTo(target, up = true, ms = 0) {
  if (!hud.money) return;
  if (moneyRoll) cancelAnimationFrame(moneyRoll);
  const from = shownMoney;
  const delta = target - from;
  if (delta === 0) { hud.money.textContent = String(target); return; }
  // ~50ms per dollar so a $8 tick reads as a quick bump and a $35 one as a longer roll, clamped so
  // neither extreme feels wrong.
  // A payout's bills pass their own: the digits climb for as long as bills are still landing.
  const dur = Math.max(ms, Math.min(700, Math.max(240, Math.abs(delta) * 50)));
  const t0 = performance.now();
  const step = (now) => {
    // A frame's timestamp can be earlier than the call that asked for it, which rolled below zero.
    const t = Math.max(0, Math.min(1, (now - t0) / dur));
    const eased = 1 - (1 - t) * (1 - t);
    shownMoney = Math.round(from + delta * eased);
    hud.money.textContent = String(shownMoney);
    cashStack?.setMoney(shownMoney, target);
    if (t < 1) moneyRoll = requestAnimationFrame(step);
    else { shownMoney = target; moneyRoll = null; }
  };
  moneyRoll = requestAnimationFrame(step);
  // Bump the whole "$X" unit — the `$` prefix lives on the parent — so the payout registers as one
  // visual event rather than just a digit changing. Toggle off / reflow / on to re-fire keyframes,
  // and drop the other direction's class while doing it: the two keyframes animate the same two
  // properties, so a leftover class would let a charge finish on the colour of a payout.
  const bump = hud.money.parentElement;
  if (bump) {
    bump.classList.remove('money-bumped', 'money-charged');
    void bump.offsetWidth;
    bump.classList.add(up ? 'money-bumped' : 'money-charged');
  }
}

/**
 * The flying number: it pops in the middle of the screen and flies up into the counter.
 *
 * It flew off the taxi at first, which put it wherever the car happened to be — and with a run
 * bonus's three steps in a row, that was a lot of reading done over the busiest part of the map.
 * Then it popped just under the counter, which was tidy and easy to miss. The middle of the screen
 * is where the eye can find it every time, and the combo cash-in lands in the same place
 * (`payoutScreenPos`, `popComboPayout`).
 *
 * Negative is a **charge** — the burger's `BURGER_PRICE` and the depot's `REPAIR_PRICE`. It takes the same
 * flight rather than one of its own, because it is the same claim: this is what moved the counter.
 * What changes is the sign, the colour (red, `.is-charge`) and nothing else — including the
 * direction, which stays up into the counter. A charge flown out of the counter would read as the
 * player being *given* something.
 *
 * `to` sends it somewhere else instead, read at the moment of the flight: a street race lost pays
 * the racer, so the money flies to the car (Tyler) and the counter only rolls once it has gone.
 */
function popEarning(amount, to = null) {
  const counter = counterScreenPos();
  const start = payoutScreenPos();
  const el = document.createElement('div');
  el.className = amount < 0 ? 'earning is-charge' : 'earning';
  el.textContent = amount < 0 ? `−$${-amount}` : `$${amount}`;
  el.style.left = `${start.x}px`;
  el.style.top = `${start.y}px`;
  document.body.append(el);

  // Phase 1: pop in and hold a beat, long enough to read the amount.
  const rise = el.animate([
    { opacity: 0, transform: 'translate(-50%, -50%) translateY(10px) scale(0.7)' },
    { opacity: 1, transform: 'translate(-50%, -50%) translateY(0)    scale(1.12)', offset: 0.35 },
    { opacity: 1, transform: 'translate(-50%, -50%) translateY(0)    scale(1)' },
  ], { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });

  rise.onfinish = () => {
    if (amount > 0 && !to && burstIntoBills(el, amount)) return;
    // The target is resolved *at launch* rather than baked into a CSS keyframe, so a window resize
    // between deliveries still aims each flight at where the counter actually is now — and a car
    // flown to is wherever it has driven to by then.
    const target = to?.() ?? counter ?? { x: start.x, y: start.y - 74 };
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    // Phase 2: fly to the counter and shrink, landing on top of it. Slight scale-down at the
    // end so the flight has a target rather than a vague fade-in-the-middle.
    const fly = el.animate([
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
      { opacity: 0, transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(0.55)` },
    ], { duration: 380, easing: 'cubic-bezier(0.42, 0, 0.58, 1)', fill: 'forwards' });
    fly.onfinish = () => {
      el.remove();
      rollMoneyTo(fares.state.money, amount >= 0);
    };
  };
}

/**
 * A payout's number comes apart into banknotes that fly up and land on the pile beside the counter
 * (`burst` in game/cashstack.js), wiped off left to right as they leave it, and the digits roll while
 * they land. False when there is no pile to fly to (`?cashstack=classic`, reduced motion, a hidden
 * HUD), and the number makes the trip itself.
 */
function burstIntoBills(el, amount) {
  const r = el.getBoundingClientRect();
  const ms = cashStack?.burst(
    { left: r.left, top: r.top + r.height / 2, width: r.width }, amount, fares.state.money,
    (rest) => rollMoneyTo(fares.state.money, true, rest),
  ) ?? 0;
  if (!ms) return false;
  // Negative insets: the outline is painted outside the box, and an inset of 0 would shave it.
  el.animate([{ clipPath: 'inset(-20% -20% -20% -20%)' }, { clipPath: 'inset(-20% -20% -20% 110%)' }],
    { duration: ms, fill: 'forwards' }).onfinish = () => el.remove();
  return true;
}

/**
 * A word rising off the taxi and fading where it is — the getaway's "Checkpoint 1/2", a combo's
 * "Big Air 3x". The first half of `popEarning`'s flight with no counter to land on, since nothing
 * is being paid.
 *
 * Labels take turns (Tyler, 2026-10-19: Big Air landing on a roadworks barricade drew "Big Air" and
 * "Stuntman" on top of each other, since both start at the taxi on the same frame). One that
 * arrives while another is up waits until that one has been readable for LABEL_HOLD_MS, then
 * clears it with a quick fade and takes its place, so a pile-up reads in order without the last
 * word turning up seconds after the move. A lone label still plays its whole 1.9s.
 *
 * Both were 1400/700 until Tyler, 2026-10-25: "shown just a little too fast". The pop and the fade
 * are fixed at 420ms and 350ms, so the extra half second all goes on the steady hold between them:
 * a lone label now sits still and readable for 1130ms rather than 630ms.
 */
const LABEL_RISE_MS = 1900;
const LABEL_HOLD_MS = 1000;  // well past the pop's 420ms peak, long enough to read "Crushin' It 4x"
const LABEL_CLEAR_MS = 140;
const labelQueue = [];
let labelUp = null;          // { el, rise, at } — the one on screen
let labelTimer = 0;

/**
 * @param ms   how long it rises for, `LABEL_RISE_MS` unless the caller wants it held longer
 * @param at   `() => {x, y}` to anchor at instead of the taxi — the race's count stands in one place,
 *             where a taxi still easing in under the camera walked its digits sideways
 */
function popLabel(text, cls = '', ms = LABEL_RISE_MS, at = null) {
  labelQueue.push({ text, cls, ms, at });
  pumpLabels();
}

function pumpLabels() {
  if (!labelQueue.length) return;
  if (labelUp) {
    const wait = LABEL_HOLD_MS - (performance.now() - labelUp.at);
    if (wait > 0) {
      clearTimeout(labelTimer);
      labelTimer = setTimeout(pumpLabels, wait);
      return;
    }
    clearLabel(labelUp);
  }
  showLabel(labelQueue.shift());
  if (labelQueue.length) labelTimer = setTimeout(pumpLabels, LABEL_HOLD_MS);
}

function clearLabel(up) {
  const { el, rise } = up;
  rise.pause();
  el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }],
    { duration: LABEL_CLEAR_MS, fill: 'forwards' }).onfinish = () => el.remove();
  if (labelUp === up) labelUp = null;
}

function showLabel({ text, cls, ms = LABEL_RISE_MS, at = null }) {
  const start = at?.() ?? taxiScreenPos();
  const el = document.createElement('div');
  el.className = `earning is-label ${cls}`;
  el.textContent = text;
  el.style.left = `${start.x}px`;
  el.style.top = `${start.y}px`;
  document.body.append(el);
  const rise = el.animate([
    { opacity: 0, transform: 'translate(-50%, -50%) translateY(4px)   scale(0.8)' },
    // The pop and the fade keep fixed timings (420ms up, 350ms out) whatever `ms` is, so a
    // label held longer holds rather than rising in slow motion.
    { opacity: 1, transform: 'translate(-50%, -50%) translateY(-26px) scale(1.06)', offset: 420 / ms },
    { opacity: 1, transform: 'translate(-50%, -50%) translateY(-34px) scale(1)', offset: 1 - 350 / ms },
    { opacity: 0, transform: 'translate(-50%, -50%) translateY(-44px) scale(1)' },
  ], { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
  const up = { el, rise, at: performance.now() };
  labelUp = up;
  rise.onfinish = () => {
    el.remove();
    if (labelUp === up) labelUp = null;
  };
}

/**
 * A drop-off paid at the combo meter. The fare's own price pops mid-screen as usual and
 * holds; the meter lifts off the HUD and flies down into it, the price punches and rolls up to the
 * multiplied total, and that total flies into the counter (Tyler, 2026-10-07: "combine with the
 * cash and multiply it when it hits"). One number travels the whole way, so the payout reads as
 * price × meter rather than the Perfect Run's price, label, extra.
 *
 * The meter that flies is a copy: the real one is hidden the frame it leaves (`is-cashed`), and on
 * a whole-run meter (`?combo=run`), which a drop-off does not empty, it simply stays where it is.
 */
const COMBO_FLY_MS = 420;
const COMBO_TALLY_MS = 520;
function popComboPayout(fare) {
  const base = fare.basePay;
  const total = fare.value;
  const mult = fare.runs[0].mult;
  const start = payoutScreenPos();
  const el = document.createElement('div');
  el.className = 'earning';
  el.textContent = `$${base}`;
  el.style.left = `${start.x}px`;
  el.style.top = `${start.y}px`;
  document.body.append(el);
  const at = (scale, dy = 0) => `translate(-50%, -50%) translateY(${dy}px) scale(${scale})`;
  const flyHome = () => {
    if (burstIntoBills(el, total)) return;
    const target = counterScreenPos() ?? { x: start.x, y: start.y - 74 };
    el.animate([
      { opacity: 1, transform: at(1) },
      { opacity: 0, transform: `translate(-50%, -50%) translate(${target.x - start.x}px, ${target.y - start.y}px) scale(0.55)` },
    ], { duration: 380, easing: 'cubic-bezier(0.42, 0, 0.58, 1)', fill: 'forwards' }).onfinish = () => {
      el.remove();
      rollMoneyTo(fares.state.money);
    };
  };
  const tally = () => {
    haptic('perfect');
    el.classList.add('run-combo');
    el.animate([
      { transform: at(1) },
      { transform: at(1.45), offset: 0.18 },
      { transform: at(0.92), offset: 0.45 },
      { transform: at(1.06), offset: 0.7 },
      { transform: at(1) },
    ], { duration: COMBO_TALLY_MS, easing: 'ease-out', fill: 'forwards' });
    const t0 = performance.now();
    const roll = (now) => {
      const t = Math.min(1, (now - t0) / COMBO_TALLY_MS);
      el.textContent = `$${Math.round(base + (total - base) * (1 - (1 - t) ** 3))}`;
      if (t < 1) requestAnimationFrame(roll);
      else setTimeout(flyHome, 380);
    };
    requestAnimationFrame(roll);
  };
  el.animate([
    { opacity: 0, transform: at(0.7, 10) },
    { opacity: 1, transform: at(1.12), offset: 0.35 },
    { opacity: 1, transform: at(1) },
  ], { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }).onfinish = () => {
    // Lift the meter off the HUD. Measured now rather than at the drop-off: it may have moved.
    const meter = comboTag.el;
    const from = meter && !meter.classList.contains('is-off-job') ? meter.getBoundingClientRect() : null;
    if (!from?.width) { tally(); return; }
    const fly = meter.cloneNode(true);
    fly.classList.remove('is-flaring', 'is-cashed');
    fly.classList.add('combo-fly');
    for (const old of fly.querySelectorAll('.combo-count')) old.remove();
    fly.querySelector('.combo-roll').append(comboCount(mult));
    fly.style.left = `${from.left}px`;
    fly.style.top = `${from.top}px`;
    document.body.append(fly);
    if (combo.scope === 'meter') {
      comboTag.lingerUntil = 0;
      meter.classList.add('is-cashed');
    }
    // Aim the count — the right-hand part of the meter, past the flame — at the price's centre.
    const roll = fly.querySelector('.combo-roll').getBoundingClientRect();
    const dx = start.x - (roll.left + roll.width / 2);
    const dy = start.y - (roll.top + roll.height / 2);
    fly.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 24}px) scale(1.25)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.6)`, opacity: 0.2 },
    ], { duration: COMBO_FLY_MS, easing: 'cubic-bezier(0.5, 0, 0.75, 0.4)', fill: 'forwards' }).onfinish = () => {
      fly.remove();
      tally();
    };
  };
}

/**
 * Push the world half of the difficulty curve into the sim: more traffic, and a police patrol
 * that comes round more often.
 *
 * A pinned `?cars=N` opts out of the density ramp entirely — the pool was sized to that number, so
 * `setCarCount` has nowhere to grow into anyway, but saying so here is what makes it a decision
 * rather than an accident.
 */
function applyWorldPressure() {
  const delivered = fares.state.delivered;
  if (pinnedCars === null) {
    // A timed shift holds the road at one number of vehicles, its cops and robo-taxis among them
    // (shiftplan.js `carsFor`).
    if (wavesOn() && waves.timed && !PLAN_CLASSIC) {
      traffic.fitCarCount(carsFor(difficulty.openingCars(), patrolsOut(),
        (robotaxis ? shiftFleet()?.count ?? 0 : 0) + (paparazzi?.room() ?? 0)));
    } else traffic.setCarCount(difficulty.carCount(delivered));
  }
  patrol.setCooldownRange(difficulty.policeCooldown(delivered));
}

/** Total seconds as `m:ss` + a trailing `s`, e.g. `1:03s` — the run-end screen's Time stat. */
function formatRunTime(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const secs = total % 60;
  return `${Math.floor(total / 60)}:${String(secs).padStart(2, '0')}`;
}

/**
 * Whether this run is allowed onto the high-score table.
 *
 * Not every run is the same game. A pinned difficulty, a pinned car count, a fare clock dragged
 * around in the ⚙️ panel or a shot-mode framing all change what a dollar is worth, and a table with
 * a tuning session sitting at the top of it is worth nothing to the player who earned row two
 * honestly. Every one of these is already a signal the game keeps for its own reasons; this just
 * reads them together.
 *
 * The stats still show on an unranked run — it happened, and it is still worth a curtain call. It
 * simply isn't recorded, and the screen goes straight from the tally to Play again.
 */
function isRankedRun() {
  // `difficulty.getPinned()` rather than `getDifficultyPin()`: the URL flag is only one of the two
  // ways the curve gets pinned, and the ⚙️ panel's slider — the one anybody actually reaches for —
  // calls `pinDifficulty` directly without touching the URL. Reading the live state catches both.
  // A shift pinned to any length but the shipped one is a different-sized run on the same table.
  // `?god` is a test mode, not a score: a run nothing can end never goes on the table or to Game Center.
  // Nor does one that shopped at the settings page's $1 store.
  return !shot && !GOD && !GETAWAY_NOW && !settings.get().dollarStore && pinnedCars === null && difficulty.getPinned() === null && !isFareClockPinned() && startWave === 1
    && (shiftSeconds === null || shiftSeconds === (today?.seconds ?? SHIFT_SECONDS));
}

/**
 * Offer the finished run to the table and build what the run-end screen needs to show it.
 *
 * Returns `null` when there is nothing to show — an unranked run, or a browser with no storage,
 * where an empty "Leaderboard" heading would be a promise the game cannot keep.
 */
function collectScores() {
  if (!isRankedRun()) return null;
  const s = fares.state;
  const result = shiftScores.record({
    cash: s.money + s.invested,
    fares: s.delivered,
    seconds: s.elapsed,
    shift: difficulty.shiftFor(s.delivered).name,
  });
  if (!result.entries.length) return null;
  return {
    entries: result.entries,
    rank: result.rank,
    id: result.id,
    name: lastName(),
    onName: result.setName,
  };
}

/**
 * Send a finished Arcade run's cash to Game Center (util/gamecenter.js), in the app only. Arcade
 * alone (Tyler, 2026-11-21): a Story day is a fixed shift with a target, a different game to rank.
 * Held to the same terms as the local table (`isRankedRun`), minus demo mode, which scripts its run.
 * No cap on the score and no cheat checks yet, by choice — the plan is for Arcade itself to get a
 * limit that stops a run going on for ever.
 */
function submitArcadeRun(s) {
  if (runMode !== 'arcade' || today !== null || shiftSeconds !== null) return;
  if (!isRankedRun() || demo.on()) return;
  submitArcadeScore(s.money + s.invested);
}

/** The run ends on the front page (game/frontpage.js). */
function showPaper(s, highlights) {
  // The city as it stands, before the reel has the canvas; an iris in front of it is CSS, and stays out of the copy.
  renderFrame();
  const city = copyFrame();
  const ranked = collectScores();
  // An unranked run still sees the table it is not on.
  const table = ranked?.entries ?? shiftScores.load();
  runEndCard = showFrontPage(hud.banner, {
    news: runNews(s, ranked),
    shift: waves.state.wave,
    riders: s.delivered,
    cash: s.money + s.invested,
    scores: table.length ? { ...ranked, entries: table } : null,
    city,
    fromBlack: Boolean(iris?.done()),
    photo: printPhoto(snapshot?.photo()),
    reel: highlights ? reelFrame.node : null,
    share: highlights ? reelShare?.button() ?? null : null,
    onRetry: () => { if (!showUnlockedMoves(playAgain)) playAgain(); },
    onMenu: quitToTitle,
    onReady: musicFadeClassic ? null : () => sfx?.fadeOutMusic(MUSIC_FADE_AT_HINT),
  });
  document.body.classList.add('game-over');
  if (musicFadeClassic) sfx?.fadeOutMusic();
}

function updateHud(dt) {
  const s = fares.state;
  updateRunTags();
  showShiftClock(s.shiftLeft);
  showWaveHud();
  showDayGoal(s.money);
  if (!dayAnnounced && runBegun && !s.gameOver && (!opening || opening.phase() === 'done')) announceDay();

  if (s.gameOver && hud.banner && hud.banner.hidden) {
    // Every ending holds the banner while its own closing beat plays — CRASH_BANNER_DELAY for the
    // blast, BUST_BANNER_DELAY for the pull-in on a bust, TIMEOUT_BANNER_DELAY for the pull-in on the corner a
    // fare's clock ran out on. All three are wallclock, so the slow-mo doesn't stretch the wait.
    // `crashBannerAt` is null only for a run ended from outside the game (the console hook), which
    // has nothing to wait for.
    updateFailStrip();
    if (crashBannerAt !== null && performance.now() < crashBannerAt) return;
    const paper = Boolean(printer) && frontPageOn();
    // The iris closes on the ending first, and the card comes up on its black. Wall time, read here
    // rather than passed in: `dt` is the dilated one, and the iris is not part of the world.
    // Skipped under reduced motion, and for a run ended from the console with nothing to look at.
    // A wreck's iris has usually closed already, on the replay's last cut (see the replay block in
    // `frame()`); this carries on from wherever it got to — a replay tapped past early, a bust and
    // a timeout start it here from open.
    // Nor for a missed shift that ends on the front page: the city is what the paper lands on.
    if (iris && !iris.done() && (irisSpot || endSpot) && !reducedMotion() && !(paper && s.shiftMissed)) {
      if (!iris.active()) {
        // Just short: from the gap to the empty ring at the end of it.
        if (nearMiss) { endSpot = nearMiss.ring; endZoom = TIMEOUT_ZOOM; nearMissCard.leave(); }
        iris.start(irisSpot ?? { ...endSpot, y: 0.6 });
      }
      else iris.tick();
      // The still, on the first frame the circle is down on its subject. Drawn again here so the
      // frame is in the buffer to be read; the iris itself is CSS, so it is not in the picture.
      if (snapshot && iris.held() && snapshot.rank() < PHOTO.HOLD) {
        renderFrame();
        grabIrisHold();
      }
      if (!iris.done()) return;
    }
    // A bust or a firing has no impact to pick a frame from: its print is the frame its pull-in
    // ended on, drawn again here so it is in the buffer to be read.
    if (snapshot && !snapshot.photo()) {
      renderFrame();
      snapshot.grab(PHOTO.END);
    }
    const dayLine = closeDay(s);
    submitArcadeRun(s);
    // The run's highlights, if it left any: whatever was still being copied off the tape, finished.
    shelf?.flush(simClock);
    const highlights = Boolean(shelf?.clips().length || shelf?.pending());
    if (highlights && !reducedMotion()) reelAt = performance.now() + (paper ? PAPER_REEL_DELAY : REEL_DELAY);
    if (paper) { showPaper(s, highlights); return; }
    runEndCard = showRunEnd(hud.banner, {
      reel: highlights ? reelFrame.node : null,
      title: s.failTitle,
      reason: dayLine ? `${s.failReason} ${dayLine}` : s.failReason,
      // What the run paid, which is what it is ranked on; the highest the combo meter got; and how
      // long it lasted. Fares and Shift were cut (Tyler, 2026-10-06): with every rider's clock
      // budgeted off the work it takes, both mostly restate Time, and four rows of near-synonyms
      // buried the one number the table sorts by. Max combo is not one of those — it is the only
      // row about *how* the run was driven — so it went back in (Tyler, 2026-10-21). It counts in
      // tenths because the roll is integer, and floors at 1x so it climbs from where the meter
      // starts rather than from 0x; a run that never landed a combo says 1x rather than dropping
      // the row, so the card is the same shape every time.
      stats: [
        // Earned, whatever of it went to the garage: the table ranks it and the day was judged on it.
        { label: 'Cash', value: s.money + s.invested, format: (n) => `$${n}` },
        // Cash counts up; these two are typed out (Tyler, 2026-10-23) — a combo or a clock rolling
        // up from zero says nothing the final figure doesn't.
        { label: 'Max combo', value: Math.round(combo.state.best * 10), format: (n) => formatMult(Math.max(1, n / 10)), reveal: 'type' },
        // A shift is always the same length, so Time says nothing there and the riders take its
        // row: with the clock fixed, how many rides fit in it is the other half of how it went.
        // Survival's measure is how deep the run got; Time mostly restates it.
        wavesOn() && s.shiftLeft === null
          ? { label: 'Shift', value: waves.state.best, format: (n) => `${n}`, reveal: 'type' }
          : s.shiftLeft === null
          ? { label: 'Time', value: s.elapsed, format: formatRunTime, reveal: 'type' }
          : { label: 'Rides', value: s.delivered, format: (n) => `${n}`, reveal: 'type' },
      ],
      // Recorded here rather than the moment the run ended, so the write happens on the frame the
      // screen is actually built — every ending holds this block for a beat, and a score saved
      // during that hold would be sitting in storage before the player had been told the run was
      // over.
      scores: collectScores(),
      onRetry: playAgain,
      retryLabel: retryLabel(s),
      // What the run unlocked, after the table and before the button. The tap that closes the card
      // starts the next run rather than going back to the table (Tyler, 2026-10-25: "progress to
      // start a new game after this and not show the leaderboard again") — the table has already
      // been read once, and the card's own "Tap to continue" is the run-end screen's. Under
      // `?moveexit=classic` the card closes back onto the table and its Play again.
      finale: (done) => showUnlockedMoves(moveExitClassic ? done : playAgain),
      photo: snapshot?.photo() ?? null,
      // A cut of the closing shot under the title, rather than a print over it.
      photoStill: !irisClassic,
      footHint: !gameOverClassic,
      statCount: !statCountClassic,
      tapRetry: !playAgainClassic,
      fit: !runEndFitClassic,
      // The song plays on under the stats and goes when the card starts waiting on the player
      // (Tyler, 2026-10-23: "a little bit of music in the game over state"). A tap that skips the
      // count brings the hint, and the fade, forward with it.
      onStatsShown: musicFadeClassic ? null : () => sfx?.fadeOutMusic(MUSIC_FADE_AT_HINT),
    });
    document.body.classList.add('game-over');
    if (musicFadeClassic) sfx?.fadeOutMusic();
  }
}

// Has the paused still been drawn? See the pause branch of `tick`.
let stillDrawn = false;
let stillRatio = 0;             // the pixel ratio it was drawn at
// Through the viewport's own change feed rather than `window.resize`: an iOS cold-start settle —
// the screen's true height arriving a few hundred ms after launch — changes the measurement
// without ever firing a resize event, and the canvas has to follow it or the game keeps the
// dead strip the settle just revealed.
viewport.onChange((w, h) => {
  if (!filming) renderer.setSize(w, h);
  if (reelSmall !== null) sizeForReel();
  stillDrawn = false;
  controller.resize(aspect());
});

// --- Crazy taxi button ------------------------------------------------------

const boostButton = document.getElementById('boost');
// The same fuel, read out on a gauge arc over the gas button (see #boost-meter in index.html). It
// takes the pedal's classes and variables verbatim, so the two can never disagree about the tank.
const boostMeterEl = document.getElementById('boost-meter');

// A drop-off is the only thing that ever puts fuel in the tank (see game/boost.js), so the pour is
// the reward animation and it gets three layers: the bar overruns its new mark and eases back, the
// pill pulses yellow the whole time fuel is arriving, and a blurred bright edge rides the front of
// the fill. game/boostmeter.js owns the timing of all three; this just hands it the clock and the
// fuel level and paints what comes back onto three CSS variables.
const boostMeter = createBoostMeter();

// The gauge is a filled band, so it is geometry rather than a stroke (game/fuelarc.js): the track
// is drawn once and the fuel re-outlined whenever the level moves by more than a hair — a pour or a
// burn changes it every frame, a parked tank not at all.
const fuelTrack = boostMeterEl?.querySelector('.boost-track');
const fuelFill = boostMeterEl?.querySelector('.boost-fill');
const fuelEdge = boostMeterEl?.querySelector('.boost-edge');
const fuelGlint = boostMeterEl?.querySelector('.boost-glint');
fuelTrack?.setAttribute('d', fuelBandPath(0, 1, FUEL_RIM));
let fuelDrawn = -1;
function drawFuelArc(level) {
  if (!fuelFill || Math.abs(level - fuelDrawn) < 0.0005) return;
  fuelDrawn = level;
  fuelFill.setAttribute('d', fuelBandPath(0, level));
  const front = fuelFrontAt(level);
  fuelEdge.setAttribute('cx', front.x.toFixed(2));
  fuelEdge.setAttribute('cy', front.y.toFixed(2));
  // Twice the band's half-width: the gradient's solid core is the band, the rest is its halo.
  fuelEdge.setAttribute('r', front.w.toFixed(2));
  // The glint across the front. Off on an empty tank, where there is no front to mark — a white
  // tick sitting on the bare track at the empty end would read as fuel.
  if (fuelGlint) {
    // An attribute rather than `.hidden`, which is an HTMLElement property and a no-op on SVG.
    fuelGlint.toggleAttribute('hidden', level < 0.01);
    const g = fuelGlintAt(level);
    for (const k of ['x1', 'y1', 'x2', 'y2']) fuelGlint.setAttribute(k, g[k].toFixed(2));
  }
}

// The fuse flame (index.html, "The fuse flame"): the tailpipe's tongue burning off the fuel's front,
// in Loco orange. Built once — four frames of three nested tongues,
// cycled by CSS like the combo meter's — and then each frame is one `transform` on the group, and
// only while it burns: a parked tank writes nothing. `?locobar=classic` goes without.
const fuseFlame = new URLSearchParams(window.location.search).get('locobar') !== 'classic'
  ? boostMeterEl?.querySelector('.boost-flame') : null;
// In the button's viewBox units: the outer tongue 40 long and 1.4x the plume's own width, which puts
// it ~15 across where the fade lets it show and ~20 at its widest, against the 16-wide band (Tyler,
// 2026-10-20: "base roughly the width of the bar"; 1.2x read as a sliver once the base faded). The cut before was 56 at 2.1x, 41 across, and sat on the bar
// like a sticker.
const FUSE_LEN = 40;
const FUSE_WIDE = 1.4;
// The base starts FUSE_SINK units back inside the fuel and comes in over FUSE_FADE, from clear to
// solid, so the flame rises out of the bar rather than starting at a hard edge on its end.
const FUSE_SINK = 6;
const FUSE_FADE = 14;
if (fuseFlame) {
  const k = FUSE_LEN / FLAME_LEN;
  // One gradient per tongue, in the flame's own drawn space: the base sits at screen angle 0, where
  // `s` runs straight down the page, so the fade is a vertical ramp from the sunk base. The bend
  // over 14 units of a ~99 radius is under 1 unit, which a fade does not show.
  const colors = [PALETTE.locoFlameOuter, PALETTE.locoFlameMid, PALETTE.locoFlameCore];
  const y0 = FUEL_CAP.y - FUSE_SINK, y1 = y0 + FUSE_FADE;
  const defs = colors.map((c, layer) =>
    `<linearGradient id="fuse-fade-${layer}" gradientUnits="userSpaceOnUse" x1="0" y1="${y0}" x2="0" y2="${y1}">`
    + `<stop stop-color="${c}" stop-opacity="0"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join('');
  fuseFlame.innerHTML = `<defs>${defs}</defs>` + Array.from({ length: FLAME_FRAMES }, (_, f) => {
    const outline = tongueOutline((f / FLAME_FRAMES) * Math.PI * 2);
    const paths = FLAME_LAYER_SCALES.map(([len, wide], layer) => {
      const d = outline.map(([u, y], i) => {
        const [x, yy] = fuelBendFlame(u * len * FLAME_LEN * k - FUSE_SINK, y * wide * k * FUSE_WIDE);
        return `${i ? 'L' : 'M'}${x.toFixed(2)} ${yy.toFixed(2)}`;
      }).join('') + 'Z';
      return `<path class="t${layer}" fill="url(#fuse-fade-${layer})" d="${d}"/>`;
    }).join('');
    return `<g class="f" style="animation-delay:${(f * FLAME_FRAME_TIME).toFixed(4)}s">${paths}</g>`;
  }).join('');
  fuseFlame.style.display = 'none';
}
let fuseDrawn = '';
function drawFuseFlame(level) {
  if (!fuseFlame) return;
  // Burns with the plume (its attack and release included), and not on an empty tank, where there
  // is no front for it to stand on.
  const heat = level > 0.005 ? locoFlame.state.heat : 0;
  let tf = '';
  if (heat > 0.01) {
    // Turned about the button's centre onto the front, and grown out of its own base.
    const bx = (FUEL_CAP.x + fuelFlameRadius()).toFixed(2), by = FUEL_CAP.y;
    tf = `rotate(${fuelFlameAngle(level).toFixed(2)} ${FUEL_CAP.x} ${FUEL_CAP.y}) `
      + `translate(${bx} ${by}) scale(${heat.toFixed(3)}) translate(-${bx} -${by})`;
  }
  if (tf !== fuseDrawn) {
    if (!tf !== !fuseDrawn) {
      fuseFlame.style.display = tf ? '' : 'none';
      boostMeterEl.classList.toggle('is-fuse', !!tf);
    }
    fuseDrawn = tf;
    if (tf) fuseFlame.setAttribute('transform', tf);
  }
}

// The bar is grey for the climb out of empty and snaps back to gold with a flash on the frame the
// pedal wakes (index.html, `.is-woke`). `?locogrey=classic` keeps the muted gold and no flash.
const locoGrey = new URLSearchParams(window.location.search).get('locogrey') !== 'classic';
if (!locoGrey) document.body.classList.add('locogrey-classic');
let locoWasEmpty = false;
let locoWokeTimer = 0;
function wakeLoco() {
  for (const el of [boostButton, boostMeterEl]) {
    if (!el) continue;
    // Off, a reflow, and on again: a CSS animation only restarts when its class is re-added.
    el.classList.remove('is-woke');
    void el.offsetWidth;
    el.classList.add('is-woke');
  }
  clearTimeout(locoWokeTimer);
  locoWokeTimer = setTimeout(() => {
    boostButton?.classList.remove('is-woke');
    boostMeterEl?.classList.remove('is-woke');
  }, 600);
}

function updateBoostButton(dt) {
  if (!boostButton) return;
  const mode = boost.state.mode;
  if (locoWasEmpty && mode !== 'empty' && locoGrey) wakeLoco();
  locoWasEmpty = mode === 'empty';
  // The recharge out of 'empty' is fed to the meter as a pour, because to the player it is one:
  // fuel is arriving and the bar is moving. That buys the climb the leading edge and the glow for
  // free, and — the part worth the reuse — the spring on the end, which fires on the frame the
  // trickle stops and the button wakes. What it must NOT buy is the pill's 4Hz flutter; a dead
  // button bouncing reads as pressable, so `#boost.is-charging` takes the movement back out.
  const charging = boost.isCharging();
  // A bottomless tank has no level to show, so the arc is the gas boost's clock while there is one.
  const clocked = document.body.classList.contains('fuel-bottomless') && gasBoost?.active();
  boostMeter.update(dt, clocked ? gasBoost.fraction() : boost.fraction(), !clocked && (boost.state.pending > 0 || charging));

  for (const el of [boostButton, boostMeterEl]) {
    if (!el) continue;
    el.classList.toggle('is-active', mode === 'active');
    el.classList.toggle('is-empty', mode === 'empty' && !combinedGas());
    el.classList.toggle('is-charging', charging);
    el.classList.toggle('is-filling', boostMeter.state.fill > 0);
    el.style.setProperty('--pct', `${(boostMeter.state.pct * 100).toFixed(1)}%`);
    el.style.setProperty('--fill', boostMeter.state.fill.toFixed(3));
    el.style.setProperty('--pulse', boostMeter.state.pulse.toFixed(3));
  }
  drawFuelArc(boostMeter.state.pct);
  drawFuseFlame(boostMeter.state.pct);
  // The pedal sinks while it is held, however it is held — the Space key never touches the
  // pointer's `is-held`. See "The press" in index.html.
  boostButton.classList.toggle('is-down', boost.state.held);
  // The overtake combo's cue: a steady glow once the blip has taken.
  const taxi = traffic.taxi;
  const live = !taxi.crashed && !fares.state.gameOver && boost.isEngaged();
  boostButton.classList.toggle('is-pass-armed', live && (overtake.state.armed || taxi.passing));
  // Dead until there is something worth pressing for: a drop-off pouring fuel back in, or the
  // trickle finishing its climb to a quarter tank (game/boost.js). A pressable-looking pill over a
  // tank with a sixtieth of a second in it would be a lie, so 'empty' covers the whole recharge and
  // the bar climbing behind the dead button is what says it is coming back.
  // ...except as the combined gas, which an empty tank leaves a plain gas pedal.
  boostButton.disabled = mode === 'empty' && !combinedGas();
}

// The press itself, with no idea what pressed it — the pill, the spacebar and a thumb sliding onto
// the pill from the brake all land here. Hold-to-enable, release-to-pause; the pointer plumbing
// that reaches it lives in "The pedal slide" below, because a press on either half of the bottom
// row can end up on either pedal.
//
// Returns whether the pedal is now down — false only when nothing can press it (the run is over, or
// the tank is empty and the pill is dead). Not the same question as `boost.press()` a few lines
// down, which answers the narrower "did this press *start* a boost": a re-press during a boost that
// is already running has the pedal down and nothing to kick.
function holdLocoMode() {
  if (fares.state.gameOver || boostButton?.disabled) return false;
  // Not while the HUD is off its edges: the opening, the city building itself, a skip's black, a
  // repair visit. The pill is hidden then and cannot be pressed, but Space can — and it played the
  // Loco sound on a taxi still parked in the garage.
  if (!pedalsLive() || controlsHidden()) return false;
  // Nothing to press against: the drive-through has the wheel and the car is between two kerbs.
  // See the release beside `boost.update` in the frame loop.
  if (lotRunHolds()) return false;
  // ...and the same in the depot, where the car is a cut scene rather than a car.
  if (opening?.visiting()) return false;
  // Still called on the press, and still explicit rather than left to the tutorial's window-level
  // tap handler, because the preventDefault in either caller can suppress the click the gesture
  // would otherwise synthesise (on a phone for the pill, on every device for the key, which
  // synthesises nothing). What changed is what it does with it: the *third* bubble no longer takes
  // a press for an answer — a jab is the gesture it exists to correct — so this now only clears the
  // first two, which a player reaching for the pill mid-lesson has plainly finished with.
  tutorial?.dismiss();
  // The other half of "last pedal pressed wins" — see holdBrake. Without this a player holding the
  // brake button with one thumb and jabbing the pill with the other would spend fuel on a car the
  // brake is still pinning to the road.
  releaseBrake();
  // The drift's second half: back on the pill after the tap. This is where the slide starts — the
  // tap was only a brake — so the screech, the shake and the four-wheel stamp are here rather than
  // on the tap. The kick itself goes on as the taxi lands (see `driftsPaid`).
  if (!driftHolds(traffic.taxi) && kickDrift(traffic.taxi)) {
    sfx?.play('skid');
    haptic('drift');
    controller.kickShake(0.3);
    stampAllRubber(traffic.taxi);
  }
  // A taxi stalled against something it hit drives on from here — and only from here.
  traffic.taxi.stalled = false;
  if (boost.press()) {
    kickLocoMode();
  }
  return true;
}

// The resume after a bump (Tyler, 2026-12-05: "give it a slight pause then resume if the gas is
// still held"). A stall used to wait on a *fresh* press, so a thumb that never left the pill sat
// against the car it hit until it lifted and pressed again — which reads as the controls going
// dead. Now the thumb, key or pad trigger still down when BUMP_RESUME_PAUSE is up presses again
// for the player, through the same hold a new press goes through. The pause is what the stall was
// for: the recoil (TAXI_RECOIL) bounces the taxi off and the struck car is knocked clear before the
// taxi moves, and the car it stalled on is still not charged again until the two have come apart
// (`stalledOn` in sim/collisions.js). Nothing down, it waits for a press as before.
// `?bumpresume=classic` keeps the wait.
const BUMP_RESUME_PAUSE = 0.5;     // s
const bumpResumeOn = new URLSearchParams(window.location.search).get('bumpresume') !== 'classic';
let stalledFor = 0;

// The same for a lot's exit. The lot lets the pedal go for as long as it has the taxi (the release
// beside `boost.update`), so a thumb held through the stop came back onto the road with a dead pedal
// and the taxi coasting: 14 u/s down to 6 over two seconds, on a tank of turbo gas.
let lotHadPedal = false;
function resumeAfterLot() {
  const has = lotRunHolds();
  if (lotHadPedal && !has && !pause?.state.paused) pressHeldPedal();
  lotHadPedal = has;
}

function resumeAfterBump(dt) {
  if (!bumpResumeOn || !traffic.taxi.stalled) { stalledFor = 0; return; }
  stalledFor += dt;
  if (stalledFor < BUMP_RESUME_PAUSE || pause?.state.paused) return;
  pressHeldPedal();
}

/** Presses again whatever pedal, key or trigger is still down, through the hold a new press goes through. */
function pressHeldPedal() {
  // The brake is a pedal too, and a thumb on it is asking the car to stay put.
  if (pedalOn && pedalOn.el !== brakeButton) {
    if (pedalOn.hold()) pedalOn.el.classList.add('is-held');
  } else if (spaceHeld) {
    holdLocoMode();
  } else if (gasKeyHeld) {
    if (gasKeyLoco) holdLocoMode();
    else holdGas();
  }
}

/** The one-shot bark of fire out of the exhaust: the tailpipe, or both of the hot rod's side pipes. */
function barkFlames(car) {
  const { back, height, side, splay } = car.sidePipes ?? { back: TAXI_TAILPIPE_BACK, height: TAXI_TAILPIPE_HEIGHT, side: 0, splay: 0 };
  for (const s of side ? [-side, side] : [0]) {
    flames.burst(
      car.x - Math.cos(car.yaw) * back + Math.sin(car.yaw) * s,
      height,
      car.z + Math.sin(car.yaw) * back + Math.cos(car.yaw) * s,
      car.yaw + Math.sign(s) * splay,
    );
  }
}

// Fires only on the transition into Loco Mode — not while it's already active — so a re-press
// during a running boost doesn't stack a fresh wheelie on top of one already animating (and
// doesn't double-fire the flame). `boost.press()` returns true only on that transition, which is
// why the whole kick is gated on it above.
function kickLocoMode() {
  // Whether the player went on to *hold* this press is a question this function cannot answer —
  // the press is one frame and the hold is the seconds after it — so `locoHeld` is latched in the
  // frame loop instead.
  // Above the `crashed` bail deliberately: the press was accepted either way — `boost.press()`
  // already returned true and the fuel is already committed — so the hand should be told even when
  // the wrecked car has no wheelie left to answer with.
  haptic(wornParts.jet > 0 ? 'jet' : 'loco');
  const car = traffic.taxi;
  if (car.crashed) return;
  sfx?.locoOn();
  car.wheelieT = 0;
  barkFlames(car);
  // ...and a fistful of notes out of the back, if there is a robber in there. Here with the flame
  // and the rubber rather than in `spillCash` for the reason all three are here: this is the frame
  // the button went down, and a stream that only ramps up has nothing to say on it. See
  // game/cashtrail.js.
  if (fares.robbing()) cashTrail.kick(car, TAXI_TAILPIPE_HEIGHT + deckHeightAt(car.x, car.z).y, TRAIL_SCALE);
  // Break traction on the launch as well as in the corners. One pair stamped here so a standing
  // start (pressing while held at a red) still leaves a patch under the wheels — the distance
  // spacing in layRubber can't produce anything until the car actually moves.
  stampRearRubber(car);
  launchSkidT = LAUNCH_SKID_TIME;
}

// (The top-up flash used to live here as a one-shot class the delivery had to remember to fire,
// which meant back-to-back deliveries needed a reflow to restart the animation. The glow is now
// driven off `boost.state.pending` in updateBoostButton — it lasts exactly as long as fuel is
// actually arriving, and a second delivery mid-pour just extends it.)

// iOS runs text selection, the magnifier and double-tap zoom off the raw touch stream, and since
// iOS 15 it does all three on this pill regardless of `-webkit-user-select: none`
// (webkit.org/b/231161). Cancelling `pointerdown` — which pressPedal already does — does not reach
// them: that suppresses the compatibility *mouse* events, one layer above the gesture recogniser
// that is actually selecting "Loco Mode™" and zooming the city. Cancelling `touchstart` does, and
// on iOS it is the only thing that does.
//
// Unconditional, unlike pressPedal, which bails on a game over before it reaches its own
// preventDefault. Those are precisely the states a player jabs at twice in a row — a drained
// pill is what "why isn't this working" looks like — so they are the states that most need this.
// Nothing is lost by cancelling: the pointer events above are the primary stream and keep firing,
// and the only defaults being dropped are the synthesised click (nothing listens for one here; see
// keyIsSpokenFor below) and focus-on-tap, which on a touchscreen has no keyboard behind it.
//
// `passive: false` is spelled out rather than left to the default. Browsers force `passive: true`
// for `touchstart` on window, document and body, and preventDefault from a passive listener is a
// silent no-op with nothing but a console warning — so a later refactor that moves this listener up
// to `window` would take the fix out without failing anything.
//
// The `cancelable` test is not defensive noise, it is the whole difference between the two engines.
// Chrome takes `touch-action: none` at its word: it knows there is no default action left on this
// element and dispatches the touch with `cancelable: false`, where a preventDefault would do
// nothing but log "Ignored attempt to cancel a touchstart event" on every single press. WebKit is
// the engine that still has a gesture to run here — which is the bug — so it is the engine that
// still marks the event cancelable, and the one this line actually fires on.
boostButton?.addEventListener('touchstart', (event) => {
  if (event.cancelable) event.preventDefault();
}, { passive: false });


// --- Brake ------------------------------------------------------------------
//
// The other half of the bottom row, and deliberately the simpler half: no meter, no fuel, no
// cooldown, nothing to earn and nothing to spend. Hold it and the taxi hauls itself to a stop
// wherever it is; let go and it drives itself again exactly as it did before, because "drives
// itself" is the game's resting state and the brake never took that away — it only outranked it
// for as long as it was held (see `car.braking` in sim/traffic.js).
//
// Kept as a plain boolean here rather than a module of its own: `game/boost.js` exists because the
// tank is a *clock* three different systems read, and there is no equivalent state to own. What is
// worth testing lives in the sim, where the flag actually does something.
// --- The gas pedal ---------------------------------------------------------
//
// Free driving's gas and brake (game/freedrive.js, `gasPedal`) with Loco on a button of its own
// (Tyler, 2026-11-29: "first try a separate button for loco ... and see how that feels"). The pill
// is Loco again, tank, flame, kick and all; this pedal only says the gas is down, and the car pulls
// up to `gasTop` on it. Shown only while `gasPedal` is on (`body.gas-pedal`), which is only ever in
// free driving. F on a keyboard, R2 or R1 on a pad (game/gamepad.js).
const gasButton = document.getElementById('gas');
let gasHeld = false;
// Whether the tank was dry under the gas-and-Loco pill last frame, for the `dry` haptic.
let tankDryWas = false;
const gasPedalOn = () => Boolean(freeDrive?.tune.gasPedal);
// Gas and Loco in one (the default): the pill is the gas, and while there is fuel in the tank the gas
// *is* Loco — the burn, the flame, the top speed — and once it runs dry it is plain gas at `gasTop`.
// Tyler, 2026-11-29: "maybe we just combine loco and gas into one... simplify and collapse this whole
// thing into two buttons". So the green pedal stays hidden, and the pill never goes dead: an empty
// tank is still a gas pedal. `?locobutton=classic` puts back the row of three, Loco on its own.
const locoButtonParam = new URLSearchParams(window.location.search).get('locobutton') === 'classic';
const separateGas = () => gasPedalOn() && locoButtonParam;
const combinedGas = () => gasPedalOn() && !locoButtonParam;

/** The press, from the button, the F key or a thumb sliding on. Returns whether it went down. */
function holdGas() {
  if (!separateGas()) return false;
  if (fares.state.gameOver || !pedalsLive() || controlsHidden()) return false;
  if (lotRunHolds() || opening?.visiting()) return false;
  tutorial?.dismiss();
  releaseBrake();
  // A stall waits on a pedal (sim/collisions.js BUMP_STOP); on the gas pedal this is the one.
  traffic.taxi.stalled = false;
  gasHeld = true;
  gasButton?.classList.add('is-on');
  return true;
}

/** Idempotent, like `releaseBrake`: every way out of a hold goes through it. */
function releaseGas() {
  gasHeld = false;
  gasButton?.classList.remove('is-on');
}

gasButton?.addEventListener('touchstart', (event) => {
  if (event.cancelable) event.preventDefault();
}, { passive: false });

const brakeButton = document.getElementById('brake');
let brakeHeld = false;

// How slowly the car can be moving and still lock its wheels into visible rubber. Below a walking
// pace the streak would be a couple of stamps at a standstill, which reads as a stain rather than
// as a skid — and the marks stop dead at the point the car stopped, which is the whole picture the
// brake is drawing.
const BRAKE_SKID_V = 2.5;

// The drift (`driftTaxi` / `kickDrift` in sim/traffic.js): Loco, tap the brake just before a turn,
// Loco again. The tap arms it and is otherwise an ordinary brake — held, it stops the car like any
// other press. Getting back on the pill before the arc is over is what slides the taxi round at
// the boost cruise and earns the exit kick (and a thumb sliding back onto the pill lets go of the
// brake on the way: `holdLocoMode` releases it). The slide used to start on the tap and hold the
// cruise with the pill off, so a tap with no second press read as the brake shoving the car on.
// A landed kick also pays Loco back: a sixth of a tank at tier 1, as much as a parcel, and less
// further up a chain (DRIFT_CHAIN.fuel). It is what lets a player running low drift their way to a
// drop-off rather than crawl there.
let driftTapAt = -Infinity;
let driftsPaid = 0;
// ...and the drifts that paid nothing, on a taxi without the chrome wheels (`plainDrifts`, game/freedrive.js).
let driftsSeen = 0;
// And the handbrake U-turn's exit kick (`car.spinKicks`), which borrows the drift's.
let spinKicksFelt = 0;
// The same tally-and-catch-up for the taxi's overtakes (`car.overtakes` in sim/traffic.js).
let overtakesFelt = 0;

/**
 * The press, from the button, the B key, or a thumb sliding onto the brake from the pill beside it.
 * Returns whether the pedal is now down — false only on a run that is over. Already-held counts as
 * down: the second press of a two-thumbed player changes nothing, and saying "no" to it would
 * report the pedal up while the car is stopping.
 */
function holdBrake() {
  if (fares.state.gameOver) return false;
  // Last pedal pressed wins, as between the pill and the brake.
  releaseGas();
  // Same as `holdLocoMode`: B reaches this while the button is hidden, and a skid on a staged car
  // is a sound with nothing on screen making it.
  if (!pedalsLive() || controlsHidden()) return false;
  if (brakeHeld) return true;
  brakeHeld = true;
  // Below the `brakeHeld` guard, so a hold buzzes once on the way down rather than on every event
  // that re-asserts it — the button, the B key and a thumb sliding on from the pill all land here.
  // Unconditional on speed, unlike the skid stamp two lines down: the pedal has a detent whether or
  // not the car was moving fast enough to lock a wheel, and a control that answers only sometimes
  // reads as a control that is broken.
  haptic('brake');
  // Only when there is speed to shed — the pedal's detent is the haptic's job, and a brake noise
  // from a car at a standstill is a car that is not doing what the sound says. From above cruise
  // it is the Loco stop; from cruise it is the ordinary one.
  // A second tap hard on the drift's first is the bootleg asking, and the bootleg wins: the drift
  // is dropped and the spin goes in (buffered by the bootleg until the taxi is back on a straight
  // lane, as any combo landed mid-junction is). So two taps are always a U-turn and a tap then the
  // pill is the drift kick; the first tap is the same in both, and only the second input tells them
  // apart. A later stab before the kick is just the brake again (below); once the drift is sliding
  // the pedal is the drift's, and a stab is ignored.
  const drift = traffic.taxi.drift;
  if (drift && drift.phase !== 'carry') {
    if (!drift.kicked && performance.now() - driftTapAt <= BOOTLEG_GAP_MS) {
      brakeButton?.classList.add('is-on');
      traffic.taxi.drift = null;
      bootleg.spin();
      return true;
    }
    if (drift.kicked) {
      brakeButton?.classList.add('is-on');
      return true;
    }
  }
  // The drift: Loco Mode, at speed, a turn just ahead. Before the bootleg, and it clears the
  // bootleg's first tap, so the press that arms a drift can't be half of a spin. Arming is all it
  // does: the press carries on below as a plain brake, sound and rubber included, and the slide
  // waits for the pill (`holdLocoMode`).
  if (boost.isEngaged() && driftTaxi(traffic.taxi) === null) {
    bootleg.reset();
    driftTapAt = performance.now();
  } else if (bootleg.brakeTap({ engaged: boost.isEngaged() })) {
    // The bootleg: two taps in Loco Mode. Read before the pill is released below, which is the
    // first tap's own doing — its one-second tail still counts (game/bootleg.js).
    boost.release();
    brakeButton?.classList.add('is-on');
    return true;
  }
  if (traffic.taxi.v > SPEED * 1.1) sfx?.play('locoBrake');
  else if (traffic.taxi.v > BRAKE_SKID_V) sfx?.play('brake');
  // Gas and brake are one pedal each and the last one pressed wins. Releasing Loco Mode here rather
  // than letting the two fight it out means a stab of the brake mid-boost doesn't sit there quietly
  // burning fuel against a speed target of zero — the tank keeps whatever is left in it.
  boost.release();
  brakeButton?.classList.add('is-on');
  // Standing on the brake at speed breaks traction on the spot, and the distance spacing in
  // layRubber cannot produce anything until the car has travelled 0.42 of a unit — at which point
  // the streak starts a stamp late and misses the moment of the press. Same reason the Loco Mode
  // launch stamps its own first pair.
  if (traffic.taxi.v > BRAKE_SKID_V) stampAllRubber(traffic.taxi);
  return true;
}

/** Idempotent, and every path out of a hold goes through it: the button, the key, blur, a pause. */
function releaseBrake() {
  brakeHeld = false;
  brakeButton?.classList.remove('is-on');
}

// Same iOS gesture suppression the pill needs, for the same reasons and with the same `cancelable`
// guard — see the long note under boostButton's `touchstart` above.
brakeButton?.addEventListener('touchstart', (event) => {
  if (event.cancelable) event.preventDefault();
}, { passive: false });
window.addEventListener('contextmenu', (e) => {
  if (e.target === brakeButton) e.preventDefault();
});

// --- The pedal slide --------------------------------------------------------
//
// The bottom row is one control surface, not two buttons that happen to sit beside each other. A
// thumb that goes down on Loco Mode and slides right onto the brake hands the car over as it
// crosses, with no lift in between, and sliding back hands it straight back. On a phone that is the
// difference between "press the gas, let go, find the brake, press the brake" — four beats, two of
// them spent with the taxi doing neither — and one continuous movement of the one thumb that is
// already down there.
//
// Nothing about the pedals themselves changed to allow it. They already arbitrate: `holdBrake`
// releases the boost and `holdLocoMode` releases the brake ("last pedal pressed wins", see the note
// in holdBrake), so a handover mid-gesture is the same transition a two-thumbed player was already
// making. What was missing was a gesture that could reach both, which is all this section is.
//
// It is driven off *coordinates*, never off which element an event lands on. A press captures the
// pointer to the button it started on, so for the rest of the gesture every move is delivered there
// whatever is actually under the finger — which is exactly what makes a hold survive a wandering
// thumb, and exactly what makes hit-testing the event target useless here.

// Where the thumb counts as on a pedal is game/pedalzones.js: each pedal's zone is its button grown
// by `--pedal-reach`, the two meeting a `--pedal-deadband` apart in the middle of the gap, and a
// claimed pedal is only dropped once the thumb is PEDAL_SLOP clear of its zone. Claiming means being
// *inside* a zone and dropping means being clear of it, and the band between those two answers is
// where a still finger sits — a fresh press of Loco Mode is not a quiet event (a wheelie, a flame
// burst, a launch skid and a haptic tick), and brake–Loco–brake inside 350ms is a U-turn.
// The CSS owns the numbers because it also has to grow the buttons' own hit area for the first
// press (`#boost::before` in index.html); read back here so the two can't disagree.
function pedalCssPx(name, fallback) {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(v) ? v : fallback;
}

// The row, left to right. `hold` reports whether the pedal actually went down; `release` is
// idempotent, because every path out of a gesture goes through it.
const pedals = [
  { el: boostButton, hold: holdLocoMode, release: () => boost.release() },
  { el: brakeButton, hold: holdBrake, release: releaseBrake },
  { el: gasButton, hold: holdGas, release: releaseGas },
].filter((pedal) => pedal.el);

// The pointer that owns the row, and the pedal it has claimed. One pointer at a time on purpose: a
// second thumb landing on the other pedal takes the row over, which is the game's own "last pedal
// pressed wins" rather than a special case, and the first thumb's eventual lift then has nothing
// left to release.
let pedalPointer = null;
let pedalOn = null;
// The button holding the pointer capture, which is the one the press started on and not necessarily
// the one currently down. Kept so the capture can be handed back from a `pointerup` that arrives
// somewhere else entirely — see the listeners at the end of this section.
let pedalCapture = null;
// Measured on the press and then left alone. The buttons are `position: fixed` and nothing moves
// them mid-gesture, but both of them *scale* while held — the press dip, and the pill's flutter
// while a top-up pours in — so re-measuring per move would let a pedal's own animation shift the
// boundary the finger is being tested against, under a finger that never moved.
let pedalZones = [];

/**
 * Claim one pedal and let go of whatever was claimed before. Idempotent; `null` lets go of both.
 *
 * "Claimed" is the finger's business and not the pedal's: an empty tank leaves the pill dead under
 * a thumb that has plainly arrived on it, and that thumb has still left the brake. So the claim
 * moves either way and only the *press* is conditional — which is what `hold` reports, and what
 * decides whether anything is painted as held.
 */
function engagePedal(next) {
  if (next === pedalOn) return;
  if (pedalOn) {
    pedalOn.release();
    pedalOn.el.classList.remove('is-held');
  }
  pedalOn = next;
  // The press dip follows this class for the length of a gesture rather than following `:active`,
  // which the browser pins to the button the pointer went *down* on and leaves there however far
  // the finger has since travelled — see the `body.pedal-slide` rules in index.html.
  if (next?.hold()) next.el.classList.add('is-held');
}

/** Drop the whole gesture: both pedals up, the capture handed back, nobody owning the row. */
function dropPedalGesture() {
  // Guarded rather than called blind: `releasePointerCapture` throws `NotFoundError` for a pointer
  // the browser no longer considers active, and by the time a run ends under the player's thumb the
  // button holding the capture has been taken off the screen (`body.game-over #brake`).
  if (pedalCapture && pedalPointer !== null && pedalCapture.hasPointerCapture?.(pedalPointer)) {
    pedalCapture.releasePointerCapture(pedalPointer);
  }
  pedalCapture = null;
  pedalPointer = null;
  engagePedal(null);
  document.body.classList.remove('pedal-slide');
}

function pressPedal(event) {
  if (fares.state.gameOver) return;
  const pedal = pedals.find((p) => p.el === event.currentTarget);
  if (!pedal) return;
  event.preventDefault();
  // Measured before anything goes down, so the rectangles are the pedals at rest — see pedalZones.
  // A pedal that is not on screen (the gas, off the gas pedal) has no zone: `null`.
  pedalZones = growPedalZones(
    pedals.map((p) => (p.el.getClientRects().length ? p.el.getBoundingClientRect() : null)),
    pedalCssPx('--pedal-reach', 20),
    pedalCssPx('--pedal-deadband', 8),
  );
  pedalPointer = event.pointerId;
  // Set for the whole gesture and not just while a pedal is claimed: a thumb parked off the end of
  // the row is holding nothing, and is still holding the `:active` this press started.
  document.body.classList.add('pedal-slide');
  // The pedal goes down before the capture is claimed, not after. `setPointerCapture` throws
  // `NotFoundError` for a pointer id the browser has no active pointer for — which is every
  // synthesised `PointerEvent`, so a console line, a probe or a test driving these buttons the way
  // the tutorial's own dismissal does would take the throw *instead of* the press. Nothing is lost
  // by the order: capture only redirects the events that follow.
  engagePedal(pedal);
  try {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pedalCapture = event.currentTarget;
  } catch {
    // A synthesised pointer has nothing to capture. The gesture runs perfectly well without one —
    // the listeners below are on the window precisely so that it can.
  }
}

function movePedal(event) {
  if (event.pointerId !== pedalPointer) return;
  // Inside a zone, that pedal wins outright — that is the handover. Outside both, the claimed one
  // keeps the finger until it is PEDAL_SLOP clear, which covers the deadband between them and gives
  // a thumb that has slid off the end of the row a way to let go without lifting.
  const next = pedalAfterMove(pedalZones, pedals.indexOf(pedalOn), event.clientX, event.clientY);
  engagePedal(pedals[next] ?? null);
}

function liftPedal(event) {
  if (event.pointerId !== pedalPointer) return;
  dropPedalGesture();
}

for (const { el } of pedals) el.addEventListener('pointerdown', pressPedal);

// Everything after the press listens on the *window*, not on the two buttons. Capture normally
// redirects the rest of the gesture to the button it started on, and a listener there would be
// enough — but only while the capture holds. It never takes for a synthesised pointer (see
// pressPedal), and it is dropped outright when the capturing button leaves the screen, which is
// exactly what a run ending under the player's thumb does (`body.game-over #brake`). A `pointerup`
// on a hidden element is not something to hang a stuck pedal on. On the window all three arrive
// either way — retargeted events still bubble — and cost one failed comparison when no gesture is
// open. Same shape as the route band's listener, and for the same reason: a listener on an ancestor
// is the only ordering that holds regardless of who registered first.
window.addEventListener('pointermove', movePedal);
window.addEventListener('pointerup', liftPedal);
window.addEventListener('pointercancel', liftPedal);

// The spacebar is the same hold, for the hand that is already on the keyboard rather than dragging
// the mouse down to a pill in the corner. Desktop-only by construction rather than by sniffing for
// a desktop: a phone with no keyboard never fires a keydown, and a phone *with* one has earned it.
//
// `event.code`, not `event.key`: the physical bar on any layout, and it survives the modifiers a
// `key` of ' ' does not distinguish.

// Whether *this* handler started the hold. A keyup it never saw the keydown for — one typed into
// the initials field, say — must not cancel a boost the player is holding on the pill.
let spaceHeld = false;

// Space is the browser's own activation key for whatever has focus, and taking it away from a
// focused control is an accessibility regression — tabbing to "Play again" and pressing space has
// to press *that*. So the hotkey only claims the key when focus is somewhere inert (the canvas, the
// body) or on the pill itself, where the two mean the same thing anyway. Without the pill exemption
// a player who clicked the pill once would have moved focus onto it and lost the hotkey: the
// browser would synthesise a `click`, which nothing here listens for, and the key would go dead.
function keyIsSpokenFor(target, own) {
  if (!(target instanceof Element) || target === own) return false;
  return Boolean(target.closest('input, textarea, select, button, a[href], [contenteditable]'));
}

window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (keyIsSpokenFor(event.target, boostButton)) return;
  // The "Add to Home Screen" screen sits above the run and holds it, and dismisses itself on Space.
  // Same guard the tutorial uses (`isBlocked`): the press that clears that screen must not also
  // spend fuel on a taxi that is parked behind it.
  if (parked()) return;
  // The robber's line takes Space as its own answer (game/robberline.js). Registered after this
  // one, so this has to stand down for it rather than the other way round.
  if (robberLine?.isOpen() || newMove?.isOpen() || bankJob?.running()) return;
  // A paused run takes no input at all. `frame()` returns before `boost.update`, so a press behind
  // the veil would sit in 'active' burning nothing and then resume into a launch the player never
  // asked for — the mirror image of the release `createPause`'s `onChange` does on the way in. The
  // veil is only escaped by ⏸, Escape, P or a tap, all of which stay live.
  if (pause?.state.paused) return;
  // Stops the page scrolling under the game, and stops a focused pill turning the keystroke into a
  // synthesised click on top of the hold this is already starting.
  event.preventDefault();
  spaceHeld = true;
  holdLocoMode();
});

window.addEventListener('keyup', (event) => {
  if (event.code !== 'Space' || !spaceHeld) return;
  spaceHeld = false;
  boost.release();
});

// B is the brake, one key over from the bar and on the same terms as it — including the guard
// against typing a `b` into the initials field, which is why the spoken-for test takes the button
// it should exempt rather than naming the pill. A letter key activates nothing on its own, so
// unlike Space there is no focused-control behaviour to preserve; the test is here so that typing
// somewhere never also drives the car.
let brakeKeyHeld = false;

window.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyB' || event.repeat) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (keyIsSpokenFor(event.target, brakeButton)) return;
  if (parked() || pause?.state.paused || robberLine?.isOpen() || newMove?.isOpen()
    || bankJob?.running()) return;
  event.preventDefault();
  brakeKeyHeld = true;
  holdBrake();
});

window.addEventListener('keyup', (event) => {
  if (event.code !== 'KeyB' || !brakeKeyHeld) return;
  brakeKeyHeld = false;
  releaseBrake();
});

// F is the gas pedal, on the brake's terms. Off the gas pedal there is no gas to press, and F is
// Loco instead — so a pad's R2, which presses F, is the boost on the lanes as it always was.
let gasKeyHeld = false;
let gasKeyLoco = false;

window.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyF' || event.repeat) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (keyIsSpokenFor(event.target, gasButton)) return;
  if (parked() || pause?.state.paused || robberLine?.isOpen() || newMove?.isOpen()
    || bankJob?.running()) return;
  event.preventDefault();
  gasKeyHeld = true;
  gasKeyLoco = !separateGas();
  if (gasKeyLoco) holdLocoMode();
  else holdGas();
});

window.addEventListener('keyup', (event) => {
  if (event.code !== 'KeyF' || !gasKeyHeld) return;
  gasKeyHeld = false;
  if (gasKeyLoco) boost.release();
  else releaseGas();
});

// E uses the item (game/itemslot.js), and so does a pad's △, which presses it.
window.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyE' || event.repeat) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (keyIsSpokenFor(event.target, document.getElementById('item-slot'))) return;
  if (robberLine?.isOpen() || newMove?.isOpen() || bankJob?.running() || controlsHidden()) return;
  itemSlot.tap();
});

// The shift strips take the controls off the screen, and what cannot be seen takes no input (Tyler, 2026-12-29:
// "the gas, brake, and joystick are active even when we're showing the interstitial screens"). Every pedal comes up
// as they land, whatever is holding it, and the stick reads as let go (`controlsHidden`). The holds themselves are
// still tracked, so a thumb, a key or a pad button that is down when the controls come back takes hold there.
let controlsWereHidden = false;
function followControlsHidden() {
  const hidden = controlsHidden();
  document.body.classList.toggle('shift-due', firstShiftComing() || roboIntro !== null);
  if (hidden === controlsWereHidden) return;
  controlsWereHidden = hidden;
  if (hidden) {
    boost.release();
    releaseBrake();
    releaseGas();
    pedalOn?.el.classList.remove('is-held');
  } else if (pedalOn) {
    if (pedalOn.hold()) pedalOn.el.classList.add('is-held');
  } else if (brakeKeyHeld) holdBrake();
  else if (spaceHeld || (gasKeyHeld && gasKeyLoco)) holdLocoMode();
  else if (gasKeyHeld) holdGas();
}

// Alt-tabbing away or switching apps mid-hold should not leave the boost stuck on — and a keyup
// that lands on another window never reaches us at all, so this is the only end that hold gets.
// The brake goes with it: a pedal held by a window that no longer has the keyboard is a taxi
// stopped in the road with nothing on screen explaining why.
window.addEventListener('blur', () => {
  spaceHeld = false;
  boost.release();
  brakeKeyHeld = false;
  releaseBrake();
  gasKeyHeld = false;
  releaseGas();
  // And any thumb that was on the row. A pointer whose window has gone away never comes back up
  // either — and unlike the two keys above, a gesture left open would keep a pedal painted as held.
  dropPedalGesture();
});
window.addEventListener('contextmenu', (e) => {
  if (e.target === boostButton) e.preventDefault();
});

// Rubber gets laid from the rear wheels while boosting through a corner or off the line, spaced
// by distance so the trail is even regardless of frame rate.
let lastSkidAt = 0;

// How long the launch keeps laying rubber after the button goes down. Time-boxed rather than
// distance-boxed: pressing while stopped at a red would otherwise hold the streak in reserve and
// spend it whenever the light finally changed. At boost speed 0.5s is roughly two car lengths of
// rubber, which reads as a chirp off the line without turning every tap into a burnout.
const LAUNCH_SKID_TIME = 0.5;
let launchSkidT = 0;
let wasSliding = false;
// Free driving's rubber: the sideways speed, u/s, past which an ordinary turn marks the road, and
// whether the last frame was drifting (for the screech on the first).
const FREE_SKID_SLIP = 2.5;
let freeDriftWas = false;
let freeUturnWas = false;
// A free drift buzzes for as long as it slides: the skid pattern (`drift`, ComboHaptics.swift) is
// ~0.5s, and fired again on this period it reads as one long skid. Seconds.
const FREE_DRIFT_BUZZ = 0.48;
let freeDriftBuzz = 0;
// A free-driven wall or building hit (`freeWallHit`, game/freedrive.js), u/s into the wall: from
// `FREE_SCRAPE_V` a glancing `scrape`, from `FREE_BUMP_V` a `bump`. Under a scrape it is the lane
// assist nudging off a kerb, which happens all the time and is not news. First guesses: cruise is
// 8, the gas top 16.
const FREE_SCRAPE_V = 2;
const FREE_BUMP_V = 7;
// Sparks off a wall the free-driven taxi hits or slides along (Tyler, 2026-12-02: "we need some
// spark fx when you hit objects (buildings, etc)"), off the point of contact `freeContact`
// (game/freedrive.js) and through the landing's own pool (game/sparks.js). Two kinds, because the
// walls are ice (`WALL_KEEP`) and most contact is a slide rather than a stop:
//   - the **hit**, on the frame of contact from `FREE_SCRAPE_V`: two sprays fanned either side of the
//     wall's normal, the shape a car-on-car bump throws (`bumpTaxi`), sized by how hard it went in —
//     and from `FREE_BUMP_V` the bump's recording and shake as well, so a building answers a hit
//     the way a car does;
//   - the **scrape**, for as long as the body is against the wall and moving: a stream thrown back
//     off the car's travel, the way a landing drags them, from nothing at `FREE_SPARK_MIN_V` to
//     `FREE_SPARK_RATE` a second at `FREE_SPARK_FULL_V`. At the full rate and the spark's 0.55s life
//     that is ~20 alive, a fifth of the pool.
// Not off the island's rim (`wallKind` 'edge'): that wall stands in the fog where nothing is drawn,
// and sparks off thin air would only point at it. `?wallsparks=classic` throws none.
const WALL_SPARKS = new URLSearchParams(window.location.search).get('wallsparks') !== 'classic';
const FREE_SPARK_RATE = 36;
const FREE_SPARK_MIN_V = 3;
const FREE_SPARK_FULL_V = 14;
// Bumper height off the surface the car is on: the same 0.6 the car-on-car sparks leave from.
const FREE_SPARK_Y = 0.6;
let freeSparkOwed = 0;

function freeWallSparks(car, hit, dt) {
  const c = WALL_SPARKS && freeDrive?.active() ? car.freeContact : null;
  if (!c || c.kind === 'edge') { freeSparkOwed = 0; return; }
  // A tree is wood: no sparks, only the thump of a hard hit. Its leaves come off it in
  // `driveThroughFoliage`.
  if (c.kind === 'tree') {
    freeSparkOwed = 0;
    if (hit >= FREE_BUMP_V) {
      sfx?.play('bump', { gain: Math.min(1, 0.3 + hit * 0.04) });
      controller.kickShake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT);
    }
    return;
  }
  // The graveyard's stone wall (`breakables`): no sparks, which read as cartoon on stone (Tyler,
  // 2026-12-22) — a puff of its dust on a hit, and the thump of a hard one.
  if (c.kind === 'wall') {
    freeSparkOwed = 0;
    if (hit >= FREE_SCRAPE_V) dust.burst(c.x, c.z, Math.atan2(-c.nz, c.nx), 4 + Math.round(hit * 0.4), 0.4);
    if (hit >= FREE_BUMP_V) {
      sfx?.play('bump', { gain: Math.min(1, 0.3 + hit * 0.04) });
      controller.kickShake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT);
    }
    return;
  }
  const floor = ROAD_Y + (car.kerbLift ?? 0);
  const y = floor + FREE_SPARK_Y;
  if (hit >= FREE_SCRAPE_V) {
    const normalYaw = Math.atan2(-c.nz, c.nx);
    const count = Math.min(16, 5 + Math.round(hit * 0.8));
    sparks.burst(c.x, y, c.z, normalYaw + Math.PI / 2, count, 0, { floor });
    sparks.burst(c.x, y, c.z, normalYaw - Math.PI / 2, count, 0, { floor });
    if (hit >= FREE_BUMP_V) {
      sfx?.play('bump', { gain: Math.min(1, 0.3 + hit * 0.04) });
      controller.kickShake(BUMP_SHAKE + hit * BUMP_SHAKE_PER_UNIT);
    }
  }
  if (c.along < FREE_SPARK_MIN_V) { freeSparkOwed = 0; return; }
  freeSparkOwed += FREE_SPARK_RATE * Math.min(1, (c.along - FREE_SPARK_MIN_V) / (FREE_SPARK_FULL_V - FREE_SPARK_MIN_V)) * dt;
  const n = Math.floor(freeSparkOwed);
  if (n <= 0) return;
  freeSparkOwed -= n;
  // Thrown back off the way the car is going: backing along a wall, that is off its nose.
  const travel = (car.v ?? 0) < 0 ? car.yaw + Math.PI : car.yaw;
  sparks.burst(c.x, y, c.z, travel, n, c.along, { floor, reach: 0.8 });
}

/** One pair of marks under the rear wheels, at the car's current pose. */
function stampRearRubber(car) {
  const fx = Math.cos(car.yaw);
  const fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw);
  const rz = Math.cos(car.yaw);
  for (const side of [-1, 1]) {
    skids.add(
      car.x - fx * 1.2 + rx * side * 1.04,
      car.z - fz * 1.2 + rz * side * 1.04,
      car.yaw,
    );
  }
}

/**
 * All four, for the brake — everything else in the game marks the road with the driven wheels
 * alone, and a car standing on its brakes has locked the front pair too. Off the anchors the
 * wheels are actually built at (geometry/taxi.js), rather than the hand-typed 1.2/1.04 above: a
 * mark 1.5 long at each axle of a 4-unit car leaves one near-continuous streak per side, which is
 * what a locked wheel draws.
 */
function stampAllRubber(car) {
  const fx = Math.cos(car.yaw);
  const fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw);
  const rz = Math.cos(car.yaw);
  stampRearRubber(car);
  for (const side of [-1, 1]) {
    skids.add(
      car.x + fx * TAXI_FRONT_AXLE_FWD + rx * side * TAXI_FRONT_TRACK,
      car.z + fz * TAXI_FRONT_AXLE_FWD + rz * side * TAXI_FRONT_TRACK,
      car.yaw,
    );
  }
}

// The bootleg's rubber, along each tyre's own path rather than on the heading (game/skidmarks.js).
const spinTrail = createTyreTrail();
const stampSkid = (x, z, yaw, strength) => skids.add(x, z, yaw, strength);

function layRubber(dt) {
  const car = traffic.taxi;
  if (car.uturn?.kind === 'spin') {
    spinTrail.update(car, stampSkid);
    lastSkidAt = car.travelled;
    return;
  }
  spinTrail.reset();
  if (launchSkidT > 0) launchSkidT = Math.max(0, launchSkidT - dt);

  // `state === 'turn'` covers every junction crossing, including going straight on — which is why
  // rubber was appearing on the straights. An actual turn means the exit direction differs from
  // the entry one, and only after the straight run-up to the junction is done.
  const cornering = car.boost
    && car.state === 'turn'
    && car.dOut !== car.d
    && Math.min(car.turnT, 1) * car.turnLen > car.leadIn;

  // Releasing mid-launch cuts the streak short — `car.boost` is the same gate the corners use, so
  // letting go always stops the rubber wherever the car happens to be.
  const launching = car.boost && launchSkidT > 0;

  // And the overtake, both halves of it. Throwing a car a full lane sideways at the overdrive top
  // is the one manoeuvre in the game that breaks traction without turning a corner, and it was the
  // only one leaving nothing on the road. Keyed on the crab angle rather than on `passing`, so the
  // marks bracket the two lane *changes* — out and back — and stop while the taxi is simply
  // driving along in the borrowed lane, which is not a moment anything is sliding.
  const swapping = laysPassRubber(car);

  // And the brake, which is the only one of the four that marks the road with all four wheels —
  // see stampAllRubber. It needs no `boost` term: the pedal is the whole input, and a screech from
  // cruise is as much a skid as one from the overdrive top, just a shorter one (1.0 unit of rubber
  // against 16.5 — see HARD_BRAKE in sim/traffic.js).
  // Not the bootleg, which is a skid from start to finish but lays its own — see spinTrail above.
  // The drift does: all four wheels from the kick press to the exit.
  const skidding = (car.braking && car.v > BRAKE_SKID_V) || (driftHolds(car) && car.drift.phase !== 'carry');

  // Free driving (game/freedrive.js) has no junction turns for `cornering` to catch: what it has is
  // the slide itself — the sideways speed the tyres have not yet taken back. A drift marks the road
  // from its first frame to its last; ordinary cornering only once it is sliding hard enough to
  // see (`FREE_SKID_SLIP`), which at the shipped grip is a hard turn at speed.
  const freeSliding = Boolean(freeDrive?.active()) && !car.staged
    && (car.freeDrift || Math.abs(car.freeSlip ?? 0) > FREE_SKID_SLIP);
  if (car.freeDrift && !freeDriftWas) {
    sfx?.play('skid');
    haptic('drift');
    freeDriftBuzz = FREE_DRIFT_BUZZ;
  } else if (car.freeDrift && (freeDriftBuzz -= dt) <= 0) {
    haptic('drift');
    freeDriftBuzz = FREE_DRIFT_BUZZ;
  }
  freeDriftWas = Boolean(car.freeDrift);
  // The free U-turn's half turn (game/freedrive.js, `UTURN_TIME`): the screech and the bootleg's own
  // chirp-and-catch haptic, on the frame it starts.
  if (car.freeUturn && !freeUturnWas) {
    sfx?.play('skid');
    haptic('uturn');
    stampAllRubber(car);
  }
  freeUturnWas = Boolean(car.freeUturn);
  const wallHit = freeDrive?.active() ? car.freeWallHit ?? 0 : 0;
  if (wallHit >= FREE_BUMP_V) haptic('bump');
  else if (wallHit >= FREE_SCRAPE_V) haptic('scrape');
  freeWallSparks(car, wallHit, dt);
  slideSparks.update(car, dt, Boolean(freeDrive?.active()));

  // The screech, once per slide rather than per stamp: on the frame a corner or a lane swap starts
  // breaking traction. Not the launch or the brake, which each already have a sound of their own.
  // A drift screeched on its kick press (holdLocoMode), so its corner doesn't screech a second time.
  const sliding = (cornering || swapping || (freeSliding && !car.freeDrift)) && !driftHolds(car);
  if (sliding && !wasSliding) sfx?.play('skid');
  wasSliding = sliding;

  if (!cornering && !launching && !swapping && !skidding && !freeSliding) { lastSkidAt = car.travelled; return; }
  // Closer than one mark length, so consecutive stamps overlap into a continuous streak.
  if (car.travelled - lastSkidAt < 0.42) return;
  lastSkidAt = car.travelled;

  if (skidding) stampAllRubber(car); else stampRearRubber(car);
}

// Dust comes off the back of the car whenever it's boosting and actually moving — not only in
// corners like the rubber, since the point is to make speed itself read.
//
// Two plumes, one per rear tyre, off the contact patch each one actually stands on
// (TAXI_REAR_* in geometry/taxi.js). It used to be a single puff on the centreline 1.9 back, which
// is behind the axle and between the wheels — dust with nothing under it. Coming off the tyres
// instead gives the mode the thing that reads as traction breaking: two trails that separate on a
// straight and swing apart through a corner, because the outside wheel is travelling further than
// the inside one. They still merge behind the car — a puff swells to END_SIZE 2.3 against a track
// of 2 × 0.83 — so what the wide shot keeps is a wider wake, and what the close shot gains is a
// pair of sources. Same puff either side: this is the one effect duplicated, not a new one.
let lastDustAt = 0;

// The tyres on a wet road (`?wet=`, see util/shot.js): water spray off the rear pair, and wet
// tracks behind them. Both read how wet the ground under the car is — the squall's wet map, or
// the storm's one city-wide level — and the tracks also carry `tyreWet`, how much water the treads
// are still holding, so they print a little way out onto dry road past the edge of the cell's trail
// and fade as the car drives it off.
const WET_TYRES = getWetTyres();
const WET_DUST_OFF = 0.25;     // ground this wet throws water rather than dust
const SPRAY_MIN_V = 3;         // below this a tyre rolls through the water rather than throwing it
const SPRAY_STEP = 0.55;       // units between stamps; per tyre
const TRACK_STEP = 0.42;       // the rubber's spacing, so the streaks blend the same way
const TREAD_DRY = 14;          // units of dry road that take the treads' water down by e
const TRACK_DARK = paletteColor('wetTrack');
const TRACK_SHEEN = paletteColor('wetSheen');
const TRACK_HUE = new THREE.Color();
let roadWet = 0;
let tyreWet = 0;
let lastSprayAt = 0;
let lastTrackAt = 0;
let lastTyreAt = 0;

function groundWetAt(x, z) {
  if (squall) return squall.wetAt(x, z);
  if (storm) return stormWet;
  return 0;
}

function wetTyres() {
  const car = traffic.taxi;
  roadWet = groundWetAt(car.x, car.z);
  const moved = car.travelled - lastTyreAt;
  lastTyreAt = car.travelled;
  // Soaked straight up off a wet road, wrung out over distance on a dry one.
  tyreWet = roadWet >= tyreWet ? roadWet : tyreWet * Math.exp(-Math.max(0, moved) / TREAD_DRY);

  const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw), rz = Math.cos(car.yaw);
  const y = deckHeightAt(car.x, car.z).y;

  if (WET_TYRES.spray && roadWet > 0.15 && car.v > SPRAY_MIN_V) {
    if (car.travelled - lastSprayAt >= SPRAY_STEP) {
      lastSprayAt = car.travelled;
      // Speed against the cruise-to-overdrive range, times how much water there is to throw.
      const pace = THREE.MathUtils.clamp((car.v - SPRAY_MIN_V) / 14, 0, 1);
      const amount = Math.min(1, roadWet * 1.25) * (0.25 + 0.75 * pace) * (car.boost ? 1.25 : 1);
      for (const side of [-1, 1]) {
        spray.add(
          car.x - fx * TAXI_REAR_AXLE_BACK + rx * side * TAXI_REAR_TRACK,
          car.z - fz * TAXI_REAR_AXLE_BACK + rz * side * TAXI_REAR_TRACK,
          car.yaw, car.v, Math.min(1, amount), side, 0.25 + y,
        );
      }
    }
  } else {
    lastSprayAt = car.travelled;
  }

  if (WET_TYRES.tracks && tyreWet > 0.08 && car.v > 0.5) {
    if (car.travelled - lastTrackAt >= TRACK_STEP) {
      lastTrackAt = car.travelled;
      const strength = Math.min(1, tyreWet * 1.4);
      // Sheen on wet road, a dark print on dry: blended across the trail's own edge.
      const hue = TRACK_HUE.copy(TRACK_DARK).lerp(TRACK_SHEEN, THREE.MathUtils.smoothstep(roadWet, 0.1, 0.45));
      for (const side of [-1, 1]) {
        wetTracks.add(
          car.x - fx * TAXI_REAR_AXLE_BACK + rx * side * TAXI_REAR_TRACK,
          car.z - fz * TAXI_REAR_AXLE_BACK + rz * side * TAXI_REAR_TRACK,
          car.yaw, strength, hue,
        );
      }
    }
  } else {
    lastTrackAt = car.travelled;
  }
}

// The duck pond under a free-driven taxi (Tyler, 2026-12-02: "driving over the duck pond needs water
// vfx"). Nothing stops a car driving into the pond, so it throws it instead, through the squall's
// spray pool (game/spray.js): a splash off all four wheels on the frame it goes in, then a plume off
// each rear wheel every `POND_SPLASH_STEP` of travel while it is in (longer with speed, so the rate
// levels off: at the gas top a stamp is up to 16 particles every 1.3 units, ~175 alive out of the
// pool's 512 — the pool the squall's road spray also draws on), harder with speed — from
// `POND_SPLASH_MIN_V` at a quarter strength to the full `POND_SPLASH_MAX` at the gas top. The dust
// stays off while it is in (it reads `roadWet`), and it comes out with its tyres soaked, so it
// leaves wet tracks up the bank (`tyreWet`). "In" is the body's middle `POND_IN` inside the
// outline: a wheel clipping the rim is not a car in the water. Not on a Snow Day's rink — that is
// ice. `?pondsplash=classic` drives across in silence.
const POND_SPLASH = new URLSearchParams(window.location.search).get('pondsplash') !== 'classic';
const POND_IN = 0.4;
const POND_SPLASH_STEP = 0.6;
const POND_SPLASH_STEP_PER_V = 0.03;
const POND_SPLASH_MIN_V = 1;
const POND_SPLASH_MAX = 1.5;
// How many plumes per wheel the splash in throws, at a moderate entry and at the gas top.
const POND_ENTRY = [2, 5];
let inPond = false;
let lastPondAt = 0;

function pondSplash() {
  const pond = props.pond;
  const car = traffic.taxi;
  const live = POND_SPLASH && pond && !frozenPond && freeDrive?.active() && !car.staged;
  const now = live && pondDist(pond, car.x, car.z) < -POND_IN;
  if (!now) {
    if (inPond) tyreWet = 1;
    inPond = false;
    return;
  }
  roadWet = 1;
  const speed = Math.abs(car.v ?? 0);
  const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw), rz = Math.cos(car.yaw);
  const pace = THREE.MathUtils.clamp((speed - POND_SPLASH_MIN_V) / 15, 0, 1);
  const wheels = (fn) => {
    for (const [along, track] of [[TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK], [-TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK]]) {
      for (const side of [-1, 1]) fn(car.x + fx * along + rx * side * track, car.z + fz * along + rz * side * track, side);
    }
  };
  if (!inPond) {
    inPond = true;
    lastPondAt = car.travelled;
    if (speed >= POND_SPLASH_MIN_V) {
      const plumes = Math.round(POND_ENTRY[0] + (POND_ENTRY[1] - POND_ENTRY[0]) * pace);
      wheels((x, z, side) => {
        for (let k = 0; k < plumes; k++) spray.add(x, z, car.yaw, car.v, POND_SPLASH_MAX, side, POND_WATER_Y);
      });
    }
    return;
  }
  if (speed < POND_SPLASH_MIN_V) { lastPondAt = car.travelled; return; }
  if (Math.abs(car.travelled - lastPondAt) < POND_SPLASH_STEP + POND_SPLASH_STEP_PER_V * speed) return;
  lastPondAt = car.travelled;
  const amount = POND_SPLASH_MAX * (0.25 + 0.75 * pace);
  for (const side of [-1, 1]) {
    spray.add(car.x - fx * TAXI_REAR_AXLE_BACK + rx * side * TAXI_REAR_TRACK,
      car.z - fz * TAXI_REAR_AXLE_BACK + rz * side * TAXI_REAR_TRACK, car.yaw, car.v, amount, side, POND_WATER_Y);
  }
}

// The tyres on a lawn (Tyler, 2026-12-24: "grass areas need a unique wheel / vfx treatment").
// Joystick mode drives anywhere a building is not, parks included, and a lawn used to take a taxi
// exactly the way the tarmac did: the rubber went down under the grass where nobody could see it,
// and the dust came up white. On a lawn instead:
//
// - **Ruts.** Pressed, torn grass behind each rear tyre at any speed worth the name, and behind all
//   four through a slide, where the fronts swing out of the rears' path (`turfTracks`, 6s). Darker
//   and wider the harder the tyre is working.
// - **Clods.** Sod and soil arcing off the rear tyres and landing (game/turf.js): a spatter at a
//   cruise, a rooster tail under Loco, through a drift or a lock-up.
// - **Mud on the treads.** Off the lawn the tyres print brown onto the road for a few car lengths,
//   fading as they wipe clean (`tyreMud`, `MUD_WIPE`) — so a shortcut across the park shows.
// - **A rougher ride.** The road's bumps (sim/traffic.js `ROAD_BUMP_GAP`) come closer together and
//   harder (`car.rough`). Body pose only: grip and speed are the tarmac's.
//
// Under a squall the soil is mud (darker clods thrown lower, darker ruts) and the boost's dust
// stays down, as it does on a wet road. Not under a snow cover: the snow's own tracks (game/snow.js)
// already carve the lawn, and turf thrown out of a white field reads as a bug. Not while airborne,
// and not on the rails, which never leave the road. `?turf=classic` drives across a lawn as tarmac.
const TURF = new URLSearchParams(window.location.search).get('turf') !== 'classic';
const TURF_MIN_V = 1.5;          // below this a tyre rolls over the grass rather than tearing it
const TURF_STEP = 0.5;           // units between clod stamps, per tyre, plus TURF_STEP_PER_V · v
const TURF_STEP_PER_V = 0.03;    // so the rate levels off at the top rather than flooding the pool
const TURF_TRACK_STEP = 0.42;    // the rubber's spacing, so the streaks blend the same way
const TURF_SNOW_OFF = 0.3;       // snow this deep has the lawn covered
const MUD_WIPE = 9;              // units of road that take the treads' mud down by e
const LAWN_ROUGH = 2.2;          // bumps this much closer together, and this much harder (capped)
const LAWN_Y = KERB_H + 0.01;    // every lawn's surface (city/ground.js and the edge parks)
const TURF_MARK_Y = LAWN_Y + 0.025;
const MUD_ROAD_Y = 0.04;         // a hair over the rubber, so mud reads on top of it
const MUD_PAVE_Y = KERB_H + 0.045;
const TURF_TRACK = paletteColor('turfTrack');
const TURF_MUD = paletteColor('turfMud');
const MUD_TRACK = paletteColor('mudTrack');
const TURF_HUE = new THREE.Color();
const TURF_DUST = paletteColor('turfDust');
let tyreMud = 0;
let onLawnNow = false;
let lastTurfAt = 0;
let lastTurfTrackAt = 0;
let lastMudAt = 0;

function turfTyres() {
  const car = traffic.taxi;
  const live = TURF && freeDrive?.active() && !car.staged && !car.crashed
    && !(snow && snow.state.level > TURF_SNOW_OFF) && airborneHeight(car) < 0.05;
  const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw), rz = Math.cos(car.yaw);
  const rearX = car.x - fx * TAXI_REAR_AXLE_BACK, rearZ = car.z - fz * TAXI_REAR_AXLE_BACK;
  const lawnL = live && onGrass(rearX - rx * TAXI_REAR_TRACK, rearZ - rz * TAXI_REAR_TRACK);
  const lawnR = live && onGrass(rearX + rx * TAXI_REAR_TRACK, rearZ + rz * TAXI_REAR_TRACK);
  const moved = car.travelled - lastMudAt;
  lastMudAt = car.travelled;
  onLawnNow = lawnL || lawnR || (live && onGrass(car.x, car.z));
  car.rough = onLawnNow ? LAWN_ROUGH : 1;
  tyreMud = onLawnNow ? 1 : tyreMud * Math.exp(-Math.max(0, moved) / MUD_WIPE);
  if (!live) tyreMud = 0;

  const speed = Math.abs(car.v ?? 0);
  if (!live || speed < 0.5) { lastTurfAt = lastTurfTrackAt = car.travelled; return; }
  const wet = Math.min(1, groundWetAt(car.x, car.z) * 1.3);
  const sliding = Boolean(car.freeDrift) || Math.abs(car.freeSlip ?? 0) > FREE_SKID_SLIP || Boolean(car.freeUturn);
  const locked = car.braking && speed > BRAKE_SKID_V;
  const pace = THREE.MathUtils.clamp((speed - TURF_MIN_V) / 14, 0, 1);
  const push = (car.boost ? 1.3 : 1) * (sliding ? 1.5 : 1) * (locked ? 1.3 : 1);
  const work = pace * push;

  // The ruts, on the lawn — and the mud the treads carry off it onto whatever is next.
  if (Math.abs(car.travelled - lastTurfTrackAt) >= TURF_TRACK_STEP) {
    lastTurfTrackAt = car.travelled;
    const strength = Math.min(1, 0.5 + 0.4 * work + 0.2 * wet);
    TURF_HUE.copy(TURF_TRACK).lerp(TURF_MUD, 0.5 * wet);
    const wheels = sliding || locked
      ? [[TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK], [-TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK]]
      : [[-TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK]];
    for (const [along, track] of wheels) {
      for (const side of [-1, 1]) {
        const x = car.x + fx * along + rx * side * track;
        const z = car.z + fz * along + rz * side * track;
        if (onGrass(x, z)) {
          turfTracks.add(x, z, car.yaw, strength, TURF_HUE, TURF_MARK_Y);
        } else if (tyreMud > 0.06 && along < 0) {
          const y = freeDrive.collider.onRoad(x, z) ? MUD_ROAD_Y : MUD_PAVE_Y;
          turfTracks.add(x, z, car.yaw, Math.min(1, tyreMud * 1.2), MUD_TRACK, y);
        }
      }
    }
  }

  // The clods, off the rear tyres that are on the grass.
  if (speed < TURF_MIN_V || !(lawnL || lawnR)) { lastTurfAt = car.travelled; return; }
  if (Math.abs(car.travelled - lastTurfAt) < TURF_STEP + TURF_STEP_PER_V * speed) return;
  lastTurfAt = car.travelled;
  const amount = (0.2 + 0.8 * pace) * push;
  for (const side of [-1, 1]) {
    if (!(side < 0 ? lawnL : lawnR)) continue;
    turf.add(rearX + rx * side * TAXI_REAR_TRACK, rearZ + rz * side * TAXI_REAR_TRACK,
      car.yaw, car.v, amount, side, LAWN_Y, wet);
  }
}

function kickDust() {
  const car = traffic.taxi;
  // The brake joins the boost here for the same reason it lays rubber: the point of both effects is
  // that traction has broken, and a locked wheel throws exactly as much off the road as a spinning
  // one does. It stops on its own the moment the car does — this is paced by distance travelled.
  // A wet road throws water, not dust — `wetTyres` has the tyres while the ground under them is wet.
  const wetOut = ((WET_TYRES.spray || WET_TYRES.tracks) && roadWet > WET_DUST_OFF)
    || (onLawnNow && groundWetAt(car.x, car.z) > WET_DUST_OFF);
  // And the handbrake U-turn, which is a slide from start to finish with neither pedal down.
  const sliding = car.uturn?.sp;
  if ((!car.boost && !car.braking && !sliding) || car.v < 2 || wetOut) { lastDustAt = car.travelled; return; }
  if (car.travelled - lastDustAt < 0.47) return;
  lastDustAt = car.travelled;
  const fx = Math.cos(car.yaw);
  const fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw);
  const rz = Math.cos(car.yaw);
  // Off a lawn the dust is the soil's, a kerb up (`turfTyres`).
  for (const side of [-1, 1]) {
    dust.add(
      car.x - fx * TAXI_REAR_AXLE_BACK + rx * side * TAXI_REAR_TRACK,
      car.z - fz * TAXI_REAR_AXLE_BACK + rz * side * TAXI_REAR_TRACK,
      car.yaw, 1, 0.35, onLawnNow ? TURF_DUST : null, onLawnNow ? DUST_ROAD_Y + LAWN_Y : DUST_ROAD_Y,
    );
  }
}

/**
 * Cash out of the back of a boosting getaway. See game/cashtrail.js.
 *
 * **The gate is the robbery, not the boost**, and that is the one decision in this function. Money
 * off the back of any boosting taxi is a fun effect with nothing behind it — the player has not
 * got any money to lose, and the game already has a flying `$20` that means something precise. Off
 * the back of a *getaway* it is a picture of what is happening: a bag of notes in the back seat and
 * the lid off. It is one condition, so widening it to every boost is one word if that is wanted.
 *
 * Down here with the rubber, the dust and the plume, and for the reason they are: this is pinned to
 * where the car is *this* frame, after `traffic.update` has settled it. At the Loco top the taxi
 * covers 0.57 units in a frame, so a note emitted before that would leave the bumper visibly short.
 *
 * `deckHeightAt` rather than road level: the three river crossings are up to two units above the
 * water, and notes thrown off a bridge have to settle onto the deck rather than sink through it.
 */
function spillCash(dt) {
  const car = traffic.taxi;
  const spilling = boost.isActive() && fares.robbing() && !fares.state.gameOver;
  cashTrail.feed(dt, spilling, car, TAXI_TAILPIPE_HEIGHT + deckHeightAt(car.x, car.z).y, TRAIL_SCALE);
}

// A police squeal, heard from where the taxi is. The camera follows the taxi, so distance from it
// is distance from the middle of the screen: full level inside COP_SQUEAL_NEAR, gone by
// COP_SQUEAL_FAR, which is about where a car leaves the frame on a phone at play zoom. Past that
// it is a car the player cannot see, and a squeal with nothing to hang it on reads as the taxi's.
// A touch of pitch spread so a fleet cornering in turn is four cars rather than one sample.
const COP_SQUEAL_NEAR = 18;
const COP_SQUEAL_FAR = 55;
function copSquealAt(x, z) {
  const d = Math.hypot(x - traffic.taxi.x, z - traffic.taxi.z);
  const level = Math.min(1, Math.max(0, (COP_SQUEAL_FAR - d) / (COP_SQUEAL_FAR - COP_SQUEAL_NEAR)));
  if (level > 0) sfx?.play('copSkid', { gain: level, rate: 0.94 + Math.random() * 0.12 });
}

// The siren, heard from where the taxi is: the nearest car with its siren running (`car.siren`, the
// same flag the bar and the wash are written off — a patrol giving chase, a robbery's cops, the
// arrest crew), full inside SIREN_NEAR and easing down to SIREN_FLOOR by SIREN_FAR. A floor rather
// than the squeal's silence past the edge of the frame, because a siren is the one sound that
// should carry: a chase on the far side of the map is still after *you*, and the off-screen wash
// (game/sirenglow.js) is already saying so with its light. The master is Block 2's
// `25_NPC_siren_loop`, -28.5 dB RMS against the crash's -26.3, so it ships at 0 dB.
const SIREN_NEAR = 18;
const SIREN_FAR = 70;
const SIREN_FLOOR = 0.35;
function sirenLevel() {
  let d = Infinity;
  for (const car of traffic.cars) {
    if (!car.siren || car.crashed) continue;
    d = Math.min(d, Math.hypot(car.x - traffic.taxi.x, car.z - traffic.taxi.z));
  }
  if (d === Infinity) return 0;
  const k = Math.min(1, Math.max(0, (SIREN_FAR - d) / (SIREN_FAR - SIREN_NEAR)));
  return SIREN_FLOOR + (1 - SIREN_FLOOR) * k;
}

/**
 * What the siren bed plays: the police, or with none about the taxi's own fake siren (game/fakesiren.js), which is the
 * same recording run fast. A cheap one ought to sound small and shrill, and it must never be taken for a cop behind you.
 */
const FAKE_SIREN = { siren: 0.75, sirenRate: 1.4 };
function sirenBed() {
  const siren = sirenLevel();
  return siren === 0 && fakeSiren.running() ? FAKE_SIREN : { siren };
}

// --- Block 2: the city's sounds ------------------------------------------------------------------
//
// Everything below is heard from somewhere. `placeAt` is the one place that says how far a point is
// from the listener and where it sits across the screen; the falloff itself is in mix.json's `place`
// (sfx.js `falloff`), so the ⚙️ panel can move it. See docs/audio.md.
//
// **The listener is the middle of the screen, not the taxi** (Tyler, October 2026): the player pans
// away to look at things, and panning over to the court should bring the court up. The camera
// follows the taxi while nobody is panning, so in play the two are nearly the same point. The siren
// and the cop squeal still measure from the taxi — they are about the taxi being chased.
const placeProbe = new THREE.Vector3();
function placeAt(x, z, y = 0) {
  const ear = controller.state.target;
  const d = Math.hypot(x - ear.x, z - ear.z);
  placeProbe.set(x, y, z).project(camera);
  // Framed as a phone (the ⚙️ panel's 📱), the screen's edges are the frame's, not the window's.
  return { d, pan: placeProbe.x * (phoneFrame?.panScale() ?? 1) };
}

// The street works: one zone a run, heard from the middle of its closed block while it stands.
function roadworkSpot() {
  const edge = roadwork.state.edge;
  const phase = roadwork.state.phase;
  if (!edge || phase === 'waiting' || phase === 'gone') return null;
  const net = cityNetwork();
  const a = net.nodeById.get(edge.a);
  const b = net.nodeById.get(edge.b);
  if (!a || !b) return null;
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, level: roadwork.state.alpha ?? 1 };
}

// The barges' gulls: the barge carrying them nearest the listener, while it is on the river. A boat
// keeps its place as `x`/`z` (its `mesh` is the drawn hull); boats.js drops it from the list once
// it has sailed off, so anything in the list is on the water.
function nearestGulls() {
  const ear = controller.state.target;
  let best = null;
  for (const b of boats?.boats ?? []) {
    if (!b.gulls) continue;
    const d = Math.hypot(b.x - ear.x, b.z - ear.z);
    if (!best || d < best.d) best = { d, x: b.x, z: b.z };
  }
  return best;
}

// What the L's deck must not hide (game/ltrain.js): every rider waiting on a kerb and the drop-off
// pin of the fare aboard, neither of which has any other way of showing through. **Not the taxi**:
// it wears the ghost outline (geometry/ghostoutline.js), which traces it through the deck exactly
// as it does through a tower, so the deck stays solid over it the way a building does (Tyler,
// 2026-10-20: "why does the train track fade out around the taxi and not just stay solid like
// buildings"). A hole following the cab round was the one thing in the city that moved with it.
// `?trainfade=classic` thins the deck over the taxi as well, which is what it did before.
// Reused rather than allocated per frame.
const classicTrainFade = new URLSearchParams(window.location.search).get('trainfade') === 'classic';
const ltrainFade = [];
function ltrainFadePoints() {
  ltrainFade.length = 0;
  // Behind the title menu the subject is whatever the reel has cut to (game/titlereel.js).
  if (title?.holding() && titleReel && !storyCam) ltrainFade.push(...titleReel.fadePoints());
  const t = traffic.taxi;
  if (classicTrainFade) ltrainFade.push({ x: t.x, z: t.z });
  for (const slot of fares.slots) {
    for (const pin of [slot.passenger, slot.destination]) {
      if (!pin.group.visible || !slot.root.visible) continue;
      // The post, out on the kerb: the pin's own group stands on the middle of the junction.
      pin.postGroup.getWorldPosition(ltrainProbe);
      ltrainFade.push({ x: ltrainProbe.x, z: ltrainProbe.z });
    }
  }
  return ltrainFade;
}
const ltrainProbe = new THREE.Vector3();

/**
 * The city's beds alone, with the run over and the taxi silent — under the New Move card after the
 * run, which otherwise returns before `sfx.update`. The world is frozen, so the beds hold wherever
 * they stood; the radio stays faded out (`fadeMusic`), as it is for the rest of the run's end.
 */
function cityAudio(dt) {
  sfx?.update(dt, traffic.taxi, {
    cruise: SPEED, top: boostCruise(), holding: false, over: true, city: true,
    ambient: ambientLevels(),
  });
}

/** The ambient beds' levels for this frame — handed to `sfx.update` as `ambient`. */
function ambientLevels() {
  const t = traffic.taxi;
  const out = { city: { level: 1 } };
  const works = roadworkSpot();
  if (works) out.construction = { ...placeAt(works.x, works.z), level: works.level };
  if (props.court) out.court = placeAt(props.court.x, props.court.z);
  // The boom box's music goes here once there is a file for it: a bed keyed like the court's
  // (FILES, SOUNDS, PLACED, LOOPS, AMBIENT and LOOP_SECONDS in game/sfx.js), placed at its speakers —
  //   if (boombox.emitter) out.boombox = placeAt(boombox.emitter.x, boombox.emitter.z);
  // — and a pin for it beside the court's in `soundSources` below.
  const gulls = nearestGulls();
  if (gulls) out.seagulls = placeAt(gulls.x, gulls.z, 4);
  // The L's rumble, from the middle of the train and swelling with its own speed, so it rolls in and
  // out with the ramps at each end (`ltrain.emitter()` is null while the line is empty). Tyler's
  // recording of a train going by, its steady middle looped, so the falloff makes the pass-by.
  const el = ltrain?.emitter();
  if (el) out.ltrain = { ...placeAt(el.x, el.z, el.y), level: el.level };
  // Rain is where the taxi is: the squall's cell grown by the lens's reach, so it is heard a little
  // before the drops land; the storm is the whole city at once. Not placed — it is all around.
  const rainLevel = squall ? squall.rainNear(t.x, t.z, LENS_REACH) : storm ? storm.state.rain : 0;
  out.rain = { level: rainLevel };
  return out;
}

// The one-shots: read off each system's own counters and phases, so none of them needs a callback
// it did not already have. Every one is a no-op until the first tap has started the audio, and
// until its own file has decoded.
const birdCounts = flocks.map((f) => ({ up: f.state.flights, down: f.state.landings }));
const loftCounts = { up: 0, down: 0 };
let lastBridgePhase = drawbridge?.state.phase ?? null;
let bridgeVoice = null;
let bridgeSince = 0;
let lastFlights = flyover.state.flights;
let planeVoice = null;
let lastVisits = chopper.state.visits;
let heliVoice = null;
let lastOpeningPhase = null;
let spawnHeard = false;
let lastEntryT = 0;
// The aeroplane's run is ~10s of which the middle ~6 are on screen; the master is 7.25s, so it
// starts this far in, which centres it on the pass. It is steered by distance besides.
const PLANE_LEAD = 1.4;
// The drawbridge master is the whole cycle in one (26s), from the arms starting down. The deck
// clears *before* that (game/drawbridge.js), so a held span holds the sound back rather than
// stretching the middle of it. It is steered for as long as it can be sounding.
const BRIDGE_SECONDS = 26;
// The fade when the gates start rising: a time constant, so it is all but silent by ~0.75s.
const BRIDGE_CUT = 0.15;

function cityOneShots(dt) {
  if (!sfx) return;
  // The city building itself, once per entrance, on the first frame of it there is a context and a
  // decoded spawn take — `play` answers null until both, so this keeps asking for as long as the
  // city is still rising and gives up once it has risen. Not gated on `sfx.state.ready`: that waits
  // for all ~75 files, and on a slow decode the entrance was over first and the spawn never played.
  // Re-armed when the entrance's clock goes back to zero, which is the ⚙️ panel's replay.
  const entryT = cityEntry.time();
  if (entryT < lastEntryT) spawnHeard = false;
  lastEntryT = entryT;
  if (!spawnHeard && cityEntry.running() && sfx.play('spawn')) spawnHeard = true;

  // The depot's door going up at the start of a run. Only out of 'settle' — the repair visit's
  // second 'door' is the same door already running.
  const phase = opening?.phase?.() ?? null;
  if (phase === 'door' && lastOpeningPhase === 'settle' && garage) {
    sfx.play('gate', { at: placeAt(garage.entrySite.x, garage.entrySite.z) });
  }
  lastOpeningPhase = phase;

  // Pigeons: the frame a flock scatters (`takeOff`), and the frame the last of it is down.
  flocks.forEach((flock, n) => {
    const c = birdCounts[n];
    if (flock.state.flights !== c.up) {
      const p = flock.state.launch;
      sfx.play('birdsUp', { at: placeAt(p.x, p.z) });
    }
    if (flock.state.landings !== c.down) {
      const p = flock.centre();
      sfx.play('birdsDown', { at: placeAt(p.x, p.z) });
    }
    c.up = flock.state.flights;
    c.down = flock.state.landings;
  });
  // The rooftop's (game/pigeonkeeper.js), in the same two recordings.
  if (pigeons) {
    const { flights, landings } = pigeons.state;
    const at = () => placeAt(pigeons.site.anchor.x, pigeons.site.anchor.z);
    if (flights !== loftCounts.up) sfx.play('birdsUp', { at: at() });
    if (landings !== loftCounts.down) sfx.play('birdsDown', { at: at() });
    loftCounts.up = flights;
    loftCounts.down = landings;
  }

  // The drawbridge: the whole cycle in one file, from the barriers starting down.
  if (drawbridge) {
    const span = drawbridge.span;
    const at = placeAt(span.cx, (span.z0 + span.z1) / 2);
    const bp = drawbridge.state.phase;
    if (bp === 'closing' && lastBridgePhase !== 'closing') {
      bridgeVoice = sfx.play('bridge', { at, steered: true });
      bridgeSince = 0;
    }
    // Cut it as the gates start back up. The file runs the full 26s, and a lift that a boat
    // releases early has the deck home and the arms rising while the bell is still ringing.
    if (bp === 'raising' && lastBridgePhase !== 'raising' && bridgeVoice) {
      sfx.release(bridgeVoice, BRIDGE_CUT);
      bridgeVoice = null;
    }
    lastBridgePhase = bp;
    if (bridgeVoice) {
      bridgeSince += dt;
      sfx.steer(bridgeVoice, 'bridge', at);
      if (bridgeSince > BRIDGE_SECONDS) bridgeVoice = null;
    }
  }

  // The aeroplane, from its launch, steered as it crosses.
  if (flyover.state.flights !== lastFlights) {
    lastFlights = flyover.state.flights;
    const p = flyover.group.position;
    planeVoice = sfx.play('plane', { delay: PLANE_LEAD, at: placeAt(p.x, p.z, p.y), steered: true });
  }
  if (planeVoice) {
    const p = flyover.group.position;
    sfx.steer(planeVoice, 'plane', placeAt(p.x, p.z, p.y));
    if (!flyover.state.active) planeVoice = null;
  }

  // The rooftop helicopter, from the start of a visit to the moment it is gone.
  if (chopper.state.visits !== lastVisits) {
    lastVisits = chopper.state.visits;
    heliVoice = sfx.play('heli', {
      at: placeAt(chopper.state.x, chopper.state.z, chopper.state.y), steered: true,
    });
  }
  if (heliVoice) {
    sfx.steer(heliVoice, 'heli', placeAt(chopper.state.x, chopper.state.z, chopper.state.y));
    if (chopper.state.mode === 'away') { sfx.release(heliVoice, 0.6); heliVoice = null; }
  }
}

// The ⚙️ panel's ⚡ buttons (game/audiopanel.js): make the rare thing behind a sound happen now,
// rather than waiting a minute or three for it. Each one starts the *real* event — the systems'
// own `launch`/`visit`/`takeOff`/`request`, the ones shot mode stages with — so the sound arrives
// through `cityOneShots` above, placed and steered exactly as in play. Each answers null, or why
// it could not.
const soundTriggers = {
  spawn: () => { cityEntry.replay(traffic.taxi); replayLTrainIntro(traffic.taxi); return null; },
  plane: () => {
    if (flyover.state.active) return 'already crossing';
    flyover.launch();
    return null;
  },
  heli: () => {
    if (!chopper.group) return 'no helipad in this city';
    if (chopper.state.mode !== 'away') return 'already on a visit';
    chopper.visit();
    return null;
  },
  // The flock nearest the taxi, since a scatter is heard from where the birds are. Its landing,
  // `birdsDown`, follows on its own once it has settled again.
  birdsUp: () => {
    const grounded = flocks.filter((f) => f.state.mode === 'ground');
    if (!grounded.length) return 'every flock is in the air';
    const t = traffic.taxi;
    const dist = (f) => { const c = f.centre(); return Math.hypot(c.x - t.x, c.z - t.z); };
    grounded.reduce((a, b) => (dist(b) < dist(a) ? b : a)).takeOff();
    return null;
  },
  ltrain: () => {
    if (!ltrain) return 'no L train in this city';
    if (ltrain.state.phase === 'run') return 'already running';
    ltrain.launch();
    return null;
  },
  bridge: () => {
    if (!drawbridge) return 'no drawbridge in this city';
    if (drawbridge.state.phase !== 'open') return 'already cycling';
    // Lowered again by its own hold (HOLD_SECONDS in game/drawbridge.js) with no boat to wait for.
    drawbridge.request();
    return null;
  },
  // The walk-off, staged: a rider on one fixed kerb corner storms off with the purple curse bubble
  // (`fares.demoBail`), the camera peeks at them, and the sound plays from that corner — so what
  // is heard can be seen (Tyler, October 2026). Placed sounds are heard from the 👂, the camera's
  // target, and the peek is what brings the 👂 to that corner — so the sound is played as heard
  // from where the camera is going (full level, centred) rather than from where it starts. Placed
  // from the start of the pan, it could be past `far`, and a placed one-shot that far off is not
  // played at all: that is how this button once did nothing while the label blamed the min gap.
  angry: () => {
    if (!sfx?.state.ready) return 'no audio yet (tap the game)';
    const kerb = fares.demoBail();
    if (!kerb) return 'every rider slot is busy';
    releaseCameraToPlayer();
    controller.peekAt(kerb.x, kerb.z, () => traffic.taxi, () => { cameraTakenOver = false; });
    if (!sfx.play('angry', { at: { d: 0, pan: 0 } })) return 'inside its min gap';
    return null;
  },
};
soundTriggers.birdsDown = soundTriggers.birdsUp;

// ⏸ Hold (the ⚙️ panel): one moving source frozen where it is — its own update skipped, so the
// taxi and the rest of the city carry on — with its sound looping and steered off it, so the
// falloff can be tuned by driving to and from something that stays put. Held, a source is
// `{ sound, voice, flock? }`; `heldSounds` below loops each. Holding something that is not in the
// air sends it up first and steps it to where it can be seen. The L train is the exception to the
// looping: its sound is a bed, which `ambientLevels` already plays off the train for as long as it
// stands mid-run, so holding it only has to stop it moving.
const holds = { plane: null, heli: null, birds: null, ltrain: null };
const holdOf = (key) => (key === 'birdsUp' || key === 'birdsDown' ? 'birds' : key);
function heldAt(which) {
  if (which === 'plane') { const p = flyover.group.position; return placeAt(p.x, p.z, p.y); }
  if (which === 'heli') return placeAt(chopper.state.x, chopper.state.z, chopper.state.y);
  const c = holds.birds.flock.centre();
  return placeAt(c.x, c.z);
}
function setHold(key, on) {
  const which = holdOf(key);
  const held = holds[which];
  if (!on) {
    if (!held) return null;
    holds[which] = null;
    // The plane and the chopper go on with the loop playing out as their own voice, steered as
    // usual; the birds' scatter is only ever a one-shot, so it just fades.
    if (which === 'plane' && held.voice) { sfx?.unloop(held.voice); planeVoice = held.voice; }
    else if (which === 'heli' && held.voice) { sfx?.unloop(held.voice); heliVoice = held.voice; }
    else if (held.voice) sfx?.release(held.voice, 0.3);
    return null;
  }
  if (held) return null;
  let flock = null;
  if (which === 'ltrain') {
    if (!ltrain) return 'no L train in this city';
    // An empty line is sent a train and stepped to the middle of its run, over the city at cruise.
    if (ltrain.state.phase !== 'run') {
      ltrain.launch();
      for (let step = 0; step < 60 * 30 && ltrain.state.t < ltrain.runTime / 2; step++) ltrain.update(1 / 60);
    }
  } else if (which === 'plane') {
    if (!flyover.state.active) {
      flyover.launch();
      // To the middle of the run, which is over the city (`s` runs -RUN_MARGIN..RUN_MARGIN).
      while (flyover.state.active && flyover.state.s < 0) flyover.update(1 / 60);
    }
    lastFlights = flyover.state.flights;   // or `cityOneShots` starts its own pass on top
    if (planeVoice) { sfx.release(planeVoice, 0.2); planeVoice = null; }
  } else if (which === 'heli') {
    if (!chopper.group) return 'no helipad in this city';
    if (chopper.state.mode === 'away') {
      chopper.visit();
      // Down onto the pad; capped, in case a visit ever cannot finish its approach.
      for (let step = 0; step < 60 * 30 && !['settle', 'idle'].includes(chopper.state.mode); step++) {
        chopper.update(1 / 60);
      }
    }
    lastVisits = chopper.state.visits;
    if (heliVoice) { sfx.release(heliVoice, 0.2); heliVoice = null; }
  } else {
    const t = traffic.taxi;
    const dist = (f) => { const c = f.centre(); return Math.hypot(c.x - t.x, c.z - t.z); };
    const seen = flocks.filter((f) => f.state.mode !== 'gone');
    if (!seen.length) return 'every flock has flown off';
    flock = seen.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    // A flock on the ground is sent up and held a second into the climb, where it is in the air.
    if (flock.state.mode === 'ground') {
      flock.takeOff();
      for (let step = 0; step < 60; step++) flock.update(1 / 60);
    }
    const n = flocks.indexOf(flock);
    birdCounts[n].up = flock.state.flights;
    birdCounts[n].down = flock.state.landings;
  }
  holds[which] = { sound: key, voice: null, flock };
  return null;
}
/** Loop each held source's sound, aimed at where it is frozen. Every frame, after `cityOneShots`. */
function heldSounds() {
  if (!sfx) return;
  for (const which of Object.keys(holds)) {
    const held = holds[which];
    if (!held || which === 'ltrain') continue;
    const at = heldAt(which);
    if (!held.voice || held.voice.ended) held.voice = sfx.play(held.sound, { at, steered: true, loop: true });
    else sfx.steer(held.voice, held.sound, at);
  }
}
const soundHolds = Object.fromEntries(['plane', 'heli', 'birdsUp', 'birdsDown', 'ltrain'].map((key) => [key, {
  held: () => Boolean(holds[holdOf(key)]),
  set: (on) => setHold(key, on),
}]));

// The falloff circles for the ⚙️ panel (game/soundrings.js): every placed source the frame can
// name, so the panel's "Full within"/"Silent past" sliders have something to move.
const soundRings = sfx && debugMode ? tagFx(scene, () => createSoundRings(scene)) : null;
// ...and a 🔊 pin over each, whose chips open the ⚙️ panel on that sound (game/soundpins.js).
const soundPins = sfx && debugMode ? createSoundPins({
  project: projectToScreen,
  viewport,
  onPick: (key) => debugPanel?.showSound(key),
  groundAt: groundUnder,
  onResize: (key, part, radius, done) => debugPanel?.setPlace(key, part, radius, done),
}) : null;
// Viewport pixels to the ground under them — the ring handles' drag.
const groundRay = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const groundHit = new THREE.Vector3();
function groundUnder(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  groundRay.setFromCamera(new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  ), camera);
  return groundRay.ray.intersectPlane(groundPlane, groundHit) ? { x: groundHit.x, z: groundHit.z } : null;
}
const screenRight = new THREE.Vector3();
// Where the panel's ▶ plays a sound from: its pin nearest the 👂 (the birds have one per flock),
// measured the way the game measures it. Null for a sound with no pin on the map right now.
function soundPlace(key) {
  const ear = controller.state.target;
  let best = null;
  for (const s of soundSources()) {
    if (s.key !== key) continue;
    if (!best || Math.hypot(s.x - ear.x, s.z - ear.z) < Math.hypot(best.x - ear.x, best.z - ear.z)) best = s;
  }
  return best ? placeAt(best.x, best.z, best.y ?? 0) : null;
}
function soundSources() {
  const out = [];
  const works = roadworkSpot();
  if (works) out.push({ key: 'construction', x: works.x, z: works.z });
  if (props.court) out.push({ key: 'court', x: props.court.x, z: props.court.z });
  const gulls = nearestGulls();
  if (gulls) out.push({ key: 'seagulls', x: gulls.x, z: gulls.z });
  if (garage) out.push({ key: 'gate', x: garage.entrySite.x, z: garage.entrySite.z });
  // Not placed — the speaker plays at full level while the taxi is in the lot — but it has a spot on
  // the map, so it gets a pin to find its controls by. No `place` entry, so no rings.
  if (burger) out.push({ key: 'driveThru', x: burger.entrySite.x, z: burger.entrySite.z });
  if (drawbridge) {
    const span = drawbridge.span;
    out.push({ key: 'bridge', x: span.cx, z: (span.z0 + span.z1) / 2 });
  }
  for (const flock of flocks) {
    const c = flock.centre();
    out.push({ key: 'birdsUp', x: c.x, z: c.z }, { key: 'birdsDown', x: c.x, z: c.z });
  }
  if (chopper.state.mode !== 'away') {
    out.push({ key: 'heli', x: chopper.state.x, z: chopper.state.z, y: chopper.state.y });
  }
  if (flyover.state.active) {
    const p = flyover.group.position;
    out.push({ key: 'plane', x: p.x, z: p.z, y: p.y });
  }
  // The L train, from its middle while it runs — where its bed plays from (`ambientLevels`).
  const train = ltrain?.emitter();
  if (train) out.push({ key: 'ltrain', x: train.x, z: train.z, y: train.y });
  return out;
}

// The drive-through's speaker, once per visit — the player's, never an ambient car's: on the frame
// the lot takes the taxi, faded out on the frame it hands it back. The visit is timed to the clip
// (TAXI_ORDER_DWELL in game/drivethru.js) with two seconds to spare, so the fade has nothing left
// to trim unless the lane was queued.
// The radio ducks for the length of it, or the speaker is under the music.
let driveThruVoice = null;
function driveThruSpeaker() {
  // The lunch rush orders for you, so there is only the handing over to say, at the window.
  const lunch = Boolean(lunchRush?.ordering());
  const inLot = Boolean(burgerRun?.holdsTaxi()) && (!lunch || burgerRun.atWindow());
  if (inLot && driveThruVoice == null) {
    const from = lunch ? HANDOVER_AT : 0;
    driveThruVoice = sfx?.play('driveThru', { from }) ?? false;
    sfx?.duckMusic(true);
    // Heard, not read: the words would sit over the orders coming out of the window and the event's own card.
    if (!lunch) orderTalk?.start();
  }
  if (!inLot && driveThruVoice != null) {
    if (driveThruVoice) sfx.release(driveThruVoice, 0.4);
    sfx?.duckMusic(false);
    orderTalk?.stop();
    driveThruVoice = null;
  }
}

// Cops in a chase — the robbery's and the patrol's — lay rubber and squeal the way the taxi does — corners carried at
// speed, their own overtake, and the swing into a roadblock. The rule is `copLaysRubber` in
// sim/traffic.js; this is only the pools. Rear wheels off the anchors the ambient body is built
// at, and per car, so spacing and the once-per-slide squeal each follow their own car.
const COP_REAR = wheelAnchors(CAR_LEN, CAR_W).filter((w) => !w.front && w.z > 0)
  .map(({ x, z }) => ({ x: x * TAXI_SCALE, z: z * TAXI_SCALE }))[0];
const copSkidAt = new WeakMap();
const copWasSliding = new WeakSet();
/**
 * Rubber off the street race's loser as it skids in beside the winner — the cop's stamp (`copRubber`)
 * off its two back wheels as drawn.
 */
function raceRubber() {
  const car = raceSkid;
  if (!car || car.v < 0.5) { raceSkidAt = -Infinity; return; }
  if (car.travelled - raceSkidAt < 0.42) return;
  raceSkidAt = car.travelled;
  const fx = Math.cos(car.yaw);
  const fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw);
  const rz = Math.cos(car.yaw);
  for (const side of [-1, 1]) {
    skids.add(car.x + fx * COP_REAR.x + rx * side * COP_REAR.z,
      car.z + fz * COP_REAR.x + rz * side * COP_REAR.z, car.yaw);
  }
}

// The burnout on the line (Tyler: "when holding loco during the countdown have the taxi doing a
// braked burnout (wheels spinning, smoke, fire tailpipes etc."): the pill down through the count
// with the taxi held on `parked`. The tailpipe plume is already burning — Loco Mode is on, and
// `locoFlame` does not ask whether the car is moving — so this is everything a held car cannot
// produce off distance travelled: white smoke boiling off the back tyres, rubber building up under
// them, the squeal, and the body squatting and shaking on its springs. The rear wheels are part of
// the merged shell (geometry/taxi.js), so they cannot be turned on their own; the smoke and the
// shake are what say they are spinning. `?raceburnout=classic` keeps a still car with the plume.
const raceBurnoutOn = new URLSearchParams(window.location.search).get('raceburnout') !== 'classic';
// One puff off each back tyre this often. 2 / 0.07 × LIFE (1.05s) ≈ 30 live puffs of the dust
// pool's 200, so the rest of the city's dust is not starved.
const BURNOUT_PUFF_EVERY = 0.07;
const BURNOUT_PUFF_SCALE = 1.35;
// A pair of marks every so often, so the patch darkens the longer it is held.
const BURNOUT_RUBBER_EVERY = 0.3;
// A squeal on the press and again while it is held. The takes are ~0.8s.
const BURNOUT_SQUEAL_EVERY = 1.1;
// The shake: nose up (the tail squats under power) and a fast roll and pitch shiver, in radians.
const BURNOUT_SQUAT = 0.035;
const BURNOUT_SHIVER = 0.018;
const burnout = { on: false, t: 0, puff: 0, rubber: 0, squeal: 0 };

function raceBurnout(dt) {
  const car = traffic.taxi;
  const on = raceBurnoutOn && Boolean(race?.burningOut()) && !fares.state.gameOver;
  if (!on) {
    if (burnout.on) {
      burnout.on = false;
      car.joltRoll = 0;
      car.joltPitch = 0;
    }
    return;
  }
  if (!burnout.on) {
    burnout.on = true;
    burnout.t = 0;
    burnout.puff = 0;
    burnout.rubber = 0;
    burnout.squeal = 0;
  }
  burnout.t += dt;
  // Eased in over a fifth of a second, so it winds up rather than switching on.
  const k = Math.min(1, burnout.t / 0.2);
  car.joltPitch = k * (BURNOUT_SQUAT + BURNOUT_SHIVER * Math.sin(burnout.t * 47));
  car.joltRoll = k * BURNOUT_SHIVER * Math.sin(burnout.t * 59 + 1.3);

  const fx = Math.cos(car.yaw);
  const fz = -Math.sin(car.yaw);
  const rx = Math.sin(car.yaw);
  const rz = Math.cos(car.yaw);
  burnout.puff -= dt;
  if (burnout.puff <= 0) {
    burnout.puff += BURNOUT_PUFF_EVERY;
    for (const side of [-1, 1]) {
      dust.add(
        car.x - fx * TAXI_REAR_AXLE_BACK + rx * side * TAXI_REAR_TRACK,
        car.z - fz * TAXI_REAR_AXLE_BACK + rz * side * TAXI_REAR_TRACK,
        car.yaw, BURNOUT_PUFF_SCALE, 0.45,
      );
    }
  }
  burnout.rubber -= dt;
  if (burnout.rubber <= 0) {
    burnout.rubber += BURNOUT_RUBBER_EVERY;
    stampRearRubber(car);
  }
  burnout.squeal -= dt;
  if (burnout.squeal <= 0) {
    burnout.squeal += BURNOUT_SQUEAL_EVERY;
    sfx?.play('skid', { gain: 0.7 });
  }
}

function copRubber() {
  for (const car of traffic.policeCars) {
    const sliding = copLaysRubber(car);
    if (sliding && !copWasSliding.has(car)) copSquealAt(car.x, car.z);
    if (sliding) copWasSliding.add(car); else copWasSliding.delete(car);
    if (!sliding) { copSkidAt.set(car, car.travelled); continue; }
    if (car.travelled - (copSkidAt.get(car) ?? -Infinity) < 0.42) continue;
    copSkidAt.set(car, car.travelled);
    const fx = Math.cos(car.yaw);
    const fz = -Math.sin(car.yaw);
    const rx = Math.sin(car.yaw);
    const rz = Math.cos(car.yaw);
    for (const side of [-1, 1]) {
      skids.add(
        car.x + fx * COP_REAR.x + rx * side * COP_REAR.z,
        car.z + fz * COP_REAR.x + rz * side * COP_REAR.z,
        car.yaw,
      );
    }
  }
}

// The "add it to your Home Screen" screen, on iOS in a browser tab — the one platform with no
// install affordance of its own. See game/homescreen.js for the detection and for why it is worth
// showing. It bows out on every other platform and on a device that already launched from the Home
// Screen icon, so there is nothing to gate here beyond shot mode: a screenshot is not a place to
// advertise anything. `?hometip` forces it up anywhere, since this path is otherwise invisible on
// the machine the layout is being written on.
//
// Built here rather than after the boot below because the frame loop reads its `holding` flag from
// the very first frame.
const homeTip = shot ? null : createHomeScreenTip(document.getElementById('home-tip'), {
  force: new URLSearchParams(window.location.search).has('hometip'),
});

// The title screen: Play, Settings, Credits, over the live city — see game/titlescreen.js. It parks
// the run on the same terms the Home Screen tip does (`parked()` below), and Play is what lets the
// run begin. Not in shot mode, not on `?title=off` (the escape hatch `?vignette=off` is, for anyone
// iterating on the run itself), and not on the reload "Play again" does — that player has already
// pressed Play once.
const TITLE_SKIP_KEY = 'simTaxi.skipTitle';
function skipTitleNextLoad() {
  try { window.sessionStorage.setItem(TITLE_SKIP_KEY, '1'); } catch { /* soft: they see the menu */ }
}
function consumeTitleSkip() {
  try {
    const skip = window.sessionStorage.getItem(TITLE_SKIP_KEY) === '1';
    window.sessionStorage.removeItem(TITLE_SKIP_KEY);
    return skip;
  } catch { return false; }
}
// One line of the backstory read out, for `tellBackstory`: null when there is nothing to hear (muted,
// not decoded yet, `?introvo=classic`), and the line is told in text alone.
function speakBackstory(i) {
  const name = BACKSTORY_VOICES[i];
  const voice = name && backstoryVoiced() ? sfx?.play(name) : null;
  if (!voice) return null;
  return {
    seconds: voice.src.buffer.duration,
    stop: () => sfx.release(voice, 0.08),
    ended: () => Boolean(voice.ended),
  };
}
function startBackstory(screen, done) {
  if (radioCue) radioCueDue = true;
  tellBackstory(screen, { done, speak: speakBackstory });
  // The camera goes to the garage and drifts there while dispatch talks (`storyFrame`) — so Play
  // then eases down onto the door from close by. Off the slide it flies there (`STORY_GLIDE`),
  // one continuous shot (Tyler, 2026-10-22); off the reel, which is all cuts, it cuts under the
  // wipe, and so does reduced motion.
  const glide = !titleReel && !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const atGarage = () => {
    titleReel?.clear();
    const { target, zoom } = controller.state;
    storyCam = { t: 0, glide, from: { x: target.x, z: target.z, zoom } };
  };
  if (opening) { if (wipe && !glide) wipe.cut(atGarage); else atGarage(); }
}
/**
 * Demo mode holds between Play and the story for one more tap anywhere (or Enter/Space), so the
 * presenter can talk over the city first (Tyler, 2026-10-25). Nothing on screen says so — a prompt
 * would be talking to the audience. The camera stays on the title's slow slide meanwhile, which is
 * built to be watched for minutes, and the glide to the garage waits for the tap: the story's own
 * drift moves 0.35 units a second and would have wandered ~20 units off the door over a minute's
 * preamble.
 */
function holdForPreamble(screen, then) {
  const layer = document.createElement('div');
  layer.className = 'title-story';
  screen.append(layer);
  const go = (event) => {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    layer.remove();
    window.removeEventListener('keydown', go, true);
    then();
  };
  layer.addEventListener('click', go);
  window.addEventListener('keydown', go, true);
}
// Game Center (app only): ask the shell whether the player is signed in, for the title's
// Scores item and the Arcade submit. A no-op on the web.
initGameCenter();
const wantsTitle = !shot && !devMode && !QUICK && !consumeTitleSkip()
  && new URLSearchParams(window.location.search).get('title') !== 'off';
// The menu's words as letters standing in the streets (game/titlewords.js). Only over the default menu
// and the default camera: Story and Arcade are two words more than there is room for, and the reel and
// the ellipse are cameras of their own. Null, and the flat menu, in a city with nowhere to put them.
const titleModes = storyKept(window.location.search)
  && new URLSearchParams(window.location.search).get('modes') !== 'classic' && !demo.on();
const titleWords = wantsTitle && TITLE_WORDS && TITLE_CAM === 'slide' && !BACKDROP && !titleModes
  ? createTitleWords(scene, {
    traffic,
    aspect,
    bikes: bikeLines(),
    // Not `opening`: it is made further down, and with nothing to stand by Play stood by the middle of the map.
    near: garage?.site.focus ?? null,
    ...lettersSeen,
    blocked: standingInRoad,
  }) : null;
const title = wantsTitle ? createTitleScreen(document.getElementById('title-screen'), {
  words: titleWords,
  sound: soundSwitch,
  settings,
  // Under the title there is no run to lose, so the Xmas mode row rebuilds the city at once.
  xmas: { built: holiday, apply: () => reloadToTitle() },
  demo,
  // One Play. `?story=classic` splits it into Story or Arcade (`chooseMode`), and with
  // `?modes=classic` as well it is the one Play again, playing whichever was last picked. Demo mode
  // has the one Play either way, since it scripts a run of its own.
  onChoose: !storyKept(window.location.search)
    || new URLSearchParams(window.location.search).get('modes') === 'classic' || demo.on()
    ? null : (mode) => {
      if (snowMismatch(mode)) {
        try { weekStore?.setItem(MODE_KEY, mode); } catch { /* the pick just isn't remembered */ }
        skipTitleNextLoad();
        location.reload();
        return;
      }
      chooseMode(mode);
    },
  // The first Play on a device hears dispatch out first, over the backdrop, with the gate still shut —
  // see game/backstory.js. `?intro=classic` goes straight to the garage as before.
  beforePlay: (done) => {
    if (!wantsBackstory(backstoryMode({ always: settings.get().introAlways }))) return false;
    const screen = document.getElementById('title-screen');
    if (demo.on()) { holdForPreamble(screen, () => startBackstory(screen, done)); return true; }
    startBackstory(screen, done);
    return true;
  },
  onPlay: () => {
    beginRun();
    // Play jump cuts to the depot under the wipe, rather than easing down onto it from wherever
    // the reel had the camera: the reel is a run of cuts, and a swoop out of it reads as a new
    // kind of move. The slide (and the classic ellipse) keeps its ease — that is one continuous shot.
    // Already beside the garage after the backstory: the approach eases in from there.
    if (storyCam) { storyCam = null; titleReel?.clear(); return; }
    if (!titleReel) return;
    titleReel.clear();
    if (wipe && opening) wipe.cut(() => opening?.cutToDoor());
    else opening?.cutToDoor();
  },
}) : null;
// The title's backdrop is one slow slide across the city (`panAt` in game/titlescreen.js, Tyler
// 2026-10-22). `?titlecam=reel` is the reel of jump cuts round the landmarks it replaced
// (game/titlereel.js), each a few seconds with a slow drift. Each shot is aimed at its subject's
// middle, at that height: the players' chests, the skaters', the train's roof rail, and halfway up
// the burger joint's pole.
const titleReel = title && TITLE_CAM === 'reel'
  ? createTitleReel({
    cover: title.cover,
    still: () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    shots: [
      hoopers.court && { name: 'court', at: () => ({ x: hoopers.court.x, y: 1.5, z: hoopers.court.z }) },
      skaters.park && { name: 'skatepark', at: () => ({ x: skaters.park.x, y: 1, z: skaters.park.z }) },
      ltrain && {
        name: 'train', live: true, at: () => ltrain.subject(), minLeft: () => ltrain.islandLeft(),
      },
      burger && {
        name: 'burger',
        at: () => ({
          x: (burger.site.focus.x + burger.site.signAt.x) / 2,
          y: (burger.site.focus.y + burger.site.signAt.y) / 2,
          z: (burger.site.focus.z + burger.site.signAt.z) / 2,
        }),
      },
    ].filter(Boolean),
  }) : null;
// The backstory's shot (game/backstory.js): set under the wipe once the story is up, null otherwise.
// A slow slide along screen-right past the garage door, wider than the door shot Play lands on.
let storyCam = null;
const STORY_ZOOM = 24;
const STORY_DRIFT = 0.35;   // world units a second along screen-right, at the start
const STORY_FROM = -3;      // where the slide starts, along screen-right of the door
// How far the slide goes before it comes to rest. Each line waits for a tap, so the story lasts as
// long as the player lets it, and a slide that never stopped walked the door off the left of the
// screen (reported 2026-11-25). It decays instead: it leaves at `STORY_DRIFT` and settles
// `STORY_TRAVEL` along, 4 units right of the door. The four voiced lines run ~19.5 s of audio,
// ~25 s read through with taps, which takes it ~5 units of the way, where the linear slide
// had gone 8.75; left alone it is within 0.1 of rest by ~85 s.
const STORY_TRAVEL = 7;
/**
 * Seconds for the flight from the title's slide down to the story's shot. A blend of the two moving
 * frames rather than an ease toward the second: the weight runs 0 to 1 on a smootherstep, so the
 * camera leaves at exactly the slide's own speed and arrives at exactly the story drift's — an
 * exponential ease (`focusOn`) does its fastest moving on the first frame, which reads as a lurch
 * out of a shot that was barely moving. The far side of the map from the garage is ~60 units, so
 * 3.5 s peaks near 32 units a second, about the taxi's Loco top speed.
 */
const STORY_GLIDE = 3.5;
function storyFrame(dt) {
  storyCam.t += dt;
  const door = opening.doorAt();
  const across = STORY_FROM + STORY_TRAVEL * (1 - Math.exp(-storyCam.t * STORY_DRIFT / STORY_TRAVEL));
  return { x: door.x + RIGHT.x * across, z: door.z + RIGHT.z * across, zoom: STORY_ZOOM };
}
// The camera cuts onto the drift on the first frame the title holds, rather than easing to it from
// wherever boot left it — the menu's first frame is the first frame anyone sees.
let titleFramed = false;
/** The title's framing this frame, as the camera takes it. */
function titlePan(dt) {
  const p = title.pan(dt);
  // The words' frame is a half-height as drawn; the camera's zoom has a phone's landscape fit on top.
  if (titleWords) p.zoom /= landscapeFit() * quarterScale;
  return p;
}

/** Is the run parked behind a screen that has to be answered first? */
function parked() {
  return Boolean(homeTip?.state.holding) || Boolean(title?.holding());
}

/**
 * The run starting: Play on the title screen, or boot itself when there is no title screen. The
 * one thing decided here rather than at boot is the tips — they are a setting the player can flip
 * on the title screen moments before pressing Play.
 */
let runBegun = false;
function beginRun() {
  runBegun = true;
  sfx?.goOnAir({ dash: dashRadio });
  if (!tipsOn()) dropTutorial();
}
function dropTutorial() {
  if (!tutorial) return;
  tutorial.stop();
  tutorial = null;
  tutorialTalking = false;
  holdFareClocks();
  revealHud();
}
// The pause screen's Settings has the tips switch too. Off mid-run silences a tutorial still
// talking; on again cannot bring it back, but the New Move cards read the setting live and resume.
// Before Play it waits for `beginRun` — dropping it under the title screen would let the HUD in.
settings.onChange((v) => { if (runBegun && !v.tips && !demo.on()) dropTutorial(); });
if (!title) beginRun();

// While that screen is up the run is parked: no fare spawns, and no clock drains. The traffic keeps
// driving behind the black — the screen sinks the city rather than replacing it, so a frozen one
// would be visible through the gradient — but the *fare loop* has to wait, or a rider appears
// behind the overlay with a 60-second deadline already running and a player who reads the screen
// slowly loses a run they never started. One shared empty list rather than a fresh one per frame.
//
// The opening vignette takes the same hold, for a closely related reason. The board is *seeded* by
// the first `update` — `shouldRefill` fills an empty board immediately — so leaving the fare loop
// running through the vignette stood a rider and a two-metre crystal on a kerb while the camera
// was down at the garage door, and on the seed this was first watched on, that kerb was the one
// the door faces. The board belongs to the run, and the run starts when the taxi is on the road.
//
// A skipped vignette (the `wipe` above) carries the hold the last few frames to the same rule read
// literally: the taxi is on the road from the moment the skip lands, but the screen is still black
// for a beat after that, and a board seeded under it opens the run with a rider whose entrance the
// player never saw.
const NO_FARE_EVENTS = [];
/**
 * Is the taxi on the road and the screen the player's to see? Not before the vignette's handover
 * (a staged car has nowhere to boost to, and fuel spent on one is simply lost), not behind a
 * skip's black or the Home Screen tip, and not while the city is still building itself, which
 * `?vignette=off` would otherwise put the pedals on top of.
 */
let pedalsShown = false;
const pedalsDue = () => !cityEntry.running() && !parked() && !wipe?.covering()
  && !(opening?.running() && opening.phase() !== 'release');

// The pedals on screen and the taxi the player's to drive: `pedalsDue`, less a repair visit until it
// hands back. The HUD's exit reads it too, so a pedal can be pressed exactly when it can be seen.
const pedalsLive = () => pedalsDue()
  && !(opening?.visiting() && opening.phase() !== 'release');

const fareLoopHeld = () => parked() || Boolean(opening?.running())
  || Boolean(wipe?.covering());

// The ⏸ at the top of the HUD. Unlike the two holds above it this one stops the *whole* frame (see
// the early return in `frame()`), because a pause the player asked for has to give back a city in
// the state they left it — a fare clock held while the traffic kept driving would hand the taxi's
// own junction back with a car in it.
const pause = shot ? null : createPause({
  button: document.getElementById('pause'),
  veil: document.getElementById('pause-veil'),
  demo,
  // Nothing left to hold once the run is over — and the retry screen owns the whole display then.
  // Never asked on the way out: a pause can always be lifted.
  canPause: () => !fares.state.gameOver && !title?.holding(),
  sound: soundSwitch,
  settings,
  xmas: { built: holiday },
  // Quit abandons the run: a reload without the "Play again" skip flag lands back on the title —
  // but not through the logo smash again, which this player already watched on the way in.
  onQuit: () => quitToTitle(),
  onChange: (paused) => {
    // A pause with the gas still down would resume into a boost the player is no longer holding —
    // the pill's own pointer never comes back up, because the veil took the release. Same reason
    // the window's `blur` handler drops it. The brake is dropped with it: the veil swallows that
    // release too, and resuming onto a pedal nobody is holding is the same bug wearing red.
    // `dropPedalGesture` covers a thumb that was on the row when the veil went up; the two explicit
    // releases beside it are for the keyboard's holds, which it knows nothing about.
    if (paused) { boost.release(); releaseBrake(); releaseGas(); dropPedalGesture(); bootleg.reset(); overtake.reset(); }
  },
});

// "New Move Unlocked": the card that taught the drift, the overtake and the bootleg, each once ever,
// once a run had reached that move's `after` fares (MOVES in game/newmove.js). CUT from the game
// (Tyler, 2026-12-28: "We'll find a new way to introduce combos"); the moves themselves all still
// work. `?newmove=classic` puts it back after the run, behind the high-score table and before Play
// again (`showUnlockedMoves`), and `?newmove=midrun` a beat after the drop-off that unlocked it. The
// layer stays built, because the depot's card (`?repairtip=classic`) uses it. The world stops while it
// is up — the early return in `frame()` beside the robber's line's. See game/newmove.js for why.
// Centred over a dim, with the move acted out inside it on a real street of this city — see
// game/moveclip.js. The street (or for the drift, the corner) is chosen when the card opens, off the
// cars where they stand then, since they stay there until it closes.
const freezeFrame = document.getElementById('freeze-frame');
const clipSite = () => ({
  network: cityNetwork(),
  cars: traffic.cars,
  camRight: new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
  visible: (x, z) => sightlineClear(x, 0.4, z),
  closed: isLaneClosed,
});
const clipStage = (cardCanvas) => ({
  scene, camera, renderFrame, canvas: renderer.domElement, freeze: freezeFrame, cardCanvas,
});
// The player's taxi and the ambient traffic, as meshes — what a clip takes out of shot to film on a
// street that has cars on it. Meshes only, so none of this changes the light count (the cruiser,
// which carries lamps, stays: CLAUDE.md).
const trafficMeshes = () => [traffic.taxiGroup, traffic.mesh, ...traffic.classicDrawn, traffic.wheelMesh,
  traffic.truckMesh, traffic.truckWheelMesh,
  traffic.truckBoxMesh, traffic.bumperMesh, traffic.truckBumperMesh, ...traffic.emissiveMeshes,
  ...carDamage.meshes];
/**
 * A move's clip, filmed where `pick` says. A street with a car parked on it is passed over, since
 * the city stays frozen under the card — and late in a long run, with traffic at its densest, that
 * can be every street there is: the overtake's picker, which wants a whole ring-road side clear,
 * came up empty on one city in five at the end of a run, and the card went up as a bare title with
 * its keys stuck on their first frame (Tyler, 2026-10-13). So when nothing is clear it picks again
 * with the cars ignored and films with the traffic out of shot, put back when the card closes. The
 * still under the card is taken before they go, so the city behind it is the one the player left.
 */
const filmMove = (pick, make) => (cardCanvas) => {
  if (!freezeFrame) return null;
  const clear = pick(clipSite());
  if (clear) return make(clipStage(cardCanvas), clear);
  const anywhere = pick({ ...clipSite(), cars: [] });
  const clip = anywhere && make(clipStage(cardCanvas), anywhere);
  if (!clip) return null;
  const hidden = trafficMeshes().filter((mesh) => mesh?.visible);
  for (const mesh of hidden) mesh.visible = false;
  const dispose = clip.dispose.bind(clip);
  clip.dispose = () => {
    for (const mesh of hidden) mesh.visible = true;
    dispose();
  };
  return clip;
};
// In teaching order (MOVES): `nextMove` and the run-end queue take the first one not yet seen.
const moves = {
  drift: {
    ...MOVES.drift, seen: createSeenFlag({ key: MOVES.drift.seenKey }), clipKeys: driftKeys,
    combo: { ...comboValue('drift'), at: DRIFT_LANDS },
    makeClip: filmMove(pickCorner, (stage, corner) => createDriftClip({ ...stage, corner })),
  },
  overtake: {
    ...MOVES.overtake, seen: createSeenFlag({ key: MOVES.overtake.seenKey }), clipKeys: overtakeKeys,
    combo: { ...comboValue('overtake'), at: OVERTAKE_LANDS },
    makeClip: filmMove(pickOvertakeStreet, (stage, street) => createOvertakeClip({ ...stage, street })),
  },
  uturn: {
    ...MOVES.uturn, seen: createSeenFlag({ key: MOVES.uturn.seenKey }), clipKeys: uturnKeys,
    combo: { ...comboValue('uturn'), at: UTURN_LANDS },
    makeClip: filmMove(pickStreet, (stage, street) => createUturnClip({ ...stage, street })),
  },
};
// The depot's card, on the same layer: once ever, a beat after the taxi first starts smoking. It
// replaced a "Head to the shop for repairs." bubble over the garage door — see REPAIR in
// game/newmove.js and game/repairclip.js.
const repairCard = {
  ...REPAIR, seen: createSeenFlag({ key: REPAIR.seenKey }), clipKeys: repairKeys,
  makeClip: (cardCanvas) => freezeFrame && garage && createRepairClip({
    ...clipStage(cardCanvas), site: garage.site, setDoor: garage.setDoor, workshop: repairFx, sparks, dust,
    // The player's taxi, and the ambient traffic frozen wherever it stood — a car stopped on the
    // depot's lane sat on the stand-in's path.
    hide: trafficMeshes(),
  }),
};
// Seconds of game time until it lands, or negative while the car is not smoking.
let repairCardIn = -1;
// The line that replaced the card (game/depotcall.js) asks again every run — a card that stopped the
// world earned "once ever", one line over the fuel arc does not — but only until the player has
// sent the taxi in once: after that they know, and it would only be nagging. One per run (a run is
// a page load), so a car repaired and smoking again is left to know the way.
const repairUsed = createSeenFlag({ key: 'simTaxi.used.repair' });
let depotCallSaid = false;
// The move cards are cut: neither of these is on by default. The depot's card is not a move and is
// not switched here: it is about the car smoking now.
const newMoveParam = new URLSearchParams(window.location.search).get('newmove');
const movesAfterRun = newMoveParam === 'classic';
const movesMidRun = newMoveParam === 'midrun';
// `?moveexit=classic`: the last card closes back onto the run-end table instead of playing again.
const moveExitClassic = new URLSearchParams(window.location.search).get('moveexit') === 'classic';
// "Play again" means the run, not the menu: straight back to the garage door, never the title.
//
// On the same page (`rerun` below), not a reload. A reload threw the GPU context away with the
// page, so a replay paid the whole load again — the city rebuilt and every shader linked and
// warmed — and measured headless it was *slower* than a cold start (9.4s to taxi:ready against
// 6.5s), all of it GPU work. The city, its programs and its pipelines are the same from one run to
// the next; only the run is not. `?rerun=classic` is the reload, which is also a new city.
const rerunClassic = new URLSearchParams(window.location.search).get('rerun') === 'classic';
function playAgain() {
  if (rerunClassic || snowMismatch(runMode) || holidayMismatch()) { skipTitleNextLoad(); location.reload(); return; }
  rerun();
}

/** Back to the title: the pause screen's Quit, and the front page's Main menu. */
function quitToTitle() {
  // On the same page, like Play again (`rerun`): back under the title with the city kept.
  if (!rerunClassic && title && !holidayMismatch()) { rerun({ toTitle: true }); return; }
  reloadToTitle();
}
function reloadToTitle() {
  try { window.sessionStorage.setItem(SPLASH_SKIP_KEY, '1'); } catch { /* soft: they see the logo */ }
  location.reload();
}

// The card on screen, for `rerun` to take down. Null between runs.
let runEndCard = null;
let rerunning = false;
// How long the screen sits black while the run is put back. Long enough to read as a beat of its
// own rather than a skip — the reload this replaces sat on black for seconds.
const RERUN_HOLD_MS = 260;
// Seconds per step of the burn-out below: past any particle's life (the longest, a wreck's tyres, is
// well under this), taken in a few steps so nothing integrating a velocity sees one enormous dt.
const BURN_OUT_STEP = 15;

/**
 * Play again without leaving the page: under a wipe, every system the run touched is put back the
 * way the boot left it — and the opening vignette staged again, so the run starts where a fresh one
 * does, inside the garage with the city building itself outward from it.
 *
 * What is deliberately *not* reset is the world: the ambient traffic keeps driving (less whatever
 * the last run wrote off, which is put back, and whatever the density ramp added, which is cut),
 * as do the boats, the train, the weather and the clock of the day.
 */
function rerun({ toTitle = false } = {}) {
  if (rerunning) return;
  rerunning = true;
  const go = () => {
    try { resetRun({ toTitle }); } catch (error) {
      // A reset that throws halfway leaves a run nobody can trust; the reload always works.
      console.error('[taxi] rerun', error);
      if (!toTitle) skipTitleNextLoad();
      location.reload();
      return;
    }
    rerunning = false;
  };
  if (!wipe?.cut(go, RERUN_HOLD_MS)) go();
}

function resetRun({ toTitle = false } = {}) {
  perfMark('rerun:start');
  // Quit comes from the pause screen, which is still up and holding the frame.
  if (pause?.state.paused) pause.setPaused(false);
  // The card and anything still riding on the end of the run.
  stopReel();
  reelShare?.reset();
  reelFrame?.reset();
  shelf?.reset();
  tapeUntil = -Infinity;
  spotter?.reset();
  runEndCard?.close();
  runEndCard = null;
  if (hud.banner) { hud.banner.hidden = true; hud.banner.innerHTML = ''; }
  document.body.classList.remove('game-over', 'new-move-after-run', 'replaying');
  replay?.reset();
  tape?.reset();
  snapshot?.reset();
  iris?.reset();
  irisSpot = null;
  labelQueue.length = 0;
  clearTimeout(labelTimer);
  if (labelUp) clearLabel(labelUp);
  document.querySelectorAll('.earning').forEach((el) => el.remove());

  // The input, so nothing held through the card carries into the new run.
  boost.release();
  gasBoost?.reset();
  releaseBrake();
  releaseGas();
  dropPedalGesture();
  bootleg.reset();
  overtake.reset();

  // Everything that can be on the road for the run rather than for the city.
  robbery?.reset();
  spook?.reset();
  race?.reset();
  paparazzi?.reset();
  raceTalk?.hide();
  lotRuns.forEach((run) => run.abandon());
  depotRun?.abandon();
  patrols.forEach((p, k) => { p.reset(); p.state.cooldown += k * 12; });
  traffic.clearPolice();
  getawayPin.reset();
  parcels?.reset();
  lunchRush?.reset();
  santaRun?.reset();
  letterHunt?.reset();
  eventPaper = null;
  eventPrize?.reset();
  gasCard?.reset();
  prizeLesson?.close();
  prizeLesson = null;
  prizePose = null;
  eventWon = null;
  eventWonIn = null;
  eventCashLast = 0;
  letterWord?.hide();
  cargoChip?.setCarrying(false);
  fences.restore();
  hydrants.restore();
  // The graveyard wall, whole again, and whatever was painted on it.
  if (graveWall) {
    graveWall.restore();
    graveMarkers?.restore();
    wallRubble.clear();
    for (const site of graffiti?.userData.sites ?? []) delete site.gone;
    hideGraffiti(graffiti, null);
  }

  // The wreck: shells, glass, the driver on the road, the scorched paint.
  for (const shell of wreckage.clear()) {
    if (shell === traffic.taxiGroup) continue;
    shell.parent?.remove(shell);
    shell.traverse((node) => node.material?.dispose?.());
  }
  for (const shell of crushShells) {
    shell.parent?.remove(shell);
    shell.traverse((node) => node.material?.dispose?.());
  }
  crushShells.length = 0;
  for (const { shell } of rollover.flats()) {
    shell.parent?.remove(shell);
    shell.traverse((node) => node.material?.dispose?.());
  }
  rollover.reset();
  crushPops.length = 0;
  crushSlowMo.reset();
  // The particle pools — the fireball, its smoke and debris, sparks, dust, flames, a spilled load —
  // all live on per-particle lives, so stepping them a long way past the longest of those retires
  // every one through the same path that retires them in play.
  for (let k = 0; k < 4; k++) {
    blast.update(BURN_OUT_STEP);
    flames.update(BURN_OUT_STEP);
    sparks.update(BURN_OUT_STEP);
    dust.update(BURN_OUT_STEP);
    spray.update(BURN_OUT_STEP);
    impact.update(BURN_OUT_STEP);
    cashTrail.update(BURN_OUT_STEP);
    boxSpill.update(BURN_OUT_STEP, traffic.cars);
  }
  ejection.clear();
  windshield.clear();
  struckGlass.clear();
  carDamage.reset();
  // Rubber and wet tracks are left to fade on their own lives; the opening is seconds long.
  traffic.reviveWrecks();
  traffic.trimToStart();
  // A closure for this run too, on a fresh cooldown: without the reset the page's one zone went to
  // its first run. Before the taxi below, whose rubble jolt it would otherwise leave mid-bounce.
  roadwork.reset();
  rampTrucks.reset();
  // The weather back to the squall, and the plow off the road.
  if (weatherTurn) {
    weatherTurn.reset();
    squall.restart();
    lightning?.reset();
    squallOpened = 0;
    snow.reset();
    setSlip(0);
    setLampSnow(0);
    snowBand?.(false);
  }
  plow.reset();

  // The taxi: repaired, empty, and back behind the garage door (`stageOpening` parks it there).
  const taxi = traffic.taxi;
  taxi.crashed = false;
  taxi.boost = false;
  taxi.boostEasing = false;
  taxi.braking = false;
  taxi.stalled = false;
  taxi.hp = TAXI_HP;
  extraLife.reset();
  taxi.untouchable = false;
  partLoss?.reset();
  taxi.jolt = 0;
  taxi.joltRoll = 0;
  taxi.joltPitch = 0;
  taxi.pendingTarget = null;
  taxi.route = [];
  steer?.reset();
  taxiDamage.reset();
  hitCue?.clear();
  traffic.setTaxiOccupied(false, { instant: true });
  traffic.setTaxiHighlight(0);
  taxiFlashAge = null;
  driftsPaid = taxi.drifts;
  driftsSeen = taxi.plainDrifts ?? 0;
  spinKicksFelt = taxi.spinKicks ?? 0;
  overtakesFelt = taxi.overtakes;

  // The run's own numbers.
  fares.reset();
  magnet.reset();
  ejector.reset();
  jet.reset();
  goose.reset();
  squawk.reset();
  oil.reset();
  oilTrails.clear();
  glove.reset();
  disco.reset();
  fakeSiren.reset();
  sirenDrop.reset();
  dog.reset();
  slobber.reset();
  mohawk.reset();
  fez.reset();
  hatDue = false;
  hatFall = DROP_TIME;
  traffic.setHatUp(0);
  bobbles.reset();
  paintTrail.reset();
  waves.reset();
  shiftDone?.reset();
  nearMiss = null;
  nearMissCard.hide();
  shiftStrips?.reset();
  failStripAt = null;
  shiftStart?.reset();
  shiftStartDue = null;
  firstShiftCued = false;
  hail?.reset();
  shiftAtDoor = false;
  shopDue = false;
  shopVisited = 0;
  shiftEarnedFrom = 0;
  breakEvents.reset();
  combo.reset();
  boost.reset();
  chooseMode(runMode);
  holdFareClocks();
  showStrikes(0);
  if (moneyRoll) cancelAnimationFrame(moneyRoll);
  moneyRoll = null;
  shownMoney = 0;
  if (hud.money) hud.money.textContent = '0';
  cashStack?.reset();
  airTrails?.reset();

  // The run's beats in this file, back to where the boot left them.
  endSpot = null;
  endZoom = WRECK_ZOOM;
  crashBannerAt = null;
  slowMoUntil = 0;
  slowMoMin = SLOW_MO_MIN;
  replayAt = null;
  tapeImpact = false;
  replayPhotoDone = false;
  ramShove = null;
  crushOwed = false;
  pileupOwed = 0;
  raceShot = null;
  raceZoomHome = null;
  raceWatch = null;
  raceSkid = null;
  raceSkidAt = -Infinity;
  raceWatchTimer = 0;
  robberBoarding = null;
  robberDoorOpen = false;
  if (robberDucked) { robberDucked = false; sfx?.duckMusic(false); }
  radioIn = 0;
  bankMarkFare = null;
  locoPunched = false;
  cameraTakenOver = false;
  wasBoosting = false;
  cameraIdle = 0;
  arrowLookOut = false;
  tipLook = null;
  lockTaught = false;
  lockBeat = null;
  dropRoboIntro();
  robotaxis?.reset();
  lockSeen = new WeakSet();
  holdFareClocks();
  rideShare.reset();
  dayAnnounced = false;
  repairCardIn = -1;
  newMoveIn = -1;
  newMoveDue = null;
  afterNewMove = null;
  fuelDrawn = -1;
  fuseDrawn = '';
  locoWasEmpty = false;
  locoWokeTimer = 0;
  lastOpeningPhase = null;
  if (tutorial) dropTutorial();
  depotCallSaid = false;

  if (garage) stageOpening();
  if (toTitle && title) {
    // Back under the menu, parked the way a load with a title screen parks: the station off the air
    // until Play (`beginRun`), the camera on the title's own drift, and the opening waiting behind
    // the menu. No entrance wave: the city under the menu is the one that is already standing.
    runBegun = false;
    titleFramed = false;
    storyCam = null;
    sfx?.offAir();
    title.reopen();
  } else {
    // The top of the show: the station on its intro and the door. The city is already standing, so
    // a replay opens straight on the garage rather than building the city out of the ground a
    // second time (Tyler, 2026-11-25): the wave is a first-load flourish, and on run two it was two
    // seconds of waiting before the door. `?rerunentry=classic` builds it again, L track and all.
    sfx?.newRun({ dash: dashRadio });
    opening?.cutToDoor();
    if (RERUN_ENTRY) {
      cityEntry.replay(traffic.taxi);
      replayLTrainIntro(traffic.taxi);
    }
  }
  updateHud(0);
  perfMark('rerun:end');
}
// The card's clip on polaroid paper and its keys in the HUD's own colours, without the glint
// (Tyler, 2026-10-20). `?movecard=classic` is the bare rounded clip and the greyed keys.
if (new URLSearchParams(window.location.search).get('movecard') === 'classic') {
  document.body.classList.add('move-card-classic');
}
// The card's combo meter and word over the clip, and the ring on the key to press next (Tyler,
// 2026-10-21; newmove.js). `?cardcombo=classic` is the bare clip and plain keys.
if (new URLSearchParams(window.location.search).get('cardcombo') === 'classic') {
  document.body.classList.add('card-combo-classic');
}
// The overtake card's keys grey unless held, with a ring filling round the held one (Tyler,
// 2026-10-22; newmove.js `holds`). `?overtakekeys=classic` is both keys orange once pressed.
if (new URLSearchParams(window.location.search).get('overtakekeys') === 'classic') {
  document.body.classList.add('overtake-keys-classic');
}
// Every flying price and rising word wears the speech card's dark outline (Tyler, 2026-10-25; the
// `.earning` rule in index.html). `?poptext=classic` is the soft drop shadow they had before.
if (new URLSearchParams(window.location.search).get('poptext') === 'classic') {
  document.body.classList.add('poptext-classic');
}
// What a closing card hands over to — the next card of the run's queue (`showUnlockedMoves`).
let afterNewMove = null;
const newMove = shot ? null : createNewMove({
  viewport, onClose: () => afterNewMove?.(),
  // The HUD's own combo meter and word, played in the clip (newmove.js `comboOverlay`).
  comboMeter: { flame: comboFlameSvg(), colors: COMBO_FLAME, format: formatMult, tier: comboFlameTier },
});
// Seconds of game time until the card lands, or negative when none is due, and which move it is.
let newMoveIn = -1;
let newMoveDue = null;
/**
 * The move a drop-off at `delivered` fares would teach, or null: the first not yet seen, in order,
 * if the run is far enough in for it. In order means the U-turn waits for the overtake's card, so one
 * drop-off never has two to show.
 */
function nextMove(delivered) {
  const move = Object.values(moves).find((m) => !m.seen.get());
  return move && delivered >= move.after ? move : null;
}
/**
 * Is this run one the card may still be shown in? The tips setting and debug mode turn it off the
 * way they turn off the opening tutorial (read live: the setting can flip on the title screen), and
 * it waits out the tutorial's Loco Mode beat — a move built on Loco Mode means nothing to someone
 * who has not been shown it yet.
 */
const newMoveWanted = (move = newMoveDue) => Boolean(newMove) && Boolean(move) && !move.seen.get()
  && wantsTutorial && tipsOn() && (!tutorial || tutorial.state.step === 'done');
/**
 * Is now a calm beat? Checked when the delay runs out rather than at the drop-off, because the
 * drop-off of a robber *starts* a patrol chase, and anything that has taken the taxi or the screen
 * in the meantime outranks a lesson. A beat that is not calm is skipped, and the next drop-off
 * tries again.
 */
const newMoveCalm = () => !fares.state.gameOver && !traffic.taxi.crashed
  && !robbery?.state.active && !patrol.busy() && !robberLine?.isOpen()
  && !opening?.visiting() && !depotRun?.active() && !lotRunHolds()
  && !replay?.active() && replayAt === null;
/**
 * The run is over and its high-score table has landed: the first move it unlocked that has not been
 * shown yet, then `done` (the run-end screen's Play again). Answers false when there is
 * nothing to show. Over the blackout rather than instead of it (`body.new-move-after-run`), so the
 * card closes back onto the run's own screen; the clip still films the city under it.
 */
function showUnlockedMoves(done) {
  if (!movesAfterRun || !newMove) return false;
  // One card per run's end, the first not yet shown (Tyler, 2026-10-13); a run that unlocked more
  // leaves the rest for the runs after it, which still have to reach each one's `after`.
  // Demo mode shows one every run, however short, taking the moves in turn across runs — with every
  // flag unseen, "the first not yet shown" would be the overtake every time.
  const queue = demo.on()
    ? [demo.rotate(Object.values(moves).filter((m) => newMoveWanted(m)), 'move')].filter(Boolean)
    : Object.values(moves).filter((m) => newMoveWanted(m) && fares.state.delivered >= m.after)
      .slice(0, 1);
  if (!queue.length) return false;
  // The card's clip films the city, so the reel lets go of it.
  stopReel();
  document.body.classList.add('new-move-after-run');
  const next = () => {
    const move = queue.shift();
    if (!move) {
      afterNewMove = null;
      // Straight into the next run: the blackout stays up through the reload, rather than the
      // table flashing back for the frames before the page goes.
      if (done !== playAgain) document.body.classList.remove('new-move-after-run');
      done();
      return;
    }
    afterNewMove = next;
    if (!openNewMove(move)) next();
  };
  next();
  return true;
}
/** The depot's line, if the run will take it now — the card's gates, read the same way. */
function sayDepotCall() {
  if (!wantsTutorial || !tipsOn() || (tutorial && tutorial.state.step !== 'done')) return false;
  if (!newMoveCalm() || newMove?.isOpen()) return false;
  depotCall.show();
  depotCallSaid = true;
  return true;
}
function openNewMove(move = newMoveDue ?? moves.uturn) {
  if (!newMove?.open(move)) return false;
  move.seen.set();
  // Same releases as the pause, for the same reason: the card takes the release of anything held.
  boost.release(); releaseBrake(); releaseGas(); dropPedalGesture(); bootleg.reset(); overtake.reset();
  return true;
}

const clock = new THREE.Clock();
// `?bench` — the on-device benchmark, built at the bottom of this file once everything it drives
// exists. See game/bench.js.
let bench = null;

// The rAF callback is a wrapper so the bench can time the whole of `tick`, early returns and all.
// Still named `frame`: tools/perf.mjs closes its per-frame counters on the callback's name.
// The frame-rate cap: `?fps=30` or the Settings choice. Under 30 every other vsync is skipped
// outright — nothing is stepped or drawn — and `tick` picks up the longer gap through the clock's
// own delta. The 4 ms of slack is so a vsync that lands a hair early is not skipped as well, which
// would drop the rate to 20.
// Set by the talk's `presenter.hold()` — read by the early returns in `tick` below.
let presenterHeld = false;
const fpsPin = Number.parseInt(new URLSearchParams(window.location.search).get('fps'), 10);
const frameRateCap = () => (shot ? 60 : fpsPin > 0 ? fpsPin : qualityOf(settings.get()).frameRate);
let lastFrameAt = 0;

// True while the ⚙️ panel's cost heatmap owns the frame (game/drawcalls.js); set where it is made,
// which is after the first `frame` runs, hence a function rather than a read of `drawCalls`.
let holdFrames = () => false;
function frame(t) {
  requestAnimationFrame(frame);
  // The startup screen is drawing over the whole page (game/splash.js): nothing here would be seen,
  // and a city frame behind it is GPU the drop needs. The sim waits too — the dt clamp below is the
  // whole of the catch-up when it lets go, and the governor ignores a gap that long.
  if (splashCovers()) { perf.skip(); return; }
  // Inside the garage the city stands still and the room is what gets drawn (game/garageroom.js), or its
  // page has the screen and the GPU to itself (`?garageroom=classic`).
  if (garageShop.isOpen()) {
    perf.skip();
    if (!garageShop.frame || (frameRateCap() < 60 && t - lastFrameAt < 1000 / frameRateCap() - 4)) return;
    lastFrameAt = t;
    garageShop.frame(t);
    if (garageShop.isOpen()) renderFrame(garageShop.camera);
    return;
  }
  // The ⚙️ panel's cost heatmap is redrawing the held frame on its own clock (game/drawcalls.js).
  if (holdFrames()) { perf.skip(); return; }
  // The highlights are being made into a video, on the same canvas.
  if (filming) { perf.skip(); return; }
  if (frameRateCap() < 60 && t - lastFrameAt < 1000 / frameRateCap() - 4) return;
  lastFrameAt = t;
  // Only frames of live play count toward the governor: a paused or finished run is cheap and
  // would read as headroom. It goes *before* the draw, never after: a step resizes the canvas,
  // which empties it, and a canvas emptied after this callback has drawn is what gets composited —
  // the page's pale sky (#dcedf7) for a whole frame, two under the 30 fps cap, reported as a white
  // flash across the screen. Headless under `?squall&fps=30`, 4 of the run's 6 resizes landed
  // that way before the move and none after.
  governor.frame(t, !pause?.state.paused && !presenterHeld && !fares.state.gameOver && !document.hidden);
  // A new ratio empties the canvas, and a frame that is drawn once and left would stay empty: black
  // behind the first shift's strip, on a phone the governor turned down during the boot.
  if (renderer.getPixelRatio() !== stillRatio) { stillRatio = renderer.getPixelRatio(); stillDrawn = false; }
  hitch.begin(t);
  perf.begin(t);
  bench?.begin(t);
  perfBot?.update(t);
  tick();
  bench?.end();
  perf.end();
  hitch.end();
}

// `?hitch`: frames that arrive late, and what was on screen when they did — see game/hitch.js.
const hitch = createHitchLogger(renderer, {
  enabled: getHitchLogger(),
  cap: frameRateCap,
  probes: {
    glass: () => document.querySelector('.speech-liquid.is-open:not([hidden])'),
    speech: () => document.querySelector('.speech-glass.is-open:not([hidden])'),
    truck: () => garbage.state.truck,
    paused: () => pause?.state.paused,
  },
});

// `?perf`: every frame and the startup, saved where a Mac can pull it — see game/perf.js.
const perf = createPerfCapture(renderer, {
  scene,
  cap: frameRateCap,
  probes: {
    paused: () => pause?.state.paused,
    speech: () => document.querySelector('.speech-glass.is-open:not([hidden]), .speech-liquid.is-open:not([hidden])'),
    over: () => fares.state.gameOver,
    truck: () => garbage.state.truck,
  },
  context: () => ({ quality: settings.get().quality, ratio: governor.ratio() }),
});

let edgeFogTime = 0;
// Whether the radio is ducked under the robber's line — see `sfx.hold` in `tick`.
let robberDucked = false;
function tick() {
  // Read on every frame, paused or not: `getDelta` measures from its own last call, so skipping it
  // while paused would hand the first frame after a resume the whole length of the pause. The clamp
  // caps that at 0.05s — not a teleport, but still a frame of city the player never saw, and the
  // clamp is there to survive a stalled tab rather than to license stalling on purpose.
  let dt = Math.min(clock.getDelta(), 0.05);
  // `?fixedstep`: 1/60 s a frame whatever the display does, for the native port's parity traces.
  if (FIXED_STEP) dt = FIXED_STEP;

  // Paused. Nothing updates — not the traffic, not the clocks, not the sky — but the frame is still
  // drawn: with `preserveDrawingBuffer` off, a resize or a rotation with the veil up repaints the
  // canvas from an empty buffer, and the city would blink out until the player resumed.
  // The sound stops with the world — the pause below, and the talk's presenter hold — and starts
  // with it again. Not under the robber's line, though it freezes the world the same way:
  // suspending the context there cut off the cab door the robber had just opened mid-sample, a
  // click and a ding, and took the radio with it, so the getaway opened on what sounded like the
  // game breaking. The radio ducks under the line instead, and the city keeps its hum while the
  // world holds still.
  // Not under the New Move card once the run is over, though: there it is the end of the run's
  // screens rather than a stop in the middle of one, and the city's beds play under it
  // (`cityAudio` below; Tyler, 2026-10-26 — the card sounded like the game had gone dead).
  const cardAfterRun = Boolean(newMove?.isOpen() && fares.state.gameOver);
  sfx?.hold(Boolean(pause?.state.paused || (newMove?.isOpen() && !cardAfterRun) || inspect?.state.on
    || presenterHeld));
  const robberTalking = Boolean(robberLine?.isOpen());
  if (robberTalking !== robberDucked) { robberDucked = robberTalking; sfx?.duckMusic(robberTalking); }
  // Drawn once, not every frame. Nothing in the world moves while paused, and a canvas that is not
  // drawn keeps showing its last frame — so drawing the same still sixty times a second was pure
  // heat and battery, for as long as the player left the game paused. `stillDrawn` is cleared on a
  // resize, which is the one thing that empties the buffer under a pause (see the note above).
  if (pause?.state.paused) {
    if (!stillDrawn) renderFrame();
    stillDrawn = true;
    return;
  }
  followControlsHidden();
  // A finished or starting shift, once it is black (game/shiftdone.js, shiftstart.js): the pause's freeze, drawn once for the same
  // reason. The radio plays on; the engine does not. Not over a wreck on the last moving frame.
  if ((shiftDone?.scale() === 0 || shiftStart?.scale() === 0) && !traffic.taxi.crashed && !fares.state.gameOver) {
    sfx?.still();
    if (!stillDrawn) {
      // Last shift's paint, and at the start of the next what the break laid.
      paintTrail.wipe();
      // And a crew has been round the hydrants.
      hydrants.restore();
      if (shiftStart?.scale() === 0) callOffPolice();
      renderFrame();
    }
    stillDrawn = true;
    return;
  }
  // An event's newspaper: the same freeze, with nothing wiped, and the timer over it kept.
  if (shiftStrips?.isUp('event') && shiftStrips.scale() === 0 && !fares.state.gameOver) {
    sfx?.still();
    if (!stillDrawn) renderFrame();
    stillDrawn = true;
    return;
  }
  // A won event's card, and the page after it: still again, but for the taxi once the part is going on.
  if (((eventPrize?.isUp() && eventPrize.scale() === 0) || prizeLesson) && !fares.state.gameOver) {
    sfx?.still();
    if (prizeFrame()) renderFrame();
    else if (!stillDrawn) renderFrame();
    stillDrawn = true;
    return;
  }
  stillDrawn = false;
  // `?debug`'s inspect mode: the same freeze as the pause with nothing drawn over the city, and the
  // camera handed to game/inspect.js — which moves it from input events, so all this has to do is
  // draw.
  if (inspect?.state.on) {
    renderFrame();
    return;
  }
  // Held by the talk at /talk/ (see the `presenter` handle on `window.__taxi`): the same freeze
  // again, for the slide that shows the game as a still before it comes alive. Drawn every frame
  // rather than once, because the talk moves the camera's projection under the hold.
  if (presenterHeld) {
    renderFrame();
    return;
  }

  // The robber's line is up. The world stops exactly as it does for the pause — nothing updates,
  // the frame is still drawn — and only the bubble ticks, on wall time, since there is no game time
  // passing. See game/robberline.js for why this beat stops the world rather than running over it.
  if (robberLine?.isOpen()) {
    robberLine.update(dt);
    sfx?.still();
    renderFrame();
    return;
  }
  // The bank job's cut: the same freeze, with the cut itself — robber, bystander, alarm, notes,
  // camera — running on wall time. It hands over to the robber's line above when the robber is in.
  if (bankJob?.running()) {
    bankJob.update(dt, aspect());
    // The engine settles to the kerb, or a taxi that Loco'd in revs through the whole cut.
    sfx?.still();
    // The L's deck thins over the cut's own subjects rather than over wherever the taxi and the
    // pins were on the frame the world stopped (`fadePoints` in game/bankjob.js). Left as they are
    // for the robber's line after it, which is about the same cab.
    if (ltrain && !classicRobberyCam) ltrain.setFadePoints(bankJob.fadePoints());
    renderFrame();
    return;
  }
  // The racer's "Wanna race?", waiting on its "Yep" or "Nope" (`raceAsking`): the robber's freeze
  // again, with only the card ticking so its line types out and its bubbles pop in.
  if (raceAsking()) {
    raceTalk.update(dt);
    sfx?.still();
    renderFrame();
    return;
  }
  // Slam it as the getaway starts — see `robberDoorOpen`. Waits out any other hold too (`play`
  // refuses while held), and a robbery over before then has no door left to shut.
  if (robberDoorOpen && !robberBoarding && !sfx?.state.held) {
    robberDoorOpen = false;
    if (robbery?.state.active && !fares.state.gameOver) sfx?.play('doorClose');
  }
  // The New Move card: the same freeze. Only the bubble ticks, to stay pinned to the pedal; the
  // pedal row's loop is CSS.
  if (newMove?.isOpen()) {
    // With a clip, the card draws the frame itself (through the clip camera, under the still).
    if (!newMove.update(dt)) renderFrame();
    if (cardAfterRun) cityAudio(dt);
    return;
  }

  // Time dilation for the crash. Scale the whole frame's dt so the blast, the camera pull-in and
  // the shake decay all slow together — that's what sells it as a single cinematic beat rather than
  // one element being pushed around while everything else runs normally. Ramps linearly from
  // `slowMoMin` back to 1.0 across SLOW_MO_DURATION ms wallclock; the banner delay is separately
  // wallclock-anchored so this doesn't change when the retry screen appears. The depth is per
  // event — a wreck bottoms out at SLOW_MO_MIN, a bust much shallower so the chase still moves.
  const nowMs = performance.now();
  // Held before the crash dilation below, for the things that run on wall time — the replay, the
  // robbery glow — rather than slowing with the wreck.
  const wallDt = dt;

  // The crash replay holds the frame outright. Nothing in the world is stepped while it runs —
  // the tape is drawing it — so the whole update block below is skipped, exactly as it is for a
  // pause. The slow-mo ramp keeps running out on its wall clock underneath, so the world the replay
  // hands back to is already at full speed behind the card.
  if (replayAt !== null && nowMs >= replayAt) {
    replayAt = null;
    // A tape too short to reach back before the impact (a wreck in the first moments of a run)
    // has nothing to replay, and the card comes up on the old hold instead.
    // The live beat's last frame, pulled in on the wreck: the polaroid if the replay is tapped past.
    if (snapshot) {
      renderFrame();
      snapshot.grab(PHOTO.LIVE);
    }
    if (!replay.start()) crashBannerAt = nowMs + CRASH_BANNER_DELAY - REPLAY_LEAD;
  }
  if (replay?.active()) {
    replay.update(wallDt);
    // The last cut goes straight to the card, on this frame — see REPLAY_TAIL.
    if (!replay.active()) {
      crashBannerAt = nowMs;
      updateHud(0);
    }
    renderFrame();
    // The polaroid: the last, tightest cut, from the impact up to the first frame past PHOTO_AFTER.
    const at = replay.progress();
    // The iris closes across the last cut in step with its slow motion (Tyler, 2026-12-05: "sync
    // it with the crash slow-mo"): driven by the cut's own playhead in sim time, so it closes as
    // slowly as the blast plays, and lands on the hold as the cut stops. The replay's last hold is
    // the iris's hold and pinch (`lastHold` above), so the cut ends on black. Measured against the
    // cut's real span, not its nominal one: a slow device records less past the hit, and an iris
    // scaled to the nominal 0.7 stalled short of the hold (and a float short of 1 stalled it too).
    if (iris && irisSpot && at && at.shot === REPLAY_SHOTS - 1 && !reducedMotion()) {
      if (at.u < at.to) iris.track(irisSpot, (at.u - at.from) / (at.to - at.from));
      else iris.tick();
      // The frame above is the one the circle is closing on: once it is down, that is the still.
      grabIrisHold();
    }
    if (snapshot && at && !replayPhotoDone && at.shot === REPLAY_SHOTS - 1 && at.u >= 0) {
      snapshot.grab(PHOTO.REPLAY);
      replayPhotoDone = at.u >= PHOTO_AFTER;
    }
    return;
  }

  // The highlight reel, in the run-end card's frame or over the whole screen: the replay's freeze
  // again, for as long as the card is up.
  if (reelAt !== null && nowMs >= reelAt) {
    reelAt = null;
    shelf.finish(simClock);
    if (reel.start()) sizeForReel();
  }
  if (reel?.active()) {
    if (reel.update(wallDt)) {
      renderFrame();
      if (!reelFrame.open()) reelFrame.blit();
    }
    cityAudio(dt);
    return;
  }

  // Crushin' It's beat is read every frame so it can let go on its own clock, and under the wreck
  // or the Big Air hang it takes whichever is slower — a crush lands on the hang's last few percent,
  // where the hang is already back near 1.
  // The wreck's own beat, on the clock on the wall: the ghost rises through the slow motion.
  extraLife.update(wallDt);
  traffic.taxi.untouchable = extraLife.safe();
  extraLife.tuck();
  const crushScale = crushSlowMo.scale(nowMs, crushPops.length > 0);
  if (nowMs < slowMoUntil) {
    const t = 1 - (slowMoUntil - nowMs) / SLOW_MO_DURATION;
    dt *= Math.min(crushScale, slowMoMin + (1 - slowMoMin) * t);
  } else if (onDriftLaunch(traffic.taxi) && jumpFlown(traffic.taxi) && !leafHop(traffic.taxi)) {
    dt *= Math.min(crushScale, launchTimeScale(airProgress(traffic.taxi), JUMP_SLOW_MO_MIN));
  } else if (onDriftLaunch(traffic.taxi) && !leafHop(traffic.taxi)) {
    // Off the ramp truck the climb is at full speed, and the hang is the flight's alone.
    dt *= Math.min(crushScale, launchTimeScale(traffic.taxi.hopKind === 'ramp' ? airProgress(traffic.taxi) : hopProgress(traffic.taxi),
      traffic.taxi.hopKind === 'bridge' ? MEGA_SLOW_MO_MIN : LAUNCH_SLOW_MO_MIN));
  } else {
    dt *= crushScale;
  }
  if (nearMiss) {
    dt *= nearMissScale(nowMs - nearMiss.since);
    updateNearMiss(dt);
  }
  if (shiftDone) {
    // A wreck on the way down to black is the run's end, and that has its own screen.
    if (fares.state.gameOver || (traffic.taxi.crashed && !extraLife.waiting())) shiftDone.reset();
    dt *= shiftDone.scale();
  }
  if (shiftStart) {
    if (fares.state.gameOver || (traffic.taxi.crashed && !extraLife.waiting())) shiftStart.reset();
    dt *= shiftStart.scale();
  }
  if (shiftStrips?.isUp('event')) {
    if (fares.state.gameOver || (traffic.taxi.crashed && !extraLife.waiting())) shiftStrips.reset();
    dt *= shiftStrips.scale();
  }
  if (eventPrize?.isUp()) {
    if (fares.state.gameOver || (traffic.taxi.crashed && !extraLife.waiting())) eventPrize.reset();
    dt *= eventPrize.scale();
  }
  updateShiftDone();
  beginFirstShift();
  updateShiftStart();
  simClock += dt;

  // A taxi at a pickup window cannot move, and a pill leaned on there would pour the whole tank
  // into a parked car — fifteen seconds of it, if the queue in front is two cars deep. Released
  // every frame rather than once on the way in, for the reason the flags below are written every
  // frame: a thumb that never comes back up must not be able to leave the pedal stuck down. The
  // press itself is refused for the same window, in `holdLocoMode`.
  // A repair visit is the same claim for longer: from the turn in off the lane until the camera
  // is handed back, the taxi is being driven by the vignette.
  if (lotRunHolds() || opening?.visiting()) { boost.release(); releaseGas(); }
  // The gas pedal and its own Loco button follow the Drive panel's switch live (game/freedrive.js,
  // `gasPedal`): off, the pill is Loco on a cruise and there is no gas pedal to show.
  document.body.classList.toggle('gas-pedal', separateGas());
  if (!separateGas()) releaseGas();
  boost.update(dt);
  // Steering is on test with a bottomless tank (Tyler, 2026-11-24: "unlimited loco for now while we
  // test this mechanic"), so how much Loco the driving takes is not mixed up with how it steers.
  // `?fuel=limited` puts the tank back. With gas and Loco in one pill that makes the gas Loco, all
  // the time (Tyler, 2026-11-29: "just have loco be gas. No bar, refills etc. you just rocket around
  // the whole time"), so the gauge is hidden (`fuel-bottomless`) and a drift kick pays no fuel.
  const bottomless = steerOn && !fuelLimited;
  if (bottomless) boost.state.fuel = BOOST_DURATION;
  tickGasBoost(dt);
  if (gasCard?.isUp()) {
    // The end of the shift stands the city still under it, so it is in hand before that rather than hung in the air.
    if (fares.state.gameOver) gasCard.reset(); else if (shiftDone?.isUp()) gasCard.finish(); else gasCard.update(dt);
  }
  document.body.classList.toggle('fuel-bottomless', bottomless);
  boost.setTrickle(!combinedGas());
  // The tank running dry under a held pill drops the car from Loco to gas speed (`combinedGas`);
  // the hand is told why.
  const dryNow = combinedGas() && boost.state.mode === 'empty';
  if (dryNow && !tankDryWas && boost.state.held) haptic('dry');
  tankDryWas = dryNow;
  // A stall waits on a press of the pill (sim/collisions.js BUMP_STOP), so it cannot outlast a
  // pill that will not press: a tank run dry gets driven on, rather than parked for the five
  // seconds the floor takes to come back. And a cut scene owns a staged taxi outright.
  if (traffic.taxi.stalled && (boost.isEmpty() || traffic.taxi.staged)) traffic.taxi.stalled = false;
  resumeAfterBump(dt);
  resumeAfterLot();
  // Latched here rather than on the press, because the whole point of it is that it cannot be
  // answered by one — see `locoHeld` where it is declared. Read every frame off the same hold clock
  // the camera's push-in uses, which stops with a paused run rather than banking the pause.
  if (!locoHeld && boost.isEngaged() && boost.heldSeconds() >= LOCO_HINT_HOLD) locoHeld = true;
  // Never re-arm boost on a wrecked taxi — the flag would flick on the next frame otherwise and
  // the collision detector only charges hits `if (taxi.boost)`. `taxi.boost` covers the hold
  // *and* the one-second cooldown tail after release — collision, police bust range and running
  // reds all key off it, see BOOST_COOLDOWN in game/boost.js. `boostEasing` is the narrower flag
  // that's only true during that tail; traffic.js reads it to ease the speed cap back down instead
  // of holding full boost speed for the whole cooldown window.
  if (!traffic.taxi.crashed) {
    // Never on a staged taxi: the cooldown tail outlasts the turn in off the lane at the depot, and
    // collisions would otherwise charge a car a cut scene is driving over a kerb. `taxi.boost` is
    // what sim/collisions.js charges hits off; the unarmed shove is closed on `staged` there.
    traffic.taxi.boost = boost.isEngaged() && !traffic.taxi.staged;
    traffic.taxi.boostEasing = boost.isCoolingDown();
    // Written every frame rather than on the press, so the flag cannot be left stuck on by a
    // pointer that never came back up — a run ending under the player's thumb takes the button off
    // the screen (`body.game-over #brake`), and a `pointerup` on a removed element is not something
    // to rely on. Same self-healing shape as the two flags above it.
    // Through the bootleg, which holds the brake off from a spin until the pedal comes back up.
    // And not through a sliding drift, whose corner is deaf to the pedal. An armed one is not: until
    // the pill comes back the tap is a brake (see holdBrake).
    const bootlegBrake = bootleg.update(dt, { brakeHeld: brakeHeld && !fares.state.gameOver });
    overtake.update(dt, { held: boost.isActive() && !traffic.taxi.staged, brakeHeld });
    // On the stick, the blip no longer throws anything — only the grace for a newly caught car is
    // kept, which sim/traffic.js reads with `stickLane` (game/steer.js).
    if (traffic.taxi.stickLane !== undefined) {
      traffic.taxi.passArmed = false;
      traffic.taxi.passPending = false;
    }
    const drifting = driftHolds(traffic.taxi) && traffic.taxi.drift.phase !== 'carry';
    // Or the street race's, for the finale: the winner pulling up and the loser skidding in. Through
    // the pedal because `parked` stops a car dead on the frame it is set (game/race.js).
    // And the depot run's, holding a left into the garage short of the driveway for a gap.
    // And the first lock-on's follow-cam, while the camera is off watching a robo-taxi.
    traffic.taxi.braking = (bootlegBrake && !drifting) || Boolean(race?.brakesTaxi())
      || Boolean(depotRun?.holdsTaxi()) || Boolean(lockBeat) || roboIntro !== null;
  }
  updateBoostButton(dt);
  perfPhase('fx');
  skids.update(dt);
  wetTracks.update(dt);
  turfTracks.update(dt);
  layPaint(dt);
  // Before the dust pool ticks, so a building's ground-burst is at age zero on the frame it fires.
  // The "Add to Home Screen" screen (iOS in a tab) *skips* the entrance outright rather than
  // holding it: the overlay shows the city sunk into black, and a city that hasn't built yet is a
  // bare street grid under the veil — which reads as a broken load, not as a treat being saved
  // for later. `holding` is true from the module's creation (see game/homescreen.js), so the
  // settle lands before the first frame ever draws an empty block. Everyone else — desktop, and
  // installed standalone iOS — never constructs the tip and keeps the animation.
  // The title screen settles it for the same reason and one more: the menu is meant to sit over a
  // finished city with its traffic running, not over the city building itself.
  // `?quick` arrives on a finished city, the same settle the title screen gets.
  if (QUICK) {
    if (cityEntry.running()) cityEntry.settle();
    if (ltrain?.intro?.running()) ltrain.intro.settle();
  }
  if (parked()) {
    if (cityEntry.running()) cityEntry.settle();
    if (ltrain?.intro?.running()) ltrain.intro.settle();
  } else {
    cityEntry.update(dt);
    ltrain?.intro?.update(dt);
  }
  dust.update(dt);
  spray.update(dt);
  turf.update(dt);
  blast.update(dt);
  flames.update(dt);
  sparks.update(dt);
  repairFx?.update(dt);
  glint?.update(dt);
  wreckage.update(dt);
  updateCrushShells(dt);
  rollover.update(dt);
  ejection.update(dt);
  windshield.update(dt);
  struckGlass.update(dt);
  // A source held from the ⚙️ panel (`holds`) is frozen by skipping its update.
  if (!holds.plane) flyover.update(dt);
  // Night, for the searchlight: off the sun's own power, which the day/night keys run 0 to 3.85.
  policeHeli?.update(dt, heliTarget(dt), { dark: 1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6) });
  if (!holds.heli) chopper.update(dt, { hold: Boolean(policeHeli?.busy()) });
  clouds?.update(dt);
  rain.update(dt, camera);
  applyWeather(dt);
  if (taxiHeadlights) taxiHeadlights.group.visible = !traffic.taxi.crashed;
  // Handed last frame's taxi position, which is all a startle needs — it is a distance test with
  // eight units of slack, and running it here rather than after `traffic.update` keeps the whole
  // scenery block in one place.
  for (const flock of flocks) if (flock !== holds.birds?.flock) flock.update(dt, traffic.taxi);
  ducks.update(dt);
  driveThroughFoliage();
  driveThroughSign();
  treeSway?.update(dt);
  leaves?.update(dt);
  scatterWatch?.update(dt, traffic.taxi, airborneHeight(traffic.taxi));
  hoopers.update(dt);
  rink.update(dt);
  // No track yet: the box keeps its own time. Once it plays music, pass the track's playback time as
  // the second argument so the bounce and the notes land on the track's beat (game/boombox.js).
  boombox.update(dt);
  skaters.update(dt);
  neighbors?.update(dt, camera);
  if (ltrain) {
    // Held from the ⚙️ panel (`holds`), it stands where it is, its bed still playing.
    if (!holds.ltrain) ltrain.update(dt);
    ltrain.setFadePoints(ltrainFadePoints());
    // Beams on in the rain, the way the cars' are, and after dark — the searchlight's night measure.
    ltrain.setBeams(Math.max(runningLightsAt(ltrain.plan.world(ltrain.state.x).x, ltrain.plan.world(ltrain.state.x).z),
      1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6)));
  }
  // The burger turning on its pole. Scenery in the same sense the flock and the flyover are, and
  // paused with them: `frame()` has already returned by here on a paused frame.
  burger?.update(dt, SIGN_SPIN);
  vet?.update(dt);
  // The car wash's brushes and curtain, and the tube man on its corner.
  roadside?.update(dt);
  tubeMan.update(dt);
  // The flag over the police station.
  policeYard?.update(dt);
  crane?.update(dt);
  pigeons?.update(dt);
  manholeSteam.update(dt, traffic.taxi, 1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
  burgerSmoke?.update(dt, 1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
  // And the sign on the depot's roof, on the same terms — see DEPOT_SPIN in city/garage.js.
  garage?.update(dt);
  // The graveyard's ground mist, thicker after dark — the same night measure as the searchlight's.
  graveyard?.update(dt, 1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
  controller.updateShake(dt, aspect());
  daylight.update(dt);

  // The two halves of the ramp that live in `sim/`. They are pushed rather than pulled because
  // `sim/` must not import from `game/` — the same reason `traffic.taxi.boost` is written here
  // rather than read there. Both are idempotent and cheap: the density call adds at most one car
  // and returns immediately once it is at the mark, and the cooldown range is two numbers.
  applyWorldPressure();

  // Before `traffic.update`, because the vignette *is* the taxi's physics while it runs: it writes
  // the car's position, heading and speed by hand, and the render pass inside `traffic.update`
  // reads them on the same frame. See game/opening.js for the staging split.
  opening?.update(dt);
  if (sfx?.state.dashRadio && !(opening?.running() && DASH_PHASES.has(opening.phase()))) sfx.openDash();
  if (radioCueDue && runBegun && !parked() && !(opening?.running() && DASH_PHASES.has(opening.phase()))) {
    radioCueDue = false;
    radioCue.show();
  }
  // The pedals arrive the moment the taxi is the player's to drive — on the lane, with the
  // vignette's pull-back still running — rather than with the rest of the HUD. They used to wait
  // for `hud-ready`, which is the *tutorial's* second beat being answered: the pull-back, a
  // breath, a pan to the rider, a bubble typing itself out and a tap. Several seconds of a live
  // taxi on a live road with nothing to press, which read as the game not having started yet.
  // The counters can wait for the lesson; a control cannot, because it is the thing the lesson is
  // standing in front of. A press during the rider beat ends it, by design (`holdLocoMode`).
  // The squall's crossings count from here too: its first cell is `FIRST` seconds of driving away,
  // not of title menu and garage door (game/squall.js).
  // The radio cue, if it is still up, goes first and the pedals follow `RADIO_CUE_LEAD` behind it.
  if (!pedalsShown && pedalsDue() && radioCue?.state.open) { radioCue.hide(); radioCueLeaving = RADIO_CUE_LEAD; }
  if (radioCueLeaving > 0) radioCueLeaving = Math.max(0, radioCueLeaving - dt);
  if (!pedalsShown && pedalsDue() && radioCueLeaving <= 0) { pedalsShown = true; revealPedals(); squall?.begin(); beginWeatherTurn(); }
  // Play again in place keeps the pedals up, so the line above never runs a second time: the weather
  // (stopped by `resetRun`) starts once the taxi is out of the garage instead. Without this a second
  // run's weather clock sat at zero and the squall kept crossing with no snow ever coming. Both are
  // idempotent, so a repair visit's return does nothing.
  else if (pedalsShown && weatherTurn && !weatherTurn.state.running && pedalsDue()) { squall.begin(); beginWeatherTurn(); }
  // ...and the HUD steps off its edges whenever the taxi is in the garage: the opening before the
  // car is out of the door, and a repair visit from the turn-in until it is back on the lane. The
  // same `release` the pedals wait on, so a run's first arrival and every return from the depot
  // are one beat. See the HUD exit block in index.html.
  setHudAway(!pedalsLive() || radioCueLeaving > 0);
  // ...and the drive-through is the same claim about somebody else's car: while one is in the lot
  // this is its physics, so it has to have written the position before the render pass reads it.
  // Joystick mode drives into them rather than tapping them — before the lots, which make the catch.
  freeStops();
  driveThru?.update(dt);
  gasLot?.update(dt);
  // After the lot, not before it: a taxi handed back to the road on this frame is released inside
  // the call above, and this is what puts a route back under it before `traffic.update` asks which
  // way to go at the next junction.
  burgerRun?.update(dt);
  gasRun?.update(dt);
  driveThruSpeaker();
  // Sent in off duty, and the next shift started on the way: the garage has shut, so the trip is off and
  // the taxi goes back to its job.
  if (depotRun?.active() && !shopHours()) {
    const { handBack } = depotRun.state;
    depotRun.abandon();
    traffic.taxi.route = [];
    traffic.taxi.pendingTarget = null;
    resumeJob(handBack);
  }
  // ...and the depot's catch at its driveway, on the same timing: it reads where last frame's
  // `traffic.update` left the taxi, and a car taken here is staged before this frame's render pass.
  depotRun?.update(dt);

  // The patrol's ram knocking the busted taxi along (`bustByPolice`). Before `traffic.update`, which
  // is what draws the taxi where this leaves it; a crashed taxi is otherwise never moved.
  if (ramShove) {
    ramShove.age += dt;
    const k = carryTravel(ramShove.age);
    traffic.taxi.x = ramShove.x + ramShove.vx * k;
    traffic.taxi.z = ramShove.z + ramShove.vz * k;
  }
  // The kerb swipe at a post box or a hot dog cart is an offset `traffic.update` draws the taxi at,
  // so it is set before it (game/streetprops.js).
  perfPhase('traffic');
  streetProps.update(dt, traffic.taxi);
  // The steered taxi's one-step route, from the turn the player has queued — read by this very
  // `traffic.update` at the hold line.
  if (freeDrive) {
    driveRec?.before();
    freeDrive.update(dt);
    driveRec?.after(dt);
  } else steer?.update();
  // The stick's nudge: how far the thumb is pushed across the taxi rather than along it, read
  // against the taxi's own left on screen (sim/traffic.js leans it across its lane by that much).
  if (stick) {
    const v = stick.vector();
    const t = traffic.taxi;
    let nudge = 0;
    if (v && v.len > 0 && steerLive() && !freeDrive) {
      const left = steerToScreen(-Math.sin(t.yaw), -Math.cos(t.yaw));
      const ll = Math.hypot(left.x, left.y) || 1;
      nudge = ((v.dx * left.x + v.dy * left.y) / (v.len * ll)) * Math.min(1, v.len / STICK_TRAVEL);
    }
    t.stickNudge = nudge;
  }
  traffic.update(dt);
  cashStack?.update(dt, traffic.taxi);
  if (traffic.taxi.overtakes > overtakesFelt) {
    overtakesFelt = traffic.taxi.overtakes;
    if (!fares.state.gameOver) {
      haptic('overtake');
      landCombo('overtake');
    }
  }
  if ((traffic.taxi.spinKicks ?? 0) > spinKicksFelt) {
    // The handbrake U-turn lands on the drift's exit kick (sim/traffic.js), and says so the same
    // way, minus the fuel: the U-turn has already paid its combo on the frame it started.
    spinKicksFelt = traffic.taxi.spinKicks;
    if (!fares.state.gameOver) {
      const car = traffic.taxi;
      haptic('drift-kick');
      controller.kickShake(0.5);
      sfx?.locoOn();
      barkFlames(car);
    }
  }
  if ((traffic.taxi.plainDrifts ?? 0) > driftsSeen) {
    // No boost and nothing on the meter, but a thrill seeker who asked for a drift has had one.
    driftsSeen = traffic.taxi.plainDrifts;
    if (!fares.state.gameOver && fares.job()) fares.moveLanded('drift');
  }
  if (traffic.taxi.drifts > driftsPaid) {
    driftsPaid = traffic.taxi.drifts;
    // The exit kick (DRIFT_EXIT in sim/traffic.js) has to read at a glance — playtesting said it
    // didn't, with only a buzz and a shake. So it says so: a bark of fire out of the pipe on top of
    // the double-barrelled plume (`locoFlame` below), the Loco whoosh, and the fuel flying off the
    // car into the gauge on the same sparks a drop-off pays with — it once went straight into
    // `topUp`, so the meter grew with nothing to say why. (A "DRIFT BOOST!" word off the roof was
    // tried and cut.) No HANDOFF: there is no payout coin here to wait behind.
    if (!fares.state.gameOver) {
      const car = traffic.taxi;
      const tier = car.driftTier - 1;
      const fuel = DRIFT_CHAIN.fuel[tier];
      // No sparks into a gauge that is not there (a bottomless tank, `fuel-bottomless`).
      if (!document.body.classList.contains('fuel-bottomless')) flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        delay: 0,
        onArrive: () => boost.topUp(fuel),
      });
      haptic('drift-kick');
      const level = driftLevel(car);
      // Short of the sparks it pays the meter nothing, but a thrill seeker who asked for a drift has had one.
      if (level) landCombo('drift', level);
      else if (fares.job()) fares.moveLanded('drift');
      // Harder up a chain, as the plume is (`locoFlame` below): the tier has to be felt, since
      // nothing writes it on screen.
      controller.kickShake((0.5 + 0.12 * (car.kickCharge ?? 0)) * DRIFT_CHAIN.flame[tier]);
      slideSparks.fire(car);
      sfx?.locoOn();
      barkFlames(car);
    }
  }
  // A pass carried the taxi straight through a junction its route wanted to turn at, and the sim
  // dropped the route there (`detoured` in traffic.js). Re-plan from the far side, through the
  // same owner a dragged band goes through: a burger run or a depot run knows which way it has to
  // arrive and the plain `routeTo` does not.
  if (traffic.taxi.detoured) {
    traffic.taxi.detoured = false;
    if (traffic.taxi.pendingTarget) {
      if (activeLotRun()) activeLotRun().reroute(null);
      else if (depotRun?.active()) depotRun.reroute(null);
      else routeTo(traffic.taxi.pendingTarget);
    }
  }
  sfx?.update(dt, traffic.taxi, {
    cruise: SPEED,
    top: boostCruise(),
    holding: boost.isEngaged() && !boost.isCoolingDown(),
    over: fares.state.gameOver,
    menu: !runBegun,
    ...sirenBed(),
    rotor: policeHeli ? policeHeli.loudness(traffic.taxi.x, traffic.taxi.z) : 0,
    ambient: sfx ? ambientLevels() : undefined,
  });
  cityOneShots(dt);
  heldSounds();
  // Only the sound being edited in the panel — see `focused` in game/audiopanel.js.
  if (soundRings) {
    // Only on the panel's Audio tab (Tyler, 2026-11-25): the chips cover the road while painting it.
    const open = Boolean(debugPanel?.audioTab());
    const key = open ? debugPanel.audioFocus() : null;
    const sources = soundSources();
    soundRings.update(open, controller.state.target,
      key ? sources.filter((s) => s.key === key) : [], sfx.tuning().place);
    // The handles go on the selected sound's first source — the one ring set a drag can mean.
    const first = key ? sources.find((s) => s.key === key) : null;
    const place = first ? sfx.tuning().place[key] : null;
    screenRight.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    soundPins.update(open && !fares.state.gameOver, sources, key,
      open ? controller.state.target : null,
      open && place ? { key, x: first.x, z: first.z, near: place.near, far: place.far,
        right: { x: screenRight.x, z: screenRight.z } } : null);
  }
  // After traffic has settled positions for the frame — that's what the overlap check reads, and
  // what the two wreck shells are copied out of. A detected impact takes both cars out of the
  // sim from this frame on; the loops in traffic.js already skip a crashed car, so no further
  // plumbing is needed here.
  perfPhase('collide');
  // Before the hit test: a car the glove punches this frame is out of the taxi's way by the time it runs.
  glove.update(dt);
  // ...and so is a scared cop the taxi has just caught, which has to be in the air before it is a crash.
  spook?.update(dt);
  // Put away while a cut scene has the car: it would stand through the garage door (geometry/taxi.js).
  traffic.setTaxiGlove(traffic.taxi.staged ? -1 : glove.stretch(), glove.hang());
  collisions.update(dt);
  impact.update(dt);
  // After traffic has written the taxi's transform: the lean and the rattle ride on top of it.
  taxiDamage.update(dt);
  partLoss?.update(dt);
  // After traffic too: it hangs the parts off the body matrices traffic wrote this frame.
  carDamage.update(dt);
  taxiDoor.update(dt, fares.state.fares.find((f) => f.boarding !== undefined) ?? null);
  // After the physics, like the collision check: it measures where traffic left the cop and the
  // taxi this frame, and a catch ends the run the same way a wreck does. Engaged rather than held —
  // the cooldown tail after release still counts, so braking off Loco Mode a beat too close to a
  // patrol doesn't buy a free pass.
  //
  // **Not during a getaway**, and that is a design call rather than a special case. A robbery puts
  // four cop cars on the street in the same paint, and pays a bonus on the clock that boosting is
  // how you beat — so the patrol stands down while one runs (`blocked` above) rather than being a
  // fifth blue car that punishes the thing the event asks for. Reported from a real run before the
  // rule existed: "I got busted by the actual cop car; none of the other police actually moved."
  patrol.update(dt, { boosting: boost.isEngaged() && !fares.state.gameOver });
  if (inkOn) {
    const fast = traffic.taxi.boost && !traffic.taxi.crashed && !traffic.taxi.boostEasing ? 1 : 0;
    inkScene.x = traffic.taxi.x;
    inkScene.z = traffic.taxi.z;
    inkScene.time += dt;
    inkScene.rush += (fast - inkScene.rush) * (1 - Math.exp(-dt * 6));
  }
  // The getaway's cops can arrest too, under the capture model: the same pin the patrol's catch is.
  // Only once the alarm is up — the robber climbing in at the bank is a taxi stopped among nobody's
  // police yet — and never the arrest crew at the drop-off, whose cars belong to their scene.
  // Nor while the fake siren fools them.
  if (!captureClassic && getaway() && robbery.state.alarmed && !fares.state.gameOver && !traffic.taxi.fakeSiren) {
    const cop = getawayPin.update(dt, traffic.policeCars.filter((c) => !c.patrol && !c.arrest && !c.staged && !c.spooked && !c.beaten && !c.spunOut));
    if (cop) {
      const ram = ramOf(cop, traffic.taxi);
      holdArrest(cop);
      getawayPin.reset();
      bustByPolice(ram);
    }
  } else {
    getawayPin.reset();
  }
  // The cruiser's mesh and lamps, after the traffic car it wears has moved and after the patrol
  // has decided whether its bar is on.
  for (const cruiser of cruisers) cruiser.update(dt);
  // Last of the three, and both halves of that matter. It copies the matrices traffic composed
  // *this* frame, so running it any earlier would slide every outline off its own car by a couple
  // of pixels at boost speed; and it runs after collisions so a car wrecked on this frame is
  // already flagged, rather than wearing a ghost over its own fireball for one frame.
  carGhosts.update(dt);

  // After collisions, for the same reason collisions runs after traffic: the barricade test is a
  // position test, and a taxi wrecked on this frame must not also be launched off a ramp. The
  // kerb corners it is handed are the ones riders are standing on — a zone must not close the
  // street a fare is waiting in.
  // Beside `roadwork`, and for the same reason it sits here rather than before `traffic.update`:
  // both are handed the cars as they stand *after* the step, which is what a "is anything on the
  // deck" test wants to be reading. A closure taken now lands on the next frame's turn decisions,
  // which is a frame later than it could be and a frame earlier than anything can act on it — the
  // barriers take `BARRIER_SECONDS` (2.2) to come down before the leaf moves at all.
  //
  // The two no longer fight over the lane set: they hold their closures under separate source keys
  // (`setClosedLanes` in sim/traffic.js), so whichever runs second no longer clears the other.
  // Boats first, so a tug that reaches its asking distance this frame gets the barriers moving on
  // the same frame rather than the next one.
  perfPhase('world');
  boats?.update(dt);
  harborShips?.update(dt);
  drawbridge?.update(dt, traffic.cars);
  tickRiverWater(dt);
  edgeFogTime += dt;
  tickEdgeFog(edgeFogTime);
  // Not under the title's words: a trench has no business opening through a letter, and its clock
  // counts from Play this way rather than from however long the menu was left up.
  if (!(titleWords && title.holding())) roadwork.update(dt, traffic.taxi, traffic.cars, fares.occupiedSpots());
  titleWords?.update(dt, !document.documentElement.classList.contains('booting'));
  // After the traffic step for the same reason: it rides the truck's instance matrix, which has to
  // be this frame's, and it tests crates against the cars where they now are.
  flatbed.update(dt, traffic.taxi, traffic.cars);
  boxSpill.update(dt, traffic.cars);
  rampTrucks.update(dt, traffic.taxi);
  knockGraveMarkers();
  wallRubble?.update(dt, rubbleGround);
  fences.update(dt, freeDrive?.active() ? traffic.taxi : null, rubbleGround);
  hydrants.update(dt, traffic.taxi, hydrantGround, 1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6));
  // After the traffic step too: the engine's pose is written by it, and the ladder and the jet are
  // aimed off that pose.
  fire.update(dt);
  ambulance?.update(dt);
  // After the traffic step for the same reason: the bags are aimed at the hopper where it now is.
  garbage.update(dt);
  plow.update(dt);
  // After the traffic step for the same reason: the robo-taxi's skin is posed by it.
  robotaxis?.update(dt);
  updateLockBeat(dt);
  updateRoboIntro(dt);
  roboDebug?.update();
  if (fares.state.gameOver) race?.abandon();
  // One event a break: taken, nothing else is offered; not taken, the racer goes when the break does.
  if (breakEvents.current() && (race?.active() || getaway())) breakEvents.take();
  updateLunchRush(dt);
  updateSantaRun(dt);
  updateLetterHunt(dt);
  updateEventPaper(dt);
  endBreakAfterEvent(dt);
  updateEventPrize();
  updateEventMark(dt);
  if (eventShut('race')) race?.withdraw();
  race?.update(dt);
  // After the traffic step: the photographers' bodies are posed by it.
  const star = fares.state.gameOver ? null
    : fares.state.fares.find((f) => f.special === 'celeb' && f.stage === 'waiting') ?? null;
  paparazzi?.update(dt, fares.state.gameOver ? null : fares.carrying(), star, star && kerbFor(star));
  raceTalk?.update(dt);
  // Up for as long as the racer is on the road — its parting word included, said as it drives off.
  if (race?.state.phase === 'waiting' && raceTalk?.isOpen()) raceTalk.hide();
  // The faceoff's close-up walked back out to the zoom the player had, beside whichever claim owns
  // the target — the bank job's arrangement (`easeZoom`).
  if (raceZoomHome != null && !raceShot && !raceWatch && !endSpot && !lockBeat && !lunchRush?.ordering()) {
    controller.easeZoom(raceZoomHome, dt, aspect());
    if (Math.abs(controller.state.zoom - raceZoomHome) < 0.05) raceZoomHome = null;
  }

  tutorial?.update(dt);
  hail?.update(dt, { held: Boolean(shiftStart?.waiting()) || roboIntro !== null, over: fares.state.gameOver });

  // The camera's priority list, highest first. Two of the claims trail the taxi and are
  // narrow-viewport only (see START_FOLLOW_SMOOTHING): the opening follow, which runs until the
  // player takes the framing over, and Loco Mode, which chases harder and outranks it. Boost
  // ignores `cameraTakenOver` on purpose — a drag during a boost is quietly overridden on the next
  // frame, because panning is a planning gesture and boost is the opposite of planning. A press
  // also *hands the camera back*: it clears `cameraTakenOver`, so letting go drops to the momentum
  // chase below and then the opening follow, and the camera stays on the car until the player
  // swipes again. It used to stop dead on release, and the release is exactly when a drift's exit
  // kick fires — the taxi left the frame at 1.4-1.7x the boost cruise with nothing following it.
  // The momentum chase keeps the boost's 3.2 through the post-release tail and any kick still being
  // carried, because the opening follow's 1.5 is set for cruising, not for a car at its fastest.
  // A swipe after the release still takes the framing, at once. The way *out* is idleness: once the
  // player has left the map alone for CAMERA_RETURN_IDLE, the camera rides home to the taxi
  // (`updateCameraReturn`). Both aim past the taxi rather than at it (`followAim`), so the road it
  // is driving down gets the frame the road behind it used to.
  //
  // End-of-run focus outranks everything (and runs on every viewport, not only narrow ones): the
  // camera eases into whatever ended the run — the crash site, the cop pulling up, or the corner a
  // fare's clock ran out on — so the last thing the player sees is the reason, framed, before the
  // retry screen shows. One claim for all three; only the point and the zoom differ.
  //
  // The tutorial sits below Loco Mode and above the opening follow, and unlike the follows it runs
  // on every viewport — a desktop player has the whole city in frame and still cannot tell which
  // car is theirs, which is the entire reason the first bubble exists. It frames from here rather
  // than from its own update() so this list stays the one place the camera is decided.
  // The opening vignette outranks all of it, and on every viewport: it is a cut scene, and nothing
  // else can be claiming the framing three seconds into a run anyway. It hands back by letting
  // `holdsCamera` go false with the camera already sitting on `restFraming()` below, so there is
  // no gap for the follow-cam to snap across.
  // The title screen's drift sits above even the vignette, which is held behind it anyway.
  perfPhase('game');
  updateCameraReturn(dt);
  const boosting = boost.isActive();
  // On the press, not every frame of the hold: a swipe made *while* holding is still the player
  // asking for the map, and it should hold once the button comes up.
  if (boosting && !wasBoosting) cameraTakenOver = false;
  wasBoosting = boosting;
  const momentum = boost.isEngaged() || traffic.taxi.drift?.phase === 'carry';
  // Debug mode follows Loco Mode on a desktop too: the placed sounds are heard from the middle of
  // the screen, so playtesting them while driving means the camera has to come along.
  const locoFollows = isNarrow() || debugMode;
  // Free driving under the ¾ views (game/camera.js, `QUARTER_VIEW`): whether the camera stays on
  // the taxi, which is a rung of the chain below, and the zoom eased in while it is driven freely.
  const freeFollows = Boolean(freeDrive?.active()) && Boolean(quarterView.follow) && !traffic.taxi.crashed
    && !cameraTakenOver && !fares.state.gameOver;
  quarterScale += ((freeDrive?.active() && !traffic.taxi.crashed ? 1 / quarterView.zoom : 1) - quarterScale)
    * Math.min(1, dt * 4);
  // The joystick's wider frame is the taxi's, and the shot has its own.
  if (roboIntroShows()) quarterScale = 1;
  if (title?.holding() && storyCam && opening) {
    const p = storyFrame(dt);
    const u = storyCam.glide ? Math.min(storyCam.t / STORY_GLIDE, 1) : 1;
    if (u < 1) {
      // The slide keeps running underneath, followed the way the title branch below follows it
      // (the camera trails the slide by the same 0.8 ease), so the blend leaves at its own speed.
      const pan = titlePan(dt);
      const { from } = storyCam;
      const k = 1 - Math.exp(-dt * 0.8);
      from.x += (pan.x - from.x) * k;
      from.z += (pan.z - from.z) * k;
      from.zoom += (pan.zoom - from.zoom) * k;
      const w = u * u * u * (u * (u * 6 - 15) + 10);
      p.x = from.x + (p.x - from.x) * w;
      p.z = from.z + (p.z - from.z) * w;
      p.zoom = from.zoom + (p.zoom - from.zoom) * w;
    }
    controller.cutTo(p.x, p.z, p.zoom, 0, aspect());
  } else if (title?.holding() && titleReel) {
    const p = titleReel.frame(dt, aspect());
    controller.cutTo(p.x, p.z, p.zoom, 0, aspect());
  } else if (title?.holding()) {
    const p = titlePan(dt);
    if (titleWords) controller.cutTo(p.x, p.z, p.zoom, 0, aspect());
    else if (titleFramed) controller.focusOn(p.x, p.z, p.zoom, dt, aspect(), 0.8);
    else { controller.cutTo(p.x, p.z, p.zoom, 0, aspect()); titleFramed = true; }
  } else if (roboIntroShows()) {
    frameRoboIntro();
  } else if (opening?.holdsCamera()) {
    opening.frameCamera(dt);
  } else if (endSpot) {
    // Pushed in under the iris (game/iris.js), and on a quicker ease so the push lands inside it.
    // Just short is all slow motion, so its camera runs on the wall clock or it would never get there.
    controller.focusOn(endSpot.x, endSpot.z, endZoom * (iris?.zoom() ?? 1), nearMiss ? wallDt : dt, aspect(),
      iris?.active() ? 4.5 : nearMiss ? NEAR_EASE : 2.4);
  } else if (raceShot) {
    // The street race's faceoff: the two cars side by side, close up, from the cut until the
    // camera leaves to look at the finish (`onRaceEvent`). The taxi is parked, so nothing below
    // has anywhere better to be.
    controller.focusOn(raceShot.x, raceShot.z, RACE_SHOT_ZOOM, dt, aspect());
  } else if (lockBeat?.robo.car && lockBeat.caughtUp) {
    // The rider race's first lock-on: on the robo-taxi, all the way to its pickup (`startLockBeat`).
    controller.focusOn(lockBeat.robo.car.x, lockBeat.robo.car.z, LOCK_WATCH_ZOOM, dt, aspect());
  } else if (lockBeat) {
    // ...on the ride out to it, before that.
    controller.updateGlide(dt, aspect());
  } else if (raceWatch && !fares.state.gameOver) {
    // The street race's finale: following the loser home, then holding on the line while the
    // money moves (`settleRaceWatch`). Above Loco Mode's follow, because the loser can be the taxi
    // and the winner is home already.
    controller.focusOn(raceWatch.x, raceWatch.z, RACE_WATCH_ZOOM, dt, aspect());
  } else if (boosting && !fares.state.gameOver && locoFollows) {
    controller.followXZ(traffic.taxi.x, traffic.taxi.z, dt, BOOST_FOLLOW_SMOOTHING, aspect(),
      followAim(traffic.taxi));
  } else if (momentum && !cameraTakenOver && !fares.state.gameOver && locoFollows) {
    controller.followXZ(traffic.taxi.x, traffic.taxi.z, dt, BOOST_FOLLOW_SMOOTHING, aspect(),
      followAim(traffic.taxi));
  } else if (freeFollows) {
    // Free driving under the ¾ views: on the taxi, leading it along its travel by the panel's
    // `lead` (game/camera.js). A drag on the map still takes the camera over.
    const aim = followAim(traffic.taxi);
    controller.followXZ(traffic.taxi.x, traffic.taxi.z, dt, START_FOLLOW_SMOOTHING, aspect(),
      { ...aim, gain: aim.gain * quarterView.lead });
  } else if (tutorial?.holdsCamera()) {
    tutorial.frameCamera(dt);
  } else if (!cameraTakenOver && !fares.state.gameOver && isNarrow()) {
    controller.followXZ(traffic.taxi.x, traffic.taxi.z, dt, START_FOLLOW_SMOOTHING, aspect(),
      followAim(traffic.taxi));
  } else {
    // Bottom of the same priority list: a rider-finder chip's peek (see panToRider) — the pan out,
    // the beat on the rider and the ride home are all one glide, so all three sit at this rung. It
    // only ever gets here because the tap that started it also took the camera over, so the opening
    // follow is already out of the way; a wreck or a boost landing mid-peek drops it — both
    // `focusOn` and `followXZ` cancel it — rather than resuming a move the player has stopped
    // caring about. A no-op when nothing is panning, which is every frame on a desktop.
    controller.updateGlide(dt, aspect());
  }
  // The bank job on game time (game/bankjob.js): the bystander getting back up, the alarm for as long
  // as the robbery runs, the door the robber left open, and the zoom coming home after its cut —
  // after the claims above, since it eases only the zoom and leaves the target to whichever won.
  bankJob?.tick(dt, {
    alarm: Boolean(robbery?.state.active) && !fares.state.gameOver,
    aspectRatio: aspect(),
    narrow: isNarrow(),
  });

  // The frame tightens a few percent while Loco Mode is *held* — the ortho stand-in for a lens
  // pushing in, see LOCO_PUNCH in game/camera.js. It sits outside the priority list above rather
  // than in it: the list decides where the camera points and this decides how tight it is, so it
  // composes with whichever claim won the frame instead of competing for it.
  //
  // Keyed on the hold and not on the press. A tap is a designed input here (it spends a short slice
  // of fuel) and the pill gets jabbed constantly, so a push-in that answered every press would pop
  // the frame on all of them — LOCO_PUNCH_HOLD is the line between the two gestures.
  locoPunched = (boost.isActive() && boost.heldSeconds() >= LOCO_PUNCH_HOLD)
    || (locoPunched && boost.isEngaged());
  // Narrow-only, like the follows, and for a sharper reason than theirs: the desktop framing is
  // *sideways*-tight, not vertically tight. Measured across 12 seeds, the city reaches 92.5% of the
  // half-frame across a 4:3 desktop at PLAY_ZOOM (only 77% of it up-screen), so the push-in would
  // carry its edge to 122% and crop the map outright — with drag-to-pan switched off up there,
  // permanently. And it gives way to the two claims that set the zoom
  // themselves, the opening vignette and the end-of-run focus; neither can be up while the player
  // is holding the pill, but both would fight it if they were.
  // Not in Joystick mode, where Loco is the gas and held all the time (Tyler, 2026-11-29: "kill the
  // loco camera zoom in"); `?locozoom=classic` puts it back there.
  const punchAllowed = isNarrow() && !fares.state.gameOver && !endSpot
    && !opening?.holdsCamera() && !(freeDrive?.active() && !locoZoomClassic);
  controller.punchZoom(locoPunched && punchAllowed, dt, aspect());

  // The bank robbery, ticked **before** the fare loop rather than after it, which is the opposite
  // of where the courier sits and is deliberate. A robber that gets in on this frame is a fare on
  // the board before `fares.update` snapshots it, so their clock starts, their crystal flies and
  // their ring appears on the same frame the player sees them run out of the building — rather than
  // on the one after, with a beat of nothing in between. It reads the taxi's settled position from
  // `traffic.update` above, which is what the trigger's range is measured against.
  //
  // Held by the same gate the fare loop is: the opening vignette, the wipe and the Home Screen tip
  // each stop the world, and an event firing behind any of them is one the player never saw.
  if (!fareLoopHeld()) robbery?.update(dt);
  // `?getaway=now`: the run opens on the robbery, wherever the taxi is. `count` is per run, so it is
  // once a run and Play again does it again.
  if (GETAWAY_NOW && robbery?.state.count === 0 && runBegun && !fareLoopHeld()
    && !traffic.taxi.staged && !fares.state.gameOver) robbery.force();
  radio?.update(dt, { over: fares.state.gameOver });
  radioCue?.update(dt, { over: fares.state.gameOver });
  copShout?.update(dt, { over: fares.state.gameOver });
  steerTip?.update(dt);
  steerLine?.update();
  orderTalk?.update(dt, { over: fares.state.gameOver });
  hitCue?.update(dt, traffic.taxi);
  // The depot's card: SHOW_DELAY after the car starts smoking, so the hit that did it has landed
  // first. A beat that is not calm — a getaway, a chase, the taxi already on its way in for repairs —
  // defers it rather than spending it: it is tried again every half second for as long as the car
  // is still smoking, and a car repaired in the meantime starts the count again next time.
  //
  // The line (the default) takes the card's trigger and its gates, less `newMoveWanted`'s seen flag:
  // it has its own rule for when it stops (`repairUsed`).
  // The "!" on the garage door: up whenever the garage would take a smoking taxi in. Smoking
  // rather than any scratch, so it says "go and get that seen to" and not "you have been touched".
  depotCall?.update(dt, {
    over: fares.state.gameOver,
    mark: questMarks && traffic.taxi.hp <= TAXI_HP * SMOKE_FRACTION && canRepair(),
  });
  updateBankMark(dt);
  // Nor on shift, when the garage is shut (`shopHours`): a car smoking then hears it in the break.
  const repairTipDue = shopHours() && (depotCall
    ? !depotCallSaid && !repairUsed.get()
    : garage && newMove && !repairCard.seen.get());
  if (repairTipDue) {
    if (traffic.taxi.hp > TAXI_HP * SMOKE_FRACTION) repairCardIn = -1;
    else if (repairCardIn < 0) repairCardIn = SHOW_DELAY;
    else {
      repairCardIn -= dt;
      if (repairCardIn <= 0) {
        if (!(depotCall ? sayDepotCall() : newMoveWanted(repairCard) && newMoveCalm() && openNewMove(repairCard))) {
          repairCardIn = 0.5;
        }
      }
    }
  }
  if (newMoveIn > 0) {
    newMoveIn -= dt;
    if (newMoveIn <= 0 && newMoveWanted() && newMoveCalm()) openNewMove();
  }
  if (radioIn > 0) {
    radioIn -= dt;
    // A getaway over before dispatch got a word in — a wreck in the first second and a half — has
    // nothing left to call in.
    if (radioIn <= 0 && robbery?.state.alarmed && !fares.state.gameOver) {
      if (copChat) radio?.show(ROBBERY_CALL, copNearestBank());
    }
  }

  // More than one thing can land in a frame now — delivering the last fare clears the board and
  // spawns the next one in the same tick — so this is a list rather than a single event.
  for (const { type, fare } of
    (fareLoopHeld() ? NO_FARE_EVENTS : fares.update(dt, traffic.taxi))) {
    if (type === 'delivered' && !rideFlag.get()) rideFlag.set();
    // The bank rider's coin came up tails: they are off the board, and the robber takes the seat
    // they were about to — `onBoard` above dispatches the getaway and the bank job's cut opens.
    if (type === 'swapped') {
      robbery?.swap();
      // Take the "!" down now: the bank job's cut stops the world from the next frame, and the
      // frozen frame returns before `updateBankMark` above ever runs again — the tag sat over the
      // robber for the whole cut.
      updateBankMark(0);
      continue;
    }
    if (type === 'pickup') {
      boardSound();
      haptic('fare-in');
      // Picking up a rider the taxi bumped out of a robo-taxi (`spilled`) is Snatched! (Tyler,
      // 2026-12-28: "when you bump a robo with a rider and steal their rider"; COMBO_STEPS.snatch).
      // `?roboclaim=classic` also pays it for beating one to the rider it had locked on to: read before
      // the robots' next update, which is what lets go of the claim on a rider who has left the board.
      if (riderRace() && (fare.spilled || (roboClaimShown && robotaxis?.claimOf(fare)))) landCombo('snatch');
      if (fare.santa) popLabel('Ho ho ho!');
      // Special riders say what they want on the way in (game/specialriders.js).
      if (fare.party > 1) popLabel(`Party of ${fare.party}!`, 'is-special');
      if (fare.thrill) popLabel(fare.thrill.ask, 'is-special');
      if (fare.special === 'celeb') popLabel('Lose the paparazzi!', 'is-special');
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
      // The roof sign lights up while the rider is aboard.
      traffic.setTaxiOccupied(true);
      // Straight on to where they're going, on the same frame the pin appears — no kerb hold and
      // no confirming tap.
      dispatchToDropoff(fare);
      // ...unless the taxi was on its way to the burger joint, in which case the rider was collected
      // *en route* and the detour is still the player's standing instruction. `send` puts the burger
      // back in front of the car and takes the drop-off just dispatched as what to return to, so the
      // trip ends by driving the fare it interrupted. It refuses while the taxi is already in the
      // lot, where the route above is the one that will be planned again on the way out anyway.
      // See game/burgerrun.js.
      // The gas station's trip is the same standing instruction, kept the same way.
      if (burgerRun?.active()) burgerRun.send();
      else if (gasRun?.active()) gasRun.send();
      // A taxi on its way in for repairs is *not* sent back: no rider rides along to the garage
      // (`sendForRepairs`), so the pickup ends the trip — the drop-off above has replaced its
      // target and `depotRun.update` stands down on the next frame. A car already staged in the
      // driveway finishes its visit and `resumeJob` hands it the drop-off on the way out.
    } else if (type === 'thrill-landed' || type === 'thrill-gave-up') {
      // A thrill seeker named their drop-off: the ring is down, so drive (or route) there. Landed,
      // they tip (fares.js `nameDropoff`); out of patience, they don't.
      if (type === 'thrill-landed') {
        haptic('perfect');
        popLabel(`Woo! Tip +$${fare.tip}`, 'is-special');
      } else popLabel('Boring. Just drive.', 'is-special');
      dispatchToDropoff(fare);
    } else if (type === 'thrill-step') {
      // One smashed, more to go (fares.js `moveLanded`). After the smash's own combo word, off the same queue.
      haptic('knock');
      popLabel(`${fare.thrill.need - fare.thrillDone} to go!`, 'is-special');
    } else if (type === 'wave') {
      // A wave cleared — see game/waves.js. A timed shift's own screen and Shop
      // button are game/shiftdone.js. Otherwise the break is already holding new riders (and, by default,
      // every clock) back; the card says so, and names the garage while there is damage to mend. "Shift N" itself lands when the break runs out (`showWaveHud`).
      haptic('perfect');
      // The rider still aboard went with the shift (fares.js), so the taxi is free. A trip to
      // a lot or the garage keeps its own route.
      if (fare.lost) {
        if (traffic.taxi.pendingTarget === fare.lost.target) {
          traffic.taxi.route = [];
          traffic.taxi.pendingTarget = null;
        }
        traffic.setTaxiOccupied(false);
      }
      if (shiftDone) showShiftDone();
      else if (waveBreakClassic) popLabel(`Shift ${fare.wave}`, 'is-wave');
      else {
        const hurt = traffic.taxi.hp < TAXI_HP;
        // "Off duty" is the break's player name (Tyler, 2026-12-24).
        shiftCard(`Shift ${fare.wave - 1} done!`, hurt ? 'Off duty · repairs at the garage' : 'Off duty');
      }
    } else if (type === 'delivered') {
      // The bank rider who was only a rider is the break's event too.
      if (fare.offDuty) callBreak(EVENT_BEAT);
      if (fare.robber) winEvent('CLEAN GETAWAY!');
      // The shift's clock only when this one counted toward its quota (game/highlights.js `dropped`).
      spotter?.dropped(simClock, fare.value, wavesOn() && waves.timed && !(waves.breakLeft(fares.state.elapsed) > 0)
        && waves.state.cleared <= waves.quota() ? waves.state.shiftLeft : null);
      // Your pull on the ride share, by the drop-off's whole multiplier (combo and all). Not the
      // first drop-off: that is the one the robo-taxis come on after, and the tally starts there at
      // 50/50 (Tyler, 2026-11-29).
      if (shareOn() && fares.state.delivered > 1) rideShare.youDelivered((fare.runs ?? []).reduce((m, r) => m * (r.mult ?? 1), 1));
      if (movesMidRun) {
        newMoveDue = nextMove(fares.state.delivered);
        if (newMoveWanted()) newMoveIn = SHOW_DELAY;
      }
      // Out they get: open, and shut a beat later once they are clear of the car.
      sfx?.play('doorOpen');
      sfx?.play('doorClose', { delay: 0.7 });
      comboTag.lingerUntil = performance.now() + COMBO_LINGER_MS;
      if (fare.runs?.length) popComboPayout(fare);
      else { popEarning(fare.value); haptic('fare-out'); }
      // A third of a tank of boost fuel as the ordinary delivery reward — the only way any fuel
      // enters the meter otherwise. A VIP pays out bigger here too: the tank tops all the way to
      // full rather than by a third, on the same delayed pour as everything else so it reads as
      // the same reward, just a bigger one. Read at arrival time rather than baked in now, so a
      // tank that drained (or filled) during the flight still tops out exactly full.
      //
      // A robber fills it too, and for a harder reason: the drop-off sets a patrol chase on the
      // taxi (`handOff` above), and that chase is the patrol's, tank table and all (game/patrol.js)
      // — a third of a tank is five seconds of boost, which is its coin flip, and none at all is
      // caught 15 times in 16. Full is 14 in 16 lost. The chase is still there to lose; it is not
      // there to end the run of a player who did everything the getaway asked.
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        onArrive: () => boost.topUp(fare.vip || fare.robber ? 1 - boost.fraction() : BOOST_FARE_REWARD),
      });
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
      traffic.setTaxiOccupied(false);
    } else if (type === 'checkpoint') {
      // A getaway checkpoint (ROBBER_CHECKPOINTS in game/fares.js): a full tank, poured the way the
      // robber's boarding one is, and the route re-aimed at the next corner — the fare's `target`
      // has already moved on. The clock keeps running; only the drop-off pays.
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        onArrive: () => boost.topUp(1 - boost.fraction()),
      });
      popLabel(`Checkpoint ${fare.checkpointsTotal - fare.checkpoints.length}/${fare.checkpointsTotal}`);
      haptic('pick');
      traffic.taxi.route = [];
      traffic.taxi.pendingTarget = null;
      dispatchToDropoff(fare);
    } else if (type === 'failed') {
      // The run ended on a clock rather than on an impact — see the TIMEOUT_* block. The camera
      // takes wherever the rider is getting out (`failSpot`, set by fares.js as it hands them to
      // the bail), the sim drops into a shallow slow-mo, and the retry screen waits for both.
      //
      // The taxi stops for it, the same way it does for a bust and for the same reason: the run is
      // over, and a car still driving a route to a fare that no longer exists — out from under the
      // rider climbing out of it — argues with the ending being shown. `crashed` is the flag every
      // loop in traffic.js already skips, so it does the whole job. Boost goes with it, or a held
      // pill would keep burning fuel behind the banner.
      showStrikes(fares.state.strikes);
      endSpot = fares.state.failSpot ?? { x: traffic.taxi.x, z: traffic.taxi.z };
      endZoom = TIMEOUT_ZOOM;
      crashBannerAt = performance.now() + TIMEOUT_BANNER_DELAY;
      slowMoUntil = performance.now() + SLOW_MO_DURATION;
      slowMoMin = TIMEOUT_SLOW_MO_MIN;
      traffic.taxi.crashed = true;
      traffic.taxi.v = 0;
      boost.release();
      // The seat is empty from this frame on — they are getting out of it in shot — so the roof
      // sign goes back to vacant rather than holding "occupied" over a cab nobody is in.
      traffic.setTaxiOccupied(false);
    } else if (type === 'shift-buzzer') {
      // 0:00. The kerb has emptied (fares.js `closeShift`, Story's clock only); a rider aboard is the last ride and is
      // driven out, and with nobody aboard 'shift-over' lands on this same frame.
      haptic('perfect-lost');
      if (fare) popLabel('Last ride!');
      else if (!traffic.taxi.crashed) {
        traffic.taxi.route = [];
        traffic.taxi.pendingTarget = null;
      }
    } else if (type === 'shift-over') {
      // The shift is done: no impact and nobody walking out, so the beat is a gentle hold on the
      // taxi while the last payout flies to the counter (SHIFT_BANNER_DELAY), with no slow-mo.
      // The taxi stops for it for the same reason it does on a timeout.
      endSpot = { x: traffic.taxi.x, z: traffic.taxi.z };
      endZoom = TIMEOUT_ZOOM;
      crashBannerAt = performance.now() + SHIFT_BANNER_DELAY;
      if (fares.state.nearMiss) beginNearMiss(fares.state.nearMiss);
      // The strip, after the slow motion if there is one, and then the end of the run on its heels.
      if (shiftStrips && fares.state.shiftMissed) {
        failStripAt = fares.state.nearMiss ? crashBannerAt : performance.now() + FAIL_STRIP_DELAY;
        crashBannerAt = Infinity;
      }
      // A missed Arcade quota can end the run with a rider aboard (fares.js clears them), so the
      // roof sign goes back to vacant; on a Story shift the seat is already empty here.
      traffic.setTaxiOccupied(false);
      traffic.taxi.crashed = true;
      traffic.taxi.v = 0;
      boost.release();
    } else if (type === 'stolen') {
      // A robo-taxi got to this rider first (game/robotaxi.js). No strike — the fare is the cost —
      // but the streak goes with them like any rider walking off, and a taxi on its way to collect
      // them has nobody to collect.
      // No callout any more (Tyler, 2026-11-27: "the 'rider stolen' message is confusing"): the
      // rider running to the robo-taxi, its door lifting and the cyan pie over it say it.
      // `?riders=classic` keeps it.
      if (ridersClassic) popLabel('Rider stolen!', 'is-stolen');
      haptic('perfect-lost');
      if (combo.walkout(fare)) comboTag.lost = true;
      if (fare.directed) {
        traffic.taxi.route = [];
        traffic.taxi.pendingTarget = null;
      }
    } else if (type === 'vip-missed' || type === 'robber-missed' || type === 'missed' || type === 'walked') {
      // The rider swearing as they storm off (geometry/cursebubble.js) — out of the cab if they
      // were aboard, off their kerb if not.
      const riding = fare.stage === 'riding';
      sfx?.play('angry', { at: riding ? placeAt(traffic.taxi.x, traffic.taxi.z)
        : placeAt(nodeX(fare.pickup.i, fare.pickup.j), nodeZ(fare.pickup.i, fare.pickup.j)) });
      // An ordinary rider let go on the kerb is a strike as well as a freed taxi — see MAX_STRIKES.
      if (type === 'missed') showStrikes(fares.state.strikes);
      // And the job the combo meter was building toward has walked off with them, so the streak
      // breaks exactly as a hit breaks it — any kind of rider, either scope (game/combometer.js).
      if (combo.walkout(fare)) {
        comboTag.lost = true;
        haptic('perfect-lost');
      } else if (riding || fare.directed) haptic('fare-lost');
      // The one fare whose clock running out isn't a run-ending event — see fares.js. The rider is
      // getting out and running off on their own (fares.js `beginBail`); what is left here is the
      // taxi, which is either holding an empty seat or still driving at a kerb nobody is standing
      // on any more. Free it up exactly as a delivery would, minus the payout.
      //
      // `directed` covers the second case: a VIP whose clock ran out while the taxi was on its way
      // to collect them leaves a live route and a `pendingTarget` aimed at a corner with nothing on
      // it, which is the same stale drive the courier's own arrivals retire below.
      //
      // A robber's clock running out lands here too, and it is the same event from the taxi's side:
      // somebody getting out mid-street and the seat coming free. It is never the kerb case — a
      // robber is aboard from the frame they appear — so only the first branch below can fire for
      // one. See the timeout branch in game/fares.js for why a robbery cannot end a run.
      if (fare.stage === 'riding' || fare.directed) {
        traffic.taxi.route = [];
        traffic.taxi.pendingTarget = null;
      }
      if (fare.stage === 'riding') traffic.setTaxiOccupied(false);
    }
  }

  // The robber has finished running for the cab: stop the world and let them speak. Read off the
  // fare's own boarding animation (`fare.boarding` goes undefined on the frame the figure is in),
  // with `ridingFor` as the backstop so a figure that somehow never finishes cannot leave the
  // police waiting forever. A getaway gone before the line opened — a run over mid-boarding — is
  // dropped rather than shouted about over a retry screen.
  if (robberBoarding && !robberBoarding.scripted) {
    const f = robberBoarding;
    if (fares.state.gameOver || !robbery?.state.active || !fares.state.fares.includes(f)) {
      robberBoarding = null;
    } else if (f.boarding === undefined || f.ridingFor > 1.5) robberIn();
  }

  // After the fare loop, so a rider taken this frame is posed this frame, and after everything that
  // moves the drawn taxi, so nobody trails behind the magnet they are stuck to.
  magnet.update(dt);
  ejector.update(dt);
  goose.update(dt);
  updateSquawk(dt);
  updateOil(dt);
  disco.update(dt);
  fakeSiren.update(dt);
  sirenDrop.update(dt);
  dog.update(dt);
  slobber.update(dt, drool(traffic.taxi, traffic.tongueTip, dog.slobber));
  mohawk.update(dt);
  fez.update(dt);
  tickBurgerHat(dt);
  bobbles.update(dt);
  traffic.setTaxiCoat(waves.state.wave);   // the chameleon paint: new colours every shift

  // The package courier. Ticked after the fare loop so its spawn placement sees this frame's fare
  // board, and given nothing but the three facts it needs — where the fares are, how far up the ramp
  // the run is, and whether the run is over. With a rider aboard nothing routes the taxi at a
  // package — the player collects one by bending the route band through its pad — but an empty-seat
  // tap dispatches straight at one (see divertToParcel), and that drive has to retire on arrival
  // the way a fare's own legs do: the route-clearing on `'pickup'` and `'delivered'` below, guarded
  // on `pendingTarget`'s identity so a detour's collection leaves the fare's route alone.
  // See game/parcels.js.
  for (const { type, parcel, at } of
    (parcels && !fareLoopHeld()
      ? parcels.update(dt, traffic.taxi, {
        fareSpots: fares.occupiedSpots(),
        delivered: fares.state.delivered,
        over: fares.state.gameOver,
        concealed: fares.concealed() || lunchHasBoard() || Boolean(letterHunt?.offering() || letterHunt?.active()),
        rate: parcelRate(),
      })
      : NO_FARE_EVENTS)) {
    if (type === 'pickup') {
      // A box that was the destination — an empty-seat dispatch — retires the drive on arrival.
      // Without this the consumed route's stub and the stale `pendingTarget` keep the band
      // machinery live against a corner that no longer has anything on it. Guarded on identity so
      // a detour's collection leaves the fare's route alone.
      if (traffic.taxi.pendingTarget === parcel.pickup) {
        traffic.taxi.route = [];
        traffic.taxi.pendingTarget = null;
      }
      // The car's own acknowledgement, on the frame the detour paid off and the box leaves the pad.
      // It is not "the load arrived here" — the load is on its way to the corner of the screen — it is
      // the same flourish a tapped rider gets, fired on the object the player is watching at the
      // moment they collected something. Nothing appears on the taxi: there is no deck parcel any
      // more, which is what lets the pickup be one journey out of the world rather than two hops.
      flashTaxi();
      // Beside the flash rather than on `'loaded'` a moment later: this is the frame the box leaves
      // the pad and the frame the flourish plays, and the two want to be the same beat. `'loaded'`
      // is the *chip's* cue — the tail of an animation the player is watching finish, not the
      // moment anything happened.
      haptic('parcel-in');
    } else if (type === 'loaded') {
      // The lift is nearly done and the box is nearly transparent. `at` is where it had got to, in the
      // world, on *this* frame — `parcels.js` owns that fact; turning it into a pixel is this module's
      // half, because the projection is. The chip then comes in from that direction under the last of
      // the fade (see `flyIn` in game/cargochip.js).
      if (at && cargoChip) {
        const p = projectToScreen(at.x, at.y, at.z);
        // `at.cargo` is which load it was — a box or a food order (game/parcels.js). It rides on the
        // event rather than being read back off the package, because the package is already carried
        // by the time this lands and the chip has to raise the same thing that is fading out over
        // the kerb.
        cargoChip.flyIn({ x: p.x, y: p.y, yaw: at.yaw, kind: at.cargo });
      } else {
        cargoChip?.setCarrying(true, at?.cargo);
      }
    } else if (type === 'delivered') {
      // Same retirement as `'pickup'` above, for a dispatch aimed at the drop-off pad.
      if (traffic.taxi.pendingTarget === parcel.dropoff) {
        traffic.taxi.route = [];
        traffic.taxi.pendingTarget = null;
      }
      // The chip goes down now rather than when the outbound box lands, because that box *is* the load
      // leaving: the corner still holding one while a package is being set down on a pad would read as
      // the taxi carrying a second.
      cargoChip?.setCarrying(false);
      // On the delivery itself, not on either bonus arriving. The two flights below take about a
      // second to reach the counter and the pill, and a buzz that waited for them would land on a
      // frame the player has already stopped associating with the pad they just left.
      haptic('parcel-out');
      // Cash and fuel, the same two currencies a drop-off pays, and both take the same two-phase
      // flight a fare's does — off the taxi, then to the counter and to the pill — because it is the
      // same kind of event arriving from the same place, and a bonus that landed in either place
      // with no visible link to the car would read as a side effect. The fuel is deliberately *half*
      // a fare's (see BOOST_PARCEL_REWARD): an errand pays into the tank, but a fare still fills it
      // twice as fast, so the courier layer stays a detour rather than the way you fuel a run. What
      // a package still does not touch is a run bonus — that number means "this is what a *fare*
      // is worth now", and a package is not a fare.
      fares.credit(parcel.value);
      popEarning(parcel.value);
      flyEnergyToBoost({
        from: taxiScreenPos,
        to: fuelScreenPos,
        onArrive: () => boost.topUp(BOOST_PARCEL_REWARD),
      });
    }
  }

  // The taxi's flourish, on the select pop's own envelope (game/selectpop.js) so a package landing in
  // the car — or the camera landing back on it — reads as the same *kind* of acknowledgement a tapped
  // rider gets rather than as a new effect to learn. Written every frame while it runs, so the frame
  // it retires is the one that puts the car back — and clamped at zero on the way out, because a
  // light going negative would dim the taxi below the city it is driving in.
  if (taxiFlashAge !== null) {
    if (taxiFlashAge >= POP_TIME) {
      traffic.setTaxiHighlight(0);
      taxiFlashAge = null;
    } else {
      traffic.setTaxiHighlight(popHighlight(taxiFlashAge));
      taxiFlashAge += dt;
    }
  }

  // Before the band is rebuilt, not after: a drag re-plans the route from where the taxi is *now*,
  // and the handle and the grab bloom are placed against the path that re-plan produces. Drawing
  // first would put both of them on last frame's route for a frame every time the detour changed.
  pathDrag.update(dt);

  // The route is a property of the selection, not of the world — deselecting clears it from view
  // even though the taxi keeps driving it.
  if (selected && traffic.taxi.pendingTarget && !fares.state.gameOver) {
    paintRouteBand();
    routeLine.setChevrons(false);
    routeLine.update(traffic.taxi, traffic.taxi.route, dt);
  } else if (steer && steerLive() && steerGuide(dt)) {
    drawRidePath(dt);
  } else {
    routeLine.hide();
  }
  // Through the finale too while the racer is the one still coming home.
  // Not in the finale: what it is driving then is the staged drive-in, not a line to race.
  const rivalCar = race?.state.phase === 'racing' ? race.state.car : null;
  updateRoboLines(dt);
  if (rivalCar && !fares.state.gameOver) rivalLine.update(rivalCar, rivalCar.route, dt);
  else rivalLine?.hide();

  layRubber(dt);
  wetTyres(dt);
  pondSplash();
  turfTyres();
  kickDust();
  // Down here with the rubber and the dust rather than up with `flames.update`, and for the same
  // reason both of those are: it is pinned to the car's position this frame, not emitted and left
  // behind. At the Loco Mode top the taxi covers 0.57 units in a frame, so a plume ticked before
  // `traffic.update` would sit visibly off the back of the bumper the whole time it burned.
  // The drift kick burns double-barrelled for as long as it holds (`carry` in DRIFT_CHAIN), and
  // bigger the further up a chain it is.
  locoFlame.update(dt, traffic.taxi, boost.isActive(), traffic.taxi.drift?.phase === 'carry' || traffic.taxi.freeKick > 0,
    DRIFT_CHAIN.flame[Math.max(0, traffic.taxi.driftTier - 1)], Math.max(0, traffic.taxi.driftTier - 1));
  jet.update(dt, boost.isActive() || traffic.taxi.drift?.phase === 'carry' || traffic.taxi.freeKick > 0);
  airTrails?.update(simClock, traffic.taxi);
  const racer = race?.state.car;
  racerFlame.update(dt, racer ?? NO_CAR, Boolean(racer?.racer && racer.v > RACER_FLAME_SPEED));
  copRubber();
  raceRubber();
  raceBurnout(dt);
  // `sim/` publishes where its cars are and this side owns anything that reaches into the scene
  // — the patrol cruiser's rubber included, since it is one of `traffic.policeCars` now. Off the
  // sim clock the bars strobe on
  // (`stats.time`), so the wash on the road and the lamp over it are one siren.
  copLights.update(traffic.policeCars, traffic.taxi, traffic.stats.time, fakeSiren.running() ? { lit: fakeSiren.lit() } : null);
  // Fed and then ticked, in that order and on this side of `traffic.update`: the pool only writes
  // an instance matrix in its update pass, so a note fed after it would be drawn one frame late —
  // 0.57 units of road at the Loco top, which reads as the trail starting a car length back.
  spillCash(dt);
  cashTrail.update(dt);
  updateHud(dt);
  riderFinder.update(dt, fares.waitingAll());
  // Armed only when nothing else already has the framing in hand: a run that has ended has the
  // closing shot, the tutorial is pointing the camera at the city itself, and a pan in flight is
  // already on its way somewhere — including this chip's own, which is what drops it on the tap.
  taxiFinder?.update(dt, traffic.taxi,
    !fares.state.gameOver && !controller.isGliding() && !tutorial?.holdsCamera());
  // Up while the seat is empty and the car is out on the road: not in the garage (`hudAway`, the same
  // beat the HUD steps off its edges on), not with a robber in the back, not once the run is over.
  taxiMarker?.update(!fares.carrying() && !getaway() && !hudAway && !fares.state.gameOver);
  // A no-op unless a package is aboard — it draws nothing while the chip is down.
  cargoChip?.render();
  // Up for a patrol chase or a getaway, and down for the arrest itself: once the cuffs are on, the
  // chase is over. `losing` is how far the patrol's own two escape counters have run (game/patrol.js),
  // which is what cools the lamp while the cop has lost sight of you.
  heatMeter?.update(heatOn(), robbery?.state.heat, robbery?.state.seen, Boolean(robbery?.state.spook));
  if (chaseSiren) {
    const chasing = patrol.state.phase === 'chase';
    // A heat chase cools it the same way, on the meter: the lamp winds down as the police lose you.
    const cooling = getaway() && robbery.state.heatChase && !robbery.state.seen;
    chaseSiren.update(!fares.state.gameOver && (chasing || getaway()), {
      losing: cooling ? 1 - robbery.state.heat : chasing && !getaway()
        ? Math.max(patrol.state.clear / ESCAPE_HOLD, patrol.state.unseen / SIGHT_HOLD) : 0,
      caught: patrol.state.phase === 'arrest' || fares.state.gameOver,
    });
  }
  // Every arrow stands in for a mark it points at, so each is painted from its own fare — see
  // game/farepointers.js. The waiting riders get one too now that the chips are gone, which is
  // what keeps an off-screen fare findable at all.
  const aboard = fares.carrying();
  const cab = traffic.taxi;
  rideChip.update(aboard, aboard && fares.colorOf(aboard), aboard && fares.looksOf(aboard),
    { yaw: cab.yaw, speed: cab.v, loco: boost.state.held && cab.v > 6, air: airborneHeight(cab), hp: cab.hp });
  // `?roboclaim=classic`: a rider a robo-taxi is after points in its cyan off-screen too, so a robot
  // heading for one of your riders shows from the edge of the frame (Tyler, 2026-11-27).
  // `farePointers` reads a THREE.Color (`getHexString`), so the cyan is one too — a palette hex
  // string here took the whole frame loop down on the first lock (Tyler's phone, 2026-11-27).
  const pointerColour = (f) => (f.robo ? ROBO_POINTER_COLOUR : f.offDuty ? f.colour : roboClaimShown && f.stage === 'waiting' && riderRace() && robotaxis?.claimOf(f)
    ? ROBO_POINTER_COLOUR : fares.colorOf(f));
  // With the cab empty, an off-duty event's nearest mark takes the drop-off's big arrow: the next
  // lunch order's pad. A stand-in shaped like a riding fare, which is all the arrows read.
  // While the robo-taxis have most of the riders, each one carrying somebody is marked off-screen as they are.
  const chased = roboHails && wavesOn() && waves.street() && !getaway() ? robotaxis.marks() : [];
  farePointers.update(roboIntroShows() ? null : aboard ?? offDutyPointer(), fares.state.gameOver || roboIntroShows() ? [] : [...fares.waitingAll(), ...chased], pointerColour, traffic.taxi);
  // The race's lock-on, under `?roboclaim=classic`: a rider a robo-taxi is after wears its cyan on
  // their disc. The first lock of a run is shown rather than just painted (`startLockBeat`): the disc stays its own colour
  // until the camera, following the robo-taxi, brings the rider into frame.
  for (const f of fares.state.fares) {
    // Every fare, not only the waiting ones: a rider snatched from a robo-taxi gets into the cab
    // with their marker still painted cyan, and it has to go back to the clock's colour there
    // (Tyler, 2026-11-27: "the pie stayed teal when it got into my cab").
    if (f.stage !== 'waiting') { f.slot.marker.setClaimed?.(false); continue; }
    const robo = riderRace() ? robotaxis?.claimOf(f) : null;
    if (robo && !lockSeen.has(f)) {
      lockSeen.add(f);
      if (lockBeatOn && !lockTaught) startLockBeat(f, robo);
    }
    const held = lockBeat?.fare === f && !lockBeat.landed;
    f.slot.marker.setClaimed?.(roboClaimShown && Boolean(robo) && !held);
  }
  // After the police update above, so the wash is aimed at where the cruiser is this frame rather
  // than trailing it by one.
  // With more than one cruiser out, the wash warns about the nearest one with its bar up.
  sirenGlow.update(nearestLitCruiser(), traffic.taxi);
  // Wall clock for the envelope, so the crash's slow-motion does not hold the frame up; the strobe
  // stays on the sim clock the cop cars' own bars run off.
  robberyGlow.update(wallDt, !!robbery?.state.alarmed && !robbery.state.spook && !fares.state.gameOver, traffic.stats.time);
  // Last thing before the frame is drawn, so the sample is the frame the player sees. Stops once a
  // run is over and no replay is coming — a bust or a timeout has nothing to show.
  if (tape && (!fares.state.gameOver || replay.armed() || simClock < tapeUntil)) tape.record(simClock, tapeImpact);
  // After the sample, so a move's own peak is on the tape by the time it is spotted.
  if (spotter) {
    spotter.update(simClock, traffic.taxi, traffic.cars, runBegun && !fares.state.gameOver
      && !traffic.taxi.staged && !traffic.taxi.crashed && !opening?.visiting() && !lotRunHolds(),
    freeDrive?.debug.push ? Math.atan2(freeDrive.debug.push.dy, freeDrive.debug.push.dx) : null,
    copsChasing());
    if (!fares.state.gameOver || shelf.pending()) shelf.update(simClock);
  }
  tapeImpact = false;
  driveDebug?.update(wallDt);
  if (titleWords && title.holding()) {
    titleWords.layout(controller.state.target, controller.viewZoom(), viewport.width(), viewport.height());
  }
  renderFrame();
  // The title reel's crossfade takes its still of the outgoing shot here, straight after the draw
  // and in the same task — the only moment the canvas can be read (game/titlereel.js).
  if (title?.holding() && !storyCam && titleReel?.snapDue()) titleReel.snapshot(renderer.domElement);
}

// The gear button sits top-right at small widths and started overlapping the streak counter
// there — most players never open it anyway, so it's opt-in now: `?debug` or `?settings` in the
// URL, either present with no value needed.
const debugParams = new URLSearchParams(window.location.search);
// `?audio` was the sound designer's own panel; it is the Audio sections of this one now, and the
// flag still opens it.
const wantsDebugPanel = debugMode;
// The panel's 🖥 / 📱 switch (game/phoneframe.js): built with the panel, and read by `placeAt` for
// the pan a phone would hear.
const phoneFrame = !shot && wantsDebugPanel ? createPhoneFrame() : null;
// Freeze-and-zoom for tuning things that are a few pixels across at play zoom — see
// game/inspect.js. `I` toggles it; the debug panel has the buttons.
const inspect = !shot && wantsDebugPanel ? createInspect({
  controller,
  canvas: renderer.domElement,
  aspect,
  // The taxi first, then every other vehicle nearest-first, so "Next car" walks outward from it.
  focusables: () => {
    const { x, z } = traffic.taxi;
    const others = traffic.cars
      .filter((car) => car !== traffic.taxi && Number.isFinite(car.x) && Number.isFinite(car.z)
        && Math.abs(car.x) < MAX_SPAN && Math.abs(car.z) < MAX_SPAN)
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    return [traffic.taxi, ...others];
  },
  // Same release the pause does on the way in: a held boost or brake would otherwise resume into a
  // pedal nobody is holding.
  onChange: (on) => { if (on) { boost.release(); releaseBrake(); releaseGas(); dropPedalGesture(); } cleanView.set('freeze', on); },
}) : null;
// The dev Play / Edit switch at the top of the screen, and Cmd/Ctrl-click material editing while
// frozen — game/matedit.js.
const matEdit = inspect ? createMatEdit({ inspect, canvas: renderer.domElement, camera: controller.camera, scene }) : null;
// `?finishes` opens on the car finishes' false-colour view (util/geo.js) — the same switch as the
// panel's "Show finishes", reachable from a screenshot URL, which has no panel.
if (debugParams.has('finishes')) setGlossGlobal('showFinishes', true);

// The Loco Mode ramp. Pushed into the panel rather than imported by it for the same reason the
// difficulty knobs are pushed into `sim/` — the sim owns these numbers, and the panel is one more
// thing allowed to move them, alongside `traffic.taxi.boost` and `setCarCount`.
//
// Hoisted out of the panel's arguments so `window.__taxi.loco` can hand out the same handle. The
// panel's sliders are bounded and this is not: `setLocoTuning` takes any finite positive number,
// so `__taxi.loco.set({ overdriveSpeed: 60 })` from the console is the way past the top of a
// slider. There is nothing to protect — a silly number makes a silly game, which is the point.
const loco = {
  get: locoTuning, set: setLocoTuning, reset: resetLocoTuning, ramp: locoRamp,
  defaults: LOCO_DEFAULTS,
  /**
   * Persist the current tuning, or forget it once it is back to shipped — so "Reset" survives a
   * reload as surely as a tweak does. Returns whether the stash now matches what is on screen,
   * which is false only when storage refused the write. See game/locostash.js.
   */
  save: () => {
    const tuning = locoTuning();
    const tweaked = Object.keys(LOCO_DEFAULTS).some((key) => tuning[key] !== LOCO_DEFAULTS[key]);
    if (!tweaked) return clearLocoTuning();
    return saveLocoTuning(tuning);
  },
};


/**
 * Restore a stashed tuning — **only under `?debug`**, and before the warmup below, so the ten sim
 * seconds it drives run on the same numbers the rest of the page will.
 *
 * The gate is the whole point rather than a precaution. Without the panel on screen nothing says
 * the game is not the game, so a stash left over from a tuning session would make an ordinary run
 * silently unlike everyone else's — and put its score on the table. Shot mode is out for the same
 * reason from the other end: a screenshot has to be of the shipped build.
 */
const stashedLoco = !shot && wantsDebugPanel ? loadLocoTuning() : null;
if (stashedLoco) loco.set(stashedLoco);

/**
 * Resolves once the city is warm and its frame loop running — what src/boot.js waits on. The warm-up
 * below is spread over frames (game/loadbar.js), so the module having evaluated no longer means that.
 */
let resolveReady;
export const ready = new Promise((resolve) => { resolveReady = resolve; });

// Every patterned mesh compiles only the uber shader's patterns it wears (`tagProcSets`,
// city/procmat.js). Here, once the city is built and before anything draws it, because three reads
// a render object's cache key once. `?matsplit=classic` skips it.
if (GPU) perfMark(`procsets ${tagProcSets(scene)}`);

if (shot) {
  document.body.classList.add('shot-mode');
  traffic.warmup(shot.warmup ?? 12);
  fares.update(0.016, traffic.taxi);          // spawn the first fare

  // Send the taxi at whichever fare the shot is about, and keep it directed there.
  // `pop: false` — the select pop is feedback for a finger, and there isn't one here. A shot that
  // staged its dispatch a frame or two before rendering would otherwise freeze a rider mid-swell.
  const send = (fare = fares.focus()) => {
    if (fare && routeTo(fare.target)) fares.markDirected(fare, { pop: false });
    return fare;
  };

  // Some shots are about the carrying state, which only exists after a pickup. Auto-play the
  // fare loop forward until it happens rather than pointing a camera at an arbitrary moment.
  if (shot.untilPickup) {
    send();
    for (let guard = 0; guard < 90 * 60 && !fares.carrying(); guard++) {
      traffic.update(1 / 60);
      for (const { type, fare } of fares.update(1 / 60, traffic.taxi)) {
        if (type !== 'pickup') continue;
        traffic.setTaxiOccupied(true);
        // Shot mode's stand-in for dispatchToDropoff — the interactive pickup path is in the frame
        // loop, which a shot never runs.
        send(fare);
        // Let the fare's diamond finish flying to the taxi, or the shot catches it mid-flight.
        for (let settle = 0; settle < 90; settle++) {
          traffic.update(1 / 60);
          fares.update(1 / 60, traffic.taxi);
        }
      }
    }
  }

  // Fill the board to the cap. Spawns are staggered by `difficulty.spawnGap`, so this is a matter
  // of running the clock — but the clock cannot simply be run, because a taxi that serves nobody
  // loses the first rider to their own deadline and the run is over before the second arrives
  // (the first attempt at this shot rendered the game-over screen). So it auto-plays the loop the
  // way `tools/soak.mjs` does: carry whoever is aboard, then the most urgent waiter.
  if (shot.untilBoardFull) {
    const want = difficulty.maxFares(0);
    let aim = null;
    for (let guard = 0; guard < 180 * 60; guard++) {
      if (fares.state.gameOver || fares.state.fares.length >= want) break;
      traffic.update(1 / 60);
      for (const { type, fare } of fares.update(1 / 60, traffic.taxi)) {
        if (type === 'pickup') { traffic.setTaxiOccupied(true); send(fare); }
        if (type === 'delivered') traffic.setTaxiOccupied(false);
      }
      const job = fares.carrying() ?? fares.waiting();
      if (job && job !== aim && !job.directed) { aim = send(job); }
    }
  }

  // Run forward until the patrol cruiser has been in town for a few seconds, so the shot shows it
  // out on patrol — in traffic, bar swinging red and blue, which is how a player meets it. It comes in
  // at the island's edge dissolving in (FADE_TIME in sim/police.js), so the first frames of a patrol
  // are exactly the ones not worth photographing — and four seconds is well past the fade.
  if (shot.untilPolice) {
    patrol.state.cooldown = 0;
    let onPatrol = 0;
    for (let guard = 0; guard < 90 * 60 && onPatrol < 4 * 60; guard++) {
      traffic.update(1 / 60);
      patrol.update(1 / 60);
      police.update(1 / 60);
      fares.update(1 / 60, traffic.taxi);
      if (patrol.state.phase === 'patrol') onPatrol += 1;
    }
    // Follow the car rather than hoping it drives through the middle of the frame.
    const pos = police.group.position;
    controller.state.target.set(pos.x, 0, pos.z);
    controller.update(aspect());
  }

  // Stage an actual crash and freeze it `wreckAt` seconds in. The real path is driven rather than
  // mocked — the taxi is parked on top of an ambient car with boost on, and `collisions.update()`
  // detonates it through the same handler a live run uses — so this framing cannot drift out of
  // step with the crash it exists to review. Only the blast and the shrinking shells are stepped
  // afterwards: traffic must stay still, or the rest of the city drives on under a frozen wreck.
  let wreckStep = null;
  if (shot.wreckAt) {
    // Offset by a couple of units along the victim's heading rather than parked exactly on it: a
    // real impact leaves the two centres about that far apart, and the pair of detonations spread
    // across both bodies is half of what the crash looks like.
    const victim = traffic.cars.find((c) => !c.isTaxi && c.state === 'drive');
    traffic.taxi.x = victim.x - Math.cos(victim.yaw) * 2;
    traffic.taxi.z = victim.z + Math.sin(victim.yaw) * 2;
    traffic.taxi.yaw = victim.yaw;
    // **One staged frame before the boost goes on**, and it is not optional. A taxi's `x`/`z` are
    // derived from its lane every frame, so writing them by hand moves the *collision test* onto
    // the victim and nothing else: the impact fires from the frame the flag goes on, `crashed`
    // takes the taxi out of the render loop on that same frame, and `taxiGroup` is therefore
    // handed to the wreck still standing wherever the warm-up left it — on seed 1234, 65 units
    // away from the fire. `staged` is the flag that says "whoever is driving this by hand owns its
    // position" and is the one state the render loop honours without a lane, so one update through
    // it is what puts the group where the crash is about to happen. Not `stageCar()`, which zeroes
    // the speed the whole blast is sized off.
    //
    // It was invisible for as long as the shells faded out inside a third of a second: the taxi's
    // vanished off-screen and the picture was one car's wreck, which is what a crash looked like.
    traffic.taxi.staged = true;
    traffic.update(1 / 60);
    traffic.taxi.staged = false;
    traffic.taxi.boost = true;
    // One hit from the end, so the staged contact is the wreck rather than a bump.
    traffic.taxi.hp = 1;
    for (let guard = 0; guard < 90 && !traffic.taxi.crashed; guard++) {
      collisions.update();
      traffic.update(1 / 60);
    }
    controller.state.target.set(endSpot?.x ?? victim.x, 0, endSpot?.z ?? victim.z);
    controller.update(aspect());
    // `&wreckAt=` overrides the shot's own beat, and `window.__wreckStep(frames)` steps the same
    // pools on and redraws — which is how tools/wreckreel.mjs films the whole crash a frame at a
    // time out of one staging, rather than restaging it once per frame.
    const wreckAt = Number(new URLSearchParams(window.location.search).get('wreckAt') ?? shot.wreckAt);
    wreckStep = (frames) => { for (let step = 0; step < frames; step++) stepWreck(); };
    wreckStep(Math.round(wreckAt * 60));
  }
  function stepWreck() {
    blast.update(1 / 60);
    wreckage.update(1 / 60);
    ejection.update(1 / 60);
    windshield.update(1 / 60);
    struckGlass.update(1 / 60);
    // The smoke collar is part of the wreck now, and it lives in the dust pool rather than in
    // blast.js — left out of this loop, `?shot=12` would freeze a crash with its smoke still
    // stacked on the impact point at zero age.
    dust.update(1 / 60);
  }

  // Stage a flight and freeze it partway across. The plane is up for about six seconds every
  // minute or so, so without this the only way to look at one is to load the game and wait —
  // the same reason the wreck has a shot. `flyoverAt` is seconds into the flight; the run seed
  // fixes the heading, so the framing is reproducible.
  if (shot.flyoverAt) {
    flyover.launch();
    for (let step = 0; step < Math.round(shot.flyoverAt * 60); step++) flyover.update(1 / 60);
    // Follow the aeroplane rather than hoping it crosses the middle of the frame — the heading and
    // the sideways offset of the flight line are both drawn from the run seed. Same reason the
    // police shot chases its cruiser, with one extra step: the camera aims at a point on the
    // *ground*, and an orthographic camera projects everything along VIEW_DIR to the same place, so
    // the ground point that shares the aeroplane's screen position is its own position slid back
    // down the view axis to y = 0. Aiming at the point under it puts it 33 units off the top of a
    // close framing.
    const p = flyover.group.position;
    const drop = p.y / VIEW_DIR.y;
    controller.state.target.set(p.x - drop * VIEW_DIR.x, 0, p.z - drop * VIEW_DIR.z);
    controller.update(aspect());
  }

  // Stage a helicopter visit and freeze it wherever it has got to. `heliAt` is seconds into the
  // approach, which is enough to reach any part of it: the run is about 25 seconds door to door
  // (8 in, 2 down, 9 on the deck, 6 away), and the seed fixes the heading, so a given number is
  // the same picture every time.
  //
  // The camera follows the machine rather than the pad, with the same correction the flyover's aim
  // needs: an orthographic camera projects everything along VIEW_DIR onto the same screen point, so
  // aiming at the point *under* something eleven storeys up puts it off the top of a close framing.
  // Slide it back down the view axis to y = 0 instead.
  if (shot.heliAt !== undefined && chopper.group) {
    chopper.visit();
    for (let step = 0; step < Math.round(shot.heliAt * 60); step++) {
      chopper.update(1 / 60);
      // Stepped *with* it rather than afterwards. The wash rides in the dust pool, and a pool that
      // is only started once the flight is over shows every puff of a two-second landing at the
      // same age — the wreck-smoke lesson, on a roof.
      dust.update(1 / 60);
    }
    const p = chopper.position();
    const drop = p.y / VIEW_DIR.y;
    controller.state.target.set(p.x - drop * VIEW_DIR.x, 0, p.z - drop * VIEW_DIR.z);
    controller.update(aspect());
  }

  // The pond, framed on the water itself. `pond-far` uses the same aim at play zoom, which is why
  // this is one flag and not two: the question the far shot asks is whether the thing you can see
  // close up is still legible in the frame the game is actually played in, and that only means
  // anything if both are pointed at the same water.
  // (At the holidays the ducks have no pond — it is the rink's.)
  const pondAt = ducks.pond ?? rink.pond;
  if (shot.atPond && pondAt) {
    controller.state.target.set(pondAt.x, 0, pondAt.z);
    controller.update(aspect());
  }

  // The basketball court, on the same terms as the pond: one flag for the close and the far frame.
  if (shot.atCourt && hoopers.court) {
    controller.state.target.set(hoopers.court.x, 0, hoopers.court.z);
    controller.update(aspect());
  }
  // And the L, framed on its focus, where the train is settled below: the corner where it turns
  // west, or over the river crossing on the straight north-south line (`?ltrainwest=classic`).
  if (shot.atLTrain && ltrain) {
    const at = ltrain.plan.focus;
    controller.state.target.set(at.x, 0, at.z);
    controller.update(aspect());
  }
  // And the skatepark, the same way.
  if (shot.atSkatepark && skaters.park) {
    controller.state.target.set(skaters.park.x, 0, skaters.park.z);
    controller.update(aspect());
  }

  // The burger joint, framed on the drive-through lane rather than on the building — which is one
  // flag for both of its framings, for exactly the reason the pond's is. The close shot asks
  // whether a burger on a pole and a car at a window read as what they are; the far one asks
  // whether any of it survives the frame the game is actually played in, and that only means
  // anything if the two are pointed at the same lane.
  if (shot.atBurger && burger) {
    controller.state.target.set(burger.site.focus.x, 0, burger.site.focus.z);
    controller.update(aspect());
  }
  // The billboard, aimed at the ground point its face sits over on screen: up in the air at y, it
  // shares a sightline with the ground y / 0.92 further up-screen in both x and z (VIEW_DIR).
  // `atBillboard` is the index of the board, 1-based: the robo-taxi ad, then the movie.
  if (billboards[(shot.atBillboard ?? 0) - 1]) {
    const { focus } = billboards[shot.atBillboard - 1].site;
    controller.state.target.set(focus.x - focus.y / 0.92, 0, focus.z - focus.y / 0.92);
    controller.update(aspect());
  }
  // The donut shop: half way between the cruiser on the kerb and the ground point the donut sits
  // over on screen (its height back along VIEW_DIR, as the billboard's above), so both are in frame.
  if (shot.atDonut && donut) {
    const { centre } = donut;
    const { car } = donut.site;
    controller.state.target.set((car.x + centre.x - centre.y / 0.92) / 2, 0, (car.z + centre.z - centre.y / 0.92) / 2);
    controller.update(aspect());
  }
  // The crane, aimed the way the billboard is: at the ground point its middle sits over on screen.
  if (shot.atCrane && crane) {
    const { focus } = crane.site;
    controller.state.target.set(focus.x - focus.y / 0.92, 0, focus.z - focus.y / 0.92);
    controller.update(aspect());
  }
  // The pigeon roof, the same way.
  if (shot.atPigeons && pigeons) {
    const { focus } = city.loft;
    controller.state.target.set(focus.x - focus.y / 0.92, 0, focus.z - focus.y / 0.92);
    controller.update(aspect());
  }
  // The roadside business, framed on its lot; and its tube man, close enough to see his face.
  if (shot.atCarWash && roadside) {
    controller.state.target.set(roadside.site.focus.x, 0, roadside.site.focus.z);
    controller.update(aspect());
  }
  if (shot.atTubeMan && tubeMan.at) {
    controller.state.target.set(tubeMan.at.x, 0, tubeMan.at.z);
    controller.update(aspect());
  }

  // And the depot, on the same two framings. `site.focus` is the middle of the door opening, which
  // is a couple of units below the middle of the building — but an orthographic camera aimed at a
  // point in the air is aimed at the wrong point on the ground (see the birds), so the target is
  // taken flat off the ground the way every other `at*` shot here takes it.
  if (shot.atGraveyard && graveyard) {
    controller.state.target.set(graveyard.site.focus.x, 0, graveyard.site.focus.z);
    controller.update(aspect());
  }

  // A manhole cover, the first one planned: close, does it read as iron; at play zoom, is it a
  // detail you notice or noise on the road.
  if (shot.atManhole && manholes) {
    // `atManhole: 'steam'` is the first one venting instead.
    const spots = manholes.userData.spots;
    const at = (shot.atManhole === 'steam' && spots.find((s) => s.steam)) || spots[0];
    controller.state.target.set(at.x, 0, at.z);
    controller.update(aspect());
  }

  // The one paved junction: which one it is lives in the paint uniforms, as (i, j).
  if (shot.atPlaza) {
    const at = PAINT_UNIFORMS.uJunctionAt.value;
    if (at.x >= 0) {
      controller.state.target.set(nodeX(at.x, at.y), 0, nodeZ(at.x, at.y));
      controller.update(aspect());
    }
  }

  // A post box or the hot dog cart (game/streetprops.js), standing or — with `streetPropSmash` —
  // that many seconds after a taxi swiped it. The swipe is staged by hand with a stand-in taxi
  // heading up the prop's lane at the Loco cruise, since nothing in a still frame drives there.
  if (shot.atStreetProp) {
    const prop = streetProps.props.find((p) => p.kind === shot.atStreetProp);
    if (prop) {
      if (shot.streetPropSmash) {
        streetProps.smash(prop, { yaw: -Math.PI / 2, v: SPEED * 1.6, x: prop.x, z: prop.z });
        streetProps.settle(shot.streetPropSmash);
        for (let t = 0; t < shot.streetPropSmash; t += 1 / 60) dust.update(1 / 60);
      }
      controller.state.target.set(prop.x, 0, prop.z);
      controller.update(aspect());
    }
  }

  // A pile of bags (game/garbage.js) — and with `garbageAt`, the truck parked at it that many
  // seconds into taking it. The pile nearest the city's middle, so the framing does not depend on
  // which piles this seed drew at the coast.
  if (shot.atTrashPile && garbage.piles.length) {
    const pile = garbage.piles.reduce((a, b) => (Math.hypot(b.x, b.z) < Math.hypot(a.x, a.z) ? b : a));
    if (shot.garbageAt != null) garbage.stage(pile, shot.garbageAt, () => traffic.update(1 / 60));
    controller.state.target.set(pile.x, 0, pile.z);
    controller.update(aspect());
  }

  if (shot.atCourtyard && city.court) {
    const { yard } = city.court;
    controller.state.target.set((yard.x0 + yard.x1) / 2, 0, (yard.z0 + yard.z1) / 2);
    controller.update(aspect());
  }

  if (shot.atDepot && garage) {
    controller.state.target.set(garage.site.focus.x, 0, garage.site.focus.z);
    controller.update(aspect());
  }

  // Stage a take-off and freeze it partway up. Same argument as the flyover and the wreck: the
  // flock is on the grass for most of a run and the departure is over in a couple of seconds, so
  // without this the only way to look at one is to load the game and drive at a park. `birdsAt` is
  // seconds into the climb. The camera is aimed at the park rather than at the birds because which
  // park they picked comes from the run seed and moves between shots — and because an orthographic
  // camera aimed at a point in the air is aimed at the wrong point on the ground.
  //
  // Both flocks go up, and the framing follows the first: the second is a park or more away and a
  // zoom that held them both would put each of them back to a handful of pixels, which is the thing
  // this shot exists to look at closely.
  if (shot.birdsAt !== undefined) {
    for (const flock of flocks) flock.takeOff();
    for (let step = 0; step < Math.round(shot.birdsAt * 60); step++) {
      for (const flock of flocks) flock.update(1 / 60);
    }
    // Null only in the stub a parkless city gets, which no seed the generator has actually
    // produced — the shot then keeps whatever framing it was given.
    const home = flocks[0].state.area;
    if (home) {
      controller.state.target.set((home.x0 + home.x1) / 2, 0, (home.z0 + home.z1) / 2);
      controller.update(aspect());
    }
  }

  // Run the drawbridge's own cycle forward and freeze it, aimed at the span. Like the wreck and
  // the flyover, the lift has no steady state — it is up for a dozen seconds once or twice a
  // session — so the only way to look at it is to stage it. The cycle is the *real* one, stepped
  // rather than posed, so a screenshot cannot drift out of step with what the player gets.
  //
  // The boats are placed by `settle()` above and then stepped along with it, which is what puts the
  // tug at the span rather than wherever a minute and a half of waiting would have left it.
  if (shot.drawbridgeAt !== undefined && drawbridge) {
    // The boats are placed **before** the cycle is stepped, not after. `settle()` further down runs
    // for every other shot and would have put the tug down at the end of a cycle it had taken no
    // part in — parked short of a bridge that opened for nobody, which is the picture this framing
    // exists to not be.
    boats?.settle(shot.onBarge === 'crates' ? { load: 'crates' } : undefined);
    drawbridge.request();
    for (let step = 0; step < Math.round(shot.drawbridgeAt * 60); step++) {
      boats?.update(1 / 60);
      drawbridge.update(1 / 60, traffic.cars);
      // **The traffic has to run too, and this is not optional staging.** `clearing` holds until
      // the deck is empty, and a car left standing on it by the warm-up never drives off unless the
      // sim is stepped — so a shot that ticked only the bridge photographed a span with its
      // lamps flashing and its leaf still flat, every time, which is a real state and not the one
      // being framed.
      traffic.update(1 / 60);
    }
    const barge = shot.onBarge ? boats?.boats.find((b) => b.kind === 'barge') : null;
    if (barge) controller.state.target.set(barge.x, 0, barge.z);
    else controller.state.target.set(drawbridge.span.cx, 0, (drawbridge.span.z0 + drawbridge.span.z1) / 2);
    controller.update(aspect());
  }

  // Stage a construction zone and let it finish rising out of the road. Placed through the same
  // `place()` a live run calls, so the framing cannot drift out of step with what the player gets
  // — and the camera is aimed at whichever street it picked, since that is drawn from the run seed
  // and moves between shots.
  if (shot.roadworkAt !== undefined) {
    roadwork.place(traffic.taxi, traffic.cars, fares.occupiedSpots());
    for (let step = 0; step < Math.round(shot.roadworkAt * 60); step++) {
      roadwork.update(1 / 60, traffic.taxi, traffic.cars, []);
    }
    const cones = roadwork.cones;
    if (cones.length) {
      const mid = cones[Math.floor(cones.length / 2)];
      controller.state.target.set(mid.x, 0, mid.z);
      controller.update(aspect());
    }
  }

  // Drive the taxi into a barricade and freeze it mid-arc. The real path is driven rather than
  // mocked — the car is put on the closed lane a unit short of the trestle and the sim is stepped
  // — so this framing cannot drift out of step with what the player gets. The zone is let finish
  // rising first: a barricade half out of the road is a different picture.
  if (shot.smashAt) {
    const net = cityNetwork();
    while (roadwork.state.phase !== 'live') {
      roadwork.update(1 / 60, traffic.taxi, traffic.cars, []);
    }
    const lane = net.laneById.get(roadwork.closedLaneIds[0]);
    const landing = net.nodeById.get(lane.to);
    // placeCar takes the junction the car is *heading for*, so this lands it on the closed lane.
    placeCar(traffic.taxi, net.dirOfLane(lane), landing.gi, landing.gj, lane.length - 1);
    traffic.taxi.boost = true;
    traffic.taxi.v = 18;
    for (let guard = 0; guard < 240 && !roadwork.barriers.some((b) => b.hit); guard++) {
      traffic.update(1 / 60);
      roadwork.update(1 / 60, traffic.taxi, traffic.cars, []);
    }
    for (let step = 0; step < Math.round(shot.smashAt * 60); step++) {
      traffic.update(1 / 60);
      roadwork.update(1 / 60, traffic.taxi, traffic.cars, []);
      dust.update(1 / 60);
    }
    controller.state.target.set(traffic.taxi.x, 0, traffic.taxi.z);
    controller.update(aspect());
  }

  // Frame the drop-off of the fare aboard, on the kerb corner the pin actually stands on rather
  // than the junction centre — same reason as the rider below, the corner building is in the way.
  const aboard = fares.carrying();
  if (shot.atDropoff && aboard) {
    const c = cornerFor(aboard.target.i, aboard.target.j);
    controller.state.target.set(c.x, 0, c.z);
    controller.update(aspect());
  }

  // The package courier. Its board is gated on a delivered fare and a spawn gap, neither of which a
  // still frame has time for, so the gate is opened by hand: `delivered` is faked past
  // `PARCEL_MIN_DELIVERED` and the stagger is reset, then one tick puts a box on a corner.
  //
  // Only reachable with `?parcels=1`, which is also what turns the layer on in shot mode at all.
  if (shot.untilParcel && parcels) {
    // Which load to photograph, when the shot asks for a particular one. Which kind a package is
    // carrying is a coin flip inside the run seed, so a framing of the food order that waited for the
    // draw to answer would be a framing that moves the day anything upstream of it changes.
    if (shot.cargoKind) parcels.forceKind(shot.cargoKind);
    parcels.state.nextSpawnAt = -Infinity;
    parcels.update(1 / 60, traffic.taxi, { fareSpots: fares.occupiedSpots(), delivered: 9 });
    // A few frames of sim time so the box is mid-spin rather than dead square to the camera, which
    // reads as a crate rather than as something waiting to be collected.
    for (let settle = 0; settle < 24; settle++) {
      parcels.update(1 / 60, traffic.taxi, { fareSpots: fares.occupiedSpots(), delivered: 9 });
    }
    const box = parcels.state.parcels[0];
    if (box) {
      // The kerb corner, not the junction centre — at close zoom the corner building stands squarely
      // between the camera and anything on the pavement. Same reason `atPassenger` does it.
      //
      // There were two more courier framings here, and both went with the deck parcel: `parcel-aboard`
      // photographed the box riding on the car, and `parcel-flight` froze the crossing `flightAt` of
      // the way along. A collected box goes to the HUD now, and shot mode hides the HUD — so what
      // those two framed no longer exists in a still. The flight is checked in `tools/smoke.mjs`, on a
      // page, which is the only place a DOM animation can be checked at all.
      const c = cornerFor(box.pickup.i, box.pickup.j);
      controller.state.target.set(c.x, 0, c.z);
      controller.update(aspect());
    }
  }

  // Frame the waiting rider rather than the middle of the map.
  const framed = fares.focus();
  if (shot.atPassenger && framed) {
    // Aim at the kerb the rider is standing on, not the middle of the junction — at close zoom
    // the corner building sits squarely between the camera and the figure otherwise.
    const c = kerbFor(framed);
    controller.state.target.set(c.x, 0, c.z);
    controller.update(aspect());
  }


  // Not at a fare: at the opposite corner of the map, which is the only way to get a route
  // long enough to judge the band that draws it.
  if (shot.routeFar) {
    routeTo({
      i: traffic.taxi.i > GRID_I / 2 ? 0 : GRID_I,
      j: traffic.taxi.j > GRID_J / 2 ? 0 : GRID_J,
    });
    // Framed on the taxi rather than the middle of the map: the head of the band — the gap in
    // front of the bumper and the fade after it — is the part that needs looking at, and where
    // the taxi starts moves with the run seed.
    controller.state.target.set(traffic.taxi.x, 0, traffic.taxi.z);
    controller.update(aspect());
  }

  if (shot.route) send();
  // A finger on the band. The grab eases in over GRAB_RISE, so the settling dt below has to cover
  // it — it does, being the same 999 that settles the rollout sweep.
  if (shot.grabAt != null && traffic.taxi.pendingTarget) {
    const at = pointAlongPath(routePath(traffic.taxi, traffic.taxi.route), shot.grabAt);
    routeLine.setGrab(true, at.along);
    pathDrag.stage(at.x, at.z);
    pathDrag.update(999);
    // Aimed at the grab rather than at the taxi the way `routeFar` leaves it. The whole subject is
    // a bloom 11 units across on a route that runs to the far corner of the map — the first cut of
    // this shot framed the car and put the flourish off the bottom of the frame entirely.
    controller.state.target.set(at.x, 0, at.z);
    controller.update(aspect());
  }
  if (selected && traffic.taxi.pendingTarget) {
    paintRouteBand();
    // A shot reviews the band's steady state, not the moment it was picked — a shot mode frame is
    // never followed by another, so with a real dt the rollout sweep would freeze here mid-animation
    // and every route shot would show a truncated band. A dt this large settles even the longest
    // route's sweep well before this single frame renders.
    routeLine.update(traffic.taxi, traffic.taxi.route, 999);
  }
  // Same argument as the band's 999 above, for the discs and pads: a shot frame is never followed by
  // another, and a disc that grows out of its own centre is a function of sim time. A shot ticks the
  // fare loop once, so the grow never got past its first frame — and every rider's kerb disc went
  // missing from every screenshot the day that animation landed. This lands them all instead.
  // The lot is filled by hand, for the reason the helicopter and the flock are staged: a shot
  // ticks the world once, and a drive-through left to fill itself is one photographed empty. The
  // sim frame after it is not optional — `settle` writes each car's position, and the *instanced*
  // matrix those cars are drawn from is composed inside `traffic.update`, so without it three
  // cars are standing in a lot that nothing has been told about.
  if (driveThru || gasLot) {
    driveThru?.settle();
    gasLot?.settle();
    traffic.update(1 / 60);
  }
  fares.settleMarkers();
  parcels?.settleMarkers();
  traffic.settleTaxiSign();
  // The river's own two, for the drive-through's reason: a shot ticks the world once, so a boat
  // that has not been spawned yet never will be and every screenshot of the river is of an empty
  // one. `settle` places one of each beside the lifting span instead of waiting a minute for a tug.
  boats?.settle();
  harborShips?.settle();
  drawbridge?.settle();
  // A train mid-crossing over the frame's own target, and the deck already faded over the board.
  // `&introAt=1.9` instead freezes the L's own intro that many seconds in, from the frame's target,
  // with no train on it yet — for looking at the intro a frame at a time.
  const introAt = Number(new URLSearchParams(window.location.search).get('introAt') ?? NaN);
  const freezeIntro = Boolean(ltrain?.intro) && Number.isFinite(introAt);
  if (ltrain) {
    if (!freezeIntro) ltrain.settle(controller.state.target);
    ltrain.setFadePoints(ltrainFadePoints());
    ltrain.setBeams(Math.max(runningLightsAt(ltrain.plan.world(ltrain.state.x).x, ltrain.plan.world(ltrain.state.x).z),
      1 - THREE.MathUtils.smoothstep(sun.intensity, 0.3, 2.6)));
    sparks.update(0.12);
  }
  // The city's own entrance is an animation that opens at zero too — unsettled, every screenshot
  // is an empty street grid.
  cityEntry.settle();
  if (freezeIntro) {
    ltrain.intro.start(controller.state.target, cityEntry.tuning());
    ltrain.intro.update(introAt);
  } else {
    ltrain?.intro?.settle();
  }
  // Shot mode never stages the taxi, so there is no vignette to land — but the garage still has to
  // be in the state a run is actually played in, which is shut, the car long gone and the door
  // come down behind it.
  garage?.setDoor(0);
  // The road paint bake decodes off the main thread; a still taken before it lands has no paint.
  await roadPaintReady;
  renderFrame();
  if (wreckStep) window.__wreckStep = (frames = 1) => { wreckStep(frames); renderFrame(); };
  // A still cannot say whether steam billows, and shot mode never draws a second frame: this steps
  // the plumes on and redraws, for filming them (shots `steam` and `steam-far`).
  window.__steamStep = (dt = 1 / 30) => { manholeSteam.update(dt, null); burgerSmoke?.update(dt); renderFrame(); };
  // The skater the same way, for filming a trick or a push (shots `skatepark` and `skatepark-far`).
  // The spark pool steps with it, or a grind's sparks hang frozen where they were thrown.
  window.__skateStep = (dt = 1 / 30) => { skaters.update(dt); sparks.update(dt); renderFrame(); };
  // The crane the same way, for filming the slew and the beam's swing (shots `crane` and `crane-far`).
  window.__craneStep = (dt = 1 / 30) => { crane?.update(dt); renderFrame(); };
  // And the pigeon roof (shots `pigeons` and `pigeons-far`; `__taxi.pigeons.launch()` starts a flight).
  window.__pigeonStep = (dt = 1 / 30) => { pigeons?.update(dt); renderFrame(); };
  // The gas station's pylon the same way, for filming its lean (`roadside.kickSign` first; shot `carwash`).
  window.__signStep = (dt = 1 / 30) => { roadside?.update(dt); renderFrame(); };
  const shotDone = () => {
    document.body.dataset.shotReady = 'true';
    resolveReady();
  };
  // **Under WebGPU the render above is only a primer, and the shot is the one a frame later.** The
  // first time three draws the sun's shadow map it comes out unusable: 125 casters, 116k triangles,
  // the right camera and the right target, and not one shadow on the ground — not in that frame,
  // and not in a later one that samples the same map without redrawing it. A second draw on a later
  // frame is fine. A live run never shows it because the warm-up draws a dozen frames before the
  // first one anyone sees; a shot draws exactly one, so every WebGPU screenshot came out
  // pixel-identical to `&shadows=off` (measured on `?shot=2`, cloud SwiftShader and a Mac GPU alike).
  //
  // It has to be a *frame* later, not just a second `renderFrame()`: three redraws a shadow map at
  // most once per frame id (ShadowNode.updateBefore), so a second render in the same task samples
  // the same empty map. The frame id moves on three's own animation loop, i.e. on rAF. WebGL draws
  // its shadow map correctly first time, so it keeps its single render.
  if (GPU) {
    let done = false;
    const second = () => { if (done) return; done = true; renderFrame(); shotDone(); };
    requestAnimationFrame(() => requestAnimationFrame(second));
    // A background tab runs no frames: don't hold the shot until somebody looks at it. The frame id
    // only moves on rAF, so this fallback would still draw shadowless — it exists to not hang.
    setTimeout(second, 2000);
  } else {
    shotDone();
  }
} else {
  traffic.warmup(10);
  // The opening vignette, and it is built here rather than up with everything else for one
  // reason: constructing it parks the taxi inside the garage, and the warm-up above would have
  // driven it back out. See game/opening.js.
  if (garage) stageOpening();
  // Re-aim the entrance wave at the taxi *after* the warmup: it was created with the spawn
  // point, and ten sim-seconds of warmup drive the taxi a couple of blocks from there — so the
  // wave was visibly emanating from a spot the player's car had already left. Costs nothing:
  // the entrance clock hasn't taken its first tick yet. With a garage in the city the taxi is
  // already parked inside it by now, so the city builds itself outward from the depot — which is
  // exactly where the camera is about to go.
  cityEntry.replay(traffic.taxi);
  replayLTrainIntro(traffic.taxi);
  // Every program the city needs, linked here rather than on the frame that first draws it.
  //
  // Three compiles a material's shader lazily, at its first draw, and half this game's meshes are
  // pooled effects sitting in the scene with `visible = false` — a blast, a wreck, a rider's
  // crystal, a roadworks zone. Each of those linked its program on the frame it first appeared,
  // which is to say on the frame something interesting was happening. `compile()` walks the scene
  // with `traverse`, not `traverseVisible`, so the hidden ones are covered too: measured at
  // `tools/links.mjs`, it moves six program links out of the run and into the boot, where they are
  // behind the wipe and the vignette and nobody is being made to wait for them mid-corner.
  // WebGPU: `compile()` is async there and a draw that meets a pipeline still being built throws.
  // The warm-up below draws everything once anyway, which builds each pipeline in line.
  perfMark('compile:start');
  if (!GPU) renderer.compile(scene, camera);
  perfMark('compile:end');
  // ...and drawn once, because linking is not the whole of a first sight on iOS: Metal builds its
  // pipelines and three uploads the buffers on the first *draw*, per pass. Left to the run, that
  // was a first play that hitched every time the camera reached somewhere new and a second play
  // that didn't (see game/warmup.js). `?warmup=classic` skips it. The second draw is so the frame
  // left in the canvas is the real one, not the city with every pool showing.
  //
  // Spread over frames by default, so the load bar can show it for what it is: on a phone's first
  // launch after an update this is most of the wait (game/loadbar.js). The links `compile()` just
  // queued are waited out first, a frame at a time, rather than left to block the first draw. The canvas is see-through
  // meanwhile — each slice's frame is the city with that slice's pools all showing, and without the
  // startup screen over it (Play again) that would be presented. `?loader=classic` is the one frame.
  const warming = new URLSearchParams(window.location.search).get('warmup') !== 'classic';
  // Each warm-up frame also draws the wet road's mirror, which a dry frame skips: nothing else
  // draws into its target, so its pipelines are otherwise built on the first wet frame of the run
  // (`warmMirror` in game/rain.js). `?mirrorwarm=classic` leaves it out, for the A/B.
  const mirrorWarm = new URLSearchParams(window.location.search).get('mirrorwarm') !== 'classic';
  const warmDraw = () => (mirrorWarm ? rain.warmMirror(() => renderFrame()) : renderFrame());
  if (warming && !LOADER) {
    warmFirstDraws(scene, warmDraw, [scene], { renderer });
    renderFrame();
    startRun();
  } else if (warming) {
    const canvas = renderer.domElement;
    canvas.style.opacity = '0';
    // Two frames, not one: a rAF callback runs *before* its frame paints, so a step announced and
    // then drawn on the next callback would block before the announcement was ever presented.
    const yieldFrame = () => new Promise((resolve) => {
      // On a phone a hidden load draws nothing at all: the OS would drop it (game/loadguard.js).
      if (loadGuard.hold()) { loadGuard.untilVisible().then(resolve); return; }
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      // A background tab on a desktop runs no frames but still draws; don't hold its load until it
      // is looked at.
      setTimeout(resolve, 100);
    });
    awaitPrograms(renderer, { onProgress: compileProgress, yieldFrame })
      .then(() => warmFirstDrawsInSteps(scene, warmDraw, { onStep: warmStep, yieldFrame, renderer }))
      .catch((error) => console.error('[taxi] warm-up', error))
      .finally(() => {
        // The garage's room is over the city where no slice above can see it (game/garageroom.js).
        if (garageShop.camera) garageShop.warm(renderFrame);
        renderFrame();
        canvas.style.opacity = '';
        startRun();
      });
  } else {
    startRun();
  }
}

/**
 * The opening vignette, built — which parks the taxi inside the garage — and its tap-to-skip armed.
 * At boot, and again by `rerun` for every Play again on the same page.
 */
function stageOpening() {
  opening = createOpening({
    site: garage.site,
    setDoor: garage.setDoor,
    taxi: traffic.taxi,
    taxiGroup: traffic.taxiGroup,
    cars: traffic.cars,
    controller,
    aspect,
    playZoom: PLAY_ZOOM,
    // Where the camera is left. The same decision the priority list makes every other frame:
    // the whole city on a desktop, the car on a phone — where the opening follow-cam is about
    // to pick the framing up. Read per frame, because the taxi is moving while it is read.
    restFraming: () => (isNarrow()
      ? { x: traffic.taxi.x, z: traffic.taxi.z }
      : { x: 0, z: 0 }),
    // The city's own entrance goes first. Both are held behind the Home Screen tip on iOS in a
    // tab, which parks the whole run until it is dismissed.
    isBlocked: () => parked() || cityEntry.running(),
    // Off the kerb. The same pool and the same call the boost trail uses, at about half a
    // barricade's power — two wheels coming off a 0.35-unit lip, not a car landing off a ramp.
    // ...and the day's name goes up as it lands on the road (`announceDay`).
    onDrop: () => {
      dust.burst(traffic.taxi.x, traffic.taxi.z, traffic.taxi.yaw, 7, 0.5);
      if (opening?.running()) announceDay();
    },
    // The nose out into daylight: the fender catches the sun. See game/glint.js.
    onClear: () => glint?.fire(),
    // What a repair visit shows while the door is down to its gap. See game/repairfx.js.
    workshop: repairFx,
    // The car stays in its doorway until the dash radio's first song has played crushed for a
    // few seconds (`DASH.music` in game/sfx.js), so the open lands on music, not the announcer.
    holdReveal: () => Boolean(sfx?.state.dashRadio) && sfx.dashMusicSeconds() < DASH.music,
  });
  // `?vignette=off`, the same escape hatch `?tutorial=off` is: the opening is seven seconds
  // long and nobody iterating on the fare loop wants it on every reload. The module is
  // still constructed and then *landed* rather than not built at all, so the skip goes through
  // the same handover the real sequence does — a skip that reached the game by a different route
  // would be a second opening to keep working.
  if (!wantsVignette) opening.settle();

  // **Tap anywhere to skip it.** No button and no "skip" label: the vignette is seven seconds at
  // the top of a run the player has already chosen to start, so the affordance costs more screen
  // than the thing it escapes — and a tap is what every other beat of the opening already answers
  // to (the tutorial's bubbles, the Home Screen screen, the run-end tally).
  //
  // Three things it is careful about:
  //   - **Only while the vignette owns the camera.** `holdsCamera()` is false in `wait`, which is
  //     the city's own entrance still building itself: a tap there belongs to the city rising, and
  //     skipping a sequence that has not started reads as the tap having broken something.
  //   - **Only a tap on the city.** The ⏸ is live through all of this (it is not part of the HUD's
  //     entrance), and a `window` listener would otherwise skip the opening *and* pause the game
  //     on the same press. Every other pointer target on the page is a control with its own job.
  //   - **`pointerdown`, not `click`.** A skip has to land on the press or it reads as laggy on
  //     the one gesture whose whole promise is getting out of a wait. Nothing here is tappable
  //     while the vignette runs — the board is held empty, the HUD has not arrived and there is no
  //     route band — so there is no gesture for this one to steal.
  const skipVignette = (event) => {
    if (!opening?.running()) {
      window.removeEventListener('pointerdown', skipVignette);
      return;
    }
    if (!opening.holdsCamera() || event.target !== renderer.domElement) return;
    // Behind the black, always: `opening.skip()` throws the camera across the map, and doing that
    // in plain sight is a worse thing to watch than the vignette was. See game/wipe.js.
    if (wipe) wipe.cut(() => opening.skip()); else opening.skip();
    window.removeEventListener('pointerdown', skipVignette);
  };
  if (wantsVignette) window.addEventListener('pointerdown', skipVignette);
}

function startRun() {
  perfMark('warmup:end');
  warmedUp = true;
  // Past here a switch to another app is just a pause (game/loadguard.js).
  loadGuard.loaded();
  pinWarmedNodes();
  // Everything standing has been built and drawn: the static shadow map's set closes here.
  splitShadow?.settle();
  const benchHooks = {
    renderer,
    ready: () => Boolean(traffic.taxi) && !traffic.taxi.staged,
    // The taxi on a job the whole time, so each row measures the frame a player sees rather than an
    // idle city: the rider aboard to their drop-off, otherwise the most urgent rider on the kerb.
    drive: () => {
      if (fares.state.gameOver || traffic.taxi.pendingTarget) return;
      const riding = fares.carrying();
      if (riding) dispatchToDropoff(riding);
      else dispatchToRider(fares.state.fares.find((f) => f.stage === 'waiting'));
    },
    ended: () => fares.state.gameOver,
    gpu: GPU ? 'webgpu' : describeGpu(renderer.getContext()).renderer,
  };
  // `?bench` or `?soak` — at most one; see game/bench.js and game/soak.js.
  bench = createBench(benchHooks) ?? createSoak(benchHooks);
  perfBot = createPerfBot({
    traffic, fares, boost, robbery, patrols, pause, robberLine,
    ready: benchHooks.ready,
    drive: benchHooks.drive,
    routeTo,
    holdLoco: holdLocoMode,
    releaseLoco: () => boost.release(),
    holdBrake,
    releaseBrake,
    dispatchToRider,
    wreck: () => window.__taxi.wreck(),
    save: (reason) => perf.save(reason),
  });
  frame(performance.now());
  // When the run could start, for timing a load from the console: performance.getEntriesByName(...).
  performance.mark('taxi:ready');
  resolveReady();
  if (garageShop.camera && new URLSearchParams(window.location.search).has('shop')) shopBench();
}

// The ⚙️ panel's draw-call census and group tint (game/drawcalls.js). Also on `window.__taxi` for the
// headless tools; inert until something asks it to count.
//
// `timeFrame` is what the cost heatmap times a frame with: one redraw of the held frame, closed by
// waiting for the GPU to finish it. Under `?gputime` it reads the timestamp queries' span instead,
// which leaves the CPU's share out entirely; without, the wall time includes the encode, which is
// the same in both halves of each comparison and so drops out of the difference.
const drawCallPixel = new Uint8Array(4);
async function timeDrawCallFrame() {
  if (GPU_TIME) {
    spanTimestamps();
    renderFrame();
    await renderer.backend.device.queue.onSubmittedWorkDone();
    const r = await renderer.resolveTimestampsAsync('render');
    return typeof r === 'number' ? r : r?.span ?? 0;
  }
  const t0 = performance.now();
  renderFrame();
  if (GPU) await renderer.backend.device.queue.onSubmittedWorkDone();
  else {
    const gl = renderer.getContext();
    renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, drawCallPixel);
  }
  return performance.now() - t0;
}
timeDrawCallFrame.label = GPU_TIME ? 'GPU timestamps' : GPU ? 'wall, to onSubmittedWorkDone' : 'wall, to readPixels';
const drawCalls = wantsDebugPanel ? createDrawCallInspector({
  renderer, scene, camera, canvas: renderer.domElement, timeFrame: timeDrawCallFrame,
}) : null;
if (drawCalls) holdFrames = drawCalls.holding;

if (!shot && wantsDebugPanel) {
  debugPanel = createDebugPanel({
    citySeed: seed,
    phoneFrame,
    sun,
    shadows: splitShadow,
    hemi,
    sky,
    fog,
    daylight,
    carCount: getCarCount(),
    fares: { getSeconds: getFareSeconds, setSeconds: setFareSeconds, isPinned: isFareClockPinned },
    routeLine,
    ao,
    bloom,
    crt,
    scores: { load: shiftScores.load, clear: shiftScores.clear },
    clouds,
    inspect,
    // The entrance levers. The panel's replay re-aims the wave at wherever the taxi is *now* —
    // the point of replaying from the panel is judging the opening, and the opening's wave starts
    // at the player's car.
    cityEntry: {
      tuning: cityEntry.tuning,
      tune: cityEntry.tune,
      replay: () => { cityEntry.replay(traffic.taxi); replayLTrainIntro(traffic.taxi); },
    },
    loco,
    /** True when the sliders opened on a tuning restored from a previous session. */
    locoRestored: Boolean(stashedLoco),
    sfx,
    soundTriggers,
    soundHolds,
    soundPlace,
    wreck: { styles: Object.keys(WRECK_STYLES), current: blast.styleName(), set: blast.setStyle },
    roadBrush,
    drawCalls,
    overdraw,
    camera,
  });
  // The Save button, top right: every tuned value written back into its default in the source,
  // through the dev server (game/tunesave.js, tools/tune-save.mjs). Not in a production build,
  // which has no server to write with. After the panel, so its boot snapshots see the panel's own
  // first writes (it dispatches its sliders once on construction).
  if (import.meta.env.DEV && inspect) {
    createTuneSave({
      // Handles for the river's bend and the curved street (game/mapshape.js).
      mapShape: createMapShape({
        inspect, controller, canvas: renderer.domElement, aspect, seed,
        ready: () => !document.documentElement.classList.contains('booting') && !cityEntry.running?.(),
        // ...and the things to smash (game/propplace.js).
        smash: {
          placed: placedProps, onRoad: propOnRoad, blocked: propBlocked, seen: (x, z) => sightlineClear(x, 0.7, z),
          sets: { hydrant: hydrants, fence: fences, street: streetProps },
        },
        // ...and what stops the taxi (game/collisionview.js).
        solid: freeDrive && {
          collider: freeDrive.collider, bodyR: () => freeDrive.tune.bodyR, gate: freeDrive.gate,
          breakables: graveyard?.wall ?? null, capsules: freeDrive.inputs.capsules, columns: freeDrive.inputs.nudgePosts,
          taxi: traffic.taxi, sets: { hydrant: hydrants, fence: fences, street: streetProps },
        },
      }),
      inspect, matEdit, citySeed: seed,
      crt, bloom, loco, daylight, sun, hemi, shadows: splitShadow, ao, gpu: Boolean(GPU),
      routeLine, routeBlendLocked: Boolean(blendParam || snow), blast, clouds, cityEntry,
      freeDrive, driveTune, freeUrlKeys, quarterView, stickDead, stickDeadDefault: STICK_DEAD_DEFAULT, sfx,
    });
  }
}

window.__taxi = {
  /** Hold one ink look over the Settings row's, for a still: `ink('quiet')`, `ink(null)` to let go. */
  ink: (id) => { inkPinned = id; },
  inkScene,
  scene,
  /** The rider magnet (game/magnet.js). */
  magnet,
  /** The ejector seat (game/ejector.js). */
  ejector,
  /** The rocket engine (game/jet.js). */
  jet,
  /** The roof goose (game/goose.js). */
  goose,
  /** The oil slick (game/oilslick.js). */
  oil,
  /** The boxing glove (game/streetparts.js): `pose(1)` holds it out for a still, `onPunch` for a test. */
  glove,
  /** The getaway's orb, or null (game/spook.js): `put({ x, z })` places it. */
  spook,
  /** The pile of notes by the counter (game/cashstack.js); `pay` moves the total the way a fare does. */
  cashStack: cashStack ? {
    state: cashStack.state,
    sway: cashStack.sway,
    pay: (n) => {
      if (n < 0) fares.charge(-n); else fares.credit(n);
      popEarning(n);
    },
  } : null,
  /** What this break offers, for the tools — see game/breakevents.js. */
  breakEvents,
  /** Arcade survival's waves and tuner (game/waves.js); `on()` says whether this run plays them. */
  waves: { state: waves.state, heat: () => waves.heat(Math.max(0, traffic.taxi.hp / TAXI_HP)), on: wavesOn },
  /** Where this city's graffiti went (city/graffiti.js): one site per piece, empty on `?graffiti=classic`. */
  graffiti: graffiti?.userData.sites ?? [],
  /**
   * The graveyard's breakable wall (city/graveyard.js `WALL_SMASH`): its lengths, which are
   * `alive`, the headstones and the statue (`markers`, each `down` once knocked over), and `site`
   * for where the lot is — for the tools and for filming a smash.
   */
  graveWall: graveWall ? {
    site: graveyard.site, chunks: graveWall.chunks, markers: graveMarkers?.list ?? [], rubble: () => wallRubble.live().length,
  } : null,
  /** The wooden fences (game/fencesmash.js): `runs`, each with its two ends, its `pieces` and whether it has been `hit`. */
  fences,
  /** The street furniture (game/streetprops.js): `props`, and `smash(prop, taxi)` by hand. */
  streetProps,
  /** The fire hydrants (game/hydrants.js): `list`, each `up`, `air`, `down` or `gone`, `t` seconds since it went. */
  hydrants,
  /** The park trees' shake (game/treesway.js), null off Joystick mode or under `?treesway=classic`;
   *  `kick(x, z, dx, dz, s)` shakes the tree whose trunk is at (x, z). And the trees it can shake. */
  treeSway,
  /** The garage shop (game/upgrades.js): `wear({ bar: 1, engine: 0 })` bolts parts on or takes them off
   *  without paying or saving, `offer()` is what is for sale this break, `visit()` drives straight in from wherever the taxi is. */
  garageShop: {
    parts: garageParts.parts, gear: garageParts.gear, open: garageShop.isOpen, room: garageShop,
    wear: (parts) => { garageParts.put(parts); wearParts(); },
    offer: () => garageParts.offer(shopBreak(), shopRng),
    visit: () => { if (canRepair()) { depotRun.arm(true); depotRun.arrive(0, 'near'); } return Boolean(opening?.visiting()); },
  },
  swayTrees: () => foliageHits.filter((f) => f.kind === 'tree' && f.r >= BIG_TREE_R).map(({ x, z }) => ({ x, z })),
  drawCalls,
  /** The overdraw view (game/overdraw.js): `setMode('tiled'|'order'|'all'|'off')`, and
   *  `stats(camera)` / `breakdown(camera)` for fragments per pixel. Null under `?renderer=classic`. */
  overdraw: overdraw && { ...overdraw, stats: () => overdraw.stats(camera), breakdown: () => overdraw.breakdown(camera) },
  unported,
  /** Pac-Man steering (game/steer.js), null under `?steer=classic`; `live()` says whether it is driving. */
  steer: steer && { ...steer, live: steerLive,
    why: () => ({ runBegun, pedals: pedalsLive(), over: fares.state.gameOver,
      target: Boolean(traffic.taxi.pendingTarget), paused: Boolean(pause?.state.paused) }) },
  renderer: GPU ? 'webgpu' : 'webgl',
  gpuCapture: (options) => gpuCapture?.capture(options),
  /** The road paint brush's settings (game/roadpaint.js): size, strength, channel, erase, on. */
  roadBrush: roadBrushState,
  /** Move one lever of the street texture (ROAD_TEX in util/geo.js), as the panel does. */
  roadTex: tuneRoadTexture,
  /** The `?bot` scripted session, or null — `scene()` and `log` (game/perfbot.js). */
  get perfBot() { return perfBot; },
  /** Whether the boot's GPU warm-up is done and the run has started — see `warmedUp`. */
  get warmedUp() { return warmedUp; },
  // The shadow-pass cull — `stats()` says how many casters the last frame skipped (game/shadowcull.js).
  shadowCull,
  // The two shadow maps — `stats()` counts the static casters and the static map's redraws
  // (game/splitshadow.js). Null under `?shadowsplit=classic` and on WebGL.
  splitShadow,
  traffic,
  // The CRT screen's `{ state, set, preset }` — see game/crt.js.
  crt,
  locoFlame,
  airTrails,
  // The city camera — `state.punch` is how a browser test stages a cut opening on a held Loco push-in.
  controller,
  // The combo meter — see game/combometer.js — and the drop-off that cashes it in.
  combo,
  landCombo,
  popComboPayout,
  // The crash replay and its recording — see game/replay.js.
  replay,
  tape,
  // The highlight reel (game/highlights.js), null under `?reel=classic`.
  reel,
  shelf,
  daylight,
  boost,
  // The bump's starburst, so a check can fire one where it can see it — see game/impact.js.
  impact,
  // And the tiers of damage the car wears, so a check can stage one — see game/taxidamage.js.
  taxiDamage, partLoss,
  // ...and on the cars it hits — see game/cardamage.js.
  carDamage,
  /**
   * Loco Mode's speed ramp — `get`, `set`, `reset`, `ramp`, `defaults`. The ⚙️ panel's sliders
   * drive the same handle, so this is where you go for a value past the end of one of them.
   */
  loco,
  /** Rain Mode's handles — uniforms and the mirror target. Inert unless `?rain`. */
  rain,
  /** The storm's clock — `pin(v)`, `seek(t)` and its `state`. Null unless `?storm` or `?rain`. */
  storm,
  /** The squall — its `cell`, `state`, `pin(v)`, `seek(t)`, `wetAt`, `rainAt`. Null unless `?squall`. */
  squall,
  /** Lightning in the squall (game/lightning.js): `state` (`stormy`, `flash`), `strike()`. Null off it. */
  lightning,
  /** The snowstorm — `state`, `pin(v)`, `trackAt(x, z)`, `clearTracks()`. Null unless it is snowing. */
  snow,
  /** The holiday lights and the fir's star — `update(dt)`, `count`. Null outside the holidays (`getHoliday`). */
  get holidayLights() { return holidayLights; },
  /** The squall's falling leaves — `stats()`, `positions()`. Null with `?fall=off` or no squall. */
  leaves,
  /**
   * The bloom — `{ state, set }`, the same handle the ⚙️ panel drives, plus `target()` so a browser
   * test can look at what the lamps actually wrote. Inert unless it is on. See game/bloom.js.
   */
  bloom,
  tutorial,
  /** Dispatch's bubble — the robbery's and the patrol chase's — or null in shot mode. See game/radio.js. */
  radio,
  carGhosts,
  skids,
  // The wet tyres — spray and tracks, `?wet=` (see `wetTyres`).
  spray,
  wetTracks,
  police,
  /** The patrol cruisers' lives — patrol, chase, leave — as one. See game/patrol.js. */
  patrol,
  /** ...and each one on its own: one per cruiser, `difficulty.patrolCount()` of them out. */
  patrols,
  /** The brake-tap spin (game/bootleg.js) — `spin()` fires one, `state` tallies them. */
  bootleg,
  overtake,
  /**
   * The "New Move Unlocked" card (game/newmove.js), null in shot mode. `open(name)` shows that
   * move's card ('uturn', the default, or 'drift') now, whatever the gates say; `seen` is the
   * U-turn's remembered flag and `moves` every move's, `wanted`/`calm` the two gates, `next` the
   * move a drop-off at that many deliveries would teach.
   */
  newMove: newMove && {
    open: (name = 'uturn') => openNewMove(name === 'repair' ? repairCard : moves[name]), isOpen: newMove.isOpen, close: newMove.close,
    seek: newMove.seek, seen: moves.uturn.seen, moves, wanted: newMoveWanted, calm: newMoveCalm,
    due: () => newMoveIn, next: (n) => nextMove(n)?.line ?? null, showing: () => newMove.move()?.line ?? null,
  },
  /**
   * The z-fighting scan (util/zfight.js) over the live scene, down the game's own view. It is what
   * `tools/zfight.mjs` checks headless, here over everything main.js actually added — including
   * whatever the tool's copy of the city has not caught up with. Logs a line per tie, returns them.
   */
  zfight: () => {
    const found = findZFighting(scene, { view: VIEW_DIR });
    console.log(found.length ? describeZFighting(found, 50).join('\n') : 'no z-fighting found');
    return found;
  },
  fares,
  /** The package courier, or null under `?parcels=0` and in shot mode. See game/parcels.js. */
  parcels,
  /** The off-duty events: which one this break offers, and the lunch rush itself. */
  breakEvents,
  lunchRush,
  santaRun,
  letterHunt,
  offDutyBlocked,
  /**
   * The HUD's courier box, for `tools/smoke.mjs` — null whenever `parcels` is. Everything about this
   * chip is browser-only (a WebGL context in a DOM node, and now a Web Animation carrying it in from
   * the city), so a page is the only place it can be asserted at all. `flyIn` is what a `'pickup'`
   * does to it; `setCarrying` is the flightless version of the same, and what a delivery puts back.
   */
  cargoChip,
  chaseSiren,
  /**
   * The "back to the taxi" chip, for `tools/smoke.mjs`: `isUp()` is whether it is currently
   * offering itself. Browser-only in the same way the cargo chip is — a WebGL context in a DOM
   * node, driven off a projection through the live camera. Null unless `?taxifinder=classic`.
   */
  taxiFinder,
  flyover,
  chopper,
  /** The weather ringing the island, null without `?clouds=classic` — `clouds.state` is where the band is, `clouds.clouds` the sky. */
  clouds,
  /**
   * The taxi's depot and the vignette that comes out of it, or null on a city with nowhere to put
   * one (and, for `opening`, in shot mode). `garage.setDoor(0..1)` scrubs the shutter by hand and
   * `opening.phase()` names where the sequence has got to — which is how `tools/smoke.mjs` watches
   * it without guessing at wallclock.
   */
  garage,
  opening: () => opening,
  /**
   * The title screen (null in shot mode, on `?title=off`, and after "Play again"), and the
   * settings it writes. `title.holding()` is the run's gate; `tutorial()` is live rather than the
   * snapshot `tutorial` above, because Play with the tips off is what drops it.
   */
  title,
  settings,
  tutorialNow: () => tutorial,
  /**
   * The burger joint and its drive-through, or null on a city with nowhere to put one.
   * `burger.site` is every number the lane is built from and `driveThru.state.queue` is who is
   * currently in it — which is how `tools/probe.mjs` watches the lot without guessing at wallclock.
   */
  burger,
  driveThru,
  /**
   * The bank robbery, or null on a city with nowhere to put a bank and in shot mode.
   * `robbery.site` is the building (`city/bank.js`), `robbery.state.active` is whether one is
   * running and `robbery.range()` how far the taxi currently is from the door — which is how a
   * browser test watches the trigger without guessing at wallclock. See game/robbery.js.
   */
  robbery,
  /** The getaway's police helicopter, or null with no robbery — see game/policeheli.js. */
  policeHeli,
  /** The banknotes a boosting getaway throws — `live()` is how many are in the air. */
  cashTrail,
  /**
   * The player's own trip through that lot, or null with it — `state`, `send()`, `active()`,
   * `holdsTaxi()`. `send()` is what a tap on the joint does, so a browser test can take the secret
   * without having to land a synthesised click on a building.
   */
  burgerRun,
  /**
   * The gas station's pump lane and the taxi's trip through it, or null under `?gas=classic` (and
   * on a city whose station has no lane). `gasRun.send()` is the tap; `gasLot.state` is who is in it.
   */
  gasLot,
  gasRun,
  gasBoost,
  /** The drive-through's subtitles — `start()` plays the cards without the visit. See game/ordertalk.js. */
  orderTalk,
  /**
   * The street race, or null under `?race=classic` and in shot mode — `state.phase`, `summon()` to
   * bring a racer now if the taxi is free. See game/race.js.
   */
  race,
  paparazzi,
  /** The trip back to the depot for repairs — `depotRun.send()` is the tap on the garage. */
  depotRun,
  /** The fake siren (game/fakesiren.js). */
  fakeSiren,
  /** The disco ball and its stars. See game/disco.js. */
  disco,
  /** The paint exhaust's trail. See game/painttrail.js. */
  paintTrail,
  /** The glint off the fender on the way out of the garage — see game/glint.js. Null under `?glint=classic`. */
  glint,
  /** The depot's tip card — `newMove.open('repair')` opens it. See game/repairclip.js. */
  repairCard,
  depotCall,
  sendForRepairs,
  /** The opening rise-out-of-the-ground animation. `cityEntry.replay()` reruns it on demand. */
  cityEntry,
  // Every flock in the city, in build order — `flocks[0]` is the one shot 18 frames.
  flocks,
  /** The birds on the park pond, and `ducks.pond` the water they are on — null if the city has none. */
  ducks,
  /** The skaters on the frozen pond at the holidays (game/rink.js); `rink.skaters` empty otherwise. */
  rink,
  /** The players on the basketball court, and `hoopers.court` the court — absent if the city has none. */
  hoopers,
  /** Everybody else (game/neighbors.js): `people`, and the `batches` they are drawn in. Null under `?neighbors=classic`. */
  neighbors, neighborClear,
  /** What they were placed by, for the native app's bake (tools/neighborsstate.mjs). */
  neighborPlan: { areas: NEIGHBOR_AREAS, points: NEIGHBOR_POINTS, doors: NEIGHBOR_DOORS, benches: props.benches, blocks: layout },
  /** The taxi as the park's people see it (game/scatter.js): `guarded`, `dives`, `runs`. Null under `?scatter=classic`. */
  scatter: scatterWatch,
  /** The boom box beside the court — `boombox.emitter` is where its music will play from. */
  boombox,
  /** The steam out of the manhole covers — `vents` are its covers, `kick` how torn each plume is. */
  manholeSteam,
  /** The tube man on the roadside lot's corner — `tubeMan.at` is where he stands, null with none. */
  tubeMan,
  /** The car wash or gas station (`?roadside=`), or null. */
  roadside,
  /** The riders on the skatepark, and `skaters.park` the park — absent if the city has none. */
  skaters,
  /** The elevated train, or null under `?ltrain=classic` — see game/ltrain.js. */
  ltrain,
  roadwork,
  /** The truck that sheds crates. `flatbed.stage()` starts it now; `state`, `crates`, `loose()`. */
  flatbed,
  /** Box trucks spilling their load. `boxSpill.hit(truck, closing)` rams one; `boxes`, `doors`. */
  boxSpill,
  // Crushin' It on demand, for the headless tools: `crush({ speed, other, airborne, splash })` is
  // exactly what sim/collisions.js hands the game when Big Air lands on `other`.
  crush: crushLanding,
  /** The building fire and its engine. `fire.ignite()` starts one now; `state`, `engine`. */
  fire,
  /** The ambulance and the hurt skater (game/ambulance.js). `ambulance.call()` starts one now; `state`. */
  ambulance,
  /** The parked ramp trucks (game/ramptruck.js): `plan` is where they stand, `cones`. */
  rampTrucks,
  /** The bag piles and the garbage truck. `garbage.spawn()` brings the truck on now; `piles`, `state`. */
  garbage,
  /** An Arcade run's weather (game/weather.js) — `state` (`kind`), `seek(t)`. Null off it. */
  weather: weatherTurn,
  /** The Snow Day's snowplow (game/plow.js). `plow.spawn()` brings it on now; `state.truck`, `state.cleared`. */
  plow,
  /** The robo-taxis (game/robotaxi.js): `state`, `spawnAll()`, `cars()`. Null under `?robotaxi=classic`. */
  robotaxis,
  rideShare,
  roboLines,
  lockBeat: () => lockBeat,
  roboRun,
  roboIntro: () => roboIntro,
  pause,
  routeTo,
  findRoute,
  planOrigin,
  // The lifting span, so a reel or a hand test can ask for a lift and stage the Mega Air jump.
  drawbridge,
  findRouteVia,
  /** The route-band drag, for `tools/smoke.mjs`: `isGrabbing`, `didDrag`, `via`. */
  pathDrag,
  camera: controller,
  /** Free driving (game/freedrive.js): `tune`, `collider` (`distance`, `normal`), `place`. */
  freeDrive,
  // The ¾ views' free-driving camera (`QUARTER_VIEW` in game/camera.js), live.
  quarterView,
  /**
   * The talk at /talk/ (src/talk/talk.js) drives the game from outside, through a same-origin
   * iframe. `hold(true)` freezes the world the way the pause does but with nothing drawn over it;
   * `settle()` finishes the city's entrance at once, so the still is a whole city. Everything else
   * the talk does — the camera's close-up, hiding the HUD — it does from its own side.
   */
  presenter: {
    hold: (on) => { presenterHeld = Boolean(on); },
    held: () => presenterHeld,
    settle: () => {
      if (cityEntry.running()) cityEntry.settle();
      if (ltrain?.intro?.running()) ltrain.intro.settle();
    },
  },
  /**
   * A world point in viewport pixels, the kerb corner a fare's marks stand on, and the frame the
   * renderer actually draws — for `tools/smoke.mjs`, which uses the three together to work out
   * which fares are outside the frame and assert that each one has an edge arrow on it (see
   * game/farepointers.js). The same functions the HUD aims with, so a test cannot disagree with the
   * game about where a mark is or how big the frame around it is.
   */
  projectToScreen,
  cornerFor,
  viewport,
  /**
   * The band of paint down the road. Exposed for `tools/smoke.mjs`: the *wiring* that paints it in
   * the fare's clock lives in the frame loop up there, so the node suite can only assert the two
   * halves it joins — this is the one place the join itself is visible.
   */
  routeLine,
  isSelected: () => selected,
  /**
   * The high-score table, for `tools/smoke.mjs` — the node suite drives `game/highscores.js`
   * against a fake store, so this is the only place the *real* `localStorage` round trip is
   * exercised. `isRanked` is exposed alongside it because "why did my run not save?" is otherwise
   * a silent answer spread over four URL flags.
   */
  scores: { ...shiftScores, isRanked: isRankedRun },
  /**
   * Hurt the taxi as a bump would — `damage` HP off, the hit landing on its front right corner — with
   * none of the bump's shove. Everything the car wears for it (game/taxidamage.js) and the hit cue
   * (`?hitcue=`, game/hitcue.js) play as they would for real. For judging the look on a phone, and
   * for the frames in a PR. Never empties the car: the wreck is collisions.js's to call.
   */
  /**
   * Wreck the taxi into the nearest car, as a last-HP hit would — the blast, the replay and the
   * run-end card with its polaroid. For the frames in a PR; nothing in the game calls it.
   */
  wreck: () => {
    const taxi = traffic.taxi;
    let near = null;
    let best = Infinity;
    for (const car of traffic.cars) {
      if (car.crashed || car === taxi) continue;
      const d = Math.hypot(car.x - taxi.x, car.z - taxi.z);
      if (d < best) { best = d; near = car; }
    }
    if (!near) return false;
    taxi.hp = 1;
    return collisions.strike(near);
  },
  /** The cops have the taxi, as a boxing in would. For the same frames. */
  bust: () => bustByPolice(null),
  /** The run-end card's Play again, from the console or a headless check. See `rerun`. */
  playAgain: () => playAgain(),
  hurt: (damage = 24) => {
    const taxi = traffic.taxi;
    damage = Math.min(damage, taxi.hp - 1);
    taxi.hp -= damage;
    taxiDamage.hit(taxi.x + Math.cos(taxi.yaw) * 1.5 + Math.sin(taxi.yaw) * 0.7,
      taxi.z - Math.sin(taxi.yaw) * 1.5 + Math.cos(taxi.yaw) * 0.7);
    hitCue?.hit({ damage, hp: taxi.hp, taxi });
  },
  /**
   * Fire one haptic by name — `'pick'` or `'loco'`, see `src/util/haptics.js`.
   *
   * Here because a haptic is the one thing this game does that **cannot be observed**: no pixel
   * changes, nothing is logged, and the only witness is a thumb. So the question "is the bridge
   * alive?" has no answer from the outside, and answering it by playing until the right event
   * happens conflates a broken bridge with a game that never fired one. `window.__taxi.haptic('loco')`
   * in Safari Web Inspector, against the app on a real phone, separates the two in one line.
   *
   * Note that a phone is genuinely required: there is no Taptic Engine in the Simulator or on any
   * iPad, and on those the whole path runs correctly and produces nothing.
   */
  haptic,
  /**
   * The sound — `state` says whether the context is up and how many of the files decoded, and
   * `play('crash')` fires any one-shot by name (see SFX_EVENTS in game/sfx.js). Null in shot mode.
   * A decode that failed is otherwise a single console warning and a silent event.
   * `tuning()`/`tune(partial)`/`reset()` are the mix the `?audio` panel edits (assets/audio/mix.json).
   */
  sfx: sfx ? {
    state: sfx.state, play: (name) => sfx.play(name),
    tuning: sfx.tuning, tune: sfx.tune, reset: sfx.reset,
    // The mixer's mute and solo, and the peak meter on Master — see BUSES in game/sfx.js.
    monitor: sfx.monitor, setMonitor: sfx.setMonitor, clearMonitor: sfx.clearMonitor,
    audible: sfx.audible, meter: sfx.meter,
    // The ⚙️ panel's Replace… — which local file, if any, stands in for a sound this session.
    replaced: sfx.replaced,
    // The long city sounds that are steered while they play, and their gain right now — for
    // checking a flight or a lift is actually being heard.
    steered: () => Object.fromEntries([['bridge', bridgeVoice], ['plane', planeVoice], ['heli', heliVoice]]
      .map(([k, v]) => [k, v ? Number(v.gain.gain.value.toFixed(4)) : null])),
  } : null,
  /**
   * Draw one frame on demand.
   *
   * Shot mode never starts the render loop — it warms the sim, renders once and stops — so a shot
   * poked from the console or over CDP keeps showing the frame it froze on. This is what makes a
   * frozen framing reviewable at states the shot list doesn't cover: set a fare's clock, redraw,
   * capture. Harmless while the loop is running, since the next frame overwrites it anyway.
   */
  redraw: () => renderFrame(),
  /**
   * `?gputime` only: redraw the frozen frame `frames` times and answer the GPU's own time per frame
   * (ms, first pass's start to last pass's end, from timestamp queries) as
   * `{ median, min, sumMedian, passes }`.
   */
  async gpuTime(frames = 30) {
    if (!GPU_TIME) return null;
    spanTimestamps();
    // Twenty unwaited frames first, so the GPU is clocked up rather than idling into the first sample.
    for (let i = 0; i < 20; i++) renderFrame();
    await renderer.backend.device.queue.onSubmittedWorkDone();
    const samples = [];
    await renderer.resolveTimestampsAsync('render');
    for (let i = 0; i < frames; i++) {
      renderFrame();
      await renderer.backend.device.queue.onSubmittedWorkDone();
      samples.push(await renderer.resolveTimestampsAsync('render'));
    }
    const med = (key) => samples.map((x) => x[key]).sort((a, b) => a - b)[samples.length >> 1];
    const min = (key) => Math.min(...samples.map((x) => x[key]));
    return { median: med('span'), min: min('span'), sumMedian: med('sum'), passes: samples[0]?.passes };
  },
  /**
   * Wall-clock ms a frame, with frames queued back to back and one wait at the end: the cost of
   * whichever of CPU submission or GPU work is the longer, on any WebGPU device, with no timestamp
   * queries (tools/gpuwall.mjs). `gpuTime` above counts only the passes three timestamps, which
   * on the single-target frame (game/gpuframe.js) is two of them; this counts everything.
   */
  async gpuWall(frames = 60) {
    const device = renderer.backend?.device;
    if (!device) return null;
    for (let i = 0; i < 20; i++) renderFrame();
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) renderFrame();
    await device.queue.onSubmittedWorkDone();
    return (performance.now() - t0) / frames;
  },
  // The fog of war's clock, for filming its drift from a frozen shot: `edgeFogAt(12.5)` sets it and
  // redraws (game/edgefog.js).
  edgeFogAt: (seconds) => { tickEdgeFog(seconds); renderFrame(); },
  /**
   * Put the run-end screen up on demand, over a stub run — for `tools/smoke.mjs`.
   *
   * The initials prompt is the one screen in this game made of DOM a finger actually interacts
   * with: a real field, a real caret, a real soft keyboard. None of that exists in the node suite,
   * and the only other way in is to lose a run first, so the browser test needs a door. Everything
   * the screen needs has a default here; the test overrides just the part it is checking.
   */
  showRunEnd: (opts = {}) => showRunEnd(hud.banner, {
    title: 'Shift over',
    reason: '',
    stats: [{ label: 'Cash', value: 0, format: (n) => `$${n}` }],
    onRetry: () => {},
    footHint: !gameOverClassic,
    statCount: !statCountClassic,
    tapRetry: !playAgainClassic,
    fit: !runEndFitClassic,
    ...opts,
  }),
  /** The front page over the frame on screen, with whatever run it is given, for tools/smoke.mjs and stills. */
  showFrontPage: (run = {}, opts = {}) => {
    renderFrame();
    const city = copyFrame();
    renderFrame();
    snapshot?.grab(PHOTO.END);
    return showFrontPage(hud.banner, {
      news: headlineFor({ ending: 'missed', shift: 4, need: 5, got: 4, ...run }), shift: 4, riders: 12, cash: 236,
      city, photo: printer && printPhoto(snapshot?.photo()), onRetry: () => {}, onMenu: () => {}, ...opts,
    });
  },
  shiftStrips,
  eventPrize,
  gasCard,
  /** The polaroid's print as it stands, for tools/smoke.mjs: which grab it came from, or -1. */
  photoRank: () => snapshot?.rank() ?? -1,
  /** The closing iris: ms into its beat, or -1 when it is not up (`?iris=classic`, or no ending yet). */
  irisAt: () => (iris && (iris.active() || iris.done()) ? iris.elapsed() : -1),
  /** Screen-space helpers so the browser smoke test can click real pixels. */
  taxiScreenPosition: taxiScreenPos,
  /**
   * A point part way along the drawn route band, in screen space — the thing `tools/smoke.mjs`
   * has to press on to test the drag. Taken off the same `routePath` the band is built from, so a
   * band that stopped being drawn where the tool thinks it is fails rather than drifting.
   */
  /**
   * Where a street's midpoint lands on screen, for tools/smoke.mjs's street tap — `{ a, b }` as
   * game/streettap.js names one. Null if that point is behind a building, which a real finger could
   * not tap either.
   */
  streetScreenPosition: ({ a, b }) => {
    const x = (nodeX(a.i, a.j) + nodeX(b.i, b.j)) / 2;
    const z = (nodeZ(a.i, a.j) + nodeZ(b.i, b.j)) / 2;
    return sightlineClear(x, 0.1, z) ? projectToScreen(x, 0, z) : null;
  },
  routeScreenPosition: (fraction = 0.45) => {
    const path = routePath(traffic.taxi, traffic.taxi.route);
    if (path.length < 2) return null;
    // Along the band's *length*, not along its point indices. A junction arc is ten points over
    // four units and a straight is two points over twenty, so the middle by index is nowhere near
    // the middle by distance — half way through a two-leg route landed inside the first turn, a
    // couple of units from the car, which is inside the head gap where the band is not drawn and
    // a grab is refused. The tool read that as the drag being broken, intermittently.
    const at = pointAlongPath(path, fraction);
    return projectToScreen(at.x, 0, at.z);
  },
  /**
   * The pin the player is meant to be driving at — the newest one if two are on the board.
   *
   * Aimed at the **kerb corner**, which is where the marker is drawn and where the tap target sits
   * over it (geometry/marker.js). It used to aim at the junction centre, five units up, on the
   * strength of a hit box 20 units square that covered the junction and the corner alike. That box
   * is gone: it was picking the wrong marker whenever two were close together, and the aim it
   * licensed here was the same mistake — a tool tapping a point the player never taps.
   */
  targetScreenPosition: (fare = fares.focus()) => {
    if (!fare) return null;
    const c = kerbFor(fare);
    return projectToScreen(c.x, KERB_H, c.z);
  },
  /**
   * Where to tap to reach the live end of the courier errand, for `tools/smoke.mjs`.
   *
   * The tap is a picker interaction, which is the one class of thing the node suite is blind to:
   * everything it could assert about `divertToParcel` is the router's, and what a browser has to
   * answer is whether a finger on that corner reaches the hit box at all — the same reason the
   * route-band drag is smoke-tested rather than probed.
   *
   * Aimed at the middle of the pad, matching `targetScreenPosition` above — the tap target is the
   * marker's own silhouette now, so the only honest aim is the thing the player is looking at.
   */
  parcelScreenPosition: (parcel = parcels?.state.parcels[0]) => {
    if (!parcel) return null;
    const c = cornerFor(parcel.target.i, parcel.target.j);
    return projectToScreen(c.x, KERB_H, c.z);
  },
};
// The lawn tyres (`turfTyres`), for the tools.
window.__taxi.pigeons = pigeons;   // the rooftop flock: `.launch()` sends them up (shot `pigeons`)
window.__taxi.turf = { onGrass, onShaderLawn, onListedLawn, maskMs: LAWN_MASK_MS, clods: turf, tracks: turfTracks };
// The native port's street-life bake (tools/streetstate.mjs) reads what the built city planned for
// the street modules from here: a test hook, read by nothing in the game.
window.__taxi.street = {
  layout, city, props, harbor, lampSpots, donutSite, streetPropPlan, streetProps, roosts, boats, harborShips,
  frozenPond, boxSpill, flatbed,
};

// The city is random by default now, so surface the seed prominently — a player who wants that
// map back needs `?seed=<this>`. `attempts > 1` means the guard rerolled a disconnected layout.
console.log('[taxi] ready', {
  seed, runSeed, shot: shot?.name ?? 'interactive',
  cars: traffic.cars.length,
  ...(attempts > 1 ? { seedAttempts: attempts } : {}),
});
window.__taxi.seed = seed;         // pin this city with ?seed=<this>
// The native port's station dump (docs/native.md): what the frame is, beyond its meshes, so the
// app can be put in the same place. The meshes themselves go through tools/rrsc.mjs.
window.__taxi.station = () => ({
  seed, runSeed, shot: shot?.name ?? null, fixedStep: FIXED_STEP, seedRandom: SEED_RANDOM,
  hour: daylight.state.hour,
  weather: { rain: Boolean(rain?.state?.on), snow: Boolean(snow?.state?.on), squall: squall?.state?.phase ?? null },
});
window.__taxi.runSeed = runSeed;   // reproduce a run with ?run=<this>
