// The web half of the modes parity check (docs/native.md): the game-mode and run-flow logic run
// under node through scripted sequences, printing every output, for diffing against the Swift port
// (native/RocketRides/tools/modestrace/).
//
//   node tools/modestrace.mjs > web.txt
//   native/RocketRides/tools/modestrace/build.sh && native/RocketRides/build/modes/modestrace > native.txt
//   node tools/modestrace.mjs --diff web.txt native.txt
//
// Three parts, each the web's own code:
//   A. the pure modules, imported as they are (days, progress, highscores, settings, locostash,
//      rideshare, gamecenter, recovery);
//   B. the modules that are mostly DOM (shiftbar, daycard, backstory, tutorial, newmove, runend),
//      run on a fake DOM with virtual timers, with game/speech.js swapped for a scripted bubble;
//   C. the run flow, which on the web is closures in src/main.js: those functions are cut out of
//      main.js by name and run unmodified inside a scope whose every other name is a stub.
//
// A line is a tag and tab-separated `key=value` fields. `--diff` compares numbers to 1e-9 and
// everything else exactly.

import './nativecity.mjs';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------------------------
// --diff
if (process.argv[2] === '--diff') {
  const [a, b] = [process.argv[3], process.argv[4]].map((f) => readFileSync(f, 'utf8').split('\n'));
  let bad = 0;
  let worst = 0;
  let numbers = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const fa = (a[i] ?? '').split('\t');
    const fb = (b[i] ?? '').split('\t');
    let same = fa.length === fb.length;
    for (let k = 0; same && k < fa.length; k++) {
      if (fa[k] === fb[k]) continue;
      const [ka, va] = [fa[k].slice(0, fa[k].indexOf('=') + 1), fa[k].slice(fa[k].indexOf('=') + 1)];
      const [kb, vb] = [fb[k].slice(0, fb[k].indexOf('=') + 1), fb[k].slice(fb[k].indexOf('=') + 1)];
      const [na, nb] = [Number(va), Number(vb)];
      if (ka !== kb || va === '' || vb === '' || !Number.isFinite(na) || !Number.isFinite(nb)) { same = false; break; }
      numbers += 1;
      worst = Math.max(worst, Math.abs(na - nb));
      if (Math.abs(na - nb) > 1e-9) same = false;
    }
    if (!same) {
      bad += 1;
      if (bad <= 12) console.log(`line ${i + 1}\n  web    ${a[i]}\n  native ${b[i]}`);
    }
  }
  console.log(`${Math.max(a.length, b.length)} lines, ${bad} differ; ${numbers} numeric fields not byte-equal, max |diff| ${worst}`);
  process.exit(bad ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------
// Output
const lines = [];
const show = (v) => (v === null ? 'null' : v === undefined ? 'undefined' : String(v));
function out(tag, fields = {}) {
  lines.push([tag, ...Object.entries(fields).map(([k, v]) => `${k}=${show(v)}`)].join('\t'));
}

// ---------------------------------------------------------------------------------------------
// Virtual time: setTimeout, performance.now, requestAnimationFrame.
const V = {
  now: 0, nextId: 1, timers: [], rafs: [],
  setTimeout(fn, ms = 0) { const id = V.nextId++; V.timers.push({ id, at: V.now + Math.max(0, ms), fn }); return id; },
  clearTimeout(id) { V.timers = V.timers.filter((t) => t.id !== id); },
  advanceTo(to) {
    for (;;) {
      let pick = -1;
      V.timers.forEach((t, k) => { if (t.at <= to && (pick < 0 || t.at < V.timers[pick].at)) pick = k; });
      if (pick < 0) break;
      const [t] = V.timers.splice(pick, 1);
      V.now = Math.max(V.now, t.at);
      t.fn();
    }
    V.now = Math.max(V.now, to);
  },
  frame() { const run = V.rafs; V.rafs = []; for (const r of run) r.fn(V.now); },
  reset() { V.now = 0; V.timers = []; V.rafs = []; },
};
globalThis.setTimeout = (fn, ms) => V.setTimeout(fn, ms);
globalThis.clearTimeout = (id) => V.clearTimeout(id);
globalThis.requestAnimationFrame = (fn) => { const id = V.nextId++; V.rafs.push({ id, fn }); return id; };
globalThis.cancelAnimationFrame = (id) => { V.rafs = V.rafs.filter((r) => r.id !== id); };
Object.defineProperty(globalThis, 'performance', { value: { now: () => V.now }, configurable: true });

// ---------------------------------------------------------------------------------------------
// A store, as localStorage.
function memoryStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => [...map.entries()].map(([k, v]) => `${k}:${v}`).join(' | '),
  };
}

