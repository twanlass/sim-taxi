// Who is playing, and what they are pressing. Every controller is a seat, and the keyboard is two:
// WASD with Space, and the arrows with Enter. The buttons are the game's (game/gamepad.js).
import { headingToStick } from '../game/freedrive.js';
import { turnHeading, turnReach } from '../game/keysteer.js';
import { deadZone } from '../game/gamepad.js';
import { toScreen } from './match.js';

const TRAVEL = 40;
const MIN_LEN = 12;              // px a stick past its dead zone reads as, at least
const TRIGGER_ON = 0.35;
const BACK_V = 1;
const QUARTER = Math.PI / 2;

export const KEYBOARDS = [
  { id: 'keys-wasd', name: 'WASD', hint: 'W to go, S to brake', up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', join: ['Space'] },
  { id: 'keys-arrows', name: 'Arrows', hint: '↑ to go, ↓ to brake', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', join: ['Enter', 'ShiftRight'] },
];

export function createSeats() {
  const down = new Set();
  const pressed = new Set();     // since the last `poll`
  const padWas = new Map();
  const ours = new Set(KEYBOARDS.flatMap((k) => [k.up, k.down, k.left, k.right, ...k.join]));
  window.addEventListener('keydown', (e) => {
    if (!ours.has(e.code) || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (!e.repeat) pressed.add(e.code);
    down.add(e.code);
  });
  window.addEventListener('keyup', (e) => down.delete(e.code));
  window.addEventListener('blur', () => down.clear());

  const pads = () => [...(navigator.getGamepads?.() ?? [])].filter((p) => p?.connected);
  const on = (pad, i) => {
    const b = pad.buttons[i];
    return Boolean(b) && (i === 6 || i === 7 ? b.value > TRIGGER_ON : b.pressed);
  };

  /** Every device whose go button went down since the last call: `[{ id, name }]`. */
  function poll() {
    const out = [];
    for (const k of KEYBOARDS) {
      if (k.join.some((c) => pressed.has(c))) out.push({ id: k.id, name: k.name });
    }
    pressed.clear();
    pads().forEach((pad) => {
      const is = on(pad, 0) || on(pad, 9);
      if (is && !padWas.get(pad.index)) out.push({ id: `pad-${pad.index}`, name: 'Controller' });
      padWas.set(pad.index, is);
    });
    return out;
  }

  function padSeat(index) {
    return () => {
      const pad = pads().find((p) => p.index === index);
      if (!pad) return { stick: null, gas: false, loco: false, brake: false };
      const v = deadZone(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
      return {
        stick: v ? { dx: v.x * TRAVEL, dy: v.y * TRAVEL, len: Math.max(MIN_LEN, v.mag * TRAVEL) } : null,
        gas: false,
        loco: on(pad, 0) || on(pad, 7),       // the game's own gas, flames and all
        brake: on(pad, 2) || on(pad, 4) || on(pad, 5) || on(pad, 6),
      };
    };
  }

  // The keys say what a driver says (game/keysteer.js): left and right are the street to the cab's
  // own left and right, swung out to over the hold, and every key is also the gas.
  function keySeat(k) {
    let dir = 0;
    let street = 0;
    let held = 0;
    let last = null;
    return ({ car, drive }) => {
      const now = performance.now();
      const dt = last === null ? 0 : Math.min(0.05, (now - last) / 1000);
      last = now;
      const want = (down.has(k.left) ? 1 : 0) - (down.has(k.right) ? 1 : 0);
      if (want !== dir) {
        dir = want;
        held = 0;
        if (dir) street = turnHeading(car.yaw, dir) - dir * QUARTER;
      } else held += dt;
      const back = down.has(k.down);
      let yaw = null;
      if (dir) yaw = street + dir * turnReach(held);
      else if (back && car.v < BACK_V) yaw = car.yaw + Math.PI;
      const p = yaw === null ? null : headingToStick(yaw, toScreen, drive.tune.stickCorrect);
      return {
        stick: p ? { dx: p.x * TRAVEL, dy: p.y * TRAVEL, len: TRAVEL } : null,
        gas: false,
        loco: !back && (down.has(k.up) || dir !== 0 || k.join.some((c) => down.has(c))),
        brake: back,
      };
    };
  }

  return {
    poll,
    seat: (id) => (id.startsWith('pad-') ? padSeat(Number(id.slice(4)))
      : keySeat(KEYBOARDS.find((k) => k.id === id))),
  };
}
