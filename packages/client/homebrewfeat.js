// The feat builder (docs/specs/homebrew.md, Decision 7, stage B13, feats): what the builder screen of homebrew.js is told about a feat. The screen, the pack, the
// drafts and Save are homebrew.js's own; here are the feat's blank, the copy of an SRD feat to start from, its sections, its tier and where each sentence of the
// linter is written. The draft IS the entry, as for a spell: a control changes one field, drawing changes nothing, and what has no control of its own has one from
// the shapes (homebrewcards.js). The form computes no rules: `lintEntry` judges and `readEntry` reads. Everything is put on the page as text.
// A feat that picks spells (`spellPick`) has no control: a table pack cannot hold one yet (the linter wants the spell lists' classes in the pack itself).
import { ABILITIES, CONDITIONS, DAMAGE_TYPES, FEAT_CATEGORIES, FEAT_FEATURES, HOMEBREW_RANGES } from './shared/content/schema.js';
import { shapesOf } from './shared/content/shapes.js';
import { HOOK_WORDS, readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { finish, placeProblems, problemsOf } from './homebrew.js';
import { control, fieldsOf, foldCard, holder, picker, several, spot, under } from './homebrewcards.js';

// Read when first needed: probing the linter for the shapes takes a moment no page should pay as it loads.
let shapes = null;
export const featShapes = () => (shapes ??= shapesOf('feats'));
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };
const arr = (v) => (Array.isArray(v) ? v : []);

const ABILITY = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const CATEGORY = { origin: 'Origin', general: 'General', 'fighting-style': 'Fighting Style', 'epic-boon': 'Epic Boon' };
const FEATURE = { 'fighting-style': 'The Fighting Style feature', spellcasting: 'The Spellcasting feature' };
const SENSES = { darkvision: 'Darkvision', blindsight: 'Blindsight', tremorsense: 'Tremorsense', truesight: 'Truesight' };

// ---------- the entry ----------
export const blankFeat = () => ({ id: '', name: '', category: 'general', tier: 'manual', source: '', checked: false, text: '' });
// The SRD's feats a table's own may be a copy of. Three are left out: Magic Initiate picks spells, which a pack cannot hold, and the engine plays Savage Attacker and
// parts of Grappler by their names, so a copy under another name would read as more than it does.
const NOT_COPIED = ['magic-initiate', 'savage-attacker', 'grappler'];
const srd = () => Object.values(CONTENT.feats).filter((f) => !f.id.startsWith('hb-') && !NOT_COPIED.includes(f.id));
export const srdList = () => srd().map((f) => [f.id, f.name, f.category]).sort((a, b) => a[1].localeCompare(b[1]));
export function copyOf(id) {
  const { id: _id, name: _name, source: _source, checked: _checked, ...rest } = structuredClone(CONTENT.feats[id]);
  return rest;
}
const ticked = new WeakSet();      // the drafts whose DM says the description says more than the form
let srdTexts = null;
// The draft filled with a copy: the name stays (an SRD name may not be taken), and so does a description the DM wrote.
export function applyCopy(entry, id) {
  srdTexts ??= new Set(srd().map((f) => f.text));
  const { name, text } = entry, fields = copyOf(id);
  for (const k of Object.keys(entry)) delete entry[k];
  Object.assign(entry, blankFeat(), fields, { name, text: text.trim() && !srdTexts.has(text) ? text : fields.text });
  if (fields.tier === 'assist') ticked.add(entry); else ticked.delete(entry);
}
// Whether a copy would throw work away: something beside the name and description differs from a blank one and from every SRD feat.
export function hasWork(entry) {
  const bare = ({ name: _n, text: _t, tier: _r, id: _i, source: _s, checked: _c, ...rest }) => JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
  const mine = bare(entry);
  return mine !== bare(blankFeat()) && !srd().some((f) => bare({ ...blankFeat(), ...copyOf(f.id) }) === mine);
}

