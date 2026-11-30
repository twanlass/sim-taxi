/**
 * The popcorn's cast: which models the loading screen pops (game/popcorn.js), in the order
 * `tools/popcorn.mjs` lays them out on the sprite sheet (`assets/loader/popcorn.webp`).
 *
 * Shared by the two so a sprite cannot land in one cell and be read out of another. Adding a model
 * is a row here, a `build` for it in tools/popcorn/bake.js, and a re-bake. Imports nothing, because
 * the boot chunk carries it and the boot chunk has to stay small.
 */
export const SPRITES = [
  'taxi', 'car', 'truck', 'police', 'convertible', 'westfalia',
  'firetruck', 'garbage', 'robotaxi', 'racer', 'ltrain',
  'tug', 'barge', 'barge-cargo', 'rider', 'food', 'donut-order',
  'parcel', 'tree', 'tower', 'plane',
];

/** Columns on the sheet; rows follow from the count. */
export const SHEET_COLS = 6;
/** One cell's side on the sheet, px. Drawn at `POP_PX` CSS px, so 2x on a phone. */
export const CELL_PX = 192;
export const POP_PX = 96;
