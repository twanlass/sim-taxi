/**
 * Big Air on the physics (sim/traffic.js, AIR_G): kicks a boosting taxi onto every arched deck of
 * six cities at a range of speeds and reports how far it flew, how high, where it came down and
 * whether that was on the street past the far bank and short of its hold line.
 *
 * Measured 2026-12-05: 21 of 21 decks land on the street at every speed from 24 to 45 u/s; under
 * classic 14 of 21 (the other 7 come down inside the far bank's junction).
 *
 *   node tools/bigair-physics.mjs [classic]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createTraffic, placeCar, setAirPhysics, STOP_SETBACK, ROAD_Y } from '../src/sim/traffic.js';
import { createLayout } from '../src/city/layout.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { isArchedDeck } from '../src/game/route.js';

const STEP = 1 / 60;
const SPEEDS = [24, 31, 34, 37.6, 45];
setAirPhysics(process.argv[2]);
const rows = new Map(SPEEDS.map((v) => [v, { n: 0, ok: 0, len: [], apex: [], assisted: 0 }]));
for (let s = 0; s < 6; s++) {
  createLayout(makeRng(10000 + s * 1237));
  const net = cityNetwork();
  for (const v of SPEEDS) {
    const traffic = createTraffic(makeRng(s + 44), new THREE.Scene(), 1);
    const taxi = traffic.taxi;
    for (const deck of net.lanes.filter(isArchedDeck)) {
      const straight = deck.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
      if (!straight) continue;
      const out = net.laneById.get(straight.outLane);
      const far = net.nodeById.get(deck.to);
      const d = net.dirOfLane(deck);
      if (!placeCar(taxi, d, far.gi, far.gj, deck.length - 0.5)) continue;
      taxi.lane = deck; taxi.s = 0.5; taxi.state = 'drive';
      taxi.parked = false;
      taxi.route = [d, d]; taxi.routeConsumed = false;
      taxi.archHopLane = null; taxi.hopFrom = null; taxi.detoured = false; taxi.bounceT = null;
      taxi.v = v; taxi.boost = true;
      taxi.drift = { phase: 'carry', lane: deck.id, v, t: 0, carry: 3, kicked: true };
      let from = null, peak = 0, land = null, plan = null;
      traffic.onTaxiLand?.((e) => { land = land ?? e; });
      for (let t = 0; t < 3 && !land; t += STEP) {
        taxi.boost = true;
        traffic.update(STEP);
        if (from == null && taxi.hopFrom != null) { from = taxi.hopFrom; plan = taxi.airPlan; }
        if (taxi.hopFrom != null) peak = Math.max(peak, traffic.taxiGroup.position.y - ROAD_Y);
      }
      const r = rows.get(v);
      r.n += 1;
      if (!land || from == null) continue;
      const len = taxi.travelled - from;
      const onOut = taxi.lane === out && taxi.state === 'drive' && taxi.s < out.length - STOP_SETBACK - 1;
      if (onOut && taxi.hopBig === false) r.ok += 1;
      else if (process.env.VERBOSE) console.log("  miss", v, deck.id, "on", taxi.lane?.id, "want", out.id, taxi.state, taxi.s?.toFixed(2), "of", out.length.toFixed(2), "len", len.toFixed(2), JSON.stringify(plan && { len: plan.len.toFixed(2), nat: plan.natural.toFixed(2) }));
      r.len.push(len); r.apex.push(peak);
      if (plan && Math.abs(plan.len - plan.natural) > 1e-6) r.assisted += 1;
    }
    traffic.dispose?.();
  }
}
const f = (a) => (a.length ? `${Math.min(...a).toFixed(1)}-${Math.max(...a).toFixed(1)}` : '-');
for (const [v, r] of rows) {
  console.log(`${String(v).padStart(5)} u/s: landed on the street ${r.ok}/${r.n}, length ${f(r.len)}, peak ${f(r.apex)}, assisted ${r.assisted}`);
}
