// The DM's water and tide controls (docs/specs/fly-swim-control.md, E3; issue #854). A section of "Map, sight and light": choose cells (tap or drag on the map, or a room by
// name), then raise or lower them 5 feet, set a surface, or start a tide that moves each round of a fight; a list of the running tides with Stop. Every button sends one `water`
// action (rules `tides.js`); the engine's refusal comes back through `refused()` and is shown in the section as well as in the toast. Pure helpers first (tested in
// test/water.test.js), then the screen.
// Every height typed here is feet on the map's own scale, as a floor's is, never a depth of water (#1755: in a cave whose floor is at -140, "to 15" is 155 feet of water, not 15). The section
// says so, says where the chosen cells stand now (`levelOf`), and says what the tide as typed would do before it is sent (`planText`).
import { key as cellKey, col as cellCol, gridOf } from './shared/grid.js';
import { topOf, floorOf, MAX_CELLS } from './shared/tides.js';
import { inWater } from './shared/space.js';
import { TILES, WATER_DEPTH, depthOk } from './shared/content/terrain.js';

// The level a tapped hex is on: the one whose tile there has its top at the hex's height, else the first level with a tile there.
export function levelAt(map, hex) {
  const k = cellCol(hex), have = (map?.levels ?? []).filter((l) => l.tiles?.[k]);
  return (have.find((l) => hex.z !== undefined && l.z + (l.tiles[k].h ?? 0) === hex.z) ?? have[0])?.id ?? null;
}
// A tap on a hex adds it to the cells chosen, or takes it out. Cells are all of one level: a tap on another level is told so. -> { sel } or { why }
export function toggle(sel, map, hex) {
  const level = levelAt(map, hex), k = cellCol(hex);
  if (!level) return { why: 'There is no ground to change there.' };
  if (sel.level && sel.level !== level && sel.cells.length) return { why: `The water of one level at a time: these cells are on "${sel.level}". Clear them first.` };
  const has = sel.cells.includes(k), cells = has ? sel.cells.filter((c) => c !== k) : [...sel.cells, k];
  return { sel: { level: cells.length ? level : null, cells, region: '' } };
}
// A height typed in feet: a whole multiple of 5, else null.
export const feetOf = (text) => { const t = String(text ?? '').trim(); if (!/^[+-]?\d+$/.test(t)) return null; const n = Number(t); return n % 5 === 0 ? n : null; };
// Where the water is to change: a region by name, or the cells chosen. -> the part of a `water` action that says where, or null
export const where = (sel) => (sel.region ? { region: sel.region } : sel.cells.length ? { level: sel.level, cells: sel.cells } : null);
// The action for one button. `what` is { by } (raise or lower), { surface }, or { surface?, rise: { by, to } }.
export const waterAction = (sel, what) => { const at = where(sel); return at ? { type: 'water', ...at, ...what } : null; };
export const stopAction = (id) => ({ type: 'water', tide: id, stop: true });
const sgn = (n) => (n > 0 ? `+${n}` : String(n));
// One running tide in words: "T1: 12 cells on ground, now at 0 ft, by +5 each round to 5 ft".
export const tideText = (t, map) => {
  const lvl = map?.levels?.find((l) => l.id === t.level)?.name ?? t.level;
  return `${t.id}: ${t.cells.length} cell${t.cells.length === 1 ? '' : 's'} on ${lvl}, now at ${t.at} ft, ${sgn(t.by)} ft each round to ${t.to} ft`;
};
// The tides to list, each with why it is not moving now (`note`, '' in a fight on its own map): one on another map waits for that map, and outside a fight every one waits for the next (#2265).
export const tideNote = (t, S) => (t.map !== S.map?.id ? 'Waiting, on another map: it moves again in the next fight on that map.' : S.encounter ? '' : 'No fight now: it moves again in the next fight on this map.');
export const tideRows = (S) => (S?.tides ?? []).map((t) => ({ id: t.id, text: tideText(t, S.map), waits: t.map !== S.map?.id, note: tideNote(t, S) }));

