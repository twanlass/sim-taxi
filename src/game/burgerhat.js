/**
 * The burger hat (shop part `burger`): what the burger drive-through is for (Tyler, 2027-01-01: "Lets keep it simple - unlock
 * a special burger hat. Keep the whole sequence too with the drive through chatter"). It is bought at the window, lands on the
 * roof as the taxi pulls out, does nothing, and stays on for the run like any other hat. The garage never sells it.
 *
 * In Joystick mode the tank is bottomless, so the fuel the stop used to sell bought nothing there, and clipping the lot with
 * a rider aboard cost $10 and 12 seconds for it ("you can accidentally tap on or go through the burger drive-through
 * mid-round"). So the taxi is taken in only off the gas (`willing` in game/drivethru.js), and not at all with the hat on.
 */
export const burgerHatOn = (search = globalThis.window?.location?.search ?? '') => new URLSearchParams(search).get('burgerhat') !== 'classic';

const FALL = 0.34;
const HIGH = 2.6;
const BOUNCE = 0.3;
const BOUNCES = 0.26;
/** How far over its place the hat is, `t` seconds after it was let go: down, one bounce, and still. */
export function hatDrop(t) {
  if (t < FALL) return HIGH * (1 - (t / FALL) ** 2);
  const k = (t - FALL) / BOUNCES;
  return k < 1 ? BOUNCE * 4 * k * (1 - k) : 0;
}
export const DROP_TIME = FALL + BOUNCES;
/** How near the lot's way out the taxi is when it drops: clear of the awning. */
export const HAT_CLEAR = 2.2;
