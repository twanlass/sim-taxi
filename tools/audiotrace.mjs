// The web half of the native audio port's proof (docs/native.md, slice 6).
//
// Runs src/game/sfx.js under node with Web Audio stubbed: every node made, every connection, every
// AudioParam call and every source start/stop is written down with the context time it happened
// at, for a scripted run of game events and frames. `native/RocketRides/tools/audiotrace/` runs the
// same script through Audio/Sfx.swift and writes the same lines; `--diff` compares the two.
// The same again for the governor (src/game/governor.js) with `--governor`.
//
//   node tools/audiotrace.mjs --script script.json            write the scenario both sides read
//   node tools/audiotrace.mjs --run script.json > web.jsonl   the web's schedule
//   node tools/audiotrace.mjs --diff web.jsonl native.jsonl   names equal, numbers to 1e-9
//   node tools/audiotrace.mjs --governor-script g.json / --governor g.json > gweb.jsonl
//   node tools/audiotrace.mjs --all                           script, both runs, both diffs
//
// The stub's AudioParam is a real timeline (setValueAtTime, the two ramps, setTargetAtTime,
// cancelScheduledValues) evaluated the way the spec says, so `.value` reads and the sampled values
// are numbers rather than placeholders. Audio/SfxGraph.swift is the same evaluator.
import './nativecity.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : (args[i + 1] ?? true); };

// ---------------------------------------------------------------------------------------------
// The stub
// ---------------------------------------------------------------------------------------------

const lines = [];
let ctxRef = null;
const log = (...a) => lines.push(JSON.stringify([ctxRef ? ctxRef.currentTime : 0, ...a]));

const HOLD = 0, TARGET = 1;
const evalMode = (m, t) => (m.k === HOLD ? m.v
  : (m.tau > 0 ? m.target + (m.v0 - m.target) * Math.exp(-(t - m.t0) / m.tau) : m.target));

class Param {
  constructor(ctx, pid, v) {
    this.ctx = ctx; this.pid = pid;
    this.mode = { k: HOLD, v }; this.tPrev = 0; this.events = []; this.touched = -Infinity;
    ctx.params.push(this);
  }
  apply(e) {
    if (e.k === 'target') {
      const v0 = evalMode(this.mode, e.time);
      this.mode = { k: TARGET, v0, t0: e.time, target: e.v, tau: e.tau };
    } else this.mode = { k: HOLD, v: e.v };
    this.tPrev = e.time;
  }
  valueAt(t) {
    let mode = this.mode, tPrev = this.tPrev;
    for (const e of this.events) {
      if (e.k === 'lin' || e.k === 'exp') {
        if (t < e.time) {
          const v0 = evalMode(mode, tPrev);
          const f = (t - tPrev) / (e.time - tPrev);
          if (e.k === 'lin') return v0 + (e.v - v0) * f;
          return v0 * e.v > 0 ? v0 * (e.v / v0) ** f : v0;
        }
        mode = { k: HOLD, v: e.v }; tPrev = e.time;
      } else {
        if (t < e.time) return evalMode(mode, t);
        if (e.k === 'target') mode = { k: TARGET, v0: evalMode(mode, e.time), t0: e.time, target: e.v, tau: e.tau };
        else mode = { k: HOLD, v: e.v };
        tPrev = e.time;
      }
    }
    return evalMode(mode, t);
  }
  insert(e) {
    const now = this.ctx.currentTime;
    this.touched = now;
    // Fold what is behind the clock into the base, so a bed steered every frame stays two events long.
    while (this.events.length >= 2 && this.events[1].time <= now) this.apply(this.events.shift());
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].time > e.time) i--;
    this.events.splice(i, 0, e);
  }
  get value() { return this.valueAt(this.ctx.currentTime); }
  set value(v) { log('set', this.pid, v); this.insert({ k: 'set', v, time: this.ctx.currentTime }); }
  setValueAtTime(v, time) { log('sv', this.pid, v, time); this.insert({ k: 'set', v, time }); return this; }
  linearRampToValueAtTime(v, time) { log('lin', this.pid, v, time); this.insert({ k: 'lin', v, time }); return this; }
  exponentialRampToValueAtTime(v, time) { log('exp', this.pid, v, time); this.insert({ k: 'exp', v, time }); return this; }
  setTargetAtTime(v, time, tau) { log('st', this.pid, v, time, tau); this.insert({ k: 'target', v, time, tau }); return this; }
  cancelScheduledValues(time) {
    log('cancel', this.pid, time);
    const now = this.ctx.currentTime;
    const cur = this.valueAt(now);
    this.touched = now;
    this.events = this.events.filter((e) => e.time < time);
    if (this.mode.k === TARGET && this.mode.t0 >= time) this.mode = { k: HOLD, v: cur };
    return this;
  }
  /** Whether a sample should print it: touched lately, or with something still scheduled. */
  lively(now) {
    const last = this.events.length ? this.events[this.events.length - 1].time : -Infinity;
    return this.touched > now - 3 || last > now - 3;
  }
}