// Where the chosen cells stand now, read as the engine reads them for a tide with no start height (rules tides.js `waterChange`): `floor` is their lowest floor and `high` their highest,
// `water` the highest water standing on them (null: none), `start` where such a tide begins (the water, else the lowest floor). -> null when nothing on the map is chosen.
export function levelOf(map, sel) {
  const room = sel.region ? map?.regions?.find((r) => r.id === sel.region) : null;
  const level = map?.levels?.find((l) => l.id === (room ? room.level : sel.level));
  const tiles = level ? (room ? room.hexes : sel.cells).map((k) => level.tiles[k]).filter(Boolean) : [];
  if (!tiles.length) return null;
  const floors = tiles.map((t) => floorOf(level, t)), wet = tiles.filter((t) => t.t === 'water' && depthOk(t.depth));
  const floor = Math.min(...floors), water = wet.length ? Math.max(...wet.map((t) => topOf(level, t))) : null;
  return { floor, high: Math.max(...floors), water, start: water ?? floor };
}
// #2461: the water standing on the map, one body for each level and surface height: [{ level, surface, cells }].
export function standingWater(map) {
  const out = new Map();
  for (const level of map?.levels ?? []) for (const [k, t] of Object.entries(level.tiles ?? {})) {
    if (t.t !== 'water' || !depthOk(t.depth)) continue;
    const surface = topOf(level, t), id = `${level.id} ${surface}`;
    if (!out.has(id)) out.set(id, { level: level.id, surface, cells: [] });
    out.get(id).cells.push(k);
  }
  return [...out.values()];
}
const heights = (bodies) => [...new Set(bodies.map((b) => b.surface))].sort((a, b) => a - b);
// The choice the section starts with: the map's water when it is all one body that fits in one change. Marked `auto`: picking on the map starts afresh. -> sel or null
export function startSel(map) {
  const [body, ...more] = standingWater(map);
  return body && !more.length && body.cells.length <= MAX_CELLS ? { level: body.level, cells: body.cells, region: '', auto: true } : null;
}
// The heights the form starts with: the water on the chosen cells, else the one height beside them, else the one height on the map; "to" is one step of `by` (5 ft) past it. -> { surface, to } or null
export function formDefaults(map, sel, by = 5) {
  const lv = levelOf(map, sel), one = (list) => (list.length === 1 ? list[0] : null);
  const surface = lv?.water ?? (lv ? one(waterBeside(map, sel, Infinity).surfaces) : null) ?? one(heights(standingWater(map)));
  return surface === null ? null : { surface, to: surface + Math.sign(by) * 5 };
}
// With no cells chosen: how the DM picks the water, where the section cannot choose it. '' where all the water stands at one height on one level.
export function chooseWords(map) {
  const bodies = standingWater(map), at = heights(bodies);
  if (!bodies.length) return 'No water stands on this map: choose cells with "Pick on the map" or a room by name, then type the height.';
  if (bodies.length === 1) return '';
  return `Water stands ${at.length === 1 ? `at ${at[0]} ft on more than one level` : `at ${listed(at)} ft`}: pick one of them with "Pick on the map" or a room by name.`;
}
// The same in words, for the line under the count of cells: "Their floor is at -140 ft; no water stands on them."
export const levelText = (lv) => (!lv ? '' : `Their floor is ${lv.floor === lv.high ? `at ${lv.floor} ft` : `from ${lv.floor} to ${lv.high} ft`}; ${lv.water === null ? 'no water stands on them' : `the water stands at ${lv.water} ft`}.`);
// What the tide as typed would do, before it is sent: where it starts, where it stops, how far that is and how many rounds, and how deep the water is at the end. `to` and `from` are heights
// (`from` null: no start typed), `by` the feet each round. A tide that could not run is said as that, with the reason a depth typed as a height gives.
export function planText(lv, { by, to, from = null }) {
  if (!lv || to === null || !by) return '';
  const start = from ?? lv.start, far = Math.abs(to - start), rounds = Math.ceil(far / Math.abs(by)), deep = (z) => z - lv.floor;
  if (by > 0 ? start >= to : start <= to) return `As typed, no tide: it would start at ${start} ft, and ${sgn(by)} ft each round never reaches ${to} ft. "to" is a height, not a depth.`;
  const end = deep(to) > WATER_DEPTH.max ? `past the deepest water there can be (${WATER_DEPTH.max} ft): the tide stops there` : deep(to) > 0 ? `${deep(to)} ft deep over the lowest floor at the end` : 'no water over the lowest floor at the end';
  const run = `${far} ft ${by > 0 ? 'up' : 'down'} in ${rounds} round${rounds === 1 ? '' : 's'} of a fight; ${end}`;
  if (from === null) return `As typed: from ${start} ft to ${to} ft, ${run}. Nothing changes until a round of a fight ends.`;
  return `As typed: the water is set to ${from} ft at once${deep(from) > 0 ? ` (${deep(from)} ft deep over the lowest floor)` : ''}, then to ${to} ft, ${run}. The tide first moves when a round of a fight ends.`;
}

