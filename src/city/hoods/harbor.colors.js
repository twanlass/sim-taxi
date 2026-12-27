// The harbor kit's colours (city/hoods/harbor.js reads them through `c(name)`; nothing in the kit
// inlines a hex). Kept beside the kit rather than in src/palette.js while seven kits are being
// written into one working tree at once; the lead folds this into the palette's hood:harbor section.
//
// The hood's key: weathered brick and salt-bleached paint under a grey-green sea light, with the
// saturated colour kept for the things that are saturated on a real dock: containers, crane
// steel, buoys, crates, signal paint. Roofs are tar, zinc and slate, always darker than the walls.

export const COLORS = Object.freeze({
  // --- Ground ---------------------------------------------------------------------------------
  yard: '#4A4D50',            // the tarmac apron of a working yard
  yardDark: '#3D4043',
  quay: '#7C7B74',            // quayside concrete
  concrete: '#8E8C84',
  concreteDark: '#6C6B66',
  linePaint: '#D9B93B',       // yard lines and hazard yellow
  lineWhite: '#CFCFC6',
  hazardBlack: '#2A2B2D',
  railSteel: '#8B8E92',       // tram and crane rails let into the ground
  cobble: '#6B655D',

  // --- Brick warehouses -------------------------------------------------------------------------
  brickRed: '#8A4A3A',
  brickOchre: '#A0744A',
  brickPlum: '#6E4046',
  brickDark: '#5A3530',
  stone: '#B5AC98',           // cornices, lintels, sills
  stoneDark: '#7E786C',
  roofTar: '#3A3C40',
  roofZinc: '#6F767A',
  roofSlate: '#48505A',
  roofRust: '#7A4A34',
  skylight: '#9DB7C2',        // sawtooth glazing by day
  doorTeal: '#2F6F6E',
  doorGreen: '#3F6B45',
  doorOx: '#7D2F2A',
  doorBlue: '#34577F',
  doorSlat: '#22292B',
  canopyRust: '#8B5536',
  canopyGreen: '#4C6B5A',
  paintedSign: '#D8CFB8',     // a whitewashed panel on brick
  paintedInk: '#2E2A28',
  tankWood: '#7A5B3E',
  tankRoof: '#4A4038',

  // --- Windows and light ------------------------------------------------------------------------
  pane: '#27313A',            // an unlit window
  paneFrame: '#2B2622',
  warm: '#FFD489',            // a lit window
  amber: '#FFB85A',           // a bar's window
  signGold: '#FFD36B',
  neonTeal: '#58F0D8',
  neonRed: '#FF5A4A',
  neonPink: '#FF7CB0',
  iceGlow: '#A8ECFF',
  lampWhite: '#FFF3D0',
  beacon: '#FFB020',
  warnRed: '#FF4030',
  spark: '#DDF3FF',

  // --- Corrugated sheds and yards -----------------------------------------------------------------
  shedTeal: '#4E7F7C',
  shedRust: '#935A3C',
  shedCream: '#C9BFA3',
  shedGreen: '#5D7A5A',
  shedBlue: '#4C6C8C',
  shedGrey: '#8A8F90',
  shedDark: '#1E2224',        // the inside of an open door
  fence: '#8C9296',
  forklift: '#E0A21E',
  forkliftDark: '#2B2C2E',
  tyre: '#232426',

  // --- Sailors' bars and chandlers ------------------------------------------------------------------
  pubSea: '#4F7F78',
  pubOx: '#7A3530',
  pubMustard: '#BF9440',
  pubNavy: '#34486A',
  pubCream: '#CFC4A6',
  pubSlate: '#5F6B73',
  pubPink: '#B5766C',
  fasciaNavy: '#1F2C44',
  fasciaGreen: '#1F3B30',
  fasciaOx: '#4E1C1A',
  fasciaBlack: '#1F1F21',
  signCream: '#EADFC2',
  trim: '#E2D9C2',
  roofTile: '#8A4B38',
  chimney: '#70443A',
  chimneyPot: '#B4704C',
  barrel: '#7B5534',
  barrelHoop: '#35312E',
  awningRed: '#A23B32',
  awningCream: '#DDD3B8',
  awningBlue: '#35557C',

  // --- Seafood shacks ---------------------------------------------------------------------------------
  shackRed: '#B4483C',
  shackTeal: '#4E9A94',
  shackYellow: '#D9B24A',
  shackWhite: '#DDD8C8',
  shackBlue: '#4F79A8',
  shackGreen: '#6E9A62',
  boardwalk: '#9A7E5A',
  boardwalkGap: '#6E583E',

  // --- Cold store -----------------------------------------------------------------------------------
  coldPanel: '#C3C8C8',
  coldSeam: '#9EA5A7',
  coldAnnex: '#8D9396',
  coldRoof: '#5E6468',
  coldBlue: '#2F62A0',
  coldTeal: '#2B8388',
  coldOrange: '#C96A2B',
  dockSeal: '#1D1E20',
  dockDoor: '#D5D8D6',
  pipeSilver: '#B4B9BC',
  pipeBlue: '#3D6FB0',
  pipeOrange: '#D07A30',
  tankWhite: '#D4D5CF',
  fan: '#2A2C2E',
  trailer: '#DCDDD8',
  trailerUnder: '#2C2D30',
  reefer: '#A9AEB0',

  // --- Containers, crane and carrier ----------------------------------------------------------------
  boxRed: '#A5382C',
  boxBlue: '#2B5C94',
  boxGreen: '#2F7355',
  boxOrange: '#D06A22',
  boxGrey: '#878C8F',
  boxYellow: '#D8A521',
  boxTeal: '#23808A',
  boxMaroon: '#6C2A33',
  containerRod: '#C9CCCB',
  containerMark: '#ECE8DC',
  carrier: '#E3A417',         // straddle carrier yellow
  carrierDark: '#2A2B2E',
  cabGlass: '#33464F',
  craneRed: '#C8472B',        // red-lead crane steel
  craneDark: '#7E2C1E',
  craneHouse: '#D9D6CB',
  craneRope: '#2B2B2D',
  spreader: '#E3B21C',
  mast: '#9A9EA1',

  // --- Fish market -------------------------------------------------------------------------------------
  marketPost: '#2F5A52',
  marketRoof: '#56776A',
  marketRoofDark: '#3F5A50',
  marketFascia: '#17302B',
  crab: '#D8442A',
  crabDark: '#A92E1E',
  crabBelly: '#F0B48A',
  crabEye: '#1A1A1C',
  crabEyeWhite: '#F2EEE2',
  ice: '#D7ECF2',
  fishSilver: '#A9B8C0',
  fishOrange: '#E08A4A',
  fishRed: '#C8554A',
  crateBlue: '#2F6FA8',
  crateYellow: '#D9A928',
  crateOrange: '#D0672A',
  crateGreen: '#3B7F5C',
  sack: '#B79F72',
  stallCloth: '#E3DCC6',
  scale: '#C0C4C4',

  // --- Lighthouse ----------------------------------------------------------------------------------------
  rock: '#6E6A63',
  rockDark: '#57534E',
  rockPale: '#8A857B',
  weed: '#4D5B3C',
  lightWhite: '#E4E0D4',
  lightRed: '#B93A2C',
  lightIron: '#26292C',
  lightDome: '#2F4B45',
  cottage: '#DAD4C2',
  cottageRoof: '#93402F',
  beam: '#FFF0B0',
  flagRed: '#C63A30',
  flagYellow: '#E5B92C',
  flagBlue: '#2E5FA2',

  // --- Dry dock -----------------------------------------------------------------------------------------------
  hullRed: '#8E2F26',         // antifouling
  hullBlack: '#24282D',
  hullBlue: '#27456B',
  hullStripe: '#E6E1D2',
  primer: '#C56A3A',          // red-lead patches on bare plate
  deck: '#8B6B48',
  shipWhite: '#E2DFD4',
  funnel: '#C63F2B',
  funnelBand: '#1E1F22',
  bronze: '#B8893A',
  scaffold: '#A9ADB0',
  plank: '#A98556',
  keelBlock: '#6A5038',

  // --- Ferry terminal ----------------------------------------------------------------------------------------------
  ferryWall: '#C9B37E',
  ferryWallDark: '#A8925F',
  ferryTrim: '#EDE6D0',
  ferryRoof: '#4F7F74',       // verdigris copper
  ferryRoofDark: '#3B6359',
  clockFace: '#F2EDDC',
  clockHand: '#1E1E20',
  tugHull: '#1F2A36',
  tugHouse: '#E0D9C6',
  tugFunnel: '#D9A124',
  lifeRing: '#E4572A',

  // --- Ramp yard -----------------------------------------------------------------------------------------------------
  rampSteel: '#5E666C',
  rampTread: '#D0A51E',
  flatbed: '#B23B2E',
  flatbedDeck: '#806446',
  arrow: '#FFC83A',

  // --- Small things ----------------------------------------------------------------------------------------------------
  pallet: '#B08D5C',
  palletDark: '#8A6B44',
  drumBlue: '#2F5F8F',
  drumRed: '#A63C2E',
  drumGreen: '#39704F',
  drumRust: '#8A5A3C',
  drumBand: '#2B2C2E',
  bollard: '#2B2D30',
  bollardCap: '#D9B93B',
  rope: '#C2A56B',
  ropeDark: '#A1844E',
  gull: '#EDEBE3',
  gullWing: '#8E949A',
  gullBeak: '#E3A32A',
  buoyOrange: '#E8642A',
  buoyPink: '#E0708C',
  buoyYellow: '#E2B62A',
  buoyWhite: '#E8E4D8',
  pot: '#6B5A3E',             // lobster pots
  potNet: '#3F6E6A',
  net: '#49736C',
  post: '#6A533B',            // tarred timber posts
  postDark: '#44372B',
  lampPost: '#2E3235',
});
