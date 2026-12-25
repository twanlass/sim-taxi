// The shop invoice, drawn as ONE picture. It used to be a stack of HTML text on a tilted, blended layer, and the browser
// sometimes dropped the lettering when the graphics card was busy with the 3D. `willReadFrequently` keeps this canvas off
// the graphics card, so the text is plain pixels by the time it gets there. The real buttons sit on top, invisible.
import paperUrl from './paper.webp';
import thumbUrl from './thumb.webp';
export const PW = 360,
  PH = 432,
  ROW = 92,
  RH = 40,
  GO = { x: 18, y: 378, w: 157, h: 44 },
  EXIT = { ...GO, x: 185 };
const DOES = 206,
  // The dice: how long a roll takes, and each face's spots on a 3 x 3 grid.
  ROLL = 0.6,
  FACES = [[4], [2, 6], [2, 4, 6], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const BLUE = '#28456f',
  INK = '#23262c',
  RED = '#c2261d',
  SG = '"Space Grotesk"',
  HAND = '"Covered By Your Grace"';
const load = (u) =>
  new Promise((r) => {
    const i = new Image();
    i.onload = () => r(i);
    i.src = u;
  });
const TICK = [
  [8, 25, 11, 28, 14, 32, 16, 37],
  [16, 37, 21, 25, 29, 13, 41, 5],
];
const now = () => performance.now() / 1000,
  out = (t) => 1 - (1 - t) ** 3,
  sat = (t) => Math.max(0, Math.min(1, t));

export function createSheet(cv, calm) {
  const c = cv.getContext('2d', { willReadFrequently: true }),
    back = document.createElement('canvas');
  let paper,
    thumb,
    s = 0,
    st = null,
    raf = 0,
    stampAt = -9,
    liftAt = -9,
    shakeAt = -9,
    diceAt = -9,
    rolledAt = -9;
  const at = {};
  let rolls = 0;
  const t = (x, y, str, font, fill, align = 'left', gap = 0) => {
    c.font = font;
    c.fillStyle = fill;
    c.textAlign = align;
    c.letterSpacing = gap + 'px';
    c.fillText(str, x, y);
    c.letterSpacing = '0px';
  };
  const line = (x0, y0, x1, y1, w, col) => {
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
  };
  const round = (x, y, w, h, r) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };

  function letterhead() {
    // the shop's mark: a little taxi
    c.save();
    c.translate(18, 13);
    c.fillStyle = BLUE;
    c.beginPath();
    c.moveTo(1, 19);
    c.lineTo(1, 12);
    c.quadraticCurveTo(1, 10, 4, 9.6);
    c.lineTo(9, 9);
    c.lineTo(12.5, 3.6);
    c.quadraticCurveTo(13, 3, 14, 3);
    c.lineTo(25, 3);
    c.quadraticCurveTo(26, 3, 26.6, 3.8);
    c.lineTo(30.5, 9);
    c.lineTo(36, 9.8);
    c.quadraticCurveTo(38, 10.2, 38, 12.5);
    c.lineTo(38, 19);
    c.closePath();
    c.fill();
    c.fillRect(16, -0.6, 7, 2.8);
    c.restore();
    c.save();
    c.translate(18, 13);
    c.fillStyle = '#ece0c2';
    c.beginPath();
    c.moveTo(11.6, 9);
    c.lineTo(14.4, 4.8);
    c.lineTo(18.6, 4.8);
    c.lineTo(18.6, 9);
    c.closePath();
    c.fill();
    c.beginPath();
    c.moveTo(20.2, 9);
    c.lineTo(20.2, 4.8);
    c.lineTo(25, 4.8);
    c.lineTo(28, 9);
    c.closePath();
    c.fill();
    for (let i = 0; i < 9; i++) c.fillRect(3 + i * 3.8, 11.6 + (i % 2) * 1.7, 1.9, 1.7);
    for (const x of [9.5, 29.5]) {
      c.fillStyle = '#ece0c2';
      c.beginPath();
      c.arc(x, 19, 5.2, 0, 7);
      c.fill();
      c.fillStyle = BLUE;
      c.beginPath();
      c.arc(x, 19, 4, 0, 7);
      c.fill();
      c.fillStyle = '#ece0c2';
      c.beginPath();
      c.arc(x, 19, 1.5, 0, 7);
      c.fill();
    }
    c.restore();
    t(63, 26, 'CLOUD CITY GARAGE', `700 16.5px ${SG}`, BLUE, 'left', 0.1);
    t(63, 38, 'Repairs, speed parts, no questions', `500 9.2px ${SG}`, BLUE);
    t(342, 22, 'INVOICE', `700 10px ${SG}`, BLUE, 'right', 1);
    t(342, 38, '#' + st.no, `700 14px ${SG}`, RED, 'right', 0.6);
    // the form at the top, filled in by hand
    c.strokeStyle = BLUE;
    c.lineWidth = 1;
    round(18, 45, 324, 28, 2);
    c.stroke();
    const F = [
      [18, 'DATE', st.day],
      [88, 'PLATE', 'NO BRKS'],
      [180, 'MILES', '214,806'],
      [262, 'MECHANIC', 'T. Dub'],
    ];
    for (const [x, k, v] of F) {
      if (x > 18) line(x, 45, x, 73, 1, BLUE);
      t(x + 5, 53.5, k, `700 7px ${SG}`, BLUE, 'left', 0.4);
      t(x + 8, 70, v, `18px ${HAND}`, INK);
    }
    c.fillStyle = BLUE;
    c.fillRect(18, 77, 324, 15);
    const h = `700 8.5px ${SG}`;
    t(56, 87.6, 'WORK', h, '#f3e8cd', 'left', 0.8);
    t(DOES, 87.6, 'WHAT IT DOES', h, '#f3e8cd', 'left', 0.8);
    t(336, 87.6, 'PRICE', h, '#f3e8cd', 'right', 0.8);
  }
  // The last line: a die, and what it costs to throw it.
  function dice(T) {
    const y = ROW + 5 * RH,
      m = y + RH / 2 + 1,
      u = calm ? 1 : sat((T - rolledAt) / ROLL),
      k = calm ? 1 : sat((T - diceAt) / 0.32),
      dx = k < 1 ? Math.sin(k * 19) * 7 * (1 - k) : 0,
      ink = st.roll ? RED : '#28456f80';
    c.save();
    c.translate(33 + dx, m - Math.sin(u * Math.PI) * 9);
    c.rotate(-0.12 + out(u) * Math.PI * 4);
    round(-12, -12, 24, 24, 5);
    c.fillStyle = ink;
    c.fill();
    c.fillStyle = '#f3e8cd';
    // Mid-throw it shows a new face every 70 ms, and it lands on the one this throw was always going to be.
    const face = FACES[(rolls * 2 + 4 + (u < 1 ? Math.floor((T - rolledAt) / 0.07) : 0)) % 6];
    for (const p of face) {
      c.beginPath();
      c.arc(((p % 3) - 1) * 6.4, (Math.floor(p / 3) - 1) * 6.4, 2.3, 0, 7);
      c.fill();
    }
    c.restore();
    t(56 + dx, m + 8, st.roll ? 'Roll for other parts' : "That's all we've got", `25px ${HAND}`, ink);
    t(338 + dx, m + 8, st.roll, `25px ${HAND}`, ink, 'right');
    return u < 1 || k < 1;
  }
  function paint() {
    raf = 0;
    if (!paper || !st || !s) return;
    const T = now();
    let busy = false;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    c.drawImage(back, 0, 0);
    c.setTransform(s, 0, 0, s, 0, 0);
    c.textBaseline = 'alphabetic';
    c.lineCap = c.lineJoin = 'round';
    letterhead();
    st.rows.forEach((r, i) => {
      const y = ROW + i * RH,
        m = y + RH / 2;
      if (r.touched) {
        c.save();
        c.globalCompositeOperation = 'multiply';
        c.globalAlpha = 0.45;
        c.translate(r.x + 18, m);
        c.rotate((r.r * Math.PI) / 180);
        c.drawImage(thumb, -16, -20, 32, 41);
        c.restore();
      }
      line(18, y + RH, 342, y + RH, 0.8, '#28456f80');
      c.strokeStyle = BLUE;
      c.lineWidth = 2;
      c.strokeRect(22, m - 11, 22, 22);
      // New parts are written in one line after the other, left to right, as the die settles.
      const w = calm || i === 0 ? 1 : sat((T - rolledAt - 0.18 - i * 0.09) / 0.22);
      if (w < 1) busy = true;
      c.save();
      c.beginPath();
      c.rect(50, y, 300 * w, RH);
      c.clip();
      t(54, m + 9, r.name, `27px ${HAND}`, INK);
      r.does.forEach((d, k) => {
        const last = r.warn && k === r.does.length - 1;
        t(DOES, m + 3.4 + (k - (r.does.length - 1) / 2) * 11.5, d, `${last ? 700 : 500} 10.5px ${SG}`, last ? RED : BLUE);
      });
      t(338, m + 9, r.price, `25px ${HAND}`, r.sold ? RED : INK, 'right');
      c.restore();
      if (r.on) {
        const u = calm ? 1 : sat((T - at[r.id]) / 0.2);
        if (u < 1) busy = true;
        c.save();
        c.translate(14, m - 29);
        c.strokeStyle = RED;
        c.lineWidth = 5;
        c.setLineDash([62, 99]);
        c.lineDashOffset = 62 * (1 - u);
        c.beginPath();
        c.moveTo(TICK[0][0], TICK[0][1]);
        for (const b of TICK) c.bezierCurveTo(...b.slice(2));
        c.stroke();
        c.restore();
      }
    });
    if (dice(T)) busy = true;
    // the total
    const q = calm ? 1 : sat((T - shakeAt) / 0.32),
      dx = q < 1 ? Math.sin(q * 19) * 7 * (1 - q) : 0,
      col = st.short ? RED : INK;
    if (q < 1) busy = true;
    t(
      18,
      358,
      st.short || 'No refunds. No brakes.',
      st.short ? `700 12px ${SG}` : `500 9.2px ${SG}`,
      st.short ? RED : BLUE,
    );
    c.font = `32px ${HAND}`;
    const w = c.measureText(st.total).width;
    t(338 + dx, 360, st.total, `32px ${HAND}`, col, 'right');
    t(326 - w + dx, 358, 'TOTAL', `700 12px ${SG}`, BLUE, 'right', 0.6);
    line(334 - w + dx, 364, 342 + dx, 363.4, 1.4, col);
    line(334 - w + dx, 367, 342 + dx, 366.4, 1.4, col);
    // the pay slip, past the perforation
    c.save();
    c.setLineDash([1, 5]);
    line(6, 372.5, 354, 372.5, 2, '#28456fa0');
    c.restore();
    round(GO.x, GO.y, GO.w, GO.h, 6);
    if (st.paid) {
      c.strokeStyle = '#28456f90';
      c.lineWidth = 1.5;
      c.stroke();
    } else {
      c.fillStyle = st.off ? '#5a5f6899' : '#2a57c4';
      c.fill();
    }
    t(GO.x + GO.w / 2, GO.y + 29, st.go, `700 21px ${SG}`, st.paid ? BLUE : '#fff', 'center');
    round(EXIT.x + 1, EXIT.y + 1, EXIT.w - 2, EXIT.h - 2, 5);
    c.strokeStyle = BLUE;
    c.lineWidth = 2;
    c.stroke();
    t(EXIT.x + EXIT.w / 2, EXIT.y + 29, 'Exit', `700 21px ${SG}`, BLUE, 'center');
    // The stamp comes down on what was just paid for, and fades to let the next thing be picked.
    const fade = st.paid ? 1 : calm ? 0 : 1 - sat((T - liftAt) / 0.3);
    if (fade > 0) {
      const u = calm ? 1 : sat((T - stampAt) / 0.24);
      if (u < 1 || fade < 1) busy = true;
      c.save();
      c.translate(178, 196);
      c.rotate(-0.22);
      c.scale(2.4 - 1.4 * out(u), 2.4 - 1.4 * out(u));
      c.globalAlpha = 0.88 * u * fade;
      c.globalCompositeOperation = 'multiply';
      c.strokeStyle = RED;
      c.lineWidth = 6;
      round(-108, -42, 216, 84, 10);
      c.stroke();
      t(3, 23, 'PAID', `700 66px ${SG}`, RED, 'center', 4);
      c.restore();
    }
    if (busy) raf = requestAnimationFrame(paint);
  }
  const again = () => {
    if (!raf) raf = requestAnimationFrame(paint);
  };
  const fit = () => {
    if (!paper || !s) return;
    back.width = cv.width;
    back.height = cv.height;
    const b = back.getContext('2d', { willReadFrequently: true });
    b.imageSmoothingQuality = 'high';
    b.drawImage(paper, 0, 0, back.width, back.height);
  };
  Promise.all([
    load(paperUrl),
    load(thumbUrl),
    document.fonts.load(`700 20px ${SG}`),
    document.fonts.load(`500 20px ${SG}`),
    document.fonts.load(`20px ${HAND}`),
  ]).then(([p, h]) => {
    paper = p;
    thumb = h;
    fit();
    paint();
  });
  return {
    set(next) {
      for (const r of next.rows) if (r.on && !st?.rows.find((o) => o.id === r.id)?.on) at[r.id] = now();
      if (next.paid && !st?.paid) stampAt = now();
      if (!next.paid && st?.paid) liftAt = now();
      st = next;
      again();
    },
    size(k) {
      const n = Math.min(3, k * (devicePixelRatio || 1));
      if (n === s) return;
      s = n;
      cv.width = Math.round(PW * s);
      cv.height = Math.round(PH * s);
      fit();
      paint();
    },
    /** Can't afford it: the total shakes, or the dice. */
    shake(what) {
      if (what === 'dice') diceAt = now();
      else shakeAt = now();
      again();
    },
    /** Throw the die. The new rows come with the next `set`. */
    roll() {
      rolls++;
      rolledAt = now();
      again();
    },
  };
}
