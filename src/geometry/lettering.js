import * as THREE from 'three';
import { SIGN_GLYPHS } from './signglyphs.js';

// Flat words and the cards they are printed on, facing +z: the garage's signs (geometry/garageroom.js) and
// the taxi's license plate (geometry/streettaxi.js). Only the letters in signglyphs.js, or in the set handed in:
// the police station's name (city/policestation.js) is in the logo's, which has the P.

const outline = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));

/** `text` as a flat face, its middle at the origin, `cap` tall and squeezed to `max` wide. */
export function lettering(text, cap, max = Infinity, glyphs = SIGN_GLYPHS) {
  const gap = 0.13;
  const space = 0.34;
  const wide = [...text].reduce((w, ch) => w + (ch === ' ' ? space : glyphs[ch].w) + gap, -gap);
  const sx = Math.min(cap, max / wide);
  const out = [];
  let pen = -wide / 2;
  for (const ch of text) {
    if (ch === ' ') { pen += space + gap; continue; }
    const { w, contours } = glyphs[ch];
    const [outer, ...holes] = contours.map(outline);
    // Whichever way the font runs, the outline goes round one way and its holes the other.
    if (THREE.ShapeUtils.area(outer) < 0) outer.reverse();
    for (const h of holes) if (THREE.ShapeUtils.area(h) > 0) h.reverse();
    const all = [...outer, ...holes.flat()];
    for (const tri of THREE.ShapeUtils.triangulateShape(outer, holes)) {
      for (const i of tri) out.push((pen + all[i].x) * sx, (all[i].y - 0.5) * cap, 0);
    }
    pen += w + gap;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}

/** A flat face with rounded corners. */
export function card(w, h, r = 0) {
  const s = new THREE.Shape();
  const x = w / 2;
  const y = h / 2;
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  return new THREE.ShapeGeometry(s, 3);
}
