import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { BILLBOARD } from './camera.js';
import { noteGeometries } from './boombox.js';

// The roof goose's squawk, drawn (game/goose.js): the boom box's own music notes flung out of its bill at
// whatever it is shouting at, and rings of noise going out ahead of them. Tyler, 2026-12-24: "sound notes
// could come out of the mouth (steal the ones from our boom box)".
//
// Opaque and gone by shrinking, for the reason the boom box gives: a note is three overlapping shapes.

const NOTE_EVERY = 0.055;    // s
const NOTE_LIFE = 0.85;
const NOTE_POOL = 16;
const NOTE_SIZE = 1.5;       // the boom box's are 1.15: these have to be read going past at Loco
const NOTE_SPEED = 13;       // u/s, on top of the taxi's own
const NOTE_FAN = 0.5;        // rad either side
const RING_EVERY = 0.16;
const RING_LIFE = 0.42;
const RING_POOL = 5;
const RING_SPEED = 17;
const Z = new THREE.Vector3(0, 0, 1);

export function createSquawk(scene) {
  const group = new THREE.Group();
  group.name = 'squawk';
  scene.add(group);
  const geometries = noteGeometries();
  const materials = [PALETTE.musicNoteA, PALETTE.musicNoteB].map((tint) => unlitMaterial({ color: tint }));
  const make = (name, geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.visible = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    return { mesh, t: Infinity, p: new THREE.Vector3(), v: new THREE.Vector3(), tilt: 0 };
  };
  const notes = Array.from({ length: NOTE_POOL }, (_, n) => make(`squawk-note-${n}`, geometries[n % 2], materials[(n >> 1) % 2]));
  const ringGeometry = new THREE.TorusGeometry(1, 0.075, 6, 40);
  const ringMaterial = unlitMaterial({ color: PALETTE.taxiSign });
  const rings = Array.from({ length: RING_POOL }, (_, n) => make(`squawk-ring-${n}`, ringGeometry, ringMaterial));
  const spin = new THREE.Quaternion();
  const side = new THREE.Vector3();
  let nextNote = 0;
  let nextRing = 0;
  let k = 0;

  const free = (pool) => pool.find((s) => s.t === Infinity);

  /** @param from  `{ at, way, carry }` while it is squawking: the bill, where it points, the taxi's velocity. */
  function update(dt, from = null) {
    if (from) {
      nextNote -= dt;
      nextRing -= dt;
      const note = nextNote <= 0 && free(notes);
      if (note) {
        nextNote = NOTE_EVERY;
        k += 1;
        // Fanned by turns rather than at random, so they never come out in a clump.
        const fan = (((k * 0.618) % 1) * 2 - 1) * NOTE_FAN;
        side.set(-from.way.z, 0, from.way.x).normalize();
        note.t = 0;
        note.p.copy(from.at);
        note.v.copy(from.way).multiplyScalar(Math.cos(fan)).addScaledVector(side, Math.sin(fan));
        note.v.y += 0.12 + 0.2 * ((k * 0.37) % 1);
        note.v.multiplyScalar(NOTE_SPEED).add(from.carry);
        note.tilt = fan;
      }
      const ring = nextRing <= 0 && free(rings);
      if (ring) {
        nextRing = RING_EVERY;
        ring.t = 0;
        ring.p.copy(from.at);
        ring.v.copy(from.way).multiplyScalar(RING_SPEED).add(from.carry);
        ring.mesh.quaternion.setFromUnitVectors(Z, from.way);
      }
    } else nextNote = nextRing = 0;

    for (const s of notes) {
      if (s.t === Infinity) continue;
      s.t += dt;
      if (s.t >= NOTE_LIFE) { s.t = Infinity; s.mesh.visible = false; continue; }
      s.v.multiplyScalar(Math.exp(-dt * 1.7));
      s.p.addScaledVector(s.v, dt);
      const u = s.t / NOTE_LIFE;
      const pop = Math.min(1, s.t / 0.1) * (1 + 0.3 * Math.sin(Math.min(1, s.t / 0.18) * Math.PI));
      s.mesh.visible = true;
      s.mesh.position.copy(s.p);
      s.mesh.scale.setScalar(NOTE_SIZE * pop * (u > 0.65 ? 1 - (u - 0.65) / 0.35 : 1));
      s.mesh.quaternion.copy(BILLBOARD).multiply(spin.setFromAxisAngle(Z, s.tilt * 0.6 + Math.sin(s.t * 16) * 0.3));
    }
    for (const s of rings) {
      if (s.t === Infinity) continue;
      s.t += dt;
      if (s.t >= RING_LIFE) { s.t = Infinity; s.mesh.visible = false; continue; }
      s.p.addScaledVector(s.v, dt);
      const u = s.t / RING_LIFE;
      s.mesh.visible = true;
      s.mesh.position.copy(s.p);
      // Wider as it goes, and thinner to nothing: the tube is scaled with the ring, so it fades by itself.
      const wide = 0.35 + 1.9 * u;
      s.mesh.scale.set(wide, wide, 1 - u);
    }
  }

  return {
    group, update,
    reset() { for (const s of [...notes, ...rings]) { s.t = Infinity; s.mesh.visible = false; } },
  };
}
