// The dev server's half of the drive recorder (game/driverec.js): appends the lines the page sends to
// `drive-logs/<name>.jsonl` (git-ignored). Dev server only (`apply: 'serve'`) and loopback only, like
// tools/tune-save.mjs; the client names a log, never a path, and the name is held to a timestamp's
// characters so it cannot leave the folder.
import { appendFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// `DRIVE_LOG_DIR` and `DRIVE_LOG_TAG`: a second checkout served beside the first (to play two versions
// side by side) writes into the first one's folder, each log's name ending in the version it came from.
const DIR = process.env.DRIVE_LOG_DIR ? `${process.env.DRIVE_LOG_DIR.replace(/\/$/, '')}/` : fileURLToPath(new URL('../drive-logs/', import.meta.url));
const TAG = /^[0-9A-Za-z_-]{1,32}$/.test(process.env.DRIVE_LOG_TAG ?? '') ? `-${process.env.DRIVE_LOG_TAG}` : '';
const LIMIT = 16 * 1024 * 1024;
const NAME = /^[0-9A-Za-z_-]{1,64}$/;

export function driveLogSaver() {
  return {
    name: 'drive-log-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__drivelog', (req, res) => {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        const name = new URL(req.url, 'http://x').searchParams.get('name') ?? '';
        if (req.method !== 'POST' || !local || !NAME.test(name)) {
          res.statusCode = 400;
          res.end('no');
          return;
        }
        const chunks = [];
        let size = 0;
        req.on('data', (c) => {
          size += c.length;
          if (size <= LIMIT) chunks.push(c);
        });
        req.on('end', async () => {
          if (size > LIMIT) { res.statusCode = 413; res.end('too big'); return; }
          try {
            await mkdir(DIR, { recursive: true });
            await appendFile(`${DIR}${name}${TAG}.jsonl`, Buffer.concat(chunks));
            res.end('ok');
          } catch (err) {
            res.statusCode = 500;
            res.end(String(err));
          }
        });
      });
    },
  };
}
