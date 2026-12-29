// Ideas for the front of the parts pack, drawn on the same foil as the shipped one (tools/cardprops.js).
// Each is (g, W, H, u, pics); the bottom right is left clear for the price sticker.
import { GARAGE_ROOM as C } from '../src/palette.js';
const PAPER = '#F7F3E8', INK = '#1d2f57', YELLOW = '#f7bd1c';
const checks = (g, W, H, u, a, b) => {
  const c = W / 14;
  for (const y of [80, H - 80 - 2 * c]) for (let i = 0; i < 28; i++) { g.fillStyle = (i + (i >= 14)) % 2 ? a : b; g.fillRect((i % 14) * c, y + (i >= 14 ? c : 0), c + 1, c + 1); }
};
const rays = (g, W, H, x, y, hex, n = 18) => { g.fillStyle = hex; for (let i = 0; i < n; i++) { g.beginPath(); g.moveTo(x, y); for (const a of [i, i + 0.5]) g.lineTo(x + Math.cos((a / n) * 2 * Math.PI) * H, y + Math.sin((a / n) * 2 * Math.PI) * H); g.fill(); } };
const word = (g, text, size, x, y, { fill = PAPER, line = INK, wide = 44, turn = -0.07, deep = 0, side = line } = {}) => {
  g.save(); g.translate(x, y); g.rotate(turn); g.textAlign = 'center'; g.lineJoin = 'round'; g.font = `700 ${size}px "Space Grotesk"`;
  g.lineWidth = wide; g.strokeStyle = line;
  if (wide) for (let i = deep; i >= 0; i -= 3) g.strokeText(text, i * 0.8, i);
  if (deep) { g.fillStyle = side; for (let i = deep; i > 0; i -= 2) g.fillText(text, i * 0.8, i); }
  g.fillStyle = fill; g.fillText(text, 0, 0); g.restore();
};
/** One part, cut to what it covers, `size` across. As a shape in one color if `flat`, with a sticker's edge if `edge`. */
const part = (g, img, x, y, size, turn, { flat = null, edge = null, width = 14 } = {}) => {
  const c = document.createElement('canvas'); c.width = c.height = 560; const q = c.getContext('2d'); q.drawImage(img, 0, 0, 560, 560);
  const tint = (hex) => { const t = document.createElement('canvas'); t.width = t.height = 560; const r = t.getContext('2d'); r.drawImage(c, 0, 0); r.drawImage(c, 0, 0); r.globalCompositeOperation = 'source-in'; r.fillStyle = hex; r.fillRect(0, 0, 560, 560); return t; };
  g.save(); g.translate(x, y); g.rotate(turn);
  if (edge) { const e = tint(edge); for (let i = 0; i < 32; i++) g.drawImage(e, -size / 2 + Math.cos((i / 16) * Math.PI) * width, -size / 2 + Math.sin((i / 16) * Math.PI) * width, size, size); }
  g.drawImage(flat ? tint(flat) : c, -size / 2, -size / 2, size, size); g.restore();
};
export const COVERS = {
  mystery(g, W, H, u) {
    g.fillStyle = '#2F66C9'; g.fillRect(0, 0, W, H);
    rays(g, W, H, W / 2, H * 0.6, '#2757B0');
    checks(g, W, H, u, INK, YELLOW);
    word(g, '?', 960, W * 0.45, H * 0.862, { fill: YELLOW, line: INK, wide: 60, turn: -0.1, deep: 56, side: '#D98A12' });
    word(g, 'MYSTERY', 176, W / 2, H * 0.262); 
    word(g, 'PARTS', 176, W / 2, H * 0.375);
  },
  shapes(g, W, H, u, p) {
    g.fillStyle = '#8A4BC9'; g.fillRect(0, 0, W, H);
    rays(g, W, H, W / 2, H * 0.6, '#7A3FB6');
    const s = { flat: '#2A1546', edge: '#FFD84D', width: 11 };
    part(g, p.monster, 200, 700, 380, -0.1, s); part(g, p.goose, 500, 735, 370, 0.1, s); part(g, p.cowboy, 790, 720, 400, 0.2, s);
    part(g, p.jet, 220, 1060, 420, -0.1, s); part(g, p.glove, 560, 1010, 400, -0.15, s); part(g, p.eject, 830, 1000, 330, 0.12, s);
    checks(g, W, H, u, '#2A1546', '#FFD84D');
    word(g, '?', 210, 200, 775, { fill: PAPER, line: '#2A1546', wide: 0, turn: -0.1 });
    word(g, '?', 210, 575, 1080, { fill: PAPER, line: '#2A1546', wide: 0, turn: 0.1 });
    word(g, 'MYSTERY', 176, W / 2, H * 0.262, { line: '#2A1546' });
    word(g, 'PARTS', 176, W / 2, H * 0.375, { line: '#2A1546' });
  },
  blast(g, W, H, u, p) {
    g.fillStyle = C.red; g.fillRect(0, 0, W, H);
    rays(g, W, H, W / 2, H * 0.63, C.redDark);
    g.fillStyle = YELLOW; g.strokeStyle = INK; g.lineWidth = 22; g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i < 32; i++) { const r = i % 2 ? 230 : 390; g.lineTo(W / 2 + Math.cos((i / 16) * Math.PI) * r, H * 0.63 + Math.sin((i / 16) * Math.PI) * r); } g.closePath(); g.stroke(); g.fill();
    const s = { edge: PAPER, width: 13 };
    part(g, p.disco, 780, 690, 330, 0.25, s); part(g, p.goose, 200, 750, 330, -0.3, s); part(g, p.tyres, 190, 1070, 330, -0.2, s); part(g, p.sombrero, 770, 1010, 330, 0.3, s);
    part(g, p.jet, 480, 1090, 390, 0.1, s); part(g, p.glove, 480, 760, 400, -0.35, s);
    checks(g, W, H, u, C.ink, C.hazard);
    word(g, 'NEW', 160, W / 2, H * 0.25); word(g, 'PARTS', 230, W / 2, H * 0.385);
  },
  kraft(g, W, H) {
    g.fillStyle = '#C99A62'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#B98A52'; for (let i = 0; i < 900; i++) g.fillRect((i * 389) % W, (i * 613) % H, 14 + (i % 5) * 9, 3);
    // Tape across it, twice.
    const tape = (y, turn) => { g.save(); g.translate(W / 2, y); g.rotate(turn); g.beginPath(); g.rect(-W, -62, 2 * W, 124); g.clip(); g.fillStyle = YELLOW; g.fillRect(-W, -62, 2 * W, 124); g.fillStyle = '#26292F'; for (let x = -W; x < W; x += 130) { g.beginPath(); g.moveTo(x, 62); g.lineTo(x + 65, 62); g.lineTo(x + 165, -62); g.lineTo(x + 100, -62); g.fill(); } g.restore(); };
    tape(H * 0.56, 0.12); tape(H * 0.115, 0);
    word(g, 'MYSTERY', 178, W / 2, H * 0.285, { fill: '#26292F', wide: 0, turn: 0 });
    word(g, 'PARTS', 262, W / 2, H * 0.45, { fill: '#26292F', wide: 0, turn: 0 });
    g.save(); g.translate(W * 0.36, H * 0.755); g.rotate(-0.13); g.strokeStyle = C.red; g.lineWidth = 16; g.beginPath(); g.roundRect(-280, -150, 560, 300, 30); g.stroke();
    word(g, 'NO', 140, 0, -14, { fill: C.red, wide: 0, turn: 0 }); word(g, 'PEEKING', 118, 0, 104, { fill: C.red, wide: 0, turn: 0 }); g.restore();
  },
};
