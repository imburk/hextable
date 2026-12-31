// The map object builder (docs/specs/homebrew.md, Decision 7, stage B13, objects): what the builder screen of homebrew.js is told about a thing on the map: a door,
// a thing in a hex or a pile, its states, what a creature can do with it and what sets it off. The screen, the pack, the drafts, the step cards and Save are
// homebrew.js's own; here are the object's blank, the copy of one of the game's objects, its sections, its tier and where each sentence of the linter is written.
// The draft IS the entry, as for a spell: a control changes one field, drawing changes nothing, and what has no control of its own has one from the shapes
// (homebrewcards.js). The form computes no rules: `lintEntry` judges and `readEntry` reads. Everything is put on the page as text.
// One thing differs: a state or a use added here has a stand-in id (`new-1`) while it is being made, since what points to it (a use, a trigger, the first state)
// holds the id; the id is made from its name when it is saved.
import { ABILITIES, OBJECT_BLOCKS, OBJECT_KINDS, OBJECT_SIZES, SKILLS, TRIGGERS, USE_TIMES, HOMEBREW_RANGES } from './shared/content/schema.js';
import { shapesOf } from './shared/content/shapes.js';
import { readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { blankStep, finish, placeProblems, problemsOf, slugOf } from './homebrew.js';
import { fieldsOf, foldCard, holder, picker, spot, under } from './homebrewcards.js';

// Read when first needed: probing the linter for the shapes takes a moment no page should pay as it loads.
let shapes = null;
export const objectShapes = () => (shapes ??= shapesOf('objects'));
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };
const arr = (v) => (Array.isArray(v) ? v : []);
const statesOf = (e) => (plain(e.states) ? e.states : {});

const ABILITY = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const KIND = { door: 'A door (on an edge)', thing: 'A thing (in a hex)', pile: 'A pile of items' };
const BLOCKS = { move: 'Stops movement', sight: 'Stops sight (a door only)' };
const TIME = { free: 'No action', action: 'An action' };
const ON = { enter: 'A creature steps onto it', leave: 'A creature leaves it', near: 'A creature comes near', turn: 'A creature starts its turn on it' };
const FIND = { search: 'A Search (Wisdom, Perception)', study: 'A Study (Intelligence, Investigation)' };
const ENDS_WORDS = { targetStart: 'At the start of its next turn', targetEnd: 'At the end of its next turn', save: 'When it saves, at the end of each of its turns', damaged: 'When it takes damage' };

// ---------- the entry ----------
export const blankObject = () => ({ id: '', name: '', kind: 'thing', source: '', tier: 'auto', checked: false, text: '', states: { 'new-1': { name: 'as it is', blocks: [] } }, initial: 'new-1', use: [] });
// The game's objects a table's own may be a copy of. Left out are those the engine plays by their name (a trapdoor to climb through, a glyph, a portal and its
// circle), where a copy under another name would do nothing of it.
const NOT_COPIED = ['trapdoor', 'glyph', 'portal', 'teleportation-circle', 'cart', 'rowboat'];       // vehicles (W11): the builder has no fields for them yet
const own = () => Object.values(CONTENT.objects).filter((o) => !o.id.startsWith('hb-') && !NOT_COPIED.includes(o.id));
export const gameList = () => own().map((o) => [o.id, o.name, o.kind]).sort((a, b) => a[1].localeCompare(b[1]));
export function copyOf(id) {
  const { id: _id, name: _name, source: _source, checked: _checked, ...rest } = structuredClone(CONTENT.objects[id]);
  return rest;
}
const ticked = new WeakSet();      // the drafts whose DM says the description says more than the form
let gameTexts = null;
// The draft filled with a copy: the name stays (a game object's name may not be taken), and so does a description the DM wrote.
export function applyCopy(entry, id) {
  gameTexts ??= new Set(own().map((o) => o.text));
  const { name, text } = entry, fields = copyOf(id);
  for (const k of Object.keys(entry)) delete entry[k];
  Object.assign(entry, { id: '', name, source: '', checked: false }, fields, { text: text.trim() && !gameTexts.has(text) ? text : fields.text });
  if (fields.tier !== 'auto') ticked.add(entry); else ticked.delete(entry);
}
// Whether a copy would throw work away: something beside the name and description differs from a blank one and from every object of the game.
export function hasWork(entry) {
  const bare = ({ name: _n, text: _t, tier: _r, id: _i, source: _s, checked: _c, ...rest }) => JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
  const mine = bare(entry);
  return mine !== bare(blankObject()) && !own().some((o) => bare(copyOf(o.id)) === mine);
}

