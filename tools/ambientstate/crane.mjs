// city/crane.js: the site the crane's `update` reads (`createCrane(city.crane, makeRng(runSeed + 547))`).
// Its moves are the run's rng, drawn in Game/Crane.swift in the web's order.
export default ({ city }) => {
  const site = city.crane;
  if (!site) return null;
  return {
    mast: [site.mast.x, site.mast.z],
    jibY: site.jibY,
    roof: site.roof,
    // `site.away ?? rng.range(...)` and `site.away === null`: three cases, kept apart.
    away: site.away ?? null,
    awayIsNull: site.away === null,
  };
};
