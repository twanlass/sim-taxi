/**
 * The game's banknote, printed: **the one drawing of it**. The pile beside the cash counter
 * (game/cashstack.js) and the notes a robbery sheds in the street (game/cashtrail.js) both wear it, so
 * they are visibly the same money (Tyler, 2026-12-28), and a new design changes everywhere at once.
 *
 * The native app has pictures of this rather than a drawing of its own: the counter's pile reads
 * `bill-sheet` (tools/uiassets.mjs --only bill) and the street's notes the copy in the kit
 * (tools/kitgraft.mjs --swap cashtrail-notes,cashtrail-bundles). Run both after a change here.
 */

import { PALETTE } from '../palette.js';

// The printed note's texture: 2.17:1 like the note, and about twice the pixels it is drawn at on a
// 3x phone, so it minifies cleanly.
export const BILL_TEX_W = 288;
export const BILL_TEX_H = 132;

/** One side of a note, printed. `back` is the plain green side a tumbling note flashes. */
export function drawBill(back, scale = 1) {
  const c = document.createElement('canvas');
  c.width = BILL_TEX_W * scale;
  c.height = BILL_TEX_H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const { billPaper: paper, billTint: tint, billInk: ink } = PALETTE;
  g.fillStyle = paper;
  g.fillRect(0, 0, BILL_TEX_W, BILL_TEX_H);
  // The frame: a heavy band inside a paper margin. The margin is what separates one note from the
  // next in the pile, and the band is most of what shows of the ones below.
  g.strokeStyle = ink;
  g.lineWidth = 11;
  g.strokeRect(15, 15, BILL_TEX_W - 30, BILL_TEX_H - 30);
  g.fillStyle = tint;
  g.fillRect(27, 27, BILL_TEX_W - 54, BILL_TEX_H - 54);
  // A number in each corner, on paper.
  g.font = '700 40px "Space Grotesk", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [x, y] of [[46, 40], [BILL_TEX_W - 46, 40], [46, BILL_TEX_H - 38], [BILL_TEX_W - 46, BILL_TEX_H - 38]]) {
    g.fillStyle = paper;
    g.beginPath();
    g.ellipse(x, y, 23, 20, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = ink;
    g.fillText('$', x, y + 2);
  }
  // The portrait: a paper oval ringed in ink, with a head and shoulders in it (or the back's big $).
  g.beginPath();
  g.ellipse(BILL_TEX_W / 2, BILL_TEX_H / 2, 45, 50, 0, 0, Math.PI * 2);
  g.fillStyle = paper;
  g.fill();
  g.lineWidth = 7;
  g.stroke();
  g.fillStyle = ink;
  if (back) {
    g.font = '700 86px "Space Grotesk", system-ui, sans-serif';
    g.fillText('$', BILL_TEX_W / 2, BILL_TEX_H / 2 + 5);
  } else {
    g.save();
    g.beginPath();
    g.ellipse(BILL_TEX_W / 2, BILL_TEX_H / 2, 42, 47, 0, 0, Math.PI * 2);
    g.clip();
    g.beginPath();
    g.ellipse(BILL_TEX_W / 2, BILL_TEX_H / 2 - 12, 18, 21, 0, 0, Math.PI * 2);
    g.ellipse(BILL_TEX_W / 2, BILL_TEX_H / 2 + 50, 36, 34, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  return c;
}

/** Calls `redraw` once the game's own face is in, which can be after the first note is drawn. */
export function onBillFont(redraw) {
  document.fonts?.load?.('700 40px "Space Grotesk"').then(redraw, () => {});
}

// --- The sheet: everything a note or a bundle in the world is printed with, on one texture -------

/** Rows of the sheet, in px from the top. The gaps are paper, so a small mip bleeds paper into paper. */
const GAP = 16;
const ROWS = {
  face: [0, BILL_TEX_H],
  back: [BILL_TEX_H + GAP, 2 * BILL_TEX_H + GAP],
  // The side of a stack: the cut edges of the notes in it.
  edge: [2 * BILL_TEX_H + 2 * GAP, 2 * BILL_TEX_H + 2 * GAP + 40],
  // Pure white, for whatever wears its vertex colour alone (a bundle's paper band).
  blank: [2 * BILL_TEX_H + 3 * GAP + 40, 384],
};
export const BILL_SHEET_W = BILL_TEX_W;
export const BILL_SHEET_H = 384;

/**
 * Where a part of the sheet is, as `(u, v)` across that part (v up, as three's planes have it).
 * `blank` answers its middle for everything, so no mip of it reaches the paper beside it.
 */
export function billUV(part, u, v) {
  const [top, bottom] = ROWS[part];
  if (part === 'blank') return [0.5, 1 - (top + bottom) / 2 / BILL_SHEET_H];
  return [u, 1 - (bottom - v * (bottom - top)) / BILL_SHEET_H];
}

/** Draws the sheet, onto `canvas` when it is given one to redraw, at `scale` times its size. */
export function drawBillSheet(canvas = document.createElement('canvas'), scale = 1) {
  canvas.width = BILL_SHEET_W * scale;
  canvas.height = BILL_SHEET_H * scale;
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = PALETTE.billPaper;
  g.fillRect(0, 0, BILL_SHEET_W, BILL_SHEET_H);
  g.drawImage(drawBill(false, scale), 0, ROWS.face[0], BILL_TEX_W, BILL_TEX_H);
  g.drawImage(drawBill(true, scale), 0, ROWS.back[0], BILL_TEX_W, BILL_TEX_H);
  const [top, bottom] = ROWS.edge;
  const line = (bottom - top) / 10;
  g.fillStyle = PALETTE.billTint;
  for (let k = 0; k < 5; k += 1) g.fillRect(0, top + (2 * k + 0.5) * line, BILL_SHEET_W, line);
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, ROWS.blank[0], BILL_SHEET_W, BILL_SHEET_H - ROWS.blank[0]);
  return canvas;
}