// ---------- the tier ----------
export const gives = (e) => !!(e.increase || e.proficiencies || e.spellPick || (e.grants && Object.keys(e.grants).length));
function readSafely(entry) {
  try { return readEntry('feat', entry); } catch { return { title: String(entry.name || 'A feat'), lines: ['It cannot be read until what is listed below is filled in.'], doesNot: [], refused: false, problems: [] }; }
}
// Worked out, never asked: `manual` for a feat that gives nothing (the DM plays its text), `assist` where the reading lists something for the DM, else `auto`.
export const featTier = (entry) => (!gives(entry) ? 'manual' : readSafely({ ...entry, tier: 'auto' }).doesNot.length ? 'assist' : 'auto');
// The draft without what the form has emptied away: a `grants` with nothing in it gives nothing.
function tidy(draft) {
  const e = structuredClone(draft);
  if (plain(e.grants)) {
    for (const [k, v] of Object.entries(e.grants)) if ((Array.isArray(v) && !v.length) || (plain(v) && !Object.keys(v).length)) delete e.grants[k];
    if (!Object.keys(e.grants).length) delete e.grants;
  }
  return e;
}
// The DM's tick that the description says more than the boxes (a copy of an `assist` SRD feat has it). A feat opened as `assist` for what was in it claims nothing.
const claims = (draft, base) => draft.tier === 'assist' && (ticked.has(draft) || !(base?.tier === 'assist' && featTier(base) === 'assist'));
export function finishFeat(draft, pack, id = null, base = null) {
  if (base && same(draft, base)) return structuredClone(base);
  const e = finish(tidy(draft), pack, id, base, { tier: featTier, noun: 'feat' });
  const earned = featTier(e);
  e.tier = earned === 'auto' && claims(draft, base) ? 'assist' : earned;
  return e;
}

// ---------- the linter's sentences ----------
const bare = (line) => String(line).replace(/^\w+\/[^:]*: /, '');
const spellIds = (pack) => new Set(Object.values(CONTENT.spells).filter((s) => !s.id.startsWith('hb-') || s.source === `homebrew:${pack}`).map((s) => s.id));
export function placeFeat(entry, problems) {
  return problems.flatMap((line) => {
    const say = bare(line);
    if (/^the name at name /.test(say) && !String(entry.name).trim()) return [{ at: 'name', say: 'is empty: give the feat a name' }];
    if (/^needs a kebab-case id, a name|^needs a name, a source and text/.test(say)) {
      const out = [['name', 'is empty: give the feat a name'], ['text', 'needs text saying what the feat does, in your own words']].filter(([k]) => !String(entry[k] ?? '').trim()).map(([at, s]) => ({ at, say: s }));
      return out.length ? out : [{ at: '', say }];
    }
    if (/^prerequisite\.abilities is/.test(say)) {
      const a = entry.prerequisite?.abilities;
      return [!arr(a?.any).length ? { at: 'prerequisite.abilities.any', say: 'needs at least one ability ticked' } : { at: 'prerequisite.abilities.min', say: 'is empty or out of range: give a score from 2 to 20' }];
    }
    if (/^increase is/.test(say)) return [{ at: 'increase.from', say: 'needs at least one ability ticked' }];
    if (/^proficiencies is/.test(say)) return [{ at: 'proficiencies.n', say: 'is from 1 to 5' }];
    if (/^modifier |^`?magic`? |^`mul`|^`deny`/.test(say)) {
      // The sentence does not say which change it is about: each is linted alone to find it.
      const j = Math.max(0, arr(entry.grants?.modifiers).findIndex((m) => featLint({ ...entry, grants: { modifiers: [m] } }, packIn(entry)).some((l) => bare(l) === say)));
      return [{ at: `grants.modifiers[${j}]`, say: `cannot be used: ${say}` }];
    }
    const key = /^(\w+)/.exec(say)?.[1];
    if (key && Object.hasOwn(entry.grants ?? {}, key) && !Object.hasOwn(entry, key)) return [{ at: `grants.${key}`, say: `cannot be used: ${say}` }];
    return placeProblems(entry, [line]);
  });
}
const packIn = (entry) => /^homebrew:(.+)$/.exec(entry.source ?? '')?.[1] ?? 'pack';
const featLint = (entry, pack) => problemsOf(entry, pack, { kind: 'feats', place: (e, lines) => lines.map((l) => ({ at: '', say: l })), ctx: { spells: spellIds(pack) } }).map((p) => p.say);
export const featProblems = (entry, pack) => problemsOf(entry, pack, { kind: 'feats', place: placeFeat, ctx: { spells: spellIds(pack) } });

