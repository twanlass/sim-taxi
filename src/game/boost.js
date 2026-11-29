// "Crazy taxi" mode: a hold-to-enable burst of speed that drains a meter earned by driving fares.
//
// Kept as a pure clock with no knowledge of the taxi or the DOM, so the sim, the button and the
// headless tests can all read the same state without any of them owning it.
//
// Nearly every drop of it is *earned* — the run opens with a third of a tank, each successful
// drop-off pours another third in, and a package delivered pours half of that — so a spent tank is
// a real cost and the way back up is to go do a job. An early version trickled the *whole* tank
// back on its own (and fast-recharged from empty), which meant waiting was a valid way to get boost
// back and the meter said nothing about how the run was going.
//
// What it does have is a recovery from dead. A tank that has actually run *out* — the `'empty'`
// mode, and nothing else — climbs back to a quarter over five seconds (BOOST_FLOOR_FRACTION,
// BOOST_REGEN_SECONDS) and stops there, so the pill is never permanently dead in the hand.
// Everything else is still earned and still never moves on its own, which is the half of the old
// rule worth keeping: running out buys you a quarter tank, and only deliveries buy the rest.
//
// It is deliberately keyed on the *mode* and not on "the tank is below a quarter". A player who
// let go with a sliver left keeps their sliver and gets no trickle: the recharge is the answer to
// a dead button, not a drip that tops the meter up all run. (The sliver is not a trap — spending
// it is what runs the tank out, and running out is what starts the clock.)
//
// The climb is *shown*, which is most of why it is a five-second clock and not an instant refill.
// `state.charging` is the flag the HUD dresses: the pill keeps its dead grey and stays `disabled`,
// but the dial comes back as a muted fill creeping across the left quarter with the same bright
// leading edge a delivery's pour gets (`#boost.is-charging` in index.html, driven through
// game/boostmeter.js like any other fill), and the spring on the end of it lands on the frame the
// button wakes up.
//
// Releasing mid-spend just pauses the drain, so a short tap costs a short slice of fuel and a long
// hold keeps flowing until it runs out — the decision is *how long* to press as well as *when*.

export const BOOST_DURATION = 15;

// A third of a tank to open with, and a third earned per drop-off. Three deliveries is a full
// tank, and 5s of boost is enough to be worth spending on the run's first fare rather than being
// hoarded — a start from empty left the button dead in the hand until the first drop-off landed.
export const BOOST_START_FRACTION = 1 / 3;
export const BOOST_FARE_REWARD = 1 / 3;

// A package pays half what a rider does: 2.5s of boost, six deliveries to a full tank. Half rather
// than a third keeps the fare the thing that fuels the run — a courier detour still has not
// delivered anybody — while giving the errand something the cash alone could not, since the payout
// is deliberately small enough that greed is punished by arithmetic (see docs/gameplay.md). A sixth
// is also the smallest slice the pill's pour animation still reads as *filling* rather than
// twitching: ~0.35s of pour at POUR_RATE, against the ~0.7s a fare's third takes.
export const BOOST_PARCEL_REWARD = 1 / 6;

// And a burger: what the drive-through pays for the detour into it (game/burgerrun.js). Deliberately
// the smallest reward on this list — 2.25s of boost — because unlike the two above it, nothing was
// *delivered* for it. It is a secret handed to whoever pokes at the scenery, not a third job, and it
// has to stay worse than driving the fare it interrupted: a lap of the joint costs 15-20s of a
// clock that is draining, so the trade only pays when the taxi was going past anyway.
//
// A sixth is the smallest slice the pill's pour still reads as *filling* (see above) and this is a
// hair under it at 0.30s of pour against 0.33s. It survives the gap for one reason the parcel's
// does not have: a burger's fuel arrives on the energy bit's flight (`flyEnergyToBoost`), so the
// pour is the *end* of an animation the player has already been watching cross the screen rather
// than the whole of the feedback.
export const BOOST_BURGER_REWARD = 0.15;

// Releasing used to drop straight back to 'ready' and take every boost-only rule (collision,
// police bust range, running reds) with it in the same frame — you could floor it at a cop or a
// bumper and bail out a frame before impact with zero risk. This is the window that closes
// instead: the taxi keeps behaving like it's boosting for one more second, so letting go mid-risk
// is a real decision rather than a free undo. See `isEngaged` for what stays active through it,
// and `isActive` for what doesn't (the taxi's actual speed cap eases back over the same second —
// see `fullPower` in traffic.js).
export const BOOST_COOLDOWN = 1;

