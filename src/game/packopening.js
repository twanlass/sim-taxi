/**
 * Opening a pack of new parts (Tyler, 2026-12-25: "let's make the new parts pack a THING"): the lights go
 * down and the pack comes up big, a finger along its top tears the foil and light pours out, and the cards
 * burst from it face down to be turned over. Then they land on top of the deck (game/garagecards.js).
 *
 * Everything is in the deck's own stage px, and the pack and the cards are its things on springs. The money
 * goes as the foil gives way, never before: a tap well beside a whole pack puts it back for nothing.
 */

import { createStage, stageFor } from './newsprint.js';
import { tap as haptic } from '../util/haptics.js';

/** The pack as laid out, and where on it the foil tears: just under the checks its picture opens with. */
export const PACK = { w: 300, h: 438 };
const CUT = 68;
const BIG = 0.71;
const TOOTH = 6;
/** How much of the strip goes to each click under the finger. */
const TEAR_STEP = 0.07;
const FOIL = ['#e5342a', '#f7bd1c', '#ffffff', '#cfd6e0', '#1d2433', '#ff8a3c'];
const LIGHT = '#fff3c4';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const between = (a, b) => a + Math.random() * (b - a);

/** The strip of foil between two x, with the toothed edge it tears along. */
function strip(x0, x1) {
  const low = [];
  for (let x = Math.floor(x0 / 10) * 10; x <= x1 + 10; x += 10) low.push(`${clamp(x, x0, x1)}px ${CUT + ((x / 10) % 2 ? TOOTH : -TOOTH)}px`);
  return `polygon(${x0}px 0px,${x1}px 0px,${low.reverse().join(',')})`;
}
const BODY = `polygon(${Array.from({ length: PACK.w / 10 + 1 }, (_, i) => `${i * 10}px ${CUT + (i % 2 ? TOOTH : -TOOTH)}px`).join(',')},${PACK.w}px ${PACK.h}px,0px ${PACK.h}px)`;

export const PACK_CSS = `
#garage-ui .gp-dim { position: absolute; inset: 0; z-index: 600; background: #12151d; opacity: .88; animation: gp-in .3s; }
@keyframes gp-in { from { opacity: 0; } }
#garage-ui .gp-dim, #garage-ui .gp-label { transition: opacity .35s; }
#garage-ui .gp-gone { opacity: 0 !important; }
#garage-ui .gp-flash { position: absolute; inset: 0; z-index: 750; opacity: 0; pointer-events: none; background: ${LIGHT}; }
#garage-ui .gp-bits { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 760; pointer-events: none; }
#garage-ui > .press-stage { pointer-events: none; }
#garage-ui .gp-pack, #garage-ui .gp-pack > * { position: absolute; inset: 0; }
#garage-ui .gp-strip, #garage-ui .gp-off, #garage-ui .gp-glow, #garage-ui .gp-finger, #garage-ui .gp-sheen { visibility: hidden; }
#garage-ui .gp-open .gp-glow, #garage-ui .gp-open .gp-sheen { visibility: visible; }
#garage-ui .gp-sheen { position: absolute; inset: 0; overflow: hidden; }
#garage-ui .gp-sheen i { position: absolute; left: 70px; top: -120px; width: 120px; height: 680px;
  background: linear-gradient(90deg, #fff0, #ffffff8c 45%, #7fe3ff59 62%, #ff8be03d 78%, #fff0); }
#garage-ui .gp-pack .gp-glow { inset: auto; top: -172px; height: 244px; transform-origin: 50% 100%; opacity: 0;
  background: linear-gradient(0deg, #fffbe6, #ffd84d 30%, #ffb40000); clip-path: polygon(0 100%, 100% 100%, 118% 0, -18% 0); }
#garage-ui .gp-pack .gp-finger { inset: auto; left: 0; top: 38px; width: 60px; height: 60px; margin-left: -30px; box-sizing: border-box; border-radius: 50%;
  background: #fff; border: 6px solid #1d2f57; animation: gp-tear 1.5s ease-in-out infinite; }
@keyframes gp-tear { 0% { transform: none; opacity: 0; } 15%, 75% { opacity: 1; } 100% { transform: translateX(${PACK.w}px); opacity: 0; } }
`;