// ---------- the reading of a draft ----------
const noAmount = (m) => ['add', 'set', 'min', 'max', 'mul', 'floor'].includes(m?.op) && (m.value === undefined || m.value === '');
// What is not filled in yet is taken out of the copy the reader is given, and said as that.
export function readDraft(entry) {
  const copy = tidy(entry), say = [];
  if (copy.increase && !arr(copy.increase.from).length) { delete copy.increase; say.push('Which abilities it raises is not ticked yet.'); }
  const a = copy.prerequisite?.abilities;
  if (a && (!arr(a.any).length || !Number.isInteger(a.min))) {
    delete copy.prerequisite.abilities;
    if (!Object.keys(copy.prerequisite).length) delete copy.prerequisite;
    say.push('The ability prerequisite is not filled in yet.');
  }
  const mods = copy.grants?.modifiers, blank = arr(mods).filter(noAmount).length;
  if (blank) {
    copy.grants.modifiers = mods.filter((m) => !noAmount(m));
    if (!copy.grants.modifiers.length) delete copy.grants.modifiers;
    if (!Object.keys(copy.grants).length) delete copy.grants;
    say.push(blank === 1 ? 'A change has no amount yet.' : `${blank} changes have no amount yet.`);
  }
  const read = readSafely(copy);
  if (!say.length) return read;
  const lines = [...read.lines], i = lines.findIndex((l) => l.startsWith('Tier:'));
  lines.splice(i < 0 ? lines.length : i, 0, ...say);
  return { ...read, lines };
}

// ---------- after Save ----------
// A Fighting Style is picked from the list its class names, which holds the SRD's: a table's own reaches a hero only through a subclass of the same pack.
const STYLE_WORDS = 'No class offers it in its Fighting Style list: only a homebrew subclass in the same pack can give it.';
export const savedWords = (name, pack, entry = {}) => `Saved \u201c${name}\u201d in \u201c${pack}\u201d. ${entry.category === 'fighting-style' ? STYLE_WORDS
  : `To give it to a hero: select the hero, open DM tools, Creatures, Characters, Edit sheet, Feats. It is offered in a free ${CATEGORY[entry.category] ?? ''} feat place.`}`;

// ---------- the sections ----------
const mod = (on, op, value) => () => ({ on, op, ...(value === undefined ? {} : { value }) });
// The "Add a change" menu: a modifier to push, or a key of `grants` to show.
export const CHANGES = [
  ['ac', 'Better Armor Class', mod('ac', 'add', 1)], ['save', 'Better saving throws', mod('save', 'add', 1)], ['hit', 'Better attack rolls', mod('attack.roll', 'add', 1)], ['dmg', 'Extra damage', mod('damage.dealt', 'add', 1)],
  ['init', 'Better Initiative', mod('initiative', 'add', 2)], ['armouredAc', 'Armor Class while wearing armor'], ['rangedAttack', 'To hit with ranged weapons'],
  ['resist', 'Resistance to damage'], ['conditionImmune', 'Immunity to a condition'], ['senseRange', 'Darkvision, or a longer sense'], ['speeds', 'A climbing or swimming speed'],
  ['other', 'Another change to a roll or a number', mod('check', 'advantage')],
];
const GRANT_NAMES = {
  resist: 'Resistance to these damage types', conditionImmune: 'Immunity to these conditions', senseRange: 'Darkvision or a longer sense (feet)', senses: 'Senses (feet)', speeds: 'Climbing or swimming speed',
  armouredAc: 'Added to Armor Class while wearing armor', rangedAttack: 'Added to attack rolls with ranged weapons',
};
const PLAIN = Object.freeze({
  'grants.armouredAc': [GRANT_NAMES.armouredAc, 'Light, Medium or Heavy armor.'],
  'grants.rangedAttack': [GRANT_NAMES.rangedAttack, 'Bows, crossbows, thrown weapons and the like.'],
});

const wanted = new WeakMap();      // draft -> the changes asked for and not yet filled in
const folded = new WeakSet();      // the cards the DM closed
const copyState = { find: '', picked: '', armed: null };

const copying = (e, ui) => picker(e, ui, copyState, {
  prefix: 'ft', title: 'Start from an SRD feat', what: 'Feat to copy', hasWork, apply: applyCopy,
  options: srdList().map(([id, n, c]) => [id, n, `${n} (${CATEGORY[c]})`]),
});