// ---------- states and ids ----------
const standIn = (id) => /^new-\d+$/.test(id);
export const nextId = (taken) => { let n = 1; while (taken.includes(`new-${n}`)) n++; return `new-${n}`; };
// An id from a name, kebab-case, that no other holds. A bare number would move a state to the front of its list, and two words are refused as keys.
function idFor(name, stem, taken) {
  let base = slugOf(name, 40) || stem;
  if (/^\d+$/.test(base) || standIn(base) || base === 'constructor' || base === 'prototype') base = `${stem}-${base}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}
const listsOf = (e) => [...arr(e.use).flatMap((u) => [u?.effects, u?.onFail?.effects]), ...arr(e.triggers).map((t) => t?.effects)].filter(Array.isArray);
// Every place that names a state, rewritten by `to(id)`; a place it answers undefined for loses the name.
function renameStates(e, to) {
  const set = (o, k) => { if (o?.[k] === undefined) return; const next = to(o[k]); if (next === undefined) delete o[k]; else o[k] = next; };
  const from = (o) => { if (Array.isArray(o?.from)) o.from = o.from.map(to).filter((x) => x !== undefined); };
  for (const u of arr(e.use)) { from(u); set(u, 'to'); set(u?.onFail, 'to'); }
  for (const t of arr(e.triggers)) { from(t); set(t, 'to'); }
  set(e.find, 'to'); set(e.find?.then, 'to'); set(e, 'breaks'); set(e.reset, 'from'); set(e.reset, 'to');
}
// What the finding needs goes when nothing is hidden any more.
function noHidden(e) {
  if (Object.values(statesOf(e)).some((st) => st?.hidden)) return;
  delete e.find;
  if (e.dc) { delete e.dc.find; if (!Object.keys(e.dc).length) delete e.dc; }
}
export function removeState(e, id) {
  delete e.states[id];
  renameStates(e, (x) => (x === id ? undefined : x));
  if (e.initial === id) e.initial = Object.keys(e.states)[0] ?? '';
  if (e.reset && (e.reset.from === undefined || e.reset.to === undefined)) delete e.reset;
  noHidden(e);
}
// The DM's own change of kind: what only the old kind could hold goes. What went is kept while the form is open, and comes back with the old kind.
const STRUCTURE = ['states', 'initial', 'use', 'triggers', 'find', 'dc', 'reset', 'connects', 'hp', 'breaks', 'loose'];
const stash = new WeakMap();      // draft -> { kind: { the structure it had as that kind } }
export function setKind(e, kind) {
  const was = e.kind, kept = stash.get(e) ?? stash.set(e, {}).get(e);
  if (was === kind) return;
  kept[was] = structuredClone(Object.fromEntries(STRUCTURE.filter((k) => e[k] !== undefined).map((k) => [k, e[k]])));
  e.kind = kind;
  if (kept[kind]) { for (const k of STRUCTURE) delete e[k]; Object.assign(e, structuredClone(kept[kind])); return; }
  if (kind === 'thing') return;
  delete e.triggers; delete e.reset; delete e.connects;
  for (const st of Object.values(statesOf(e))) if (plain(st)) delete st.light;
  if (kind !== 'pile') return;
  const first = Object.hasOwn(statesOf(e), e.initial) ? e.initial : Object.keys(statesOf(e))[0] ?? 'new-1';
  e.states = { [first]: { name: statesOf(e)[first]?.name ?? 'lying here', blocks: [] } };
  e.initial = first; e.use = [];
  delete e.find; delete e.dc; delete e.breaks; delete e.hp;
}

// The draft as the pack would hold it: stand-in ids made from their names, and what the form has emptied away.
export function tidy(draft) {
  const e = structuredClone(draft);
  if (plain(e.states)) {
    const taken = new Set(Object.keys(e.states).filter((k) => !standIn(k))), ids = new Map();
    for (const [k, v] of Object.entries(e.states)) {
      const id = standIn(k) && String(v?.name ?? '').trim() ? idFor(v.name, 'state', taken) : k;
      ids.set(k, id); taken.add(id);
    }
    e.states = Object.fromEntries(Object.entries(e.states).map(([k, v]) => [ids.get(k), v]));
    const to = (x) => ids.get(x) ?? x;
    renameStates(e, to);
    if (e.initial !== undefined) e.initial = to(e.initial);
  }
  const taken = new Set(arr(e.use).map((u) => u?.id).filter((x) => !standIn(x)));
  for (const u of arr(e.use)) if (plain(u) && standIn(u.id) && String(u.name ?? '').trim()) { u.id = idFor(u.name, 'use', taken); taken.add(u.id); }
  if (plain(e.dc) && !Object.keys(e.dc).length) delete e.dc;
  if (Array.isArray(e.triggers) && !e.triggers.length) delete e.triggers;
  if (plain(e.find) && !Object.keys(e.find).length) delete e.find;
  return e;
}

// ---------- the tier ----------
const manual = (s) => plain(s) && 'manual' in s;
const byHand = (steps) => arr(steps).some((s) => plain(s) && ('manual' in s || Object.values(s).some((v) => Array.isArray(v) && byHand(v))));
function readSafely(entry) {
  try { return readEntry('object', entry); } catch { return { title: String(entry.name || 'An object'), lines: ['It cannot be read until what is listed below is filled in.'], doesNot: [], refused: false, problems: [] }; }
}
// Worked out, never asked: `manual` where everything it does is by hand; `assist` for any step by hand or anything the reading lists for the DM; else `auto`.
export function objectTier(entry) {
  const lists = listsOf(entry);
  if (lists.length && lists.every((l) => l.length && l.every(manual))) return 'manual';
  return lists.some(byHand) || readSafely({ ...entry, tier: 'auto' }).doesNot.length ? 'assist' : 'auto';
}
const claims = (draft, base) => draft.tier !== 'auto' && (ticked.has(draft) || !(base && base.tier !== 'auto' && objectTier(base) !== 'auto'));
export function finishObject(draft, pack, id = null, base = null) {
  if (base && same(draft, base)) return structuredClone(base);
  const e = finish(tidy(draft), pack, id, base, { tier: objectTier, noun: 'object' });
  const earned = objectTier(e);
  e.tier = earned === 'auto' && claims(draft, base) ? 'assist' : earned;
  return e;
}

// ---------- the linter's sentences ----------
const bare = (line) => String(line).replace(/^\w+\/[^:]*: /, '');
// The paths under `v` whose value a test picks, written as the linter writes paths.
function empties(v, at, ok, out = []) {
  if (ok(at, v)) out.push(at);
  if (Array.isArray(v)) v.forEach((x, i) => empties(x, `${at}[${i}]`, ok, out));
  else if (plain(v)) for (const [k, x] of Object.entries(v)) empties(x, `${at}.${k}`, ok, out);
  return out;
}
const USE_SAYS = [
  [/^needs a name/, '.name', 'is empty: give it a name'],
  [/`from`/, '.from', 'needs at least one state ticked'],
  [/a check needs an ability/, '.check.ability', 'is not chosen'],
  [/a check needs a whole-number DC/, '.check.dc', 'is empty: give the DC of the check'],
  [/^needs effects, a state/, '', 'does nothing yet: give it a state to go to, an effect or words to tell'],
  [/^effects must be a non-empty list/, '.effects', 'needs at least one effect: add one here'],
  [/`cost\.item`/, '.cost.item', 'is the name of an item: letters and spaces'],
  [/`cost\.bundle`/, '.cost.bundle', 'is a whole number from 2 to 100'],
  [/`tells`/, '.tells', 'is at most 200 letters'],
  [/^`onFail` needs effects|^`onFail` is /, '.onFail', 'needs an effect or a state to go to'],
];
const TRIGGER_SAYS = [
  [/`from` must list/, '.from', 'needs at least one state ticked'],
  [/a near trigger needs/, '.feet', 'is empty: give how near, in feet (a multiple of 5)'],
  [/a `cone` needs effects/, '.effects', 'needs at least one effect, for the cone'],
  [/^needs effects or a state/, '', 'does nothing yet: give it an effect or a state to go to'],
  [/^effects must be a non-empty list/, '.effects', 'needs at least one effect: add one here'],
  [/`area` or a `cone`/, '.cone', 'cannot be filled in as well as an area: empty one'],
];
export function placeObject(entry, problems) {
  const keys = Object.keys(statesOf(entry)), hands = empties(entry, '', (at, v) => at.endsWith('.manual') && !String(v).trim()).map((p) => p.replace(/^\./, ''));
  const under_ = (at, rest, table) => {
    if (/a manual step needs text/.test(rest)) { const i = hands.findIndex((p) => p.startsWith(at)); return { at: i < 0 ? at : hands.splice(i, 1)[0], say: 'needs text saying what the DM does' }; }
    const hit = table.find(([re]) => re.test(rest));
    return hit ? { at: at + hit[1], say: hit[2] } : { at, say: `cannot be used: ${rest}` };
  };
  return problems.flatMap((line) => {
    const say = bare(line);
    let m;
    if (/^the name at name /.test(say) && !String(entry.name).trim()) return [{ at: 'name', say: 'is empty: give the object a name' }];
    if (/^needs a name$/.test(say)) return [{ at: 'name', say: 'is empty: give the object a name' }];
    if (/^needs text describing/.test(say)) return [{ at: 'text', say: 'needs text saying what it is, in your own words' }];
    if ((m = /^state "([^"]*)"[: ] ?(.*)$/.exec(say))) {
      const at = `states[${Math.max(0, keys.indexOf(m[1]))}]`;
      return [/light/.test(m[2]) ? { at: `${at}.light.bright`, say: 'is wrong: give Bright and Dim Light in feet, multiples of 5' } : { at, say: `cannot be used: ${m[2]}` }];
    }
    if ((m = /^use ([^:]+): (.*)$/.exec(say))) return [under_(`use[${Math.max(0, arr(entry.use).findIndex((u) => String(u?.id) === m[1]))}]`, m[2], USE_SAYS)];
    if ((m = /^trigger (\d+): (.*)$/.exec(say))) return [under_(`triggers[${m[1]}]`, m[2], TRIGGER_SAYS)];
    if (/^something with a hidden state needs/.test(say)) {
      const out = [];
      if (!entry.find?.to) out.push({ at: 'find.to', say: 'is not chosen: what it becomes when found' });
      if (!Number.isInteger(entry.dc?.find)) out.push({ at: 'dc.find', say: 'is empty: give the DC to find it' });
      return out.length ? out : [{ at: 'find.to', say: 'must be a state that is not hidden' }];
    }
    if ((m = /^`(find\.then|find|reset|initial|breaks|connects|dc|loose|magic)/.exec(say))) return [{ at: m[1] === 'dc' ? 'dc.save' : m[1], say: `cannot be used: ${say}` }];
    if (/^needs states/.test(say)) return [{ at: 'states', say: 'needs at least one: add one here' }];
    if (/^a pile /.test(say)) return [{ at: 'kind', say: `cannot be used: ${say}` }];
    return placeProblems(entry, [line]);
  });
}
// The linter stops at the first name it cannot take and at a half-given light: a copy has those filled with something plain, and each is said here.
export function objectProblems(entry, pack) {
  const copy = structuredClone(entry), holes = [];
  Object.values(statesOf(copy)).forEach((st, i) => {
    if (!plain(st)) return;
    if (!String(st.name ?? '').trim()) { st.name = 'unnamed'; holes.push({ at: `states[${i}].name`, say: 'is empty: give the state a name' }); }
    if (st.light) for (const k of ['bright', 'dim']) if (!Number.isInteger(st.light[k])) { st.light[k] = 5; holes.push({ at: `states[${i}].light.${k}`, say: 'is empty: give both feet, 0 for none' }); }
  });
  arr(copy.use).forEach((u, i) => { if (!String(u.name ?? '').trim()) { u.name = 'unnamed'; holes.push({ at: `use[${i}].name`, say: 'is empty: give it a name' }); } });
  return [...problemsOf(copy, pack, { kind: 'objects', place: placeObject }), ...holes];
}

