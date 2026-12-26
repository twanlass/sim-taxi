// The kerb corners riders stand on and are dropped at: the game's own (`cornerFor` in game/fares.js),
// at every junction with somewhere to go, less the ones a building hides from the camera.
import { cornerFor, cornerSeen } from '../game/fares.js';
import { lineX, lineZ } from '../city/grid.js';

export function goalSpots(net) {
  const spots = [];
  for (const node of net.nodes) {
    if (node.gi == null || node.gj == null || (node.arms?.length ?? 0) < 3) continue;
    // A bent junction (the Y and the V) has moved off its lines, and its corner with it.
    if (Math.hypot(node.x - lineX(node.gi), node.z - lineZ(node.gj)) > 0.5) continue;
    if (!cornerSeen(node.gi, node.gj)) continue;
    spots.push({ ...cornerFor(node.gi, node.gj), i: node.gi, j: node.gj });
  }
  return spots;
}
