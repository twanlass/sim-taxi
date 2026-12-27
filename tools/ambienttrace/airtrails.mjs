// game/airtrails.js: the wind off the taxi's back corners. Three scripted flights, a roll each way at 60 and
// one at 30 frames a second, then played back as the highlight reel
// does, at its own times and from its own angles. The timeline is handed to the Swift side.
import * as THREE from 'three';
import { createAirTrails } from '../../src/game/airtrails.js';

export default function run(t) {
  const trails = createAirTrails(new THREE.Scene());
  const frames = [];
  let clock = 0;
  for (let frame = 0; frame < 420; frame++) {
    // A hair under a frame: 36 whole ones are exactly TRAIL_LIFE, and which side of it a point falls on
    // is then down to how each side reads a number out of the file.
    clock += (frame < 220 ? t.DT : t.DT * 2) * 0.997;
    const start = [40, 160, 260].findLast((s) => frame >= s) ?? null;
    const span = start === 260 ? 26 : 52;
    const u = start === null ? 1 : (frame - start) / span;
    const up = u < 1;
    const height = up ? 0.8 + 16 * u * (1 - u) : 0;
    const k = Math.min(1, Math.max(0, (u - 0.12) / 0.66));
    frames.push({
      t: clock, x: 12 + Math.sin(clock) * 0.2, z: -80 + clock * 33, yaw: -Math.PI / 2 + 0.05 * Math.sin(clock * 2),
      shownBarrel: up ? (start === 160 ? -1 : 1) * Math.PI * 2 * k : 0,
      shownLift: height, shownPitch: up ? 0.35 - 0.6 * u : 0, height, up,
    });
  }
  const dir = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const reel = Array.from({ length: 60 }, (_, k) => ({ t: 0.6 + k * 0.08, view: dir(k * 0.37, 0.2 + (k % 5) * 0.15) }));
  t.input({ frames, reel });
  const emit = (frame) => {
    const { position, color } = trails.mesh.geometry.attributes;
    t.emit(frame, { visible: trails.mesh.visible }, trails.mesh.visible ? {
      position: [...position.array], alpha: Array.from({ length: color.count }, (_, k) => color.getW(k)),
    } : null);
  };
  frames.forEach((f, frame) => {
    trails.update(f.t, {
      ...f, hopFrom: f.up ? 0 : null, hopBig: true, hopKind: null, airPlan: { phys: true }, stuntAir: f.height, crashed: false,
    });
    emit(frame);
  });
  reel.forEach((r, k) => {
    trails.draw(r.t, new THREE.Vector3(...r.view));
    emit(1000 + k);
  });
}