/** The pack's insides: its picture in the three pieces it comes apart into. `more` is stuck to the front. */
export function packHtml(src, more) {
  const img = `<img alt="" draggable="false" src="${src}">`;
  const mask = `-webkit-mask:url(${src}) 0 0/100% 100%;mask:url(${src}) 0 0/100% 100%`;
  return `<div class="gp-pack"><div class="gp-glow"></div><div class="gp-strip">${img}</div><div class="gp-off">${img}</div>
    <div class="gp-body">${img}${more}<div class="gp-sheen" style="${mask}"><i></i></div></div><div class="gp-finger"></div></div>`;
}

/** Turn a card: face down at 0, face up at 1. */
export function turnCard(el, u) {
  const a = (1 - u) * 180;
  const front = el.querySelector('.gc-front');
  const rear = el.querySelector('.gc-rear');
  const lift = 1 + Math.sin(u * Math.PI) * 0.16;
  front.style.visibility = a > 90 ? 'hidden' : 'visible';
  rear.style.visibility = a > 90 ? 'visible' : 'hidden';
  front.style.transform = u === 1 ? '' : `perspective(1400px) rotateY(${-a}deg) scale(${lift})`;
  rear.style.transform = `perspective(1400px) rotateY(${180 - a}deg) scale(${lift})`;
}

/**
 * `onPaid()` as the foil gives way: whoever is asked answers with `deal(cards)`, now or a moment later.
 * `onDone(cards)` when they have all been seen, `onCancel()` for a pack put back whole.
 */