// ---------- the reading of a draft ----------
// An effect whose own dice or words are not filled in yet is left out of the copy the reader is given, and counted.
function filled(steps, gone) {
  return arr(steps).filter((s) => {
    const no = plain(s) && ['damage', 'heal', 'manual'].some((k) => s[k] === '');
    if (no) gone.n++;
    return !no;
  }).map((s) => (plain(s) ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) && v.some(plain) ? filled(v, gone) : v])) : s));
}
export function readDraft(entry) {
  const copy = tidy(entry), gone = { n: 0 };
  for (const st of Object.values(statesOf(copy))) if (plain(st)) {
    if (!String(st.name ?? '').trim()) st.name = 'not named yet';
    if (st.light && !(Number.isInteger(st.light.bright) && Number.isInteger(st.light.dim))) delete st.light;
  }
  for (const u of arr(copy.use)) {
    if (!String(u.name ?? '').trim()) u.name = 'not named yet';
    for (const at of [u, u.onFail]) if (Array.isArray(at?.effects)) at.effects = filled(at.effects, gone);
  }
  for (const t of arr(copy.triggers)) if (Array.isArray(t.effects)) t.effects = filled(t.effects, gone);
  const read = readSafely(copy);
  if (!gone.n) return read;
  const lines = [...read.lines], i = lines.findIndex((l) => l.startsWith('Tier:'));
  lines.splice(i < 0 ? lines.length : i, 0, gone.n === 1 ? 'One effect is not filled in yet.' : `${gone.n} effects are not filled in yet.`);
  return { ...read, lines };
}

