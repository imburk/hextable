// The spell builder (docs/specs/homebrew.md, Decision 7, stage B9): a form over the vocabulary for the DM, so a spell is made without typing JSON.
//
// The draft IS the entry (Decision 1's shape); each control changes one field of it. What the form has no control for yet (a zone, a push, a modifier: B10) is
// kept as it is and named, so a spell made elsewhere can be opened here and loses nothing. The form computes no rules: `lintEntry` judges, `readEntry` reads,
// and Save goes through the same `pack` message as the pack manager. Nothing is kept on the device. Everything is put on the page as text.
//
//   const HB = initHomebrew({ transport: () => T, isDM, packs: PK });   HB.sync() when the packs changed; HB.clear() when the table is left
import { HOMEBREW_LIMITS, HOMEBREW_RANGES, lintEntry } from './shared/content/schema.js';
import { ENUMS } from './shared/content/shapes.js';
import { loadPack } from './shared/content/registry.js';
import { canonical } from './shared/content/packs.js';
import { readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { readingNode, refusalNode } from './packmanager.js';

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase());
const same = (a, b) => canonical(a) === canonical(b);

// ---------- the entry ----------
export const FORM_STEPS = ['save', 'attack', 'damage', 'heal', 'condition', 'manual'];
export const blankSpell = () => ({
  id: '', name: '', source: '', level: 1, school: 'evocation', classes: [], time: 'action', range: 60, components: ['v', 's'], duration: 'instant',
  concentration: false, ritual: false, target: { creature: { count: 1 } }, effects: [], tier: 'auto', checked: false, text: '',
});
export const blankStep = (kind) => ({
  save: () => ({ save: 'dex', half: true, onFail: [{ damage: '', type: 'fire' }] }),
  attack: () => ({ attack: 'ranged', kind: 'spell', onHit: [{ damage: '', type: 'fire' }] }),
  damage: () => ({ damage: '', type: 'fire' }), heal: () => ({ heal: '', addMod: true }), condition: () => ({ condition: 'prone' }), manual: () => ({ manual: '' }),
}[kind]());
// The card a step gets; null for one the form has no card for (a push, a modifier, an attack with a weapon).
export const kindOf = (step) => (Object.hasOwn(step, 'attack') && step.kind !== 'spell' ? null : FORM_STEPS.find((k) => Object.hasOwn(step, k)) ?? null);
export const slugOf = (name, most) => String(name).normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, most).replace(/^-+|-+$/g, '');

const hasManual = (steps) => steps.some((s) => plain(s) && ('manual' in s || Object.values(s).some((v) => Array.isArray(v) && hasManual(v))));
// The tier is worked out, never asked: all by hand is `manual`; anything handed to the DM (a step by hand, or what the reader says the engine does not do) is `assist`.
export function tierOf(entry) {
  if (entry.effects.length && entry.effects.every((s) => 'manual' in s)) return 'manual';
  return hasManual(entry.effects) || readEntry('spell', { ...entry, tier: 'auto' }).doesNot.length ? 'assist' : 'auto';
}
// The draft as it would be saved in the pack `pack`: its id (kept once it has one), its source and its tier. `base` is the spell as it was opened: an author who
// called one the engine plays `assist` (the description says more than the steps) is believed.
export function finish(draft, pack, id = null, base = null) {
  const e = structuredClone(draft);
  e.id = id ?? `hb-${pack}-${slugOf(e.name, 36) || 'spell'}`; e.source = `homebrew:${pack}`; e.checked = false;
  e.tier = tierOf(e);
  if (base?.tier === 'assist' && e.tier === tierOf(base)) e.tier = 'assist';
  return e;
}
// The pack document with the entry in it: a new pack, or the next version of the one given.
export function packWith(doc, entry, head) {
  const d = doc ? structuredClone(doc) : { format: 'hextable-pack', v: 1, pack: { ...head, version: 1, license: 'Private, for this table', attribution: 'Made by the DM in the spell builder' } };
  if (doc) d.pack.version = (d.pack.version ?? 1) + 1;
  d.spells ??= [];
  const i = d.spells.findIndex((s) => s.id === entry.id);
  if (i < 0) d.spells.push(entry); else d.spells[i] = entry;
  return d;
}

// Why a new pack may not have this id, or null. A pack this browser keeps but could not load (`held`, solo) counts: adding one of its id would replace it for good.
export function packTaken(id, list, dropped = []) {
  if (list.some((p) => p.id === id)) return 'is taken: this table already has a pack of that name';
  if (dropped.some((p) => p.held && p.id === id)) return 'is taken by a pack that could not be loaded, and saving would replace it for good. Use another name (Manage packs says what is wrong with that pack)';
  return null;
}
// A draft with changes whose spell in the pack is no longer the one it was opened from: saving it would undo the pack's own change.
export const isBehind = (d, src) => !!src && !same(d.entry, d.base) && !same(d.base, src) && !same(d.entry, src);

