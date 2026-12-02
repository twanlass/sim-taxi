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

/**
 * How big each model is drawn, against a car at 1. The bake fits every model to its own cell, so a
 * barge and a donut come off the sheet the same size; this puts them back in proportion (Tyler,
 * 2026-12-02: "boats should be big"). Compressed, not true to life: at real scale a 70-px barge
 * leaves the donut at a few pixels, so the small things sit at about half a car and the biggest
 * at under twice one.
 */
export const SPRITE_SCALE = {
  taxi: 1, car: 0.95, truck: 1.2, police: 1, convertible: 0.95, westfalia: 1,
  firetruck: 1.35, garbage: 1.25, robotaxi: 1.05, racer: 1, ltrain: 1.7,
  tug: 1.4, barge: 1.8, 'barge-cargo': 1.8, rider: 0.6, food: 0.5, 'donut-order': 0.5,
  parcel: 0.5, tree: 1.15, tower: 1.6, plane: 1.35,
};

/** Columns on the sheet; rows follow from the count. */
export const SHEET_COLS = 6;
/** One cell's side on the sheet, px. Drawn at `POP_PX` CSS px, so 2x on a phone. */
export const CELL_PX = 192;
export const POP_PX = 96;