// ---------- after Save ----------
export const savedWords = (name, pack) => `Saved \u201c${name}\u201d in \u201c${pack}\u201d. To place it: open DM tools, Map, sight and light, Edit map, choose Doors & things, pick it in the list, then tap the map.`;

// The map editor's list of what may be placed, made again when the table's packs change (the editor builds it once). True when the one picked has gone.
export function refreshObjectList(editor) {
  const select = document.getElementById('ed-def'), all = Object.values(CONTENT.objects);
  const gone = !Object.hasOwn(CONTENT.objects, editor.def);
  if (gone) { editor.def = all[0]?.id; editor.pending = null; }
  if (!Object.hasOwn(CONTENT.objects, editor.tdef)) editor.tdef = all.find((o) => o.kind === 'door')?.id;
  if (select) {
    select.replaceChildren(...all.map((o) => Object.assign(el('option', '', `${o.name}${o.kind === 'door' ? ' (on an edge)' : ''}`), { value: o.id })));
    select.value = editor.def;
  }
  return gone;
}

// ---------- the sections ----------
const folded = new WeakSet();      // the cards the DM closed
const copyState = { find: '', picked: '', armed: null };
const card = (obj, at, title, ui, kids, acts) => foldCard(folded, obj, at, title, ui, kids, acts);
const stateName = (e, id) => statesOf(e)[id]?.name?.trim() || 'not named yet';
const stateOptions = (e, none, ok = () => true) => [['', none], ...Object.entries(statesOf(e)).filter(([, st]) => ok(st)).map(([id]) => [id, stateName(e, id)])];
// A list whose words are state names is marked, so that a name being typed is written in it without drawing the form again.
function stateSelect(ui, at, label, value, options, set, redraw) {
  const box = ui.select(at, label, value, options, set, redraw), select = box.querySelector?.('select');
  if (select) select.dataset.states = '1';
  return box;
}
function renamed(e, id) {
  const root = document.getElementById?.('ob');
  if (!root) return;
  for (const s of root.querySelectorAll('select[data-states]')) for (const o of s.options) if (o.value === id) o.textContent = stateName(e, id);
  for (const n of root.querySelectorAll('[data-state]')) if (n.dataset.state === id) n.lastChild.textContent = stateName(e, id);
}
// Ticks over the states, kept in `obj.from`.
function fromTicks(e, ui, obj, at, label) {
  const box = el('div', 'sb-checks');
  for (const id of Object.keys(statesOf(e))) {
    const tick = ui.check(stateName(e, id), arr(obj.from).includes(id), (on) => { obj.from = Object.keys(statesOf(e)).filter((x) => (x === id ? on : arr(obj.from).includes(x))); });
    tick.dataset.state = id; box.append(tick);
  }
  const group = ui.group(label, box); group.append(spot(ui, at, label));
  return group;
}
// An optional number: an empty box takes its key away.
const optional = (ui, at, label, obj, key, range, step) => ui.number(at, label, obj[key], (v) => { if (v === null) delete obj[key]; else obj[key] = v; }, range, step);
const optionalIn = (ui, at, label, e, parent, key, range) => ui.number(at, label, e[parent]?.[key], (v) => {
  const o = { ...e[parent] };
  if (v === null) delete o[key]; else o[key] = v;
  if (Object.keys(o).length) e[parent] = o; else delete e[parent];
}, range);
const words = (ui, at, label, obj, key, hint = '', tag) => ui.text(at, label, obj[key], (v) => { if (v) obj[key] = v; else delete obj[key]; }, hint, tag);
const yes = (ui, label, obj, key, redraw) => ui.check(label, obj[key] === true, (on) => { if (on) obj[key] = true; else delete obj[key]; }, redraw);
// The effects a use or a trigger runs, as the steps cards: an emptied list goes.
export const objectStep = (kind) => ({
  attack: () => ({ attack: 'ranged', kind: 'weapon', bonus: 5, onHit: [{ damage: '', type: 'piercing' }] }),
  save: () => ({ save: 'dex', half: true, onFail: [{ damage: '', type: 'fire' }] }),
  heal: () => ({ heal: '' }),
}[kind]?.() ?? blankStep(kind));
const effects = (ui, obj, at, label) => ui.steps({ duration: 'instant' }, obj.effects, `${at}.effects`, label, ['save', 'attack', 'damage', 'condition', 'heal', 'manual'], { to: () => (obj.effects ??= []), drop: () => { delete obj.effects; } });

