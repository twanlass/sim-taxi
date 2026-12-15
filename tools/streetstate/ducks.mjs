/**
 * game/ducks.js for the native port: the pond the ducks are on (`props.pond`, city/pond.js; null
 * on a city without one, and on a Snow Day, when it is the rink's), as plain numbers.
 */
export async function live(taxi, load) {
  const pondJs = await load('/src/city/pond.js');
  const bird = await load('/src/geometry/bird.js');
  const p = taxi.street.frozenPond ? null : taxi.street.props.pond;
  const pond = p ? Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'number' || typeof v === 'string')) : null;
  return { pond, count: taxi.ducks.ducks.length, constants: { POND_WATER_Y: pondJs.POND_WATER_Y, BIRD_LEN: bird.BIRD_LEN } };
}