class Node {
  constructor(ctx, type) {
    this.ctx = ctx; this.id = ctx.nextId++; this.kind = type;
    log('node', this.id, type);
  }
  param(name, v) { return new Param(this.ctx, `${this.id}.${name}`, v); }
  connect(to, output) {
    if (to instanceof Param) log('connect', this.id, to.pid);
    else if (output !== undefined) log('connect', this.id, to.id, output);
    else log('connect', this.id, to.id);
    return to;
  }
}
class GainNode extends Node {
  constructor(ctx) { super(ctx, 'gain'); this.gain = this.param('gain', 1); this._cc = 2; this._ccm = 'max'; }
  set channelCount(v) { this._cc = v; log('prop', this.id, 'channelCount', v); }
  get channelCount() { return this._cc; }
  set channelCountMode(v) { this._ccm = v; log('prop', this.id, 'channelCountMode', v); }
  get channelCountMode() { return this._ccm; }
}
class PannerNode extends Node {
  constructor(ctx) { super(ctx, 'panner'); this.pan = this.param('pan', 0); }
}
class BiquadNode extends Node {
  constructor(ctx) {
    super(ctx, 'biquad');
    this.frequency = this.param('frequency', 350); this.Q = this.param('Q', 1); this.gain = this.param('gain', 0);
    this._type = 'lowpass';
  }
  set type(v) { this._type = v; log('prop', this.id, 'type', v); }
  get type() { return this._type; }
}
class ShaperNode extends Node {
  constructor(ctx) { super(ctx, 'shaper'); this._curve = null; }
  set curve(c) {
    this._curve = c;
    let sum = 0; for (const x of c) sum += x;
    log('prop', this.id, 'curve', c.length, sum);
  }
  get curve() { return this._curve; }
}
class OscNode extends Node {
  constructor(ctx) { super(ctx, 'osc'); this.frequency = this.param('frequency', 440); }
  start() { log('oscstart', this.id); }
}
class SourceNode extends Node {
  constructor(ctx) {
    super(ctx, 'source');
    this.playbackRate = this.param('playbackRate', 1);
    this.buffer = null; this._loop = false; this.loopStart = 0; this.loopEnd = 0;
    this.onended = null; this.endAt = Infinity; this.started = false; this.done = false;
  }
  set loop(v) { this._loop = Boolean(v); }
  get loop() { return this._loop; }
  start(when = 0, offset = 0, duration) {
    const now = this.ctx.currentTime;
    this.started = true;
    const at = Math.max(when, now);
    const rate = this.playbackRate.value;
    log('start', this.id, this.buffer.name, when, offset, duration ?? null, this._loop, this.loopStart, this.loopEnd, rate);
    // A one-shot's rate never moves after it starts, so its end is known now. A loop only ends on a stop.
    if (!this._loop) this.endAt = Math.min(this.endAt, at + (duration ?? (this.buffer.duration - offset)) / rate);
    this.ctx.sources.push(this);
  }
  stop(when = 0) {
    const now = this.ctx.currentTime;
    log('stop', this.id, when);
    this.endAt = Math.min(this.endAt, Math.max(when, now));
    if (!this.started) { this.started = true; this.ctx.sources.push(this); }
  }
}