// Every value of the entry with its path as the linter writes it: `effects[0].onFail[0].damage`.
function* walk(v, at = '') {
  yield [at, v];
  if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* walk(x, `${at}[${i}]`);
  else if (plain(v)) for (const [k, x] of Object.entries(v)) yield* walk(x, at ? `${at}.${k}` : k);
}
// The linter's sentences, each with the path of the field it is about ('' when it is about the whole spell) and the sentence without its address.
export function placeProblems(entry, problems) {
  const all = [...walk(entry)], find = (ok) => all.filter(([at, v]) => ok(at, v)).map(([at]) => at);
  const empty = find((at, v) => /(^effects|\.on(Hit|Miss|Fail|Success))$/.test(at) && Array.isArray(v) && !v.length);
  const byHand = find((at, v) => at.endsWith('.manual') && !String(v).trim());
  return problems.map((line) => {
    const say = String(line).replace(/^\w+\/[^:]*: /, '');
    let m;
    if (/^effects must be a non-empty list/.test(say)) return { at: empty.shift() ?? 'effects', say: 'needs at least one effect: add one here' };
    if (/^a manual step needs text/.test(say)) return { at: byHand.shift() ?? '', say: 'needs text saying what the DM does' };
    if (/^needs text describing/.test(say)) return { at: 'text', say: 'needs text saying what the spell does, in your own words' };
    if (/^the name at name /.test(say)) return { at: 'name', say: String(entry.name).trim() ? say.replace(/^the name at name /, '') : 'is empty: give the spell a name' };
    if (/^the name "/.test(say)) return { at: 'name', say: `cannot be used: ${say}` };
    // The work limits, in plain words (#2181): the linter's sentence says how it counts.
    if ((m = /^one use .* can roll ([\d,]+) dice.*the most is ([\d,]+)$/.exec(say))) return { at: '', say: `This spell can roll ${m[1]} dice in one casting. The most is ${m[2]}. Use fewer dice or fewer targets.` };
    if (/^one use .* can run [\d,]+ steps/.test(say)) return { at: '', say: 'This spell does too much in one casting. Use fewer effects or fewer targets.' };
    if ((m = /^dice "([^"]*)"/.exec(say))) return { at: find((at, v) => v === m[1])[0] ?? '', say: `cannot be used: ${say}` };
    if ((m = /^([a-z]\w*(?:\.\w+|\[\d+\])*)(?::| (?=must))/.exec(say)) && Object.hasOwn(entry, /^\w+/.exec(m[1])[0])) return { at: m[1], say: say.slice(m[0].length).trim() };
    if ((m = /`(higher(?:\.\w+)*)`/.exec(say))) return { at: m[1], say: `cannot be used: ${say}` };
    return { at: '', say };
  });
}

// A range that is allowed and is likely a slip (#2181): the DM is asked, and may still save.
export const rangeAsk = (range) => (typeof range === 'number' && range > 5280 ? 'That is more than a mile. Is that right? You can still save it.' : '');

// Everything wrong with the entry at once. The linter stops at its first kind of problem (a name, then a field's shape, then the rest), so a person would be told
// of one thing, mend it, and be told of the next: here a copy has each field already named filled with something plain, and is asked again.
export function problemsOf(entry, pack) {
  const probe = structuredClone(entry), out = [], seen = new Set();
  for (let round = 0; round < 5; round++) {
    let mended = false;
    for (const p of placeProblems(probe, lintEntry('spells', probe, { pack }))) {
      if (!seen.has(p.at || p.say)) { seen.add(p.at || p.say); out.push(p); }
      const keys = p.at.split(/[.[\]]+/).filter(Boolean), last = keys.pop(), holder = keys.reduce((o, k) => o?.[k], probe);
      const plainOne = p.at === 'name' ? 'Unnamed Working' : p.at === 'range' || last === 'size' ? 10 : last === 'count' || last === 'targets' ? 1 : /(^|\.)(damage|heal|level\.\d+)$/.test(p.at) ? '1d4' : undefined;
      if (plainOne !== undefined && holder && holder[last] !== plainOne) { holder[last] = plainOne; mended = true; }
    }
    if (!mended) break;
  }
  return out;
}

// ---------- the words ----------
const ABILITY = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const TIME = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction', minute: '1 minute', hour: '1 hour' };
const SHAPE = { cone: 'Cone', sphere: 'Sphere', line: 'Line', cube: 'Cube', cylinder: 'Cylinder', emanation: 'Emanation (around the caster)' };
const MENU = { save: 'Make a saving throw', attack: 'Make an attack', damage: 'Deal damage', heal: 'Heal', condition: 'Apply a condition', manual: 'Something the DM does by hand' };
const CARD = { save: 'Saving throw', attack: 'Attack', damage: 'Damage', heal: 'Healing', condition: 'Condition', manual: 'The DM does this by hand' };
const BRANCH = { onHit: 'On a hit', onMiss: 'On a miss', onFail: 'On a failed save', onSuccess: 'On a successful save' };
const DURATIONS = ['instant', '1 round', '1 minute', '10 minutes', '1 hour', '8 hours', '24 hours', 'until dispelled'];
const BANNER = { auto: 'The engine plays all of this', assist: 'The engine plays part of this, the DM does the rest', manual: 'The DM plays this' };
// What each step's card has a control for; any other key is named on the card and kept.
const SHOWN = { save: ['save', 'half', 'onFail', 'onSuccess'], attack: ['attack', 'kind', 'onHit', 'onMiss'], damage: ['damage', 'type'], heal: ['heal', 'addMod'], condition: ['condition', 'ends'], manual: ['manual'] };
const SPELL_SHOWN = [...Object.keys(blankSpell()), 'higher'];
// How a condition ends, as the form offers it.
const ENDS = {
  targetStart: { on: 'turnStart', of: 'target' }, targetEnd: { on: 'turnEnd', of: 'target' }, casterStart: { on: 'turnStart', of: 'source' }, casterEnd: { on: 'turnEnd', of: 'source' }, damaged: { on: 'damaged' },
};
const ENDS_WORDS = { targetStart: 'At the start of its next turn', targetEnd: 'At the end of its next turn', casterStart: "At the start of the caster's next turn", casterEnd: "At the end of the caster's next turn", save: 'When it saves, at the end of each of its turns', damaged: 'When it takes damage' };
export function endsOf(ends) {
  if (ends === undefined) return 'none';
  const k = Object.keys(ENDS).find((x) => same(ENDS[x], ends));
  if (k) return k;
  return plain(ends) && same(ends, { on: 'save', save: ends.save ?? null, at: 'turnEnd' }) ? 'save' : 'kept';
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };

// ---------- the page ----------
// While the form is open the keys are its own: the menu and the game under it hear none (Escape would close the menu instead, a letter would act in the game).
// Listened for as the module loads, as spellcard.js does, so that it comes before the menu's own listener (drawer.js), which also takes the capture phase.
let escape = null;                           // closes the open form; null while there is none
if (typeof window !== 'undefined') window.addEventListener('keydown', (ev) => { if (!escape) return; ev.stopImmediatePropagation(); if (ev.key === 'Escape') { ev.preventDefault(); escape(); } }, true);
export function initHomebrew({ transport, isDM, packs }) {
  const store = packs.store, opener = document.getElementById('hb-open');
  const drafts = new Map();                  // 'new' or '<pack>/<spell id>' -> { entry, base }: what is being made, kept while the table is open
  let key = 'new', packSel = null, newName = 'My homebrew', showAll = false, busy = false, message = null, armed = false;
  let root = null, form, dock, banner, reading, general, saveBtn, note;
  let fields = new Map();                    // path -> { label, err, input }
  const folded = new WeakSet();              // the step cards the DM closed

  const origin = () => (key === 'new' ? null : { pack: key.slice(0, key.indexOf('/')), id: key.slice(key.indexOf('/') + 1) });
  const stored = (o) => store.docOf(o.pack)?.spells?.find((s) => s.id === o.id) ?? null;
  const dirty = (d) => !same(d.entry, d.base);
  function draft() {
    const o = origin(), have = drafts.get(key), src = o ? stored(o) : null;
    // One that nobody changed follows its pack, when that has changed; one with changes is kept.
    if (have && (!src || dirty(have) || same(have.base, src))) return have;
    const base = src ? structuredClone(src) : blankSpell(), d = { entry: structuredClone(base), base };
    drafts.set(key, d);
    return d;
  }
  const target = () => origin()?.pack ?? (packSel === 'new' || !store.list().some((p) => p.id === packSel) ? 'new' : packSel);
  const packId = () => (target() === 'new' ? slugOf(newName, 20) || 'pack' : target());

  // ----- the state of the draft: the entry as it would be saved, what is wrong with it, and its reading -----
  function judge() {
    const o = origin(), pack = packId(), d = draft(), entry = finish(d.entry, pack, o?.id ?? null, o ? d.base : null);
    const problems = problemsOf(entry, pack), src = o ? stored(o) : null;
    if (isBehind(d, src)) problems.push({ at: '', behind: src, say: 'This spell was changed in its pack after you began. Saving yours would undo that change: choose which to keep.' });
    if (!o && target() !== 'new' && entry.name.trim() && stored({ pack, id: entry.id })) problems.push({ at: 'name', say: 'is taken: this pack already has a spell of that name' });
    if (target() === 'new') {
      if (!newName.trim()) problems.push({ at: 'pack.name', say: 'is empty: give the pack a name' });
      else if (packTaken(pack, store.list(), store.info().dropped)) problems.push({ at: 'pack.name', say: packTaken(pack, store.list(), store.info().dropped) });
      else if (store.list().length >= HOMEBREW_LIMITS.packs) problems.push({ at: '', say: `There are already ${HOMEBREW_LIMITS.packs} packs, the most there can be. Choose one of them.` });
    }
    return { entry, problems, read: readEntry('spell', entry) };
  }
  // Redraws what follows from the draft, and leaves the controls alone (a person may be typing in one).
  function update() {
    const j = judge(), n = j.problems.length, rest = [];
    for (const f of fields.values()) { f.err.replaceChildren(); f.err.hidden = true; f.input?.removeAttribute('aria-invalid'); }
    for (const p of j.problems) {
      if (p.behind) { rest.push(p); continue; }
      let at = p.at;
      while (at && !fields.has(at)) at = at.replace(/(\.\w+|\[\d+\]|^\w+)$/, '');
      const f = at ? fields.get(at) : null;
      if (!f) { rest.push(p); continue; }
      // A field still empty is not scolded before Save is tried; one with something in it that is wrong says so at once.
      if (!showAll && (!f.input || !String(f.input.value).trim())) continue;
      f.err.append(el('span', '', `${f.label} ${p.say}`)); f.err.hidden = false; f.input?.setAttribute('aria-invalid', 'true');
    }
    const far = fields.get('range');
    if (far) {
      const box = far.err.parentElement, had = box.querySelector('.sb-ask'), words = rangeAsk(j.entry.range);
      if (!words) had?.remove();
      else if (!had) { const q = el('p', 'note sb-ask', words); q.setAttribute('role', 'status'); box.append(q); }
    }
    general.replaceChildren(...rest.flatMap((p) => {
      const say = el('p', 'pm-line bad', p.say); if (!p.behind) return [say];
      const row = el('div', 'row sb-behind');
      row.append(button('Keep mine', () => { draft().base = structuredClone(p.behind); draw(); }, 'sb-mine'), button("Use the pack's", () => { drafts.delete(key); draw(); }, 'sb-theirs'));
      return [say, row];
    }));
    banner.className = `sb-banner sb-${n ? 'wait' : j.entry.tier}`;
    banner.textContent = n ? `Not ready yet: ${n} thing${n === 1 ? '' : 's'} to fill in or fix` : BANNER[j.entry.tier];
    reading.replaceChildren(readingNode({ ...j.read, refused: false, problems: [], lines: j.read.lines.filter((l) => !l.startsWith('REFUSED')) }));
    again.textContent = armed ? 'Tap again to undo changes' : 'Start again'; again.classList.toggle('sure', armed);
    // Never `disabled`: a button that is loses the focus, and the keys with it. `save` does nothing while one is on its way.
    saveBtn.classList.toggle('wait', busy || n > 0); saveBtn.textContent = busy ? 'Saving\u2026' : origin() ? 'Save changes' : 'Save spell';
    return j;
  }
  const changed = () => { message = null; armed = false; note.replaceChildren(); update(); };

  // ----- controls -----
  // One labelled control: the input, and under it the place its problems are written.
  function field(at, label, input) {
    const box = el('div', 'sb-field'), l = el('label', '', label), err = el('p', 'sb-err');
    input.id = `sb-${at.replace(/[^\w]+/g, '-')}`; input.dataset.at = at; l.htmlFor = input.id; err.id = `${input.id}-err`; err.hidden = true; err.setAttribute('role', 'status'); input.setAttribute('aria-describedby', err.id);
    box.append(l, input, err); fields.set(at, { label, err, input });
    return box;
  }
  function text(at, label, value, set, hint = '', tag = 'input') {
    const i = el(tag); if (tag === 'input') i.type = 'text'; else i.rows = 3;
    i.value = value ?? ''; i.placeholder = hint; i.autocomplete = 'off'; i.oninput = () => { set(i.value); changed(); };
    return field(at, label, i);
  }
  const dice = (at, label, value, set, hint) => text(at, label, value, (v) => set(v.replace(/\s+/g, '').toLowerCase()), hint);
  function number(at, label, value, set, range, step = 1) {
    const i = el('input'); i.type = 'number'; i.inputMode = 'numeric'; i.step = step; i.value = value ?? '';
    if (range) { i.min = range[0]; i.max = range[1]; }
    i.oninput = () => { set(i.value === '' ? null : Number(i.value)); changed(); };
    return field(at, label, i);
  }
  // `options` are [value, words]; a value the list lacks (a spell made elsewhere) is added, so that opening a spell never changes it.
  function select(at, label, value, options, set, redraw = false) {
    const s = el('select'), all = options.some(([v]) => v === String(value)) ? options : [...options, [String(value), cap(value)]];
    for (const [v, w] of all) { const o = el('option', '', w); o.value = v; s.append(o); }
    s.value = String(value);
    s.onchange = () => { set(s.value); if (redraw) { message = null; armed = false; draw(); } else changed(); };
    return field(at, label, s);
  }
  function check(label, on, set, redraw = false) {
    const l = el('label', 'sb-check'), i = el('input'); i.type = 'checkbox'; i.checked = !!on;
    i.onchange = () => { set(i.checked); if (redraw) draw(); else changed(); };
    l.append(i, el('span', '', label));
    return l;
  }
  const group = (label, ...kids) => { const g = el('fieldset', 'sb-group'); g.append(el('legend', '', label), ...kids); return g; };
  const list = (xs, words = {}) => xs.map((x) => [String(x), words[x] ?? cap(x)]);
  const toggled = (xs, x, on, order) => order.filter((y) => (y === x ? on : xs.includes(y)));
  const keptNote = (what, names) => el('p', 'note sb-kept', `${what} also has: ${names.join(', ')}. This form cannot change that yet; it is kept as it is.`);

  // ----- the parts of the form -----
  function basics(e) {
    const s = el('section'); s.append(el('h3', '', 'Basics'));
    const row = el('div', 'sb-grid');
    row.append(text('name', 'Name', e.name, (v) => { e.name = v; }, 'Ember Burst'),
      select('level', 'Level', e.level, Array.from({ length: 10 }, (_, i) => [String(i), i ? `Level ${i}` : 'Cantrip']), (v) => { const was = e.level; e.level = Number(v); if (!was !== !e.level) delete e.higher; }, true),
      select('school', 'School', e.school, list(ENUMS['spells.school']), (v) => { e.school = v; }),
      select('time', 'Casting time', e.time, list(ENUMS['spells.time'], TIME), (v) => { e.time = v; }),
      select('range.kind', 'Range', typeof e.range === 'string' ? e.range : 'feet', [['feet', 'A distance'], ['touch', 'Touch'], ['self', 'Self']], (v) => { e.range = v === 'feet' ? 60 : v; }, true));
    if (typeof e.range !== 'string') row.append(number('range', 'Range in feet', e.range, (v) => { e.range = v; }, HOMEBREW_RANGES['spells.range'], 5));
    row.append(select('duration', 'Duration', e.duration, list(DURATIONS), (v) => { e.duration = v; if (v === 'instant') e.concentration = false; }, true));
    s.append(row);
    const ticks = el('div', 'sb-checks');
    for (const [c, w] of [['v', 'Verbal'], ['s', 'Somatic'], ['m', 'Material']]) ticks.append(check(w, e.components.includes(c), (on) => { e.components = toggled(e.components, c, on, ['v', 's', 'm']); }));
    if (e.duration !== 'instant' || e.concentration) ticks.append(check('Concentration', e.concentration, (on) => { e.concentration = on; }));
    ticks.append(check('Ritual', e.ritual, (on) => { e.ritual = on; }));
    s.append(group('Components and casting', ticks));
    const casters = [...new Set([...Object.values(CONTENT.spells).flatMap((x) => x.classes), ...e.classes])].sort(), who = el('div', 'sb-checks');
    for (const c of casters) who.append(check(CONTENT.classes[c]?.name ?? cap(c), e.classes.includes(c), (on) => { e.classes = toggled(e.classes, c, on, casters); }));
    s.append(group('On the spell list of', who, el('p', 'note', 'Tick at least one class, or no character finds it in a spell list.')));
    s.append(text('text', 'Description', e.text, (v) => { e.text = v; }, 'What the players read, in your own words', 'textarea'));
    return s;
  }
  function aim(e) {
    const s = el('section'); s.append(el('h3', '', 'Target'));
    const kind = ['self', 'creature', 'area'].find((k) => k in e.target) ?? 'kept', row = el('div', 'sb-grid');
    const opts = [['creature', 'Creatures'], ['area', 'An area'], ['self', 'The caster']]; if (kind === 'kept') opts.push(['kept', 'As it is in the pack']);
    row.append(select('target', 'It affects', kind, opts, (v) => {
      if (v === 'kept') return;
      e.target = v === 'self' ? { self: true } : v === 'creature' ? { creature: { count: 1 } } : { area: { shape: 'sphere', size: 20 } };
      if (v !== 'creature' && e.higher?.slot?.targets !== undefined) grow(e, 'targets', null);
    }, true));
    if (kind === 'creature') row.append(number('target.creature.count', 'How many', e.target.creature.count ?? 1, (v) => { e.target.creature.count = v; }, HOMEBREW_RANGES['creature.count']));
    if (kind === 'area') {
      const a = e.target.area;
      // A cone, a line and an emanation start at the caster: choosing one sets the range to Self, which stays the DM's to change.
      row.append(select('target.area.shape', 'Shape', a.shape, list(ENUMS['area.shape'], SHAPE), (v) => { a.shape = v; if (['cone', 'line', 'emanation'].includes(v)) e.range = 'self'; else if (e.range === 'self') e.range = 60; }, true),
        number('target.area.size', a.shape === 'cone' || a.shape === 'line' ? 'Length in feet' : a.shape === 'cube' ? 'Side in feet' : 'Radius in feet', a.size, (v) => { a.size = v; }, HOMEBREW_RANGES['area.size'], 5));
    }
    s.append(row);
    const more = kind === 'area' || kind === 'creature' ? Object.keys(e.target[kind]).filter((k) => !['shape', 'size', 'count'].includes(k)) : [];
    if (more.length) s.append(keptNote('The target', more));
    return s;
  }
  // The steps of one list: a card each, and the menu that adds one. `drop` says what becomes of a list that lost its last card.
  function steps(e, xs, at, label, kinds, add) {
    const box = el('div', 'sb-steps'); box.dataset.list = at;
    for (const [i, step] of (xs ?? []).entries()) box.append(card(e, xs, step, i, `${at}[${i}]`, add.drop));
    const s = el('select', 'sb-add'); s.setAttribute('aria-label', `Add an effect: ${label}`); s.dataset.add = at;
    s.append(Object.assign(el('option', '', '+ Add an effect\u2026'), { value: '' }), ...kinds.map((k) => Object.assign(el('option', '', MENU[k]), { value: k })));
    s.onchange = () => { if (!s.value) return; add.to().push(blankStep(s.value)); message = null; draw(); const c = form.querySelector(`[data-list="${at}"]`)?.querySelectorAll(':scope > .sb-card'); c?.[c.length - 1]?.scrollIntoView({ block: 'nearest' }); };
    const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); fields.set(at, { label, err, input: null });
    box.append(s, err);
    return box;
  }
  function card(e, xs, step, i, at, drop) {
    const kind = kindOf(step), d = el('details', 'sb-card'), sum = el('summary', '', kind ? CARD[kind] : `Made elsewhere: ${Object.keys(step)[0]}`), body = el('div', 'sb-card-body');
    d.open = !folded.has(step); d.ontoggle = () => (d.open ? folded.delete(step) : folded.add(step)); d.dataset.step = at;
    const row = el('div', 'sb-grid'), name = (k) => `${at}.${k}`;
    if (!kind) body.append(el('p', 'note', 'This form cannot change this kind of effect yet. It is kept as it is; the reading says what it does.'));
    if (kind === 'damage') row.append(dice(name('damage'), 'Damage', step.damage, (v) => { step.damage = v; }, '8d6'), select(name('type'), 'Type', step.type, list(ENUMS['step.damage.type'].filter((t) => t !== 'chosen')), (v) => { step.type = v; }));
    if (kind === 'heal') {
      if (plain(step.heal)) body.append(el('p', 'note', 'It heals by the damage dealt: kept as it is.'));
      else { row.append(dice(name('heal'), 'Healing', step.heal, (v) => { step.heal = v; }, '2d8')); body.append(check("Add the caster's spellcasting modifier", step.addMod, (on) => { if (on) step.addMod = true; else delete step.addMod; })); }
    }
    if (kind === 'manual') body.append(text(name('manual'), 'What the DM does', step.manual, (v) => { step.manual = v; }, 'The wind blows out every candle in the area.', 'textarea'));
    if (kind === 'condition') {
      const how = endsOf(step.ends), opts = [['none', e.duration === 'instant' ? 'When the DM removes it' : 'When the spell ends'], ...Object.entries(ENDS_WORDS)];
      if (how === 'kept') opts.push(['kept', 'As it is in the pack']);
      row.append(select(name('condition'), 'Condition', step.condition, list(ENUMS['step.condition.condition']), (v) => { step.condition = v; }),
        select(name('ends'), 'It ends', how, opts, (v) => { if (v === 'none') delete step.ends; else if (v === 'save') step.ends = { on: 'save', save: 'con', at: 'turnEnd' }; else if (ENDS[v]) step.ends = { ...ENDS[v] }; }, true));
      if (how === 'save') row.append(select(name('ends.save'), 'The save that ends it', step.ends.save, list(ENUMS['step.save.save'], ABILITY), (v) => { step.ends.save = v; }));
    }
    if (kind === 'save') {
      row.append(select(name('save'), 'The target rolls', step.save, list(ENUMS['step.save.save'], ABILITY), (v) => { step.save = v; }));
      body.append(row, check('Half damage on a success', step.half, (on) => { if (on) step.half = true; else delete step.half; }, true));
    }
    if (kind === 'attack') row.append(select(name('attack'), 'Kind of attack', step.attack, [['ranged', 'Ranged spell attack'], ['melee', 'Melee spell attack']], (v) => { step.attack = v; }));
    if (row.childElementCount && row.parentNode !== body) body.prepend(row);
    // The branches under a roll. With half damage on a success the engine runs no other steps for a success, so that list is offered only without it.
    const [must, other] = kind === 'save' ? ['onFail', 'onSuccess'] : kind === 'attack' ? ['onHit', 'onMiss'] : [];
    if (must) for (const b of [must, other]) {
      if (b === 'onSuccess' && step.half && !step.onSuccess) continue;
      const g = el('div', 'sb-branch'); g.append(el('h4', '', BRANCH[b]));
      g.append(steps(e, step[b], name(b), BRANCH[b], FORM_STEPS.filter((k) => k !== 'attack' && !(k === 'save' && kind === 'save')), {
        to: () => (step[b] ??= []),
        drop: () => { if (b === other || step[other]?.length) delete step[b]; },
      }));
      body.append(g);
    }
    const more = kind ? Object.keys(step).filter((k) => !SHOWN[kind].includes(k)) : [];
    if (more.length) body.append(keptNote('This effect', more));
    const acts = el('div', 'row sb-card-acts');
    if (i > 0) acts.append(button('Move up', () => { xs.splice(i - 1, 2, step, xs[i - 1]); changed(); draw(); }, 'sb-up'));
    acts.append(button('Remove', () => { xs.splice(i, 1); if (!xs.length) drop?.(); changed(); draw(); }, 'sb-remove'));
    const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); fields.set(at, { label: kind ? CARD[kind] : 'This effect', err, input: null });
    body.append(err, acts); d.append(sum, body);
    return d;
  }
  // `higher.slot`: a field left empty is not there, and nor is an empty `higher`.
  function grow(e, k, v) {
    const slot = { ...e.higher?.slot }; if (v === null || v === '') delete slot[k]; else slot[k] = v;
    const h = { ...e.higher }; if (Object.keys(slot).length) h.slot = slot; else delete h.slot;
    if (Object.keys(h).length) e.higher = h; else delete e.higher;
  }
  function growLevel(e, l, v) {
    const level = { ...e.higher?.level }; if (v === '') delete level[l]; else level[l] = v;
    const h = { ...e.higher }; if (Object.keys(level).length) h.level = level; else delete h.level;
    if (Object.keys(h).length) e.higher = h; else delete e.higher;
  }
  function higher(e) {
    const s = el('section'); s.append(el('h3', '', e.level ? 'Cast with a higher slot' : 'As the caster gains levels'));
    const uses = new Set([...walk(e.effects)].map(([at]) => /\.(damage|heal)$/.exec(at)?.[1])), row = el('div', 'sb-grid'), slot = e.higher?.slot ?? {};
    if (e.level) {
      if (uses.has('damage') || slot.damage !== undefined) row.append(dice('higher.slot.damage', 'More damage for each level', slot.damage, (v) => grow(e, 'damage', v), '1d6, or leave empty'));
      if (uses.has('heal') || slot.heal !== undefined) row.append(dice('higher.slot.heal', 'More healing for each level', slot.heal, (v) => grow(e, 'heal', v), '1d8, or leave empty'));
      if (e.target.creature || slot.targets !== undefined) row.append(number('higher.slot.targets', 'More targets for each level', slot.targets, (v) => grow(e, 'targets', v), HOMEBREW_RANGES['slot.targets']));
    } else if (uses.has('damage') || e.higher?.level) for (const l of [5, 11, 17]) row.append(dice(`higher.level.${l}`, `Damage from level ${l}`, e.higher?.level?.[l], (v) => growLevel(e, l, v), 'Leave empty for no change'));
    s.append(row.childElementCount ? row : el('p', 'note', 'Add damage or healing first: then it can grow here.'));
    const more = [...Object.keys(e.higher ?? {}).filter((k) => !['slot', 'level'].includes(k)), ...Object.keys(slot).filter((k) => !['damage', 'heal', 'targets'].includes(k))];
    if (more.length) s.append(keptNote('It', more));
    return s;
  }
  function which() {
    const s = el('section'), row = el('div', 'sb-grid');
    const opts = [['new', `A new spell${drafts.has('new') && dirty(drafts.get('new')) ? ' (not saved)' : ''}`]];
    for (const p of store.list()) for (const x of p.doc?.spells ?? []) { const k = `${p.id}/${x.id}`, d = drafts.get(k); opts.push([k, `${x.name} \u00b7 ${p.name}${d && dirty(d) ? ' (not saved)' : ''}`]); }
    if (!opts.some(([k]) => k === key)) opts.push([key, draft().entry.name]);      // just saved: the table's new data is on its way
    row.append(select('which', 'Spell', key, opts, (v) => { key = v; showAll = false; }, true));
    s.append(row);
    return s;
  }
  function where() {
    const s = el('section'), o = origin(), row = el('div', 'sb-grid'); s.append(el('h3', '', 'Pack'));
    if (o) { s.append(el('p', 'note', `Saved in \u201c${store.list().find((p) => p.id === o.pack)?.name ?? o.pack}\u201d. Saving makes the pack\u2019s next version; characters who have the spell get the change.`)); return s; }
    const full = store.list().length >= HOMEBREW_LIMITS.packs;
    row.append(select('pack', 'Save it in', target(), [...store.list().map((p) => [p.id, p.name]), ...(full ? [] : [['new', 'A new pack']])], (v) => { packSel = v; }, true));
    if (target() === 'new') row.append(text('pack.name', 'Name of the new pack', newName, (v) => { newName = v; }, 'My homebrew'));
    s.append(row);
    return s;
  }
  function draw() {
    if (!root || root.hidden) return;
    const at = document.activeElement?.dataset?.at, top = form.scrollTop, e = draft().entry;
    fields = new Map();
    const fx = el('section'); fx.append(el('h3', '', 'Effects'), el('p', 'note', 'What happens, in order. Whatever the list cannot say, add as something the DM does by hand.'),
      steps(e, e.effects, 'effects', 'The spell', FORM_STEPS, { to: () => e.effects }));
    const kids = [which(), basics(e), aim(e), fx, higher(e), where()];
    const more = Object.keys(e).filter((k) => !SPELL_SHOWN.includes(k)); if (more.length) kids.splice(1, 0, keptNote('This spell', more));
    form.replaceChildren(...kids); form.scrollTop = top;
    if (at) form.querySelector(`[data-at="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
    note.replaceChildren(...(message ? [message.ok ? Object.assign(el('p', 'pm-done', message.ok), { role: 'status' }) : refusalNode(message)] : []));
    update();
  }

  // ----- save -----
  async function save() {
    if (busy) return;
    const j = judge();
    if (j.problems.length) {
      showAll = true; update();
      const bad = [...form.querySelectorAll('.sb-err')].find((x) => !x.hidden);
      for (let d = bad?.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
      bad?.parentElement.scrollIntoView({ block: 'center' }); bad?.parentElement.querySelector('input, select, textarea')?.focus({ preventScroll: true });
      return;
    }
    const pack = packId(), fresh = target() === 'new', doc = fresh ? null : store.docOf(pack), tr = transport(), mine = key, d = draft(), sent = structuredClone(d.entry);
    if (!fresh && !doc) { message = { error: 'The pack is still loading. Try again in a moment.' }; return draw(); }
    const next = packWith(doc, j.entry, { id: pack, name: newName.trim() }), r = loadPack(next);
    if (!r.ok) { message = { error: 'The pack would be refused with this spell in it, so nothing was saved.', problems: r.problems }; return draw(); }
    if (!tr?.packOp) { message = { error: 'This game has nowhere to keep packs.' }; return draw(); }
    busy = true; message = null; draw();
    try {
      await tr.packOp({ t: 'pack', op: fresh ? 'add' : 'update', pack: JSON.stringify(next) });
      drafts.delete(mine);
      const now = `${pack}/${j.entry.id}`; drafts.set(now, { entry: same(d.entry, sent) ? structuredClone(j.entry) : d.entry, base: structuredClone(j.entry) });      // what was typed while it was on its way is kept, as not saved
      if (key === mine) key = now;
      packSel = pack; showAll = false;
      message = { ok: `Saved \u201c${j.entry.name}\u201d in \u201c${next.pack.name}\u201d. To cast it once as a test, open Manage packs and press Try it. To give it to a hero, select the hero. Then open DM tools, Creatures, Characters, Edit sheet, Spells.` };
    } catch (err) { message = plain(err) && err.error ? err : { error: String(err?.message ?? err) }; }
    busy = false; draw();
  }

  // ----- the screen -----
  let again = null;
  function shell() {
    if (root) return;
    root = el('div', 'pm sb'); root.id = 'sb'; root.hidden = true;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Spell builder');
    const head = el('header', 'pm-head'); again = button('Start again', () => { if (!armed && dirty(draft())) { armed = true; return draw(); } armed = false; drafts.delete(key); showAll = false; message = null; draw(); }, 'sb-again');
    head.append(el('h2', '', 'Spell builder'), again, button('Close', hide, 'pm-close'));
    form = el('div', 'pm-body sb-form'); dock = el('aside', 'sb-dock'); reading = el('div', 'sb-reading'); reading.id = 'sb-reading';
    banner = button('', () => { const on = dock.classList.toggle('open'); banner.setAttribute('aria-expanded', String(on)); }); banner.id = 'sb-banner'; banner.setAttribute('aria-expanded', 'false'); banner.setAttribute('aria-controls', 'sb-reading');
    general = el('div', 'sb-general'); note = el('div', 'sb-note');
    saveBtn = button('Save spell', save, 'sb-save'); saveBtn.id = 'sb-save';
    dock.append(banner, reading, general, note, saveBtn);
    const main = el('div', 'sb-main'); main.append(form, dock);
    root.append(head, main); document.body.append(root);
  }
  function show() {
    if (!isDM()) return;
    shell(); root.hidden = false; escape = hide; message = null; armed = false;
    if (packSel === null) packSel = store.list()[0]?.id ?? 'new';
    if (origin() && !store.docOf(origin().pack) && !dirty(draft())) key = 'new';      // its pack was removed
    draw(); root.querySelector('.pm-close').focus({ preventScroll: true });
  }
  function hide() { if (!root || root.hidden) return; root.hidden = true; escape = null; opener?.focus({ preventScroll: true }); }
  if (opener) opener.onclick = show;
  return { open: show, sync: draw, clear() { drafts.clear(); key = 'new'; packSel = null; newName = 'My homebrew'; message = null; showAll = false; hide(); } };
}
