/**
 * The donut shop's parked cruiser for the native port: `donutSite.carPoints` (city/donutshop.js),
 * the points along the car that game/roadwork.js's `keepClear` keeps a zone off (main.js L3364).
 * An empty list on a city without a shop, or under `?donut=classic`.
 */
export async function live(taxi) {
  return { carPoints: (taxi.street.donutSite?.carPoints ?? []).map((p) => ({ x: p.x, z: p.z })) };
}
