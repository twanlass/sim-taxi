import * as THREE from 'three';
import { treeParts } from '../props.js';
import { KERB_H } from '../ground.js';
import { ball, c, cyl, festoon, glowMesh, litPairs, solidMesh, span } from './boardwalk-parts.js';
import { createArcadeRow, createBeachShacks, createDecoHotels, createStiltRow } from './boardwalk-fillers.js';
import { createCarousel, createCoaster, createFerrisWheel } from './boardwalk-rides.js';
import { createBeach, createIceCream, createMiniGolf, createPier, createPierArcade, createSurfShop } from './boardwalk-shore.js';

// Boardwalk and Beach: the metro's seaside neighbourhood (`?city=metro`). README.md in this folder
// is the contract; docs/hoods/boardwalk.md says what each piece is, what it is for in play, and
// what it costs. The builders live in three helper modules, by kind:
//
//   boardwalk-fillers.js   the ordinary blocks: four looks
//   boardwalk-rides.js     the ferris wheel, the wooden coaster, the carousel (all moving)
//   boardwalk-shore.js     pier arcade, beach, surf shop, ice cream stand, plank pier, mini golf
//   boardwalk-parts.js     the shared geometry vocabulary, pixel signs, and `assemble`
//   boardwalk.colors.js    every colour the kit uses

// --- Street dressing ------------------------------------------------------------------------------
// Along the two kerbs of each block that the camera faces (+X and +Z): palms on the pavement, a
// run of festoon bulbs between poles, a pennant on the corner, and sand blown into the gutter.
// One solid mesh and one glow mesh for the whole hood.

const PAVE_IN = 0.42;            // how far in from the kerb the poles and palms stand
const FESTOON_H = 3.5;
const DRIFT_H = 0.03;            // a drift's crown over the road: paint-thin, but a lens, not a plane
const BULBS = ['bulbWarm', 'neonPink', 'neonAqua', 'neonYellow'];
const PENNANTS = ['stripeRed', 'stripeYellow', 'stripeTeal', 'stripePink', 'stripeBlue'];

function dress({ blocks, rng }) {
  const parts = [];
  const glow = [];
  const bulbCols = BULBS.map(c);
  for (const block of blocks) {
    const { x0, x1, z0, z1 } = block.bounds;
    const y = KERB_H + 0.01;
    // Which of the two near kerbs gets the lights; the other gets the palms.
    const lightsOnZ = rng.chance(0.5);
    const along = (t, lit) => (lit === lightsOnZ
      ? [x0 + (x1 - x0) * t, z1 - PAVE_IN]
      : [x1 - PAVE_IN, z0 + (z1 - z0) * t]);
    if (rng.chance(0.8)) {
      const stops = [0.06, 0.5, 0.94].map((t) => along(t, true));
      stops.forEach(([x, z]) => {
        parts.push(cyl(0.05, 0.08, FESTOON_H, x, y, z, c('iron'), 5));
        glow.push(ball(0.17, x, y + FESTOON_H + 0.12, z, c('bulbWarm'), { detail: 0 }));
      });
      for (let i = 0; i < 2; i++) {
        const f = festoon([stops[i][0], y + FESTOON_H - 0.1, stops[i][1]], [stops[i + 1][0], y + FESTOON_H - 0.1, stops[i + 1][1]], 0.55, bulbCols, { pitch: 0.7 });
        parts.push(...f.wire);
        glow.push(...f.bulbs);
      }
    }
    for (const t of [0.28, 0.72]) {
      if (!rng.chance(0.7)) continue;
      const [x, z] = along(t + rng.jitter(0.08), false);
      parts.push(...treeParts(x, z, rng, { height: rng.range(3.6, 4.6), trunk: 0.72, canopy: c('palmFrond') }));
    }
    // A pennant on the corner the camera faces.
    if (rng.chance(0.6)) {
      const [x, z] = [x1 - PAVE_IN, z1 - PAVE_IN];
      parts.push(cyl(0.035, 0.05, 4.4, x, y, z, c('woodWhite'), 4));
      const col = c(rng.pick(PENNANTS));
      parts.push(span(x, x + 0.85, y + 3.85, y + 4.35, z - 0.02, z + 0.02, col));
      parts.push(span(x, x + 0.85, y + 3.25, y + 3.75, z - 0.02, z + 0.02, c(rng.pick(PENNANTS))));
    }
    // Sand in the gutter: low lenses lying on the road against the two near kerbs.
    for (let i = 0, n = rng.int(2, 4); i < n; i++) {
      const onZ = rng.chance(0.5);
      const t = rng.range(0.1, 0.9);
      const r = rng.range(0.7, 1.3);
      const [x, z] = onZ ? [x0 + (x1 - x0) * t, z1 + r * 0.25] : [x1 + r * 0.25, z0 + (z1 - z0) * t];
      parts.push(ball(r, x, 0, z, c(rng.pick(['sand', 'sandLight'])),
        { detail: 1, sx: onZ ? rng.range(1.2, 1.9) : 0.55, sy: DRIFT_H / r, sz: onZ ? 0.55 : rng.range(1.2, 1.9) }));
    }
  }
  const group = new THREE.Group();
  group.name = 'boardwalk-dress';
  if (!parts.length) return { group };
  const shell = solidMesh(parts, 'boardwalk-dress-solid');
  group.add(shell);
  const lights = glow.length ? glowMesh(glow, 'boardwalk-dress-lights') : null;
  if (lights) group.add(lights);
  return { group, lit: lights ? [lights] : [] };
}