class AudioContextStub {
  constructor() {
    this.currentTime = 0; this.sampleRate = 48000; this.state = 'running';
    this.nextId = 1; this.params = []; this.sources = [];
    this.destination = { id: 0 };
    ctxRef = this;
    log('context');
  }
  createGain() { return new GainNode(this); }
  createStereoPanner() { return new PannerNode(this); }
  createBiquadFilter() { return new BiquadNode(this); }
  createWaveShaper() { return new ShaperNode(this); }
  createOscillator() { return new OscNode(this); }
  createBufferSource() { return new SourceNode(this); }
  createBuffer(channels, length, rate) {
    const data = new Float32Array(length);
    return { name: `synth:${length}`, duration: length / rate, numberOfChannels: channels, sampleRate: rate, getChannelData: () => data };
  }
  async decodeAudioData(bytes) {
    if (!(bytes.file in DURATIONS)) throw new Error(`no such file: ${bytes.file}`);
    return { name: bytes.file, duration: DURATIONS[bytes.file], numberOfChannels: 2, sampleRate: 48000 };
  }
  resume() { if (this.state !== 'running') { this.state = 'running'; log('resume'); } return Promise.resolve(); }
  suspend() { if (this.state !== 'suspended') { this.state = 'suspended'; log('suspend'); } return Promise.resolve(); }
  /** Move the clock on (it stands still while suspended) and end what has run out, oldest end first. */
  advance(dt) {
    if (this.state !== 'running') return;
    this.currentTime += dt;
    const due = this.sources.filter((s) => !s.done && s.endAt <= this.currentTime)
      .sort((a, b) => a.endAt - b.endAt || a.id - b.id);
    for (const s of due) {
      s.done = true;
      log('ended', s.id);
      s.onended?.();
    }
    if (due.length) this.sources = this.sources.filter((s) => !s.done);
  }
}

