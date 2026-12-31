// "Make one for me" (#2384; docs/specs/maps-and-objects.md, "Build notes: a generated map"): a cave or a few rooms made by shared/mapgen.js, drawn small from the document itself before anything
// at the table changes. The screen only asks for maps and hands the chosen one to whoever opened it: each of `actions` says what to do with it.
import { generateMap } from './shared/mapgen.js';
import { gridOf, parse } from './shared/grid.js';

export const KINDS = [['rooms', 'Built rooms'], ['cave', 'Cave']];
export const SIZES = [['small', '3 rooms'], ['medium', '5 rooms'], ['large', '8 rooms']];
export const GRIDS = [['square', 'Squares'], ['hex', 'Hexes']];

export const firstSeed = (chance = Math.random) => 1 + Math.floor(chance() * 1e9);
export const nextSeed = (seed) => (seed + 1) | 0;
// A seed the generator can make nothing of (it says so by throwing; none is known) is passed over for the next, so the screen always has a map to show.
export function makeMap(choice, seed, pass, make = generateMap) {
  for (let i = 0; i < 9; i++) { try { return make({ ...choice, seed: seed() }); } catch { pass(); } }
  return make({ ...choice, seed: seed() });
}
export const aboutMap = (map) => {
  const n = map.regions.filter((r) => /^Room \d+$/.test(r.name)).length, doors = map.objects.filter((o) => o.edge !== undefined).length;
  const cave = !map.walls.length;
  return `${n} ${cave ? 'chambers' : 'rooms'} on ${map.grid === 'square' ? 'squares' : 'hexes'}${doors ? `, ${doors} closed ${doors === 1 ? 'door' : 'doors'}` : ''}. No creatures, treasure or traps: those are yours to add.`;
};

// What the preview draws, in the pixels of a `width` by `height` picture, the whole map fitted in the middle of it. Pure.
export function previewShapes(map, width, height, pad = 6) {
  const G = gridOf(map), level = map.levels[0];
  const cells = Object.entries(level.tiles).map(([k, t]) => ({ h: parse(k), t }));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { h } of cells) for (const [x, y] of G.corners(h)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const scale = Math.min((width - 2 * pad) / (x1 - x0), (height - 2 * pad) / (y1 - y0));
  const left = (width - (x1 - x0) * scale) / 2, top = (height - (y1 - y0) * scale) / 2;
  const at = ([x, y]) => [left + (x - x0) * scale, top + (y - y0) * scale];
  const middle = (h) => at(G.center(h));
  return {
    scale,
    cells: cells.map(({ h, t }) => ({ kind: t.t === 'stone' && t.h ? 'rubble' : t.t, points: G.corners(h).map(at) })),
    walls: map.walls.map((w) => [at(w.a), at(w.b)]),
    doors: map.objects.filter((o) => o.edge !== undefined).map((o) => G.edgeSegment(o.at, o.edge).map(at)),
    things: map.objects.filter((o) => o.edge === undefined).map((o) => ({ def: o.def, at: middle(o.at) })),
    starts: map.starts.map(middle),
    labels: map.regions.filter((r) => /^Room \d+$/.test(r.name)).map((r) => {
      const all = r.hexes.filter((k) => level.tiles[k].t !== 'rock').map((k) => middle(parse(k)));
      return { text: r.name.slice(5), at: [0, 1].map((i) => all.reduce((s, p) => s + p[i], 0) / all.length) };
    }),
  };
}

