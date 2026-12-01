/**
 * The in-page half of tools/trailer.mjs: watches for each beat's moment and frames the camera.
 * Injected after page-init.js. Driving is mostly `?bot=<scene>` (src/game/perfbot.js); the beats it
 * has no scene for (the drawbridge jump, the end card) are staged here.
 *
 * `__director.update()` runs after every step and answers `{ event }` on the frame the beat's moment
 * happens, so the recorder can find it on a quick pass with nothing drawn and come back for it.
 */
(() => {
  const params = new URLSearchParams(location.search);
  const beat = params.get('trailer') || '';
  const zoomPin = Number(params.get('trailerzoom') || 0);
  // The T-bone's staging: seconds out from the junction when the cop is stood at its line, which
  // side it pulls out from (1 = rightOf, 3 = leftOf the taxi's heading), and how far back from the
  // junction it stands (under STOP_SETBACK, 3.4, so it runs the stop).
  const leadT = Number(params.get('trailerlead') || 1.5);
  const side = Number(params.get('trailerside') || 1);
  const copBack = Number(params.get('trailerback') || 2);
  const ahead = Number(params.get('trailerahead') || 1);

  let prev = {};
  let since = {};
  let frames = 0;
  let mega = { routed: false, requested: false, held: false };
  let zoomNow = null;
  let lastKick = -1;
  const stalls = [];
  const heistLog = [];
  let kickBefore = null;
  let worksDelivered = null;
  let joy = null;
  let joyCop = -1e9;
  const joyMiss = [];
  let joyWhy = '';
  // The inland box, in world units: inside the outermost ring of streets on both axes.
  const JOY_X = 42; const JOY_Z = 46;
  let block = { seen: null, taps: null, spins: null };
  let tbone = { cop: null, at: null, j: null, closing: null };

  const T = () => window.__taxi;
  const key = (code, type) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : 'b', bubbles: true }));

  /** Rising edge of a condition, latched per name. */
  function rose(name, on) {
    const was = prev[name];
    prev[name] = on;
    return on && !was;
  }
  /** How many consecutive frames a condition has held. */
  function held(name, on) {
    since[name] = on ? (since[name] ?? 0) + 1 : 0;
    return since[name];
  }

  const EVENTS = {
    loco() {
      const t = T();
      const taxi = t.traffic.taxi;
      return t.perfBot?.scene() === 'loco' && held('loco', t.boost.isActive() && taxi.v > 12) === 40;
    },
    pickup() {
      const t = T();
      const riding = Boolean(t.fares.carrying());
      return t.perfBot?.scene() === 'fares' && frames > 600 && rose('ride', riding);
    },
    drift() {
      const t = T();
      return t.perfBot?.scene() === 'drift' && rose('drift', Boolean(t.traffic.taxi.drift?.kicked));
    },
    bigair() {
      const t = T();
      const taxi = t.traffic.taxi;
      // Any hop off an arch on Loco. (Big Air proper — the drift launch carried over a bridge, with
      // the barrel roll — is the drift scene's to stumble on; see the bigroll beat.)
      return t.perfBot?.scene() === 'bigair' && rose('hop', taxi.hopFrom != null);
    },
    // True Big Air: the drift launch off an arched crest (the bot's bigroll scene stages it).
    bigroll() {
      const t = T();
      const taxi = t.traffic.taxi;
      if (rose('kick', Boolean(taxi.drift?.kicked))) lastKick = frames;
      const on = taxi.hopFrom != null && taxi.hopBig === true && taxi.hopKind !== 'bridge';
      if (rose('bigroll', on)) { kickBefore = lastKick < 0 ? null : (frames - lastKick) / 60; return true; }
      return false;
    },
    // A drift into the roadworks street and through its first trestle (the bot's works scene). Only
    // a smash with a drift kicked in the three seconds before it counts; the take runs on to the
    // drop-off (`ENDS.works`).
    works() {
      const t = T();
      const taxi = t.traffic.taxi;
      if (rose('w-kick', Boolean(taxi.drift?.kicked))) lastKick = frames;
      if (!rose('w-smash', Boolean(t.roadwork?.state.smashed))) return false;
      kickBefore = lastKick < 0 ? null : (frames - lastKick) / 60;
      worksDelivered = t.fares.state.delivered;
      return kickBefore != null && kickBefore < 3;
    },
    // Boosting down a straight, a cop pulls out across the junction ahead and the taxi T-bones it:
    // the wreck, the driver thrown, the crash replay. Staged by `stageTbone`; only a wreck into
    // that cop counts.
    tbone() {
      const t = T();
      const taxi = t.traffic.taxi;
      return rose('tb-crash', Boolean(taxi.crashed)) && tbone.cop != null;
    },
    // A roadblock ahead on the getaway, and the taxi bootlegs out of it (`stageBlock` throws the
    // two brake taps): the moment is the spin.
    block() {
      const t = T();
      const spins = t.bootleg?.state.spins ?? 0;
      if (block.spins == null) block.spins = spins;
      return block.taps != null && spins > block.spins;
    },
    // Joystick mode: down a straight, a drift round the corner, through a rider's junction. The
    // moment is the pickup, and only one with the drift in the five seconds before it counts.
    joy() {
      const t = T();
      const on = Boolean(t.fares.carrying());
      // ...and nothing else in the shot: no cop within 40 units for the five and a half seconds before it
      // (the patrol chases a boosting taxi), no bank job on (a burning building is fine: it is rarely in frame), and the pickup inland, clear of the edge fog that a
      // landscape frame shows a lot more of, for the whole stretch.
      const taxi = t.traffic.taxi;
      const why = t.patrol?.busy?.() ? 'p' : t.robbery?.state.active ? 'r'
        : (t.policeHeli && t.policeHeli.state.mode !== 'away') ? 'h'
        : t.traffic.cars.some((c) => c.police && Math.hypot(c.x - taxi.x, c.z - taxi.z) < 40) ? 'c'
        : (Math.abs(taxi.x) > JOY_X + 4 || Math.abs(taxi.z) > JOY_Z + 4) ? 'e' : null;
      if (why) { joyCop = frames; joyWhy = why; }
      const picked = rose('j-ride', on);
      const turned = joy?.lastTurn != null && frames - joy.lastTurn < 300;
      const quiet = frames - joyCop > 330;
      if (picked) joyMiss.push(`${frames}:${turned ? 'T' : '-'}${quiet ? 'Q' : joyWhy}${frames - joyCop}`);
      return picked && turned && quiet;
    },
    mega() {
      const taxi = T().traffic.taxi;
      return rose('mega', taxi.hopFrom != null && taxi.hopKind === 'bridge');
    },
    robbery() {
      const t = T();
      const r = t.robbery;
      // The getaway, once the robber's line has been answered and the taxi is moving.
      const cls = document.body.classList;
      const frozen = cls.contains('bankjob') || cls.contains('robber-talk');
      return held('getaway', Boolean(!frozen && r?.state.active && t.fares.carrying() && t.traffic.taxi.v > 6)) === 20;
    },
    // The whole job in one take: from the bank cut (the shove) through the robber's line and the
    // getaway until the police helicopter has been on the taxi a while. The moment is the cut's
    // first frame; the take's end is `heistEnd` below, so the recorder runs on to it.
    heist() {
      const t = T();
      const r = t.robbery;
      const cls = document.body.classList;
      const cut = rose('h-cut', cls.contains('bankjob'));
      if (cut) heistLog.push([`cut (range ${t.robbery?.range?.().toFixed?.(1)}, ${t.perfBot?.robbery?.().via})`, frames]);
      if (rose('h-cutend', !cls.contains('bankjob') && heistLog.some(([k]) => k === 'cut'))) heistLog.push(['cut end', frames]);
      if (rose('h-line', cls.contains('robber-talk'))) heistLog.push(['line', frames]);
      if (rose('h-lineend', !cls.contains('robber-talk') && heistLog.some(([k]) => k === 'line'))) heistLog.push(['line end', frames]);
      if (rose('h-active', Boolean(r?.state.active))) heistLog.push(['active', frames]);
      if (rose('h-ride', Boolean(r?.state.active && t.fares.carrying()))) heistLog.push(['robber in', frames]);
      if (rose('h-heli', t.policeHeli?.state.mode === 'track')) heistLog.push(['heli', frames]);
      return cut;
    },
    bankjob() {
      const t = T();
      return rose('bank', Boolean(t.robbery?.state.active));
    },
    cops() {
      const t = T();
      return t.perfBot?.scene() === 'cops' && held('chase', t.patrols.some((p) => p.state.phase === 'chase')) === 30;
    },
    crash() {
      const t = T();
      return rose('crashed', Boolean(t.traffic.taxi.crashed));
    },
    title() {
      return frames === 90;
    },
  };

  /**
   * The drawbridge jump: route across the drawbridge's crossing, ask for a lift as the taxi nears
   * the gate, hold Loco while it waits. The rest is the game's own rule (`'go'` in drawbridge.js).
   */
  function stageMega() {
    const t = T();
    const taxi = t.traffic.taxi;
    const db = t.drawbridge;
    if (!db || !t.warmedUp || taxi.state == null) return;
    if (frames < 240) return;
    // Ask for the lift first and route only once the deck is clear and the arms are coming down:
    // routed any earlier, the taxi is itself the car the span is waiting to clear, and crosses.
    if (!mega.asked) { db.request(); mega.asked = true; return; }
    if (!mega.routed && db.state.phase !== 'closing' && db.state.phase !== 'lifting') return;
    if (!mega.routed) {
      const line = db.line ?? null;
      const span = db.span ?? null;
      if (line == null || !span) { mega.routed = 'none'; return; }
      // From whichever bank the taxi is on, to the junction two rows past the far end.
      const north = taxi.z < span.z0;
      const target = { i: line, j: north ? Math.min(span.row + 3, 99) : Math.max(span.row - 2, 0) };
      const near = { i: line, j: north ? span.row + 1 : span.row };
      const far = { i: line, j: north ? span.row : span.row + 1 };
      mega.routed = Boolean(t.routeTo(target, { along: { a: near, b: far } }));
      mega.target = target;
      // Asked for at once: the gate holds a taxi whose route crosses while the span is clearing,
      // closing or on the first 45° of the lift, so arriving early just means a wait at the arm.
      mega.requested = true;
      return;
    }
    if (!mega.requested && db.state.phase === 'open') {
      const dz = Math.abs(taxi.z - (db.span.z0 + db.span.z1) / 2);
      if (dz < 28 && taxi.route?.length) { db.request(); mega.requested = true; }
    }
    if (mega.requested && !mega.held && db.state.phase === 'lifting') { key('Space', 'keydown'); mega.held = true; }
    if (mega.held && taxi.hopKind === 'bridge' && taxi.hopFrom == null && frames % 2) key('Space', 'keyup');
  }

  /** Ends of takes that run to a second event rather than a fixed length: true on the take's last frame. */
  const ENDS = {
    // The helicopter flies in from off screen (ENTRY_DIST in game/policeheli.js); seven seconds of
    // it brings it over the taxi with the searchlight down and a moment of chase under it.
    heist: () => held('h-heli-on', T().policeHeli?.state.mode === 'track') === 420,
    // The fare that sent the taxi through the works, dropped off.
    works: () => worksDelivered != null && T().fares.state.delivered > worksDelivered,
  };

  /**
   * Once the taxi is on Loco at speed and going straight through the junction its lane ends at,
   * `leadT` seconds out, stand a cop at that junction's cross line and let the bot stop keeping
   * the taxi alive.
   */
  function stageTbone() {
    const t = T();
    const taxi = t.traffic.taxi;
    if (tbone.cop || frames < 300 || !t.boost.isActive() || taxi.v < 14) return;
    if (taxi.state !== 'drive' || !taxi.lane || taxi.drift || taxi.passing) return;
    // Straight on through every junction up to and including the one the cop pulls into.
    for (let k = 0; k <= ahead; k++) if (taxi.route?.[k] !== taxi.d) return;
    const toJ = taxi.lane.length - taxi.s;
    const cop = t.stageCop(side, copBack, ahead, leadT);
    if (!cop) return;
    tbone = { cop, at: frames, toJ: +toJ.toFixed(1), v: +taxi.v.toFixed(1) };
    t.perfBot?.letCrash();
    taxi.hp = 1;
  }

  /** The cop holding a roadblock across the taxi's way, `ahead` world units in front of it, or null. */
  function roadblockAhead(t) {
    const taxi = t.traffic.taxi;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    for (const car of t.traffic.cars) {
      if (!car.police || !(car.roadblock > 0) || car.roadblock === Infinity || car.crashed) continue;
      const dx = car.x - taxi.x;
      const dz = car.z - taxi.z;
      const along = dx * fx + dz * fz;
      const across = Math.abs(dx * fz - dz * fx);
      if (along > 0 && across < 6) return { car, along };
    }
    return null;
  }

  /**
   * On the getaway, Loco on, a roadblock 12-32 units ahead: brake, brake (game/bootleg.js — two
   * taps inside 350 ms with the pill engaged), and the bot's own Loco carries the taxi off.
   */
  function stageBlock() {
    const t = T();
    const taxi = t.traffic.taxi;
    if (block.taps == null) {
      const cls = document.body.classList;
      if (cls.contains('bankjob') || cls.contains('robber-talk')) return;
      if (!t.robbery?.state.active || !t.fares.carrying() || !t.boost.isActive() || taxi.v < 8) return;
      if (taxi.state !== 'drive' || taxi.passing || taxi.drift) return;
      const hit = roadblockAhead(t);
      if (!hit || hit.along < 12 || hit.along > 32) return;
      block.taps = frames;
      block.seen = { along: +hit.along.toFixed(1), v: +taxi.v.toFixed(1) };
    }
    const k = frames - block.taps;
    if (k === 0 || k === 12) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }));
    if (k === 6 || k === 18) window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyB', key: 'b', bubbles: true }));
  }

  // --- Joystick driving: the stick by pointer events on #stick, gas on Space, brake on B ------------
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  function joyNodes(t) {
    if (joy.nodes) return joy.nodes;
    const nodes = new Map();
    for (let i = 0; i < 14; i++) for (let j = 0; j < 14; j++) {
      const at = t.junctionXZ(i, j);
      if (at) nodes.set(`${i},${j}`, { i, j, ...at });
    }
    return (joy.nodes = nodes);
  }
  const dirOfYaw = (yaw) => {
    const fx = Math.cos(yaw); const fz = -Math.sin(yaw);
    return Math.abs(fx) > Math.abs(fz) ? (fx > 0 ? 0 : 2) : (fz > 0 ? 1 : 3);
  };
  /**
   * A route to a waiting rider, by the game's own router (so no river without a bridge, no closed
   * road), from the next junction ahead on the heading the taxi already has. Riders reached with a
   * single turn win: a straight, one corner, the pickup. Failing any rider, a lap toward the middle
   * of the map, so the taxi never sits against the edge.
   */
  function planJoy(t) {
    const taxi = t.traffic.taxi;
    const nodes = joyNodes(t);
    const d = dirOfYaw(taxi.yaw);
    const [sx, sz] = STEP[d];
    let start = null; let best = Infinity;
    for (const n of nodes.values()) {
      const along = (n.x - taxi.x) * sx + (n.z - taxi.z) * sz;
      const across = Math.abs((n.x - taxi.x) * sz - (n.z - taxi.z) * sx);
      if (along > 6 && across < 6 && along < best) { best = along; start = n; }
    }
    if (!start) return null;
    const from = { i: start.i, j: start.j, d };
    const turnsOf = (r) => r.reduce((n, dir, k) => n + (dir !== (k ? r[k - 1] : d) ? 1 : 0), 0);
    let pick = null;
    for (const f of t.fares.state.fares) {
      if (f.stage !== 'waiting' || f.bank) continue;
      const r = t.findRoute(from, f.target);
      if (!r || !r.length) continue;
      const turns = turnsOf(r);
      const score = r.length + (turns === 1 ? 0 : 10 + turns);
      if (!pick || score < pick.score) pick = { f, r, score };
    }
    if (!pick) {
      let mid = null;
      for (const n of nodes.values()) if (!mid || Math.hypot(n.x, n.z) < Math.hypot(mid.x, mid.z)) mid = n;
      const r = mid && t.findRoute(from, mid);
      if (!r || !r.length) return null;
      pick = { f: null, r };
    }
    const pts = [start]; const turn = [false];
    let cur = start; let prevDir = d;
    for (const dir of pick.r) {
      const [tx, tz] = STEP[dir];
      let next = null;
      for (let k = 1; k <= 3 && !next; k++) next = nodes.get(`${cur.i + tx * k},${cur.j + tz * k}`);
      if (!next) break;
      // pts[k] is reached along segment k; the segment *leaving* it turns if dir changes there.
      turn[turn.length - 1] = dir !== prevDir;
      pts.push(next); turn.push(false);
      cur = next; prevDir = dir;
    }
    return { fare: pick.f, pts, turn, seg: 0, from: { x: taxi.x, z: taxi.z } };
  }
  function stickPush(dx, dy) {
    const el = document.getElementById('stick');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    const ev = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, isPrimary: true, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
    if (!joy.pressed) { ev('pointerdown', cx, cy); joy.pressed = true; }
    const len = Math.hypot(dx, dy) || 1;
    const reach = r.width * 0.42;
    ev('pointermove', cx + (dx / len) * reach, cy + (dy / len) * reach);
  }
  function driveJoy() {
    const t = T();
    const taxi = t.traffic.taxi;
    joy ??= { plan: null, gas: false, pressed: false, brakeUntil: -1, lastTurn: null, plans: 0 };
    if (frames < 90 || taxi.crashed) return;
    if (!joy.gas) { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true })); joy.gas = true; }
    if (joy.brakeUntil >= 0 && frames >= joy.brakeUntil) {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyB', key: 'b', bubbles: true }));
      joy.brakeUntil = -1;
    }
    // Stuck against something it hit: a rammed taxi stalls until the gas is pressed again
    // (main.js, the stall), so back off it on the brake (free drive reverses a stopped car on a
    // held brake), then a fresh press of the gas and a fresh plan.
    const key = (type, code, k) => window.dispatchEvent(new KeyboardEvent(type, { code, key: k, bubbles: true }));
    if (joy.backUntil > frames) return;
    if (joy.backUntil === frames) {
      key('keyup', 'KeyB', 'b');
      key('keydown', 'Space', ' ');
      joy.plan = null; joy.stuck = 0;
    }
    joy.stuck = Math.abs(taxi.v) < 0.5 ? (joy.stuck ?? 0) + 1 : 0;
    if (joy.stuck > 40) {
      key('keyup', 'Space', ' ');
      key('keydown', 'KeyB', 'b');
      joy.backUntil = frames + 50; joy.brakeUntil = -1; joy.stuck = 0; joy.unsticks = (joy.unsticks ?? 0) + 1;
      return;
    }
    if (joy.plan && ((joy.plan.fare && joy.plan.fare.stage !== 'waiting') || joy.plan.seg >= joy.plan.pts.length)) joy.plan = null;
    if (!joy.plan) { joy.plan = planJoy(t); if (joy.plan) joy.plans += 1; }
    const p = joy.plan;
    let aim;
    if (p) {
      const a = p.seg === 0 ? p.from : p.pts[p.seg - 1];
      const b = p.pts[p.seg];
      const ux = Math.sign(Math.round(b.x - a.x)); const uz = Math.sign(Math.round(b.z - a.z));
      // The right-hand lane: rightOf(d) is a quarter turn on in the 0..3 order (+X, +Z, -X, -Z).
      const rx = -uz; const rz = ux;
      const lane = 2;
      // Pure pursuit down the segment's lane line, eight units on from the taxi's projection.
      const along = (taxi.x - a.x) * ux + (taxi.z - a.z) * uz;
      aim = { x: a.x + ux * (along + 8) + rx * lane, z: a.z + uz * (along + 8) + rz * lane };
      const toB = (b.x - taxi.x) * ux + (b.z - taxi.z) * uz;
      const isTurn = p.turn[p.seg];
      // Into the next segment: early for the corner (the drift needs the stick asking for the turn
      // at speed), and on the brake for a beat there — gas into a turn, handbrake, gas again.
      if (toB < (isTurn ? Math.max(5, taxi.v * 0.45) : 2)) {
        p.seg += 1;
        if (isTurn && taxi.v > 10) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }));
          joy.brakeUntil = frames + 9;
          joy.lastTurn = frames;
        }
      }
    } else {
      // No rider set up for it yet: keep on down the road.
      const fx = Math.cos(taxi.yaw); const fz = -Math.sin(taxi.yaw);
      aim = { x: taxi.x + fx * 10, z: taxi.z + fz * 10 };
    }
    const s = t.steerToScreen(aim.x - taxi.x, aim.z - taxi.z);
    stickPush(s.x, s.y);
  }

  function frame() {
    const t = T();
    if (!t?.warmedUp) return {};
    frames += 1;
    if (beat === 'mega') stageMega();
    if (beat === 'tbone') stageTbone();
    if (beat === 'block') stageBlock();
    if (beat === 'joy') driveJoy();
    if (tbone.cop && frames - tbone.at < 120 && (frames - tbone.at) % 10 === 0) {
      const taxi = t.traffic.taxi; const c = tbone.cop;
      (tbone.trace ??= []).push([frames - tbone.at, +taxi.x.toFixed(1), +taxi.z.toFixed(1), +taxi.v.toFixed(1), taxi.state, +c.x.toFixed(1), +c.z.toFixed(1), +c.v.toFixed(1), c.state, c.crashed ? 'X' : '']);
    }
    // The wreck's own camera (the pull-in, the replay) owns the framing from the crash on.
    if (zoomPin && t.camera?.state && !t.traffic.taxi.crashed) {
      zoomNow = zoomNow == null ? t.camera.state.zoom : zoomNow + (zoomPin - zoomNow) * 0.08;
      t.camera.state.zoom = zoomNow;
    }
    // Every frame the taxi rams something (sim/collisions.js stalls it), so the recorder can turn
    // down a take with a ram inside it.
    if (rose('stall', Boolean(t.traffic.taxi.stalled))) stalls.push(frames);
    const fn = EVENTS[beat];
    const event = fn ? Boolean(fn()) : false;
    const end = ENDS[beat] ? Boolean(ENDS[beat]()) : false;
    return { event, end };
  }

  window.__director = {
    beat,
    /** Frames (counted from the first warmed frame) on which the taxi rammed something. */
    stalls: () => stalls.slice(),
    get frames() { return frames; },
    update: () => { try { return frame(); } catch (error) { return { error: String(error?.stack || error) }; } },
    info: () => {
      const t = T();
      const taxi = t?.traffic?.taxi;
      return taxi && { heist: heistLog.map(([k, f]) => `${k}@${frames - f}f ago`).join(', '), kickBefore, errand: t.perfBot?.errand?.(), joy: joy && { picks: joyMiss.join(' '), plans: joy.plans, unsticks: joy.unsticks, lastTurn: joy.lastTurn, seg: joy.plan?.seg, pts: joy.plan?.pts.length }, block: block.taps != null ? { ...block, why: t.bootleg?.state.why } : undefined, tbone: tbone.cop && { ...tbone, cop: undefined, copAt: [+tbone.cop.x.toFixed(1), +tbone.cop.z.toFixed(1)], hit: tbone.cop.crashed, eject: taxi.ejected ?? null }, works: t.roadwork?.state.phase, delivered: t.fares.state.delivered, bot: t.perfBot?.robbery?.(), heli: t.policeHeli?.state.mode, scene: t.perfBot?.scene(), x: +taxi.x.toFixed(1), z: +taxi.z.toFixed(1), v: +taxi.v.toFixed(1), st: taxi.state, route: taxi.route?.length, mega, db: t.drawbridge?.state?.phase, span: t.drawbridge && [t.drawbridge.line, t.drawbridge.span.cx, +t.drawbridge.span.z0.toFixed(1), +t.drawbridge.span.z1.toFixed(1), t.drawbridge.span.row] };
    },
  };
})();
