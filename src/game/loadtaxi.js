/**
 * The loading taxi's sprite sheet (`tools/taxiloader.mjs` → assets/loader/taxi.webp), shared by the
 * bake and the loader so a frame cannot be drawn at one size and read out at another. Imports
 * nothing, because the boot chunk carries it and the boot chunk has to stay small.
 */
/** One frame's size on the sheet, px: the painted car on top, the primer car under it. */
export const SHEET_W = 720;
export const SHEET_FRAME_H = 560;