// The water beside the chosen cells (#2246: a causeway is one room and the sea it lies in another, and a tide on the room alone left a block of water standing over the sea). `to` is the surface the DM
// asks for (null: none typed). Water counts when the change would leave it lower or higher than the chosen cells: rising, its surface is below the new one, or at or below where they stand now (a
// "Raise 5 ft" leaves it behind); falling, it stands above the new one and no higher than where they are. From each such cell that touches them, all the water joined to it at the same surface is
// found, through cells joined side to side (never corner to corner). `keys` is what fits in one change beside the chosen cells (the engine's MAX_CELLS), nearest first; `total` all of it; `surfaces`
// theirs, lowest first; `wet` whether water stands on a chosen cell. `dry` counts the dry ground joined to all of that (chosen and `keys`) whose floor is below `to`, followed onward through such ground
// only, never through a wall-like tile or ground at or above `to` (#2265): it is not chosen, and would stand dry behind the water. `low` is what of it fits in one change too, nearest first.
// -> null when nothing on the map is chosen.
export function waterBeside(map, sel, to = null) {
  const lv = levelOf(map, sel);
  if (!lv) return null;
  const room = sel.region ? map.regions.find((r) => r.id === sel.region) : null;
  const level = map.levels.find((l) => l.id === (room ? room.level : sel.level)), G = gridOf(map), now = lv.start;
  const chosen = (room ? room.hexes : sel.cells).filter((k) => level.tiles[k]), mine = new Set(chosen);
  const sides = (k) => { const [q, r] = k.split(',').map(Number), at = { q, r }; return G.neighbors(at).filter((n) => G.edgeOf(at, n) >= 0).map(cellCol).filter((n) => level.tiles[n]); };
  const surfaceOf = (k) => { const t = level.tiles[k]; return t.t === 'water' && depthOk(t.depth) ? topOf(level, t) : null; };
  const left = (z) => (to !== null && to < now ? z > to && z <= now : z <= now || (to !== null && z < to));
  const seen = new Set(), water = [];
  const take = (k) => { seen.add(k); water.push(k); };
  for (const k of chosen) for (const n of sides(k)) if (!mine.has(n) && !seen.has(n) && surfaceOf(n) !== null && left(surfaceOf(n))) take(n);
  for (let i = 0; i < water.length; i++) for (const n of sides(water[i])) if (!mine.has(n) && !seen.has(n) && surfaceOf(n) === surfaceOf(water[i])) take(n);      // `water` grows as it is walked
  const keys = water.slice(0, Math.max(0, MAX_CELLS - chosen.length));
  const walk = [...chosen, ...keys], all = new Set(walk), low = [];
  if (to !== null) for (let i = 0; i < walk.length; i++) for (const n of sides(walk[i])) {      // `walk` grows as it is walked
    const t = level.tiles[n];
    if (all.has(n) || t.t === 'water' || TILES[t.t]?.cost === Infinity || floorOf(level, t) >= to) continue;
    all.add(n); walk.push(n); low.push(n);
  }
  return { level: level.id, chosen, keys, total: water.length, surfaces: [...new Set(water.map(surfaceOf))].sort((a, b) => a - b), wet: lv.water !== null,
    dry: low.length, low: low.slice(0, Math.max(0, MAX_CELLS - chosen.length - keys.length)) };
}
// #2272: all of it at once, for the press after the first: the water beside, then the low ground, then what that ground opens onto, as the two buttons in turn would, until neither is left or one
// change is full. -> { sel, took, lowTook }: the choice grown, and the cells of water and of low ground added.
export function takeRest(map, sel, to = null) {
  let at = sel, took = 0, lowTook = 0;
  for (;;) {
    const f = waterBeside(map, at, to), more = f?.keys.length ? f.keys : f?.low ?? [];
    if (!more.length) return { sel: at, took, lowTook };
    if (f.keys.length) took += more.length; else lowTook += more.length;
    at = { level: f.level, cells: [...f.chosen, ...more], region: '' };      // every pass adds cells, and `more` is never past MAX_CELLS
  }
}
const many = (n) => `${n.toLocaleString('en-US')} cell${n === 1 ? '' : 's'}`;
const listed = (words) => (words.length < 2 ? String(words[0]) : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
// The same in words, for the line under the choice. `took` is how many cells of water its button has added to the choice, `lowTook` how many of low ground the other has. '' when there is nothing
// to say: no water beside, none taken in, and no low ground beside chosen water.
export function besideWords(found, { to = null, took = 0, lowTook = 0 } = {}) {
  if (!found || (!found.total && !took && !lowTook && !(found.wet && found.dry))) return '';
  const out = [];
  if (found.total) {
    out.push(`The water beside them (${many(found.total)}) stays at ${listed(found.surfaces)} ft.`);
    if (!found.keys.length) out.push(`No more of it fits: one change takes ${many(MAX_CELLS)} at most.`);
    else if (found.keys.length < found.total) out.push(`One change takes ${many(MAX_CELLS)} at most: the button adds the nearest ${many(found.keys.length)} of it.`);
  } else if (took) out.push(`The water beside them is taken in: ${many(took)}.`);
  if (lowTook) out.push(`The low ground is taken in: ${many(lowTook)}.`);
  if (found.dry) {
    out.push(`${many(found.dry)} of dry ground beside ${found.total || took ? 'it' : 'them'} ${found.dry === 1 ? 'lies' : 'lie'} lower than ${to} ft and would stand dry behind the water.`);
    // (while there is water still to take, its own sentence says the limit)
    if (!found.total && found.low.length < found.dry) out.push(found.low.length ? `One change takes ${many(MAX_CELLS)} at most: the button adds the nearest ${many(found.low.length)} of that ground.` : `None of that ground fits: one change takes ${many(MAX_CELLS)} at most.`);
  }
  return out.join(' ');
}
// A hosted table takes a player's or a DM's action up to a few kilobytes (the server's MAX_ACTION_BYTES), which a few hundred cells fill: its refusal is said as that, with the count. Any other
// refusal is the engine's own words.
export const refusalWords = (msg, n) => (msg === 'That action is too large.' && n ? `${many(n)} are more than a hosted table takes in one change (a few hundred). Nothing changed: Clear, then choose fewer.` : msg);

// What a sent water action does, in words: "10 cells lowered 5 ft", "3 cells set to a surface of 0 ft", "a tide started on 4 cells".
export const doneText = (a, n) => {
  const cells = `${n} cell${n === 1 ? '' : 's'}`;
  if (a.rise) return `A tide started on ${cells}, ${sgn(a.rise.by)} ft each round to ${a.rise.to} ft.`;
  if (a.by !== undefined) return `${cells[0].toUpperCase()}${cells.slice(1)} ${a.by > 0 ? 'raised' : 'lowered'} ${Math.abs(a.by)} ft.`;
  if (a.surface !== undefined) return `${cells[0].toUpperCase()}${cells.slice(1)} set to a surface of ${a.surface} ft.`;
  return 'Done.';
};

// ---- a tide moves at the start of a round (#1887): the words of its log line and its toast ----
// A player is sent `{ type: 'water', by }` (view-events.js `tideStep`): only that the water they can see moved, and by how much (up is positive). The DM is sent the engine's own event for a step: `{ tide, level,
// surface, by, keys, cells }`, `by` what the step really moved the water (a short last step too) and `keys` the cells it changed. The words, "The water rises 5 ft.", are the same for both; the DM's add
// which tide and where it stands ("Sea cave water: now 5 ft deep over the lowest ground", read over the tide's cells while it runs, else over the cells the step changed); and either is told which of
// the heroes the viewer plays are in the water now ("Jed is in the water."). -> { line, toast } or null for an event that is not a step.
export const riseWords = (by) => (by > 0 ? `The water rises ${by} ft.` : by < 0 ? `The water falls ${-by} ft.` : 'The water moves.');
export const heroWords = (names) => (!names.length ? '' : names.length === 1 ? `${names[0]} is in the water.` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are in the water.`);
// How deep the tide's water now stands over the lowest ground of its cells, or null where that cannot be read.
export function tideDepth(map, level, cells, surface) {
  const l = map?.levels?.find((x) => x.id === level), tiles = (cells ?? []).map((k) => l?.tiles?.[k]).filter(Boolean);
  return tiles.length ? surface - Math.min(...tiles.map((t) => floorOf(l, t))) : null;
}
export function tideWords(ev, { S, heroes = [], dm = false }) {
  if (ev?.type !== 'water' || ev.stop || ev.set) return null;
  const by = Number.isInteger(ev.by) ? ev.by : null;
  if (by === null) return null;
  let where = '';
  if (dm && typeof ev.tide === 'string' && Number.isFinite(ev.surface)) {
    const rec = (S?.tides ?? []).find((t) => t.id === ev.tide), name = S?.map?.levels?.find((l) => l.id === ev.level)?.name ?? ev.level, deep = tideDepth(S?.map, ev.level, rec?.cells ?? ev.keys, ev.surface);
    where = deep === null ? ` ${name} water: now at ${ev.surface} ft.` : deep > 0 ? ` ${name} water: now ${deep} ft deep over the lowest ground.` : ` ${name} water: no water over the lowest ground.`;
  }
  const wet = heroWords(heroes.filter((e) => inWater(S, e)).map((e) => e.name)), say = riseWords(by);
  return { line: `${say}${where}${wet ? ` ${wet}` : ''}`, toast: wet ? `${say} ${wet}` : say };
}

export function initWater({ act, toast, getState, closeMenu, refresh, tileHex, dmLevel }) {
  const touched = new Set();      // #2461: the height fields the DM has typed in on this map: never filled over
  let seenMap = null, filledMap = null;
  let sel = { level: null, cells: [], region: '' }, picking = false, said = '', sentAt = 0, sentCells = 0, typed = 'to';
  const host = document.getElementById('dm-water');
  const mk = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
  const btn = (id, text, onclick) => mk('button', { type: 'button', id, textContent: text, onclick });
  const num = (id, label, value, step = 5) => mk('label', { className: 'water-num' }, label, mk('input', { id, type: 'number', value, step, inputMode: 'numeric' }));
  const regionSel = mk('select', { id: 'water-region', ariaLabel: 'A room by name' });
  const pickBtn = btn('water-pick', 'Pick on the map', () => { picking = !picking; if (picking) { if (sel.auto) sel = { level: null, cells: [], region: '' }; closeMenu(); } refresh(); });
  const clearBtn = btn('water-clear', 'Clear', () => { sel = { level: null, cells: [], region: '' }; picking = false; say(''); refresh(); });
  const count = mk('p', { id: 'water-count', className: 'note' });
  const level = mk('p', { id: 'water-level', className: 'note', hidden: true }), plan = mk('p', { id: 'water-plan', className: 'note', hidden: true });
  const says = mk('p', { id: 'water-says', className: 'note', role: 'status', hidden: true });
  // #2246: the water beside the choice, under it, with the one button that takes it in.
  const beside = mk('p', { id: 'water-beside', className: 'note', role: 'status', hidden: true });
  const takeBtn = btn('water-take', 'Take that water in too', () => {
    const S = getState(), f = found(S);
    if (begun() && f && (f.keys.length || f.low.length)) {
      const r = takeRest(S.map, sel, asked());
      sel = { ...r.sel, took: (sel.took ?? 0) + r.took, lowTook: (sel.lowTook ?? 0) + r.lowTook }; say(''); return refresh();
    }
    if (!f?.keys.length) return;
    sel = { level: f.level, cells: [...f.chosen, ...f.keys], region: '', took: (sel.took ?? 0) + f.keys.length, lowTook: sel.lowTook }; say(''); refresh();
  });
  takeBtn.hidden = true;
  // #2272: one of them has been pressed: from then on this one button takes everything left, water or low ground.
  const begun = () => !!(sel.took || sel.lowTook);
  // #2265: then the low dry ground joined to the choice, which would else stand as holes in the water. Offered once no water beside is left to take, since that ground may lie beyond it.
  const lowBtn = btn('water-low', 'Take that low ground in too', () => {
    const f = found(getState());
    if (!f?.low.length || f.keys.length) return;
    sel = { level: f.level, cells: [...f.chosen, ...f.low], region: '', took: sel.took, lowTook: (sel.lowTook ?? 0) + f.low.length }; say(''); refresh();
  });
  lowBtn.hidden = true;
  const by = mk('select', { id: 'water-by', ariaLabel: 'Tide: feet each round' }, ...[5, 10, -5, -10].map((n) => mk('option', { value: n, textContent: `${sgn(n)} ft` })));
  const from = num('water-from', 'Start at height (ft)', '', 5), to = num('water-to', 'to height (ft)', 5, 5), surf = num('water-surf', 'Surface height (ft)', 0, 5);
  const tides = mk('div', { id: 'water-tides' });
  host.replaceChildren(mk('h3', { textContent: 'Water and tides' }),
    mk('p', { className: 'note', textContent: 'Choose the cells, then change their water. A height is feet on the map\'s own scale, as a floor\'s is: not a depth of water. A tide moves each round of a fight; outside a fight it waits.' }),
    mk('div', { className: 'row' }, regionSel, pickBtn, clearBtn), count, level, beside, takeBtn, lowBtn,
    mk('div', { className: 'row' }, btn('water-up', 'Raise 5 ft', () => send({ by: 5 })), btn('water-down', 'Lower 5 ft', () => send({ by: -5 }))),
    mk('div', { className: 'row' }, surf, btn('water-set', 'Set surface', () => { const v = feetOf(surf.querySelector('input').value); if (v === null) return say('A surface is a height in feet, a multiple of 5.'); send({ surface: v }); })),
    mk('div', { className: 'row' }, mk('label', { className: 'water-num' }, 'Rise each round by', by), to, from,
      btn('water-tide', 'Start a tide', () => {
        const t = feetOf(to.querySelector('input').value), f = from.querySelector('input').value.trim();
        if (t === null) return say('A tide stops at a height in feet, a multiple of 5.');
        if (f !== '' && feetOf(f) === null) return say('A tide starts at a height in feet, a multiple of 5, or leave it empty.');
        send({ ...(f !== '' ? { surface: feetOf(f) } : {}), rise: { by: Number(by.value), to: t } });
      })),
    plan, says, mk('h4', { textContent: 'Running tides' }), tides);
  regionSel.onchange = () => { sel = { level: null, cells: [], region: regionSel.value }; picking = false; say(''); refresh(); };
  // The surface the DM asks for, for the water beside: the one typed last, "to height" of the tide (as it starts) or the surface to set.
  const asked = () => feetOf((typed === 'surf' ? surf : to).querySelector('input').value);
  const found = (S) => (S?.map && !S.map.holding ? waterBeside(S.map, sel, asked()) : null);
  // The lines that say what the numbers mean: where the chosen cells stand, the water beside them, and what the tide as typed would do. Written again on every refresh and as the DM types.
  function explain(S = getState()) {
    if (S?.map && !S.map.holding) {
      const d = formDefaults(S.map, sel, Number(by.value));
      for (const [field, value] of [[surf, d?.surface ?? 0], [to, d?.to ?? 5]]) if (!touched.has(field)) field.querySelector('input').value = value;
    }
    const lv = S?.map && !S.map.holding ? levelOf(S.map, sel) : null, f = from.querySelector('input').value.trim();
    const words = levelText(lv), tide = planText(lv, { by: Number(by.value), to: feetOf(to.querySelector('input').value), from: f === '' ? null : feetOf(f) });
    level.hidden = !words; level.textContent = words;
    const near = found(S), line = besideWords(near, { to: asked(), took: sel.took, lowTook: sel.lowTook });
    if (beside.textContent !== line) beside.textContent = line;      // a status line is read out when it changes: not written again when it has not
    beside.hidden = !line; takeBtn.hidden = !(near?.keys.length || (begun() && near?.low.length));
    takeBtn.textContent = begun() ? 'Take the rest in too' : 'Take that water in too';
    lowBtn.hidden = begun() || !line || !near.low.length || near.keys.length > 0;
    plan.hidden = !tide || (f !== '' && feetOf(f) === null); plan.textContent = plan.hidden ? '' : tide;
  }
  const typing = (field, own) => () => { typed = field; if (own) touched.add(own); explain(); };
  by.onchange = typing('to'); to.querySelector('input').oninput = typing('to', to); from.querySelector('input').oninput = typing('to'); surf.querySelector('input').oninput = typing('surf', surf);
  // #2461: the first time the section comes on screen on a map, its one body of water is chosen.
  if (globalThis.IntersectionObserver) new IntersectionObserver((seen) => {
    const S = getState();
    if (!seen.some((x) => x.isIntersecting) || !S?.map || S.map.holding || filledMap === S.map.id) return;
    filledMap = S.map.id;
    const start = !picking && !sel.region && !sel.cells.length ? startSel(S.map) : null;
    if (start) { sel = start; refresh(); }
  }).observe(host);

  // #2214: a line that says what was done is in the text's own colour; only a refusal is the red of the section's style.
  function say(text, done = false) { said = text; says.hidden = !text; says.textContent = text; says.style.color = done ? 'inherit' : ''; }
  function send(what) {
    const a = waterAction(sel, what);
    if (!a) return say('Choose cells first: pick them on the map, or a room by name.');
    const S = getState(), room = a.region ? S?.map.regions.find((r) => r.id === a.region) : null;
    sentCells = room ? room.hexes.length : a.cells.length;
    say(doneText(a, sentCells), true); sentAt = Date.now();      // said first: a refusal, if one comes, replaces it (refused)
    started = a.rise ? sel : null;
    if (a.rise) { sel = { level: null, cells: [], region: '' }; picking = false; }      // #2210: a tide started is done with its cells: they are lit no longer (a refusal gives them back)
    act(a);
    if (a.rise) refresh();
  }
  let started = null;      // the cells of the tide just sent, until the table has taken it
  host.addEventListener('click', (ev) => { const b = ev.target.closest('[data-stop]'); if (b) { sentAt = Date.now(); sentCells = 0; act(stopAction(b.dataset.stop)); } });

  // Dragging over hexes while picking: the first hex says whether the stroke adds or takes out; each hex crossed (the stroke is sampled every few pixels) does it.
  let stroke = null;
  const at = (x, y) => { const S = getState(), l = S.map.levels.find((v) => v.id === sel.level) ?? dmLevel(); return l ? { l, h: tileHex(x, y, l) } : {}; };
  const put = (l, h) => {
    if (!h || !l.tiles[cellCol(h)]) return;
    if (sel.level && sel.level !== l.id && sel.cells.length) return;
    const k = cellCol(h), has = sel.cells.includes(k);
    if (stroke.add === undefined) stroke.add = !has;
    if (stroke.add === has) return;
    const cells = has ? sel.cells.filter((c) => c !== k) : [...sel.cells, k];
    sel = { level: cells.length ? l.id : null, cells, region: '' }; stroke.moved = true;
  };
  const drag = {
    down(x, y) { if (!picking) return false; const { l, h } = at(x, y); if (!l || !h) return false; stroke = { add: undefined, last: [x, y] }; put(l, h); refresh(); return true; },
    move(x, y) {
      if (!stroke) return;
      const [x0, y0] = stroke.last, n = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / 6)), before = sel.cells.length;
      for (let i = 1; i <= n; i++) { const { l, h } = at(x0 + (x - x0) * i / n, y0 + (y - y0) * i / n); if (l) put(l, h); }
      stroke.last = [x, y]; if (sel.cells.length !== before) refresh();
    },
    end() { stroke = null; }, cancel() { stroke = null; },
  };

  return {
    drag,
    picking: () => picking,
    stop() { picking = false; },
    hint: () => `Water: tap or drag over hexes to choose them (${sel.cells.length} chosen). Done picking ends this.`,
    // A tap on the map while picking: true if it was ours.
    tap(hex) {
      if (!picking || !hex) return false;
      const S = getState(), r = toggle(sel, S.map, hex);
      if (r.why) toast(r.why); else { sel = r.sel; say(''); }
      refresh(); return true;
    },
    // The hexes chosen, as keys with their height, for the map to light up.
    marks() {
      const S = getState(), l = S?.map.levels.find((x) => x.id === (sel.region ? S.map.regions.find((r) => r.id === sel.region)?.level : sel.level));
      const keys = sel.region ? S.map.regions.find((r) => r.id === sel.region)?.hexes ?? [] : sel.cells;
      return l ? keys.filter((k) => l.tiles[k]).map((k) => { const [q, r] = k.split(',').map(Number); return cellKey({ q, r, z: l.z + (l.tiles[k].h ?? 0) }); }) : [];
    },
    // Called on every refresh of the table UI.
    sync(S) {
      host.hidden = !!S.map.holding;
      if (seenMap !== S.map.id) { seenMap = S.map.id; filledMap = null; touched.clear(); if (sel.auto) sel = { level: null, cells: [], region: '' }; }
      const rooms = S.map.regions;
      if (sel.region && !rooms.some((r) => r.id === sel.region)) sel.region = '';
      if (sel.level && !S.map.levels.some((l) => l.id === sel.level)) sel = { level: null, cells: [], region: '' };
      regionSel.replaceChildren(mk('option', { value: '', textContent: rooms.length ? 'Choose a room…' : 'No rooms on this map' }), ...rooms.map((r) => mk('option', { value: r.id, textContent: `${r.name} (${r.hexes.length})` })));
      regionSel.value = sel.region; regionSel.disabled = !rooms.length;
      pickBtn.textContent = picking ? 'Done picking' : 'Pick on the map'; pickBtn.setAttribute('aria-pressed', String(picking));
      const room = rooms.find((r) => r.id === sel.region), n = room ? room.hexes.length : sel.cells.length;
      count.textContent = n ? `${n} cell${n === 1 ? '' : 's'} chosen${room ? `: ${room.name}` : ` on ${S.map.levels.find((l) => l.id === sel.level)?.name ?? sel.level}`}${sel.auto ? ', the water standing there' : ''}.`
        : ['No cells chosen.', S.map.holding ? '' : chooseWords(S.map)].filter(Boolean).join(' ');
      clearBtn.disabled = !n && !picking;
      explain(S);
      const rows = tideRows(S);
      tides.replaceChildren(...(rows.length ? rows.map((t) => mk('div', { className: 'req', id: `water-tide-${t.id}` }, mk('span', { textContent: t.text }, ...(t.note ? [mk('small', { textContent: t.note })] : [])),
        mk('button', { type: 'button', textContent: 'Stop', className: 'water-stop', ariaLabel: `Stop tide ${t.id}` }))) : [mk('p', { className: 'note', textContent: 'No tide is running.' })]));
      tides.querySelectorAll('.water-stop').forEach((b, i) => { b.dataset.stop = rows[i].id; });
    },
    // The table refused something: if it was ours (just sent), say why in the section.
    refused(msg) { if (Date.now() - sentAt < 5000) { say(refusalWords(msg, sentCells)); sentAt = 0; if (started) { sel = started; started = null; refresh(); } } },
  };
}
