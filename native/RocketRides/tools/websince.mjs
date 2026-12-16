#!/usr/bin/env node
/**
 * What the web has done since the port last looked: for each ported Swift file, the commits since
 * its ledger entry that touched the web file(s) it was ported from. Reads docs/native.md's Ledger.
 *
 *   node native/RocketRides/tools/websince.mjs                 every Swift file with commits to carry over
 *   node native/RocketRides/tools/websince.mjs --file Fares    rows whose Swift names match (case-insensitive substring)
 *   node native/RocketRides/tools/websince.mjs --since <rev>   since <rev> for every file, instead of each ledger entry
 *   node native/RocketRides/tools/websince.mjs --to <rev>      up to <rev> (default HEAD)
 *   node native/RocketRides/tools/websince.mjs --all           list files with nothing new too
 *   node native/RocketRides/tools/websince.mjs --web-only      leave out commits that also touch native/
 *
 * **How a ledger row is read.** `| Swift | Web source | Web commit |`. Each cell is a list of
 * backticked names, and a bare name takes the folder of the last name that had one, as the ledger
 * writes them (`Game/Days.swift`, `Progress.swift` is Game/Progress.swift; `src/game/days.js`,
 * `progress.js` is src/game/progress.js). A backticked word with no file extension is a function or
 * a field (`applyWeather`) and is skipped; text in plain words (`three r0.180 math/`) names nothing
 * in this repo, and such a row is listed as having no web source. A Swift file in several rows (the
 * traffic port was ledgered in parts) gets the union, and where two rows name the same source the
 * newer commit wins: that is the later check. A row with as many commits as Swift files and sources
 * pairs them in order (`Hydraulics.swift`, `Vanish.swift`, `CrushSlowMo.swift` against three commits);
 * any other row with several commits is taken from its oldest, which can only list too much.
 *
 * **Port commits.** The port's own branches edit src/ too (trace hooks, export fields), and those
 * commits land in the same history. One that also touches native/ is marked `[port]`: usually not
 * a web change to carry over, but listed, because sometimes it is one. `--web-only` drops them.
 *
 * Standalone, not in `npm run check`: its answer moves every time the web does, so as a check it
 * would go red on any web commit; and it resolves old commits, which a shallow clone does not have.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DOC = path.join(ROOT, 'docs/native.md');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) die(`${name} needs a value`);
  return v;
};
const flag = (name) => args.includes(name);
function die(msg) { console.error(`websince: ${msg}`); process.exit(2); }

const known = new Set(['--file', '--since', '--to', '--all', '--web-only', '--help', '-h']);
for (let i = 0; i < args.length; i++) {
  if (!known.has(args[i])) die(`unknown argument ${args[i]} (see the top of ${path.relative(ROOT, fileURLToPath(import.meta.url))})`);
  if (['--file', '--since', '--to'].includes(args[i])) i++;
}
if (flag('--help') || flag('-h')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 11).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  process.exit(0);
}

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
function resolve(rev) {
  try { return git('rev-parse', '--verify', '--quiet', `${rev}^{commit}`).trim(); } catch { return null; }
}

// ----- the ledger -------------------------------------------------------------------------------

function ledgerRows() {
  const lines = readFileSync(DOC, 'utf8').split('\n');
  const start = lines.findIndex((l) => /^## Ledger\s*$/.test(l));
  if (start < 0) die('docs/native.md has no "## Ledger" section');
  const rows = [];
  let header = false;
  let prev = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    const l = lines[i];
    if (!l.startsWith('|')) continue;
    const cells = l.split('|').slice(1, -1).map((c) => c.trim());
    if (!header) {                               // `| Swift | Web source | Web commit |`
      if (cells[0] !== 'Swift' || cells[2] !== 'Web commit') die(`the Ledger's header changed: ${l}`);
      header = true;
      continue;
    }
    if (cells.every((c) => /^-+$/.test(c))) continue;
    if (cells.length !== 3) die(`docs/native.md:${i + 1}: a ledger row needs three cells`);
    const swift = names(cells[0]);
    let sources = names(cells[1]);
    // Two shorthands the ledger uses for the source: "the same" (the row above's), and
    // "`src/game/` files of the same names" (each Swift file's name, lower-cased, as .js there).
    if (/^the same\b/.test(cells[1])) sources = prev;
    const same = cells[1].match(/`([^`]+\/)`\s+files of the same names/);
    if (same) sources = [...sources, ...swift.map((f) => `${same[1]}${path.posix.basename(f, '.swift').toLowerCase()}.js`)];
    prev = sources;
    rows.push({ line: i + 1, swift, sources, commits: cells[2].match(/\b[0-9a-f]{7,40}\b/g) ?? [] });
  }
  if (!rows.length) die('the Ledger has no rows');
  return rows;
}

/** The backticked file names in a cell, each bare one in the folder of the last one with a folder. */
function names(cell) {
  const out = [];
  let dir = '';
  for (const [, tok] of cell.matchAll(/`([^`]+)`/g)) {
    const t = tok.trim();
    // A file has one of these extensions; anything else is a function or a field
    // (`applyWeather`, `traffic.onTaxiLand`, `fares.setBankStop`) or a phrase.
    if (!/\.(js|mjs|json|swift|metal|h|glsl|wgsl|html|css)$/.test(t) || /\s/.test(t)) continue;
    if (t.includes('/')) dir = path.posix.dirname(t);
    out.push(t.includes('/') ? t : dir ? `${dir}/${t}` : bare(t));
  }
  return out;
}

/** A bare name with no folder before it in its cell: the one tracked file of that name under src/. */
function bare(name) {
  const hits = git('ls-files', '--', `src/**/${name}`).split('\n').filter(Boolean);
  return hits.length === 1 ? hits[0] : name;
}

// ----- the walk ---------------------------------------------------------------------------------

const to = opt('--to') ?? 'HEAD';
const toSha = resolve(to) ?? die(`--to ${to} is not a commit here`);
const sinceArg = opt('--since');
const sinceSha = sinceArg && (resolve(sinceArg) ?? die(`--since ${sinceArg} is not a commit here`));
const fileArg = opt('--file')?.toLowerCase();

const ancestry = new Map();
const isAncestor = (a, b) => {
  const k = `${a} ${b}`;
  if (!ancestry.has(k)) ancestry.set(k, (() => { try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; } })());
  return ancestry.get(k);
};

/** swift -> source -> { base, line } */
const plan = new Map();
const unresolved = [];
const sourceless = [];
for (const row of ledgerRows()) {
  const swift = row.swift.filter((s) => !fileArg || s.toLowerCase().includes(fileArg));
  if (!swift.length) continue;
  const shas = row.commits.map((c) => {
    const sha = resolve(c);
    if (!sha) unresolved.push(`docs/native.md:${row.line}: ${c} is not a commit in this repository`);
    return sha;
  });
  if (!row.sources.length) { sourceless.push(...swift); continue; }
  if (!shas.length || shas.some((s) => !s)) {
    if (!shas.length) unresolved.push(`docs/native.md:${row.line}: no commit for ${swift.join(', ')}`);
    continue;
  }
  const paired = shas.length > 1 && shas.length === row.swift.length && shas.length === row.sources.length;
  const oldest = shas.reduce((a, b) => (isAncestor(a, b) ? a : b));
  for (const s of swift) {
    const k = row.swift.indexOf(s);
    const srcs = paired ? [row.sources[k]] : row.sources;
    const base = sinceSha ?? (paired ? shas[k] : oldest);
    const m = plan.get(s) ?? new Map();
    for (const src of srcs) {
      const had = m.get(src);
      if (!had || (had.base !== base && isAncestor(had.base, base))) m.set(src, { base, line: row.line });
    }
    plan.set(s, m);
  }
}
// A source that is not a file at --to: a misread row, or a file the web has since moved or removed
// (which is itself something to carry over). The tree at --to rather than the disk, so --to is honoured.
const tracked = new Set(git('ls-tree', '-r', '--name-only', toSha).split('\n'));
const missing = new Set();
for (const m of plan.values()) for (const src of m.keys()) if (!tracked.has(src)) missing.add(src);
for (const src of missing) unresolved.push(`${src} is not a file at ${to}: moved, removed, or misread from the ledger`);
if (fileArg && !plan.size && !sourceless.length) die(`no ledger row names a Swift file matching "${opt('--file')}"`);

// Each distinct baseline's range, once: which commits are in base..to.
const ranges = new Map();
const inRange = (base) => {
  if (!ranges.has(base)) ranges.set(base, new Set(git('rev-list', `${base}..${toSha}`).split('\n').filter(Boolean)));
  return ranges.get(base);
};

// One log per distinct baseline, over the sources ledgered at it, with the files each commit
// touched (a pathspec limits --name-only to the matching files). Bases are not always on one line
// (a port branch's commit), so this is per base rather than one log from the oldest.
const commits = new Map();     // sha -> { sha, short, date, subject, files:Set }
const port = new Set();        // commits in range that also touched native/
const byBase = new Map();
for (const m of plan.values()) for (const [src, { base }] of m) {
  if (!byBase.has(base)) byBase.set(base, new Set());
  byBase.get(base).add(src);
}
for (const [base, srcs] of byBase) {
  if (!inRange(base).size) continue;
  const out = git('log', '--name-only', '--date=short', '--format=%x01%H%x09%h%x09%ad%x09%s', `${base}..${toSha}`, '--', ...srcs);
  for (const chunk of out.split('\x01').slice(1)) {
    const [head, ...files] = chunk.split('\n').filter(Boolean);
    const [sha, short, date, subject] = head.split('\t');
    const c = commits.get(sha) ?? { sha, short, date, subject, files: new Set() };
    for (const f of files) c.files.add(f);
    commits.set(sha, c);
  }
  for (const sha of git('log', '--format=%H', `${base}..${toSha}`, '--', 'native/').split('\n')) if (sha) port.add(sha);
}
const webOnly = flag('--web-only');

// ----- the report -------------------------------------------------------------------------------

const short = (sha) => sha.slice(0, 8);
let behind = 0;
const seen = new Set();
const blocks = [];
for (const [swift, m] of [...plan].sort(([a], [b]) => a.localeCompare(b))) {
  const hits = [];
  for (const c of commits.values()) {
    if (webOnly && port.has(c.sha)) continue;
    const touched = [...m].filter(([src, { base }]) => c.files.has(src) && inRange(base).has(c.sha)).map(([src]) => src);
    if (touched.length) hits.push({ c, touched });
  }
  const bases = [...new Set([...m.values()].map((v) => short(v.base)))].join(', ');
  if (!hits.length) {
    if (flag('--all')) blocks.push(`${swift}  (since ${bases}): up to date`);
    continue;
  }
  behind++;
  for (const h of hits) seen.add(h.c.sha);
  const lines = [`${swift}  (since ${bases}; ${hits.length} commit${hits.length === 1 ? '' : 's'})`];
  for (const { c, touched } of hits) {
    lines.push(`  ${c.short}  ${c.date}  ${port.has(c.sha) ? '[port] ' : ''}${c.subject}`);
    lines.push(`      ${touched.join(', ')}`);
  }
  blocks.push(lines.join('\n'));
}
if (blocks.length) console.log(blocks.join('\n\n'));
if (flag('--all') && sourceless.length) console.log(`\nNo web source in this repo (three.js and the like): ${[...new Set(sourceless)].join(', ')}`);
for (const u of unresolved) console.log(`\nwarning: ${u}`);
console.log(`\n${behind} of ${plan.size} ported Swift file${plan.size === 1 ? '' : 's'} have web commits to carry over: `
  + `${seen.size} distinct commit${seen.size === 1 ? '' : 's'}${sinceSha ? ` since ${short(sinceSha)}` : ' since their ledger entries'}, up to ${short(toSha)}`
  + `${webOnly ? ' (port commits left out)' : ''}.`);
