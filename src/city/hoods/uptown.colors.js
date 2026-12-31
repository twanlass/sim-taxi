// Uptown's colours. Kept out of src/palette.js while seven kits are being written side by side
// (concurrent edits to one file get lost); the lead folds this into the palette's
// `// --- hood:uptown ---` section afterwards. The kit reads them through `c(name)` (uptown-kit.js),
// which throws on a name that is not here.
//
// The value rule for the hood: pale warm stone and dark slate, so a wall always sits well over its
// roof and the gold, the awnings and the lit glass are the only saturated things on a street.
export const COLORS = Object.freeze({
  // --- Stone and wall: limestone first, then the painted and brick fronts of the shop rows ------
  limestone: '#D6C9AE',
  limestoneDark: '#B5A68A',
  limestoneLight: '#E6DCC6',
  marble: '#DEDAD0',
  marbleVein: '#BEB9AE',
  granite: '#6B6864',
  cream: '#E0D2B4',
  blush: '#D3AC9B',
  sage: '#A3B094',
  powder: '#A4B4C2',
  butter: '#E2C98A',
  charcoal: '#42424A',
  brick: '#8C4A39',
  brickDeep: '#6D382E',
  decoTeal: '#2F6E6A',
  decoRose: '#C48F7E',
  decoSand: '#DCC7A0',
  decoBand: '#F0E6D0',

  // --- Roofs: slate, verdigris copper, lead; a wall never shares its roof's value ---------------
  slate: '#474C58',
  slateDark: '#353943',
  copper: '#5C9C8A',
  copperDark: '#3E7767',
  lead: '#7E858C',
  roofDeck: '#5A5C62',
  roofGravel: '#8B877E',

  // --- Metal ------------------------------------------------------------------------------------
  gold: '#D8A838',
  brass: '#B4862C',
  iron: '#25252A',
  chrome: '#C4CAD0',
  bronze: '#6E5A3C',

  // --- Glass: by day a dark pane; `glassSheet` is the see-through roof and showroom wall --------
  glassDark: '#27384A',
  glassMid: '#3F5D74',
  glassSky: '#7FA9C0',
  glassSheet: '#BFE0EA',
  glassGreen: '#3F6E6C',

  // --- What is lit (unlit meshes the bloom picks up) --------------------------------------------
  glowWindow: '#F7BC62',
  glowWarm: '#FFDC96',
  glowShop: '#FFE9B8',
  glowWhite: '#FFF3D6',
  glowGold: '#FFC23E',
  glowPink: '#FF8BAA',
  glowRed: '#FF5A4A',
  glowBlue: '#9AD8FF',

  // --- Awnings, canopies, carpet, cloth ---------------------------------------------------------
  awnGreen: '#2C5A4C',
  awnBurgundy: '#782131',
  awnNavy: '#26345C',
  awnBlack: '#232327',
  awnCream: '#EDE3CC',
  awnGold: '#C9A04A',
  carpet: '#A0182A',
  carpetEdge: '#C9A04A',
  rope: '#8A1C2A',
  flagRed: '#B8242E',
  flagBlue: '#27408C',
  flagGold: '#E0B040',
  flagCream: '#EFE7D2',
  bannerA: '#B8242E',
  bannerB: '#27408C',
  bannerC: '#D8A838',

  // --- Ground: plaza stone, drives, lawns, hedges and beds --------------------------------------
  paveLight: '#C6BDA9',
  paveMid: '#A69D8C',
  paveDark: '#877F72',
  paveRose: '#B38C7E',
  drive: '#5A5A60',
  gravel: '#C8BA9A',
  lawn: '#5F8E4E',
  hedge: '#3C6838',
  hedgeDark: '#2E5230',
  topiary: '#447A3E',
  soil: '#4A3A2C',
  planter: '#5C5750',
  bloomRose: '#D8607A',
  bloomWhite: '#EFE8D8',
  bloomGold: '#E3B23C',

  // --- People and their props -------------------------------------------------------------------
  skin: '#D9A47C',
  skinDeep: '#84543A',
  livery: '#7A1F2B',
  liveryTrim: '#D8A838',
  hat: '#1F1F24',
  trouser: '#2A2A32',
  luggage: '#6A4630',
  luggageB: '#2F4A5C',
  valet: '#2A3A56',

  // --- The showroom's cars and the museum's mobile ----------------------------------------------
  carRed: '#B01F2A',
  carSilver: '#B9BEC4',
  carBlue: '#1F3C8C',
  carCream: '#E6DCC0',
  tyre: '#1A1A1D',
  carGlass: '#1F2D3A',
  mobileRed: '#D23A2A',
  mobileYellow: '#E8B92E',
  mobileBlue: '#2A56A8',
  mobileBlack: '#1E1E22',
  dropPale: '#DDF0F6',
  poster: '#3A2A4A',
});