const copying = (e, ui) => picker(e, ui, copyState, {
  prefix: 'ob', title: 'Start from one of the game\u2019s objects', what: 'Object to copy', hasWork, apply: applyCopy,
  options: gameList().map(([id, n, k]) => [id, n, `${n} (${k})`]),
});

function basics(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Basics'));
  const row = el('div', 'sb-grid');
  row.append(ui.text('name', 'Name', e.name, (v) => { e.name = v; }, 'Bone Lever'),
    ui.select('kind', 'What it is', e.kind, OBJECT_KINDS.map((k) => [k, KIND[k]]), (v) => setKind(e, v), true));
  if (e.kind !== 'pile') {
    row.append(ui.select('size', 'Size', e.size ?? '', [['', 'Not set'], ...OBJECT_SIZES.map((x) => [x, cap(x)])], (v) => { if (v) e.size = v; else delete e.size; }),
      optional(ui, 'hp', 'Hit Points (empty: the DM judges)', e, 'hp', HOMEBREW_RANGES['objects.hp']),
      stateSelect(ui, 'breaks', 'At 0 Hit Points it becomes', e.breaks ?? '', stateOptions(e, 'No change'), (v) => { if (v) e.breaks = v; else delete e.breaks; }));
  }
  s.append(row, ui.text('text', 'Description', e.text, (v) => { e.text = v; }, 'What it is and does, in your own words', 'textarea'));
  const ticks = el('div', 'sb-checks');
  if (e.kind === 'thing') ticks.append(yes(ui, 'It joins two places (a ladder, a stair)', e, 'connects'));
  if (e.kind !== 'pile') ticks.append(yes(ui, 'It is magic', e, 'magic'));
  ticks.append(yes(ui, 'It can be pushed about', e, 'loose'));
  s.append(ticks, ui.check('The description says more than the form does: I do that part by hand', claims(e, ui.base), (on) => { e.tier = on ? 'assist' : 'auto'; if (on) ticked.add(e); else ticked.delete(e); }));
  return s;
}

