// Midtown (hood id `campus`): the stadium, university and museum quarter. Every colour the kit
// paints with, read through `c(name)` in campus-kit.js. The lead folds this into src/palette.js.
//
// The quarter's key: warm red brick and buff stone against deep slate and verdigris roofs, with
// one loud accent family (the Comets' orange and navy) reserved for the stadium, flags and banners.
export const COLORS = Object.freeze({
  // --- Ground: lots, paths, lawns ---------------------------------------------------------------
  lot: '#6F6A63',            // asphalt-grey forecourt
  paving: '#9A9186',         // buff flagstones
  pavingDark: '#7E766C',     // the darker flag of a two-tone court
  path: '#B5A58A',           // the quad's gravel paths
  lawn: '#6E9A4A',           // mown lawn (close to the parks' green, a touch yellower)
  lawnDark: '#5E8A40',       // the darker mowing stripe
  hedge: '#3F6B34',
  hedgeLight: '#4F7D3C',
  ivy: '#3E6A2F',
  ivyLight: '#5A8438',
  ivyAutumn: '#8A4A2A',      // one rusty creeper in three

  // --- Collegiate brick and stone ---------------------------------------------------------------
  brickRed: '#9A4B3A',
  brickDark: '#7C3D33',
  brickOrange: '#AD5F3F',
  brickBrown: '#86553F',
  stone: '#C9BBA0',          // buff limestone trim, quoins, mullions
  stoneDark: '#A89A80',
  stoneShade: '#8C8170',     // plinth courses, steps in shadow
  slate: '#4A4F58',          // roofs
  slateGreen: '#4C5A52',
  slateBlue: '#45526A',
  slatePurple: '#5A4C5C',
  chimney: '#6E4034',
  copper: '#5FA08C',         // verdigris: domes, spires, the bell tower's cap
  copperDark: '#4A8272',
  copperNew: '#A66A3F',      // unweathered copper cladding (the gallery cube)
  bronze: '#7A6238',         // statues, the bell
  bronzeDark: '#5A4728',
  gold: '#D9A53B',           // clock hands, finials

  // --- Modernist concrete -----------------------------------------------------------------------
  concrete: '#A9A49B',
  concreteDark: '#8B867E',
  concreteLight: '#BDB8AE',
  concreteWarm: '#B3A894',
  pilotis: '#77736C',
  roofDeck: '#5C5F63',       // flat roofs: gravel grey, darker than any concrete wall
  plant: '#7B7F84',          // roof plant, ducts
  accentOrange: '#D9722E',
  accentTeal: '#2E8C88',
  accentYellow: '#D8B03A',
  accentRed: '#B8402F',
  accentBlue: '#3A6EA8',

  // --- Row houses -------------------------------------------------------------------------------
  houseMustard: '#C9A24A',
  houseSage: '#8FA37A',
  houseBlue: '#6F8FA8',
  houseTerracotta: '#B8684A',
  houseCream: '#D8C9A6',
  housePlum: '#7E5A72',
  houseBrick: '#9A5140',
  houseTeal: '#4F8580',
  houseTrim: '#E4DCCB',      // window frames, porch posts (off-white, never pure)
  houseRoof: '#54504E',
  houseRoofRed: '#7A4438',
  porch: '#8A7458',          // porch boards
  doorRed: '#A83A30',
  doorBlue: '#2F5F8A',
  doorGreen: '#3F6F4A',
  doorYellow: '#D2A22E',
  wood: '#7A5A3C',
  woodDark: '#5A4030',
  couch: '#8A4A52',
  bin: '#3E5A4A',
  bike: '#C2452E',
  bikeBlue: '#3A78B0',
  bikeTyre: '#2A2A2C',
  awningRed: '#B4453A',
  awningGreen: '#3F7A56',
  awningStripe: '#E6DCC6',
  signBoard: '#2F3438',

  // --- Glass, metal, darks ----------------------------------------------------------------------
  glass: '#2F4656',          // an unlit window by day
  glassBlue: '#4C7388',      // big glazing: curtain walls, the museum hall's panes
  glassPale: '#9CC4D2',      // the translucent panes of the dinosaur hall
  dark: '#26282C',           // doorways, tunnels, the inside of a dome
  steel: '#5E666E',
  steelLight: '#8A9198',
  steelDark: '#3C4248',
  white: '#DAD5CA',          // painted metal, pitch lines (warm off-white)
  rubber: '#2B2B2D',

  // --- Lit things (unlit glow meshes) -----------------------------------------------------------
  lit: '#FFD98A',            // a lit window
  litWarm: '#FFBE6A',
  litCool: '#CFE6FF',        // floodlights
  clock: '#FFF1C8',          // clock faces
  beacon: '#FF3B2E',         // the mast's aviation light
  beaconDim: '#5A1814',      // the same lamp, dark
  scoreAmber: '#FFB52E',     // scoreboard pixels
  scoreRed: '#FF5A3A',
  redLamp: '#D8442E',        // the observatory's red night light in the slit
  neonPink: '#FF6FA8',
  neonTeal: '#5FE6D2',

  // --- Stadium ----------------------------------------------------------------------------------
  pitch: '#4E9A46',
  pitchDark: '#438A3E',
  track: '#B5573F',          // the running track round the pitch
  seatOrange: '#D9722E',     // Comets orange
  seatNavy: '#2C3F66',       // Comets navy
  seatCream: '#D9CDB4',
  stand: '#8F8A82',          // the bowl's concrete
  standDark: '#75706A',
  standRib: '#A39D93',
  mast: '#6A7078',
  scoreboard: '#1E2226',

  // --- Radio tower ------------------------------------------------------------------------------
  towerOrange: '#C4532C',    // international orange, weathered
  towerWhite: '#D3CEC2',
  towerPod: '#5A6470',
  dish: '#C8C6BE',

  // --- Museum -----------------------------------------------------------------------------------
  museumStone: '#C4B79E',
  museumStoneDark: '#A39680',
  museumRoof: '#5C6660',
  bone: '#E6DCC0',           // the skeleton
  boneDark: '#C4B896',
  hallFrame: '#3F4A50',      // the glass hall's ironwork
  hallFloor: '#4C4846',      // dark, so the pale bones read through the glass
  bannerRed: '#A8372E',
  bannerBlue: '#2F5F8A',
  bannerGold: '#D2A22E',

  // --- Station ----------------------------------------------------------------------------------
  stationBrick: '#A05A3C',
  stationRoof: '#3F5F5A',    // the shed's green-painted iron
  stationGlass: '#7FAEB8',
  busRed: '#B33A2E',
  busCream: '#E0D4B8',
  platform: '#8C877F',
  yellowLine: '#D8B03A',

  // --- Street dressing --------------------------------------------------------------------------
  pole: '#3A3F44',
  kiosk: '#2F6F5E',
  kioskRoof: '#D8C9A6',
  truckBody: '#E0D4B8',
  truckStripe: '#D9722E',
  poster: '#C9A24A',
});
