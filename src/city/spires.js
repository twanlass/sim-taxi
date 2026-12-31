import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { METRO } from './grid.js';

// Roof masts on the metro's tallest towers (`?city=metro`): a lattice-thin radio mast with three
// yards and a red lamp, on about half of the towers that top `MIN_TOP`.
//
// This is the skyline the height cap does not allow. A tower's ceiling is `5 + centrality * 11`
// (buildings.js), 16 at the very middle, and the comment on it says why: anything taller hides the
// taxi behind it. So downtown cannot be made taller by making its buildings taller. A mast is
// height that hides nothing: 0.14 across, it covers a pixel of road. Downtown is the only hood
// whose towers reach `MIN_TOP`, so the masts mark it out from across the map without a hood test.
//
// `?spires=classic` (`SPIRES=classic` headless) leaves the roofs bare.

const CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('spires') === 'classic'
  : globalThis.process?.env?.SPIRES === 'classic';

export const SPIRES = METRO && !CLASSIC;

const MIN_TOP = 9;
const SHARE = 0.7;

export function planSpires(towers) {
  return towers
    .filter((t) => t.block && t.top >= MIN_TOP && hash01(t.cx * 0.71, t.cz * 1.37) < SHARE)
    .map((t) => {
      const k = hash01(t.cz * 0.53, t.cx * 0.29);
      // Off the roof's middle toward the far corner, where the plant and the tanks are not.
      return { x: t.cx - t.w * 0.16, z: t.cz - t.d * 0.16, y: t.top, h: 4 + k * 4 };
    });
}

export function createSpires(towers) {
  if (!SPIRES || !towers?.length) return null;
  const masts = planSpires(towers);
  if (!masts.length) return null;
  const steel = color('spireSteel');
  const red = color('spireRed');
  const solid = [];
  const lamps = [];
  for (const m of masts) {
    const rand = hash01(m.x, m.z);
    const add = (list, g) => { stampEntry(g, m.x, m.z, rand); list.push(g); };
    // A four-sided taper, 0.36 across at the foot: at play zoom (7.7 px a unit) a 0.1 pole is under
    // a pixel and the first cut of these could not be seen at all.
    const pole = new THREE.CylinderGeometry(0.1, 0.3, m.h, 4);
    pole.translate(m.x, m.y + m.h / 2, m.z);
    add(solid, bakeColor(pole, steel));
    // Banded red and white like an aircraft warning mast: two red sleeves.
    for (const f of [0.38, 0.72]) {
      const band = new THREE.CylinderGeometry(0.2, 0.24, m.h * 0.14, 4);
      band.translate(m.x, m.y + m.h * f, m.z);
      add(solid, bakeColor(band, red));
    }
    for (const [f, w] of [[0.3, 0.55], [0.55, 0.42], [0.8, 0.28]]) {
      const yard = new THREE.BoxGeometry(w * 2.4, 0.09, 0.09);
      yard.translate(m.x, m.y + m.h * f, m.z);
      add(solid, bakeColor(yard, steel));
    }
    const foot = new THREE.BoxGeometry(0.5, 0.22, 0.5);
    foot.translate(m.x, m.y + 0.11, m.z);
    add(solid, bakeColor(foot, steel));
    const lamp = new THREE.SphereGeometry(0.3, 6, 4);
    lamp.translate(m.x, m.y + m.h + 0.2, m.z);
    add(lamps, bakeColor(lamp, color('spireLamp')));
  }
  const mesh = new THREE.Mesh(mergeGeometries(solid.map((g) => (g.index ? g.toNonIndexed() : g)), false), propMaterial());
  mesh.name = 'spires';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const glow = new THREE.Mesh(mergeGeometries(lamps.map((g) => (g.index ? g.toNonIndexed() : g)), false), unlitMaterial({ vertexColors: true }));
  glow.name = 'spires-lamps';
  return { mesh, glow, masts, entrySites: masts.map((m) => ({ x: m.x, z: m.z, r: 1, rand: hash01(m.x, m.z) })) };
}