// What a dry tank comes back to, and how long it takes. 3.75s of boost — the same slice a package
// pays plus a half — so it is enough to be worth pressing for and well short of the third a fare
// earns, and running dry on purpose is never competitive with driving. Five seconds is long enough
// that the climb is something to watch rather than a refill that has already happened, and short
// enough that it is over before a player has finished swearing at the dead button.
export const BOOST_FLOOR_FRACTION = 1 / 4;
export const BOOST_REGEN_SECONDS = 5;

// Loco by the charge (Joystick mode's tap Loco, main.js; Tyler, 2026-11-29: "instead of loco being
// something you hold... you hit and the car uses loco for like a boost for a short period of time...
// imagine you start with three locos"). The same tank cut into three: a tap spends one third of it
// at once (`burst`) and boosts for LOCO_BURST_SECONDS whether the thumb stays down or not. Everything
// that pours fuel in pours charges in on the same scale, which is why it is a third — a drop-off pays
// one charge, a package half of one, a gas station the lot. A tap during a burst spends another and
// adds its seconds on, so the three can be dumped into one long run.
export const LOCO_CHARGES = 3;
export const LOCO_BURST_SECONDS = 2.5;

export function createBoost(duration = BOOST_DURATION, startFraction = BOOST_START_FRACTION,
  cooldown = BOOST_COOLDOWN) {
  const state = {
    mode: 'ready',                     // 'ready' | 'active' | 'cooldown' | 'empty'
    fuel: duration * startFraction,    // seconds of boost still in the tank, 0..duration
    held: false,                       // is the button currently pressed?
    pending: 0,                        // fuel queued by top-ups, poured in over ~0.7s so the bar animates
    cooldownLeft: 0,                   // seconds still owed on the post-release momentum window
    // How long the button has been down *without letting go*, in seconds. Zero whenever it isn't.
    // The clock exists because a tap and a hold are two different inputs here (see the note at the
    // top of this file) and one of them — the camera's push-in, see LOCO_PUNCH in game/camera.js —
    // is only allowed to answer the second. Counted against sim time like everything else in
    // `update`, so it stops with a paused run rather than banking the length of the pause.
    heldFor: 0,
    // Is the recharge running this frame? The HUD's cue (game/boostmeter.js, `#boost.is-charging`)
    // and nothing else — every decision in here reads the mode instead, so that the flag can never
    // be the thing that gates the fuel.
    charging: false,
  };

  // Seconds left on a tap's burst (`burst`). While it runs the tank does not drain — the charge was
  // paid up front — and letting go of the button does not end it.
  state.burstLeft = 0;
  // Charges mode: the trickle out of 'empty' is off. It climbs to a quarter, which is no charge at
  // all, so it would only grey the button for five seconds and give nothing back.
  let charges = false;

  // What a run starts from, for `reset` (Play again on the same page, main.js `rerun`).
  const freshState = { ...state };

  // Leaving 'active' for any reason — letting go or running the tank dry — passes through here
  // first instead of landing straight on 'ready'/'empty'.
  function enterCooldown() {
    state.mode = 'cooldown';
    state.cooldownLeft = cooldown;
  }

  // Half a tank per second. A one-third top-up lands in ~0.7s, slow enough to read as *filling*
  // rather than snapping, fast enough that it's obviously connected to the drop-off that
  // triggered it.
  const POUR_RATE = duration * 0.5;

  const FLOOR = duration * BOOST_FLOOR_FRACTION;
  const REGEN_RATE = FLOOR / BOOST_REGEN_SECONDS;

  // Fuel that cannot buy a single frame of boost on even a slow phone is not fuel. Letting go a
  // hair before the tank runs out lands exactly there — the drain stops mid-frame and the momentum
  // window freezes whatever is left, which measured 1.3e-14 seconds on the run that turned this up
  // — and the state it lands in is the bad one: 'ready', because the tank is technically not empty.
  // The pill then reads 0%, looks pressable, gives back one frame of nothing when pressed, and
  // never recharges, since only 'empty' does. So the one place the mode is decided from the level
  // rounds a crumb down to a dead tank instead. A thirtieth of a second is the largest slice that
  // can honestly be called nothing; anything a player could *feel* has to stay in the tank, because
  // fuel silently deleted at the bottom of the meter is the same bug pointing the other way.
  const EMPTY_FUEL = 1 / 30;

  return {
    reset: () => { Object.assign(state, freshState); },
    /** Charges mode on or off (see LOCO_CHARGES). */
    setCharges(on) { charges = Boolean(on); },
    charges: () => charges,
    /** One charge's worth of fuel, in the tank's seconds. */
    chargeFuel: () => duration / LOCO_CHARGES,
    /** Whole charges in the tank. A sliver over counts: the tank tops out a hair short on float maths. */
    chargesLeft: () => Math.floor((state.fuel + 1e-6) / (duration / LOCO_CHARGES)),
    /**
     * A tap's Loco: spend a charge and boost for `seconds`, stacking on a burst already running.
     * Returns whether a *new* boost started (false on a stack, as on no charge), the same answer
     * `press` gives, so the caller kicks the wheelie and flame only on the way in.
     */
    burst(seconds = LOCO_BURST_SECONDS) {
      const cost = duration / LOCO_CHARGES;
      if (state.fuel + 1e-6 < cost) return false;
      state.fuel = Math.max(0, state.fuel - cost);
      const fresh = state.mode !== 'active';
      state.burstLeft += seconds;
      state.mode = 'active';
      state.cooldownLeft = 0;
      return fresh;
    },
    state,
    isActive: () => state.mode === 'active',
    isReady: () => state.mode === 'ready',
    isCoolingDown: () => state.mode === 'cooldown',
    isEmpty: () => state.mode === 'empty',
    // Empty *and* climbing back out of it. Always a subset of `isEmpty` — the button stays dead
    // for the whole recharge — so the HUD can ask this one question for the dressing.
    isCharging: () => state.charging,
    // What the taxi's boost-only rules (collision, police bust range, running reds) key off —
    // true for the hold itself and for the one-second tail after it, false the moment that tail
    // runs out.
    isEngaged: () => state.mode === 'active' || state.mode === 'cooldown',

    /**
     * How long the current hold has run, in seconds — 0 the moment the button comes up. A raw
     * reading rather than a verdict: what counts as "long enough to be a hold" is a feel constant
     * belonging to whatever is reacting, so it lives there (LOCO_PUNCH_HOLD in game/camera.js).
     */
    heldSeconds: () => (state.held ? state.heldFor : 0),

    /** Player started holding the button. Idempotent — safe to call every pointerdown. */
    press() {
      // Only a *fresh* press restarts the clock. press() is idempotent by contract and a re-press
      // mid-boost is a real gesture (it snaps a cooling car back to full send), so zeroing this
      // unconditionally would let a player who taps the pill during their own hold knock the
      // camera back out of its push-in.
      if (!state.held) state.heldFor = 0;
      state.held = true;
      // A re-press mid-cooldown catches the car before the window closes and snaps it straight
      // back to full send — same transition-into-boost feel (wheelie, flame, kick) as a fresh
      // press, just without having let it fully coast back down first.
      if ((state.mode === 'ready' || state.mode === 'cooldown') && state.fuel > 0) {
        state.mode = 'active';
        state.cooldownLeft = 0;
        return true;
      }
      return false;
    },

    /** Player let go. Idempotent. Starts the cooldown; the fuel that's left stays in the tank. */
    release() {
      state.held = false;
      state.heldFor = 0;
      // A burst was paid for up front and runs its time whatever the thumb does.
      if (state.mode === 'active' && state.burstLeft <= 0) enterCooldown();
    },

    /**
     * Drop the pill outright, with no momentum tail: the taxi has hit something and stopped
     * (sim/collisions.js BUMP_STOP). The tail exists so letting go a beat before impact is not a
     * free escape; after the impact there is nothing left to escape, and a second of `isEngaged`
     * on a car standing in a junction would charge whatever crossed it. A thumb still on the pill
     * stays down but no longer holds it — the next press is what drives on.
     */
    cut() {
      state.held = false;
      state.heldFor = 0;
      state.burstLeft = 0;
      if (state.mode === 'active' || state.mode === 'cooldown') {
        state.cooldownLeft = 0;
        if (state.fuel <= EMPTY_FUEL) { state.fuel = 0; state.mode = 'empty'; }
        else state.mode = 'ready';
      }
    },

    /**
     * Queue a fuel top-up (fraction of a full tank). Drips in over time so the meter *fills* on
     * screen rather than snapping — the animation is how the player sees they got a bonus.
     */
    topUp(fraction) {
      if (fraction <= 0) return;
      state.pending += fraction * duration;
    },

    update(dt) {
      // Runs whatever the mode is: a player holding a dead pill when a drop-off pours fuel in rolls
      // straight into boost (see the 'empty' case below), and that is a hold, not a tap.
      if (state.held) state.heldFor += dt;

      if (state.mode === 'active' && state.burstLeft > 0) {
        // A burst: already paid for, so it spends time rather than fuel, and ends into the same
        // momentum tail as letting go.
        state.burstLeft -= dt;
        if (state.burstLeft <= 0) { state.burstLeft = 0; enterCooldown(); }
      } else if (state.mode === 'active') {
        state.fuel -= dt;
      } else if (state.mode === 'cooldown') {
        // Frozen, same as a plain release used to leave it — the tank doesn't drain until the
        // momentum window has run out.
        state.cooldownLeft -= dt;
        if (state.cooldownLeft <= 0) {
          state.cooldownLeft = 0;
          if (state.fuel <= EMPTY_FUEL) { state.fuel = 0; state.mode = 'empty'; }
          else if (state.held) state.mode = 'active';   // re-pressed and still owed fuel
          else state.mode = 'ready';
        }
      }

      // Bonus fuel pours in on top of whatever the mode is doing, so a top-up mid-drain slows the
      // drain visibly and a top-up on an empty tank refills it in front of the player.
      let poured = false;
      if (state.pending > 0) {
        const drip = Math.min(state.pending, POUR_RATE * dt);
        state.fuel += drip;
        state.pending -= drip;
        poured = drip > 0;
      }

      // The climb back out of 'empty', and *only* out of 'empty'. Nothing else regenerates: not a
      // partial tank in 'ready' (that is a sliver the player still has, not a dead button), not a
      // tank being spent in 'active' — regen at 0.75 against a drain of 1 would stretch the last
      // quarter tank from 3.75s to 15s — and not one held frozen by the 'cooldown' momentum window,
      // which a re-press would then get to spend. An arriving pour outranks it as well: earned fuel
      // is already going in, and both at once counts the frame twice.
      state.charging = !charges && state.mode === 'empty' && !poured && state.pending <= 0
        && state.fuel < FLOOR;
      if (state.charging) state.fuel = Math.min(FLOOR, state.fuel + REGEN_RATE * dt);

      // One clamp point covers both sources of change (drain, top-up).
      if (state.fuel <= 0) {
        state.fuel = 0;
        // Running the tank dry gets the same momentum tail as letting go on purpose — the taxi
        // was still at full tilt the frame the fuel ran out, so it still deserves the coast-down.
        // 'empty' comes after that tail, and it's where the button goes dead and grey rather than
        // looking pressable — until a delivery pours fuel in, or the trickle below gets the tank
        // back to its floor. Not on a burst: it spent its charge up front, the last one included.
        if (state.mode === 'active' && state.burstLeft <= 0) enterCooldown();
      } else {
        if (state.fuel > duration) state.fuel = duration;
        // A top-up landed on a dead tank. If the player never let go, roll straight back into
        // boost — the drop-off just handed them a live one, not a "press again" moment. A tank
        // refilled mid-cooldown needs nothing here: the window's own expiry already picks the
        // right mode now that there's fuel again.
        //
        // The recharge has to *finish* before it does the same. Coming alive on the first frame of
        // the climb would hand the player a pill worth a sixtieth of a second that goes grey again
        // under their thumb; staying dead until the quarter is actually in the tank is what makes
        // the five seconds a thing to watch — the dial creeps across a still-dead button, and the
        // button lights on the frame it lands.
        if (state.mode === 'empty' && (poured || state.fuel >= FLOOR)) {
          state.mode = state.held ? 'active' : 'ready';
          // Cleared here and not left to the next frame's `state.charging =` above it, which runs
          // *before* this flip and so had already said `true` for the tick that finished the job.
          // One frame of a woken pill still wearing `.is-charging` is nothing to look at, but it is
          // a frame of the dressing disagreeing with the mode — and it is what puts the spring on
          // the exact frame the button lights rather than the one after it.
          state.charging = false;
        }
      }
    },

    /**
     * 0..1 of the dial that should be filled: drops while active, climbs while topping up, and
     * creeps up to BOOST_FLOOR_FRACTION while `'empty'`. Live through the whole recharge — the
     * climbing dial is the only thing the dead button has to say for itself.
     */
    fraction() {
      return state.fuel / duration;
    },
  };
}