function states(e, ui) {
  const s = el('section'), pile = e.kind === 'pile'; s.append(el('h3', '', 'States'), el('p', 'note', 'How it can be: closed and open, ready and sprung. It is always in one of them.'));
  Object.entries(statesOf(e)).forEach(([id, st], i) => {
    const at = `states[${i}]`, kids = [ui.text(`${at}.name`, 'Name of the state', st.name, (v) => { st.name = v; renamed(e, id); }, 'open')];
    if (!pile) {
      const ticks = el('div', 'sb-checks');
      for (const b of OBJECT_BLOCKS) {
        ticks.append(ui.check(BLOCKS[b], arr(st.blocks).includes(b), (on) => { st.blocks = OBJECT_BLOCKS.filter((x) => (x === b ? on : arr(st.blocks).includes(x))); }));
      }
      ticks.append(ui.check('Hidden until found', st.hidden === true, (on) => { if (on) st.hidden = true; else { delete st.hidden; noHidden(e); } }, true));
      kids.push(ticks);
      if (e.kind === 'thing') {
        const light = el('div', 'sb-grid'), put = (k) => (v) => {
          const l = { ...st.light };
          if (v === null) delete l[k]; else l[k] = v;
          if (Object.keys(l).length) st.light = l; else delete st.light;
        };
        light.append(ui.number(`${at}.light.bright`, 'Bright Light (feet)', st.light?.bright, put('bright'), HOMEBREW_RANGES['light.bright'], 5),
          ui.number(`${at}.light.dim`, 'Dim Light beyond (feet)', st.light?.dim, put('dim'), HOMEBREW_RANGES['light.dim'], 5));
        kids.push(light);
      }
    }
    const acts = Object.keys(statesOf(e)).length > 1 ? [button('Remove', () => { removeState(e, id); ui.changed(); ui.redraw(); }, 'sb-remove')] : [];
    s.append(card(st, at, `State: ${st.name || 'not named yet'}`, ui, kids, acts));
  });
  s.append(spot(ui, 'states', 'States'));
  if (!pile) {
    const add = button('+ Add a state', () => { (e.states ??= {})[nextId(Object.keys(statesOf(e)))] = { name: '', blocks: [] }; ui.changed(); ui.redraw(); }, 'sb-small');
    add.dataset.add = 'states';
    s.append(add);
  }
  const row = el('div', 'sb-grid');
  row.append(stateSelect(ui, 'initial', 'It starts as', e.initial, Object.keys(statesOf(e)).map((id) => [id, stateName(e, id)]), (v) => { e.initial = v; }));
  s.append(row);
  return s;
}

function finding(e, ui) {
  const s = el('section'), row = el('div', 'sb-grid'); s.append(el('h3', '', 'Finding it'), el('p', 'note', 'While it is hidden the players are not told it is there.'));
  const find = (key, value) => {
    const f = { ...e.find };
    if (value) f[key] = value; else delete f[key];
    if (Object.keys(f).length) e.find = f; else delete e.find;
  };
  row.append(stateSelect(ui, 'find.to', 'Once found it is', e.find?.to ?? '', stateOptions(e, 'Choose a state\u2026', (st) => !st.hidden), (v) => find('to', v)),
    ui.select('find.action', 'Looked for with', e.find?.action ?? '', [['', FIND.search], ['study', FIND.study]], (v) => find('action', v)),
    optionalIn(ui, 'dc.find', 'DC to find it', e, 'dc', 'find', HOMEBREW_RANGES['dc.find']));
  s.append(row, ui.text('find.note', 'Told to the DM when it is found (optional)', e.find?.note, (v) => find('note', v), ''));
  if (e.find) s.append(...fieldsOf(ui.ctx, under(holder(e), 'find'), 'find', 'find', ['to', 'action', 'note']));
  s.append(spot(ui, 'find', 'Finding it'));
  return s;
}

