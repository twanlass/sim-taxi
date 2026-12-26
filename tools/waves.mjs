/**
 * Arcade survival, played headless: how deep do the waves go, and what is the tuner doing?
 *
 *   node tools/waves.mjs [cities] [reaction] [classic]
 *
 * `classic` plays the continuous race instead (`?arcade=classic`), for comparison; `timed` plays the
 * timed shifts (waves.js SHIFT_CLOCK, the game's default since 2026-12-24) taking the nearest rider.
 * With neither, it plays the per-rider clocks they replaced (`?timedshift=classic`).
 *
 * Each city is played by `tools/autoplay.mjs`'s perfect player twice — one who never boosts and one
 * who holds Loco Mode while the job in hand would not make it at cruise — on the rider race with
 * game/waves.js driving it, exactly as main.js wires an Arcade run. The player takes the most urgent
 * rider it can still make, so riders it passes over walk off free and what ends a run is a strike
 * (or, for the Loco player, a wreck). No robo-taxis: they are off in Arcade.
 *
 * Informational: it reports, it does not gate. A real player is slower than this one, so these are
 * ceilings.
 */
import { play, pct, mean } from './autoplay.mjs';
import { createWaves } from '../src/game/waves.js';

const CITIES = Number(process.argv[2] ?? 12);
const REACTION = Number(process.argv[3] ?? 1.5);
const CLASSIC = process.argv[4] === 'classic';
// `timed`: the timed shifts (waves.js SHIFT_CLOCK) — no rider clocks, nearest rider first.
const TIMED = process.argv[4] === 'timed';

for (const loco of [false, true]) {
  const rows = [];
  for (let k = 0; k < CITIES; k++) {
    const waves = createWaves({ timed: TIMED });
    // As every run after a player's first (main.js `beginFirstShift`).
    waves.begin();
    const heats = [];
    const result = play(500 + k, 2000 + k, {
      fares: 200, reaction: REACTION, robbery: false, loco, pick: TIMED ? 'nearest' : 'urgent',
      fareOptions: {
        race: () => true,
        waves: () => {
          // Sampled once per wave change, cheaply: the heat as the wave turned over.
          if (heats.length < waves.state.wave) heats.push(waves.heat());
          return CLASSIC ? null : waves;
        },
      },
    });
    rows.push({ ...result, wave: waves.state.best, heats });
  }
  const sorted = (f) => rows.map(f).sort((a, b) => a - b);
  const waves = sorted((r) => r.wave);
  const fares = sorted((r) => r.delivered);
  const mins = sorted((r) => r.elapsed / 60);
  const ended = {};
  for (const r of rows) {
    // autoplay counts the strikes it is told about, and the third arrives as 'failed', not 'missed'.
    const why = r.wrecked ? 'wreck' : TIMED && r.failReason ? 'missed quota' : r.failReason ? 'strikes' : r.elapsed >= 4000 ? 'time' : 'fares cap';
    ended[why] = (ended[why] ?? 0) + 1;
  }
  console.log(`\n${CLASSIC ? 'classic race, ' : TIMED ? 'timed shifts, ' : ''}${loco ? 'loco' : 'cruise'} player, ${CITIES} cities, ${REACTION}s reaction`);
  console.log(`  wave reached  p10 ${pct(waves, 0.1)}  median ${pct(waves, 0.5)}  p90 ${pct(waves, 0.9)}`);
  console.log(`  drop-offs     p10 ${pct(fares, 0.1)}  median ${pct(fares, 0.5)}  p90 ${pct(fares, 0.9)}`);
  console.log(`  minutes       p10 ${pct(mins, 0.1).toFixed(1)}  median ${pct(mins, 0.5).toFixed(1)}  p90 ${pct(mins, 0.9).toFixed(1)}`);
  console.log(`  ended by      ${Object.entries(ended).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  console.log(`  kerb picks with a choice  ${Math.round(100 * mean(rows.flatMap((r) => r.choices.map((c) => (c > 1 ? 1 : 0)))))}%`);
  const left = rows.flatMap((r) => r.budgets.map((b) => 1 - b.spent)).sort((a, b) => a - b);
  console.log(`  clock left at drop-off  p25 ${pct(left, 0.25).toFixed(2)}  median ${pct(left, 0.5).toFixed(2)}  p75 ${pct(left, 0.75).toFixed(2)}`);
  console.log(`  heat at each wave (median run): ${rows.sort((a, b) => a.wave - b.wave)[Math.floor(rows.length / 2)].heats.map((h) => h.toFixed(2)).join(' ')}`);
}