/** The bench's view of the dressing: one shack block with its kerbs dressed. Not placed by the city. */
function createStreetDemo(block, rng) {
  const built = createBeachShacks(block, rng);
  const dressed = dress({ blocks: [block], rng });
  built.group.add(dressed.group);
  return { group: built.group, update: built.update, lit: [...built.lit, ...dressed.lit] };
}

export const HOOD = {
  id: 'boardwalk',
  label: 'Boardwalk and Beach',
  fillers: [
    { id: 'boardwalk-deco', label: 'Boardwalk: art-deco beach hotels', create: createDecoHotels, glow: litPairs },
    { id: 'boardwalk-arcades', label: 'Boardwalk: arcade and souvenir fronts', create: createArcadeRow, glow: litPairs },
    { id: 'boardwalk-shacks', label: 'Boardwalk: beach shacks and taco stand', create: createBeachShacks, glow: litPairs },
    { id: 'boardwalk-stilts', label: 'Boardwalk: stilted bungalows', create: createStiltRow, glow: litPairs },
  ],
  // In the order the city hands out its landmark slots (up to four a hood), so the first four are
  // the ones a small boardwalk gets: the skyline, the ramp, the smashable beach, the big sign.
  landmarks: [
    { id: 'boardwalk-wheel', label: 'Boardwalk: ferris wheel', create: createFerrisWheel, glow: litPairs },
    { id: 'boardwalk-pier', label: 'Boardwalk: plank pier and launch ramp', create: createPier, glow: litPairs },
    { id: 'boardwalk-beach', label: 'Boardwalk: the beach', create: createBeach, glow: litPairs },
    { id: 'boardwalk-arcade', label: 'Boardwalk: pier arcade', create: createPierArcade, glow: litPairs },
    { id: 'boardwalk-coaster', label: 'Boardwalk: wooden coaster', create: createCoaster, glow: litPairs },
    { id: 'boardwalk-carousel', label: 'Boardwalk: carousel', create: createCarousel, glow: litPairs },
    { id: 'boardwalk-surfshop', label: 'Boardwalk: surf shop and shark', create: createSurfShop, glow: litPairs },
    { id: 'boardwalk-cone', label: 'Boardwalk: ice cream stand', create: createIceCream, glow: litPairs },
    { id: 'boardwalk-golf', label: 'Boardwalk: mini golf', create: createMiniGolf, glow: litPairs },
  ],
  dress,
};

// What the workshop bench lists: the kit, plus one bench-only entry for looking at the dressing.
export const LANDMARKS = [
  ...HOOD.fillers,
  ...HOOD.landmarks,
  { id: 'boardwalk-street', label: 'Boardwalk: street dressing (bench only)', create: createStreetDemo, glow: litPairs },
];