function useCard(e, u, i, ui) {
  const at = `use[${i}]`, row = el('div', 'sb-grid'), kids = [ui.text(`${at}.name`, 'What the button says', u.name, (v) => { u.name = v; }, 'Pull')];
  row.append(ui.select(`${at}.time`, 'It takes', u.time, USE_TIMES.map((t) => [t, TIME[t]]), (v) => { u.time = v; }),
    stateSelect(ui, `${at}.to`, 'Then it becomes', u.to ?? '', stateOptions(e, 'No change'), (v) => { if (v) u.to = v; else delete u.to; }),
    ui.select(`${at}.check.ability`, 'A check to manage it', u.check?.ability ?? '', [['', 'No check'], ...ABILITIES.map((a) => [a, ABILITY[a]])], (v) => {
      if (!v) { delete u.check; delete u.onFail; } else u.check = { dc: 10, ...u.check, ability: v };
    }, true));
  if (u.check) {
    row.append(ui.select(`${at}.check.skill`, 'Skill', u.check.skill ?? '', [['', 'None'], ...Object.keys(SKILLS).map((k) => [k, cap(k.replace(/-/g, ' '))])], (v) => { if (v) u.check.skill = v; else delete u.check.skill; }),
      optional(ui, `${at}.check.dc`, 'DC of the check', u.check, 'dc', HOMEBREW_RANGES['check.dc']),
      words(ui, `${at}.check.tool`, 'Or a tool (optional)', u.check, 'tool', 'thieves-tools'));
  }
  kids.push(fromTicks(e, ui, u, `${at}.from`, 'Offered while it is'), row,
    yes(ui, 'Needs the key the DM names on the map', u, 'key'),
    words(ui, `${at}.tells`, 'Told to whoever does it (optional)', u, 'tells', 'The glyph means "fire".'),
    el('h4', '', 'What it does to them (optional)'), effects(ui, u, at, u.name || `Use ${i + 1}`));
  if (u.check) {
    const failed = (k, v) => {
      const f = { ...u.onFail };
      if (v === undefined) delete f[k]; else f[k] = v;
      if (Object.keys(f).length) u.onFail = f; else delete u.onFail;
    };
    // The list is kept on a stand-in until it has a card, so that drawing leaves no empty `onFail`.
    const on = u.onFail ?? {};
    kids.push(ui.folding(`${at}.fail.fold`, 'If the check fails', [
      stateSelect(ui, `${at}.onFail.to`, 'It becomes', on.to ?? '', stateOptions(e, 'No change'), (v) => failed('to', v || undefined)),
      ui.steps({ duration: 'instant' }, on.effects, `${at}.onFail.effects`, 'If the check fails', ['save', 'damage', 'condition', 'manual'],
        { to: () => { u.onFail ??= {}; return (u.onFail.effects ??= []); }, drop: () => failed('effects', undefined) }),
      spot(ui, `${at}.onFail`, 'If the check fails'),
    ]));
  }
  const cost = (k, v) => {
    const c = { ...u.cost };
    if (v === null || v === '') delete c[k]; else c[k] = v;
    if (Object.keys(c).length) u.cost = c; else delete u.cost;
  };
  kids.push(ui.folding(`${at}.cost.fold`, 'An item it uses up', [ui.text(`${at}.cost.item`, 'Name of the item', u.cost?.item, (v) => cost('item', v), 'Iron Spike'),
    ui.number(`${at}.cost.bundle`, 'How many a plural name stands for', u.cost?.bundle, (v) => cost('bundle', v), HOMEBREW_RANGES['cost.bundle'])]));
  const acts = [];
  if (i > 0) acts.push(button('Move up', () => { e.use.splice(i - 1, 2, u, e.use[i - 1]); ui.changed(); ui.redraw(); }, 'sb-up'));
  acts.push(button('Remove', () => { e.use.splice(i, 1); ui.changed(); ui.redraw(); }, 'sb-remove'));
  return card(u, at, `Use: ${u.name || 'not named yet'}`, ui, kids, acts);
}
function uses(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'What a creature can do with it'), ...arr(e.use).map((u, i) => useCard(e, u, i, ui)));
  const add = button('+ Add a use', () => {
    (e.use ??= []).push({ id: nextId(e.use.map((u) => u.id)), name: '', from: Object.keys(statesOf(e)).filter((k) => !statesOf(e)[k].hidden), time: 'action' });
    ui.changed(); ui.redraw();
  }, 'sb-small');
  add.dataset.add = 'use';
  s.append(add);
  return s;
}