/** Each shipped file's decoded length in seconds, from afinfo (the valid frames; the priming is trimmed). */
let DURATIONS = {};
function readDurations() {
  const out = {};
  const dir = join(ROOT, 'assets/audio');
  const names = execFileSync('ls', [dir]).toString().split('\n').filter((f) => f.endsWith('.m4a'));
  for (const f of names) {
    const info = execFileSync('afinfo', [join(dir, f)]).toString();
    const valid = Number(/audio (\d+) valid frames/.exec(info)[1]);
    const rate = Number(/(\d+) Hz/.exec(info)[1]);
    out[f.replace(/\.m4a$/, '')] = valid / rate;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The scenario: every sound main.js plays (map section 4), with the options it plays them with
// ---------------------------------------------------------------------------------------------

function buildScript() {
  const steps = [];
  const SPEED = 8.5, TOP = 14.45;
  const DT = 1 / 60;
  const taxi = { v: 0, crashed: false, hopFrom: null, signalHand: null, boost: false };
  const o = { cruise: SPEED, top: TOP, holding: false, over: false, menu: true, city: false, siren: 0, rotor: 0 };
  let frameNo = 0;
  let t = 0;
  // The city's beds as main.js's `ambientLevels` hands them over: a slow drift so the falloff moves.
  const ambient = () => ({
    city: { level: 1 },
    construction: { d: 30 + 20 * Math.sin(t * 0.31), pan: 0.4 * Math.sin(t * 0.2), level: Math.min(1, t / 20) },
    court: { d: 18 + 12 * Math.cos(t * 0.23), pan: -0.6 },
    seagulls: { d: 25 + 20 * Math.sin(t * 0.17), pan: 1.4 * Math.sin(t * 0.4) },
    ...(Math.floor(t / 13) % 2 ? { ltrain: { d: 40 - 25 * Math.sin(t * 0.5), pan: Math.cos(t * 0.3), level: 0.5 + 0.5 * Math.sin(t) ** 2 } } : {}),
    rain: { level: t > 40 && t < 70 ? Math.min(1, (t - 40) / 5) : 0 },
  });
  const frame = (dt = DT, every = 30) => {
    steps.push({ op: 'frame', dt, taxi: { ...taxi }, o: { ...o, ambient: ambient() } });
    steps.push({ op: 'advance', dt });
    t += dt;
    if (++frameNo % every === 0) steps.push({ op: 'sample' });
  };
  const frames = (n, each = () => {}, dt = DT, every = 30) => { for (let i = 0; i < n; i++) { each(i); frame(dt, every); } };
  const play = (name, opts = {}, as = null) => steps.push({ op: 'play', name, opts, ...(as ? { as } : {}) });
  const call = (op, extra = {}) => steps.push({ op, ...extra });
  const at = (d, pan = 0, level) => ({ d, pan, ...(level === undefined ? {} : { level }) });

  steps.push({ op: 'create', seed: 20261214 + 811, menuMusic: true, menuSongs: false, radioFade: true, radioSwell: true });
  call('setVolumes', { effects: 1, music: 1 });
  call('sample');

  // The title menu: the city's beds, the spawn on the entrance, nothing from the taxi.
  frames(2);
  play('spawn');
  frames(120);

  // Play: on the air in the dash, the door, the car in its doorway until a song has played.
  call('goOnAir', { dash: true });
  o.menu = false;
  frames(30);
  play('gate', { at: at(12, -0.2) });
  play('dispatch1', {}, 'vo');
  frames(60);
  call('release', { voice: 'vo', tau: 0.08 });
  play('dispatch2'); play('dispatch3'); play('dispatch4');
  frames(60 * 11);
  call('openDash');
  frames(60 * 4);

  // Driving: pull away (accel), speed pitching the idle, the blinker, a hop.
  frames(90, (i) => { taxi.v = Math.min(SPEED, i * 0.2); });
  frames(40, (i) => { taxi.signalHand = 'left'; taxi.v = SPEED - i * 0.05; });
  frames(40, () => { taxi.signalHand = 'right'; });
  frames(20, () => { taxi.signalHand = null; });
  frames(30, (i) => { taxi.hopFrom = i < 20 ? { x: 1, z: 2 } : null; });
  play('land', { gain: 0.7 + 0.4 * 0.3 });
  frames(30, (i) => { taxi.v = Math.max(0, SPEED - i * 0.6); });
  frames(40, () => { taxi.v = 0.1; });
  frames(40, (i) => { taxi.v = Math.min(SPEED, 0.1 + i * 0.3); });
  // A creep in a queue (under the hold) does not rev; nor does a pull-away under the pill.
  frames(10, () => { taxi.v = 0.2; });
  frames(20, (i) => { taxi.v = 0.2 + i * 0.2; });
  frames(40, () => { taxi.v = 0; });
  taxi.boost = true;
  frames(20, (i) => { taxi.v = i * 0.5; });
  taxi.boost = false;

  // The fare loop's doors, the horn, and a second horn inside its gap.
  play('doorOpen'); play('doorClose', { delay: 0.9 });
  frames(70);
  play('doorOpen'); play('doorClose', { delay: 0.7 });
  play('horn'); frames(6); play('horn'); frames(40); play('horn');
  frames(20);

  // Loco Mode: the launch and the activate, the loop coming in under its tail, a freeze mid-hold
  // (the bank job's cut) and the pill still down when it lets go.
  call('locoOn');
  o.holding = true; taxi.boost = true;
  frames(60 * 5, (i) => { taxi.v = Math.min(TOP, SPEED + i * 0.05); });
  for (let i = 0; i < 20; i++) { call('still'); call('advance', { dt: DT }); t += DT; }
  call('sample');
  frames(60 * 4);
  play('skid'); frames(4); play('skid'); frames(30); play('skid', { gain: 0.7 });
  play('locoBrake'); frames(10); play('locoBrake');
  o.holding = false; taxi.boost = false;
  frames(60, (i) => { taxi.v = Math.max(SPEED, TOP - i * 0.2); });
  // A second press cut short by the wreck's `locoOff`.
  call('locoOn'); o.holding = true;
  frames(30);
  call('locoOff');
  frames(10);
  o.holding = false;
  frames(20);
  play('brake'); frames(30); play('brake'); frames(60); play('brake');

  // Impacts, with the gains and rates main.js works out.
  play('bump', { gain: Math.min(1, 0.3 + 9 * 0.04) }); frames(3);
  play('bump', { gain: 1 }); frames(12);
  play('bump', { gain: 0.35 + 0.25 * 0.6, rate: 0.9 + 0.137 }); frames(12);
  play('bump', { gain: 0.18 }); frames(20);
  play('crash', { gain: 0.5, rate: 1.25 }); play('crash', { gain: 0.35, rate: 1.35 });
  play('crash', { gain: 0.35, rate: 1.6 }); play('crash', { gain: 0.3, rate: 1.6 });
  play('crash', { gain: 0.75 }); play('crash');
  play('land', { gain: 1 }); play('crash', { gain: 0.35, rate: 0.7 }); frames(20);
  play('land', { gain: 0.25 + 0.5 * 0.45 }); frames(10); play('land', { gain: 0.9 });
  frames(40);

  // The city's one-shots, heard from somewhere: near, far (not played), and steered.
  play('birdsUp', { at: at(20, 0.3) }); play('birdsDown', { at: at(44, -0.9) });
  play('birdsUp', { at: at(8, 0) });
  play('angry', { at: at(30, 0.5) }); frames(10); play('angry', { at: at(5, 2) });
  frames(30); play('angry', { at: at(200, 0) }); play('angry', { at: at(0, 0) });
  play('chirp', { at: at(25, -0.4) }); frames(40); play('chirp', { at: at(69.5, 1) });
  play('skid', { at: at(22, 0.1) });
  play('copSkid', { gain: 0.8, rate: 0.94 + 0.07 }); frames(20); play('copSkid', { gain: 0.5, rate: 1.01 });
  frames(60); play('copSkid', { gain: 0.3, rate: 0.95 });
  play('bridge', { at: at(60, 0.2), steered: true }, 'bridge');
  play('plane', { delay: 1.4, at: at(400, -1.5), steered: true }, 'plane');
  play('heli', { at: at(180, 1.2), steered: true }, 'heli');
  frames(240, (i) => {
    call('steer', { voice: 'bridge', name: 'bridge', at: at(60 - i * 0.2, 0.2 - i * 0.002) });
    call('steer', { voice: 'plane', name: 'plane', at: at(Math.abs(400 - i * 3.3), -1.5 + i * 0.0125) });
    call('steer', { voice: 'heli', name: 'heli', at: at(180 - i * 0.6, 1.2 - i * 0.004) });
  });
  call('release', { voice: 'bridge', tau: 0.15 });
  call('release', { voice: 'heli', tau: 0.6 });
  frames(120);

  // The siren and the rotor, in and out; the wreck.
  frames(120, (i) => { o.siren = 0.35 + 0.65 * Math.min(1, i / 60); o.rotor = Math.min(1.2, i / 50); });
  frames(60, (i) => { o.siren = Math.max(0, 1 - i / 30); o.rotor = Math.max(0, 1.2 - i / 30); });
  o.siren = 0; o.rotor = 0;

  // The drive-through: the speaker over a ducked radio, faded as the taxi leaves.
  play('driveThru', {}, 'speaker'); call('duckMusic', { on: true }); call('duckMusic', { on: true });
  frames(180, () => { taxi.v = 0; });
  call('release', { voice: 'speaker', tau: 0.4 }); call('duckMusic', { on: false });
  frames(60);

  // The pause: the clock stops, a tap on the taxi under it waits for the resume.
  call('hold', { on: true }); call('hold', { on: true });
  for (let i = 0; i < 5; i++) call('advance', { dt: DT });
  play('horn');
  call('sample');
  call('hold', { on: false });
  frames(30);

  // The mute, with the blinker running, and back.
  frames(20, () => { taxi.signalHand = 'left'; taxi.v = 5; });
  call('setMuted', { on: true });
  play('horn'); play('crash');
  frames(20);
  call('toggleMuted');
  frames(40);
  taxi.signalHand = null;
  call('setVolumes', { effects: 0.6, music: 0.4 });
  frames(20);
  call('setVolumes', { effects: 1 });
  call('setVolumes', { music: 1 });

  // The station left running: songs, the ad break after every second, the ID after every third.
  frames(4 * 460, (i) => { taxi.v = 6 + 2 * Math.sin(i * 0.05); }, 0.25, 8);

  // The run ends: the engine goes, the city stays up under the card, the radio fades at the hint.
  taxi.crashed = true; taxi.v = 0;
  play('crash'); call('locoOff');
  frames(60);
  o.over = true;
  frames(120);
  call('fadeOutMusic', { seconds: 2.5 }); call('fadeOutMusic', { seconds: 2.5 });
  frames(200, () => {}, DT, 20);
  o.city = true;
  frames(60);
  o.city = false;

  // Play again on the same page, in the car; then quit to the title; then Play with no dash.
  taxi.crashed = false; o.over = false;
  call('newRun', { dash: true });
  frames(60 * 9, (i) => { if (i === 300) call('openDash'); });
  call('offAir');
  o.menu = true;
  frames(120);
  call('goOnAir', { dash: false });
  o.menu = false;
  frames(4 * 70, () => { taxi.v = 7; }, 0.25, 8);
  call('fadeOutMusic', {});
  frames(120);
  call('sample');
  return steps;
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

async function run(scriptPath) {
  const script = JSON.parse(readFileSync(scriptPath, 'utf8'));
  DURATIONS = script.durations;
  const store = new Map();
  const noop = () => {};
  globalThis.window = {
    AudioContext: AudioContextStub, __native: true, addEventListener: noop,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); } },
    location: { search: '' },
  };
  globalThis.document = { hidden: false, addEventListener: noop };
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  globalThis.fetch = async (url) => ({ ok: true, arrayBuffer: async () => ({ file: basename(String(url)).replace(/\.m4a$/, '') }) });

  const { createSfx } = await import('../src/game/sfx.js');
  const { makeRng } = await import('../src/util/rng.js');
  // Everything the module awaits resolves in microtasks; one turn of the loop lands all of it, so
  // each step's schedule is complete before the next step runs — as the synchronous Swift is.
  const settle = () => new Promise((r) => setImmediate(r));
  let sfx = null;
  const voices = {};
  for (const [n, step] of script.steps.entries()) {
    lines.push(JSON.stringify([ctxRef ? ctxRef.currentTime : 0, 'op', n, step.op]));
    switch (step.op) {
      case 'create':
        sfx = createSfx({ rng: makeRng(step.seed), menuMusic: step.menuMusic, menuSongs: step.menuSongs,
          radioFade: step.radioFade, radioSwell: step.radioSwell });
        break;
      case 'frame': sfx.update(step.dt, step.taxi, step.o); break;
      case 'advance': ctxRef.advance(step.dt); break;
      case 'play': {
        const voice = sfx.play(step.name, step.opts);
        if (step.as) voices[step.as] = voice;
        log('ret', voice ? voice.file : null);
        break;
      }
      case 'steer': sfx.steer(voices[step.voice], step.name, step.at); break;
      case 'release': sfx.release(voices[step.voice], step.tau); break;
      case 'locoOn': sfx.locoOn(); break;
      case 'locoOff': sfx.locoOff(); break;
      case 'still': sfx.still(); break;
      case 'hold': sfx.hold(step.on); break;
      case 'setMuted': sfx.setMuted(step.on); break;
      case 'toggleMuted': log('ret', sfx.toggleMuted()); break;
      case 'setVolumes': sfx.setVolumes({ effects: step.effects, music: step.music }); break;
      case 'duckMusic': sfx.duckMusic(step.on); break;
      case 'fadeOutMusic': if (step.seconds === undefined) sfx.fadeOutMusic(); else sfx.fadeOutMusic(step.seconds); break;
      case 'newRun': sfx.newRun({ dash: step.dash }); break;
      case 'offAir': sfx.offAir(); break;
      case 'goOnAir': sfx.goOnAir({ dash: step.dash }); break;
      case 'openDash': sfx.openDash(); break;
      case 'sample': {
        const s = sfx.state;
        log('state', s.muted, s.effects, s.music, s.ducked, s.musicOut, s.dashRadio, s.dashSongAt, s.ready,
          s.loaded, s.total, s.held, sfx.dashMusicSeconds(), s.radio.map((r) => [r.track, r.at]));
        const now = ctxRef.currentTime;
        for (const p of ctxRef.params) if (p.lively(now)) log('val', p.pid, p.valueAt(now));
        break;
      }
      default: throw new Error(`unknown step: ${step.op}`);
    }
    await settle();
  }
  process.stdout.write(lines.join('\n') + '\n');
}

