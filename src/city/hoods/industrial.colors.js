// The Works (hood id `industrial`): every colour the kit paints with. Read through `c(name)` in
// industrial-kit.js, which throws on a name that is not here. The lead folds this into
// src/palette.js between the hood's markers later; until then nothing else reads it.

export const COLORS = Object.freeze({
  // --- Ground: yards, lots, ballast, dirt ---
  lotAsphalt: '#55524f',
  lotConcrete: '#8c877d',
  lotGravel: '#8b8478',
  lotOil: '#3e3b3a',
  ballast: '#6f6a63',
  dirt: '#8a6a48',
  dirtDark: '#6d5238',
  dirtLight: '#a5835a',
  coal: '#2b2a2c',

  // --- Masonry ---
  brickRed: '#8f4a38',
  brickBrown: '#7a5646',
  brickSoot: '#5d4a44',
  brickOchre: '#a8794f',
  brickDark: '#5a352c',
  stone: '#c9bda6',
  concrete: '#9a958b',
  concreteDark: '#77736b',
  paintCream: '#d6c8a4',
  paintCharcoal: '#4a4a4d',
  paintOxblood: '#733229',

  // --- Roofs ---
  roofTar: '#3f3d3e',
  roofGravel: '#5a5651',
  roofGalv: '#8f9698',
  roofGalvDark: '#6c7375',
  roofRust: '#8a5236',
  roofSlate: '#4b5560',

  // --- Steel, rust, timber ---
  steel: '#6e7479',
  steelDark: '#43474b',
  steelLight: '#9aa0a2',
  rust: '#9a5a36',
  rustDark: '#6f3f2a',
  wood: '#a07a4c',
  woodDark: '#77583a',
  rubber: '#2a2a2d',

  // --- Glass and what is lit ---
  glass: '#2f3d46',
  glassLite: '#4d6470',
  muntin: '#c9c3b2',
  lit: '#ffd58a',
  litWarm: '#ffb866',
  litCool: '#bfe6ff',
  furnace: '#ff8a3a',
  beacon: '#ff3b30',
  signalRed: '#ff4a3a',
  signalGreen: '#52e07a',
  arc: '#b8f0ff',
  hum: '#58d6c8',
  neonRed: '#ff5a48',
  neonCream: '#fff0c8',
  chevron: '#ffc233',

  // --- Corrugated cladding and roller doors ---
  cladGreen: '#5f7a64',
  cladBlue: '#5b7388',
  cladCream: '#cdbf9d',
  cladRed: '#96503f',
  cladGrey: '#8a8d8c',
  cladMustard: '#b9913c',
  doorYellow: '#d9a52b',
  doorBlue: '#3f6a94',
  doorRed: '#b0412f',
  doorGrey: '#b3b3ad',
  doorGreen: '#4b7a55',

  // --- Hazard paint ---
  hazardYellow: '#e8b824',
  hazardBlack: '#26262a',
  hazardWhite: '#e6e1d5',
  hazardRed: '#c53a2b',

  // --- Tanks and pipes ---
  tankCream: '#d8cfb6',
  tankGreen: '#9fb39a',
  tankWhite: '#cfd2cc',
  tankRust: '#a8623e',
  tankBlue: '#7f9bb0',
  pipeYellow: '#d8aa2c',
  pipeRed: '#b8402e',
  pipeBlue: '#3d6f9e',
  pipeSilver: '#b5babb',
  pipeGreen: '#4f8062',

  // --- The factory's stacks and their smoke ---
  stackRed: '#b5412f',
  stackWhite: '#e2ddd0',
  smoke: '#c9c5bf',
  smokeDark: '#8f8b88',

  // --- Scrap: faded car paint, the crane ---
  scrapTeal: '#4f8a86',
  scrapRed: '#a5463a',
  scrapCream: '#cfc3a3',
  scrapBlue: '#48648c',
  scrapOrange: '#c9772f',
  scrapGreen: '#66804a',
  scrapWhite: '#bfc1bb',
  craneYellow: '#d6a323',
  craneCab: '#c98b1f',
  magnet: '#3a3c40',

  // --- Gasworks ---
  gasBell: '#7d8f86',
  gasBellDark: '#62736b',
  gasFrame: '#4a3f3a',
  gasLetter: '#e6dcc0',

  // --- Rail ---
  rail: '#b9bcc0',
  sleeper: '#5b4636',
  locoYellow: '#d9a520',
  locoDark: '#34373b',
  boxcar: '#8a3f31',
  tanker: '#33363a',
  hopper: '#55606a',
  flatcar: '#6b5a45',
  containerBlue: '#3f6f93',
  containerOrange: '#c9642b',
  containerGreen: '#4f7d5a',
  signalBox: '#c9b68a',
  signalTrim: '#5a2f28',

  // --- Bottling plant ---
  plantWall: '#d8c9a6',
  plantTrim: '#2f6b56',
  plantBand: '#b9482f',
  bottleGreen: '#2f6b48',
  bottleShine: '#6fae86',
  bottleLabel: '#c43d2e',
  bottleCream: '#f0e4c4',
  bottleCap: '#d2a93a',
  crateRed: '#b5412f',
  crateYellow: '#d8aa2c',
  crateGreen: '#4f8062',
  crateBlue: '#3f6a94',
  truckWhite: '#d9d6cc',
  truckCab: '#b5412f',

  // --- Substation ---
  transGrey: '#7f888c',
  transDark: '#596165',
  ceramic: '#7a4a3a',
  pylon: '#8b9296',
  wire: '#2e3033',

  // --- Water tower ---
  towerTank: '#d9cfb4',
  towerBand: '#b9482f',
  towerLetter: '#8e2f25',
  towerLeg: '#4c5357',
  towerRoof: '#6c4a3a',

  // --- Construction ---
  hoardYellow: '#d9a52b',
  hoardBlue: '#3f6a94',
  hoardPly: '#b89468',
  plank: '#b08a58',
  excavator: '#e0a81e',
  cabinGreen: '#56755c',
  looBlue: '#3f7fb0',
  rebar: '#7a4630',

  // --- Painted wall ads and signs ---
  adCream: '#e0d3ae',
  adBlue: '#33586e',
  adRed: '#a23c2e',
  adMustard: '#c8962d',
  adGreen: '#3f6a55',
  adInk: '#2b2623',
  signBoard: '#2e3436',
  awningRed: '#a8402f',
  awningGreen: '#3f6a55',
  awningStripe: '#e3d8ba',

  // --- Street dressing ---
  pole: '#5e4a38',
  insulator: '#9fb0a8',
  drumBlue: '#3f6f93',
  drumRed: '#a5463a',
  drumRust: '#8a5236',
  crossbuck: '#e6e1d5',
});