function basics(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Basics'));
  const row = el('div', 'sb-grid');
  row.append(ui.text('name', 'Name', e.name, (v) => { e.name = v; }, 'Marsh Walker'),
    ui.select('category', 'Kind of feat', e.category, FEAT_CATEGORIES.map((c) => [c, CATEGORY[c]]), (v) => { e.category = v; }, true));
  s.append(row, ...(e.category === 'fighting-style' ? [el('p', 'note', STYLE_WORDS)] : []), ui.text('text', 'Description', e.text, (v) => { e.text = v; }, 'What the players read, in your own words', 'textarea'),
    ui.check('It can be taken more than once', e.repeatable === true, (on) => { if (on) e.repeatable = true; else delete e.repeatable; }));
  if (gives(e)) s.append(ui.check('The description says more than the form does: I do that part by hand', claims(e, ui.base), (on) => { e.tier = on ? 'assist' : 'auto'; if (on) ticked.add(e); else ticked.delete(e); }));
  return s;
}

// Each box writes its own field and no other; `null` or an empty answer takes the field away, and an emptied prerequisite with it.
const prerequisite = (e, key, value) => {
  const p = { ...e.prerequisite };
  if (value === null || value === undefined || value === '') delete p[key]; else p[key] = value;
  if (Object.keys(p).length) e.prerequisite = p; else delete e.prerequisite;
};
const ability = (e, key, value) => {
  const a = { ...e.prerequisite?.abilities };
  if (value === null || (Array.isArray(value) && !value.length)) delete a[key]; else a[key] = value;
  prerequisite(e, 'abilities', Object.keys(a).length ? a : null);
};
function needs(e, ui) {
  const s = el('section'), row = el('div', 'sb-grid'); s.append(el('h3', '', 'What a character needs to take it'));
  const range = HOMEBREW_RANGES['prerequisite.level'];
  row.append(ui.number('prerequisite.level', 'Lowest level (empty: any)', e.prerequisite?.level, (v) => prerequisite(e, 'level', v), range),
    ui.select('prerequisite.feature', 'A feature they have', e.prerequisite?.feature ?? '', [['', 'None'], ...FEAT_FEATURES.map((f) => [f, FEATURE[f]])], (v) => prerequisite(e, 'feature', v)));
  const ticks = el('div', 'sb-checks');
  for (const a of ABILITIES) {
    ticks.append(ui.check(ABILITY[a], arr(e.prerequisite?.abilities?.any).includes(a), (on) => {
      const now = arr(e.prerequisite?.abilities?.any);
      ability(e, 'any', ABILITIES.filter((x) => (x === a ? on : now.includes(x))));
    }));
  }
  const group = ui.group('An ability score of at least this much in one of these', ticks,
    ui.number('prerequisite.abilities.min', 'The score', e.prerequisite?.abilities?.min, (v) => ability(e, 'min', v), [2, 20]));
  group.append(spot(ui, 'prerequisite.abilities.any', 'The abilities'));
  s.append(row, group);
  return s;
}

function increase(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Ability scores and skills'));
  s.append(ui.check('It raises ability scores', e.increase !== undefined, (on) => { if (on) e.increase = { from: [...ABILITIES], points: 1, max: 20 }; else delete e.increase; }, true));
  if (e.increase) {
    const inc = e.increase, ticks = el('div', 'sb-checks'), row = el('div', 'sb-grid');
    for (const a of ABILITIES) ticks.append(ui.check(ABILITY[a], arr(inc.from).includes(a), (on) => { inc.from = ABILITIES.filter((x) => (x === a ? on : arr(inc.from).includes(x))); }));
    const group = ui.group('Which scores the player may choose from', ticks);
    group.append(spot(ui, 'increase.from', 'The scores'));
    row.append(ui.select('increase.points', 'How much', inc.points, [['1', '+1 to one score'], ['2', '+2 to one, or +1 to two']], (v) => { inc.points = Number(v); }),
      ui.select('increase.max', 'No score above', inc.max, [['20', '20'], ['30', '30']], (v) => { inc.max = Number(v); }));
    s.append(group, row);
  }
  const grid = el('div', 'sb-grid');
  grid.append(ui.number('proficiencies.n', 'Skills or tools the player picks (empty: none)', e.proficiencies?.n, (v) => { if (v === null) delete e.proficiencies; else e.proficiencies = { n: v }; }, HOMEBREW_RANGES['proficiencies.n']));
  s.append(grid);
  return s;
}

function scores(e, ui, key, label) {
  const grants = under(holder(e), 'grants'), at = `grants.${key}`, value = e.grants?.[key] ?? {}, row = el('div', 'ib-scores');
  for (const [k, w] of Object.entries(SENSES)) {
    row.append(ui.number(`${at}.${k}`, w, value[k], (v) => {
      const o = under(grants, key);
      if (v === null) { const now = o.get(); if (now) { delete now[k]; o.prune(); grants.prune(); } } else o.make()[k] = v;
    }));
  }
  const group = ui.group(label, row); group.append(spot(ui, at, label));
  return group;
}

