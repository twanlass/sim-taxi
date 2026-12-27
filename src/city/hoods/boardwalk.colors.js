// The Boardwalk and Beach kit's colours (city/hoods/boardwalk.js). Sun-faded and a little dirty on
// purpose: seaside paint that has had ten summers of salt on it, not a toy box. The lead folds this
// into src/palette.js; until then the kit reads it through `c(name)` (boardwalk-parts.js).
export const COLORS = Object.freeze({
  // --- Ground: sand, planks, pilings ---
  sand: '#D8C296',
  sandDark: '#C2AA7E',
  sandLight: '#E5D4AC',
  plankA: '#9C8468',
  plankB: '#8A7359',
  plankC: '#AB957B',
  pile: '#5E5044',
  concrete: '#B9B2A4',
  rope: '#B9A47C',

  // --- Timber and metal ---
  woodWhite: '#E2DAC8',
  woodGrey: '#8E8B84',
  iron: '#3A3D42',
  steel: '#7E858C',
  brass: '#C9A14A',
  gold: '#D9B24C',

  // --- Art-deco hotels: pastel stucco, cream trim ---
  decoMint: '#9CCBB6',
  decoFlamingo: '#E59A92',
  decoButter: '#E9D08E',
  decoSky: '#98BFD3',
  decoPeach: '#EBB18A',
  decoLilac: '#B5A6CC',
  decoTrim: '#EEE5D0',
  decoRoof: '#7A5A50',
  decoRoofB: '#4F6168',
  glass: '#2F4656',
  glassLit: '#FFD98A',
  door: '#3B2E2A',

  // --- Neon and bulbs (unlit) ---
  neonPink: '#FF5FA2',
  neonAqua: '#3FE8E0',
  neonYellow: '#FFD24A',
  neonOrange: '#FF8A3C',
  neonRed: '#FF4B3E',
  neonGreen: '#7CF27A',
  neonViolet: '#B98CFF',
  neonWhite: '#FFF3D6',
  bulbWarm: '#FFE2A0',

  // --- Beach shacks: faded board, tin roofs ---
  shackTeal: '#5FA39B',
  shackCoral: '#D7796A',
  shackMustard: '#D6A741',
  shackBlue: '#6F9CC0',
  shackCream: '#E1D4B3',
  shackRed: '#B5523F',
  shackGreen: '#7FA06A',
  tinRust: '#9A5A3C',
  tinTeal: '#4E7F7C',
  tinGrey: '#8D9499',
  tinRed: '#A2463D',

  // --- Awning and canopy stripes ---
  stripeRed: '#C8433A',
  stripeWhite: '#EDE5D4',
  stripeBlue: '#3C78A8',
  stripeYellow: '#E4B73A',
  stripeTeal: '#2F9C95',
  stripePink: '#E57F9E',

  // --- Arcade and souvenir fronts ---
  arcCoral: '#D76C5B',
  arcMustard: '#D7A53B',
  arcTeal: '#3E8E8A',
  arcCream: '#E4D6B2',
  arcPink: '#D78AA0',
  arcNavy: '#2D4466',
  signBoard: '#2A2530',
  roofDeck: '#5A5753',
  roofUnit: '#8B8E90',

  // --- Planting ---
  palmFrond: '#4F8F4A',
  duneGrass: '#A6A65E',
  hedge: '#4C7A4A',

  // --- Rides: enamel over steel, white-painted lumber ---
  rideWhite: '#E7E0CE',
  rideRed: '#C6423B',
  rideBlue: '#2F6FA8',
  rideYellow: '#E2B33A',
  rideTeal: '#35A39A',
  ridePink: '#DE779A',
  trackWood: '#D6CDB9',
  trackRail: '#6A4A3A',
  horseWhite: '#EDE7DA',
  horseTan: '#C99B6A',
  horseGrey: '#9A9CA3',
  horseBlack: '#3A3438',

  // Instanced parts are painted white and tinted per instance (gondolas, horses).
  tintWhite: '#FFFFFF',
  tintGrey: '#B4B4B4',

  // --- Beach block ---
  guardRed: '#C9402F',
  guardWhite: '#EBE4D2',
  net: '#E6DFCD',
  surfA: '#F2734B',
  surfB: '#3FB6C8',
  surfC: '#F3C846',
  surfD: '#E86AA0',
  surfE: '#EDE6D4',

  // --- The surf shop's shark ---
  sharkGrey: '#6E808E',
  sharkBelly: '#E2E0D8',
  sharkMouth: '#8E2B2B',
  tooth: '#F4EFE2',
  eye: '#1B1B20',

  // --- Ice cream ---
  waffle: '#D09A55',
  waffleDark: '#A9743A',
  scoopPink: '#EE9AB0',
  scoopMint: '#A6DCBB',
  scoopVanilla: '#F1E4BD',
  scoopChoc: '#7A5038',
  cherry: '#C92A3A',
  kioskPink: '#E79AB0',
  kioskCream: '#EEE4CE',

  // --- Mini golf ---
  felt: '#4E9A58',
  feltDark: '#3F8249',
  golfKerb: '#D6CBB2',
  cup: '#22201F',
  millWall: '#E1D5B8',
  millRoof: '#A2463D',
  golfBall: '#EEEBE2',
  tee: '#E0773A',
});