// ---------------------------------------------------------------------------------------------
// The governor
// ---------------------------------------------------------------------------------------------

function buildGovernorScript() {
  // A deterministic stream of frame intervals: mulberry32, as util/rng.js.
  let a = 0x51ce6;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const cases = [];
  // Each case: a cap and a device ratio, then a run of phases `{ seconds, late, ms?, heat?, active?, reset? }`.
  const phases = [
    { seconds: 20, late: 0.01 },
    { seconds: 12, late: 0.2 },
    { seconds: 34, late: 0.0 },
    { seconds: 8, late: 0.3 },                     // a slip inside probation: the wait doubles
    { seconds: 70, late: 0.005 },
    { heat: 'fair', seconds: 10, late: 0.0 },
    { heat: 'serious', seconds: 10, late: 0.0 },
    { heat: 'bogus', seconds: 2, late: 0.0 },
    { seconds: 6, late: 0.25 },                    // slipping under a heat floor goes one further
    { heat: 'critical', seconds: 6, late: 0.0 },
    { heat: 'fair', seconds: 30, late: 0.0 },      // cooler, but not for long enough
    { heat: 'nominal', seconds: 70, late: 0.0 },
    { seconds: 3, late: 0.0, stall: true },        // the page away: not counted
    { seconds: 6, late: 0.5, active: false },      // paused frames are not counted
    { reset: true, seconds: 4, late: 0.0 },
    { seconds: 6, late: 1.0, ms: 40 },             // uniformly slow
    { seconds: 200, late: 0.0 },
  ];
  for (const [cap, dpr, target, lowCapSteps, thermal, enabled] of [
    [1.7, 3, 60, true, true, true],       // Regular on a phone: the default path
    [3, 3, 60, true, true, true],         // Ultra
    [2, 3, 60, true, true, true],
    [1.7, 3, 60, false, true, true],      // ?govfloor=classic
    [1.7, 3, 60, true, false, true],      // ?thermalgov=classic
    [1.7, 3, 30, true, true, true],       // the 30 fps cap
    [1, 1, 60, true, true, true],
    [1.7, 3, 60, true, true, false],      // ?governor=off
  ]) {
    const events = [];
    let now = 1000;
    for (const ph of phases) {
      if (ph.heat) events.push({ heat: ph.heat });
      if (ph.reset) events.push({ reset: true });
      if (ph.stall) { now += 2500; events.push({ t: now, active: true }); }
      const end = now + ph.seconds * 1000;
      const vsync = 1000 / target;
      while (now < end) {
        const dt = ph.ms ?? (rnd() < ph.late ? vsync * (2 + Math.floor(rnd() * 2)) : vsync);
        now += dt;
        events.push({ t: now, active: ph.active !== false });
      }
    }
    cases.push({ cap, dpr, target, lowCapSteps, thermal, enabled, events });
  }
  return { cases };
}

