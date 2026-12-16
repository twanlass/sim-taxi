/**
 * game/birds.js for the native port: where the two flocks can be. `parks` are the lawns
 * (`parkAreas(layout)`), `roosts` the rooftops `chooseRoosts(city.decks, makeRng(seed + 155))`
 * picked, and `keepOut` what a walking bird must go round (main.js L3201: the pond, the court, the
 * skatepark). Both flocks are handed the same areas, as the same objects: `avoid` keeps them apart
 * by identity, so the Swift side loads them once and shares them.
 */
export async function live(taxi, load) {
  const birds = await load('/src/game/birds.js');
  const pond = await load('/src/city/pond.js');
  const blacktop = await load('/src/city/blacktop.js');
  const skatepark = await load('/src/city/skatepark.js');
  const s = taxi.street;
  const rect = (a) => ({ x0: a.x0, x1: a.x1, z0: a.z0, z1: a.z1 });
  const area = (a) => ({
    ...rect(a),
    ...(a.y !== undefined ? { y: a.y } : {}),
    ...(a.roof ? { roof: true } : {}),
    ...(a.inset !== undefined ? { inset: a.inset } : {}),
    ...(a.keep ? { keep: a.keep.map(rect) } : {}),
  });
  const keep = (k) => (k.r !== undefined ? { x: k.x, z: k.z, r: k.r } : rect(k));
  const { props } = s;
  return {
    parks: birds.parkAreas(s.layout).map(area),
    roosts: s.roosts.map(area),
    keepOut: [
      ...(props.pond ? [pond.pondKeepOut(props.pond, 0.7)] : []),
      ...(props.court ? [blacktop.courtRect(props.court, 0.5)] : []),
      ...(props.skatepark ? [skatepark.skateRect(props.skatepark, 0.5)] : []),
    ].map(keep),
    // What the live flocks drew, to check a trace built under Node is the game's.
    counts: taxi.flocks.map((f) => f.birds.length),
    // Each bird's plumage (the body pool's instance colours), which is the run's rng stream past
    // the count: a flock built under Node from another stream cannot wear these.
    tints: taxi.flocks.map((f) => Array.from(f.meshes[0].instanceColor.array.subarray(0, f.birds.length * 3))),
    // Every flat roof `chooseRoosts` chose among (city.decks), so the choice can be made again.
    decks: s.city.decks.map((d) => ({ cx: d.cx, cz: d.cz, cw: d.cw, cd: d.cd, deck: d.deck, keep: (d.keep ?? []).map(rect) })),
    constants: { BIRD_STAND_Y: (await load('/src/geometry/bird.js')).BIRD_STAND_Y, WING_ROOT: (await load('/src/geometry/bird.js')).WING_ROOT },
  };
}
