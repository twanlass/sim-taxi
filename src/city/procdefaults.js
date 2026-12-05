// The procedural surfaces' default levers (city/procmat.js), on their own with no imports, so a
// page that must stay light can read them without pulling in TSL: the splash's asphalt patch
// (game/splash.js) is built before the game is imported, on its own WebGL renderer, and draws the
// same asphalt from these numbers in GLSL.
export const PROC_DEFAULTS = {
  // Brick, in world units at scale 1.
  // Bold on purpose (Tyler, 2026-12-04: "Go bold so we can see it!"). The first cut's 0.08 joint
  // was 1.3px at play zoom, under `fadePx`, so it faded to its average and the wall read flat.
  brickH: 0.3, // course height (~5px at play zoom); Tyler's look, 2026-12-04
  brickL: 1.3, // brick length
  mortar: 0.15, // joint width (~2.4px at play zoom, so it survives the fade)
  mortarTone: 1.45, // mortar as a multiplier on the brick colour (>1 = lighter)
  brickJitter: 0.12, // per-brick tone wander, ±
  accent: 0.25, // share of bricks drawn darker
  accentTone: 0.76, // how much darker
  // Concrete.
  board: 0.9, // board-form height: one horizontal seam per board
  seam: 0.68, // seam darkness, as a multiplier
  seamW: 0.13, // seam width (was a fixed 0.05: under a pixel at play zoom, so it faded out)
  boardTone: 0.1, // per-board tone wander, ±
  panel: 3.2, // formwork panel width: a vertical joint every panel
  tie: 0.9, // tie-hole darkness (0 = off), a dot pair per panel per board
  mottle: 0.12, // low-frequency cloudiness
  // Cast concrete: plain poured concrete, no boards. Control joints on a big grid, a cloudy pour,
  // lift lines where one pour sat on the last, and sparse bug holes. The generic concrete for
  // anything that is not meant to read as formwork (Tyler, 2026-12-04, on the bridges).
  castPanel: 4.7, // control joint spacing
  castJoint: 0, // joint width
  castJointTone: 0.78, // joint darkness, as a multiplier
  castJitter: 0.05, // per-pour tone wander, ±
  castMottle: 0.065, // cloudiness of the pour
  castLift: 0.1, // lift-line darkening (0 = off), one every half panel
  castPits: 0.29, // bug holes: sparse dark pits
  // Ashlar (the tan family): big dressed stone blocks, joints lighter than the stone.
  stoneH: 0.57, // course height
  stoneL: 0.93, // block length
  stoneJoint: 0.12, // joint width
  stoneJointTone: 1.2, // joint as a multiplier
  stoneJitter: 0.09, // per-block tone wander, ±
  // Stucco (the pale family): render with trowel cloud and rain streaks under every ledge.
  stuccoMottle: 0.185, // trowel cloudiness
  streak: 0, // rain-streak darkening
  streakScale: 2.2, // streaks per unit across the wall
  // Cladding (slate and glass curtain walls): metal panels with a dark seam round each.
  panelW: 1.6, // panel width
  panelH: 2.95, // panel height
  panelSeam: 0.78, // seam darkness
  panelJitter: 0.165, // per-panel tone wander, ±
  // Roofs: membrane sheets with light welded seams, and gravel.
  sheetW: 1.6, // sheet width
  sheetSeam: 0.82, // seam as a multiplier (>1 = lighter)
  sheetJitter: 0.145, // per-sheet tone wander, ±
  gravel: 0.1, // gravel speckle
  // Detail layers over any pattern.
  splotch: 0.02, // weathering stains
  splotchScale: 0.35, // their frequency, per unit
  grain: 0.0, // fine grain: sub-pixel at play zoom, so off unless pinched in
  grainScale: 18,
  // Mapping.
  sharp: 8, // triplanar blend sharpness (only read under ?mattri=blend)
  // Paving slabs, top-only on the pavements and park walks.
  // Tuned at play zoom in a 390x844 @2x frame (~15 device px a unit). At 1.4 / 0.12 / 0.8 the
  // joints were 1.8px and so faint the pavement read flat beside `?matground=classic`; a 0.16
  // joint is 2.4px, clear of `fadePx`, and the bigger slab keeps the grid from going busy.
  slab: 2.5, // slab size (~38 device px at play zoom); Tyler's look, 2026-12-05
  slabJoint: 0.16, // joint width (~2.4px at play zoom)
  slabJointTone: 0.72, // joint darkness, as a multiplier
  slabJitter: 0.09, // per-slab tone wander, ±
  // Lawn, top-only on the parks and medians. No blades: a blade is under a pixel at play zoom.
  // What reads at this scale is what a groundsman leaves: mowing stripes and patchy tone.
  // At 1.6 / 0.07 the stripes were only visible pinched in (24px bands at ±7% under the grass
  // tufts); 2.4 units (~36px) at ±11% reads at play zoom without turning the medians into barcode.
  stripe: 1.9, // mowing stripe width
  stripeAmt: 0.11, // their light/dark swing, ±
  lawnPatch: 0.08, // low-frequency patchiness, ±
  lawnPatchScale: 0.21, // its frequency, per unit
  clump: 0, // darker clover clumps
  // Asphalt, top-only on the road slab. Tuned at play zoom (~15 device px a unit), where a real
  // crack (a centimetre) is nothing: these are drawn the way the reference render draws them, as
  // a network of dark lines ~2.5px wide, and only across a share of the road so it reads as old
  // patches of street rather than crazy paving everywhere.
  crackCell: 1.6, // Voronoi cell size: the spacing of the network
  crackW: 0.17, // crack width (~2.5 device px at play zoom)
  crackTone: 0.42, // crack darkness, as a multiplier
  crackAmt: 0.24, // share of the road that is cracked
  speck: 0.16, // aggregate stones' lift (a stone is 1.5-3px at play zoom, so it reads as grain there)
  binder: 0.9, // the binder's tone under the specks, as a multiplier on the asphalt colour
  patchAmt: 0.24, // share of repair cells holding a patch
  patchTone: 1.2, // patch tone: above 1 the patches are paler than the road (Tyler, 2026-12-05); worn ones go the other way by half as much again
  patchCell: 8.4, // repair grid size
  // Pitched roofs, mapped onto the roof plane: x along the eaves, y down the fall line.
  tileRow: 0.36, // clay tile course, down the slope (~5px at play zoom)
  tileW: 0.42, // one tile across, so one barrel
  tileShade: 0.3, // how dark the overlap shadow at the foot of each course goes
  tileJitter: 0.1, // per-tile tone wander, ±
  seamGap: 0.75, // standing seam spacing (~11px at play zoom)
  seamLight: 1.28, // the seam's lit side, as a multiplier
  seamDark: 0.74, // its shadow side
  shingleRow: 0.32, // shingle course
  shingleTab: 0.55, // shingle tab width
  shingleJitter: 0.14, // per-tab granule tone, ±
  // Foliage, on every tree crown and flower-bed mound, sampled in 3D (city/procmat.js `foliage`).
  // A crown is 1.1-1.8 units across, so a 0.5 clump puts five or six over a tree: few enough to
  // read as lumps of leaves at play zoom (~8px each) and not as a speckle. The first cut's 0.2 / 0.1
  // crevice and lift came out at a mean of 0.8 levels of difference on a close crop of a park tree,
  // lost under the crown's own lighting; these (with the clump edge tightened to 0.38-0.62) measure 1.69
  // on the same crop (shot 30, `pond`), and are bold on purpose.
  leafSize: 0.21, // clump size
  leafDepth: 0.24, // how dark the crevices between clumps go
  leafLight: 0.18, // how much the clump tops are lifted
  leafSpeck: 0.235, // the finer leaf octave, ± (fades out by play zoom, comes in pinched)
  leafUnder: 0, // underside darkening, on the crown's own soft normal
  // Flowers, on the flower beds' mounds (city/procmat.js `flowers`). Sized off the octahedra they
  // replace: those were heads of radius 0.16-0.19 piled about twice over their disc, and a 0.32
  // cell at 0.55 fill gives discs of 0.13-0.20 covering ~57% of the bed, the rest leaves.
  bloomCell: 0.22, // scatter cell, one bloom at most per cell
  bloomFill: 0.55, // bloom radius as a share of the cell (up to 1: overlapping heads)
  bloomCover: 0.74, // share of cells with a bloom in them
  bloomSkirt: 0.67, // below this normal-y the mound stays leaves (the steep rim)
  bloomShade: 0.58, // heart-to-edge shading on each head
  fadePx: 0.25, // a feature narrower than this many pixels fades to its average
};

// Baked material colours from the Edit mode's colour picker (game/matedit.js): MAT name ->
// [sRGB hex, share of the builder's colour it replaces]. Empty is every surface on its own colour.
export const PROC_COLOR_DEFAULTS = {
  BRICK: ['#b2835c', 1],
};