async function runGovernor(scriptPath) {
  const script = JSON.parse(readFileSync(scriptPath, 'utf8'));
  const { createGovernor } = await import('../src/game/governor.js');
  const out = [];
  for (const [n, c] of script.cases.entries()) {
    globalThis.devicePixelRatio = c.dpr;
    let ratio = Math.min(c.dpr, c.cap);
    const renderer = { setPixelRatio: (r) => { ratio = r; out.push(JSON.stringify(['set', n, r])); }, getPixelRatio: () => ratio };
    const gov = createGovernor({ renderer, budget: { pixelRatioCap: c.cap }, enabled: c.enabled, lowCapSteps: c.lowCapSteps,
      thermal: c.thermal, targetMs: () => 1000 / c.target, onChange: (why) => out.push(JSON.stringify(['change', n, why])) });
    for (const [i, e] of c.events.entries()) {
      if (e.heat) gov.heat(e.heat);
      else if (e.reset) gov.reset();
      else gov.frame(e.t, e.active);
      if (i % 50 === 0) out.push(JSON.stringify(['ratio', n, i, gov.ratio()]));
    }
    out.push(JSON.stringify(['end', n, gov.ratio()]));
  }
  process.stdout.write(out.join('\n') + '\n');
}

// ---------------------------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------------------------

