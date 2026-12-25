/**
 * Apple TV's icon, laid out wide from the same taxi render as the phone's (tools/icon/icon.js):
 * three layers tvOS slides over one another as the icon is focused.
 *
 *   back    the purple sunburst, opaque (tvOS requires it)
 *   middle  the wordmark, and the shadow and skids under the car
 *   front   the taxi and its flames
 *
 * The Top Shelf pictures are the same three flattened.
 */
const EXTRUDE = '#3E1878';

/** Where things go, in fractions of the height, off the frame's centre line. */
const LAYOUT = {
  icon: { carSize: 1.12, carX: 0.42, carY: 0.03, cap: 0.172, wordX: -0.73, wordY: -0.02 },
  shelf: { carSize: 1.5, carX: 0.55, carY: 0.02, cap: 0.2, wordX: -1.02, wordY: 0.02 },
};

function layer(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  return [canvas, ctx];
}

function sunburst(w, h, x, y, { ramp, rays, rayAlpha }) {
  const [canvas, ctx] = layer(w, h);
  const reach = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
  const fill = ctx.createRadialGradient(x, y, 0, x, y, reach);
  for (const [at, colour] of ramp) fill.addColorStop(at, colour);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  const fade = ctx.createRadialGradient(x, y, 0, x, y, reach);
  fade.addColorStop(0, `rgba(255,255,255,${rayAlpha})`);
  fade.addColorStop(0.55, `rgba(255,255,255,${rayAlpha * 0.8})`);
  fade.addColorStop(0.95, 'rgba(255,255,255,0)');
  ctx.fillStyle = fade;
  const step = (2 * Math.PI) / rays;
  for (let k = 0; k < rays; k += 2) {
    const a = -Math.PI / 4 + k * step - step / 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * reach * 1.1, y + Math.sin(a) * reach * 1.1);
    ctx.lineTo(x + Math.cos(a + step) * reach * 1.1, y + Math.sin(a + step) * reach * 1.1);
    ctx.fill();
  }
  return canvas;
}

function wordmark(ctx, x, y, cap) {
  // Space Grotesk's capitals stand 0.7 of the type size.
  ctx.font = `700 ${cap / 0.7}px "Icon Grotesk"`;
  ctx.letterSpacing = `${cap * 0.03}px`;
  ctx.textBaseline = 'alphabetic';
  const gap = cap * 0.28;
  const lines = [['ROCKET', y - gap / 2], ['RIDES', y + gap / 2 + cap]];
  const depth = Math.max(2, Math.round(cap * 0.13));
  for (const [text, base] of lines) {
    ctx.fillStyle = EXTRUDE;
    for (let d = depth; d > 0; d--) ctx.fillText(text, x + d * 0.7, base + d);
  }
  for (const [text, base] of lines) {
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, base);
  }
}

export async function composeTvIcon(art) {
  const face = new FontFace('Icon Grotesk', 'url(/assets/fonts/SpaceGrotesk-latin.woff2)', { weight: '300 700' });
  document.fonts.add(await face.load());
  /** `kind` 'icon' answers { back, middle, front }, 'shelf' the three flattened as { flat }. */
  return (kind, w, h) => {
    const at = LAYOUT[kind];
    const cx = w / 2 + at.carX * h;
    const cy = h / 2 + at.carY * h;
    const size = at.carSize * h;
    const put = (ctx, img) => ctx.drawImage(img, cx - size / 2, cy - size / 2, size, size);
    const back = sunburst(w, h, cx, cy, art);
    const [middle, mctx] = layer(w, h);
    put(mctx, art.ground);
    wordmark(mctx, w / 2 + at.wordX * h, h / 2 + at.wordY * h, at.cap * h);
    const [front, fctx] = layer(w, h);
    put(fctx, art.car);
    const [flat, ctx] = layer(w, h);
    for (const l of [back, middle, front]) ctx.drawImage(l, 0, 0);
    const url = (c) => c.toDataURL('image/png').split(',')[1];
    return { back: url(back), middle: url(middle), front: url(front), flat: url(flat) };
  };
}
