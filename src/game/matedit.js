import * as THREE from 'three';
import {
  MAT, PROC, PROC_DEFAULTS, PROC_COLORS, tuneProc, tuneColor, onProcTune, fillMat, patchProc, PROCMAT_CLASSIC,
  untagProcSet,
} from '../city/procmat.js';
import { MAT_VARIANTS, PROC_GROUPS } from '../city/proclevers.js';
import { unlitMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';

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
// **Or a part** (Tyler, 2026-12-05: the drawbridge's machinery house, cap and walls on their own).
// "This part" is the connected piece under the cursor: triangles joined through shared corners,
// welded by position, so a cap box sitting on a wall box is two parts though they are one merged
// mesh and one seed. It also reaches parts that were never stamped (seed 0), which the seed scope
// cannot tell apart. Hovering in Edit mode lights up what a click would take.
//
// **The sliders are the material's, not the object's.** A variant's levers are uniforms shared by
// every surface wearing it, and they are the same levers as the ⚙️ Shaders tab (city/proclevers.js),
// which follows along and saves them. So is the colour: it replaces the baked vertex colour on every
// surface wearing that material, by the share the strength slider gives (city/procmat.js
// `tuneColor`).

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
    if (!on) { closeCard(); showGlow(hoverGlow, null); }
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
  const added = new Set(); // meshes the uber shader was put on from the card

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
    return hits.find((h) => h.object.isMesh && !h.object.userData.matEditGlow && h.face && isShown(h.object)
      && solid(h.object.material)) ?? null;
  }
  const solid = (material) => {
    const m = Array.isArray(material) ? material[0] : material;
    return Boolean(m) && m.visible !== false && !m.transparent && m.colorWrite !== false;
  };
  const isShown = (obj) => {
    for (let o = obj; o; o = o.parent) if (!o.visible) return false;
    return true;
  };

  // Which "object" scope a click takes: the whole stamped thing (same seed) or the piece under the
  // cursor. Remembered between clicks; an unstamped part (seed 0) is always a part.
  let scope = 'object';

  function selectionFrom(hit) {
    const mesh = hit.object;
    const geo = mesh.geometry;
    const attr = geo.attributes.aMat;
    const procOn = (Array.isArray(mesh.material) ? mesh.material : [mesh.material])
      .some((m) => m?.surfaces?.some((s) => String(s.key).startsWith('procmat')));
    if (!attr || !procOn) return { mesh, attr: null, part: partOf(geo, hit.faceIndex), hit };
    const v = hit.face.a;
    const top = Math.round(attr.getX(v));
    const side = Math.round(attr.getY(v));
    const seed = attr.getZ(v);
    const isTop = hit.face.normal.y >= 0.5;
    const color = geo.attributes.color
      ? new THREE.Color().setRGB(geo.attributes.color.getX(v), geo.attributes.color.getY(v), geo.attributes.color.getZ(v))
      : null;
    return {
      mesh, attr, seed, tri: hit.faceIndex, part: partOf(geo, hit.faceIndex), color,
      slot: isTop ? 'top' : 'side', id: isTop ? top : side, point: hit.point.clone(),
    };
  }
  const scopeOf = (sel) => (!sel.attr || sel.seed === 0 ? 'part' : scope);

  // --- Parts: connected pieces of a merged mesh ----------------------------------------------------
  // A label per triangle, from a union-find over its corners welded by position (a merged mesh
  // repeats a box's corners per face, and a non-indexed one repeats them per triangle). Built once
  // per geometry, on the first hover over it: ~40ms on the merged city's buildings.
  const partCache = new WeakMap();
  const triCount = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  const corner = (geo, t, k) => (geo.index ? geo.index.getX(t * 3 + k) : t * 3 + k);
  function parts(geo) {
    let labels = partCache.get(geo);
    if (labels) return labels;
    const pos = geo.attributes.position;
    const weld = new Map();
    const rep = new Int32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const key = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
      let r = weld.get(key);
      if (r === undefined) { r = i; weld.set(key, i); }
      rep[i] = r;
    }
    const up = new Int32Array(pos.count).map((_, i) => i);
    const find = (i) => {
      while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; }
      return i;
    };
    const n = triCount(geo);
    for (let t = 0; t < n; t++) {
      const a = find(rep[corner(geo, t, 0)]);
      for (let k = 1; k < 3; k++) {
        const b = find(rep[corner(geo, t, k)]);
        if (a !== b) up[b] = a;
      }
    }
    labels = new Int32Array(n);
    for (let t = 0; t < n; t++) labels[t] = find(rep[corner(geo, t, 0)]);
    partCache.set(geo, labels);
    return labels;
  }
  const partOf = (geo, tri) => (tri == null ? -1 : parts(geo)[tri]);

  // The triangles a selection covers, in its scope.
  function trianglesOf(sel, which = scopeOf(sel)) {
    const geo = sel.mesh.geometry;
    const out = [];
    const n = triCount(geo);
    if (which === 'part') {
      const labels = parts(geo);
      for (let t = 0; t < n; t++) if (labels[t] === sel.part) out.push(t);
    } else {
      for (let t = 0; t < n; t++) if (Math.abs(sel.attr.getZ(corner(geo, t, 0)) - sel.seed) < 1e-4) out.push(t);
    }
    return out;
  }

  // Rewrite `from` to `to` on every vertex in the selection's scope, in whichever slot holds it.
  function retag(sel, to) {
    const { attr, seed } = sel;
    const geo = sel.mesh.geometry;
    // The mesh compiled only the ids it wore (`tagProcSets`, city/procmat.js); `to` may be a new
    // one, so it goes back to the full shader before the write.
    untagProcSet(sel.mesh);
    const from = sel.id;
    const which = scopeOf(sel);
    const verts = new Set();
    for (const t of trianglesOf(sel, which)) for (let k = 0; k < 3; k++) verts.add(corner(geo, t, k));
    let n = 0;
    for (const i of verts) {
      let hit = false;
      if (Math.round(attr.getX(i)) === from) { attr.setX(i, to); hit = true; }
      if (Math.round(attr.getY(i)) === from) { attr.setY(i, to); hit = true; }
      // A part that was never stamped — zero-filled by `fillMat` for a merge, or by "Add uber
      // shader" — has scale 0 as well as id 0, and the shader divides position by max(scale, 1e-3):
      // the pattern came out 1000x too fine, faded to its own average and drew as nothing changed
      // (Tyler, 2026-12-05: metal cladding on the burger joint's awning). Give it the stamp default.
      if (hit && attr.getW(i) < 1e-3) attr.setW(i, 1);
      if (hit) n++;
    }
    attr.needsUpdate = true;
    const same = (e) => e.mesh === (sel.mesh.name || '(unnamed)') && e.scope === which && e.to === from
      && (which === 'part' ? e.part === sel.part : Math.abs(e.seed - seed) < 1e-4);
    const prior = edits.find(same);
    if (prior) prior.to = to;
    else {
      edits.push({
        mesh: sel.mesh.name || '(unnamed)', scope: which, seed, part: sel.part,
        at: [+sel.point.x.toFixed(1), +sel.point.y.toFixed(1), +sel.point.z.toFixed(1)], from, to,
      });
    }
    sel.id = to;
    return n;
  }

  // --- The highlight -------------------------------------------------------------------------------
  // A see-through copy of the triangles in scope, pulled toward the camera so it wins the depth test
  // against the surface it copies. Not a raycast target, and see-through so the AO prepass skips it.
  //
  // **A new mesh for every highlight, never a new geometry on the old one.** WebGPURenderer caches
  // a render object per mesh and does not notice `mesh.geometry` being replaced: the glow went on
  // drawing the empty geometry it was first seen with, so it was built, `visible` and never drawn
  // (Tyler, 2026-12-05: "not seeing anything"). WebGL rebinds per draw and hid it.
  function makeGlow(color, opacity) {
    const material = unlitMaterial({
      color, transparent: true, opacity, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    return { material, mesh: null, key: '' };
  }
  const hoverGlow = makeGlow(PALETTE.matEditHover, 0.3);
  const pickGlow = makeGlow(PALETTE.matEditPick, 0.32);
  function showGlow(glow, sel) {
    const key = sel && sel.part >= 0 ? `${sel.mesh.uuid}|${scopeOf(sel)}|${scopeOf(sel) === 'part' ? sel.part : sel.seed}` : '';
    if (key === glow.key) return;
    glow.key = key;
    if (glow.mesh) {
      scene.remove(glow.mesh);
      glow.mesh.geometry.dispose();
      glow.mesh = null;
    }
    if (!key) return;
    const geo = sel.mesh.geometry;
    const pos = geo.attributes.position;
    const tris = trianglesOf(sel);
    const out = new Float32Array(tris.length * 9);
    const p = new THREE.Vector3();
    sel.mesh.updateMatrixWorld();
    let o = 0;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(pos, corner(geo, t, k)).applyMatrix4(sel.mesh.matrixWorld);
        out[o++] = p.x; out[o++] = p.y; out[o++] = p.z;
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.BufferAttribute(out, 3));
    const mesh = new THREE.Mesh(shape, glow.material);
    mesh.userData.matEditGlow = true;
    mesh.userData.zfight = false; // a deliberate overlay, offset in depth
    mesh.raycast = () => {};
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    scene.add(mesh);
    glow.mesh = mesh;
  }

  // Hover, while editing and no button is down: one pick per frame at most.
  let hoverEvent = null;
  window.addEventListener('pointermove', (event) => {
    if (!inspect.state.on || event.target !== canvas || event.buttons || event.pointerType === 'touch') return;
    if (!hoverEvent) requestAnimationFrame(hover);
    hoverEvent = event;
  });
  canvas.addEventListener('pointerleave', () => showGlow(hoverGlow, null));
  function hover() {
    const event = hoverEvent;
    hoverEvent = null;
    if (!inspect.state.on) return;
    const hit = pickAt(event);
    const sel = hit ? selectionFrom(hit) : null;
    // Not over the one already picked: it has its own glow.
    showGlow(hoverGlow, sel && sel.part >= 0 && keyOf(sel) !== pickGlow.key ? sel : null);
  }
  const keyOf = (sel) => `${sel.mesh.uuid}|${scopeOf(sel)}|${scopeOf(sel) === 'part' ? sel.part : sel.seed}`;

  // --- The card -----------------------------------------------------------------------------------
  let card = null;
  let unhook = null;
  let cardAt = null; // where the card was dragged to, kept for the next one
  function closeCard() {
    unhook?.();
    unhook = null;
    card?.remove();
    card = null;
    showGlow(pickGlow, null);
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
    // Beside the click, kept on screen, unless it has been dragged somewhere: then it stays put.
    const x = cardAt ? cardAt.x : Math.min(event.clientX + 14, window.innerWidth - PANEL_W - 10);
    const y = cardAt ? cardAt.y : Math.min(event.clientY + 14, window.innerHeight * 0.3);
    css(card, { left: `${Math.max(10, x)}px`, top: `${Math.max(10, y)}px` });
    // Its own clicks and keys stay its own: the freeze swallows canvas input only, but the panel's
    // I/G shortcuts listen on window.
    card.addEventListener('keydown', (e) => e.stopPropagation());

    const head = document.createElement('div');
    css(head, {
      display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px',
      cursor: 'grab', touchAction: 'none', margin: '-10px -12px 6px', padding: '10px 12px 4px',
    });
    head.title = 'Drag to move';
    // Drag by the header. Pointer capture keeps the move ours however fast it goes.
    head.addEventListener('pointerdown', (e) => {
      if (e.target !== head && e.target !== title) return;
      e.preventDefault();
      head.setPointerCapture(e.pointerId);
      const rect = card.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      head.style.cursor = 'grabbing';
      const move = (m) => {
        cardAt = {
          x: Math.min(Math.max(0, m.clientX - dx), window.innerWidth - 40),
          y: Math.min(Math.max(0, m.clientY - dy), window.innerHeight - 30),
        };
        css(card, { left: `${cardAt.x}px`, top: `${cardAt.y}px` });
      };
      const up = () => {
        head.style.cursor = 'grab';
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        head.removeEventListener('pointercancel', up);
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
      head.addEventListener('pointercancel', up);
    });
    const title = document.createElement('strong');
    title.textContent = sel.mesh.name || 'mesh';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    css(close, { border: 0, background: 'transparent', color: '#fff', font: '600 18px system-ui', cursor: 'pointer', lineHeight: 1 });
    close.addEventListener('click', closeCard);
    head.append(title, close);
    card.append(head);

    // Most props wear the layer already (`propMaterial()`, util/geo.js) and only lack the
    // attribute: zero-fill it and go straight to the picker. Adding it changes the geometry's
    // layout, so that mesh builds its material again (a beat on the first click).
    const wearing = (Array.isArray(sel.mesh.material) ? sel.mesh.material : [sel.mesh.material])
      .every((m) => m?.surfaces?.some((x) => String(x.key).startsWith('procmat')));
    if (!sel.attr && wearing && !PROCMAT_CLASSIC) {
      fillMat([sel.mesh.geometry]);
      // The geometry's new layout is in the render object's cache key, but WebGPURenderer only
      // re-reads that key when the material's version moves — a new attribute alone is not seen,
      // so the mesh kept the pipeline it compiled without `aMat` (the layer as a constant 1) and
      // every pick drew nothing (Tyler, 2026-12-05: Flat roof on the garage). Bump it: meshes
      // sharing the material re-check their key, find it unchanged and keep their pipeline.
      for (const m of Array.isArray(sel.mesh.material) ? sel.mesh.material : [sel.mesh.material]) m.needsUpdate = true;
      added.add(sel.mesh.name || '(unnamed)');
      openCard(event, selectionFrom(sel.hit));
      return;
    }
    if (!sel.attr) {
      const p = document.createElement('div');
      p.textContent = 'No uber shader on this mesh.';
      css(p, { opacity: 0.7 });
      card.append(p);
      showGlow(pickGlow, sel);
      // Put it on (Tyler, 2026-12-05): a zeroed `aMat` on the geometry, so every part starts on
      // "None" and draws as before, and the procedural layer on its material, which recompiles
      // that one material (a beat on the first click). The material may be shared, so other meshes
      // drawing with it pick the layer up too, harmlessly: without `aMat` they read id 0.
      const mats = Array.isArray(sel.mesh.material) ? sel.mesh.material : [sel.mesh.material];
      const can = !PROCMAT_CLASSIC && mats.every((m) => m?.isNodeMaterial);
      const add = document.createElement('button');
      add.type = 'button';
      add.textContent = 'Add uber shader';
      add.disabled = !can;
      add.title = can ? 'Then pick a material for this part or the whole mesh'
        : 'Only on the WebGPU renderer (not ?renderer=classic or ?materials=classic)';
      css(add, { marginTop: '8px', width: '100%', padding: '5px', font: 'inherit', cursor: can ? 'pointer' : 'default' });
      add.addEventListener('click', () => {
        fillMat([sel.mesh.geometry]);
        for (const m of mats) {
          if (!m.surfaces?.some((x) => String(x.key).startsWith('procmat'))) patchProc(m);
          m.needsUpdate = true;
        }
        added.add(sel.mesh.name || '(unnamed)');
        openCard(event, selectionFrom(sel.hit));
      });
      card.append(add);
      document.body.append(card);
      return;
    }
    const where = document.createElement('div');
    where.textContent = `${sel.slot === 'top' ? 'Top' : 'Side'} faces · at ${sel.point.x.toFixed(1)}, ${sel.point.z.toFixed(1)}`;
    css(where, { opacity: 0.6, marginBottom: '6px' });
    card.append(where);

    // Whole object or this part. An unstamped part has no object to belong to.
    const scopeRow = document.createElement('div');
    css(scopeRow, { display: 'flex', gap: '4px', marginBottom: '8px' });
    const scopeButtons = [['object', 'Whole object'], ['part', 'This part']].map(([value, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.scope = value;
      css(b, { flex: 1, border: 0, borderRadius: '6px', padding: '4px', font: 'inherit', color: '#fff', cursor: 'pointer' });
      b.addEventListener('click', () => {
        if (sel.seed === 0) return;
        scope = value;
        syncScope();
      });
      scopeRow.append(b);
      return b;
    });
    const syncScope = () => {
      for (const b of scopeButtons) {
        const on = b.dataset.scope === scopeOf(sel);
        b.style.background = on ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.06)';
        b.style.opacity = sel.seed === 0 && !on ? '0.35' : '1';
      }
      if (sel.seed === 0) scopeButtons[0].title = 'Not stamped, so there is no whole object to take';
      showGlow(pickGlow, sel);
      showGlow(hoverGlow, null);
    };
    syncScope();
    card.append(scopeRow);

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
      if (sel.id !== MAT.NONE) levers.append(colourRow(sel, shown));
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

  // The material's colour: a picker, and how much of the baked colour it replaces. Picking a colour
  // with the strength at 0 turns it all the way up, or the pick would do nothing visible.
  function colourRow(sel, shown) {
    const id = sel.id;
    const wrap = document.createElement('div');
    css(wrap, { margin: '2px 0 8px' });
    const top = document.createElement('label');
    css(top, { display: 'flex', alignItems: 'center', gap: '8px', opacity: 0.85 });
    const name = document.createElement('span');
    name.textContent = 'Colour';
    css(name, { flex: 1 });
    const input = document.createElement('input');
    input.type = 'color';
    css(input, { width: '44px', height: '22px', border: 0, padding: 0, background: 'transparent', cursor: 'pointer' });
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset';
    reset.title = "Back to the builder's own colours";
    css(reset, { border: 0, borderRadius: '6px', padding: '2px 6px', font: 'inherit', cursor: 'pointer' });
    top.append(name, input, reset);
    const amountTop = document.createElement('div');
    css(amountTop, { display: 'flex', justifyContent: 'space-between', opacity: 0.85, marginTop: '4px' });
    const amountName = document.createElement('span');
    amountName.textContent = 'Colour strength';
    const amountValue = document.createElement('span');
    amountTop.append(amountName, amountValue);
    const amount = document.createElement('input');
    amount.type = 'range';
    amount.min = '0';
    amount.max = '1';
    amount.step = '0.01';
    css(amount, { width: '100%' });
    const fallback = sel.color ? `#${sel.color.getHexString()}` : '#808080';
    const show = () => {
      const c = PROC_COLORS[id];
      input.value = c ? c.hex : fallback;
      amount.value = String(c ? c.amount : 0);
      amountValue.textContent = c && c.amount > 0 ? c.amount.toFixed(2) : 'off';
    };
    input.addEventListener('input', () => {
      const a = PROC_COLORS[id]?.amount;
      tuneColor(id, input.value, a > 0 ? a : 1);
    });
    amount.addEventListener('input', () => tuneColor(id, input.value, Number(amount.value)));
    reset.addEventListener('click', () => tuneColor(id, input.value, 0));
    show();
    shown.push(show);
    wrap.append(top, amountTop, amount);
    return wrap;
  }

  const summary = () => {
    const look = Object.fromEntries(
      Object.keys(PROC_DEFAULTS).filter((k) => PROC[k] !== PROC_DEFAULTS[k]).map((k) => [k, PROC[k]]),
    );
    const variants = edits.map((e) => ({
      mesh: e.mesh, ...(e.scope === 'part' ? { part: true } : {}), at: e.at,
      from: NAME[e.from] ?? e.from, to: NAME[e.to] ?? e.to,
    }));
    const uber = [...added];
    const colors = Object.fromEntries(
      Object.entries(PROC_COLORS).filter(([, c]) => c.amount > 0).map(([id, c]) => [NAME[id] ?? id, [c.hex, c.amount]]),
    );
    return JSON.stringify({
      ...(uber.length ? { uberAdded: uber } : {}), variants, look, ...(Object.keys(colors).length ? { colors } : {}),
    });
  };

  inspect.onPick = (event) => {
    const hit = pickAt(event);
    if (!hit) { closeCard(); return; }
    openCard(event, selectionFrom(hit));
  };

  syncBar();
  // `edits` and `added` are what the Save button (game/tunesave.js) hands off as pending variants,
  // and empties once they are written.
  const api = { edits, added, summary, glows: { hover: hoverGlow, pick: pickGlow } };
  window.__matEdit = api; // for headless checks of the editor
  return api;
}
