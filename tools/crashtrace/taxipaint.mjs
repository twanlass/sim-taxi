// The garage's chameleon paint (geometry/taxiparts.js `createChameleon`) on the real taxi, turned
// through two laps in uneven steps, some under the 0.06 radians it takes to repaint: the colours
// of the shell and of a lid on its hinge, a sample of vertices. The baked mesh (before any paint) is
// handed to the Swift side, as the app reads it off the kit.
import { createTaxiMesh } from '../../src/geometry/taxi.js';

export default function run(t) {
  const taxi = createTaxiMesh();
  const names = ['taxi-shell', 'taxi-hood-lid', 'taxi-boot-lid', 'taxi-door-right'];
  const meshes = names.map((name) => taxi.group.getObjectByName(name).geometry.attributes);
  const list = (a) => Array.from(a.array);
  t.input({ meshes: names.map((name, k) => ({ name, positions: list(meshes[k].position), normals: list(meshes[k].normal), colors: list(meshes[k].color) })) });
  let yaw = -7;
  for (let frame = 0; frame < 120; frame++) {
    if (frame === 5) taxi.setParts({ bar: 0, engine: 0, tyres: 0, cham: 1 });
    if (frame === 100) taxi.setParts({ bar: 0, engine: 0, tyres: 0, cham: 0 });
    yaw += frame % 3 ? 0.02 : 0.31;
    taxi.updatePaint(yaw);
    if (frame % 4 === 0 || frame === 5) {
      const out = [];
      for (const m of meshes) for (let i = 0; i < m.color.count; i += 97) out.push(m.color.getX(i), m.color.getY(i), m.color.getZ(i));
      t.emit(frame, { yaw }, { colors: out });
    }
  }
}
