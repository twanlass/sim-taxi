// A stand-in for the few DOM calls the crash modules' HUD halves make (hitcue.js, iris.js): every
// element records its style writes, classes and `hidden`, so a scenario can read back exactly
// what the page would have been told. `performance.now` is a clock the scenario sets, and
// `fixed` collects every number the module formats with `toFixed` (its exact value, before the
// print rounds it), so a scenario can compare numbers rather than strings.
export function installDom() {
  const byId = new Map();
  const make = (id = '') => {
    const props = new Map();
    const classes = new Set();
    return {
      id, hidden: false, innerHTML: '', children: [],
      style: { setProperty: (k, v) => props.set(k, v), getPropertyValue: (k) => props.get(k) ?? '' },
      classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      dispatch(type, event = {}) { for (const fn of this.listeners[type] ?? []) fn({ preventDefault() {}, cancelable: true, ...event }); },
      append(child) { this.children.push(child); },
      querySelector(sel) {
        const key = `${id} ${sel}`;
        if (!byId.has(key)) byId.set(key, make(key));
        return byId.get(key);
      },
    };
  };
  // index.html's elements, as the page loads them.
  for (const id of ['hit-edge', 'hit-chip']) byId.set(id, Object.assign(make(id), { hidden: true }));
  globalThis.document = {
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, make(id));
      return byId.get(id);
    },
    createElement: () => make(),
    body: make('body'),
  };
  const dom = { now: 0, fixed: [] };
  Object.defineProperty(globalThis, 'performance', { value: { now: () => dom.now }, configurable: true, writable: true });
  const toFixed = Number.prototype.toFixed;
  // eslint-disable-next-line no-extend-native
  Number.prototype.toFixed = function fixed(d) { dom.fixed.push(Number(this)); return toFixed.call(this, d); };
  return dom;
}
