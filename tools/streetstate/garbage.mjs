/**
 * game/garbage.js for the native port: where the bag piles stand (`planTrashPiles`, which reads the
 * sightline field, the lamps, the street props and the riders' corners, so it is baked), the lane
 * each is collected from, and the truck's own numbers out of geometry/garbage.js.
 */
export async function live(taxi, load) {
  const geo = await load('/src/geometry/garbage.js');
  const mod = await load('/src/game/garbage.js');
  const s = taxi.street;
  return {
    plan: taxi.garbage.piles.map((p) => ({
      x: p.x, z: p.z, lane: p.lane.id, s: p.s, stopS: p.stopS, laneKey: { d: p.laneKey.d, i: p.laneKey.i, j: p.laneKey.j },
    })),
    // What the plan kept off (main.js L2845), so a trace can plan it again under Node.
    keepOut: [
      ...s.lampSpots.map((p) => ({ x: p.x, z: p.z })),
      ...s.streetPropPlan.map((p) => ({ x: p.x, z: p.z, r: mod.PROP_KEEP_OUT })),
      ...(s.donutSite?.carPoints ?? []).map((p) => ({ x: p.x, z: p.z, r: mod.PROP_KEEP_OUT })),
    ],
    constants: {
      HOPPER_MOUTH: geo.HOPPER_MOUTH.toArray(), STACK_MOUTH: geo.STACK_MOUTH.toArray(), LID_OPEN: geo.LID_OPEN,
      BAG_R: geo.BAG_R, BAG_CENTRE_Y: geo.BAG_CENTRE_Y, STREAK_OPACITY: geo.STREAK_OPACITY,
      PILE_R: mod.PILE_R, PROP_KEEP_OUT: mod.PROP_KEEP_OUT,
    },
  };
}
