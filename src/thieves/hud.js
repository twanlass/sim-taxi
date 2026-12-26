// Everything drawn over the picture: the score cards, the clock, the tags pinned to cabs and goals.
// Plain elements rather than meshes, because the camera's scale moves by more than double and these
// have to stay the size a couch can read.
import * as THREE from 'three';
import { PALETTE } from '../palette.js';

const $ = (id) => document.getElementById(id);
const el = (cls, parent, html = '') => {
  const node = document.createElement('div');
  node.className = cls;
  node.innerHTML = html;
  parent.append(node);
  return node;
};

export const paint = (index) => PALETTE.thieves[index];

export function createHud(camera) {
  const cardsEl = $('cards');
  const pinsEl = $('pins');
  const shoutEl = $('shout');
  const clockEl = document.createElement('div');
  clockEl.id = 'clock';
  const at = new THREE.Vector3();
  let cards = [];
  let tags = [];
  let goals = [];
  let shoutLeft = 0;

  const project = (x, y, z) => {
    at.set(x, y, z).project(camera);
    return { x: (at.x * 0.5 + 0.5) * window.innerWidth, y: (0.5 - at.y * 0.5) * window.innerHeight };
  };
  const place = (node, p) => { node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`; };

  /** One card a cab, the clock in the middle, and a tag over each cab with a player in it (null is a robot). */
  function deal(match, names) {
    cardsEl.replaceChildren();
    pinsEl.replaceChildren();
    const half = Math.ceil(match.cabs.length / 2);
    cards = match.cabs.map((cab, k) => {
      if (k === half) cardsEl.append(clockEl);
      const node = el('card', cardsEl, `<div class="who"><span>${names[k] ?? 'Robot'}</span><span class="rank"></span></div><div class="cash">$0</div><div class="tank"><i></i></div>`);
      node.style.setProperty('--c', paint(k));
      return { cash: node.querySelector('.cash'), fuel: node.querySelector('i'), node };
    });
    tags = match.cabs.map((cab, k) => {
      const node = el('pin', pinsEl, '<div class="tag"></div>');
      node.style.setProperty('--c', paint(k));
      node.hidden = !names[k];
      node.firstChild.textContent = names[k] ?? '';
      return { node };
    });
    goals = match.riders.map(() => {
      const node = el('pin goal', pinsEl, '<div class="arrow"></div><div class="tag"></div>');
      return { node, arrow: node.children[0], tag: node.children[1] };
    });
  }

  function update(dt, match) {
    const { state } = match;
    const t = Math.ceil(state.phase === 'ready' ? 120 : state.t);
    clockEl.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    clockEl.classList.toggle('low', state.phase === 'play' && state.t < 15);
    match.cabs.forEach((cab, k) => {
      const card = cards[k];
      card.cash.textContent = `$${cab.cash}`;
      card.fuel.style.transform = `scaleX(${cab.fuel.toFixed(3)})`;
      card.node.classList.toggle('has', Boolean(cab.rider));
      place(tags[k].node, project(cab.car.x, cab.rider ? 7.2 : 4.4, cab.car.z));
    });

    const w = window.innerWidth;
    const h = window.innerHeight;
    const u = Math.min(w, h * 1.78) / 100;
    match.riders.forEach((r, k) => {
      const g = goals[k];
      const show = r.state === 'wait' || r.state === 'ride';
      g.node.hidden = !show;
      if (!show) return;
      const ride = r.state === 'ride';
      const spot = ride ? r.to : r;
      g.node.style.setProperty('--c', ride ? paint(r.holder.index) : PALETTE.thievesGoal);
      g.tag.textContent = ride ? `Drop $${r.fare}` : `$${r.fare}`;
      const p = project(spot.x, ride ? 2.5 : 4.8, spot.z);
      const pad = { l: u * 6, r: u * 6, t: u * 13, b: u * 4 };
      const off = p.x < pad.l || p.x > w - pad.r || p.y < pad.t || p.y > h - pad.b;
      g.node.classList.toggle('off', off);
      if (off) {
        const c = { x: w / 2, y: h / 2 };
        const q = { x: Math.min(w - pad.r, Math.max(pad.l, p.x)), y: Math.min(h - pad.b, Math.max(pad.t, p.y)) };
        const a = Math.atan2(p.y - q.y || p.y - c.y, p.x - q.x || (Math.abs(p.y - q.y) > 1 ? 0 : p.x - c.x));
        g.arrow.style.transform = `translate(${Math.cos(a) * u * 5.2}px, ${Math.sin(a) * u * 2.6}px) rotate(${a}rad)`;
        place(g.node, q);
      } else place(g.node, p);
    });

    if (shoutLeft > 0 && (shoutLeft -= dt) <= 0) shoutEl.hidden = true;
  }

  /** A word over a point in the world, floating up and gone. */
  function pop(text, x, z, hex) {
    const p = project(x, 5, z);
    const node = el('pop', pinsEl);
    node.textContent = text;
    node.style.setProperty('--c', hex);
    const base = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
    node.animate([
      { transform: `${base} scale(0.4)`, opacity: 1 },
      { transform: `${base} scale(1.15)`, opacity: 1, offset: 0.18 },
      { transform: `${base} translateY(-40%) scale(1)`, opacity: 1, offset: 0.7 },
      { transform: `${base} translateY(-90%) scale(1)`, opacity: 0 },
    ], { duration: 1100, easing: 'ease-out' }).onfinish = () => node.remove();
  }

  function shout(text, seconds = 0.8) {
    shoutEl.textContent = text;
    shoutEl.hidden = false;
    shoutLeft = seconds;
  }

  return {
    deal, update, pop, shout,
    show(on) { cardsEl.hidden = !on; pinsEl.hidden = !on; if (!on) shoutEl.hidden = true; },
  };
}