const FILL = { stone: '#b7ad97', rubble: '#877a5e', rock: '#463f37', water: '#3f79a8' };
const THING = { chest: '#f2c14e', brazier: '#e8702a', crate: '#6e4b2a' };
export function drawPreview(ctx, shapes, width, height) {
  const path = (points) => { ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
  const stroke = (segments, colour, wide) => { ctx.strokeStyle = colour; ctx.lineWidth = wide; ctx.lineCap = 'round'; for (const s of segments) { path(s); ctx.stroke(); } };
  const dot = ([x, y], r, colour) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const s = shapes.scale;
  ctx.fillStyle = '#121714'; ctx.fillRect(0, 0, width, height);
  for (const c of shapes.cells) { path(c.points); ctx.closePath(); ctx.fillStyle = ctx.strokeStyle = FILL[c.kind]; ctx.lineWidth = 0.6; ctx.fill(); ctx.stroke(); if (c.kind !== 'rock') { ctx.strokeStyle = '#0003'; ctx.stroke(); } }
  stroke(shapes.walls, '#1b130b', Math.max(2, s * 1.4));
  stroke(shapes.doors, '#e0a526', Math.max(3.5, s * 2));
  for (const p of shapes.starts) dot(p, Math.max(2, s * 1.3), '#3fae5a');
  for (const t of shapes.things) { dot(t.at, Math.max(3, s * 2.2), '#1b130b'); dot(t.at, Math.max(2, s * 1.6), THING[t.def] ?? '#ddd'); }
  ctx.font = `700 ${Math.round(Math.max(12, Math.min(20, s * 7)))}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const l of shapes.labels) { ctx.lineWidth = 3; ctx.strokeStyle = '#000a'; ctx.strokeText(l.text, ...l.at); ctx.fillStyle = '#fff'; ctx.fillText(l.text, ...l.at); }
}

const choices = (name, list, label) => `<fieldset><legend>${label}</legend>${list.map(([v, words]) => `<label><input type="radio" name="mm-${name}" value="${v}"><span>${words}</span></label>`).join('')}</fieldset>`;
let box = null;
// Opens the screen. `grid`: the table's, chosen at the start. `actions`: [{ id, words, ask?(), run(map) }]: `ask` gives a warning, shown before a second tap; `run` returns words if it could not, else the screen closes.
export function openMapMaker({ grid = 'hex', actions }) {
  if (!box) {
    box = document.createElement('dialog');
    box.id = 'mapmaker';
    box.setAttribute('aria-labelledby', 'mm-title');
    box.innerHTML = `<h2 id="mm-title">Make one for me</h2>${choices('kind', KINDS, 'Kind')}${choices('size', SIZES, 'Size')}${choices('grid', GRIDS, 'Grid')}
      <canvas id="mm-preview" role="img"></canvas><p class="note" id="mm-about" role="status"></p><p class="note" id="mm-msg" role="alert" hidden></p>
      <div class="row" id="mm-actions"></div><div class="row"><button type="button" id="mm-another">Another</button><button type="button" id="mm-close" class="quiet">Close</button></div>`;
    document.body.append(box);
    box.addEventListener('keydown', (ev) => ev.stopPropagation());      // the table's keys are not for this screen (Escape still closes a dialog)
  }
  const $ = (id) => box.querySelector(`#${id}`), chosen = (name) => box.querySelector(`input[name="mm-${name}"]:checked`).value;
  let seed = firstSeed(), map = null, sure = null;
  const say = (words) => { $('mm-msg').textContent = words ?? ''; $('mm-msg').hidden = !words; };
  const calm = () => { if (sure) { sure.button.textContent = sure.words; sure.button.classList.remove('sure'); sure = null; } say(''); };
  const paint = () => {
    const canvas = $('mm-preview'), ratio = globalThis.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawPreview(ctx, previewShapes(map, w, h), w, h);
  };
  const make = () => {
    calm();
    map = makeMap({ kind: chosen('kind'), size: chosen('size'), grid: chosen('grid') }, () => seed, () => { seed = nextSeed(seed); });
    $('mm-about').textContent = aboutMap(map);
    $('mm-preview').setAttribute('aria-label', `The map from above: ${aboutMap(map)}`);
    paint();
  };
  for (const [name, value] of [['kind', 'rooms'], ['size', 'medium'], ['grid', grid === 'square' ? 'square' : 'hex']]) if (!box.dataset.used || name === 'grid') box.querySelector(`input[name="mm-${name}"][value="${value}"]`).checked = true;
  box.dataset.used = '1';
  for (const input of box.querySelectorAll('input')) input.onchange = make;
  $('mm-another').onclick = () => { seed = nextSeed(seed); make(); };
  $('mm-close').onclick = () => box.close();
  $('mm-actions').replaceChildren(...actions.map((a) => {
    const button = document.createElement('button');
    button.type = 'button'; button.id = `mm-${a.id}`; button.textContent = a.words;
    button.onclick = () => {
      const warning = sure?.button === button ? null : a.ask?.();
      if (warning) { calm(); sure = { button, words: a.words }; button.classList.add('sure'); button.textContent = `Tap again: ${a.words.toLowerCase()}`; say(warning); return; }
      calm();
      const why = a.run(structuredClone(map));
      if (why) say(why); else box.close();
    };
    return button;
  }));
  box.showModal();
  make();
  $('mm-another').focus({ preventScroll: true });
}

// The buttons that open it: in the DM's Map section (`#dm-make`), in the editor's Map file row (`#ed-make`) and under Make a map on the start page (`#map-make`). At a table nothing changes
// until the DM takes a map, after the same warning a stock map gets; from the start page it becomes the map being made (kept on the device, and offered as "Your map" when a game is started).
export function initMapMaker({ state, isDM, act, busy, toast, editor, ask, startGrid, replaces, workshop }) {
  const load = (map) => {
    if (!isDM()) return 'Only the DM can change the map.';
    if (state().encounter) return 'The map can’t change in the middle of a fight.';
    if (busy()) return 'The monsters are still moving. Try again in a moment.';        // act() would drop it
    act({ type: 'loadMap', map });
    toast('The map was loaded.', true);
    return null;
  };
  const at = (more) => () => openMapMaker({
    grid: state()?.map?.grid,
    actions: [{ id: 'use', words: 'Use this map', ask: () => ask('this map'), run: load }, ...more],
  });
  const $ = (id) => document.getElementById(id);
  $('dm-make').onclick = at([{ id: 'edit', words: 'Open in the editor', ask: () => ask('this map'), run: (map) => { const why = load(map); if (!why) editor.start(); return why; } }]);
  $('ed-make').onclick = at([]);
  $('map-make').onclick = () => openMapMaker({
    grid: startGrid(),
    actions: [{ id: 'edit', words: 'Open in the editor', ask: () => (replaces() ? 'This replaces the map you were making.' : null), run: (map) => { workshop(map); return null; } }],
  });
}