export function createOpening({ stage, width, height, pack, calm, onPaid, onDone, onCancel }) {
  const W = width;
  const H = height;
  const cx = W / 2;
  const cy = H / 2 - 3;
  const add = (cls, html = '') => {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    stage.append(el);
    return el;
  };
  const dim = add('gp-dim');
  const flash = add('gp-flash');
  // The shift strips' own line (`.press-tap`, newspaper.css) on their own stage, so it is the same size in the
  // same place on every screen (Tyler, 2026-12-29).
  const foot = createStage(stage.parentElement);
  const label = document.createElement('div');
  label.className = 'press-tap gp-label';
  label.textContent = 'Tear it open';
  foot.node.append(label);
  /** Where the strips have it, unless the pack or the cards reach down that far, as they do on a squarer screen. */
  const sit = (low) => {
    const box = stage.parentElement;
    const { scale } = stageFor(box.clientWidth, box.clientHeight);
    const top = box.clientHeight / 2 + (foot.h / 2 - 38) * scale;
    label.style.bottom = `${18 - Math.max(0, ((low + 5) * box.clientHeight) / H - top) / scale}px`;
  };
  sit(cy + (PACK.h / 2) * BIG);
  const canvas = document.createElement('canvas');
  canvas.className = 'gp-bits';
  canvas.width = W * 2;
  canvas.height = H * 2;
  stage.append(canvas);
  const ink = canvas.getContext('2d');
  ink.scale(2, 2);
  const part = (name) => pack.el.querySelector(`.gp-${name}`);

  let phase = 'in';        // in, tear, burst, reveal, home, over
  let cards = [];
  let bits = [];
  let todo = [];           // `{ at, run }`, in seconds of `t`
  let t = 0;
  let cutTo = 0;           // how much of the strip has been torn, and `cut` a little behind it
  let cut = 0;
  let dir = 1;             // which end it was started from
  let gripped = false;
  let stroke = false;
  let auto = false;        // torn by a button
  let finger = null;
  let [tiltX, tiltY, fly] = [0, 0, 0];
  const after = (ms, run) => todo.push({ at: t + ms / 1000, run });
  const slit = cy + (CUT - PACK.h / 2) * BIG;
  const wide = PACK.w * BIG;

  function spray(x, y, n, speed, up = 0, spread = Math.PI * 2) {
    for (let i = 0; i < (calm ? n / 6 : n); i++) {
      const a = -Math.PI / 2 + between(-0.5, 0.5) * spread;
      const v = speed * between(0.35, 1);
      bits.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - up, r: between(0, 6), vr: between(-14, 14),
        w: between(4, 11), h: between(3, 7), life: between(0.7, 1.7), color: FOIL[Math.floor(Math.random() * FOIL.length)],
      });
    }
  }

  Object.assign(pack, { z: 700, held: false, k: 120 });
  pack.go(cx, cy, 0, BIG);
  pack.el.classList.add('gp-open');
  after(380, () => { if (phase === 'in') phase = 'tear'; });

  function burst() {
    haptic('burst');
    phase = 'burst';
    gripped = false;
    cutTo = 1;
    label.classList.add('gp-gone');
    flash.animate([{ opacity: calm ? 0.2 : 0.72 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
    spray(cx, slit, 110, 760, 180, Math.PI * 1.25);
    onPaid();
  }
  function deal(dealt) {
    if (phase !== 'burst' || cards.length) return;
    cards = dealt;
    const mid = (cards.length - 1) / 2;
    cards.forEach((c, i) => {
      // They come up out of the mouth of the pack, behind its front.
      Object.assign(c, { x: cx, y: cy + 20, s: 0.45, r: 0, z: 690 - i, k: 150, flip: 0, turned: false, wait: true });
      c.go(cx + (i - mid) * 12, cy + 10, (i - mid) * 3, 0.475);
      turnCard(c.el, 0);
      after(120 + i * 55, () => { c.vy = -900; c.go(cx + (i - mid) * 70, cy - 74 + Math.abs(i - mid) * 10, (i - mid) * 10, 0.55); });
    });
    after(260, () => { pack.k = 60; pack.go(cx, H + 300, 16, BIG * 0.95); });
    after(760, () => {
      pack.drop();
      cards.forEach((c, i) => after(i * 80, () => { Object.assign(c, { z: 700 + i, k: 190, wait: false }); }));
      phase = 'reveal';
      label.textContent = 'Tap to continue';
      sit(cy + 4 + 167 * spread().s);
      label.classList.remove('gp-gone');
      if (!cards.length) home();
    });
  }
  /** The cards in a row: how far apart, and how big. */
  function spread() {
    const pitch = Math.min(232, (W - 40) / Math.max(1, cards.length));
    return { pitch, s: Math.min(0.64, (pitch - 12) / 264) };
  }
  function flip(c) {
    if (!c || c.turned || phase !== 'reveal') return;
    haptic('card');
    Object.assign(c, { turned: true, z: 740, vs: c.vs + 1.3 });
    after(110, () => spray(c.to.x, c.to.y, 22, 380, 60));
    if (cards.some((o) => !o.turned)) return;
    label.classList.add('gp-gone');
    after(1000, home);
  }
  const fade = () => { for (const el of [dim, label]) el.classList.add('gp-gone'); };
  function home() {
    if (phase !== 'reveal') return;
    phase = 'home';
    fade();
    for (const c of cards) turnCard(c.el, 1);
    onDone(cards);
    after(650, stop);
  }
  function cancel() {
    if (phase !== 'tear' || cutTo > 0) return;
    phase = 'home';
    pack.el.classList.remove('gp-open');
    part('finger').style.visibility = '';
    part('pack').style.transform = '';
    fade();
    onCancel();
    after(400, stop);
  }
  function stop() {
    for (const el of [dim, flash, canvas]) el.remove();
    foot.close();
    todo = [];
    phase = 'over';
  }

  return {
    deal, cancel, stop,
    get over() { return phase === 'over'; },
    get phase() { return phase; },
    get busy() { return phase !== 'over' && phase !== 'home'; },
    /** A button's turn: tear it, turn the next card over, or send them home. */
    advance() {
      if (phase === 'tear') auto = true;
      else if (phase === 'reveal') { const c = cards.find((o) => !o.turned && !o.wait); if (c) flip(c); else if (cards.every((o) => o.turned)) home(); }
    },
    down(g) {
      finger = g;
      if (phase === 'tear' && Math.abs(g.x - cx) < 190 && g.y < cy - 10) {
        gripped = true;
        if (cutTo === 0) dir = g.x < cx ? 1 : -1;
      }
      // Only a touch that starts here counts: the finger that tore the pack may still be down.
      stroke = phase === 'reveal';
      if (!stroke) return;
      const c = cards.find((o) => !o.wait && Math.abs(o.x - g.x) < 136 * o.s && Math.abs(o.y - g.y) < 190 * o.s);
      // A tap beside them turns the next one: the line says to tap, not where.
      if (c) flip(c);
      else this.advance();
    },
    move(g) {
      finger = g;
      if (phase === 'tear' && gripped) {
        const u = (g.x - (cx - wide / 2)) / wide;
        const had = cutTo;
        cutTo = clamp(Math.max(cutTo, dir > 0 ? u : 1 - u), 0, 1);
        if (Math.floor(cutTo / TEAR_STEP) > Math.floor(had / TEAR_STEP)) haptic('tear');
        if (cutTo > had) spray(cx + ((dir > 0 ? cutTo : 1 - cutTo) - 0.5) * wide, slit, Math.ceil((cutTo - had) * 26), 260, 60, 2.4);
        if (cutTo > 0.93) burst();
      }
      // A stroke along the row turns them as it goes.
      if (phase === 'reveal' && stroke) for (const c of cards) if (!c.wait && Math.abs(c.x - g.x) < 60 && Math.abs(c.y - g.y) < 115) flip(c);
    },
    up(g) {
      finger = null;
      gripped = false;
      if (g.tap && Math.abs(g.x - cx) > 150) cancel();
    },
    tick(dt, now) {
      if (phase === 'over') return;
      t += dt;
      const due = todo.filter((d) => d.at <= t);
      todo = todo.filter((d) => d.at > t);
      for (const d of due) d.run();
      if (phase === 'over') return;
      if (auto && phase === 'tear') { cutTo = Math.min(1, cutTo + dt * 2.6); if (cutTo === 1) burst(); }
      cut += (cutTo - cut) * (1 - Math.exp(-dt * 26));
      if (phase === 'in' || phase === 'tear' || (phase === 'burst' && pack.el.isConnected)) {
        const on = finger && phase === 'tear';
        const sway = calm ? 0 : 1;
        const soft = 1 - Math.exp(-dt * 9);
        tiltY += ((on ? clamp((finger.x - cx) / 9, -20, 20) : Math.sin(now / 900) * 9 * sway) - tiltY) * soft;
        tiltX += ((on ? clamp((cy - finger.y) / 11, -14, 14) : Math.cos(now / 1100) * 5 * sway) - tiltX) * soft;
        const shake = phase === 'tear' ? cut * 5.2 * sway : 0;
        part('pack').style.transform = `perspective(1240px) translate(${between(-shake, shake)}px, ${between(-shake, shake)}px) rotateX(${tiltX}deg) rotateY(${tiltY}deg)`;
        part('sheen').firstChild.style.transform = `translateX(${tiltY * 14}px) rotate(18deg)`;
        // Whole until it is torn: two pieces of one picture edge to edge show the seam.
        const torn = cut > 0.004;
        const x = dir > 0 ? cut * PACK.w : PACK.w - cut * PACK.w;
        part('body').style.clipPath = torn ? BODY : '';
        part('strip').style.visibility = part('off').style.visibility = torn ? 'visible' : '';
        part('strip').style.clipPath = dir > 0 ? strip(x, PACK.w) : strip(0, x);
        if (phase === 'burst') fly += dt * 3.2;
        const off = part('off').style;
        off.clipPath = dir > 0 ? strip(0, x) : strip(x, PACK.w);
        off.transformOrigin = `${x}px ${CUT}px`;
        off.transform = `translate(${dir * fly * 380}px, ${-fly * 520 + fly * fly * 340}px) rotate(${dir * (cut * 34 + fly * 330)}deg)`;
        const glow = part('glow').style;
        glow.opacity = clamp(Math.min(1, cut * 1.8) - fly * 1.6, 0, 1);
        glow.left = `${dir > 0 ? 0 : x}px`;
        glow.width = `${cut * PACK.w}px`;
        glow.transform = `scaleY(${0.25 + cut * 0.9 + Math.sin(now / 60) * 0.05 * sway})`;
        part('finger').style.visibility = phase === 'tear' && cutTo === 0 && !finger ? 'visible' : '';
      }
      if (phase === 'reveal') {
        const { pitch, s } = spread();
        cards.forEach((c, i) => {
          if (c.wait) return;
          const side = i - (cards.length - 1) / 2;
          c.go(cx + side * pitch, cy + 4 + (calm ? 0 : Math.sin(now / 420 + i * 0.9) * (c.turned ? 1.5 : 4)), c.turned ? 0 : side * 2, s);
        });
      }
      for (const c of cards) if (c.turned && c.flip < 1) { c.flip = calm ? 1 : Math.min(1, c.flip + dt * 4.6); turnCard(c.el, c.flip); }
      ink.clearRect(0, 0, W, H);
      bits = bits.filter((b) => (b.life -= dt) > 0 && b.y < H + 30);
      for (const b of bits) {
        const drag = Math.exp(-dt * 1.7);
        b.vx *= drag;
        b.vy = b.vy * drag + 720 * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.r += b.vr * dt;
        ink.save();
        ink.translate(b.x, b.y);
        ink.rotate(b.r);
        ink.scale(1, Math.cos(b.r * 1.7));
        ink.globalAlpha = Math.min(1, b.life * 3);
        ink.fillStyle = b.color;
        ink.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ink.restore();
      }
    },
  };
}