function diff(aPath, bPath, tol = 1e-9) {
  const a = readFileSync(aPath, 'utf8').trim().split('\n');
  const b = readFileSync(bPath, 'utf8').trim().split('\n');
  let max = 0, bad = 0, numbers = 0;
  const same = (x, y, where) => {
    if (typeof x === 'number' && typeof y === 'number') {
      numbers++;
      const d = Math.abs(x - y);
      const rel = d / Math.max(1, Math.abs(x), Math.abs(y));
      if (rel > max) max = rel;
      return rel <= tol;
    }
    if (Array.isArray(x) && Array.isArray(y)) return x.length === y.length && x.every((v, i) => same(v, y[i], where));
    return x === y;
  };
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (!same(JSON.parse(a[i]), JSON.parse(b[i]), i)) {
      if (bad++ < 12) console.log(`line ${i + 1}:\n  web    ${a[i]}\n  native ${b[i]}`);
    }
  }
  if (a.length !== b.length) { bad++; console.log(`length: web ${a.length} lines, native ${b.length}`); }
  console.log(`${bad ? 'DIFFERENT' : 'same'}: ${n} lines, ${numbers} numbers, max difference ${max.toExponential(2)}${bad ? `, ${bad} lines differ` : ''}`);
  return bad === 0;
}