function triggerCard(e, t, i, ui) {
  const at = `triggers[${i}]`, row = el('div', 'sb-grid'), kids = [];
  row.append(ui.select(`${at}.on`, 'It goes off when', t.on, TRIGGERS.map((x) => [x, ON[x]]), (v) => { t.on = v; if (v !== 'near') delete t.feet; else t.feet ??= 5; }, true),
    stateSelect(ui, `${at}.to`, 'Then it becomes', t.to ?? '', stateOptions(e, 'No change'), (v) => { if (v) t.to = v; else delete t.to; }));
  if (t.on === 'near' || t.feet !== undefined) row.append(optional(ui, `${at}.feet`, 'How near (feet)', t, 'feet', HOMEBREW_RANGES['trigger.feet'], 5));
  row.append(ui.select(`${at}.who`, 'Who sets it off', t.who ?? '', [['', 'Anyone'], ['party', 'The party only']], (v) => { if (v) t.who = v; else delete t.who; }),
    optional(ui, `${at}.area`, 'Catches all within (feet)', t, 'area', HOMEBREW_RANGES['trigger.area'], 5),
    optional(ui, `${at}.cone`, 'Or a cone this long (feet)', t, 'cone', HOMEBREW_RANGES['trigger.cone'], 5));
  kids.push(fromTicks(e, ui, t, `${at}.from`, 'Armed while it is'), row,
    yes(ui, 'Only outside a fight (it puts itself back)', t, 'calm'),
    el('h4', '', 'What it does'), effects(ui, t, at, `Trigger ${i + 1}`));
  return card(t, at, `Trigger: ${ON[t.on] ?? t.on}`, ui, kids, [button('Remove', () => { e.triggers.splice(i, 1); if (!e.triggers.length) delete e.triggers; ui.changed(); ui.redraw(); }, 'sb-remove')]);
}
function triggers(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'What sets it off'), ...arr(e.triggers).map((t, i) => triggerCard(e, t, i, ui)));
  const add = button('+ Add a trigger', () => { (e.triggers ??= []).push({ on: 'enter', from: Object.keys(statesOf(e)).slice(0, 1) }); ui.changed(); ui.redraw(); }, 'sb-small');
  add.dataset.add = 'triggers';
  s.append(add);
  return s;
}

// The saving throws' DC, putting itself back, and whatever else the shapes name.
function rest(e, ui) {
  const s = el('section'), row = el('div', 'sb-grid');
  if (e.kind !== 'pile') {
    s.append(el('h3', '', 'Saving throws and more'));
    row.append(optionalIn(ui, 'dc.save', 'DC of the saving throws it asks for', e, 'dc', 'save', HOMEBREW_RANGES['dc.save']));
    s.append(row);
  }
  if (e.kind === 'thing') {
    const reset = (k, v) => {
      const r = { ...e.reset };
      if (v === '' || v === null) delete r[k]; else r[k] = v;
      if (Object.keys(r).length) e.reset = r; else delete e.reset;
    };
    s.append(ui.folding('reset.fold', 'It puts itself back at the start of the next turn', [
      stateSelect(ui, 'reset.from', 'From', e.reset?.from ?? '', stateOptions(e, 'Never'), (v) => reset('from', v)),
      stateSelect(ui, 'reset.to', 'To', e.reset?.to ?? '', stateOptions(e, 'Never'), (v) => reset('to', v)),
      ui.number('reset.times', 'At most so many times (empty: always)', e.reset?.times, (v) => reset('times', v), HOMEBREW_RANGES['reset.times']),
      spot(ui, 'reset', 'Putting itself back'),
    ]));
  }
  s.append(...fieldsOf(ui.ctx, holder(e), 'objects', '', ['id', 'name', 'source', 'tier', 'checked', 'text', 'kind', 'size', 'hp', 'breaks', 'connects', 'magic', 'loose', 'states', 'initial', 'use', 'triggers', 'find', 'dc', 'reset']));
  return s;
}

export function objectSections(e, ui) {
  const out = [...(ui.fresh ? [copying(e, ui)] : []), basics(e, ui), states(e, ui)];
  if (e.kind !== 'pile') {
    if (Object.values(statesOf(e)).some((st) => st?.hidden) || e.find) out.push(finding(e, ui));
    out.push(uses(e, ui));
  }
  if (e.kind === 'thing') out.push(triggers(e, ui));
  out.push(rest(e, ui));
  return out;
}

// What homebrew.js is told (`initHomebrew({ object })`).
export const objectForm = Object.freeze({
  kind: 'objects', id: 'ob', openerId: 'ob-open', noun: 'map object', a: 'a map object', Noun: 'Map object', title: 'Map object builder',
  blank: blankObject, finish: finishObject, problems: objectProblems, read: readDraft, sections: objectSections,
  get shapes() { return objectShapes(); }, plain: Object.freeze({}), words: Object.freeze({}), saved: savedWords,
  creature: true, blankStep: objectStep, endsWords: ENDS_WORDS,
});
