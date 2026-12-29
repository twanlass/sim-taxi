/**
 * What The Daily Fare says about a run (game/frontpage.js). Tyler, 2026-12-28: a headline is a joke, never a
 * plain fact ("4 riders still waiting": "it's not funny or interesting lol"), and the small line over it
 * says what happened in the past tense ("You wrecked your ride"). Numbers in a joke are the run's own.
 *
 * Pure: the ending in, `{ kicker, headline, line }` out.
 */
import { inWords, sentence } from './newsprint.js';

/** The four a shift missed by a lot takes in turn, Tyler's picks. `n` is how many riders short: three or more. */
export const MISSED = Object.freeze([
  (n) => ({ headline: 'CITY DISCOVERS WALKING', line: `${sentence(inWords(n))} stranded riders report it is free.` }),
  () => ({ headline: 'BUS HAS BEST DAY EVER', line: 'Driver thanks “whoever was in that taxi.”' }),
  () => ({ headline: 'MAN WALKS, BEATS TAXI', line: 'He stopped for lunch on the way.' }),
  (n) => ({ headline: `${n} GROW OLD AT CURB`, line: '“I had plans,” says rider, now 83.' }),
]);
/** This many short or fewer is close; more is a lot. */
export const CLOSE = 2;

/**
 * `ending` is 'missed', 'wrecked' or 'busted'; `record` is a run that beat every one before it, which is the
 * news however it ended. `turn` counts the bad misses so far, for whose joke is next.
 */
export function headlineFor({ ending, record = false, cash = 0, shift = 1, need = 0, got = 0, turn = 0 }) {
  if (record) return { kicker: 'You set a new record', headline: `NEW RECORD: $${cash}`, line: 'Nobody in this city has made more.' };
  if (ending === 'busted') return { kicker: 'You got busted', headline: 'CABBIE CUFFED!', line: `Police recover $${cash} in fares.` };
  if (ending !== 'missed') return { kicker: 'You wrecked your ride', headline: 'TAXI TOTALED!', line: 'The cab was not available for comment.' };
  const short = need - got;
  if (short > CLOSE) return { kicker: 'You missed by a lot', ...MISSED[turn % MISSED.length](short) };
  return {
    kicker: '',   // the headline says it
    headline: `SO CLOSE! ${short} ${short === 1 ? 'RIDER' : 'RIDERS'} SHORT`,
    line: `Shift ${shift} needed ${inWords(need)} ${need === 1 ? 'rider' : 'riders'}. ${got ? sentence(inWords(got)) : 'Nobody'} got there.`,
  };
}
