/**
 * Generates Apple TV's app icon and Top Shelf pictures, from the phone icon's own taxi render
 * (tools/icon/icon.js `?layers=1`, laid out by tools/icon/tvlayers.js), as the brand assets
 * Xcode's tvOS template asks for. A build artefact: run it when the car's look changes, and commit.
 *
 *   node tools/make-tv-icon.mjs [preview.png]
 *
 * Writes native/RocketRides/TV/Assets.xcassets, and a flattened 1280x768 preview if asked.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withIconPage } from './icon/page.mjs';

const BRAND = path.resolve('native/RocketRides/TV/Assets.xcassets/App Icon & Top Shelf Image.brandassets');
const INFO = { author: 'xcode', version: 1 };
const json = async (dir, body) => {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'Contents.json'), `${JSON.stringify({ ...body, info: INFO }, null, 2)}\n`);
};
const imageset = async (dir, name, pictures) => {
  await json(dir, { images: pictures.map(([scale]) => ({ filename: `${name}@${scale}x.png`, idiom: 'tv', scale: `${scale}x` })) });
  for (const [scale, data] of pictures) await writeFile(path.join(dir, `${name}@${scale}x.png`), Buffer.from(data, 'base64'));
};

const exitCode = await withIconPage('/tools/icon/?layers=1&car=0.5&shift=0.06', async ({ evaluate }) => {
  const draw = (kind, w, h) => evaluate(`window.__tvIcon('${kind}', ${w}, ${h})`);
  await json(path.dirname(BRAND), {});
  await json(BRAND, {
    assets: [
      { filename: 'App Icon - App Store.imagestack', idiom: 'tv', role: 'primary-app-icon', size: '1280x768' },
      { filename: 'App Icon.imagestack', idiom: 'tv', role: 'primary-app-icon', size: '400x240' },
      { filename: 'Top Shelf Image Wide.imageset', idiom: 'tv', role: 'top-shelf-image-wide', size: '2320x720' },
      { filename: 'Top Shelf Image.imageset', idiom: 'tv', role: 'top-shelf-image', size: '1920x720' },
    ],
  });
  for (const [name, w, h, scales] of [['App Icon', 400, 240, [1, 2]], ['App Icon - App Store', 1280, 768, [1]]]) {
    const stack = path.join(BRAND, `${name}.imagestack`);
    const drawn = [];
    for (const s of scales) drawn.push([s, await draw('icon', w * s, h * s)]);
    await json(stack, { layers: ['Front', 'Middle', 'Back'].map((l) => ({ filename: `${l}.imagestacklayer` })) });
    for (const l of ['Front', 'Middle', 'Back']) {
      const dir = path.join(stack, `${l}.imagestacklayer`);
      await json(dir, {});
      await imageset(path.join(dir, 'Content.imageset'), l.toLowerCase(), drawn.map(([s, d]) => [s, d[l.toLowerCase()]]));
    }
    if (name.endsWith('Store') && process.argv[2]) await writeFile(process.argv[2], Buffer.from(drawn[0][1].flat, 'base64'));
  }
  for (const [name, file, w] of [['Top Shelf Image', 'shelf', 1920], ['Top Shelf Image Wide', 'shelf-wide', 2320]]) {
    const drawn = [];
    for (const s of [1, 2]) drawn.push([s, (await draw('shelf', w * s, 720 * s)).flat]);
    await imageset(path.join(BRAND, `${name}.imageset`), file, drawn);
  }
  console.log(`wrote ${path.relative(process.cwd(), BRAND)}`);
});
// A canvas's PNG is RGBA and barely squeezed: resaved without the alpha where there is none (the App
// Store refuses one on the back layer), the set goes from 15 MB to 6 with every pixel the same.
const squeeze = spawnSync('python3', ['-c', `
import glob, sys
from PIL import Image
for f in glob.glob(glob.escape(sys.argv[1]) + '/**/*.png', recursive=True):
    im = Image.open(f).convert('RGBA')
    if im.getextrema()[3] == (255, 255): im = im.convert('RGB')
    im.save(f, optimize=True)
`, BRAND], { stdio: 'inherit' });
if (squeeze.status !== 0) console.error('the pictures were not resaved: python3 with Pillow is needed (they work, but are large and keep an alpha channel)');
process.exit(exitCode || squeeze.status);
