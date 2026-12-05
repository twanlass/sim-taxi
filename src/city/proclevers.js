import { MAT } from './procmat.js';

// The procedural surfaces' levers (city/procmat.js), grouped by material: the ⚙️ Shaders tab and
// the in-world material editor (game/matedit.js) both build their sliders from this list, so a
// lever added here shows up in both. Each entry is [key, label, min, max, step].
export const PROC_GROUPS = [
  ['Brick', [
    ['brickH', 'Brick course height', 0.15, 1.2, 0.01],
    ['brickL', 'Brick length', 0.3, 3, 0.01],
    ['mortar', 'Mortar width', 0, 0.25, 0.005],
    ['mortarTone', 'Mortar lightness', 0.6, 1.6, 0.01],
    ['brickJitter', 'Brick tone jitter', 0, 0.3, 0.005],
    ['accent', 'Dark brick share', 0, 1, 0.01],
    ['accentTone', 'Dark brick tone', 0.5, 1, 0.01],
  ]],
  ['Concrete', [
    ['board', 'Concrete board height', 0.1, 3, 0.01],
    ['seam', 'Concrete seam tone', 0.5, 1.2, 0.01],
    ['seamW', 'Concrete seam width', 0, 0.3, 0.005],
    ['boardTone', 'Board tone jitter', 0, 0.3, 0.005],
    ['panel', 'Formwork panel width', 0.5, 8, 0.05],
    ['tie', 'Tie holes', 0, 1, 0.01],
    ['mottle', 'Concrete mottle', 0, 0.4, 0.005],
  ]],
  ['Cast concrete', [
    ['castPanel', 'Control joint spacing', 0.5, 10, 0.05],
    ['castJoint', 'Joint width', 0, 0.3, 0.005],
    ['castJointTone', 'Joint tone', 0.4, 1.2, 0.01],
    ['castJitter', 'Pour tone jitter', 0, 0.3, 0.005],
    ['castMottle', 'Pour cloudiness', 0, 0.4, 0.005],
    ['castLift', 'Lift lines', 0, 0.4, 0.01],
    ['castPits', 'Bug holes', 0, 1, 0.01],
  ]],
  ['Sandstone', [
    ['stoneH', 'Stone course height', 0.2, 2, 0.01],
    ['stoneL', 'Stone block length', 0.4, 4, 0.01],
    ['stoneJoint', 'Stone joint width', 0, 0.3, 0.005],
    ['stoneJointTone', 'Stone joint lightness', 0.6, 1.6, 0.01],
    ['stoneJitter', 'Stone tone jitter', 0, 0.3, 0.005],
  ]],
  ['Plaster', [
    ['stuccoMottle', 'Stucco cloud', 0, 0.4, 0.005],
    ['streak', 'Rain streaks', 0, 0.5, 0.01],
    ['streakScale', 'Streak frequency', 0.3, 6, 0.05],
  ]],
  ['Metal cladding', [
    ['panelW', 'Cladding panel width', 0.3, 4, 0.05],
    ['panelH', 'Cladding panel height', 0.3, 5, 0.05],
    ['panelSeam', 'Cladding seam tone', 0.3, 1.2, 0.01],
    ['panelJitter', 'Cladding tone jitter', 0, 0.3, 0.005],
  ]],
  ['Flat roofs', [
    ['sheetW', 'Roof sheet width', 0.3, 4, 0.05],
    ['sheetSeam', 'Roof seam lightness', 0.6, 1.6, 0.01],
    ['sheetJitter', 'Roof sheet jitter', 0, 0.3, 0.005],
    ['gravel', 'Roof gravel', 0, 0.5, 0.01],
  ]],
  ['Clay tile roofs', [
    ['tileRow', 'Roof tile course', 0.1, 1, 0.01],
    ['tileW', 'Roof tile width', 0.1, 1.5, 0.01],
    ['tileShade', 'Roof tile lap shadow', 0, 0.6, 0.01],
    ['tileJitter', 'Roof tile jitter', 0, 0.3, 0.005],
  ]],
  ['Standing seam roofs', [
    ['seamGap', 'Standing seam spacing', 0.3, 2, 0.01],
    ['seamLight', 'Seam lit side', 0.8, 1.6, 0.01],
    ['seamDark', 'Seam shadow side', 0.4, 1.1, 0.01],
  ]],
  ['Shingle roofs', [
    ['shingleRow', 'Shingle course', 0.1, 1, 0.01],
    ['shingleTab', 'Shingle tab width', 0.1, 1.5, 0.01],
    ['shingleJitter', 'Shingle tone jitter', 0, 0.4, 0.005],
  ]],
  ['Paving', [
    ['slab', 'Paving slab size', 0.3, 4, 0.05],
    ['slabJoint', 'Paving joint width', 0, 0.4, 0.005],
    ['slabJointTone', 'Paving joint tone', 0.5, 1.3, 0.01],
    ['slabJitter', 'Paving slab jitter', 0, 0.3, 0.005],
  ]],
  ['Lawn', [
    ['stripe', 'Lawn stripe width', 0.3, 5, 0.05],
    ['stripeAmt', 'Lawn stripe contrast', 0, 0.3, 0.005],
    ['lawnPatch', 'Lawn patchiness', 0, 0.4, 0.005],
    ['lawnPatchScale', 'Lawn patch frequency', 0.03, 1, 0.01],
    ['clump', 'Lawn clumps', 0, 0.5, 0.01],
  ]],
  ['Asphalt', [
    ['crackCell', 'Asphalt crack spacing', 0.8, 10, 0.05],
    ['crackW', 'Asphalt crack width', 0, 0.5, 0.005],
    ['crackTone', 'Asphalt crack tone', 0.2, 1, 0.01],
    ['crackAmt', 'Asphalt cracked share', 0, 1, 0.01],
    ['speck', 'Asphalt aggregate', 0, 0.4, 0.005],
    ['binder', 'Asphalt binder tone', 0.6, 1.2, 0.01],
    ['patchAmt', 'Asphalt patch share', 0, 1, 0.01],
    ['patchTone', 'Asphalt patch tone', 0.5, 1.2, 0.01],
    ['patchCell', 'Asphalt patch grid', 2, 20, 0.1],
  ]],
  ['Foliage', [
    ['leafSize', 'Leaf clump size', 0.15, 2, 0.01],
    ['leafDepth', 'Clump crevice darkness', 0, 0.6, 0.01],
    ['leafLight', 'Clump top lift', 0, 0.5, 0.01],
    ['leafSpeck', 'Leaf speckle', 0, 0.4, 0.005],
    ['leafUnder', 'Underside shade', 0, 0.6, 0.01],
  ]],
  ['Flowers', [
    ['bloomCell', 'Bloom spacing', 0.1, 1.2, 0.01],
    ['bloomFill', 'Bloom size', 0.1, 1, 0.01],
    ['bloomCover', 'Bloom share', 0, 1, 0.01],
    ['bloomSkirt', 'Leafy rim', -0.2, 0.9, 0.01],
    ['bloomShade', 'Bloom heart shading', 0, 0.6, 0.01],
  ]],
  ['Weathering', [
    ['splotch', 'Splotches', 0, 0.6, 0.01],
    ['splotchScale', 'Splotch frequency', 0.05, 2, 0.01],
    ['grain', 'Grain', 0, 0.6, 0.01],
    ['grainScale', 'Grain frequency', 2, 60, 0.5],
  ]],
];

