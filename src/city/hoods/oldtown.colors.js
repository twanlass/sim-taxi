// Old Town's colours (city/hoods/oldtown.js reads them through `c(name)`). Kept beside the kit
// rather than in src/palette.js while seven kits were being written at once; the lead folds this
// into the palette's `// --- hood:oldtown ---` section.
export const COLORS = Object.freeze({
  // Plaster walls: limewash that has had a few centuries of weather. Warm, never white.
  plasterCream: '#D3C29C', plasterOchre: '#C39A55', plasterRose: '#B98372', plasterSage: '#98A286',
  plasterBlue: '#8799A3', plasterBone: '#CFC7B4', plasterRust: '#A85C3E', plasterMustard: '#B58A3C',
  // Half-timbering and joinery.
  timber: '#3A2A21', timberGrey: '#54463B', wood: '#7B5A3A', woodDark: '#4D3828',
  // Stone: the church, the gate, the keep, the arcades.
  stone: '#989083', stoneDark: '#746D62', stoneLight: '#B3AB99', stoneWarm: '#A69373', stoneMoss: '#7F8466',
  // Brick: the canal row and the brewery.
  brickRed: '#87452F', brickBrown: '#6B4836', brickDark: '#473834', brickOchre: '#A27447', brickPlum: '#6A3A3A',
  // Roofs: clay tile, slate, weathered copper, thatch.
  tile: '#97482F', tileDark: '#783828', tileOrange: '#AE5A34', slate: '#484D57', slateBlue: '#535D69',
  copper: '#6A9C88', copperDark: '#4F7C6C', thatch: '#A8905A',
  // Openings and trim.
  trim: '#DDD5C2', trimStone: '#C4BBA6', windowDark: '#272C35', windowLit: '#FFCB74', windowDim: '#E0A24E',
  doorGreen: '#33503E', doorRed: '#7B2A25', doorBlue: '#2D4561', doorOak: '#5A3A24', doorBlack: '#23211F',
  shutterGreen: '#3F5C48', shutterBlue: '#3D556E', shutterRed: '#7A342B', shutterGrey: '#5B5A55',
  // Shopfronts: awnings and hanging signs.
  awningRed: '#A23A2E', awningGreen: '#3F684A', awningCream: '#D9C795', awningBlue: '#3D5B80', awningMustard: '#C2923A',
  signGold: '#D2A23A', signBlack: '#24211E', signRed: '#8E2F28', signGreen: '#2F5A44',
  // Street metal and paving.
  iron: '#2A2C30', ironGreen: '#33483F', cobble: '#878074', cobbleDark: '#6F695F', cobbleLight: '#9F9788',
  // Planting that is not a tree: window boxes, lawns, earth.
  flowerRed: '#C23E38', flowerPink: '#D27895', flowerYellow: '#DDB237', flowerWhite: '#E6E0CF', leaf: '#4C7642',
  grass: '#6C8B4C', grassDark: '#5A7842', dirt: '#86694A', ivy: '#3F6238',
  // Stained glass and lamplight (unlit, so these are the colours the bloom sees).
  glassRuby: '#D8443C', glassSapphire: '#3F74D1', glassGold: '#F0B93A', glassEmerald: '#3FA66B',
  glassViolet: '#8A55C8', lamp: '#FFE0A0', bulbWarm: '#FFD98A', bulbRed: '#F0624A', bulbGreen: '#7FD08A',
  // The clock tower.
  clockFace: '#ECE3CB', clockFaceLit: '#FFF0C4', clockHand: '#1D1A17', clockNumeral: '#3A332C', bell: '#B5852C',
  // The market hall's iron and glass.
  marketIron: '#34544A', marketGlass: '#B4CFD3', marketGlassLit: '#E3F2D2',
  produceRed: '#B83A2E', produceOrange: '#D9862E', produceGreen: '#6E9A3E', produceYellow: '#D9BE4A', producePurple: '#6A3F6E',
  crate: '#9A7748',
  // Cloth: flags, banners, bunting, washing.
  bannerRed: '#A2302A', bannerBlue: '#2D4879', bannerGold: '#D4A438', bannerWhite: '#E2DBC9', bannerGreen: '#35684C',
  // The brewery, the windmill and the keep's props.
  barrel: '#77522F', barrelHoop: '#2E2A27', kettle: '#B4663A', sack: '#C9B588', hay: '#CDAA48',
  sail: '#E2DAC4', sailFrame: '#5C4530', millWhite: '#D8D0BC',
});
