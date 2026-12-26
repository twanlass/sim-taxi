/** Shared by the storytrace scenarios (tools/storytrace.mjs). */
import * as THREE from 'three';

/** A number as the trace prints it: non-finite values as strings, so JSON keeps them. */
export const num = (x) => (x == null ? null : Number.isFinite(x) ? x : Number.isNaN(x) ? 'nan' : x > 0 ? 'inf' : '-inf');

/** A float32 buffer the web writes (instance matrices, colours, alphas): diffed at 1e-5. */
export const f32 = (arr, n = arr.length) => ({ f32: Array.from(arr.subarray ? arr.subarray(0, n) : arr.slice(0, n)).map(num) });

/** An Object3D's local transform as the web left it, in doubles. */
export const pose = (o) => ({
  p: o.position.toArray().map(num), q: o.quaternion.toArray().map(num), s: o.scale.toArray().map(num), v: o.visible,
});

/** An InstancedMesh as the renderer contract wants it: count, matrices, colours, per-instance alpha. */
export const instances = (mesh, alphaAttr = 'aAlpha') => ({
  count: mesh.count,
  m: f32(mesh.instanceMatrix.array, mesh.count * 16),
  c: mesh.instanceColor ? f32(mesh.instanceColor.array, mesh.count * 3) : null,
  a: mesh.geometry.attributes[alphaAttr] ? f32(mesh.geometry.attributes[alphaAttr].array, mesh.count) : null,
});

/**
 * The least DOM the game's modules ask for at import or construction under node. Elements are
 * inert bags: style, classList, dataset, children; nothing lays out. Call before importing a module
 * that touches `document`/`window`. Extend it here rather than in a scenario.
 */
export function stubDom() {
  if (globalThis.document) return;
  const el = (tag = 'div') => {
    const node = {
      tagName: tag.toUpperCase(), style: { setProperty() {}, removeProperty() {} }, dataset: {}, children: [], attributes: {},
      className: '', textContent: '', innerHTML: '', hidden: false,
      classList: { _s: new Set(), add(...c) { c.forEach((x) => this._s.add(x)); }, remove(...c) { c.forEach((x) => this._s.delete(x)); }, toggle(c, on) { const want = on ?? !this._s.has(c); if (want) this._s.add(c); else this._s.delete(c); return want; }, contains(c) { return this._s.has(c); } },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; }, append(...c) { c.forEach((x) => this.appendChild(x)); },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }, remove() {}, replaceChildren(...c) { this.children = c; },
      setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return this.attributes[k] ?? null; }, removeAttribute(k) { delete this.attributes[k]; },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      querySelector() { return null; }, querySelectorAll() { return []; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }; },
      getContext() { return new Proxy({}, { get: (t, k) => (k in t ? t[k] : (k === 'measureText' ? () => ({ width: 0 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : k === 'getImageData' ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {})), set: (t, k, v) => { t[k] = v; return true; } }); },
      offsetWidth: 0, offsetHeight: 0, clientWidth: 0, clientHeight: 0, width: 0, height: 0,
    };
    return node;
  };
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = {
    createElement: el, createElementNS: (_ns, tag) => el(tag), createTextNode: (t) => ({ textContent: t }),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    body: el('body'), documentElement: el('html'), head: el('head'),
    addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', fonts: { ready: Promise.resolve() },
  };
  const win = {
    // The figure both sides are traced on (tools/classicpeople.mjs), which a page reads from its address.
    location: { search: process.env.PEOPLE === 'classic' ? '?people=classic' : '', href: 'http://localhost/', hash: '', pathname: '/' }, addEventListener() {}, removeEventListener() {},
    innerWidth: 852, innerHeight: 393, devicePixelRatio: 2, localStorage: storage, sessionStorage: storage,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, performance: globalThis.performance, document: globalThis.document,
    visualViewport: null, navigator: { userAgent: 'node', maxTouchPoints: 0 },
  };
  globalThis.window = win;
  for (const k of ['location', 'localStorage', 'sessionStorage', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'innerWidth', 'innerHeight', 'devicePixelRatio']) {
    if (!(k in globalThis)) globalThis[k] = win[k];
  }
  if (!('navigator' in globalThis)) globalThis.navigator = win.navigator;
}

export { THREE };
