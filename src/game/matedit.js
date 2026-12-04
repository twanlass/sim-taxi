import * as THREE from 'three';
import { MAT, PROC, PROC_DEFAULTS, tuneProc, onProcTune } from '../city/procmat.js';
import { MAT_VARIANTS, PROC_GROUPS } from '../city/proclevers.js';

// The dev Play / Edit switch and the in-world material editor (Tyler, 2026-12-04: "command-click on
// a mesh or a surface and change which Uber shader variant it's using, and also have a little panel
// there directly on the thing so I can tweak it").
//
// **Edit is the inspect freeze** (game/inspect.js) with a button: the loop stops, the camera is
// handed over for wheel/pinch zoom and drag pan, and it keeps the framing you had rather than
// snapping to the taxi. Play puts the camera back.
//
// **A pick is a (mesh, seed, id).** Every stamped part carries `aMat` = (top id, side id, seed,
// scale), and the seed is hashed off the part's own position (city/procmat.js `stampMat`): one
// building's walls share one, one bridge's structure shares one. So a Cmd/Ctrl-click finds the
// triangle under the cursor, reads the id on the face it hit (top or side by its normal), and a
// variant change rewrites that id wherever it appears on vertices with the same seed in the same
// mesh — the bridge's deck, beams and abutments change together and its paved footways (same seed,
// other id) do not. It is a live edit of the vertex attribute and is not saved: "Copy" hands back
// what changed, to be baked into the builder.
//
// **The sliders are the material's, not the object's.** A variant's levers are uniforms shared by
// every surface wearing it, and they are the same levers as the ⚙️ Shaders tab (city/proclevers.js),
// which follows along and saves them.

const NAME = Object.fromEntries(MAT_VARIANTS.map(([id, label]) => [id, label]));
const GROUP = Object.fromEntries(MAT_VARIANTS.map(([id, , group]) => [id, group]));
const LEVERS = Object.fromEntries(PROC_GROUPS);

const css = (el, style) => Object.assign(el.style, style);
const PANEL_W = 260;

