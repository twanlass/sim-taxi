// game/clouds.js at the web's seed (`makeRng(runSeed + 277)`, main.js L839): ten minutes of drift
// (the wrap at ±LIMIT and its fade), then the setters the weather and the debug panel reach for.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createClouds, silhouetteTop, silhouetteBottom, screenOf, standoffFor } from '../../src/game/clouds.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const clouds = createClouds(scene, makeRng(t.RUN + 277));
  const sample = (frame) => t.emit(frame, {
    state: clouds.state,
    tint: [clouds.tint.r, clouds.tint.g, clouds.tint.b],
    sx: clouds.clouds.map((c) => c.sx),
    opacity: clouds.clouds.map((c) => (c.mesh.visible ? c.mesh.material.opacity : 0)),
    colour: clouds.clouds.map((c) => [c.mesh.material.color.r, c.mesh.material.color.g, c.mesh.material.color.b])[0],
    top: [-180, -60, 0, 45, 170].map((sx) => silhouetteTop(sx)),
    bottom: [-180, -60, 0, 45, 170].map((sx) => silhouetteBottom(sx)),
    screen: screenOf(3, 7, -11),
    standoff: [standoffFor(-40, 80), standoffFor(90, 76), standoffFor(-300, 100)],
    nodes: clouds.clouds.map((c) => t.node(c.mesh)),
  });
  let frame = 0;
  const step = (frames, every) => {
    for (let k = 0; k < frames; k++, frame++) {
      clouds.update(t.DT);
      if (frame % every === 0) sample(frame);
    }
  };
  sample(-1);
  step(36000, 600);                 // ten minutes at the default five clouds
  clouds.setCount(28); clouds.setSpeed(40);
  step(3600, 60);                   // the whole pool, fast: every cloud wraps
  clouds.setBand(4.5, 31); clouds.setOver(6);
  step(1200, 60);
  clouds.setLight(new THREE.Color(0.11, 0.2, 0.45), new THREE.Color(0.6, 0.42, 0.3));
  clouds.setCount(11.5); clouds.setSpeed(1);
  step(1200, 60);
}
