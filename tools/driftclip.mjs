/**
 * Make the clip on the garage's drift boost page: `assets/hud/drift-boost.webp`, which both games ship.
 *
 *   node tools/driftclip.mjs             film the corner and pack it, about 5 minutes on the cloud box
 *   node tools/driftclip.mjs --packed    pack the plates filmed last time
 *
 * The corner is `tools/breakdown/films/drift-boost.js`. Run it again when the taxi, the sparks or the street look
 * different enough to matter, and commit the picture. Needs ffmpeg with `libwebp_anim`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORK } from './breakdown/studio.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const plates = join(WORK, 'drift-boost', 'rough', 'turn'), out = join(root, 'assets/hud/drift-boost.webp');
// Every other frame of 60: the page is a photo and not the game. The hole it goes in is 280 x 148, twice over and a bit.
const EVERY = 2, WIDTH = 672, HEIGHT = 356, QUALITY = 62;
const run = (cmd, args) => {
  const { status } = spawnSync(cmd, args, { stdio: 'inherit' });
  if (status !== 0) { console.error(`driftclip: ${cmd} failed`); process.exit(1); }
};
if (!process.argv.includes('--packed')) run('node', [join(root, 'tools/breakdown/film.mjs'), 'drift-boost', '--every', `${EVERY}`, '--workers', '1']);
if (!existsSync(plates)) { console.error(`driftclip: no plates in ${plates}`); process.exit(1); }
run('ffmpeg', ['-v', 'error', '-y', '-framerate', `${60 / EVERY}`, '-pattern_type', 'glob', '-i', join(plates, '*.jpg'),
  '-vf', `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase:flags=lanczos,crop=${WIDTH}:${HEIGHT}`,
  '-c:v', 'libwebp_anim', '-quality', `${QUALITY}`, '-compression_level', '6', '-loop', '0', out]);
console.log(`${out}  ${(statSync(out).size / 1024).toFixed(0)} KB`);