// Which section a material id tunes, and the name the editor's variant picker shows for it.
// The picker lists them in this order: None first, the rest alphabetical by label.
// "Concrete" is the board-formed one; "Cast concrete" is plain poured concrete.
export const MAT_VARIANTS = [
  [MAT.NONE, 'None (plain colour)', null],
  [MAT.ASPHALT, 'Asphalt', 'Asphalt'],
  [MAT.CONCRETE, 'Board-formed concrete', 'Concrete'],
  [MAT.BRICK, 'Brick', 'Brick'],
  [MAT.CAST, 'Cast concrete', 'Cast concrete'],
  [MAT.TILE, 'Clay tile roof', 'Clay tile roofs'],
  [MAT.ROOF, 'Flat roof', 'Flat roofs'],
  [MAT.FLOWER, 'Flower bed', 'Flowers'],
  [MAT.FOLIAGE, 'Foliage', 'Foliage'],
  [MAT.LAWN, 'Lawn', 'Lawn'],
  [MAT.PANEL, 'Metal cladding', 'Metal cladding'],
  [MAT.PAVING, 'Paving', 'Paving'],
  [MAT.STUCCO, 'Plaster', 'Plaster'],
  [MAT.ASHLAR, 'Sandstone', 'Sandstone'],
  [MAT.SHINGLE, 'Shingle roof', 'Shingle roofs'],
  [MAT.SEAM, 'Standing seam roof', 'Standing seam roofs'],
];