// ---------------------------------------------------------------------------------------------
// A fake DOM: enough of an element for the modules above to build and drive their screens.
const domLog = [];              // what the trace wants to hear about, in order
let still = false;              // prefers-reduced-motion
const WATCH = new Set(['run-end-continue', 'score-entry', 'score-board']);
function matches(el, sel) {
  const clean = sel.replace(/:not\([^)]*\)/g, '');
  const nots = [...sel.matchAll(/:not\(\.([\w-]+)\)/g)].map((m) => m[1]);
  if (clean === '*') return true;
  const tag = clean.match(/^[\w-]+/)?.[0];
  const id = clean.match(/#([\w-]+)/)?.[1];
  const classes = [...clean.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
  const attr = clean.match(/\[([\w-]+)\]/)?.[1];
  if (tag && el.tag !== tag) return false;
  if (id && el.id !== id) return false;
  if (attr && !(attr in el.attrs)) return false;
  return classes.every((c) => el.classList.contains(c)) && !nots.some((c) => el.classList.contains(c));
}
class FE {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.listeners = {};
    this.id = ''; this.hidden = false; this.text = ''; this.dataset = {}; this.value = ''; this.disabled = false;
    this.adds = {}; this.animations = [];
    const set = new Set();
    const self = this;
    this.classList = {
      add: (...n) => { for (const c of n) { set.add(c); self.adds[c] = (self.adds[c] ?? 0) + 1; } },
      remove: (...n) => { for (const c of n) set.delete(c); },
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) { set.add(c); self.adds[c] = (self.adds[c] ?? 0) + 1; } else set.delete(c);
        return on;
      },
      contains: (c) => set.has(c),
      list: () => [...set],
    };
    const props = {};
    this.style = new Proxy({ setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; }, getPropertyValue: (k) => props[k] ?? '' },
      { get: (t, k) => (k in t ? t[k] : props[k] ?? ''), set: (t, k, v) => { props[k] = v; return true; } });
    this.offsetWidth = 100; this.offsetHeight = 40; this.offsetTop = 0; this.clientWidth = 300; this.clientHeight = 200;
    this.selectionStart = 0; this.selectionEnd = 0;
  }
  get className() { return this.classList.list().join(' '); }
  set className(v) { for (const c of this.classList.list()) this.classList.remove(c); for (const c of String(v).split(/\s+/).filter(Boolean)) this.classList.add(c); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text; }
  set textContent(v) { this.children = []; this.text = String(v); }
  get innerHTML() { return this.html ?? ''; }
  set innerHTML(v) { this.children = []; this.text = ''; this.html = String(v); parseHTML(this, this.html); }
  get firstElementChild() { return this.children[0] ?? null; }
  get lastElementChild() { return this.children[this.children.length - 1] ?? null; }
  get childElementCount() { return this.children.length; }
  get isConnected() { return true; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = v; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  attach(node) {
    if (!(node instanceof FE)) { const t = new FE('#text'); t.text = String(node); node = t; }
    node.parent?.detach(node);
    node.parent = this;
    this.children.push(node);
    for (const c of node.classList.list()) if (WATCH.has(c)) domLog.push({ at: V.now, what: c, node });
  }
  detach(node) { this.children = this.children.filter((c) => c !== node); node.parent = null; }
  append(...nodes) { for (const n of nodes) this.attach(n); }
  replaceChildren(...nodes) { for (const c of [...this.children]) this.detach(c); this.text = ''; for (const n of nodes) this.attach(n); }
  remove() { this.parent?.detach(this); }
  replaceWith(node) { const p = this.parent; if (!p) return; const at = p.children.indexOf(this); this.parent = null; node.parent = p; p.children[at] = node; }
  contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
  cloneNode() { const c = new FE(this.tag); c.className = this.className; return c; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) {
    const out = [];
    for (const part of sel.split(',').map((s) => s.trim())) {
      const chain = part.split(/\s+/);
      for (const el of this.all()) {
        if (!matches(el, chain[chain.length - 1])) continue;
        let ok = true;
        let from = el.parent;
        for (let k = chain.length - 2; k >= 0 && ok; k--) {
          while (from && !matches(from, chain[k])) from = from.parent;
          if (!from) ok = false; else from = from.parent;
        }
        if (ok && !out.includes(el)) out.push(el);
      }
    }
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) { for (let n = this; n; n = n.parent) if (matches(n, sel)) return n; return null; }
  addEventListener(type, fn, opts) {
    (this.listeners[type] ??= []).push(fn);
    opts?.signal?.addEventListener('abort', () => this.removeEventListener(type, fn));
  }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  fire(type, event = {}) {
    const ev = { type, target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...event };
    for (const fn of [...(this.listeners[type] ?? [])]) fn(ev);
  }
  animate(keyframes, opts = {}) {
    const total = (opts.delay ?? 0) + (typeof opts === 'number' ? opts : opts.duration ?? 0);
    const anim = { onfinish: null, done: false, el: this };
    const end = () => { if (anim.done) return; anim.done = true; anim.onfinish?.(); };
    const id = V.setTimeout(end, total);
    anim.finish = () => { V.clearTimeout(id); end(); };
    anim.cancel = () => { V.clearTimeout(id); anim.done = true; };
    this.animations.push(anim);
    for (const c of this.classList.list()) domLog.push({ at: V.now, what: `animate:${c}`, node: this });
    return anim;
  }
  getAnimations({ subtree = false } = {}) {
    const mine = this.animations.filter((a) => !a.done);
    return subtree ? [...mine, ...this.all().flatMap((c) => c.animations.filter((a) => !a.done))] : mine;
  }
  getBoundingClientRect() { return { width: 200, height: 60, left: 0, top: 0 }; }
  focus() { fakeDocument.activeElement = this; this.fire('focus'); }
  setSelectionRange() {}
  scrollIntoView() {}
}
// `innerHTML = '<span class="a">x</span>…'`: tags, attributes, text and nesting; nothing cleverer.
function parseHTML(root, html) {
  const stack = [root];
  for (const m of html.matchAll(/<\/([\w-]+)>|<([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    if (m[2]) {
      const el = new FE(m[2]);
      for (const a of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.setAttribute(a[1], a[2] ?? '');
      el.parent = top; top.children.push(el);
      if (!m[4]) stack.push(el);
      continue;
    }
    if (m[5].trim() && top !== root) { if (!top.children.length) top.text += m[5]; }
  }
}
const registry = new Map();     // getElementById
const fakeDocument = {
  body: new FE('body'),
  activeElement: null,
  createElement: (tag) => new FE(tag),
  createElementNS: (ns, tag) => new FE(tag),
  getElementById: (id) => registry.get(id) ?? null,
  querySelector: (sel) => fakeDocument.body.querySelector(sel),
  querySelectorAll: (sel) => fakeDocument.body.querySelectorAll(sel),
  createTreeWalker: (node) => { domLog.push({ at: V.now, what: 'treewalker', node }); return { nextNode: () => null }; },
};
const windowListeners = {};
const page = memoryStore();
const session = memoryStore();
const fakeWindow = {
  innerWidth: 852, innerHeight: 393,
  localStorage: page, sessionStorage: session,
  location: { search: '', href: 'http://localhost/', replace: (url) => domLog.push({ at: V.now, what: `replace:${url}` }) },
  addEventListener: (type, fn, opts) => {
    (windowListeners[type] ??= []).push(fn);
    opts?.signal?.addEventListener('abort', () => fakeWindow.removeEventListener(type, fn));
  },
  removeEventListener: (type, fn) => { windowListeners[type] = (windowListeners[type] ?? []).filter((f) => f !== fn); },
  matchMedia: () => ({ matches: still }),
  devicePixelRatio: 3,
};
const fireWindow = (type, event = {}) => {
  const ev = { type, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...event };
  for (const fn of [...(windowListeners[type] ?? [])]) fn(ev);
};
globalThis.window = fakeWindow;
globalThis.document = fakeDocument;
globalThis.localStorage = page;
globalThis.location = fakeWindow.location;
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.getComputedStyle = () => ({ opacity: '1' });

// ---------------------------------------------------------------------------------------------
// The scripted speech bubble that stands in for game/speech.js (the Swift side has the same one):
// a line takes 0.026 s a character to type, `pace` can only slow it, a tap finishes it or dismisses.
const speechLog = [];
globalThis.__speech = {
  createSpeech(root, { typing = false, onDismiss = () => {} } = {}) {
    const card = new FE('div'); card.className = 'speech-card';
    const text = new FE('div'); text.className = 'speech-text';
    root.append(card, text);
    let open = false;
    let left = 0;
    const b = {
      root, media: null,
      isOpen: () => open,
      isTyping: () => open && left > 0,
      show(title, line, at, media = null, { tag = true } = {}) {
        speechLog.push(`show|${title}|${line}|${tag}`);
        b.media = media;
        open = true;
        left = typing ? line.length * 0.026 : 0;
      },
      hide() { if (open) speechLog.push('hide'); open = false; },
      tap() {
        if (!typing || !open) return false;
        if (left > 0) { left = 0; return true; }
        onDismiss();
        return true;
      },
      pace(seconds) { speechLog.push(`pace|${seconds}`); left = Math.max(left, seconds); },
      update(dt) { if (open) left = Math.max(0, left - dt); },
    };
    globalThis.__speech.last = b;
    return b;
  },
};

// Import a web module with `./speech.js` swapped for the bubble above. The source is otherwise the
// file's own: every other relative import is pointed back at src/game/.
const tmp = mkdtempSync(join(tmpdir(), 'modestrace-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
async function importPatched(name) {
  let src = readFileSync(join(ROOT, 'src/game', `${name}.js`), 'utf8');
  const speech = "import { createSpeech } from './speech.js';";
  if (!src.includes(speech)) throw new Error(`NO MATCH: ${name}.js does not import speech.js as expected`);
  src = src.replace(speech, 'const { createSpeech } = globalThis.__speech;');
  src = src.replace(/from '(\.\.?\/[^']+)'/g, (m, rel) => `from '${pathToFileURL(resolve(ROOT, 'src/game', rel)).href}'`);
  const file = join(tmp, `${name}.mjs`);
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}

// =============================================================================================
// A. The pure modules
// =============================================================================================
const days = await import('../src/game/days.js');
const progress = await import('../src/game/progress.js');
const highscores = await import('../src/game/highscores.js');
const settingsMod = await import('../src/game/settings.js');
const locostash = await import('../src/game/locostash.js');
const rideshare = await import('../src/game/rideshare.js');
const gamecenter = await import('../src/util/gamecenter.js');
const recovery = await import('../src/game/recovery.js');
const { formatMult } = await import('../src/game/combometer.js');

{ // days
  const store = memoryStore();
  const week = (tag) => { const w = days.loadWeek(store); out(tag, { day: w.day, bank: w.bank, weeks: w.weeks, raw: store.getItem('simtaxi.days'), snow: days.snowDayAtBoot('', store) }); };
  week('days.fresh');
  for (const [index, earned] of [[0, 180], [1, 260], [2, -40], [3, 455.5], [3, 400], [1, 300]]) {
    const s = days.clearDay(store, index, earned);
    out('days.clear', { index, earned, day: s.day, bank: s.bank, weeks: s.weeks });
    week('days.week');
  }
  for (const raw of ['{"day":7,"bank":-5,"weeks":"x"}', 'not json', '{"day":1.5,"bank":"9"}', '{"day":2}', '[1,2]', 'null', '{"day":-3,"bank":12.25,"weeks":4}', '']) {
    store.setItem('simtaxi.days', raw);
    week('days.corrupt');
  }
  store.setItem('simtaxi.days', '{"day":2,"bank":0,"weeks":0}');
  store.setItem('simtaxi.mode', 'arcade');
  week('days.arcade');
  store.setItem('simtaxi.mode', 'story');
  week('days.story');
  days.resetWeek(store);
  week('days.reset');
  out('days.none', { day: days.loadWeek(null).day, cleared: days.clearDay(null, 0, 50).day, snow: days.snowDayAtBoot('', null) });
  out('days.target', { a: days.madeTarget(150, 150), b: days.madeTarget(149, 150), c: days.madeTarget(0, null) });
  out('days.keys', { fri: days.dayByKey('fri'), mon: days.dayByKey('mon'), none: days.dayByKey('tue'), nul: days.dayByKey(null) });
  for (const d of days.DAYS) out('days.day', d);
}

{ // progress
  const storage = memoryStore();
  const sess = memoryStore();
  const flag = progress.createSeenFlag({ storage, key: 'k.seen' });
  out('seen', { get: flag.get() });
  flag.set();
  out('seen', { get: flag.get(), raw: storage.getItem('k.seen'), again: progress.createSeenFlag({ storage, key: 'k.seen' }).get() });
  const demo = progress.createDemo({ storage, session: sess, search: '' });
  const heard = [];
  const off = demo.onChange((on) => heard.push(on));
  out('demo', { on: demo.on(), forced: demo.forced(), revealed: demo.revealed() });
  demo.set(true);
  out('demo', { on: demo.on(), raw: storage.getItem('simTaxi.demo'), revealed: demo.revealed(), heard: heard.join(',') });
  const shy = progress.createSeenFlag({ storage, key: 'k.shy', demo });
  shy.set();
  out('seen.demo', { get: shy.get(), raw: storage.getItem('k.shy') });
  const earned = progress.createUnlockFlag({ storage, key: 'k.earn', demo });
  out('unlock.demo', { get: earned.get() });
  earned.set();
  out('unlock.demo', { get: earned.get(), raw: storage.getItem('k.earn') });
  demo.set(false);
  off();
  demo.set(false);
  out('demo', { on: demo.on(), raw: storage.getItem('simTaxi.demo'), heard: heard.join(','), shy: shy.get(), earned: earned.get() });
  earned.set();
  out('unlock', { get: earned.get(), raw: storage.getItem('k.earn') });
  demo.reveal();
  out('demo.row', { revealed: demo.revealed(), raw: storage.getItem('simTaxi.demo.row') });
  demo.conceal();
  out('demo.row', { revealed: demo.revealed(), raw: storage.getItem('simTaxi.demo.row') });
  for (let k = 0; k < 5; k++) out('demo.rotate', { item: demo.rotate(['a', 'b', 'c']), raw: sess.getItem('simTaxi.demo.turn.card') });
  out('demo.rotate', { item: demo.rotate(['a', 'b'], 'move'), empty: demo.rotate([], 'move'), raw: sess.getItem('simTaxi.demo.turn.move') });
  sess.setItem('simTaxi.demo.turn.card', 'junk');
  out('demo.rotate', { item: demo.rotate(['a', 'b', 'c']) });
  for (const search of ['?demo', '?demo=off', '?demo=1']) {
    const d = progress.createDemo({ storage, session: sess, search });
    out('demo.url', { search, on: d.on(), forced: d.forced(), revealed: d.revealed() });
  }
  storage.setItem('simTaxi.demo', '1');
  const again = progress.createDemo({ storage, session: sess, search: '' });
  out('demo.saved', { on: again.on(), revealed: again.revealed() });
  storage.removeItem('simTaxi.demo.row');
  out('demo.saved', { revealed: progress.createDemo({ storage, session: sess, search: '' }).revealed() });
  const none = progress.createSeenFlag({ storage: null, key: 'x' });
  none.set();
  out('seen.nostore', { get: none.get() });
}

{ // highscores
  let clock = 1765700000000;
  const realNow = Date.now;
  Date.now = () => (clock += 1000);
  const store = memoryStore();
  const rows = (list) => list.map((e) => `${e.id}/${e.name}/${e.cash}/${e.fares}/${e.seconds}/${e.shift}/${e.at}`).join(' ');
  const record = (run, table) => {
    const r = highscores.recordRun(run, store, table);
    out('scores.record', { cash: run.cash, rank: r.rank, id: r.id, entries: rows(r.entries) });
    return r;
  };
  out('scores.empty', { n: highscores.loadScores(store).length, last: highscores.lastName(store) });
  const first = record({ cash: 100, fares: 4, seconds: 91.4, shift: 'Busy' });
  out('scores.name', { entries: rows(first.setName('tw')), last: highscores.lastName(store) });
  const tie = record({ cash: 100, fares: 5, seconds: 80 });
  record({ cash: 250, fares: 9, seconds: 200.5, shift: 'Rush Hour' });
  record({ cash: 50, fares: 1, seconds: 30 });
  record({ cash: 60.6, fares: 2, seconds: 40 });
  record({ cash: 70, fares: 2, seconds: 44 });
  const missed = record({ cash: 10, fares: 1, seconds: 9 });
  out('scores.missed', { entries: rows(missed.setName('zzz')), last: highscores.lastName(store) });
  out('scores.name', { entries: rows(tie.setName('')), last: highscores.lastName(store) });
  out('scores.name', { entries: rows(tie.setName('zz!9x')), last: highscores.lastName(store) });
  out('scores.name', { entries: rows(tie.setName('  ')), last: highscores.lastName(store) });
  out('scores.raw', { raw: store.getItem('simtaxi.scores.v1') });
  record({ cash: 100, fares: 1, seconds: 1 });
  record({ cash: NaN, fares: 1, seconds: 1 });
  record({ cash: -5, fares: 1.5, seconds: 2.5 }, highscores.SHIFT_TABLE);
  record({ cash: 0, fares: 0, seconds: 0 }, highscores.SHIFT_TABLE);
  out('scores.raw', { raw: store.getItem(highscores.SHIFT_TABLE) });
  for (const raw of ['{bad', '{"v":1}', '{"v":1,"entries":"x"}', '[]',
    '{"v":1,"entries":[{"cash":5,"fares":1,"seconds":2},{"cash":"5","fares":1,"seconds":2},null,7,{"id":"abc","name":"q-r","cash":9.5,"fares":2,"seconds":3,"shift":7,"at":"x"},{"id":"t1","name":"","cash":9.5,"fares":2.5,"seconds":-3,"at":12},{"id":"t2","name":"lowercase","cash":10,"fares":0,"seconds":0,"shift":"A very long shift name indeed, too long"}]}']) {
    store.setItem('simtaxi.scores.v1', raw);
    out('scores.load', { entries: rows(highscores.loadScores(store)) });
  }
  highscores.clearScores(store);
  out('scores.cleared', { n: highscores.loadScores(store).length, raw: store.getItem('simtaxi.scores.v1') });
  const none = highscores.recordRun({ cash: 5, fares: 1, seconds: 1 }, null);
  out('scores.nostore', { rank: none.rank, n: none.entries.length, named: rows(none.setName('abc')) });
  for (const raw of ['abc', 'a b', 'ab1cd', '', '!!', 'é9z', 42]) out('scores.norm', { name: highscores.normaliseName(raw) });
  Date.now = realNow;
}

{ // settings
  const storage = memoryStore();
  const s = settingsMod.createSettings({ storage });
  let heard = 0;
  const off = s.onChange(() => { heard += 1; });
  out('settings', { get: JSON.stringify(s.get()), raw: storage.getItem('simTaxi.settings') });
  for (const partial of [{ music: 0.5 }, { joystick: false }, { joystick: false, joystickPicked: true }, { quality: 'ultra' },
    { quality: 'bogus' }, { music: 7, effects: -1 }, { difficulty: 'hard', tips: false }, { difficulty: 'nope' }, { music: NaN }]) {
    const got = s.set(partial);
    const q = settingsMod.qualityOf(got);
    out('settings.set', { got: JSON.stringify(got), raw: storage.getItem('simTaxi.settings'), q: `${q.label}/${q.resolution}/${q.frameRate}`, heard });
  }
  off();
  s.set({ haptics: false });
  out('settings.launch', { launch: JSON.stringify(s.atLaunch()), heard });
  for (const raw of ['{"music":"loud","effects":0.25,"tips":"yes","quality":"ultra","difficulty":"hard","joystick":false,"comboHaptics":false}',
    '{bad json', '[]', '{"joystick":false,"joystickPicked":true,"bigCity":true,"music":0,"effects":1e-7}', 'null', '7', '']) {
    storage.setItem('simTaxi.settings', raw);
    out('settings.load', { get: JSON.stringify(settingsMod.createSettings({ storage }).get()) });
  }
  out('settings.nostore', { get: JSON.stringify(settingsMod.createSettings({ storage: null }).set({ music: 0.25 })) });
}

{ // locostash
  const store = memoryStore();
  const save = (json) => out('loco.save', { ok: locostash.saveLocoTuning(JSON.parse(json), store), raw: store.getItem('simtaxi.loco.v1'), load: JSON.stringify(locostash.loadLocoTuning(store)) });
  save('{"kick":1.2,"sway":0,"chop":-1,"speed":"2","junk":5,"brake":0,"fade":0.35}');
  save('{}');
  save('{"sway":0}');
  save('{"overdriveSpeed":true,"accel":null,"chopWave":" 4.5 ","swayWave":"x"}');
  save('7');
  for (const raw of ['garbage', '{"kick":null,"sway":"0","fade":true}', '[]', '']) {
    store.setItem('simtaxi.loco.v1', raw);
    out('loco.load', { load: JSON.stringify(locostash.loadLocoTuning(store)) });
  }
  out('loco.clear', { ok: locostash.clearLocoTuning(store), raw: store.getItem('simtaxi.loco.v1'), none: JSON.stringify(locostash.loadLocoTuning(null)) });
}

{ // rideshare
  const share = rideshare.createRideShare();
  const say = (what) => out('share', { what, share: share.state.share, pulls: share.state.pulls, fleet: share.fleet(), gap: share.spawnGap() });
  say('start');
  for (const step of [1, 1, 2.5, 'r', 'r', 'r', 'r', 'r', 'r', 0.5, 4, 4, 4, 4, 'r']) {
    if (step === 'r') share.roboDelivered(); else share.youDelivered(step);
    say(step);
  }
  share.reset();
  say('reset');
  for (const v of [-1, 0, 0.39, 0.4, 0.7, 1, 2]) out('share.fn', { v, fleet: rideshare.fleetFor(v), gap: rideshare.spawnGapFor(v) });
}

{ // gamecenter
  const posted = [];
  out('gc', { early: gamecenter.submitArcadeScore(50), ready: gamecenter.gameCenterReady() });
  fakeWindow.__native = true;
  fakeWindow.webkit = { messageHandlers: { gamecenter: { postMessage: (m) => posted.push(JSON.stringify(m)) } } };
  const heard = [];
  gamecenter.onGameCenterChange((on) => heard.push(on));
  gamecenter.initGameCenter();
  out('gc', { posted: posted.join(' '), ready: gamecenter.gameCenterReady(), show: gamecenter.showGameCenterBoard() });
  fakeWindow.__gameCenterState(true);
  fakeWindow.__gameCenterState(true);
  for (const cash of [123.9, 0, -5, 0.99, NaN, 4000]) out('gc.submit', { cash, sent: gamecenter.submitArcadeScore(cash) });
  out('gc', { show: gamecenter.showGameCenterBoard(), posted: posted.join(' '), heard: heard.join(',') });
  fakeWindow.__gameCenterState(false);
  out('gc', { ready: gamecenter.gameCenterReady(), sent: gamecenter.submitArcadeScore(10), show: gamecenter.showGameCenterBoard(), heard: heard.join(',') });
  delete fakeWindow.__native;
}

{ // recovery
  for (const start of [{ pixelRatioCap: 2, shadowMapSize: 2048, safe: false }, { pixelRatioCap: 1, shadowMapSize: 4096, safe: true }, { pixelRatioCap: 1, shadowMapSize: 512, safe: true }]) {
    const budget = { ...start };
    let lose = null;
    const notices = [];
    domLog.length = 0;
    recovery.attachContextRecovery({
      renderer: { domElement: { addEventListener: (type, fn) => { lose = fn; } }, setPixelRatio() {} },
      sun: null, budget, onNotice: (text) => notices.push(text),
    });
    for (let k = 0; k < 3; k++) {
      notices.length = 0;
      lose();
      out('recovery', { notice: notices.join('+'), dpr: budget.pixelRatioCap, shadows: budget.shadowMapSize, reload: domLog.some((d) => d.what.startsWith('replace:') && d.what.includes('safe=1')) });
      domLog.length = 0;
    }
  }
}

// =============================================================================================
// B. The screens, on the fake DOM
// =============================================================================================
{ // shiftbar
  const { createShiftBar } = await import('../src/game/shiftbar.js');
  const el = new FE('div');
  const bar = createShiftBar(el);
  const say = () => {
    const taxi = el.querySelector('.shift-bar-taxi');
    out('shiftbar', {
      label: el.querySelector('.shift-bar-label').textContent, brk: el.classList.contains('is-break'), aria: el.getAttribute('aria-label'),
      notches: el.querySelectorAll('.shift-bar-notch').map((n) => n.style.left).join(','), pct: el.querySelector('.shift-bar-fill').style.width,
      hops: taxi.adds['is-hop'] ?? 0, snaps: el.adds['is-snap'] ?? 0,
    });
  };
  for (const set of [{ shift: 1, done: 0, quota: 3 }, { shift: 1, done: 1, quota: 3 }, { shift: 1, done: 1, quota: 3 }, { shift: 1, done: 2, quota: 3 },
    { shift: 2, done: 3, quota: 3, breakSecs: 20 }, { shift: 2, done: 3, quota: 3, breakSecs: 19 }, { shift: 2, done: 0, quota: 4 },
    { shift: 2, done: 1, quota: 4 }, { shift: 2, done: 9, quota: 4 }, { shift: 7, done: 3, quota: 8 }, { shift: 1, done: 0, quota: 0 }, { shift: 1, done: 0, quota: 1 }]) {
    bar.set(set);
    say();
  }
  bar.reset();
  bar.set({ shift: 1, done: 0, quota: 3 });
  say();
}

{ // daycard
  const { showDayCard } = await import('../src/game/daycard.js');
  V.reset();
  const body = fakeDocument.body;
  let done = 0;
  const say = (card) => out('daycard', {
    t: V.now, up: body.children.includes(card), out: card.classList.contains('is-out'), compact: card.classList.contains('is-compact'),
    word: card.querySelector('.day-card-word').textContent, sub: card.querySelector('.day-card-sub')?.textContent ?? null, done,
  });
  showDayCard(body, 'Friday', () => { done += 1; }, null);
  const a = body.lastElementChild;
  for (const t of [0, 1000, 1879, 1880, 2299, 2300, 5000]) { V.advanceTo(t); say(a); }
  showDayCard(body, 'Shift 2', () => { done += 1; }, '4 riders', { compact: true });
  const b = body.lastElementChild;
  V.advanceTo(5500);
  b.fire('pointerdown');
  b.fire('pointerdown');
  for (const t of [5500, 5919, 5920, 8000]) { V.advanceTo(t); say(b); }
  const c = showDayCard(body, 'Sunday', null, 'Snow Day');
  const cEl = body.lastElementChild;
  say(cEl);
  c.close();
  say(cEl);
}

// Flush what the bubble and the DOM logged since the last flush, as trace lines.
function flush(tag) {
  for (const s of speechLog.splice(0)) out(`${tag}.bubble`, { t: V.now, what: s });
}

{ // backstory
  V.reset();
  page.removeItem('simTaxi.backstorySeen');
  const backstory = await importPatched('backstory');
  out('backstory.wants', { once: backstory.wantsBackstory(), always: backstory.wantsBackstory('always'), classic: backstory.wantsBackstory('classic'),
    mode: backstory.backstoryMode(), modeAlways: backstory.backstoryMode({ always: true }), floor: backstory.storyDockFloor(393) });
  const seconds = [2.0, 4.5, null, 5.0];
  const voices = [];
  const speak = (i) => {
    // The first line's recording is not ready for the first 0.3 s (the sound is still unlocking).
    if (seconds[i] === null || (i === 0 && V.now < 300)) return null;
    const until = V.now + seconds[i] * 1000;
    out('backstory.voice', { t: V.now, line: i });
    return { seconds: seconds[i], stop: () => out('backstory.hush', { t: V.now, line: i }), ended: () => V.now >= until };
  };
  const screen = new FE('div');
  let finished = false;
  backstory.tellBackstory(screen, { done: () => { finished = true; out('backstory.done', { t: V.now }); }, speak });
  const layer = screen.lastElementChild;
  flush('backstory');
  const taps = new Set([1000, 1500, 12000, 19000, 19050, 26000, 26100, 26200]);
  domLog.length = 0;
  for (let t = 50; t <= 27000 && !finished; t += 50) {
    V.advanceTo(t);
    if (taps.has(t)) { layer.fire('click'); out('backstory.tap', { t }); }
    V.frame();
    flush('backstory');
    for (const d of domLog.splice(0)) {
      if (d.what === 'treewalker') out('backstory.punch', { t });
      if (d.what === 'animate:speech-card') out('backstory.nudge', { t });
    }
  }
  out('backstory.wants', { once: backstory.wantsBackstory(), always: backstory.wantsBackstory('always'), seen: page.getItem('simTaxi.backstorySeen') });
  // Escape: the whole story over at once.
  V.reset();
  const again = backstory.tellBackstory(new FE('div'), { done: () => out('backstory.done', { t: V.now }), lines: ['One.', 'Two.'] });
  flush('backstory');
  V.advanceTo(100); V.frame();
  again.finish();
  again.finish();
  flush('backstory');
}

{ // tutorial
  registry.set('coach', new FE('div'));
  registry.set('spotlight', new FE('div'));
  const tutorialMod = await importPatched('tutorial');
  const body = fakeDocument.body;
  const spot = registry.get('spotlight');
  const run = (name, script) => {
    V.reset();
    for (const c of ['coach-open', 'spotlight-on', 'coach-boost']) body.classList.remove(c);
    for (const k of ['--sx', '--sy', '--r0', '--r1']) spot.style.removeProperty(k);
    let time = 0;
    let glide = 0;
    const camLog = [];
    const taxi = { x: 3, z: -4 };
    const controller = {
      state: { target: { x: 1, z: 2 } },
      glideTo(x, z) { camLog.push(`glideTo|${x}|${z}`); glide = 0.6; },
      isGliding: () => glide > 0,
      followXZ(x, z, dt, rate, aspect) { camLog.push(`follow|${x}|${z}|${rate}|${aspect}`); },
      updateGlide(dt) { glide = Math.max(0, glide - dt); return glide > 0; },
    };
    const running = [];
    const tut = tutorialMod.createTutorial({
      controller, aspect: () => 2.17, isNarrow: () => script.narrow ?? false, taxi,
      project: (x, y, z) => ({ x: 400 + x * 7.7 - z * 3.1, y: 200 - y * 5 + z * 2.2 }), pixelsPerUnit: () => 7.7,
      waitingFare: () => (time >= (script.fareAt ?? 0.5) ? { id: 1 } : null), fareLocation: () => ({ x: 20, z: -10 }),
      isDispatched: () => time >= (script.dispatchAt ?? Infinity), hasDelivered: () => time >= (script.deliverAt ?? Infinity),
      boostHeld: () => time >= (script.boostAt ?? Infinity), isOver: () => time >= (script.overAt ?? Infinity),
      isBlocked: () => time >= (script.blockFrom ?? Infinity) && time < (script.blockTo ?? Infinity),
      isQuiet: () => time >= (script.quietFrom ?? Infinity) && time < (script.quietTo ?? Infinity),
      shouldIgnoreTap: () => false, onRunning: (on) => running.push(on),
    });
    let last = '';
    const say = (frame) => {
      const now = `${tut.state.step}|${body.classList.contains('coach-open')}|${body.classList.contains('spotlight-on')}|${body.classList.contains('coach-boost')}|${tut.holdsCamera()}`;
      for (const s of speechLog.splice(0)) out(`tutorial.${name}.bubble`, { frame, what: s });
      for (const s of camLog.splice(0)) { if (!s.startsWith('follow') || frame % 4 === 0) out(`tutorial.${name}.cam`, { frame, what: s }); }
      for (const s of running.splice(0)) out(`tutorial.${name}.running`, { frame, on: s });
      if (now !== last || frame % 40 === 0) {
        last = now;
        out(`tutorial.${name}`, { frame, state: now, sx: spot.style.getPropertyValue('--sx'), sy: spot.style.getPropertyValue('--sy'), r0: spot.style.getPropertyValue('--r0'), r1: spot.style.getPropertyValue('--r1') });
      }
    };
    say(0);
    const dt = 0.05;
    for (let frame = 1; frame <= script.frames; frame++) {
      time = frame * dt;
      taxi.x = 3 + time * 1.37;
      taxi.z = -4 + time * 0.61;
      if (script.taps?.includes(frame)) fireWindow('click');
      if (script.releaseAt === frame) tut.releaseCamera();
      if (script.stopAt === frame) tut.stop();
      tut.update(dt);
      if (tut.holdsCamera()) tut.frameCamera(dt);
      say(frame);
    }
  };
  run('full', { frames: 1500, taps: [10, 40, 41, 200, 520], deliverAt: 6, quietFrom: 30, quietTo: 33 });
  run('dispatched', { frames: 120, dispatchAt: 1.0, narrow: true, deliverAt: 1.5, boostAt: 5 });
  run('over', { frames: 30, overAt: 0.5 });
  run('stopped', { frames: 60, stopAt: 25, releaseAt: 12 });
  run('blocked', { frames: 200, blockFrom: 0.1, blockTo: 2, fareAt: 4, taps: [20, 150], deliverAt: 0, boostAt: 9.5 });
}

{ // newmove
  const root = new FE('div');
  registry.set('new-move', root);
  const newmove = await importPatched('newmove');
  for (const [key, m] of Object.entries(newmove.MOVES)) out('newmove.move', { key, seenKey: m.seenKey, after: m.after, line: m.line, keys: m.keys.map((k) => k.join(':')).join(','), holds: Boolean(m.holds) });
  out('newmove.repair', { seenKey: newmove.REPAIR.seenKey, title: newmove.REPAIR.title, line: newmove.REPAIR.line, delay: newmove.SHOW_DELAY, after: newmove.AFTER_DELIVERED });
  V.reset();
  let closes = 0;
  const card = newmove.createNewMove({
    onClose: () => { closes += 1; },
    comboMeter: { flame: '<svg class="flame"></svg>', colors: ['#a', '#b', '#c'], format: formatMult, tier: (m) => Math.max(0, Math.min(4, Math.floor(m) - 1)) },
  });
  const bubble = globalThis.__speech.last;
  const makeClip = (loop) => () => {
    const clip = { time: 0, update(dt) { clip.time = (clip.time + dt) % loop; }, restart() { clip.time = 0; }, dispose() { out('newmove.dispose', { t: V.now }); }, taxiAt: () => ({ x: 0.4, y: 0.6 }) };
    return clip;
  };
  // A key lights at its time and stays lit; it is down for 0.4 s; a hold fills over 0.8 s.
  const clipKeys = (times) => (t) => Object.fromEntries(Object.entries(times).map(([name, at]) => [name, { lit: t >= at, down: t >= at && t < at + 0.4, hold: Math.min(1, Math.max(0, (t - at) / 0.8)) }]));
  const moves = {
    drift: { ...newmove.MOVES.drift, clipKeys: clipKeys({ boost: 0.3, brake: 0.9, kick: 1.1 }), combo: { label: 'Drift', step: 0.5, at: 1.2 }, makeClip: makeClip(3) },
    overtake: { ...newmove.MOVES.overtake, clipKeys: clipKeys({ boost: 0.2, blip: 1.5 }), combo: { label: 'Overtake', step: 1.25, at: 2.0 }, makeClip: () => null },
    repair: { ...newmove.REPAIR, clipKeys: () => ({}), makeClip: makeClip(4) },
  };
  const say = (tag) => {
    const combo = bubble.media?.querySelector('.nm-combo');
    const keys = (combo?.querySelectorAll('.nm-key') ?? []).map((k) => ['is-lit', 'is-pressed', 'is-next', 'is-down'].map((c) => (k.classList.contains(c) ? 1 : 0)).join('') + `/${k.adds['is-pressed'] ?? 0}`);
    const meter = bubble.media?.querySelector('.nm-meter');
    const counts = meter?.querySelectorAll('.combo-count:not(.is-leaving)') ?? [];
    const words = bubble.media?.querySelectorAll('.earning') ?? [];
    out(tag, {
      t: V.now, open: card.isOpen(), move: card.move()?.line ?? null, keys: keys.join(' '), clip: !bubble.media?.querySelector('.nm-clip')?.hidden,
      meter: Boolean(meter), num: counts.length ? counts[counts.length - 1].querySelector('.combo-num').textContent : null,
      flame: meter?.style.getPropertyValue('--flame-size') ?? null, flares: meter?.adds['is-flaring'] ?? 0,
      word: words.length ? words[words.length - 1].textContent : null, closes,
    });
  };
  const play = (name, move, frames, taps) => {
    out('newmove.open', { name, ok: card.open(move), again: card.open(move) });
    flush('newmove');
    say(`newmove.${name}`);
    for (let frame = 1; frame <= frames; frame++) {
      V.advanceTo(V.now + 100);
      if (taps.includes(frame)) root.fire('click');
      out('newmove.update', { drew: card.update(0.1) });
      say(`newmove.${name}`);
      // The word's own animation would have removed it by now on a real page; the fake leaves it.
    }
    flush('newmove');
  };
  V.advanceTo(1000);
  play('drift', moves.drift, 45, [2, 40]);
  play('overtake', moves.overtake, 30, [1, 30]);
  play('repair', moves.repair, 6, [5]);
  out('newmove.closed', { drew: card.update(0.1), open: card.isOpen(), closes });
}

// The run-end card, driven through one script. Used by part B and by part C's cards.
const { showRunEnd } = await import('../src/game/runend.js');
// Events are gathered a step at a time and printed sorted, since a callback and a DOM change made
// on the same step are seen here in a different order than the card made them.
function runEndProbe(root, evs) {
  return () => {
    for (const d of domLog.splice(0)) {
      if (d.what === 'animate:stat-label' && d.node === root.querySelector('.stat-label')) evs.push('stats');
      if (d.what === 'run-end-continue') evs.push(`hint ${d.node.textContent}`);
    }
  };
}
{ // runend
  const board = (root) => {
    const rows = root.querySelectorAll('.score-row');
    const you = rows.findIndex((r) => r.classList.contains('is-you'));
    return `board ${rows.length} ${you < 0 ? '-' : you}`;
  };
  const entries = (n) => Array.from({ length: n }, (_, k) => ({ id: `e${k}`, name: 'AAA', cash: 500 - 100 * k, fares: 3, seconds: 60, shift: '', at: 0 }));
  const stats = [
    { label: 'Cash', value: 345, format: (n) => `$${n}` },
    { label: 'Max combo', value: 25, format: (n) => formatMult(Math.max(1, n / 10)), reveal: 'type' },
    { label: 'Rides', value: 12, format: (n) => `${n}`, reveal: 'type' },
  ];
  const run = (name, { scores = null, taps = [], commitAt = null, typed = 'tw', until, finaleHolds = null, closeAt = null, sample = false, reduced = false }) => {
    V.reset();
    still = reduced;
    domLog.length = 0;
    const root = new FE('div');
    const tag = `runend.${name}`;
    const evs = [];
    const probe = runEndProbe(root, evs);
    let screen = 'stats';
    let finaleDone = null;
    const card = showRunEnd(root, {
      title: 'Day Cleared!', reason: '$345 against a $250 target. Sunday is next.', stats,
      scores: scores && { ...scores, onName: (n) => { evs.push(`name ${n}`); return scores.entries.map((e) => (e.id === scores.id ? { ...e, name: highscores.normaliseName(n) || e.name } : e)); } },
      onRetry: () => evs.push('retry'),
      finale: (done) => { evs.push('finale'); if (finaleHolds === null) return false; finaleDone = done; return true; },
      retryLabel: 'Play Sunday',
      onStatsShown: () => evs.push('statsShown'),
    });
    out(tag, { title: root.querySelector('.run-end-title').textContent, reason: root.querySelector('.run-end-reason').textContent,
      labels: root.querySelectorAll('.stat-label').map((l) => l.textContent).join('|'), fit: root.classList.contains('is-fit') });
    const step = () => {
      probe();
      const body = root.querySelector('.run-end-body');
      const now = body?.querySelector('.score-entry') ? 'entry' : body?.querySelector('.score-board') ? 'board' : 'stats';
      if (now !== screen) {
        screen = now;
        if (now === 'entry') evs.push(`entry ${scores.rank} ${body.querySelector('.score-entry-lead').textContent}`);
        if (now === 'board') evs.push(board(root));
      }
      for (const what of evs.splice(0).sort()) out(`${tag}.ev`, { t: V.now, what });
    };
    step();
    for (let t = 10; t <= until; t += 10) {
      V.advanceTo(t);
      V.frame();
      step();
      if (taps.includes(t)) { out(`${tag}.tap`, { t }); root.fire('pointerdown'); step(); }
      if (commitAt === t) { const input = root.querySelector('.score-input'); if (input) { input.value = typed; root.querySelector('.score-ok').fire('click'); } step(); }
      if (finaleHolds !== null && finaleDone && t === finaleHolds) { finaleDone(); finaleDone = null; step(); }
      if (closeAt === t) { card.close(); out(`${tag}.closed`, { t, hidden: root.hidden }); }
      if (sample && t >= 400 && t <= 3300 && t % 100 === 0) {
        out(`${tag}.stat`, { t, ...Object.fromEntries(root.querySelectorAll('.stat-value').flatMap((v, i) => {
          const spans = v.children;
          return [[`text${i}`, v.textContent], [`shown${i}`, spans.length ? spans.filter((s) => s.style.opacity !== '0').length : v.textContent.length]];
        })) });
      }
    }
    still = false;
  };
  run('ranked', { scores: { entries: entries(4), rank: 2, id: 'e1', name: 'ab' }, taps: [3000, 3400, 4000, 9000, 9300], commitAt: 6000, until: 9500, sample: true });
  run('first', { scores: { entries: entries(1), rank: 1, id: 'e0', name: '' }, taps: [3600], commitAt: 4000, typed: '', until: 6000 });
  run('skips', { scores: { entries: entries(5), rank: null, id: null, name: 'zz' }, taps: [600, 700, 1100, 1500, 1600, 2500, 2600], finaleHolds: 2000, until: 3000 });
  run('unranked', { scores: null, taps: [3400, 3500, 3600], until: 4000 });
  run('still', { scores: { entries: entries(3), rank: 3, id: 'e2', name: 'q' }, taps: [20, 60], commitAt: 40, until: 100, reduced: true });
  run('closed', { scores: { entries: entries(2), rank: 1, id: 'e0', name: '' }, taps: [3600, 5000], closeAt: 3700, until: 6000 });
}

await (await import('./modestrace-flow.mjs')).default({
  out, V, FE, memoryStore, page, session, fakeDocument, fakeWindow, registry, domLog, speechLog, formatMult, showRunEnd, ROOT,
  highscores, days, importPatched, setStill: (v) => { still = v; },
});

process.stdout.write(`${lines.join('\n')}\n`);