function changes(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'What it changes'));
  const { ctx } = ui, grants = under(holder(e), 'grants'), asked = wanted.get(e) ?? wanted.set(e, new Set()).get(e);
  const mods = arr(e.grants?.modifiers), shape = featShapes();
  mods.forEach((m, i) => {
    const at = `grants.modifiers[${i}]`, h = holder(m), fields = shape.modifier.fields, row = el('div', 'sb-grid');
    for (const k of ['on', 'op', 'value']) row.append(control(ctx, `${at}.${k}`, h, k, fields[k], 'modifier'));
    s.append(foldCard(folded, m, at, `Change to ${HOOK_WORDS[m.on]?.replace(/^its /, '') ?? 'a roll'}`, ui, [row, ...fieldsOf(ctx, h, 'modifier', at, ['on', 'op', 'value'])],
      [button('Remove', () => { mods.splice(i, 1); if (!mods.length) { delete e.grants.modifiers; grants.prune(); } ui.changed(); ui.redraw(); }, 'sb-remove')]));
  });
  const shown = [...new Set([...Object.keys(e.grants ?? {}), ...asked])].filter((k) => k !== 'modifiers');
  for (const k of shown) {
    const at = `grants.${k}`, value = e.grants?.[k], label = GRANT_NAMES[k];
    let box;
    if (k === 'resist' || k === 'conditionImmune') box = several(ctx, at, label, grants, k, { type: 's[]', enum: k === 'resist' ? DAMAGE_TYPES : CONDITIONS }, at);
    else if (k === 'speeds' && (value === undefined || Array.isArray(value))) box = several(ctx, at, label, grants, k, { type: 's[]', enum: ['climb', 'swim'] }, at);
    else if (k === 'senseRange' || k === 'senses') box = scores(e, ui, k, label);
    else box = control(ctx, at, grants, k, shape.grants.fields[k] ?? { type: '?' }, 'grants');
    const wrap = el('div', 'ib-change');
    wrap.append(box, button('Remove', () => { asked.delete(k); if (e.grants) { delete e.grants[k]; grants.prune(); } ui.changed(); ui.redraw(); }, 'sb-small'));
    s.append(wrap);
  }
  const add = el('select', 'sb-add'); add.setAttribute('aria-label', 'Add a change'); add.dataset.add = 'grants';
  add.append(Object.assign(el('option', '', '+ Add a change\u2026'), { value: '' }), ...CHANGES.map(([v, w]) => Object.assign(el('option', '', w), { value: v })));
  add.onchange = () => {
    const c = CHANGES.find(([v]) => v === add.value); if (!c) return;
    if (c[2]) (grants.make().modifiers ??= []).push(c[2]()); else asked.add(c[0]);
    ui.changed(); ui.redraw();
  };
  s.append(add, spot(ui, 'grants', 'What it changes'), ...fieldsOf(ctx, grants, 'grants', 'grants', ['modifiers', ...shown]));
  return s;
}

// What a feat may hold that has no section above, from the shapes (none today beside the spell pick, which a pack cannot keep).
function rest(e, ui) {
  const s = el('section');
  s.append(...fieldsOf(ui.ctx, holder(e), 'feats', '', ['id', 'name', 'source', 'tier', 'checked', 'text', 'category', 'prerequisite', 'repeatable', 'increase', 'proficiencies', 'spellPick', 'grants']),
    el('p', 'note', 'A feat that lets the player pick spells (as Magic Initiate does) cannot be kept in a pack yet.'));
  return s;
}

export function featSections(e, ui) {
  return [...(ui.fresh ? [copying(e, ui)] : []), basics(e, ui), needs(e, ui), increase(e, ui), changes(e, ui), rest(e, ui)];
}

// What homebrew.js is told (`initHomebrew({ feat })`).
export const featForm = Object.freeze({
  kind: 'feats', id: 'ft', openerId: 'ft-open', noun: 'feat', a: 'a feat', Noun: 'Feat', title: 'Feat builder',
  blank: blankFeat, finish: finishFeat, problems: featProblems, read: readDraft, sections: featSections,
  get shapes() { return featShapes(); }, plain: PLAIN, words: Object.freeze({}), saved: savedWords,
});
