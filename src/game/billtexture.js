import * as THREE from 'three';
import { drawBillSheet, onBillFont } from './billart.js';

export { billUV } from './billart.js';

let texture = null;

/**
 * The banknote's sheet (game/billart.js) as the one texture everything in the world printed with it
 * shares. Null without a page: the headless tools build the meshes and never draw them.
 */
export function billTexture() {
  if (texture || typeof document === 'undefined') return texture;
  const canvas = drawBillSheet();
  texture = new THREE.CanvasTexture(canvas);
  texture.name = 'bill-sheet';
  texture.colorSpace = THREE.SRGBColorSpace;
  // A note is a tenth of its sheet's width at play zoom and seen at 33 degrees.
  texture.anisotropy = 4;
  onBillFont(() => {
    drawBillSheet(canvas);
    texture.needsUpdate = true;
  });
  return texture;
}