// ---------------------------------------------------------------------------------------------

if (flag('--script')) {
  writeFileSync(flag('--script'), JSON.stringify({ durations: readDurations(), steps: buildScript() }));
} else if (flag('--run')) {
  await run(flag('--run'));
} else if (flag('--governor-script')) {
  writeFileSync(flag('--governor-script'), JSON.stringify(buildGovernorScript()));
} else if (flag('--governor')) {
  await runGovernor(flag('--governor'));
} else if (flag('--diff')) {
  const i = args.indexOf('--diff');
  process.exit(diff(args[i + 1], args[i + 2]) ? 0 : 1);
} else if (flag('--all')) {
  const dir = join(ROOT, 'native/RocketRides/build/audio');
  mkdirSync(dir, { recursive: true });
  const self = fileURLToPath(import.meta.url);
  const node = (a, to) => writeFileSync(to, execFileSync(process.execPath, [self, ...a], { maxBuffer: 1 << 30 }));
  execFileSync(process.execPath, [self, '--script', join(dir, 'script.json')]);
  execFileSync(process.execPath, [self, '--governor-script', join(dir, 'governor.json')]);
  node(['--run', join(dir, 'script.json')], join(dir, 'web.jsonl'));
  node(['--governor', join(dir, 'governor.json')], join(dir, 'gweb.jsonl'));
  execFileSync('sh', [join(ROOT, 'native/RocketRides/tools/audiotrace/build.sh')], { stdio: 'inherit' });
  const bin = join(dir, 'audiotrace');
  const mix = join(ROOT, 'assets/audio/mix.json');
  writeFileSync(join(dir, 'native.jsonl'), execFileSync(bin, ['sfx', join(dir, 'script.json'), mix], { maxBuffer: 1 << 30 }));
  writeFileSync(join(dir, 'gnative.jsonl'), execFileSync(bin, ['governor', join(dir, 'governor.json')], { maxBuffer: 1 << 30 }));
  const ok1 = diff(join(dir, 'web.jsonl'), join(dir, 'native.jsonl'));
  const ok2 = diff(join(dir, 'gweb.jsonl'), join(dir, 'gnative.jsonl'));
  // The haptic events: the names util/haptics.js accepts are the names Platform/HapticPatterns.swift answers.
  const src = readFileSync(join(ROOT, 'src/util/haptics.js'), 'utf8');
  const web = [...new Set(/const EVENTS = new Set\(\[([\s\S]*?)\]\);/.exec(src)[1].match(/'[a-z-]+'/g).map((s) => s.slice(1, -1)))].sort();
  const native = execFileSync(bin, ['haptics']).toString().trim().split('\n').map((l) => JSON.parse(l));
  const ok3 = JSON.stringify(web) === JSON.stringify(native.map((l) => l[0]));
  console.log(`${ok3 ? 'same' : 'DIFFERENT'}: ${web.length} haptic events`);
  for (const l of native) console.log(`  ${l.join(' ')}`);
  process.exit(ok1 && ok2 && ok3 ? 0 : 1);
} else {
  console.log('usage: see the top of tools/audiotrace.mjs');
}
