/**
 * Browser smoke test. The Node probe covers the simulation's logic far more thoroughly and much
 * faster; this only checks the things that require a real page — that it boots, that the render
 * loop advances the sim, that signals cycle, and that camera controls respond.
 *
 *   node tools/smoke.mjs --url http://localhost:4173
 */

import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Same env overrides as tools/shoot.mjs: Linux boxes keep Chromium somewhere else, and a
// container running as root needs CHROME_FLAGS=--no-sandbox.
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9338;

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const baseUrl = arg('url', 'http://localhost:4173');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function fetchJson(path, method = 'GET') {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method });
  return JSON.parse(await res.text());
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  const errors = [];
  let nextId = 1;

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
  });

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP socket failed')), { once: true });
  });

  return {
    ready,
    errors,
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => ws.close(),
  };
}

const profile = await mkdtemp(join(tmpdir(), 'taxi-smoke-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=900,600',
  '--disable-gpu', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--no-first-run', '--disable-extensions',
  ...(process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ').filter(Boolean) : []),
  'about:blank',
], { stdio: 'ignore' });

let client;
try {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try { await fetchJson('/json/version'); break; } catch { await sleep(200); }
  }

  const target = await fetchJson(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT');
  client = connect(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Runtime.enable');
  await client.send('Page.enable');
  await client.send('Network.enable');
  // Pin the motion preference to what an ordinary player's browser reports, rather than inheriting
  // whatever this headless build happens to default to. Several HUD entrances — the cargo chip's
  // flight in from the city is the one asserted below — hand over to a plain fade under `reduce`, so
  // a build that answers `reduce` turns those checks into assertions about the fallback while still
  // printing PASS.
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  // `?chips=on` because the rider-finder chips are opt-in now — the game ships with edge arrows
  // for the waiting riders instead (game/farepointers.js), and the chips are kept behind the flag
  // to compare against. The two chip checks below are the only browser coverage the module has, so
  // this page turns them back on; the arrows are on either way and are checked here too.
  await client.send('Page.navigate', { url: `${baseUrl}?chips=on&title=off&drag=on&taxifinder=classic` });

  const evaluate = async (expression) => {
    const { result } = await client.send('Runtime.evaluate', { expression, returnByValue: true });
    return result.value;
  };

  const bootDeadline = Date.now() + 120000;
  let booted = false;
  while (Date.now() < bootDeadline) {
    if (await evaluate('Boolean(window.__taxi)')) { booted = true; break; }
    await sleep(300);
  }
  check('game boots', booted);
  if (!booted) throw new Error('never booted');

  check('taxi exists', (await evaluate('Boolean(window.__taxi.traffic.taxi)')));

  // --- The opening vignette has to land before anything below has something to tap.
  //
  // A run opens on a cut scene now — camera onto the garage door, door up, taxi out, camera back
  // (see gameplay.md#the-opening-vignette) — and the fare board is held empty for the whole of it,
  // deliberately. So this is both a wait and the one end-to-end assertion the vignette can only get
  // in a real page: that the sequence actually finishes and hands the taxi back to the traffic
  // model, rather than parking the run in a garage forever.
  //
  // Polled on the sequence's own phase rather than slept. Under the software renderer the
  // vignette's clock advances at a fraction of wallclock — a couple of seconds on a GPU is a minute
  // here — so any fixed wait is either far too long or a flake.
  const vignetteDeadline = Date.now() + 180000;
  let openingPhase = 'wait';
  while (Date.now() < vignetteDeadline) {
    openingPhase = await evaluate(
      'window.__taxi.opening() ? window.__taxi.opening().phase() : "done"');
    if (openingPhase === 'done') break;
    await sleep(500);
  }
  check('the opening vignette runs and lands', openingPhase === 'done', `phase ${openingPhase}`);
  check('...and hands the taxi back to the traffic model',
    (await evaluate('window.__taxi.traffic.taxi.staged')) === false
    && (await evaluate('Boolean(window.__taxi.traffic.taxi.lane)')));
  // The board is seeded by the first `fares.update`, which the vignette was holding — so a rider
  // appearing at all is the evidence that hold was released rather than left on.
  const boardDeadline = Date.now() + 20000;
  while (Date.now() < boardDeadline
    && !(await evaluate('window.__taxi.fares.state.fares.length > 0'))) await sleep(300);
  check('...and the fare board opens behind it',
    await evaluate('window.__taxi.fares.state.fares.length > 0'));

  // --- The tutorial's spotlight, on the rider it is telling the player to tap.
  //
  // Browser-only in every part: the pool is a CSS gradient on a div, aimed through the live camera,
  // switched by a class on `body`. The node suite imports `tutorial.js` and never calls it, so the
  // whole of this is invisible to it — which is how the light came to be *aimed* correctly at the
  // rider, every frame, at opacity 0 for an entire release. `spotlight-on` went on in `openOnTaxi`
  // alone, and `openOnTaxi` stopped running the day `TAXI_BEAT` was switched off.
  //
  // Hence the two halves below: that it is lit, and that it is lit *on the rider*. Either one on its
  // own passes against a real failure — a pool at full opacity still parked on the taxi is the
  // regression a `classList.contains` check would wave through.
  let coachStep = '';
  const riderBeat = Date.now() + 60000;
  while (Date.now() < riderBeat) {
    coachStep = await evaluate('window.__taxi.tutorial ? window.__taxi.tutorial.state.step : "off"');
    if (coachStep === 'rider' || coachStep === 'done') break;
    await sleep(250);
  }
  // The fade is 0.45s of wallclock and runs whether or not the sim is keeping up, so this waits it
  // out rather than reading an opacity mid-ramp.
  await sleep(700);
  const spot = JSON.parse(await evaluate(`(() => {
    const el = document.getElementById('spotlight');
    const s = getComputedStyle(el);
    const at = { x: parseFloat(s.getPropertyValue('--sx')), y: parseFloat(s.getPropertyValue('--sy')) };
    const fare = window.__taxi.fares.waiting();
    const corner = fare ? window.__taxi.cornerFor(fare.target.i, fare.target.j) : null;
    // 1.4 up, the same height tutorial.js aims at — a rider's chest rather than the road they
    // stand on. Reading it at ground level would put this check a few px out on every viewport.
    const rider = corner ? window.__taxi.projectToScreen(corner.x, 1.4, corner.z) : null;
    const car = window.__taxi.traffic.taxi;
    const taxi = window.__taxi.projectToScreen(car.x, 1.4, car.z);
    return JSON.stringify({
      on: document.body.classList.contains('spotlight-on'),
      opacity: Number(s.opacity),
      toRider: rider ? Math.hypot(at.x - rider.x, at.y - rider.y) : -1,
      toTaxi: Math.hypot(at.x - taxi.x, at.y - taxi.y),
    });
  })()`));
  check('the tutorial dims the city for the rider beat',
    coachStep === 'rider' && spot.on && spot.opacity > 0.9,
    `step ${coachStep}, spotlight-on ${spot.on}, opacity ${spot.opacity.toFixed(2)}`);
  // 8px of slack: the pool's centre is written to whole pixels, and the camera has kept gliding
  // between the frame that wrote it and this readback.
  check('...and points it at the rider, not at the taxi',
    spot.toRider >= 0 && spot.toRider < 8,
    `${spot.toRider.toFixed(0)}px off the rider, ${spot.toTaxi.toFixed(0)}px off the taxi`);

  // --- ...and the tap that gets out of it.
  //
  // A second page, because the two claims are mutually exclusive: the one above needs a vignette
  // that runs all the way to its end, and this one needs one that doesn't. It is here rather than
  // in the node suite because every part of it is browser — a `pointerdown` on the canvas, a black
  // div that has to be on top of everything and taking the taps, and a fade that has to take itself
  // back down afterwards. `probe.mjs` covers the other half (the handover and the camera snap the
  // black is hiding); none of the wiring that reaches them exists outside a page.
  {
    const skip = await fetchJson(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT');
    const skipClient = connect(skip.webSocketDebuggerUrl);
    await skipClient.ready;
    await skipClient.send('Runtime.enable');
    await skipClient.send('Page.enable');
    await skipClient.send('Page.navigate', { url: `${baseUrl}?title=off` });

    const skipEval = async (expression) => {
      const { result } = await skipClient.send('Runtime.evaluate', {
        expression, returnByValue: true,
      });
      return result.value;
    };

    // Wait for the sequence to be genuinely under way rather than merely built: the skip is armed
    // on `holdsCamera()`, so a tap during `wait` — the city's own entrance still rising — is
    // deliberately not one. Same polling argument as above; under a software renderer the phases
    // advance at a fraction of wallclock. "none" is a city with no depot, which the probe's sweep
    // says does not happen, and which would leave nothing here to skip.
    let phase = 'boot';
    const armedDeadline = Date.now() + 180000;
    while (Date.now() < armedDeadline) {
      phase = await skipEval('window.__taxi'
        + ' ? (window.__taxi.opening() ? window.__taxi.opening().phase() : "none") : "boot"');
      if (phase !== 'boot' && phase !== 'wait') break;
      await sleep(300);
    }
    const armed = phase !== 'boot' && phase !== 'wait' && phase !== 'none' && phase !== 'done';
    check('a second page reaches the vignette with it still running', armed, `phase ${phase}`);

    if (armed) {
      // Read back in the same evaluate as the tap, not on the next poll: the fade to black is
      // 160ms and the whole cut is under half a second, so anything asked afterwards is a race.
      // `elementFromPoint` is the load-bearing half — it says the black is genuinely on top of the
      // HUD *and* taking the taps, which a `hidden` flag alone does not.
      const cut = JSON.parse(await skipEval(`(() => {
        document.querySelector('body > canvas')
          .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        const wipe = document.getElementById('wipe');
        return JSON.stringify({
          up: !wipe.hidden,
          onTop: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.id ?? '',
        });
      })()`));
      check('a tap during it cuts to black', cut.up && cut.onTop === 'wipe',
        `wipe ${cut.up ? 'up' : 'down'}, top element "${cut.onTop}"`);

      // And behind that black, the same landing the vignette would have reached on its own — plus
      // the framing, which is the whole of what the skip has to do that settling doesn't.
      let landed = false;
      const landDeadline = Date.now() + 20000;
      while (Date.now() < landDeadline) {
        if (await skipEval('window.__taxi.opening().phase() === "done"')) { landed = true; break; }
        await sleep(200);
      }
      check('...and the run is on the road behind it', landed
        && (await skipEval('window.__taxi.traffic.taxi.staged')) === false
        && (await skipEval('Boolean(window.__taxi.traffic.taxi.lane)')));
      check('...at the zoom the game plays at',
        Math.abs((await skipEval('window.__taxi.camera.state.zoom')) - 52) < 0.5,
        `zoom ${await skipEval('window.__taxi.camera.state.zoom')}`);

      // The fade back in has to end with the element gone. A black sheet left over the city is the
      // one failure of this feature that would be total, and it is invisible to every check above.
      let lifted = false;
      const liftDeadline = Date.now() + 10000;
      while (Date.now() < liftDeadline) {
        if (await skipEval("document.getElementById('wipe').hidden")) { lifted = true; break; }
        await sleep(200);
      }
      check('...and the black lifts off it', lifted);
      check('...leaving the city taking the taps again',
        (await skipEval(
          "document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.tagName ?? ''")) === 'CANVAS');
    }

    skipClient.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${skip.id}`).catch(() => {});
  }

  // --- The title screen, on a page of its own (everything else here runs `?title=off`).
  //
  // What only a page can prove: that it holds the run while it is up — no rider on the board, the
  // vignette waiting, the city settled rather than building itself — that Settings writes through to
  // the audio engine and survives a reload, and that Play with the tips switched off lets the run go
  // with no tutorial and the HUD up. Settings are put back to the defaults at the end, because this
  // profile is shared with the score checks further down.
  {
    const tab = await fetchJson(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT');
    const tc = connect(tab.webSocketDebuggerUrl);
    await tc.ready;
    await tc.send('Runtime.enable');
    await tc.send('Page.enable');
    const tEval = async (expression) => {
      const { result } = await tc.send('Runtime.evaluate', { expression, returnByValue: true });
      return result.value;
    };
    // A plain load opens on the startup screen (game/splash.js) first: the taxi's drop, over the
    // menu, until it fades. The menu is not answerable until it has gone, so that is what counts as
    // up — and it is checked on the way that the screen was there, black, and went.
    let splashSeen = false;
    let blackFirst = false;
    const bootTitle = async () => {
      await tc.send('Page.navigate', { url: baseUrl });
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        const at = await tEval(`JSON.stringify({
          title: Boolean(window.__taxi?.title),
          splash: Boolean(document.querySelector('#splash canvas')),
          booting: document.documentElement.classList.contains('booting'),
          black: getComputedStyle(document.body).backgroundColor,
        })`).then(JSON.parse).catch(() => null);
        if (at?.splash) splashSeen = true;
        if (at?.splash && at.booting && at.black === 'rgb(0, 0, 0)') blackFirst = true;
        if (at?.title && !at.splash && !at.booting) return true;
        await sleep(300);
      }
      return false;
    };

    const up = await bootTitle();
    check('the startup screen plays on a plain load, over black, and then gets out of the way',
      up && splashSeen && blackFirst, `seen ${splashSeen}, black ${blackFirst}`);
    check('the title screen comes up on a plain load', up);
    if (up) {
      // Let the sim run a while behind it before asking what it held.
      await sleep(3000);
      const held = JSON.parse(await tEval(`JSON.stringify({
        holding: window.__taxi.title.holding(),
        items: [...document.querySelectorAll('#title-screen .title-menu button')].map((b) => b.textContent),
        onTop: Boolean(document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('#title-screen')),
        fares: window.__taxi.fares.state.fares.length,
        phase: window.__taxi.opening()?.phase() ?? 'none',
        building: window.__taxi.cityEntry.running(),
        font: getComputedStyle(document.querySelector('#title-screen .title-item')).fontFamily,
      })`));
      check('...with Play, Settings and Credits', held.items.join(',') === 'Play,Settings,Credits',
        held.items.join(','));
      check('...taking the taps', held.onTop);
      check('...holding the run behind it', held.holding && held.fares === 0
        && (held.phase === 'wait' || held.phase === 'none'),
        `fares ${held.fares}, vignette ${held.phase}`);
      check('...over a city that is already built', held.building === false);
      check('...set in Space Grotesk', held.font.startsWith('"Space Grotesk"'), held.font);

      // Settings shows the sound rows alone until five taps on its heading reveal the rest.
      const layout = JSON.parse(await tEval(`(() => {
        [...document.querySelectorAll('#title-screen .title-menu button')]
          .find((b) => b.textContent === 'Settings').click();
        const page = document.querySelector('#title-screen .title-settings');
        const shown = () => [...page.querySelectorAll('.title-row')].filter((r) => !r.hidden)
          .map((r) => r.querySelector('.title-label').textContent);
        const before = shown();
        const header = page.querySelector('.title-header');
        for (let i = 0; i < 5; i++) header.dispatchEvent(new PointerEvent('pointerup', { isPrimary: true, bubbles: true }));
        const after = shown();
        for (let i = 0; i < 5; i++) header.dispatchEvent(new PointerEvent('pointerup', { isPrimary: true, bubbles: true }));
        const again = shown();
        page.querySelector('.title-back').click();
        localStorage.removeItem('simTaxi.demo.row');
        return JSON.stringify({ before, after, again });
      })()`));
      check('Settings opens on Sound, Music and SFX alone',
        layout.before.join(',') === 'Sound,Music volume,SFX volume', layout.before.join(','));
      check('...and five taps on its heading reveal the rest, intro story under the tips',
        layout.after.join(',').startsWith('Sound,Music volume,SFX volume,Tutorial tips,Always show intro story,')
        && layout.after.at(-1) === 'Demo mode', layout.after.join(','));
      check('...and five more hide them again', layout.again.join(',') === 'Sound,Music volume,SFX volume',
        layout.again.join(','));

      // Settings: the tips off and the effects slider to 40%, through the controls themselves.
      const wrote = JSON.parse(await tEval(`(() => {
        const items = [...document.querySelectorAll('#title-screen .title-menu button')];
        items.find((b) => b.textContent === 'Settings').click();
        const rows = [...document.querySelectorAll('#title-screen .title-settings .title-row')];
        const tips = rows.find((r) => r.textContent.includes('Tutorial tips'));
        tips.click();
        const sfx = rows.find((r) => r.textContent.includes('SFX volume')).querySelector('input');
        sfx.value = '40';
        sfx.dispatchEvent(new Event('input', { bubbles: true }));
        return JSON.stringify({
          view: window.__taxi.title.view(),
          tips: tips.getAttribute('aria-checked'),
          stored: JSON.parse(localStorage.getItem('simTaxi.settings')),
          engine: window.__taxi.sfx?.state.effects ?? null,
        });
      })()`));
      check('Settings opens and writes through', wrote.view === 'settings' && wrote.tips === 'false'
        && wrote.stored?.tips === false && wrote.stored?.effects === 0.4,
        JSON.stringify(wrote.stored));

      // A fresh load reads them back.
      const again = await bootTitle();
      const kept = again && JSON.parse(await tEval(`JSON.stringify({
        tips: window.__taxi.settings.get().tips,
        effects: window.__taxi.settings.get().effects,
      })`));
      check('...and survives a reload', kept && kept.tips === false && kept.effects === 0.4,
        JSON.stringify(kept));

      // Play, with the tips off: the gate lifts, the tutorial is dropped and the HUD is let in.
      if (again) {
        await tEval(`[...document.querySelectorAll('#title-screen .title-menu button')]
          .find((b) => b.textContent === 'Play').click()`);
        let rolling = false;
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          if (await tEval('window.__taxi.opening()?.phase() !== "wait"')) { rolling = true; break; }
          await sleep(300);
        }
        const after = JSON.parse(await tEval(`JSON.stringify({
          holding: window.__taxi.title.holding(),
          tutorial: Boolean(window.__taxi.tutorialNow()),
          hud: document.body.classList.contains('hud-ready'),
        })`));
        check('Play lets the run go', rolling && !after.holding, `vignette rolling: ${rolling}`);
        check('...with no tips when they are switched off', !after.tutorial && after.hud);
      }
      await tEval("localStorage.removeItem('simTaxi.settings')");
    }

    tc.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${tab.id}`).catch(() => {});
  }

  // --- Tap the taxi: it should select.
  // Synthetic DOM click rather than CDP's Input domain. Input.dispatchMouseEvent is accepted in
  // this headless configuration but never synthesises a DOM click — the page observes nothing at
  // all — so it silently tests neither the picker nor anything else. This does exercise the real
  // listener, raycast and hit-test path; it just doesn't cover Chrome's OS-level input plumbing.
  // `body > canvas` rather than `canvas`. The game's canvas is appended to the body, but the HUD
  // chips each carry a small WebGL canvas of their own — 38px inside `#rider-finder-stack`, 42px
  // inside `#cargo-chip`, which comes straight after `#hud` near the top of the body — and both
  // sit *before* the game's in the DOM, so a bare `querySelector('canvas')` hands back a chip.
  // Every gesture below was landing on that: the drag check failed because
  // `attachDragPan` never saw the events, and the tap check passed for the wrong reason, since a
  // click on a chip's canvas bubbles to the chip's button and dispatches the taxi anyway.
  const GAME_CANVAS = "document.querySelector('body > canvas')";

  const clickAt = async (pt) => {
    await evaluate(`(() => { const c = ${GAME_CANVAS};`
      + " c.dispatchEvent(new MouseEvent('click', { clientX: " + Math.round(pt.x)
      + ", clientY: " + Math.round(pt.y) + ", bubbles: true, cancelable: true })); })()");
    await sleep(300);
  };

  check('the taxi is always selected', await evaluate('window.__taxi.isSelected()'));

  // Tapping the taxi, or empty ground, must not be able to turn selection off any more.
  await clickAt(JSON.parse(await evaluate('JSON.stringify(window.__taxi.taxiScreenPosition())')));
  await clickAt({ x: 12, y: 12 });
  check('selection cannot be turned off', await evaluate('window.__taxi.isSelected()'));

  // --- Tap the fare marker: it should produce a route.
  const targetPt = JSON.parse(await evaluate('JSON.stringify(window.__taxi.targetScreenPosition())'));
  await clickAt(targetPt);

  const routeLen = await evaluate('window.__taxi.traffic.taxi.route.length');
  const hasTarget = await evaluate('Boolean(window.__taxi.traffic.taxi.pendingTarget)');
  check('tapping the fare routes the taxi', hasTarget, `route ${routeLen} turns`);

  // ...and the band it draws is painted in that rider's clock, not the taxi's old yellow. Only the
  // frame loop performs that join (the band's colour, the fare's colour and `directed` are three
  // separate objects headlessly), so this is the one place it is checked end to end.
  const bandPaint = JSON.parse(await evaluate(`JSON.stringify((() => {
    const t = window.__taxi, fare = t.fares.directed();
    return { band: t.routeLine.color().getHexString(),
      fare: fare ? t.fares.colorOf(fare).getHexString() : null };
  })())`));
  check('the band wears the clock it is spending',
    bandPaint.fare !== null && bandPaint.band === bandPaint.fare,
    `band ${bandPaint.band}, fare ${bandPaint.fare}`);

  // --- The taxi should be consuming that route as it drives.
  // Poll rather than sample a fixed window: the taxi may be legitimately stopped at a red for
  // several seconds, and under software rendering sim time advances only a fraction of real time.
  const start = JSON.parse(await evaluate(
    'JSON.stringify({x: window.__taxi.traffic.taxi.x, z: window.__taxi.traffic.taxi.z})'));
  let travelled = 0;
  for (let attempt = 0; attempt < 20 && travelled <= 1; attempt++) {
    await sleep(1000);
    const now = JSON.parse(await evaluate(
      'JSON.stringify({x: window.__taxi.traffic.taxi.x, z: window.__taxi.traffic.taxi.z})'));
    travelled = Math.hypot(now.x - start.x, now.z - start.z);
  }
  check('the taxi drives', travelled > 1, `moved ${travelled.toFixed(1)} units`);

  check('signals still hold for the taxi',
    (await evaluate('window.__taxi.traffic.stats.violations')) === 0);

  // --- Pause holds the whole frame, a tap elsewhere on the veil leaves it held, and only the
  // Resume pill lets it go.
  //
  // `fares.state.elapsed` is the probe rather than the taxi's position: it advances by `dt` on
  // every `fares.update` no matter what else is happening, so a taxi legitimately sitting at a red
  // cannot read as a paused game. That makes this the check that would catch a pause which only
  // held the clocks — or one the frame loop kept updating behind the veil.
  const elapsed = () => evaluate('window.__taxi.fares.state.elapsed');
  await evaluate("document.getElementById('pause').click()");
  await sleep(150);
  const veilUp = await evaluate("!document.getElementById('pause-veil').hidden");
  const held = await elapsed();
  await sleep(900);
  const stillHeld = await elapsed();
  check('the pause button holds the run', veilUp && stillHeld === held,
    veilUp ? `elapsed ${held.toFixed(2)} → ${stillHeld.toFixed(2)}` : 'no veil');

  // A tap on the veil's title, away from the Resume pill, must not resume — otherwise reading the
  // paused screen risks dropping straight back into traffic.
  await evaluate(`(() => { document.querySelector('#pause-veil .pause-title').dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 7, isPrimary: true, bubbles: true, cancelable: true }));
  })()`);
  await sleep(300);
  const afterStrayTap = await elapsed();
  check('a tap elsewhere on the veil does not resume it',
    afterStrayTap === stillHeld && !(await evaluate("document.getElementById('pause-veil').hidden")),
    `elapsed ${stillHeld.toFixed(2)} → ${afterStrayTap.toFixed(2)}`);

  // `pointerdown`, which is what the Resume pill actually listens for — a `click` here would pass
  // while the press-to-resume path was broken.
  await evaluate(`(() => { document.querySelector('#pause-veil .pause-resume').dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 7, isPrimary: true, bubbles: true, cancelable: true }));
  })()`);
  await sleep(700);
  const resumed = await elapsed();
  check('and the Resume pill resumes it',
    resumed > afterStrayTap && (await evaluate("document.getElementById('pause-veil').hidden")),
    `elapsed ${afterStrayTap.toFixed(2)} → ${resumed.toFixed(2)}`);

  // --- Everything below is a phone. Drag-to-pan, both follow-cams and the rider pan are all gated
  // on `isNarrow()` — under NARROW_VIEWPORT = 768 — so at the 900px window this tool launches with,
  // the drag check below was asserting a feature that is *deliberately* off and had been failing
  // for it. The checks above are viewport-agnostic and keep the desktop framing they ran at.
  await client.send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);   // a resize has to reach the renderer before a gesture means anything

  // --- Drag pans, tap does not. The two share one gesture, so both halves need asserting: this
  // is the check that would catch drag-panning eating taps, which is what sank the first attempt
  // at a movable camera here. (The old version of this check compared a literal against null and
  // could not fail.)
  const camTarget = () => evaluate(
    'JSON.stringify(window.__taxi.camera.state.target.toArray())');

  const dragFrom = async (x, y, dx, dy) => {
    await evaluate(`(() => {
      const c = ${GAME_CANVAS};
      const ev = (type, cx, cy) => c.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, isPrimary: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      c.setPointerCapture = () => {};
      ev('pointerdown', ${x}, ${y});
      for (let s = 1; s <= 6; s++) ev('pointermove', ${x} + ${dx} * s / 6, ${y} + ${dy} * s / 6);
      ev('pointerup', ${x} + ${dx}, ${y} + ${dy});
    })()`);
    await sleep(200);
  };

  // Pick an origin that is *not* on the route band. Pressing the band takes the gesture away from
  // the camera on purpose (see below), so a pan check that happened to start on it would go on
  // passing while measuring the wrong feature entirely — and there has been a route on screen
  // since the fare tap above.
  const panStart = JSON.parse(await evaluate(`(() => {
    const spots = [[200, 420], [80, 700], [320, 200], [60, 180], [330, 770], [200, 640]];
    for (const [x, y] of spots) if (!window.__taxi.pathDrag.hitTest(x, y)) return JSON.stringify({x, y});
    return JSON.stringify({x: 200, y: 420});
  })()`));

  const beforeDrag = await camTarget();
  await dragFrom(panStart.x, panStart.y, 120, 80);
  check('dragging pans the camera', (await camTarget()) !== beforeDrag,
    `from (${panStart.x}, ${panStart.y})`);

  // A press that never crosses the slop must leave the camera exactly where it was.
  const beforeTap = await camTarget();
  await dragFrom(panStart.x, panStart.y, 3, 2);
  check('a tap does not pan the camera', (await camTarget()) === beforeTap);

  // --- Dragging the route band re-routes the taxi, and does *not* pan.
  //
  // The routing itself is asserted in tools/probe.mjs, where a whole drive can be run headlessly.
  // What only a browser can check is the wiring, and specifically the ordering: the grab listens
  // on `window` in the capture phase precisely so it beats `attachDragPan`'s listener on the
  // canvas, because listener order *within* one element is registration order whatever the capture
  // flag says. Get that wrong and the symptom is not an error — it is the map sliding out from
  // under a drag that was meant to move the route, which is invisible to every headless tool here.
  //
  // The gesture is held open across round trips (no pointerup until the end) because the re-plan
  // happens in the frame loop rather than in the move handler: the route the drag produces does
  // not exist yet at the moment the last `pointermove` returns.
  const bandGrab = JSON.parse(await evaluate(`(() => {
    const taxi = window.__taxi.traffic.taxi;
    // Try a few points along the band rather than trusting one. The taxi keeps driving, so the
    // route can be down to its last leg by the time this runs, and on a short band most of it is
    // inside the head gap where a grab is deliberately refused. A failure here has to be able to
    // say *why* — an intermittent 'the drag is broken' with no state attached is unactionable.
    let pt = null;
    for (const f of [0.45, 0.6, 0.35, 0.75, 0.25]) {
      const p = window.__taxi.routeScreenPosition(f);
      if (p && window.__taxi.pathDrag.hitTest(p.x, p.y)) { pt = p; break; }
    }
    if (!pt) return JSON.stringify({ ok: false, why: 'no grabbable point on the band'
      + ' — legs ' + taxi.route.length + ', target ' + Boolean(taxi.pendingTarget)
      + ', over ' + window.__taxi.fares.state.gameOver });
    const c = ${GAME_CANVAS};
    const before = window.__taxi.camera.state.target.toArray().join();
    const ev = (type, cx, cy) => c.dispatchEvent(new PointerEvent(type, {
      pointerId: 4, isPrimary: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
    c.setPointerCapture = () => {};
    // Stand the native shell's haptics bridge up for the length of the gesture and record what the
    // page posts into it. A haptic is the one thing this game does with no witness but a thumb —
    // this is the only place the *timing* of one can be observed, and timing is the whole design of
    // the snap event (see game/pathdrag.js). Torn down again below, because everything after this
    // section is a check about the web build.
    window.__buzz = [];
    window.__native = true;
    window.webkit = { messageHandlers: { haptics: { postMessage: (m) => window.__buzz.push(m) } } };
    ev('pointerdown', pt.x, pt.y);
    const grabbed = window.__taxi.pathDrag.isGrabbing();
    for (let s = 1; s <= 8; s++) ev('pointermove', pt.x + 7 * s, pt.y + 5 * s);
    return JSON.stringify({
      ok: true,
      grabbed,
      via: window.__taxi.pathDrag.via(),
      legs: taxi.route.length,
      panned: window.__taxi.camera.state.target.toArray().join() !== before,
    });
  })()`));

  check('a press on the route band takes hold of it', bandGrab.ok && bandGrab.grabbed,
    bandGrab.why ?? `via a point ${bandGrab.legs ?? '?'} legs from the destination`);
  check('dragging the band names a waypoint', Boolean(bandGrab.via),
    bandGrab.via ? `via (${bandGrab.via.i}, ${bandGrab.via.j})` : 'none named');
  check('and does not pan the camera', bandGrab.ok && !bandGrab.panned);

  // Let the frame loop turn the waypoint into a route, then release. The band having been lit the
  // whole way is the other half of the promise, so the flourish is read back too — it is a shader
  // uniform, which no screenshot of this software renderer would settle anyway.
  await sleep(400);
  //
  // Asserted on the *destination* and on the band still being drawn, not on a leg count. An empty
  // `route` is a legitimate state — it is `routeTo`'s "the destination is the intersection the taxi
  // is already heading toward" — and it is what the last leg of every trip looks like. The band is
  // still painted there (routePath runs from the car to the destination whether or not any turns
  // remain) and still grabbable, so a check gated on `legs > 0` went red for a state that is
  // correct, on whichever runs the taxi happened to be one junction out.
  const midDrag = JSON.parse(await evaluate(`(() => {
    const buzz = window.__buzz ?? [];
    // The shell goes away with the gesture. isNative() is read at call time, so leaving the flag
    // set would have every later haptic in this run posting into a stub — and, worse, would leave
    // the page claiming to be the App Store build for the checks that follow.
    delete window.__native;
    delete window.webkit;
    return JSON.stringify({
      grabbing: window.__taxi.pathDrag.isGrabbing(),
      legs: window.__taxi.traffic.taxi.route.length,
      target: Boolean(window.__taxi.traffic.taxi.pendingTarget),
      band: Boolean(window.__taxi.routeScreenPosition()),
      buzz: buzz.join(','),
      grabs: buzz.filter((b) => b === 'grab').length,
      snaps: buzz.filter((b) => b === 'snap').length,
    });
  })()`));
  check('the route survives being dragged',
    midDrag.grabbing && midDrag.target && midDrag.band,
    `${midDrag.legs} legs still planned`);

  // The two haptics the gesture owes a thumb, asserted on *counts* rather than on presence, because
  // presence is the half that cannot go wrong quietly. Both are about the gate, not the buzz.
  check('taking hold of the band buzzes once', midDrag.grabs === 1,
    `${midDrag.grabs} grab(s) in [${midDrag.buzz}]`);
  // Every `pointermove` above is dispatched in one synchronous burst, so the frame loop never sees
  // more than the *last* waypoint the finger named — while `reroute` runs on every one of the ~24
  // frames the sleep above covers. One waypoint, therefore at most one snap. Drop the per-waypoint
  // gate in pathdrag.js and this reads ~24: the route "snapping" continuously into the same shape,
  // which on a phone is a solid buzz for as long as the finger is down.
  check('the route snaps at most once per waypoint, not once per frame', midDrag.snaps <= 1,
    `${midDrag.snaps} snap(s) in [${midDrag.buzz}]`);

  await evaluate(`${GAME_CANVAS}.dispatchEvent(new PointerEvent('pointerup', {`
    + ' pointerId: 4, isPrimary: true, bubbles: true, cancelable: true }))');
  await sleep(200);
  check('letting go of the band ends the gesture',
    (await evaluate('window.__taxi.pathDrag.isGrabbing()')) === false);

  // --- Double tap the band to throw a dragged detour away.
  //
  // The re-plan itself is `routeTo` with no waypoint, which tools/probe.mjs covers to death. What
  // only a browser can check is that two presses in a third of a second are *read* as one gesture
  // — and, just as much, what the second press does to everything else that listens to a press on
  // this canvas: it must not pan the map, and it must mark the click it is about to synthesise as
  // spoken for, or a reset on the stretch of band that runs into the drop-off ring re-dispatches
  // the taxi at the pin underneath it.
  //
  // The whole gesture is dispatched in **one synchronous burst**, which is what makes this exact
  // rather than tolerant: no frame runs between the detour and the reset, so the taxi has not
  // moved an inch and the route after the double tap can be compared against the direct plan
  // character for character, rather than against a leg count that shrinks on its own.
  const doubleTap = JSON.parse(await evaluate(`(() => {
    const T = window.__taxi;
    const taxi = T.traffic.taxi;
    const target = taxi.pendingTarget;
    if (!target) return JSON.stringify({ ok: false, why: 'no destination to re-plan to' });

    // The shape the reset has to come back to. Same target object, so the band's rollout sweep is
    // not restarted by this — which is exactly why the reset has to ask for it by hand.
    if (!T.routeTo(target)) return JSON.stringify({ ok: false, why: 'the direct route is unroutable' });
    const direct = taxi.route.join(',');
    const directLegs = taxi.route.length;

    // Now bend it, the way a slipped finger does: every junction within two blocks of the
    // destination tried as a waypoint, keeping whichever costs the most road. The cap is lifted
    // because MAX_VIA_DETOUR exists to protect a player from their own thumb and this is trying to
    // reproduce the accident. Out-of-grid candidates simply fail to route (findRoute answers null
    // for a junction the network has never heard of), so no bounds check is needed here.
    let best = null;
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        const via = { i: target.i + di, j: target.j + dj };
        if (!T.routeTo(target, { via, maxDetour: 99 })) continue;
        if (!best || taxi.route.length > best.legs) best = { via, legs: taxi.route.length };
      }
    }
    // Restored rather than left wherever the sweep finished, so the band under the finger is the
    // longest one available and not whichever candidate happened to come last.
    if (best) T.routeTo(target, { via: best.via, maxDetour: 99 });
    else T.routeTo(target);
    const detoured = taxi.route.join(',');
    const detourLegs = taxi.route.length;

    let pt = null;
    for (const f of [0.45, 0.6, 0.35, 0.75, 0.25]) {
      const p = T.routeScreenPosition(f);
      if (p && T.pathDrag.hitTest(p.x, p.y)) { pt = p; break; }
    }
    if (!pt) return JSON.stringify({ ok: false, why: 'no grabbable point on the detoured band' });

    const c = ${GAME_CANVAS};
    c.setPointerCapture = () => {};
    const ev = (type, cx, cy, id) => c.dispatchEvent(new PointerEvent(type, {
      pointerId: id, isPrimary: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));

    window.__buzz = [];
    window.__native = true;
    window.webkit = { messageHandlers: { haptics: { postMessage: (m) => window.__buzz.push(m) } } };
    const cam = T.camera.state.target.toArray().join();

    // Two presses, two pixels apart — inside DOUBLE_TAP_SLOP and nowhere near GRAB_SLOP, so
    // neither half is a drag.
    ev('pointerdown', pt.x, pt.y, 7);
    ev('pointerup', pt.x, pt.y, 7);
    ev('pointerdown', pt.x + 2, pt.y + 1, 8);
    // Read *before* the release: the click is synthesised off the pointerup, so the flag that
    // swallows it has to be up by now, and letGo clears it on the next task.
    const swallowed = T.pathDrag.didDrag();
    const reset = taxi.route.join(',');
    ev('pointerup', pt.x + 2, pt.y + 1, 8);

    const buzz = window.__buzz.slice();
    delete window.__native;
    delete window.webkit;
    return JSON.stringify({
      ok: true,
      detoured: detoured !== direct,
      detourLegs,
      directLegs,
      restored: reset === direct,
      changed: reset !== detoured,
      swallowed,
      buzz: buzz.join(','),
      picks: buzz.filter((b) => b === 'pick').length,
      grabs: buzz.filter((b) => b === 'grab').length,
      panned: T.camera.state.target.toArray().join() !== cam,
    });
  })()`));

  // The setup is half the check: a reset with nothing to undo would pass everything below while
  // proving none of it, so say out loud that a detour was actually standing there first.
  check('a waypoint really lengthens the route before the reset',
    doubleTap.ok && doubleTap.detoured,
    doubleTap.why ?? `${doubleTap.detourLegs} legs against a direct ${doubleTap.directLegs}`);
  check('a double tap on the band re-plans it the shortest way',
    doubleTap.ok && doubleTap.restored,
    doubleTap.ok ? `${doubleTap.detourLegs} legs back to ${doubleTap.directLegs}` : doubleTap.why);
  check('and does not pan the camera', doubleTap.ok && !doubleTap.panned);
  // One press, one buzz. A reset that fired `grab` for the press and `pick` for the re-plan would
  // put two transients ~30ms apart, which a thumb reads as one smeared buzz rather than as two
  // events — so the first tap owes a `grab` and the second owes a `pick`, and that is all.
  check('the reset buzzes once, and as a re-aim rather than as a grab',
    doubleTap.ok && doubleTap.picks === 1 && doubleTap.grabs === 1,
    `[${doubleTap.buzz}]`);
  // The band runs into the drop-off ring, so a reset near the far end of it lands on the pin's own
  // tap target. Without this the gesture would reset the route *and* re-dispatch the taxi at a
  // destination it is already driving to.
  check('and the click it synthesises is spoken for', doubleTap.ok && doubleTap.swallowed);

  // --- Tap a street to send the route down it (game/streettap.js).
  //
  // The router half is in tools/probe.mjs. What only a browser can check is the wiring: a click on
  // bare road reaching the picker as a miss, carrying its ray, and the miss turning into a re-plan.
  // Every street one block either side of the taxi's next junction is tried until one bends the
  // route; each is a real click at the street's midpoint on screen, and the route is put back
  // before the next try so they are all judged against the same plan.
  const streetTap = JSON.parse(await evaluate(`(() => {
    const T = window.__taxi;
    const taxi = T.traffic.taxi;
    const target = taxi.pendingTarget;
    if (!target) return JSON.stringify({ ok: false, why: 'no destination' });
    const c = ${GAME_CANVAS};
    const click = (p) => c.dispatchEvent(new MouseEvent('click', {
      clientX: p.x, clientY: p.y, bubbles: true, cancelable: true }));
    const inView = (p) => p && p.x > 0 && p.y > 0 && p.x < innerWidth && p.y < innerHeight;
    let tried = 0;
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        for (const alongX of [true, false]) {
          const a = { i: taxi.i + di, j: taxi.j + dj };
          const b = alongX ? { i: a.i + 1, j: a.j } : { i: a.i, j: a.j + 1 };
          const p = T.streetScreenPosition({ a, b });
          if (!inView(p)) continue;
          T.routeTo(target);
          const before = taxi.route.join(',');
          tried += 1;
          click(p);
          if (taxi.route.join(',') !== before && taxi.pendingTarget === target) {
            return JSON.stringify({ ok: true, tried, street: [a, b], legs: [before.split(',').length, taxi.route.length] });
          }
        }
      }
    }
    return JSON.stringify({ ok: false, why: 'no street tap bent the route in ' + tried + ' tries' });
  })()`));
  check('a tap on a street next to the route re-plans it down that street', streetTap.ok,
    streetTap.ok ? `${streetTap.tried} tap(s), ${streetTap.legs[0]} legs to ${streetTap.legs[1]}` : streetTap.why);

  // --- Tapping a rider-finder chip pans the camera to that rider rather than cutting to them.
  // The curve itself is covered in tools/probe.mjs; what only a browser can check is the wiring —
  // the chip's click reaching main.js, and the frame loop stepping the pan afterwards. Both are
  // invisible in a screenshot, since a pan and a cut are identical once they have landed.
  //
  // Narrow-viewport behaviour, so it needs the window this tool launches with (900px would put it
  // over NARROW_VIEWPORT and the chip would dispatch without touching the camera). The drag checks
  // above depend on the same thing.
  const CHIP = "document.querySelector('#rider-finder-stack button:not([hidden])')";
  const narrow = await evaluate('window.innerWidth < 768');
  const chipShown = await evaluate(`Boolean(${CHIP})`);
  if (narrow && chipShown) {
    // Park the camera away from the rider, tap, and read the result back — all inside one
    // evaluate, with no await in the middle. Split across CDP round-trips the page renders a frame
    // or two in between and the pan is already under way, which is exactly what a cut would look
    // like. Synchronously after the tap: a pan is queued and the camera has not moved yet.
    const tap = JSON.parse(await evaluate(`(() => {
      const cam = window.__taxi.camera;
      cam.cancelGlide();
      cam.state.target.set(0, 0, 0);
      ${CHIP}.click();
      return JSON.stringify({ gliding: cam.isGliding(), target: cam.state.target.toArray() });
    })()`));
    const stillParked = tap.target.every((v) => v === 0);
    check('a chip tap pans instead of cutting', tap.gliding && stillParked,
      !tap.gliding ? 'no pan started'
        : stillParked ? 'pan queued, camera still parked'
          : `camera cut straight to ${JSON.stringify(tap.target)}`);

    // And it arrives, holds the rider for a beat, and rides back to the taxi — the pan out is only
    // half of what a chip tap does (see camera.js's peekAt). Leaving the camera parked on the kerb
    // is what used to cost the player a drag back across the map to their own car.
    //
    // Polled rather than sampled once: the whole sequence is about two and a half seconds of sim
    // time, and this page renders in software at ~10fps with a clamped dt, so wall-clock runs
    // considerably longer than that. The gap to the taxi is what's watched — how far the camera
    // ever got is the evidence it really went to the rider, and where it ends up is the evidence it
    // came home rather than being abandoned there.
    const gapToTaxi = () => evaluate(`(() => {
      const t = window.__taxi.camera.state.target, taxi = window.__taxi.traffic.taxi;
      return JSON.stringify({ gliding: window.__taxi.camera.isGliding(),
        gap: Math.hypot(t.x - taxi.x, t.z - taxi.z) });
    })()`);
    let farthest = 0;
    let ended = null;
    for (let attempt = 0; attempt < 40 && ended === null; attempt++) {
      await sleep(250);
      const s = JSON.parse(await gapToTaxi());
      farthest = Math.max(farthest, s.gap);
      if (!s.gliding && farthest > 5) ended = s.gap;
    }
    check('the peek visits the rider and rides back to the taxi',
      ended !== null && ended < 6,
      ended === null ? `never settled, got ${farthest.toFixed(1)} units from the taxi`
        : `out to ${farthest.toFixed(1)} units, ended ${ended.toFixed(1)} from the taxi`);

    // ...and the framing stays with the car. Landing on the taxi is only half of what the return
    // leg is for: the peek hands the camera back to the opening follow-cam on arrival, and without
    // that handover the taxi simply drives out of the frame the peek just put it in — which is the
    // same "where is my car" the whole feature exists to answer.
    //
    // Waiting a fixed few seconds would be no evidence at all, since the taxi may spend them
    // sitting at a red — where a camera that was left parked also stays put. So this waits for the
    // *taxi* to have covered ground and then asks whether the camera came with it.
    //
    // The gap cannot carry that on its own, because the follow does not sit on the taxi: it aims
    // past it, by up to 13 units at cruise on this viewport (camera.js's LEAD_FRACTION). What
    // separates following from parked is that the camera *travelled* — a parked one has moved
    // nothing at all — so `camMoved` is the assertion and the gap is only a sanity bound.
    const before = JSON.parse(await evaluate(
      `JSON.stringify({ taxi: [window.__taxi.traffic.taxi.x, window.__taxi.traffic.taxi.z],
        cam: window.__taxi.camera.state.target.toArray() })`));
    let drove = 0;
    let camMoved = 0;
    let gap = 0;
    // Polls out to 15s: it exits the moment the taxi has covered its 20 units, and only a run that
    // spends the window at a red — or a stopped sim — ever pays the whole wait.
    for (let attempt = 0; attempt < 60 && drove < 20; attempt++) {
      await sleep(250);
      const s = JSON.parse(await evaluate(`(() => {
        const t = window.__taxi.camera.state.target, taxi = window.__taxi.traffic.taxi;
        return JSON.stringify({ taxi: [taxi.x, taxi.z], cam: t.toArray(),
          gap: Math.hypot(t.x - taxi.x, t.z - taxi.z) });
      })()`));
      drove = Math.hypot(s.taxi[0] - before.taxi[0], s.taxi[1] - before.taxi[1]);
      camMoved = Math.hypot(s.cam[0] - before.cam[0], s.cam[2] - before.cam[2]);
      gap = s.gap;
    }
    // Asserted as "the taxi covered real ground and the camera covered most of it too". The taxi's
    // own travel has to clear the follow's lag and lead for either half to mean anything, which is
    // why it is polled for rather than timed.
    check('and the camera stays with the taxi afterwards',
      ended !== null && drove > 12 && camMoved > drove * 0.5 && gap < 20,
      `taxi drove ${drove.toFixed(1)}, camera moved ${camMoved.toFixed(1)}, `
      + `${gap.toFixed(1)} off the car`);
  } else {
    check('a chip tap pans instead of cutting', false,
      narrow ? 'no waiting rider on screen to tap' : 'viewport is not narrow');
  }

  // --- A VIP's chip keeps its clock to itself. See game/riderfinder.js.
  //
  // Browser-only twice over: the ring is a CSS conic gradient on a DOM node, and what is being
  // asserted is that it does *not* move — which is a claim about a value the node is holding, not
  // about anything the fare system knows. The rest of a VIP's surfaces have never spoken the
  // urgency scale (the crystal, its disc, the drop-off ring); this chip was the one that still
  // reported how long you had, and not knowing is the whole of what makes a purple diamond a
  // gamble rather than a sum.
  //
  // The fare is promoted to a VIP in place rather than waited for: `VIP_COOLDOWN` alone is 55
  // seconds of a software-rendered sim, and the chip reads `fare.vip` every frame, so a rider who
  // becomes one is exactly the state under test.
  //
  // Polled for a rider rather than run against the board as it stands: by this point the taxi has
  // been dispatched at whoever was waiting and the loop is somewhere between a pickup and the next
  // spawn. Promoting the rider and reading the chip happen a frame apart, so a rider collected in
  // between simply costs an attempt.
  if (narrow) {
    let shown = null;
    for (let attempt = 0; attempt < 24 && shown === null; attempt++) {
      const promoted = JSON.parse(await evaluate(`(() => {
        const fare = window.__taxi.fares.state.fares.find((f) => f.stage === 'waiting');
        if (!fare || !${CHIP}) return JSON.stringify({ none: true });
        // A fifth of the clock left: an ordinary rider's ring would be a fifth of a turn and red.
        fare.vip = true;
        fare.timeLeft = fare.limit * 0.2;
        return JSON.stringify({ ok: true });
      })()`));
      if (promoted.none) { await sleep(500); continue; }
      // Two frames, so `riderfinder.update` has certainly run against the flag.
      await sleep(400);
      shown = JSON.parse(await evaluate(`(() => {
        const el = ${CHIP};
        if (!el) return JSON.stringify({ gone: true });
        return JSON.stringify({
          pct: el.style.getPropertyValue('--pct'),
          color: el.style.getPropertyValue('--ring-color'),
        });
      })()`));
      if (shown.gone) shown = null;
    }
    if (shown === null) {
      check('a VIP\'s chip shows no countdown', false, 'no rider stayed on the kerb long enough');
    } else {
      // Read as numbers rather than as a string: the ring colour arrives through
      // `THREE.Color.getStyle()`, which is a colour-space conversion and free to land a channel a
      // digit off. What is being asserted is "still purple, still full", not a spelling.
      const rgb = (shown.color.match(/\d+/g) ?? []).map(Number);
      const purple = rgb.length === 3
        && Math.abs(rgb[0] - 166) < 3 && Math.abs(rgb[1] - 77) < 3 && Math.abs(rgb[2] - 255) < 3;
      check('a VIP\'s chip shows no countdown',
        parseFloat(shown.pct) > 99.9 && purple,
        `ring ${shown.pct} ${shown.color}`);
    }
  }

  // --- An off-frame fare gets an edge arrow. See src/game/farepointers.js.
  //
  // The chips used to be how a rider off the side of the frame was found; now it is one arrow per
  // waiting fare — **or**, with a rider aboard, the drop-off's arrow and nothing else, because an
  // arrow is a "go here" and a kerbside rider is exactly what you may not go to while carrying one.
  // That exclusivity is most of what this check is worth: the failure it guards is silent, since
  // hiding too much and hiding too little both render as a perfectly plausible frame. The whole
  // thing lives in the DOM —
  // there is no headless surface for it at all. What is asserted is the bookkeeping rather than the
  // trigonometry (probe.mjs owns no part of this either): exactly as many arrows are up as there
  // are marks currently outside the band, they carry a colour, and each sits inside the frame it is
  // supposed to be clamped to.
  //
  // Polled, because whether a fare is off-frame at any given instant is a fact about where the taxi
  // has driven. Every sample compares expected against actual, so a mismatch fails on the spot; the
  // loop is only there to reach a sample where the expected count is above zero, and the highest
  // one reached is printed so a vacuous pass is legible.
  {
    const EDGE = 36;   // EDGE_MARGIN in game/farepointers.js
    const sample = () => evaluate(`(() => {
      const t = window.__taxi;
      const w = t.viewport.width(), h = t.viewport.height();
      // One seat, one arrow. With someone aboard the drop-off is the only mark that may raise one;
      // with the seat free it is every rider on the kerb. Mirrored from farepointers.js rather than
      // read off it, so the two have to agree rather than agreeing by construction.
      const carried = t.fares.state.fares.find((f) => f.stage === 'riding');
      const marks = carried
        ? [carried]
        : t.fares.state.fares.filter((f) => f.stage === 'waiting');
      // A waiting rider's pin is up only while the rider is off the frame itself (RIDER_SEEN_INSET
      // = 16 in farepointers.js); the drop-off's arrow keeps the edge band.
      const SEEN = carried ? ${EDGE} : 16;
      let off = 0;
      for (const f of marks) {
        const c = t.cornerFor(f.target.i, f.target.j);
        const p = t.projectToScreen(c.x, 0.1, c.z);
        if (p.x < SEEN || p.x > w - SEEN || p.y < SEEN || p.y > h - SEEN) off++;
      }
      const kerbOffFrame = carried ? t.fares.state.fares.filter((f) => {
        if (f.stage !== 'waiting') return false;
        const c = t.cornerFor(f.target.i, f.target.j);
        const p = t.projectToScreen(c.x, 0.1, c.z);
        return p.x < ${EDGE} || p.x > w - ${EDGE} || p.y < ${EDGE} || p.y > h - ${EDGE};
      }).length : 0;
      // Note \`style.color\` reads back serialised — a '#3ecf5a' written by the module comes out of
      // the getter as 'rgb(62, 207, 90)', which is what \`coloured\` below matches against.
      const up = [...document.querySelectorAll('.fare-pointer')].filter((el) => !el.hidden);
      return JSON.stringify({
        off,
        up: up.length,
        // How many kerbside riders were off-frame and *correctly* went unpointed. Reported so a
        // pass says which case it actually exercised: "1 arrow for 1 mark" is true both when the
        // rule is working and when there was never a second rider to suppress.
        suppressed: kerbOffFrame,
        // \`\\\\(\` and not \`\\(\`: this regex is written inside a template literal, and a template
        // literal eats one level of backslash — \`\\(\` reaches the page as a bare \`(\`, which is an
        // unterminated group. It threw a SyntaxError on every run, which \`evaluate\` returns as
        // undefined, so this check and **every check after it** died on \`JSON.parse(undefined)\`
        // — with the suite's own summary the only sign that a third of it never ran.
        coloured: up.every((el) => /^rgba?\\(/.test(el.style.color || '')),
        inFrame: up.every((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= -1 && r.top >= -1 && r.right <= w + 1 && r.bottom <= h + 1;
        }),
      });
    })()`);

    let worst = null;
    let best = 0;
    let sawSuppression = 0;
    for (let attempt = 0; attempt < 20 && worst === null; attempt++) {
      const seen = JSON.parse(await sample());
      if (seen.off !== seen.up || !seen.coloured || !seen.inFrame) worst = seen;
      else {
        best = Math.max(best, seen.off);
        sawSuppression = Math.max(sawSuppression, seen.suppressed);
      }
      // Keep sampling past the first match if the exclusive case has not come up yet: a board with
      // one fare on it proves nothing about the rule, and it is the common early state.
      if (best > 0 && sawSuppression > 0) break;
      await sleep(250);
    }
    check('an off-frame fare gets an edge arrow', worst === null,
      worst ? `${worst.up} arrow(s) up for ${worst.off} off-frame mark(s)`
        + `${worst.coloured ? '' : ', uncoloured'}${worst.inFrame ? '' : ', outside the frame'}`
        : best > 0
          ? `${best} arrow(s) matched the marks off the frame`
            + (sawSuppression > 0
              ? `, with ${sawSuppression} kerbside rider(s) correctly unpointed while carrying`
              : ', but never with a rider aboard and another off-frame')
          : 'every mark stayed in frame — nothing to point at');
  }

  // --- ...and a tap on that arrow rides the camera to the mark it points at.
  //
  // The whole affordance is DOM over canvas, so this is the only place it can be asserted at all —
  // and it is asserted with a **real touch** rather than a synthesised click, for the reason the
  // initials check is (see the caret trap in `CLAUDE.md`): a `dispatchEvent(new MouseEvent)` runs
  // the handler whatever the hit-testing says, so it passes just as happily against an arrow that
  // is `pointer-events: none`, one buried under the HUD, or one whose 35px art is too small for a
  // thumb. Every one of those is the bug. `Input.dispatchTouchEvent` at the arrow's own rect is the
  // only version of this check that tests what a finger does.
  //
  // The off-frame mark is **made** rather than waited for. Whether anything is outside the band at
  // a given instant is a fact about where the taxi has driven, and the check above is allowed to
  // pass vacuously on it because it is asserting bookkeeping across whatever the board happens to
  // be doing. This one has to press something, so a run where every mark stayed in frame is not a
  // weaker sample, it is no sample — and it reported as a failure. Parking the camera at the far
  // end of the map from a mark guarantees one arrow, and makes the arithmetic strict: from there
  // the camera has ~90 units to travel, so "it landed on the mark" cannot be satisfied by standing
  // still.
  {
    // The tutorial goes first. While it is framing the city it owns the camera, and this parks the
    // camera somewhere deliberate — two claims on the same thing, and the one that loses is this.
    await evaluate(`(() => {
      const t = window.__taxi.tutorial;
      for (let i = 0; i < 8 && t && t.holdsCamera(); i++) t.dismiss();
    })()`);

    // Then a real swipe, and it is not decoration: on a narrow viewport the opening follow-cam is
    // still trailing the taxi, and it would tow the framing back off the corner parked below —
    // putting the mark back in frame, and leaving no arrow to press. A swipe is how the camera
    // becomes the player's, which is also the only way a player reaches this state. The origin is
    // picked off the route band, because a press on the band is a grab rather than a pan.
    const swipeAt = JSON.parse(await evaluate(`(() => {
      const spots = [[200, 420], [80, 700], [320, 200], [60, 180], [330, 770], [200, 640]];
      for (const [x, y] of spots) if (!window.__taxi.pathDrag.hitTest(x, y)) return JSON.stringify({ x, y });
      return JSON.stringify({ x: 200, y: 420 });
    })()`));
    await dragFrom(swipeAt.x, swipeAt.y, 60, 40);

    // Park at the opposite end of the map from the first mark on the board. `update()` after the
    // write is not optional — `state.target` is only where the camera *wants* to be, and nothing in
    // the frame loop copies it onto the camera for an idle pan, so a written target with no repaint
    // leaves the projection the arrows aim through pointing exactly where it was.
    const setup = JSON.parse(await evaluate(`(() => {
      const t = window.__taxi;
      const carried = t.fares.state.fares.find((f) => f.stage === 'riding');
      // Mirrors the exclusivity rule rather than reading the module's slots: with someone aboard
      // the drop-off is the only mark that may raise an arrow, with the seat free it is the kerb.
      const board = carried ? [carried] : t.fares.state.fares.filter((f) => f.stage === 'waiting');
      if (!board.length) return JSON.stringify({ empty: true });
      const marks = board.map((f) => t.cornerFor(f.target.i, f.target.j));
      const cam = t.camera;
      cam.cancelGlide();
      // HALF_SPAN is 50 by 60 and every kerb corner sits at least 4.5 inside it, so the far corner
      // is ~90 units off on at least one axis against a 52-unit frustum height.
      cam.state.target.set(marks[0].x > 0 ? -45 : 45, 0, marks[0].z > 0 ? -55 : 55);
      cam.update(innerWidth / innerHeight);
      return JSON.stringify({ marks, from: cam.state.target.toArray() });
    })()`));

    // Everything the press needs and everything it is judged against, in one read: the board is
    // live, so a rect read in one round trip and candidates read in the next describe two moments.
    const arrowState = () => evaluate(`(() => {
      const t = window.__taxi;
      const el = [...document.querySelectorAll('.fare-pointer')].find((e) => !e.hidden) ?? null;
      const r = el ? el.getBoundingClientRect() : null;
      const d = t.fares.directed();
      return JSON.stringify({
        // Its centre in CSS pixels, which is where a thumb would go.
        at: r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null,
        // The gate, read as a *computed* value rather than as the class that should produce it —
        // the class can be present and lose on specificity, and the stylesheet is half of this
        // feature. 'none' here and the touch below is landing on the canvas instead.
        reachable: el ? getComputedStyle(el).pointerEvents : null,
        canTap: document.getElementById('fare-pointers').classList.contains('can-tap'),
        target: t.camera.state.target.toArray(),
        directed: d ? [d.target.i, d.target.j] : null,
      });
    })()`);

    if (setup.empty) {
      check('a tap on an edge arrow rides the camera to that mark', false, 'the board was empty');
    } else {
      // A couple of frames for `farePointers.update` to see the parked camera and raise an arrow.
      let before = null;
      for (let attempt = 0; attempt < 12; attempt++) {
        await sleep(300);
        before = JSON.parse(await arrowState());
        if (before.at) break;
      }

      if (!before.at) {
        check('a tap on an edge arrow rides the camera to that mark', false,
          `no arrow came up with the camera parked at ${setup.from.map((n) => n.toFixed(0))}`
          + ` and ${setup.marks.length} mark(s) on the board`);
      } else {
        await client.send('Input.dispatchTouchEvent',
          { type: 'touchStart', touchPoints: [{ x: before.at.x, y: before.at.y, id: 7 }] });
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

        // Waited out by **watching the camera stop**, not by sleeping GLIDE_MAX_TIME. The glide is
        // stepped by the frame loop's `dt`, which `main.js` clamps to 0.05 — so its 0.75s of *sim*
        // time is 15 frames, and under the software renderer 15 frames is several seconds of
        // wallclock. A fixed 1.1s wait sampled the tween 93% of the way through its travel and read
        // as a camera that landed 3.2 units off its mark: a correct feature, failing.
        let after = JSON.parse(await arrowState());
        for (let settle = 0; settle < 60; settle++) {
          await sleep(250);
          const next = JSON.parse(await arrowState());
          const step = Math.hypot(next.target[0] - after.target[0], next.target[2] - after.target[2]);
          after = next;
          if (step < 0.02) break;
        }

        // Against every mark the board was offering, not just the one the park was measured from:
        // which pooled div ends up first in the DOM is slot order, and any of them is a legitimate
        // answer to the press.
        const landed = setup.marks.reduce((best, m) => Math.min(best,
          Math.hypot(m.x - after.target[0], m.z - after.target[2])), Infinity);
        const moved = Math.hypot(after.target[0] - before.target[0],
          after.target[2] - before.target[2]);
        check('a tap on an edge arrow rides the camera to that mark',
          before.canTap && before.reachable === 'auto' && moved > 1 && landed < 0.75,
          `pointer-events ${before.reachable}, can-tap ${before.canTap}, camera moved `
          + `${moved.toFixed(1)}u and settled ${landed.toFixed(2)}u from the nearest of `
          + `${setup.marks.length} mark(s)`);
        // Same read, separate claim: the pan is allowed, the dispatch is not. That is the rule the
        // arrows exist to keep (the chips answered "shall I take it" in the same tap and the board
        // was deliberately rebuilt without that), it is one line in main.js away from being broken,
        // and a taxi quietly re-aimed by a camera tap would read in play as the game picking fares
        // by itself.
        check('and does not dispatch the taxi at them',
          JSON.stringify(after.directed) === JSON.stringify(before.directed),
          `directed ${JSON.stringify(before.directed)} -> ${JSON.stringify(after.directed)}`);
      }
    }

    // The other half of the gate, and the half that costs something if it breaks: an arrow with
    // `pointer-events: auto` on a desktop is an invisible 51px hole in the map at each point around
    // the frame, eating clicks meant for the city. Checked off the host class rather than off an
    // arrow, because at this width the whole city is in frame and there is no arrow to read.
    await client.send('Emulation.setDeviceMetricsOverride',
      { width: 900, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const wideTap = await evaluate(
      "document.getElementById('fare-pointers').classList.contains('can-tap')");
    check('and the arrows are inert above NARROW_VIEWPORT', wideTap === false,
      `can-tap ${wideTap} at 900px`);
    // Back to the phone every check below this was written against.
    await client.send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(300);
  }

  // --- The courier box in the HUD, while a package is aboard. See src/game/cargochip.js.
  //
  // Here rather than in the node suite because the whole thing is browser-only: a WebGL context
  // inside a DOM node, carried in by a Web Animation. And driven through `__taxi.cargoChip` rather
  // than by couriering a real package, which would mean playing a fare, waiting out the spawn gap and
  // dragging the route band through a pad — several minutes of software-rendered sim for a chip whose
  // states are the thing being asserted. `setCarrying(true)` is the flightless half of what a
  // `'pickup'` does to it; `flyIn` is the other half, and is checked on its own below.
  //
  // The pixel count is the half that matters. The chip's framing is *computed* — the frustum is
  // derived from the box's own dimensions at the camera's elevation — so the failure mode is not a
  // missing element, it is a correct element with the box framed off the side of it, which reads in
  // a screenshot as an empty disc and reads in the DOM as a pass. Everything is done inside one
  // `evaluate` with no await in the middle: the renderer does not preserve its drawing buffer, so
  // the readback has to happen in the same task as the draw.
  const chipState = (expr = 'null') => evaluate(`(() => {
    const chip = window.__taxi.cargoChip;
    if (!chip) return JSON.stringify({ missing: true });
    ${expr};
    const el = document.getElementById('cargo-chip');
    // The newest disc: one on its way out is before it in the row.
    const src = el.querySelector('.load-disc:last-child canvas') ?? document.createElement('canvas');
    if (src.width === 300) return JSON.stringify({ on: el.classList.contains('is-on'), hidden: el.getAttribute('aria-hidden'), drawn: 0, edge: 0 });
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let drawn = 0;
    let edge = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] <= 200) continue;
      drawn += 1;
      // On the outermost ring of the canvas, which is what a load too big for the frustum reaches.
      const px = (i - 3) / 4;
      const x = px % c.width;
      const y = (px - x) / c.width;
      if (x === 0 || y === 0 || x === c.width - 1 || y === c.height - 1) edge += 1;
    }
    return JSON.stringify({
      on: el.classList.contains('is-on'),
      hidden: el.getAttribute('aria-hidden'),
      drawn: drawn / (data.length / 4),
      edge,
    });
  })()`);

  const chipDown = JSON.parse(await chipState());
  check('the cargo chip starts down', chipDown.on === false && chipDown.hidden === 'true',
    chipDown.missing ? 'no courier layer on this page' : `aria-hidden ${chipDown.hidden}`);

  // They hop up into the disc as a rider does (0.45 s), so each is read once it is in.
  await evaluate('window.__taxi.cargoChip?.setCarrying(true)');
  await sleep(900);
  const chipUp = JSON.parse(await chipState('chip.render()'));
  // The canvas is the disc's own with room over and beside it (70 by 102), and a box is about a third of
  // that, so 0.2 is a floor with room under it rather than a reading to keep in step. What it rules out is the two ways
  // this can be wrong and still look fine from the DOM: nothing drawn at all, and a box framed
  // outside the canvas.
  check('a package aboard raises the cargo chip',
    chipUp.on === true && chipUp.hidden === 'false' && chipUp.drawn > 0.2,
    `${(chipUp.drawn * 100).toFixed(0)}% of the canvas drawn`);

  // **The other load, in the same frame.** A courier job carries a box or a food order
  // (game/parcels.js) and the chip frames *one* frustum for both — which is the whole reason
  // geometry/food.js is built into the box's envelope. `probe.mjs` asserts the two meshes against
  // each other; what only a page can say is whether the thing that survives that arithmetic actually
  // fits, so this counts opaque pixels on the **outermost ring** of the canvas. A load that overflows
  // the frustum is a load with its straw or its bun cut off square by an edge, which is a correct
  // element drawing a wrong picture and passes every DOM check there is.
  await evaluate("window.__taxi.cargoChip?.setCarrying(true, 'food', 5)");
  await sleep(900);
  const chipFood = JSON.parse(await chipState('chip.render()'));
  const five = await evaluate("document.querySelectorAll('#cargo-chip .load-disc').length");
  check('five orders stand in five discs, and the box is gone', five === 5, `${five} discs`);
  //
  // The floor is lower than the box's for a reason that is not a fault: coverage is opaque *pixels*,
  // and a burger with a cup standing behind it is a sparse silhouette with sky through the middle of
  // it where the box is a solid square. Measured, the two frame to almost the same height — 0.97
  // against 1.02. What this number is
  // for is the two failures that look fine from the DOM: nothing drawn at all, and a load framed off
  // the side of the canvas.
  check('and a food order is framed by the same chip, whole',
    chipFood.on === true && chipFood.drawn > 0.12 && chipFood.edge === 0 && chipUp.edge === 0,
    `${(chipFood.drawn * 100).toFixed(0)}% drawn, ${chipFood.edge} px on the rim `
    + `(the box: ${(chipUp.drawn * 100).toFixed(0)}%, ${chipUp.edge})`);
  // Back to the box, so the checks below read the load every other run of this suite read.
  await evaluate("window.__taxi.cargoChip?.setCarrying(false)");
  await evaluate("window.__taxi.cargoChip?.setCarrying(true, 'parcel')");
  await sleep(900);

  // ...and it is riding along rather than sitting there as a picture. The chip turns a full circle
  // every 20s and bobs half a pixel, both driven from `render` off wall time — so the way this fails
  // is not an exception, it is a chip that draws once and never changes again, which is precisely
  // what a *correct* static icon looks like from the DOM and from any single screenshot.
  //
  // Two draws a second apart, differenced **per pixel**. Not by coverage and not by mean brightness:
  // the box's footprint is square by design, so a turn barely moves the silhouette, and the two
  // visible faces swing through the sun in opposite directions, so a mean over the whole box nets
  // most of it out — 18° of turn moves the mean by 2 of 255 and moves individual pixels by ten times
  // that. The first sample is stashed on the page rather than returned: the renderer does not
  // preserve its drawing buffer, so each grab has to happen in the same task as its own draw.
  const chipGrab = (stash) => evaluate(`(() => {
    const chip = window.__taxi.cargoChip;
    if (!chip) return JSON.stringify({ missing: true });
    const src = document.querySelector('#cargo-chip .load-disc:last-child canvas');
    chip.render();
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    if (${stash}) { window.__chipFrame = px; return JSON.stringify({ ok: true }); }
    const was = window.__chipFrame;
    delete window.__chipFrame;
    let diff = 0;
    for (let i = 0; i < px.length; i += 4) {
      diff += Math.abs(px[i] - was[i]) + Math.abs(px[i + 1] - was[i + 1])
        + Math.abs(px[i + 2] - was[i + 2]);
    }
    return JSON.stringify({ diff: diff / (px.length / 4 * 3) });
  })()`);

  await chipGrab(true);
  await sleep(1000);
  const chipMoved = JSON.parse(await chipGrab(false));
  // Measured on the bare box: 18.4 of 255 for a second of the real thing, 2.3 with the turn stopped and
  // only the bob left running. The disc's canvas is two thirds empty, so the floor is 4.
  check('and it turns while it rides', chipMoved.diff > 4,
    chipMoved.missing ? 'no courier layer on this page'
      : `${chipMoved.diff.toFixed(1)} of 255 mean pixel change over 1s`);

  // --- Tapping a package: a detour with a rider aboard, a dispatch with the seat empty. See
  // src/game/parcels.js.
  //
  // Here rather than in the node suite because the half that can go wrong here is the **picker**:
  // a hit box that was never added to the target list, a `pickable` kind main.js doesn't switch on,
  // or a `parcelFor` walk that stops one node short all fail by doing precisely nothing, which is
  // also what a tap on the road does. The routing itself is `findRouteVia`, which `tools/probe.mjs`
  // covers far better than a software-rendered page can.
  //
  // The board is loaded by hand rather than played into: a package spawns on a drawn 18–45s gap and
  // only after the first delivery, which is minutes of sim under llvmpipe for a marker whose two
  // states are the thing being asserted. `delivered: 9` is passed to this one call only — the frame
  // loop goes on ticking it with the run's real count, which never removes a package already on the
  // board.
  const parcelTap = async () => {
    const setup = JSON.parse(await evaluate(`JSON.stringify((() => {
      const t = window.__taxi;
      if (!t.parcels) return { missing: true };
      t.parcels.state.nextSpawnAt = -Infinity;
      t.parcels.update(1 / 60, t.traffic.taxi,
        { fareSpots: t.fares.occupiedSpots(), delivered: 9 });
      const box = t.parcels.state.parcels[0];
      if (!box) return { missing: true };
      // Give the tap a route to act on. Whether the run happens to have a rider aboard right now
      // decides which branch this reads — a detour around a fare's route, or a dispatch that
      // replaces it — so the seat is recorded rather than assumed.
      const job = t.fares.carrying() ?? t.fares.waiting();
      if (job) t.routeTo(job.target);
      return {
        carried: Boolean(t.fares.carrying()),
        target: t.traffic.taxi.pendingTarget,
        box: { i: box.target.i, j: box.target.j },
        legs: t.traffic.taxi.route.length,
        acked: box.ackAt !== null,
      };
    })())`));
    if (setup.missing) return { missing: true };

    await clickAt(JSON.parse(await evaluate('JSON.stringify(window.__taxi.parcelScreenPosition())')));

    const after = JSON.parse(await evaluate(`JSON.stringify((() => {
      const t = window.__taxi, box = t.parcels.state.parcels[0];
      return {
        // Collected counts as gone: a pickup moves the box aboard, resets its ack for the drop-off
        // corner, and retires a dispatch's route — nothing below is assertable against it.
        gone: !box || box.stage !== 'waiting',
        acked: Boolean(box) && box.ackAt !== null,
        amp: box?.ackAmp ?? 0,
        target: t.traffic.taxi.pendingTarget,
        legs: t.traffic.taxi.route.length,
        band: t.routeLine.color().getHexString(),
        parcelHue: t.parcels.colorOf().getHexString(),
      };
    })())`));
    return { before: setup, after };
  };

  const tapped = await parcelTap();
  if (tapped.missing) {
    check('tapping a package is answered', false, 'no package to tap');
  } else if (tapped.after.gone) {
    // The taxi drove through the pad in the second the tap took. Nothing is wrong; there is just
    // nothing left to assert against, and a check that failed on it would be flaky by construction.
    check('tapping a package is answered', true, 'collected before the tap landed — skipped');
  } else {
    check('tapping a package is answered on its corner',
      tapped.before.acked === false && tapped.after.acked === true,
      `ack ${tapped.before.acked} -> ${tapped.after.acked}`);
    check('and the answer is taken, not a refusal',
      tapped.after.amp > 0, `amplitude ${tapped.after.amp}`);
    if (tapped.before.carried) {
      // The seat is a commitment: whatever the tap did to the route, the place the taxi is being
      // driven to is the one it was already being driven to.
      check('with a rider aboard, tapping a package never re-aims the taxi at it',
        tapped.after.target !== null
        && tapped.after.target.i === tapped.before.target.i
        && tapped.after.target.j === tapped.before.target.j,
        `${JSON.stringify(tapped.before.target)} -> ${JSON.stringify(tapped.after.target)}`
        + `, ${tapped.before.legs} -> ${tapped.after.legs} legs`);
    } else {
      // No rider, no committed clock: the tap is a dispatch, and the box's own junction is now the
      // destination — even when the taxi was mid-drive at a waiting rider.
      check('with the seat empty, tapping a package re-aims the taxi at it',
        tapped.after.target !== null
        && tapped.after.target.i === tapped.before.box.i
        && tapped.after.target.j === tapped.before.box.j,
        `${JSON.stringify(tapped.before.target)} -> ${JSON.stringify(tapped.after.target)}`);
      // The band on a dispatch wears the courier cyan — a package has no clock, so no urgency hue.
      // Read back through routeLine.color() after the frame loop has repainted it.
      check('and the band repaints in the courier cyan',
        tapped.after.band === tapped.after.parcelHue,
        `band #${tapped.after.band}, courier #${tapped.after.parcelHue}`);
    }
  }

  const chipAfter = JSON.parse(await chipState('chip.setCarrying(false)'));
  check('delivering it puts the chip back down',
    chipAfter.on === false && chipAfter.hidden === 'true');

  // --- ...and the arrival that puts it up. See `flyIn` in src/game/cargochip.js.
  //
  // The second half of a pickup: the world box has lifted off its pad and is fading out somewhere
  // across the city, and the chip grows and fades in with a short slide **from that direction**. Three
  // things are assertable from outside and each rules out a way this reads as a pop rather than an
  // arrival: it starts *away* from its slot (an identity transform is a chip appearing in the corner
  // with the box vanishing across town), it starts *small* and *transparent*, and it ends square in
  // its slot at full size.
  //
  // Driven with a hand-made hand-off rather than a real one, for the reason the states above are: a
  // courier job is minutes of software-rendered sim away. The numbers are a plausible one — a box a
  // few hundred pixels up and left of the chip's bottom-right corner, out in the city.
  const flightStart = JSON.parse(await evaluate(`(() => {
    const chip = window.__taxi.cargoChip;
    if (!chip) return JSON.stringify({ missing: true });
    chip.setCarrying(false);
    chip.flyIn({ x: 120, y: 380, yaw: 0.8 });
    const row = document.getElementById('cargo-chip');
    const el = row.querySelector('.load-disc:last-child');
    const s = getComputedStyle(el);
    const m = new DOMMatrix(s.transform);
    return JSON.stringify({
      on: row.classList.contains('is-on'),
      flying: el.classList.contains('is-flying'),
      // How far the chip is from its resting place, how big it is, and how visible, on frame one.
      offset: Math.hypot(m.e, m.f),
      scale: m.a,
      opacity: Number(s.opacity),
      // ...and that the slide points the right way: the box is up and to the left of the corner,
      // so the chip must start up and to the left of its slot. A sign error here is a chip sliding
      // in from the opposite quadrant, which is the one way the direction can be wrong and still move.
      up: m.f < 0,
      left: m.e < 0,
      animations: el.getAnimations().length,
    });
  })()`));
  check('a pickup brings the chip in from the direction the box left in',
    flightStart.missing !== true
    && flightStart.on === true && flightStart.flying === true
    && flightStart.offset > 40 && flightStart.scale < 0.9 && flightStart.opacity < 0.5
    && flightStart.up === true && flightStart.left === true
    && flightStart.animations > 0,
    flightStart.missing ? 'no courier layer on this page'
      : `starts ${flightStart.offset.toFixed(0)}px out at ${flightStart.scale.toFixed(2)}x, `
        + `opacity ${flightStart.opacity.toFixed(2)}, ${flightStart.animations} animation(s)`);

  // ...and lands. Waited out rather than awaited on `animation.finished`, which needs a promise this
  // `evaluate` does not resolve. 460ms of slide, generously over-waited: a check that raced the
  // animation would be flaky in the one direction that matters, reporting a landing that never came.
  await sleep(1200);
  const flightEnd = JSON.parse(await evaluate(`(() => {
    const el = document.querySelector('#cargo-chip .load-disc:last-child');
    const s = getComputedStyle(el);
    const m = new DOMMatrix(s.transform);
    return JSON.stringify({
      flying: el.getAnimations().length > 0,
      offset: Math.hypot(m.e, m.f),
      scale: m.a,
      opacity: Number(s.opacity),
      hidden: el.parentElement.getAttribute('aria-hidden'),
    });
  })()`));
  check('and settles it square in its slot',
    flightEnd.offset < 0.5 && Math.abs(flightEnd.scale - 1) < 0.01
    && flightEnd.opacity > 0.99
    && flightEnd.flying === false && flightEnd.hidden === 'false',
    `${flightEnd.offset.toFixed(1)}px out at ${flightEnd.scale.toFixed(2)}x, `
    + `opacity ${flightEnd.opacity.toFixed(2)}, still flying ${flightEnd.flying}`);

  await evaluate('window.__taxi.cargoChip?.setCarrying(false)');

  // --- The "back to the taxi" chip, once the player's own car is off-frame. See
  // src/game/taxifinder.js.
  //
  // Browser-only in the same three ways at once: the edge test runs off a projection through the
  // live camera, the chip is a WebGL context in a DOM node, and the tap has to reach main.js. The
  // node suite covers the boundary arithmetic and the camera curve; this covers the wiring between
  // them, which is the part that fails silently — a chip that never comes up looks exactly like a
  // taxi that is never off screen.
  //
  // The tutorial is dismissed first rather than waited out. While it is framing the city it owns
  // the camera, and this parks the camera somewhere deliberate — two claims on the same thing, and
  // the one that loses is this test.
  await evaluate(`(() => {
    const t = window.__taxi.tutorial;
    for (let i = 0; i < 8 && t && t.holdsCamera(); i++) t.dismiss();
  })()`);

  // A real swipe first, and it is not decoration: on a narrow viewport the opening follow-cam is
  // still trailing the taxi, and it would tow the framing straight back onto the car this test is
  // about to lose. The swipe is how the camera becomes the player's — which is also the only way a
  // player ever ends up in this state.
  //
  // The origin is picked again rather than reusing `panStart` from the pan checks above: a press on
  // the route band is a grab rather than a pan (deliberately — see the band checks), the taxi has
  // driven half the city since that point was chosen, and a swipe that silently became a band drag
  // leaves the follow-cam holding the camera and this whole block failing several steps later.
  const swipeFrom = JSON.parse(await evaluate(`(() => {
    const spots = [[200, 420], [80, 700], [320, 200], [60, 180], [330, 770], [200, 640]];
    for (const [x, y] of spots) if (!window.__taxi.pathDrag.hitTest(x, y)) return JSON.stringify({x, y});
    return JSON.stringify({x: 200, y: 420});
  })()`));
  await dragFrom(swipeFrom.x, swipeFrom.y, 120, 80);

  // Then 250 units clear of the taxi, which puts it off the frame on any viewport this could run
  // at — the frustum is 52 world units tall and the widest this page gets is a couple of hundred
  // across. Written onto the camera target rather than swiped the whole way, because how far a
  // finger can drag is not what is being asserted.
  //
  // `update()` after the write, and it is not optional: `state.target` is where the camera *wants*
  // to be, and only `apply()` copies that onto the camera itself. Nothing in the frame loop does it
  // for an idle camera — the pan branch is a no-op when there is no pan — so a written target with
  // no repaint leaves the projection this chip reads pointing exactly where it was, and the car
  // sitting in the middle of the frame while `state.target` says otherwise.
  await evaluate(`(() => {
    const cam = window.__taxi.camera, taxi = window.__taxi.traffic.taxi;
    cam.cancelGlide();
    cam.state.target.set(taxi.x + 250, 0, taxi.z + 250);
    cam.update(innerWidth / innerHeight);
  })()`);

  // Polled: the chip waits out a short dwell before it appears (SHOW_DELAY), and this page renders
  // in software at ~10fps with a clamped dt, so sim time runs at a fraction of wall clock.
  let finderUp = false;
  for (let attempt = 0; attempt < 20 && !finderUp; attempt++) {
    await sleep(250);
    finderUp = await evaluate('window.__taxi.taxiFinder.isUp()');
  }
  // Drawn as well as up. The framing is *computed* from the car's own dimensions, so the failure
  // mode is a live chip with the taxi framed off the side of it — which reads as an empty disc on
  // screen and as a pass from the DOM. Same one-task readback as the cargo chip above: the
  // renderer does not preserve its drawing buffer.
  const finder = JSON.parse(await evaluate(`(() => {
    window.__taxi.taxiFinder.render();
    const el = document.getElementById('taxi-finder');
    const src = el.querySelector('canvas');
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 200) drawn += 1;
    return JSON.stringify({ on: el.classList.contains('is-on'),
      hidden: el.getAttribute('aria-hidden'), drawn: drawn / (data.length / 4) });
  })()`));
  // A chip that never appears has half a dozen reasons it might not have, all of them off-screen
  // state — an unfinished tutorial still holding the camera, a run that ended during the sleeps
  // above, a camera that was towed back onto the car. An intermittent "it never appeared" with
  // none of that attached is unactionable, so the failure carries it.
  const finderWhy = finderUp ? '' : ` — ${await evaluate(`JSON.stringify({
    over: window.__taxi.fares.state.gameOver,
    gliding: window.__taxi.camera.isGliding(),
    holds: Boolean(window.__taxi.tutorial && window.__taxi.tutorial.holdsCamera()),
    car: window.__taxi.taxiScreenPosition(),
    frame: [innerWidth, innerHeight],
  })`)}`;
  check('the taxi chip comes up once the car is off screen',
    finderUp && finder.on === true && finder.hidden === 'false' && finder.drawn > 0.15,
    finderUp ? `${(finder.drawn * 100).toFixed(0)}% of the canvas drawn`
      : `the chip never appeared${finderWhy}`);

  // The taxi's flourish, summed across the car rather than maxed. `setTaxiHighlight` lifts the
  // emissive of five parts together (shell, roof sign, both steered wheels, the deck box), and the
  // sign and the lamps already sit at a constant 1 — so the *brightest* part of this car is 1 with
  // or without a flash, and only the total moves. Read at rest first: what is asserted below is the
  // rise, not an absolute.
  const taxiLift = () => evaluate(`(() => {
    let sum = 0;
    window.__taxi.traffic.taxiGroup.traverse((n) => {
      if (n.material && n.material.emissive) sum += n.material.emissive.r;
    });
    return sum;
  })()`);
  const restLift = await taxiLift();

  // The tap rides the camera back rather than cutting to the car — the same distinction the rider
  // peek is checked on, and invisible for the same reason: a pan and a cut are identical once they
  // have landed. Synchronously after the click: a glide is queued and the camera has not moved.
  const backTap = JSON.parse(await evaluate(`(() => {
    const cam = window.__taxi.camera;
    const before = cam.state.target.toArray();
    document.getElementById('taxi-finder').click();
    return JSON.stringify({ gliding: cam.isGliding(), before, after: cam.state.target.toArray() });
  })()`));
  const backParked = backTap.before.every((v, i) => v === backTap.after[i]);
  check('tapping the taxi chip rides back instead of cutting', backTap.gliding && backParked,
    !backTap.gliding ? 'no ride started'
      : backParked ? 'ride queued, camera still parked' : 'the camera cut straight to the taxi');

  // ...and it arrives, on a car that has been driving the whole way — and the car flashes as it
  // lands. Both are watched by the one loop, because the flash *starts* on the frame the ride
  // retires: a poll that stopped at `!gliding` would exit one tick before the thing it is looking
  // for. It runs on at 120ms until the lift has been seen, which is well inside the flourish's
  // 0.29s of sim time (this page renders in software, so sim time runs slower than the clock).
  let backGap = null;
  let peakLift = restLift;
  for (let attempt = 0; attempt < 60; attempt++) {
    await sleep(120);
    const s = JSON.parse(await evaluate(`(() => {
      const t = window.__taxi.camera.state.target, taxi = window.__taxi.traffic.taxi;
      let lift = 0;
      window.__taxi.traffic.taxiGroup.traverse((n) => {
        if (n.material && n.material.emissive) lift += n.material.emissive.r;
      });
      return JSON.stringify({ gliding: window.__taxi.camera.isGliding(), lift,
        gap: Math.hypot(t.x - taxi.x, t.z - taxi.z) });
    })()`));
    peakLift = Math.max(peakLift, s.lift);
    if (!s.gliding) {
      if (backGap === null) backGap = s.gap;
      if (peakLift > restLift + 0.05) break;
    }
  }
  // A few units of slack for the frames between the landing and the poll that reads it: the car is
  // still driving, and on a wide viewport nothing follows it once the ride has handed over.
  check('the ride back lands on the taxi', backGap !== null && backGap < 12,
    backGap === null ? 'never settled' : `${backGap.toFixed(1)} units off the car`);
  // The flourish that says *this car, here* — the same one a courier box landing fires. Measured as
  // a rise over rest rather than against a number: five parts take `HIGHLIGHT * popHighlight(t)`
  // together, so a peak-height flash is 5 × 0.32 × 0.944 = 1.51 and any tick inside the envelope is
  // some fraction of that. Anything clearly over the noise floor means it fired.
  check('and the taxi flashes when it lands', peakLift > restLift + 0.2,
    `emissive across the car ${restLift.toFixed(2)} → ${peakLift.toFixed(2)}`);
  check('and the chip takes itself down again',
    (await evaluate('window.__taxi.taxiFinder.isUp()')) === false);

  // --- The "Add to Home Screen" nudge shows on iOS and nowhere else.
  //
  // This is here rather than in the node suite because the whole feature is a user-agent test, and
  // it is here rather than left to a phone because it is the kind of check that rots silently: the
  // card is invisible on every machine the game is developed on, so a broken condition would ship
  // and only ever be noticed as "it never prompts" (or, worse, as a desktop player being told to
  // tap a share sheet that isn't there).
  //
  // The counter in localStorage is the signal, not just the card: `createHomeScreenTip` writes it
  // only on a load it has decided to show on, so an absent key means the module bowed out — where
  // an absent card could equally be one that has already timed out.
  // Nothing is remembered between loads any more — the screen shows until the game is *installed* —
  // so the absence of the overlay is the whole signal, and it is a sound one here: this page was
  // never tapped on `#home-tip`, and the screen has no timeout of its own, so one that had appeared
  // would still be up.
  const tipSheet = "Boolean(document.querySelector('#home-tip .home-tip-sheet'))";
  check('no Home Screen screen off iOS', (await evaluate(tipSheet)) === false);

  // A second page, this one pretending to be an iPhone. Emulation has to be in place before the
  // navigation, so it can't be done to the page above.
  {
    const ios = await fetchJson(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT');
    const iosClient = connect(ios.webSocketDebuggerUrl);
    await iosClient.ready;
    await iosClient.send('Runtime.enable');
    await iosClient.send('Page.enable');
    await iosClient.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
    });
    await iosClient.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
        + '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
    });
    await iosClient.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await iosClient.send('Page.navigate', { url: `${baseUrl}?title=off` });

    const iosEval = async (expression) => {
      const { result } = await iosClient.send('Runtime.evaluate', {
        expression, returnByValue: true,
      });
      return result.value;
    };

    // The screen is on a timer from load, and this page renders in software — poll rather than
    // sleeping a guessed amount.
    let shown = false;
    const tipDeadline = Date.now() + 20000;
    while (Date.now() < tipDeadline) {
      if (await iosEval(tipSheet)) { shown = true; break; }
      await sleep(300);
    }
    check('Home Screen screen shows on iOS', shown);

    if (shown) {
      // The route to the share sheet, in order. Current iOS collapses Share behind the ⋯ menu, so
      // the list opens there — a two-step list starting at Share would name a first tap that is not
      // on the player's screen, and it would render perfectly while doing it, so only reading the
      // labels back catches it.
      const steps = JSON.parse(await iosEval(
        "JSON.stringify([...document.querySelectorAll('#home-tip .step-name')].map(s => s.textContent.trim()))",
      ));
      check('the steps name the route in order',
        JSON.stringify(steps) === JSON.stringify(['More', 'Share', 'Add to Home Screen']),
        steps.join(' → '));

      // The run is parked behind it: no fare may spawn while the screen is waiting to be tapped,
      // or its 60-second clock is draining under the black.
      check('the run is held while it is up',
        (await iosEval('window.__taxi.fares.waitingAll().length')) === 0
        && (await iosEval('window.__taxi.fares.carrying() === null')));

      // Tapping anywhere puts it away...
      await iosEval("document.getElementById('home-tip')"
        + ".dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
      await sleep(600);
      check('tapping dismisses it', await iosEval("document.getElementById('home-tip').hidden"));

      // ...and the run starts, which means the hold was released rather than just hidden.
      //
      // What comes off that hold first is the **opening vignette**, not the fare board: `isBlocked`
      // chains the three openers, so the board is not seeded until the taxi is out of its garage,
      // which is a minute of wallclock under a software renderer. The vignette leaving `wait` is
      // the same evidence a spawn used to be and it arrives immediately — with the spawn still
      // accepted, for a seed that happens to host no depot at all.
      let started = false;
      const startDeadline = Date.now() + 20000;
      while (Date.now() < startDeadline) {
        const phase = await iosEval(
          'window.__taxi.opening() ? window.__taxi.opening().phase() : "none"');
        if ((phase !== 'wait' && phase !== 'none')
          || await iosEval('window.__taxi.fares.waitingAll().length > 0')) {
          started = true;
          break;
        }
        await sleep(400);
      }
      check('the run starts once it is dismissed', started);

      // It comes back on the next load: nothing is remembered, because the thing it asks for is the
      // thing that switches it off. Dismissing it must not have persisted anything.
      await iosClient.send('Page.reload');
      let returned = false;
      const againDeadline = Date.now() + 20000;
      while (Date.now() < againDeadline) {
        if (await iosEval(tipSheet)) { returned = true; break; }
        await sleep(300);
      }
      check('it returns on the next load', returned);
    }

    iosClient.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${ios.id}`).catch(() => {});
  }

  // --- The high-score table survives a real page load.
  //
  // `tools/scores.mjs` covers the ranking and every way storage can misbehave, but it does that
  // against a fake store — so the one thing it cannot prove is that the real `localStorage` round
  // trip works in a browser. That is the whole feature: a score written on one load has to be
  // there on the next. Done over `__taxi.scores` rather than by playing a run to its end, which
  // would take a minute of wall clock to assert a persistence property that has nothing to do
  // with how the run finished.
  {
    await evaluate(`(() => {
      window.__taxi.scores.clear();
      window.__taxi.scores.record({ cash: 321, fares: 7, seconds: 140, shift: 'Busy' })
        .setName('SMK');
    })()`);
    check('a score lands in real localStorage',
      (await evaluate('window.__taxi.scores.load()[0]?.name')) === 'SMK');

    await client.send('Page.reload');
    let reloaded = false;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (await evaluate('Boolean(window.__taxi?.scores)').catch(() => false)) { reloaded = true; break; }
      await sleep(300);
    }
    const kept = reloaded ? await evaluate('window.__taxi.scores.load()[0]?.cash') : null;
    check('and is still there after a reload', kept === 321, reloaded ? `cash ${kept}` : 'page never came back');

    // Leave nothing behind: the offline check below reloads this same page, and a table seeded by
    // the smoke test is not something a later run should find sitting there.
    await evaluate('window.__taxi.scores.clear()');
  }

  // --- A Loco Mode tuning survives a reload, and only under `?debug`.
  //
  // `tools/probe.mjs` drives `game/locostash.js` against a fake store, so the storage behaviour is
  // covered. What only a browser can prove is the half that lives in main.js: that a stash written
  // on one load is applied on the next, and — the one that matters — that it is *not* applied
  // without `?debug`. A wreck ends the run and Retry is a page reload, so this is the path a
  // tuning session actually takes, and the gate is what keeps a 170 u/s taxi out of an ordinary
  // run whose score goes on the table.
  {
    const boot = async (query) => {
      await client.send('Page.navigate', { url: `${baseUrl}${query ? `${query}&` : '?'}title=off` });
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        if (await evaluate('Boolean(window.__taxi?.loco)').catch(() => false)) return true;
        await sleep(300);
      }
      return false;
    };

    const up = await boot('?debug');
    // A tuning nothing else would produce, so a "restored" reading cannot be the defaults in
    // disguise. Written through the same handle the panel's sliders use.
    if (up) {
      await evaluate(`(() => {
        window.__taxi.loco.set({ overdriveSpeed: 3.9, accel: 41 });
        window.__taxi.loco.save();
      })()`);
    }
    check('a Loco tuning lands in real localStorage', up
      && (await evaluate('JSON.parse(localStorage.getItem("simtaxi.loco.v1")).overdriveSpeed')) === 3.9,
      up ? 'stashed' : 'page never came back');

    const back = await boot('?debug');
    const restored = back ? await evaluate('window.__taxi.loco.get()') : null;
    check('and is applied on the next load under ?debug',
      restored?.overdriveSpeed === 3.9 && restored?.accel === 41,
      JSON.stringify(restored));

    const plain = await boot('');
    const shipped = plain ? await evaluate('window.__taxi.loco.get()') : null;
    const defaults = plain ? await evaluate('window.__taxi.loco.defaults') : null;
    check('but never without it — an ordinary run is the shipped game',
      JSON.stringify(shipped) === JSON.stringify(defaults),
      JSON.stringify(shipped));
    // The stash is still there; a load without ?debug must not have cleared it either, or the
    // gate would be "forget on sight" rather than "ignore".
    check('and the stash is left intact for the next debug session',
      (await evaluate('JSON.parse(localStorage.getItem("simtaxi.loco.v1")).overdriveSpeed')) === 3.9,
      'kept');

    // Leave nothing behind, and leave the page where the checks below expect it: freshly booted
    // on the plain URL, same as the score check above left it.
    await evaluate('localStorage.removeItem("simtaxi.loco.v1")');
    await boot('');
  }

  // --- The spacebar holds Loco Mode.
  //
  // Here rather than in the node suite because the whole feature is key plumbing: `boost.press()`
  // is already covered there, and what only a browser can prove is that a real keystroke reaches
  // it — through the modifier and auto-repeat guards, through the focus test that decides whether
  // the key belongs to the game or to whatever control has focus, and past a raised pause veil.
  //
  // Last of the checks on this page on purpose. Collision detection is armed for the whole of a
  // boost and its one-second tail, so a burst of speed can legitimately end the run — every check
  // above wants a live one, and everything below (service worker, offline reload) does not care.
  // The page was reloaded by the score check just above, so the tank is full-ish and fresh.
  //
  // These *are* CDP `Input` events rather than synthetic DOM ones: unlike `dispatchMouseEvent`
  // (see the tap checks near the top, which this configuration swallows), key events do arrive.
  {
    const mode = () => evaluate('window.__taxi.boost.state.mode');
    const key = (type) => client.send('Input.dispatchKeyEvent', {
      type, code: 'Space', key: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32,
    });

    // The page was just reloaded, so the opening vignette is running: the taxi is still in the
    // garage and the pill is off screen. The key must be refused there too (it used to kick Loco
    // Mode, sound and all, on a car parked behind the door). Then wait the vignette out, since
    // everything below wants the taxi on the road.
    const phase = () => evaluate(
      'window.__taxi.opening() ? window.__taxi.opening().phase() : "done"');
    const openingAt = await phase();
    if (openingAt !== 'done' && openingAt !== 'release') {
      await key('rawKeyDown');
      await sleep(150);
      const inGarage = await mode();
      await key('keyUp');
      check('the key is refused during the opening', inGarage !== 'active',
        `phase ${openingAt}, mode ${inGarage}`);
    }
    const landDeadline = Date.now() + 180000;
    while (Date.now() < landDeadline && (await phase()) !== 'done') await sleep(500);

    // A paused run takes no input at all. First, before anything below has spent fuel or risked a
    // wreck: `canPause` refuses on a game over, so a crashed taxi would fail this for the wrong
    // reason. `frame()` returns before `boost.update`, so a press behind the veil would sit in
    // 'active' burning nothing and then resume into a launch nobody asked for.
    // Blurred on purpose: leaving focus on ⏸ would make the *focus* guard bow out first, and this
    // check would pass without the pause guard existing at all.
    await evaluate("document.getElementById('pause').click();"
      + ' document.activeElement?.blur();');
    await sleep(150);
    await key('rawKeyDown');
    await key('keyUp');
    await sleep(150);
    const behindVeil = await mode();
    check('a paused run ignores the key', behindVeil !== 'active', `mode ${behindVeil}`);
    await evaluate(`(() => { document.querySelector('#pause-veil .pause-resume').dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 8, isPrimary: true, bubbles: true, cancelable: true }));
    })()`);
    await sleep(300);

    const before = await mode();
    await key('rawKeyDown');
    await sleep(200);
    const held = await mode();
    const engaged = await evaluate('window.__taxi.traffic.taxi.boost');
    check('space holds Loco Mode', before === 'ready' && held === 'active' && engaged === true,
      `${before} → ${held}, taxi.boost ${engaged}`);

    // ...and the frame pushes in behind it (LOCO_PUNCH in game/camera.js). Checked here rather than
    // only in the probe because everything that could kill it lives outside the camera module: the
    // narrow-viewport gate, the hold clock, and the two claims that set the zoom themselves. A dead
    // gate leaves the module perfect and the effect absent, with nothing failing anywhere. Polled
    // on *sim* time — the hold has to clear LOCO_PUNCH_HOLD, and this page renders in software.
    let pushed = 1;
    for (let attempt = 0; attempt < 40 && pushed > 0.99; attempt++) {
      await sleep(250);
      pushed = await evaluate('window.__taxi.camera.state.punch');
    }
    check('and the frame pushes in behind the hold', pushed < 0.99,
      `punch ${pushed.toFixed(3)}`);

    await key('keyUp');
    await sleep(200);
    const released = await mode();
    // 'cooldown', not 'ready': releasing passes through the one-second momentum window first.
    check('and releasing it lets go', released !== 'active', `${held} → ${released}`);

    // And gives it back. Same poll, other direction: the way out rides the release rather than
    // snapping, so this is a wait, not a read.
    let reopened = pushed;
    for (let attempt = 0; attempt < 40 && reopened < 1; attempt++) {
      await sleep(250);
      reopened = await evaluate('window.__taxi.camera.state.punch');
    }
    check('and the frame opens back up on the release', reopened === 1, `punch ${reopened}`);

    // Wait out the tail — it is a second of *sim* time, and this page renders in software.
    let settled = released;
    for (let attempt = 0; attempt < 40 && settled === 'cooldown'; attempt++) {
      await sleep(250);
      settled = await mode();
    }

    // Space is the browser's own activation key for whatever has focus. A player typing their
    // initials into the score prompt must not be flooring it with every word break — and the key
    // has to stay the field's, which means the game must not `preventDefault` one it declined to
    // act on. The probe listener reads that back: it is registered after the game's, on the same
    // target and phase, so it sees the decision the game just made.
    await evaluate(`(() => {
      const i = document.createElement('input');
      i.id = 'smoke-focus-probe';
      document.body.appendChild(i);
      i.focus();
      window.__spaceProbe = null;
      window.addEventListener('keydown', (e) => {
        if (e.code === 'Space') window.__spaceProbe = e.defaultPrevented;
      }, { once: true });
    })()`);
    await key('rawKeyDown');
    await key('keyUp');
    await sleep(200);
    const swallowed = await evaluate('window.__spaceProbe');
    const whileTyping = await mode();
    check('a focused text field keeps the key',
      whileTyping !== 'active' && swallowed === false,
      `mode ${settled} → ${whileTyping}, key ${swallowed ? 'taken by the game' : 'left alone'}`);
    await evaluate("document.getElementById('smoke-focus-probe').remove();"
      + ' delete window.__spaceProbe;');

    // ...but the pill is the one control where the key and the focus mean the same thing, so it
    // keeps working after a player has clicked it — the case that would otherwise go quietly dead,
    // since the browser answers a focused button with a synthesised `click` nothing listens for.
    await evaluate("document.getElementById('boost').focus()");
    await key('rawKeyDown');
    await sleep(200);
    const onPill = await mode();
    check('the key survives clicking the pill', onPill === 'active', `mode ${onPill}`);
    await key('keyUp');
    await evaluate('document.activeElement?.blur()');

    // The pill's gesture surface. Reported as "the button text is selectable, and double-tapping it
    // zooms": on iOS a thumb resting on the pill picked out "Loco Mode™", raised the magnifier and
    // zoomed the whole city in, because iOS 15 stopped honouring `-webkit-user-select: none` for
    // those gestures (webkit.org/b/231161). Three things hold it off and none of them is visible in
    // a screenshot, so they are asserted here.
    //
    // The hit test is the load-bearing one, and it is a hit test rather than a style read on
    // purpose: what matters is that a finger on the middle of the pill lands on the *button*, which
    // is true only while the label stays wrapped and out of hit-testing. Unwrap it and this fails;
    // read `.boost-label`'s `pointer-events` instead and it would still pass with the span gone.
    //
    // `hud-ready` first, and then a wait for the entrance to land. The score check above reloaded
    // the page, so the tutorial is talking and the pill is still parked 200% below the bottom edge —
    // where `elementFromPoint` is outside the viewport and answers "nothing" whatever the label is
    // doing. The keyboard checks above never noticed because a keystroke does not care where the
    // pill is.
    await evaluate("document.body.classList.add('hud-ready')");
    await sleep(600);
    const gestures = JSON.parse(await evaluate(`(() => {
      const b = document.getElementById('boost');
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const cs = getComputedStyle(b);
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      const inherited = getComputedStyle(probe).touchAction;
      probe.remove();
      return JSON.stringify({
        hit: hit ? (hit.id || hit.className || hit.tagName) : 'nothing',
        touchAction: cs.touchAction, userSelect: cs.userSelect, unstyled: inherited,
      });
    })()`));
    check('a thumb on the pill lands on the pill, not its label',
      gestures.hit === 'boost', `hit ${gestures.hit}`);
    check('the pill takes no browser gesture',
      gestures.touchAction === 'none' && gestures.userSelect === 'none',
      `touch-action ${gestures.touchAction}, user-select ${gestures.userSelect}`);
    // `touch-action` does not inherit, so the root-level declaration that covers selection cannot
    // cover this — every element computes its own. The `*` rule is what stops an unstyled corner of
    // the HUD from zooming the city on a double tap; a fresh div is the cheapest way to read it.
    check('nothing else on the page double-taps to zoom',
      gestures.unstyled === 'manipulation', `unstyled element ${gestures.unstyled}`);

    // --- The brake, the other half of the bottom row.
    //
    // All of it is browser-only wiring: the sim's side (`taxi.braking` stops the car, hard, from
    // anywhere) is asserted deterministically in the probe, and none of that is reachable if the
    // key never lands on the flag or the button sits under the pill. Last on this page for the same
    // reason the Loco key block is late — this stops the taxi in the road, and every check above
    // wants it driving.
    const brakeKey = (type) => client.send('Input.dispatchKeyEvent', {
      type, code: 'KeyB', key: 'b', windowsVirtualKeyCode: 66, nativeVirtualKeyCode: 66,
    });

    const row = JSON.parse(await evaluate(`(() => {
      const b = document.getElementById('boost').getBoundingClientRect();
      const k = document.getElementById('brake').getBoundingClientRect();
      const hit = document.elementFromPoint(k.x + k.width / 2, k.y + k.height / 2);
      const cs = getComputedStyle(document.getElementById('brake'));
      return JSON.stringify({
        share: k.width / (b.width + k.width), gap: Math.round(k.x - (b.x + b.width)),
        sameRow: Math.abs(k.bottom - b.bottom) < 1 && Math.abs(k.height - b.height) < 1,
        hit: hit ? (hit.id || hit.className || hit.tagName) : 'nothing',
        touchAction: cs.touchAction, userSelect: cs.userSelect,
      });
    })()`));
    // 40% of the two buttons together, give or take the gap between them.
    check('the brake takes the right 40% of the bottom row',
      row.sameRow && row.gap > 0 && Math.abs(row.share - 0.4) < 0.03,
      `${(row.share * 100).toFixed(1)}% of the row, ${row.gap}px gap, same row ${row.sameRow}`);
    check('a thumb on the brake lands on the brake, not its label',
      row.hit === 'brake' && row.touchAction === 'none' && row.userSelect === 'none',
      `hit ${row.hit}, touch-action ${row.touchAction}, user-select ${row.userSelect}`);

    // --- One thumb, both pedals: the slide between them.
    //
    // The whole feature is a browser gesture and has no other home — the pedals' own arbitration is
    // covered in the probe, and what only a page can prove is that a finger that never lifts moves
    // the car from one pedal to the other. Real touches rather than synthesised `PointerEvent`s for
    // the reason the initials check uses them: the press claims a pointer capture, and an untrusted
    // event has no pointer for the browser to capture.
    //
    // The tank is topped up first and given a second to pour (POUR_RATE is half a tank per second,
    // see game/boost.js). The key checks above have been spending fuel on this same run, and a
    // drained pill is `disabled` — which is a legitimate state for it to be in and would fail this
    // for a reason that has nothing to do with the gesture.
    {
      await evaluate('window.__taxi.boost.topUp(0.5)');
      await sleep(1200);
      const at = JSON.parse(await evaluate(`(() => {
        const mid = (id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        };
        return JSON.stringify({ boost: mid('boost'), brake: mid('brake') });
      })()`));
      // One finger, one id, for the length of the gesture. `touchEnd` takes no points.
      const touch = (type, pt) => client.send('Input.dispatchTouchEvent',
        { type, touchPoints: pt ? [{ x: pt.x, y: pt.y, id: 3 }] : [] });
      // Along the row in steps, the way a thumb travels — a single jump to the far pedal would pass
      // this without the moves in between ever being tested against the pedal they land on.
      const slideTo = async (from, to) => {
        for (let step = 1; step <= 6; step++) {
          await touch('touchMove', {
            x: Math.round(from.x + (to.x - from.x) * step / 6),
            y: Math.round(from.y + (to.y - from.y) * step / 6),
          });
        }
      };
      // Both pedals, the classes that paint them, and the press dip itself — read together so each
      // check can say which half went wrong. The dip is read as a *computed scale* rather than as
      // the class that should produce it: the whole point of `is-held` is to outrank the `:active`
      // the browser has pinned to the button the press started on, and the class can be present
      // while losing that fight on specificity. Anything but a `matrix()` — including the pill's
      // top-up flutter, which scales up — reads as 1 and counts as undipped.
      const pedalState = `(() => {
        const cls = (id, name) => document.getElementById(id).classList.contains(name);
        const dip = (id) => {
          const m = getComputedStyle(document.getElementById(id)).transform.match(/matrix\\(([-\\d.]+)/);
          return m ? Number(m[1]) : 1;
        };
        return JSON.stringify({
          boost: window.__taxi.boost.state.mode, braking: window.__taxi.traffic.taxi.braking,
          lit: cls('brake', 'is-on'),
          held: [cls('boost', 'is-held'), cls('brake', 'is-held')],
          dip: [dip('boost'), dip('brake')],
          sliding: document.body.classList.contains('pedal-slide'),
        });
      })()`;
      const read = async () => JSON.parse(await evaluate(pedalState));

      await touch('touchStart', at.boost);
      await sleep(200);
      const onPill = await read();

      await slideTo(at.boost, at.brake);
      await sleep(200);
      const onBrake = await read();
      check('a thumb sliding from Loco Mode to the brake hands the car over',
        onPill.boost === 'active' && !onPill.braking
        && onBrake.braking && onBrake.boost !== 'active' && onBrake.lit
        && !onBrake.held[0] && onBrake.held[1],
        `pill ${onPill.boost}/braking ${onPill.braking}`
        + ` → brake ${onBrake.boost}/braking ${onBrake.braking}, held ${onBrake.held}`);
      // And the press dip travels with the thumb. Its own check: the pedals could hand over
      // perfectly while the pill the thumb has left sits there looking pressed, which is what
      // `:active` does on its own and what `body.pedal-slide` exists to stop.
      check('and the press dip travels with it',
        onBrake.dip[1] < 1 && onBrake.dip[0] >= 1,
        `pill scaled ${onBrake.dip[0]}, brake scaled ${onBrake.dip[1]}`);

      await slideTo(at.brake, at.boost);
      await sleep(200);
      const backOnPill = await read();
      check('and sliding back hands it to Loco Mode again',
        backOnPill.boost === 'active' && !backOnPill.braking
        && backOnPill.held[0] && !backOnPill.held[1]
        && backOnPill.dip[0] < 1 && backOnPill.dip[1] >= 1,
        `${backOnPill.boost}, braking ${backOnPill.braking}, held ${backOnPill.held},`
        + ` scaled ${backOnPill.dip}`);

      // Off the row entirely, which is the thumb's way of letting go of both without lifting. Well
      // past PEDAL_SLOP: the point of the slop is that a wandering thumb *keeps* the pedal, so a
      // check placed just outside it would be testing the constant rather than the behaviour.
      await touch('touchMove', { x: at.boost.x, y: at.boost.y - 160 });
      await sleep(200);
      const offRow = await read();
      check('sliding off the row lets go of both pedals',
        offRow.boost !== 'active' && !offRow.braking && !offRow.held[0] && !offRow.held[1],
        `${offRow.boost}, braking ${offRow.braking}, held ${offRow.held}`);

      await touch('touchEnd', null);
      await sleep(200);
      const lifted = await read();
      check('and lifting closes the gesture', !lifted.sliding && !lifted.braking,
        `sliding ${lifted.sliding}, braking ${lifted.braking}`);

      // The reach (index.html's `#boost::before`, game/pedalzones.js): a press that lands just off
      // the drawn gas still takes it, and a thumb coming back from the brake that stops short of the
      // gas — in the gap, a few px off its edge, which used to be the brake's — takes the gas too.
      const edges = JSON.parse(await evaluate(`(() => {
        const r = document.getElementById('boost').getBoundingClientRect();
        return JSON.stringify({ left: r.left, top: r.top, cx: r.x + r.width / 2, cy: r.y + r.height / 2 });
      })()`));
      await touch('touchStart', { x: Math.round(edges.cx), y: Math.round(edges.top - 12) });
      await sleep(200);
      const offTop = await read();
      await slideTo({ x: Math.round(edges.cx), y: Math.round(edges.top - 12) }, at.brake);
      await sleep(200);
      const shortStart = await read();
      await slideTo(at.brake, { x: Math.round(edges.left - 5), y: at.boost.y });
      await sleep(200);
      const short = await read();
      await touch('touchEnd', null);
      await sleep(200);
      check('a press just above the gas takes it, and a thumb back from the brake short of it too',
        offTop.boost === 'active' && offTop.held[0]
        && shortStart.braking && short.boost === 'active' && !short.braking && short.held[0],
        `above ${offTop.boost}/held ${offTop.held}, on brake ${shortStart.braking},`
        + ` short ${short.boost}/braking ${short.braking}/held ${short.held}`);
    }

    // Press it on a moving car — a taxi sitting at a red would stop trivially and lay no rubber.
    // Bounded: if it never moves the checks below say so rather than hanging.
    let rolling = 0;
    for (let attempt = 0; attempt < 60 && rolling < 4; attempt++) {
      await sleep(250);
      rolling = await evaluate('window.__taxi.traffic.taxi.v');
    }
    // Live marks in the skid ring buffer. main.js is browser-only, so this stamping — four wheels,
    // on the press itself — has no other home: the probe can assert the physics but never that
    // anything was drawn for it. Counted by the buffer rather than off vertex alpha, because a
    // mark's corner vertices are feathered to zero.
    const liveMarks = 'window.__taxi.skids.live()';
    const marksBefore = await evaluate(liveMarks);

    await brakeKey('rawKeyDown');
    await sleep(200);
    const pedal = await evaluate('window.__taxi.traffic.taxi.braking');
    const lit = await evaluate("document.getElementById('brake').classList.contains('is-on')");
    const marksAfter = await evaluate(liveMarks);
    check('and lays rubber off all four wheels as it goes',
      rolling >= 4 && marksAfter - marksBefore >= 4,
      `${marksAfter - marksBefore} marks stamped at ${rolling.toFixed(1)} u/s`);
    // Polled on sim time: this page renders in software, and the stop is 16.5 units at the very
    // worst. Zero, not "slow" — the pedal's whole claim is a dead stop.
    let speed = 1;
    for (let attempt = 0; attempt < 40 && speed > 0; attempt++) {
      await sleep(250);
      speed = await evaluate('window.__taxi.traffic.taxi.v');
    }
    check('holding B screeches the taxi to a halt',
      pedal === true && lit === true && speed === 0,
      `braking ${pedal}, button lit ${lit}, taxi at ${speed} u/s`);

    await brakeKey('keyUp');
    await sleep(200);
    const lifted = await evaluate('window.__taxi.traffic.taxi.braking');
    const dark = await evaluate("document.getElementById('brake').classList.contains('is-on')");
    check('and letting go hands the car back', lifted === false && dark === false,
      `braking ${lifted}, button lit ${dark}`);
  }

  // --- The initials prompt: after a tap, the field still has to be editable.
  //
  // The value is one centred 16px text run inside a box of three big cells, so a tap on the *first*
  // cell is a tap well left of the text and the browser collapses the caret to offset 0. With a
  // pre-filled name that is a dead field — backspace at the start of the value deletes nothing, and
  // `maxlength` blocks every letter because three characters are already in there. The keyboard is
  // up, the player types, and nothing on screen moves. That is what "I can't delete or edit" was.
  // `caretToEnd` in runend.js pins the caret to the end of the value; this is the check that it
  // still does.
  //
  // A real touch, not a synthesised one. An untrusted event does not place a caret, so a synthetic
  // click would sail through this check against the exact bug it exists to catch.
  //
  // Reduced motion, so the prompt is on screen in one frame rather than 3.5s into the stat count —
  // and, usefully, that path deliberately skips the programmatic `focus()`, which leaves the tap as
  // the only thing that can focus the field. Which is the case on a phone anyway: iOS only opens
  // the keyboard inside a user gesture.
  await client.send('Emulation.setEmulatedMedia',
    { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await evaluate(`window.__taxi.showRunEnd({
    scores: { rank: 1, id: 'smoke', name: 'TWA', entries: [], onName: () => [] },
  })`);
  await sleep(400);

  const firstCell = JSON.parse(await evaluate(`(() => {
    const cell = document.querySelector('.score-cell');
    if (!cell) return 'null';
    const r = cell.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });
  })()`) ?? 'null');

  if (!firstCell) {
    check('tapping the initials leaves an editable field', false, 'no prompt on screen');
  } else {
    await client.send('Input.dispatchTouchEvent',
      { type: 'touchStart', touchPoints: [{ x: firstCell.x, y: firstCell.y, id: 1 }] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(300);

    const focused = await evaluate(
      "document.activeElement === document.querySelector('.score-input')");
    for (const type of ['keyDown', 'keyUp']) {
      await client.send('Input.dispatchKeyEvent', {
        type, code: 'Backspace', key: 'Backspace', text: type === 'keyDown' ? '\b' : undefined,
        windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
      });
    }
    await sleep(200);
    const typed = JSON.parse(await evaluate(`(() => {
      const i = document.querySelector('.score-input');
      return JSON.stringify({ value: i.value, cells: [...document.querySelectorAll('.score-cell')].map((c) => c.textContent).join('') });
    })()`));

    check('a tap on the initials focuses the field', focused);
    // The cells are the display, so they are checked alongside the value — a field that edits
    // correctly behind three stale letters is the same bug from the player's side.
    check('tapping the initials leaves an editable field',
      typed.value === 'TW' && typed.cells === 'TW',
      `"TWA" + tap cell 0 + backspace → value "${typed.value}", cells "${typed.cells}"`);
  }

  // The same on the front page, whose byline is the field: a tap at its left edge, then a backspace.
  await evaluate(`{ window.__named = ''; window.__again = 0; window.__taxi.showFrontPage({}, {
    scores: { rank: 1, id: 'smoke', name: 'TWA', entries: [{ id: 'smoke', name: 'TWA', cash: 236 }], onName: (n) => { window.__named = n; } },
    onRetry: () => { window.__again += 1; },
  }); }`);
  await sleep(600);
  const byline = JSON.parse(await evaluate(`(() => {
    const r = document.querySelector('.paper-by input')?.getBoundingClientRect();
    return JSON.stringify(r ? { x: Math.round(r.x + 8), y: Math.round(r.y + r.height / 2) } : null);
  })()`));
  if (!byline) check('the front page has a byline to edit', false);
  else {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...byline, id: 1 }] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(300);
    for (const type of ['keyDown', 'keyUp']) {
      await client.send('Input.dispatchKeyEvent', {
        type, code: 'Backspace', key: 'Backspace', text: type === 'keyDown' ? '\b' : undefined,
        windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
      });
    }
    await sleep(200);
    const page = JSON.parse(await evaluate(`JSON.stringify({
      value: document.querySelector('.paper-by input').value, again: window.__again,
      up: document.getElementById('run-end').classList.contains('is-paper') })`));
    check('a tap on the byline edits the initials, and starts nothing', page.value === 'TW' && page.again === 0 && page.up,
      `"TWA" + tap + backspace: "${page.value}", next runs ${page.again}`);
  }
  await evaluate("document.getElementById('run-end').classList.remove('is-paper')");

  await evaluate("document.getElementById('run-end').hidden = true");
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await client.send('Emulation.setEmulatedMedia', { features: [] });

  // --- The review waits for a tap before the table.
  //
  // It used to hold the stats for 420ms and swap to the table on its own, so a player who looked
  // away for a moment never saw their run. Now the stats sit there behind "Tap to continue" — and
  // a tap *during* the count lands the numbers without leaving, because the thumb that was still
  // on the screen when the taxi wrecked is the likeliest tap of all. Real motion here, so the
  // timeline is the one a player sees; dispatched on the overlay because that is where the skip
  // listens.
  {
    const board = () => evaluate("!!document.querySelector('#run-end .score-board')");
    const hint = () => evaluate("!!document.querySelector('#run-end .run-end-continue')");
    const tap = () => evaluate(
      "document.getElementById('run-end').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
    await evaluate(`window.__taxi.showRunEnd({
      scores: { rank: null, id: 'smoke', entries: [{ id: 'x', name: 'ABC', money: 10, elapsed: 60 }] },
    })`);
    await sleep(700);
    await tap();                       // mid-count: lands the stats, stays on them
    await sleep(2500);
    const held = { board: await board(), hint: await hint() };
    check('the review holds until tapped, even past a tap mid-count',
      held.board === false && held.hint === true,
      `3.2s in after one early tap: board ${held.board}, hint ${held.hint}`);
    await tap();
    await sleep(2000);                 // a 240ms swap, but headless frames can run slow
    const moved = { board: await board(), hint: await hint() };
    check('and a tap on the review moves on to the table',
      moved.board === true && moved.hint === false,
      `board ${moved.board}, hint ${moved.hint}`);
    await evaluate("document.getElementById('run-end').hidden = true");
  }

  // --- The crash panel opens for this page's crashes and nobody else's.
  //
  // A cross-origin script's exception reaches `window.onerror` anonymised — `Script error.` at
  // `:0:0`, no `error` object — and iOS Safari raises one from the page menu's Search item on an
  // ordinary tab. The panel is `inset: 0`, so honouring that paints a message naming nothing over
  // a game that is running perfectly. Both directions are checked, because "ignore errors" passes
  // the first half on its own and takes the boot-failure panel down with it.
  const panelOpensFor = async (init) => evaluate(`(() => {
    const el = document.getElementById('error');
    el.textContent = ''; el.hidden = true;
    window.dispatchEvent(new ErrorEvent('error', ${JSON.stringify(init)}));
    const open = !el.hidden;
    el.textContent = ''; el.hidden = true;
    return open;
  })()`);

  check('a foreign script error leaves the game on screen',
    (await panelOpensFor({ message: 'Script error.', filename: '', lineno: 0, colno: 0 })) === false);
  check('and this page\'s own crashes still open the panel',
    (await panelOpensFor({ message: 'boom', filename: `${baseUrl}/src/main.js`, lineno: 12, colno: 3 })) === true);

  // --- A rejection says what it was, even when the browser gave it no stack.
  //
  // Safari's `TypeError: Load failed` (a fetch the network dropped) arrives with `stack === ''`,
  // and the panel used to print `reason.stack ?? reason` — which is `''` — so an iPhone showed
  // "Unhandled rejection:" and nothing else. Dispatched as an event rather than by rejecting a
  // real promise so it cannot also land in `client.errors` below.
  const rejectionText = await evaluate(`(() => {
    const el = document.getElementById('error');
    const before = window.__errorLog;
    const reason = new TypeError('Load failed');
    Object.defineProperty(reason, 'stack', { value: '' });
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection',
      { promise: Promise.resolve(), reason }));
    const text = window.__errorLog.slice(before.length);
    window.__errorLog = before; el.textContent = ''; el.hidden = true;
    return text;
  })()`);
  check('a stackless rejection names itself on the panel',
    rejectionText.includes('TypeError: Load failed'), JSON.stringify(rejectionText));

  // --- A launch that cannot download the sounds is a quiet game, not a crash panel.
  //
  // `sfx.js` fetches every recording at load and nobody awaits them until the first tap, so a
  // failed download used to be an unhandled rejection in between — over the whole screen, on an
  // iPhone that opened the app on a bad connection. Blocked at the network, on a page the service
  // worker is told to stay out of (a fresh registration would serve them from its cache).
  await client.send('Network.setBlockedURLs', { urls: ['*.m4a'] });
  await client.send('Network.setBypassServiceWorker', { bypass: true });
  await client.send('Page.reload', { ignoreCache: true });
  let rebooted = false;
  const reloadDeadline = Date.now() + 120000;
  while (Date.now() < reloadDeadline) {
    if (await evaluate('Boolean(window.__taxi?.traffic?.taxi)').catch(() => false)) { rebooted = true; break; }
    await sleep(300);
  }
  await sleep(1500);
  const silentLog = await evaluate('window.__errorLog').catch(() => null);
  check('blocked sound downloads leave the panel shut',
    rebooted && silentLog === '', JSON.stringify(silentLog));
  await client.send('Network.setBlockedURLs', { urls: [] });
  await client.send('Network.setBypassServiceWorker', { bypass: false });
  await client.send('Page.reload');
  rebooted = false;
  const backDeadline = Date.now() + 120000;
  while (Date.now() < backDeadline) {
    if (await evaluate('Boolean(navigator.serviceWorker?.controller && window.__taxi?.traffic?.taxi)').catch(() => false)) { rebooted = true; break; }
    await sleep(300);
  }

  // --- Offline: a Home Screen launch has to work with no connection at all. This only proves
  // anything run against a built preview (`--url http://localhost:4173`) — the worker registration
  // in main.js is skipped under `import.meta.env.DEV` on purpose, since the dev server rewrites
  // module URLs on every change and a worker caching those responses would serve stale code back
  // mid-session. See public/sw.js.
  //
  // The HTTP cache is disabled before going offline so a pass can only mean the reload was served
  // from the worker's Cache Storage — Chrome's ordinary disk cache would otherwise paper over a
  // worker that isn't actually caching anything, since both are populated by the same first visit.
  const swControlled = await evaluate('Boolean(navigator.serviceWorker.controller)');
  check('page is controlled by the service worker', swControlled);

  if (swControlled) {
    await client.send('Network.setCacheDisabled', { cacheDisabled: true });
    await client.send('Network.emulateNetworkConditions',
      { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await client.send('Page.reload');

    let bootedOffline = false;
    const offlineDeadline = Date.now() + 15000;
    while (Date.now() < offlineDeadline) {
      if (await evaluate('Boolean(window.__taxi?.traffic?.taxi)').catch(() => false)) {
        bootedOffline = true;
        break;
      }
      await sleep(300);
    }
    check('the game boots with no connection', bootedOffline);

    await client.send('Network.emulateNetworkConditions',
      { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await client.send('Network.setCacheDisabled', { cacheDisabled: false });
  } else {
    check('the game boots with no connection', false, 'no service worker controlling the page');
  }

  check('no uncaught exceptions', client.errors.length === 0, client.errors.join(' | '));
} catch (err) {
  check('smoke run completed', false, err.message);
} finally {
  client?.close();
  chrome.kill();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