export function createMatEdit({ inspect, canvas, camera, scene }) {
  // --- The Play / Edit switch, top centre --------------------------------------------------------
  const bar = document.createElement('div');
  bar.className = 'dbg-editbar';
  css(bar, {
    position: 'fixed', top: 'calc(var(--safe-top, 0px) + 10px)', left: '50%',
    transform: 'translateX(-50%)', zIndex: 60, display: 'flex', gap: '2px', padding: '3px',
    borderRadius: '999px', background: 'rgba(20, 22, 28, 0.82)', font: '600 13px var(--game-font, system-ui)',
    userSelect: 'none', boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
  });
  const modeButton = (label, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    css(b, {
      border: 0, borderRadius: '999px', padding: '6px 14px', cursor: 'pointer',
      font: 'inherit', color: '#fff', background: 'transparent',
    });
    bar.append(b);
    return b;
  };
  const play = modeButton('▶ Play', 'Back to the game');
  const edit = modeButton('✎ Edit', 'Freeze, zoom and pan; Cmd/Ctrl-click a surface to edit its material (I)');
  const hint = document.createElement('span');
  hint.textContent = '⌘-click a surface';
  css(hint, { color: 'rgba(255,255,255,0.55)', padding: '6px 10px 6px 4px', fontWeight: 500, display: 'none' });
  bar.append(hint);
  document.body.append(bar);

  const syncBar = () => {
    const on = inspect.state.on;
    play.style.background = on ? 'transparent' : 'rgba(255,255,255,0.18)';
    edit.style.background = on ? 'rgba(255,255,255,0.18)' : 'transparent';
    hint.style.display = on ? '' : 'none';
    if (!on) closeCard();
  };
  play.addEventListener('click', () => { inspect.set(false); play.blur(); });
  edit.addEventListener('click', () => { inspect.set(true, { keep: true }); edit.blur(); });
  inspect.watch(syncBar);

  // Ctrl-click on a Mac is a right-click: keep the context menu off the canvas while editing.
  canvas.addEventListener('contextmenu', (event) => { if (inspect.state.on) event.preventDefault(); });

  // --- Picking ------------------------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const edits = [];

  function pickAt(event) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObject(scene, true);
    // The first thing drawn there: skip what the camera cannot see (hidden, invisible material,
    // fully transparent helpers) and anything that is not a triangle mesh.
    // See-through materials are skipped outright (water, cloud, tap targets, glows): a click on the
    // river means the bed or the wall under it.
    return hits.find((h) => h.object.isMesh && h.face && isShown(h.object) && solid(h.object.material)) ?? null;
  }
  const solid = (material) => {
    const m = Array.isArray(material) ? material[0] : material;
    return Boolean(m) && m.visible !== false && !m.transparent && m.colorWrite !== false;
  };
  const isShown = (obj) => {
    for (let o = obj; o; o = o.parent) if (!o.visible) return false;
    return true;
  };

  function selectionFrom(hit) {
    const mesh = hit.object;
    const geo = mesh.geometry;
    const attr = geo.attributes.aMat;
    const procOn = (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      .some((m) => m?.surfaces?.some((s) => String(s.key).startsWith('procmat')));
    if (!attr || !procOn) return { mesh, attr: null };
    const v = hit.face.a;
    const top = Math.round(attr.getX(v));
    const side = Math.round(attr.getY(v));
    const seed = attr.getZ(v);
    const isTop = hit.face.normal.y >= 0.5;
    return { mesh, attr, seed, slot: isTop ? 'top' : 'side', id: isTop ? top : side, point: hit.point.clone() };
  }

  // Rewrite `from` to `to` on every vertex of this mesh with this seed, in whichever slot holds it.
  function retag(sel, to) {
    const { attr, seed } = sel;
    const from = sel.id;
    let n = 0;
    for (let i = 0; i < attr.count; i++) {
      if (Math.abs(attr.getZ(i) - seed) > 1e-4) continue;
      let hit = false;
      if (Math.round(attr.getX(i)) === from) { attr.setX(i, to); hit = true; }
      if (Math.round(attr.getY(i)) === from) { attr.setY(i, to); hit = true; }
      if (hit) n++;
    }
    attr.needsUpdate = true;
    const prior = edits.find((e) => e.mesh === sel.mesh.name && Math.abs(e.seed - seed) < 1e-4 && e.to === from);
    if (prior) prior.to = to;
    else edits.push({ mesh: sel.mesh.name || '(unnamed)', seed, at: [+sel.point.x.toFixed(1), +sel.point.z.toFixed(1)], from, to });
    sel.id = to;
    return n;
  }

  // --- The card -----------------------------------------------------------------------------------
  let card = null;
  let unhook = null;
  function closeCard() {
    unhook?.();
    unhook = null;
    card?.remove();
    card = null;
  }

  function openCard(event, sel) {
    closeCard();
    card = document.createElement('div');
    card.className = 'dbg-matcard';
    css(card, {
      position: 'fixed', zIndex: 61, width: `${PANEL_W}px`, maxHeight: '70vh', overflowY: 'auto',
      padding: '10px 12px', borderRadius: '10px', background: 'rgba(20, 22, 28, 0.9)', color: '#fff',
      font: '500 12px var(--game-font, system-ui)', boxShadow: '0 4px 18px rgba(0,0,0,0.4)',
    });
    // Beside the click, kept on screen.
    const x = Math.min(event.clientX + 14, window.innerWidth - PANEL_W - 10);
    const y = Math.min(event.clientY + 14, window.innerHeight * 0.3);
    css(card, { left: `${Math.max(10, x)}px`, top: `${Math.max(10, y)}px` });
    // Its own clicks and keys stay its own: the freeze swallows canvas input only, but the panel's
    // I/G shortcuts listen on window.
    card.addEventListener('keydown', (e) => e.stopPropagation());

    const head = document.createElement('div');
    css(head, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' });
    const title = document.createElement('strong');
    title.textContent = sel.mesh.name || 'mesh';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    css(close, { border: 0, background: 'transparent', color: '#fff', font: '600 18px system-ui', cursor: 'pointer', lineHeight: 1 });
    close.addEventListener('click', closeCard);
    head.append(title, close);
    card.append(head);

    if (!sel.attr) {
      const p = document.createElement('div');
      p.textContent = 'No uber shader on this mesh.';
      css(p, { opacity: 0.7 });
      card.append(p);
      document.body.append(card);
      return;
    }
    if (sel.id === MAT.NONE && sel.seed === 0) {
      const p = document.createElement('div');
      p.textContent = 'This part is not stamped (no seed), so it has nothing to pick it out from the rest of the mesh.';
      css(p, { opacity: 0.7 });
      card.append(p);
      document.body.append(card);
      return;
    }

    const where = document.createElement('div');
    where.textContent = `${sel.slot === 'top' ? 'Top' : 'Side'} faces · at ${sel.point.x.toFixed(1)}, ${sel.point.z.toFixed(1)}`;
    css(where, { opacity: 0.6, marginBottom: '8px' });
    card.append(where);

    const pick = document.createElement('select');
    css(pick, { width: '100%', marginBottom: '8px', font: 'inherit', padding: '4px' });
    for (const [id, label] of MAT_VARIANTS) {
      const o = document.createElement('option');
      o.value = String(id);
      o.textContent = label;
      pick.append(o);
    }
    pick.value = String(sel.id);
    card.append(pick);

    const levers = document.createElement('div');
    card.append(levers);
    const shown = [];
    const build = () => {
      levers.textContent = '';
      shown.length = 0;
      const group = GROUP[sel.id];
      const list = group ? LEVERS[group] ?? [] : [];
      if (list.length) {
        const note = document.createElement('div');
        note.textContent = `${NAME[sel.id]}: these move every ${NAME[sel.id].toLowerCase()} surface.`;
        css(note, { opacity: 0.55, margin: '2px 0 6px' });
        levers.append(note);
      }
      for (const lever of [...list, ...(LEVERS.Weathering ?? []).slice(0, 2)]) levers.append(sliderRow(lever, shown));
    };
    build();
    pick.addEventListener('change', () => {
      retag(sel, Number(pick.value));
      build();
      code.value = summary();
    });

    const tools = document.createElement('div');
    css(tools, { display: 'flex', gap: '6px', marginTop: '8px' });
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy edits';
    copy.title = 'Copy every variant change and lever you have moved, to send back for baking';
    const code = document.createElement('textarea');
    code.rows = 2;
    code.spellcheck = false;
    css(code, { width: '100%', marginTop: '6px', font: '11px ui-monospace, monospace', boxSizing: 'border-box' });
    code.value = summary();
    copy.addEventListener('click', async () => {
      code.value = summary();
      try { await navigator.clipboard.writeText(code.value); copy.textContent = 'Copied'; }
      catch { code.select(); copy.textContent = 'Selected below'; }
      setTimeout(() => { copy.textContent = 'Copy edits'; }, 1200);
    });
    tools.append(copy);
    card.append(tools, code);

    unhook = onProcTune(() => { shown.forEach((f) => f()); code.value = summary(); });
    document.body.append(card);
  }

  function sliderRow([key, label, min, max, step], shown) {
    const row = document.createElement('label');
    css(row, { display: 'block', margin: '4px 0' });
    const top = document.createElement('div');
    css(top, { display: 'flex', justifyContent: 'space-between', opacity: 0.85 });
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('span');
    top.append(name, value);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    css(input, { width: '100%' });
    const show = () => {
      input.value = String(PROC[key]);
      value.textContent = PROC[key].toFixed(step < 0.01 ? 3 : 2) + (PROC[key] === PROC_DEFAULTS[key] ? '' : ' *');
    };
    input.addEventListener('input', () => tuneProc(key, Number(input.value)));
    show();
    shown.push(show);
    row.append(top, input);
    return row;
  }

  const summary = () => {
    const look = Object.fromEntries(
      Object.keys(PROC_DEFAULTS).filter((k) => PROC[k] !== PROC_DEFAULTS[k]).map((k) => [k, PROC[k]]),
    );
    const variants = edits.map((e) => ({
      mesh: e.mesh, at: e.at, from: NAME[e.from] ?? e.from, to: NAME[e.to] ?? e.to,
    }));
    return JSON.stringify({ variants, look });
  };

  inspect.onPick = (event) => {
    const hit = pickAt(event);
    if (!hit) { closeCard(); return; }
    openCard(event, selectionFrom(hit));
  };

  syncBar();
  return { edits, summary };
}
