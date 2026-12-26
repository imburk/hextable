// The magic item builder (docs/specs/homebrew.md, Decision 7, stage B13, items): what the builder screen of homebrew.js is told about an item. The screen, the pack,
// the drafts, the step cards and Save are homebrew.js's own; here are the item's blank, its makes in a tap, its sections, its tier and where each sentence of the
// linter is written. The draft IS the entry, as for a spell: a control changes one field, drawing changes nothing, and what has no control of its own has one from
// the shapes (homebrewcards.js). The form computes no rules: `lintEntry` judges and `readEntry` reads. Everything is put on the page as text.
import { ACTION_TIMES, CONDITIONS, DAMAGE_TYPES, RARITIES, WEAR, lintEntry } from './shared/content/schema.js';
import { shapesOf } from './shared/content/shapes.js';
import { HOOK_WORDS, ITEM_NO_GRANTS, RARITY_WORDS, WEAR_WORDS, readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { FORM_STEPS, finish, placeProblems, problemsOf } from './homebrew.js';
import { control, fieldsOf, holder, several, under } from './homebrewcards.js';

export const ITEM_SHAPES = shapesOf('items');
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cap = (s) => String(s).replace(/^./, (c) => c.toUpperCase());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (text, onclick, cls = '') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = onclick; return b; };

// ---------- the entry ----------
export const blankItem = () => ({ id: '', name: '', category: 'wondrous', rarity: 'uncommon', wear: 'carried', tier: 'manual', source: '', checked: false, text: '' });
// The kinds the DM picks from. A Shield is armor held as a Shield.
const KINDS = [['wondrous', 'Wondrous item'], ['weapon', 'Weapon'], ['armor', 'Armor'], ['shield', 'Shield'], ['ring', 'Ring'], ['potion', 'Potion'], ['wand', 'Wand'], ['rod', 'Rod'], ['staff', 'Staff'], ['scroll', 'Scroll']];
const WORN_AS = { wondrous: 'carried', weapon: 'weapon', armor: 'armour', shield: 'shield', ring: 'ring', potion: 'carried', wand: 'weapon', rod: 'weapon', staff: 'weapon', scroll: 'carried' };
export const kindOfItem = (e) => (e.category === 'armor' && e.wear === 'shield' ? 'shield' : e.category);
// The DM's own change of kind: where it is worn follows, and what only the old kind could hold goes.
export function setKind(e, kind) {
  e.category = kind === 'shield' ? 'armor' : kind;
  e.wear = WORN_AS[kind];
  if (kind === 'weapon' && !e.base?.weapon) e.base = { weapon: 'any' };
  else if (kind === 'armor' && !e.base?.armour) e.base = { armour: 'any' };
  else if (kind !== 'weapon' && kind !== 'armor') delete e.base;
  if (!e.base && e.wear !== 'shield') delete e.bonus;
  if (!e.base?.weapon) { delete e.damageType; delete e.properties; }
  if (!e.base?.armour) delete e.mithral;
  if (!e.base) delete e.trained;
}

// ---------- makes in a tap ----------
// The SRD's own +1, +2 and +3 items and Potion of Healing, without their address: the starting values are the pack's, not this file's.
const copyOf = (id) => { const { id: _id, name: _name, source: _source, checked: _checked, tier: _tier, ...rest } = structuredClone(CONTENT.items[id]); return rest; };
export function presetOf(id) {
  if (id === 'charged') return { category: 'wondrous', rarity: 'uncommon', wear: 'carried', charges: { max: 3, regain: '1d3' }, activate: [{ time: 'action', spell: '', cost: 1 }], text: 'Spend a charge to cast its spell.' };
  if (id === 'potion') return copyOf('potion-of-healing');
  const [kind, n] = id.split('-');
  return copyOf(`${kind === 'armor' ? 'armor' : kind}-plus-${n}`);
}
const PRESET_ROWS = [['Magic weapon', 'weapon'], ['Magic armor', 'armor'], ['Magic Shield', 'shield']];
const PRESET_IDS = [...PRESET_ROWS.flatMap(([, k]) => [1, 2, 3].map((n) => `${k}-${n}`)), 'charged', 'potion'];
let presetTexts = null;
// The draft filled from a make: the name stays, and so does a description the DM wrote.
export function applyPreset(entry, id) {
  presetTexts ??= new Set(PRESET_IDS.map((x) => presetOf(x).text));
  const { name, text } = entry, fields = presetOf(id);
  for (const k of Object.keys(entry)) delete entry[k];
  Object.assign(entry, blankItem(), fields, { name, text: text.trim() && !presetTexts.has(text) ? text : fields.text });
}
// Whether filling it from a make would throw work away: something beside the name and description differs from a blank one and from every make.
export function hasWork(entry) {
  const bare = (e) => { const { name: _n, text: _t, tier: _r, ...rest } = e; return rest; };
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  return ![blankItem(), ...PRESET_IDS.map((id) => ({ ...blankItem(), ...presetOf(id) }))].some((x) => same(sorted(bare(x)), sorted(bare(entry))));
}

// ---------- the tier ----------
const lintItem = (entry, pack, more = {}) => lintEntry('items', entry, { pack, ...more });
const byHand = (steps) => (steps ?? []).some((s) => plain(s) && ('manual' in s || Object.values(s).some((v) => Array.isArray(v) && byHand(v))));
const packIn = (entry) => /^homebrew:(.+)$/.exec(entry.source ?? '')?.[1] ?? 'pack';
// Worked out, never asked: `manual` where the linter says an `auto` item would give nothing the engine applies; `assist` where a step is by hand or the reading
// lists something for the DM; else `auto`.
export function itemTier(entry) {
  const auto = { ...entry, tier: 'auto' };
  // Asked with a plain name and description: the linter stops at a name or a description not yet written, before it says what the item gives.
  if (lintItem({ ...auto, name: 'Unnamed Working', text: 'x' }, packIn(entry)).some((x) => x.endsWith('marked auto but gives nothing the engine applies'))) return 'manual';
  return (entry.activate ?? []).some((u) => byHand(u?.effects)) || readEntry('item', auto).doesNot.length ? 'assist' : 'auto';
}
// The entry as it would be saved. Two things the fields cannot show: the DM's tick that the description says more than the boxes (`assist`, and unticked it is the tier
// earned again), and an item opened as `manual` that gives no bonus or change of its own, which stays one.
export function finishItem(draft, pack, id = null, base = null) {
  const e = finish(draft, pack, id, base, { tier: itemTier, noun: 'item' });
  if (base && same(draft, base)) return e;
  const earned = itemTier(e);
  if (draft.tier === 'assist' && (earned === 'auto' || (base?.tier === 'assist' && earned === itemTier(base)))) e.tier = 'assist';
  else e.tier = base?.tier === 'manual' && draft.tier === 'manual' && !e.grants && !e.bonus && earned === itemTier(base) ? 'manual' : earned;
  return e;
}

// ---------- the linter's sentences ----------
// The spells a use may cast from this pack: the game's, and the pack's own. Matched by the pack a spell names, not by how its id starts (pack `p` is not pack `p-q`).
export const spellsFor = (pack) => Object.values(CONTENT.spells).filter((s) => !s.id.startsWith('hb-') || s.source === `homebrew:${pack}`);
const bare = (line) => String(line).replace(/^\w+\/[^:]*: /, '');
export function placeItem(entry, problems, pack = packIn(entry)) {
  // A sentence about a use or a change does not say which: each is linted alone to find it.
  const which = (list, say, one) => Math.max(0, (list ?? []).findIndex((x) => lintItem(one(x), pack).some((l) => bare(l) === say)));
  return problems.flatMap((line) => {
    const say = bare(line);
    if (/^the name at name /.test(say) && !String(entry.name).trim()) return [{ at: 'name', say: 'is empty: give the item a name' }];
    if (/^needs a kebab-case id, a name/.test(say)) {
      const out = [['name', 'is empty: give the item a name'], ['text', 'needs text saying what the item is, in your own words']].filter(([k]) => !String(entry[k] ?? '').trim()).map(([at, s]) => ({ at, say: s }));
      return out.length ? out : [{ at: '', say }];
    }
    if (/^attune is /.test(say)) return [{ at: 'attune', say: 'needs at least one class ticked' }];
    if (/^base\.(weapon|armour) is /.test(say)) return [{ at: 'base', say: 'needs at least one ticked' }];
    if (/^a weapon is worn|^armour is worn/.test(say)) return [{ at: 'wear', say: 'does not fit what it is made from' }];
    if (/^bonus is /.test(say)) return [{ at: 'bonus', say: 'is +1 to +3, on a weapon, armor or a Shield' }];
    if (/^damageType is /.test(say)) return [{ at: 'damageType', say: 'is for a weapon only' }];
    if (/^properties are /.test(say)) return [{ at: 'properties', say: 'are for a weapon only' }];
    if (/^activate\[\d+\]\.spell must be|^activate: spell ""/.test(say)) return [{ at: /^activate\[\d+\]/.exec(say)?.[0].concat('.spell') ?? `activate[${(entry.activate ?? []).findIndex((u) => u.spell === '')}].spell`, say: 'is not chosen yet: pick the spell' }];
    if (/^activate: /.test(say)) {
      const i = which(entry.activate, say, (u) => ({ ...entry, activate: [u] })), rest = say.slice('activate: '.length);
      if (/^effects must be a non-empty list/.test(rest)) return [{ at: `activate[${i}].effects`, say: 'needs at least one effect: add one here' }];
      if (/^cost is charges/.test(rest)) return [{ at: `activate[${i}].cost`, say: 'is in charges, and the item has none: tick "It has charges" or empty this' }];
      return [{ at: `activate[${i}]`, say: `cannot be used: ${rest}` }];
    }
    if (/^modifier |^`?magic`? |^`mul`|^`deny`/.test(say)) {
      const j = which(entry.grants?.modifiers, say, (m) => ({ ...entry, grants: { modifiers: [m] } }));
      return [{ at: `grants.modifiers[${j}]`, say: `cannot be used: ${say}` }];
    }
    return placeProblems(entry, [line]);
  });
}
export const itemProblems = (entry, pack) => problemsOf(entry, pack, { kind: 'items', place: (e, lines) => placeItem(e, lines, pack), ctx: { spells: new Set(spellsFor(pack).map((s) => s.id)) } });

// ---------- the reading of a draft ----------
// What the DM has not chosen or filled in yet is taken out of the copy the reader is given, or has its words changed, and is said as that: a reading never calls an empty box unreadable.
const unfilled = (v) => v === '' || (v !== null && typeof v === 'object' && (!Object.keys(v).length || Object.values(v).some(unfilled)));
const noAmount = (m) => ['add', 'set', 'min', 'max', 'mul', 'floor'].includes(m?.op) && (m.value === undefined || m.value === '');
const NOT_YET = [
  ['only a  can attune to it', 'which classes can attune to it is not ticked yet'],
  ['made from , and the sheet says which', 'made from one the sheet picks, and which ones it may be is not ticked yet'],
  ['with the button ""', 'with a button that has no words yet'],
  ['back with ""', 'back with one that has no words yet'],
];
export function readDraft(entry) {
  const copy = structuredClone(entry), uses = [];
  (Array.isArray(copy.activate) ? copy.activate : []).forEach((u, i) => {
    const say = [];
    if (u.spell === '') { delete u.spell; say.push('The spell it casts is not chosen yet.'); }
    if (Array.isArray(u.effects)) {
      const n = u.effects.length;
      u.effects = u.effects.filter((s) => !unfilled(s));
      const gone = n - u.effects.length;
      if (!n) say.push('What it does is not chosen yet.'); else if (gone) say.push(gone === 1 ? 'One of its effects is not filled in yet.' : `${gone} of its effects are not filled in yet.`);
      if (!u.effects.length) delete u.effects;
    }
    if (say.length) uses.push([i + 1, say]);
  });
  const mods = copy.grants?.modifiers, blank = Array.isArray(mods) ? mods.filter(noAmount).length : 0;
  if (blank) {
    copy.grants.modifiers = mods.filter((m) => !noAmount(m));
    if (!copy.grants.modifiers.length) delete copy.grants.modifiers;
    if (!Object.keys(copy.grants).length) delete copy.grants;
  }
  // A step can also want a second number it was not given, which the reader prints as `undefined`; the author's own quoted words are left alone.
  const gaps = (l) => l.split(/("[^"]+")/).map((part, i) => (i % 2 ? part : part.replace(/\bundefined\b/gi, '(not filled in yet)'))).join('');
  const read = readEntry('item', copy), lines = read.lines.map((l) => gaps(NOT_YET.reduce((x, [from, to]) => x.replace(from, to), l)));
  // A use's sentence goes under its own lines; a change's before the uses.
  for (const [n, say] of uses) {
    let i = lines.findIndex((l) => l.startsWith(`Use ${n},`) || l.startsWith(`Use ${n}:`));
    if (i < 0) continue;
    for (i++; lines[i]?.startsWith('  '); i++);
    lines.splice(i, 0, ...say.map((x) => `  ${x}`));
  }
  if (blank) {
    const i = lines.findIndex((l) => /^(Use 1\b|It has nothing to use|Tier:)/.test(l));
    lines.splice(i < 0 ? lines.length : i, 0, blank === 1 ? 'A change has no amount yet.' : `${blank} changes have no amount yet.`);
  }
  return { ...read, lines };
}

// ---------- after Save ----------
// Where the DM and then the player find the item, in the names the screens show.
export function savedWords(name, pack, entry = {}) {
  const worn = entry.wear && entry.wear !== 'carried', use = entry.activate?.length;
  const does = [worn && (entry.wear === 'weapon' || entry.wear === 'shield' ? 'wields it' : 'wears it'), use && 'uses it'].filter(Boolean).join(' and ');
  return `Saved \u201c${name}\u201d in \u201c${pack}\u201d. To give it to a hero: select the hero, open DM tools, Creatures, Give item, type its name and press Give. The player finds it under Item${does ? ` and ${does} there` : ''}.${entry.attune ? ' It needs attunement: the player taps Attune there, then takes a Short Rest.' : ''}`;
}

// ---------- the words ----------
const ABILITY = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const SENSES = { darkvision: 'Darkvision', blindsight: 'Blindsight', tremorsense: 'Tremorsense', truesight: 'Truesight' };
const TIMES = { action: 'An action', bonus: 'A Bonus Action', reaction: 'A Reaction', free: 'No action' };
const WEAR_SAY = Object.fromEntries(WEAR.map((w) => [w, cap(WEAR_WORDS[w])]));
const WORDS = Object.freeze({ 'items.wear': WEAR_SAY });
const PLAIN = Object.freeze({
  'items.damageType': ['Its damage type', 'For a weapon: in place of the weapon\u2019s own.'],
  'items.properties': ['Weapon properties', 'For a weapon, on top of its own.'],
  'items.variant': ['Chosen when it is given', 'A damage type or a spell picked for each copy.'],
  'items.trained': ['Usable without the usual training', 'Armor worn as if trained, or the weapons whose training counts.'],
});
const GRANT_NAMES = {
  resist: 'Resistance to these damage types', conditionImmune: 'Immunity to these conditions', setAbility: 'Sets an ability score to', abilityBonus: 'Raises an ability score by',
  senseRange: 'Darkvision or a longer sense (feet)', speeds: 'Climbing or swimming speed',
};
const mod = (on, op, value) => () => ({ on, op, ...(value === undefined ? {} : { value }) });
// The "Add a change" menu: a modifier to push, or a key of `grants` to show.
export const CHANGES = [
  ['ac', 'Better Armor Class', mod('ac', 'add', 1)], ['save', 'Better saving throws', mod('save', 'add', 1)], ['hit', 'Better attack rolls', mod('attack.roll', 'add', 1)], ['dmg', 'Extra damage', mod('damage.dealt', 'add', '1d6')],
  ['resist', 'Resistance to damage'], ['conditionImmune', 'Immunity to a condition'], ['setAbility', 'Sets an ability score'], ['abilityBonus', 'Raises an ability score'],
  ['senseRange', 'Darkvision, or a longer sense'], ['speeds', 'A climbing or swimming speed'], ['other', 'Another change to a roll or a number', mod('check', 'advantage')],
];
const USES = [['cast', 'It casts a spell'], ['effects', 'It does something (heals, harms, \u2026)'], ['switch', 'It turns on and off']];
export const newUse = (kind, charged) => ({
  cast: () => ({ time: 'action', spell: '', ...(charged ? { cost: 1 } : {}) }),
  effects: () => ({ time: 'bonus', effects: [], ...(charged ? { cost: 1 } : {}) }),
  switch: () => ({ time: 'bonus', switch: { on: 'Turn it on', off: 'Turn it off' } }),
})[kind]();

// ---------- the sections ----------
const wanted = new WeakMap();      // draft -> the changes asked for and not yet filled in
const folded = new WeakSet();      // the cards the DM closed
let armedMake = null;              // the make tapped once over work that would be lost

function makes(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Start from a common one'));
  const tap = (id, label, name) => {
    const b = button(armedMake?.id === id && armedMake.entry === e ? 'Tap again' : label, () => {
      if (hasWork(e) && !(armedMake?.id === id && armedMake.entry === e)) armedMake = { id, entry: e };
      else { armedMake = null; applyPreset(e, id); wanted.delete(e); ui.changed(); }
      ui.redraw();
    }, 'sb-small');
    b.dataset.make = id; if (name) b.setAttribute('aria-label', name);
    return b;
  };
  const grid = el('div', 'ib-makes');
  for (const [label, k] of PRESET_ROWS) grid.append(el('span', '', label), ...[1, 2, 3].map((n) => tap(`${k}-${n}`, `+${n}`, `${label} +${n}`)));
  const two = el('div', 'row'); two.append(tap('charged', 'Charged item that casts'), tap('potion', 'Healing potion'));
  s.append(grid, two, el('p', 'note', 'Fills in the form below. Nothing is saved until you press Save.'));
  return s;
}

function baseControl(e, ui) {
  const kind = e.base?.armour !== undefined || (e.category === 'armor' && e.wear === 'armour') ? 'armour' : 'weapon';
  const value = e.base?.[kind], pool = kind === 'armour' ? CONTENT.armour : CONTENT.weapons;
  const how = value === undefined ? '' : Array.isArray(value) ? 'list' : value;
  const opts = [['', 'Nothing'], ['any', kind === 'armour' ? 'Any armor' : 'Any weapon'], ...(kind === 'weapon' ? [['melee', 'Any melee one']] : []), ['list', 'Ticked ones']];
  const out = [ui.select('base', 'Made from', how, opts, (v) => { if (!v) delete e.base; else e.base = { [kind]: v === 'list' ? [] : v }; }, true)];
  if (Array.isArray(value)) {
    const ids = [...new Set([...Object.keys(pool).filter((id) => pool[id].category !== 'shield'), ...value])], ticks = el('div', 'sb-checks');
    for (const id of ids) ticks.append(ui.check(pool[id]?.name ?? id, value.includes(id), (on) => { e.base[kind] = ids.filter((x) => (x === id ? on : e.base[kind].includes(x))); }));
    out.push(ui.group(kind === 'armour' ? 'Which armor' : 'Which weapons', ticks));
  }
  return out;
}

function basics(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'Basics'));
  const kind = kindOfItem(e), row = el('div', 'sb-grid');
  row.append(ui.text('name', 'Name', e.name, (v) => { e.name = v; }, 'Lantern of the Deep'),
    ui.select('category', 'Kind', kind, KINDS, (v) => setKind(e, v), true),
    ui.select('rarity', 'Rarity', e.rarity, RARITIES.map((r) => [r, cap(RARITY_WORDS[r].replace(/,$/, ''))]), (v) => { e.rarity = v; }),
    ui.select('wear', 'Worn or held', e.wear, WEAR.map((w) => [w, WEAR_SAY[w]]), (v) => { e.wear = v; }, true));
  if (['weapon', 'armor', 'shield'].includes(kind) || e.bonus !== undefined) row.append(ui.select('bonus', 'Magic bonus', e.bonus ?? '', [['', 'None'], ['1', '+1'], ['2', '+2'], ['3', '+3']], (v) => { if (v) e.bonus = Number(v); else delete e.bonus; }, true));
  if (['weapon', 'armor'].includes(kind) || e.base !== undefined) row.append(...baseControl(e, ui));
  const a = e.attune, how = a === undefined ? 'no' : a === true ? 'any' : a?.spellcaster === true ? 'spellcaster' : Array.isArray(a?.by) ? 'classes' : 'kept';
  row.append(ui.select('attune', 'Attunement', how, [['no', 'Not needed'], ['any', 'Needed: anyone'], ['spellcaster', 'Needed: spellcasters only'], ['classes', 'Needed: certain classes only']], (v) => {
    if (v === 'no') delete e.attune; else if (v === 'any') e.attune = true; else if (v === 'spellcaster') e.attune = { spellcaster: true }; else if (v === 'classes') e.attune = { by: [] };
  }, true));
  s.append(row);
  if (how === 'classes') {
    const ids = [...new Set([...Object.keys(CONTENT.classes), ...a.by])], ticks = el('div', 'sb-checks');
    for (const c of ids) ticks.append(ui.check(CONTENT.classes[c]?.name ?? cap(c), a.by.includes(c), (on) => { e.attune.by = ids.filter((x) => (x === c ? on : e.attune.by.includes(x))); }));
    s.append(ui.group('Who can attune to it', ticks));
  }
  s.append(ui.text('text', 'Description', e.text, (v) => { e.text = v; }, 'What the players read, in your own words', 'textarea'),
    ui.check('The description says more than the form does: I do that part by hand', e.tier === 'assist', (on) => { e.tier = on ? 'assist' : 'auto'; }));
  return s;
}

// One block with its own Remove, and a place for a sentence about it.
function card(obj, at, title, ui, kids, acts) {
  const d = el('details', 'sb-card'), body = el('div', 'sb-card-body'), err = el('p', 'sb-err'), row = el('div', 'row sb-card-acts');
  d.open = !folded.has(obj); d.ontoggle = () => (d.open ? folded.delete(obj) : folded.add(obj)); d.dataset.step = at;
  err.hidden = true; err.setAttribute('role', 'status'); ui.fields.set(at, { label: title, err, input: null });
  row.append(...acts); body.append(...kids, err, row); d.append(el('summary', '', title), body);
  return d;
}

function scores(e, ui, key, label, names, extra = []) {
  const grants = under(holder(e), 'grants'), at = `grants.${key}`, value = e.grants?.[key] ?? {}, row = el('div', 'ib-scores');
  for (const [k, w] of [...Object.entries(names), ...extra]) {
    row.append(ui.number(`${at}.${k}`, w, value[k], (v) => {
      const o = under(grants, key);
      if (v === null) { const now = o.get(); if (now) { delete now[k]; o.prune(); } } else o.make()[k] = v;
    }));
  }
  return ui.group(label, row);
}

function changes(e, ui) {
  const s = el('section'); s.append(el('h3', '', e.wear === 'carried' ? 'What it changes while carried' : 'What it changes while worn or held'));
  const { ctx } = ui, grants = under(holder(e), 'grants'), asked = wanted.get(e) ?? wanted.set(e, new Set()).get(e);
  const mods = Array.isArray(e.grants?.modifiers) ? e.grants.modifiers : [];
  mods.forEach((m, i) => {
    const at = `grants.modifiers[${i}]`, h = holder(m), fields = ITEM_SHAPES.modifier.fields, row = el('div', 'sb-grid');
    for (const k of ['on', 'op', 'value']) row.append(control(ctx, `${at}.${k}`, h, k, fields[k], 'modifier'));
    s.append(card(m, at, `Change to ${HOOK_WORDS[m.on]?.replace(/^its /, '') ?? 'a roll'}`, ui, [row, ...fieldsOf(ctx, h, 'modifier', at, ['on', 'op', 'value'])],
      [button('Remove', () => { mods.splice(i, 1); if (!mods.length) { delete e.grants.modifiers; grants.prune(); } ui.changed(); ui.redraw(); }, 'sb-remove')]));
  });
  const shown = [...new Set([...Object.keys(e.grants ?? {}), ...asked])].filter((k) => k !== 'modifiers');
  for (const k of shown) {
    const at = `grants.${k}`, value = e.grants?.[k], label = GRANT_NAMES[k];
    let box;
    if (k === 'resist' || k === 'conditionImmune') box = several(ctx, at, label, grants, k, { type: 's[]', enum: k === 'resist' ? DAMAGE_TYPES : CONDITIONS }, at);
    else if (k === 'speeds' && (value === undefined || Array.isArray(value))) box = several(ctx, at, label, grants, k, { type: 's[]', enum: ['climb', 'swim'] }, at);
    else if (k === 'setAbility') box = scores(e, ui, k, label, ABILITY);
    else if (k === 'abilityBonus') box = scores(e, ui, k, label, ABILITY, [['max', 'No higher than']]);
    else if (k === 'senseRange' || k === 'senses') box = scores(e, ui, k, label ?? 'Senses (feet)', SENSES);
    else box = control(ctx, at, grants, k, ITEM_SHAPES.grants.fields[k] ?? { type: '?' }, 'grants');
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
  const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); ui.fields.set('grants', { label: 'What it changes', err, input: null });
  const more = fieldsOf(ctx, grants, 'grants', 'grants', [...ITEM_NO_GRANTS, 'modifiers', ...shown]);
  s.append(add, err, ...more);
  return s;
}

const useTitle = (u, i) => `Use ${i + 1}: ${u.name || (u.switch ? 'turns on and off' : u.spell !== undefined ? (CONTENT.spells[u.spell] ? `casts ${CONTENT.spells[u.spell].name}` : 'casts a spell') : 'does something')}`;
function use(e, u, i, ui) {
  const { ctx } = ui, at = `activate[${i}]`, h = holder(u), kids = [], row = el('div', 'sb-grid');
  const time = () => ui.select(`${at}.time`, 'It takes', u.time, ACTION_TIMES.map((t) => [t, TIMES[t]]), (v) => { u.time = v; });
  const cast = u.spell !== undefined, drawn = ['time', 'cost', 'consumed', 'spell', 'effects', 'switch'];
  if (cast) {
    const spells = spellsFor(ui.pack).map((s) => [s.id, s.name]).sort((a, b) => a[1].localeCompare(b[1]));
    row.append(ui.select(`${at}.spell`, 'Spell it casts', u.spell, [['', 'Choose a spell\u2026'], ...spells], (v) => {
      u.spell = v; const t = CONTENT.spells[v]?.time; if (v) u.time = ACTION_TIMES.includes(t) ? t : 'action';
    }, true));
  } else if (!u.switch) row.append(time());
  if (e.charges !== undefined || u.cost !== undefined) row.append(ui.number(`${at}.cost`, 'Charges it spends', u.cost, (v) => { if (v === null) delete u.cost; else u.cost = v; }, ITEM_SHAPES.activate.fields.cost.range));
  if (u.switch) row.append(time(), control(ctx, `${at}.switch`, h, 'switch', ITEM_SHAPES.activate.fields.switch, 'activate'));
  kids.push(row);
  if (cast) kids.push(el('p', 'note', 'Cast with no spell slot and no components, in the spell\u2019s own casting time.'));
  if (u.effects !== undefined) kids.push(ui.steps({ duration: 'instant' }, u.effects, `${at}.effects`, `Use ${i + 1}`, FORM_STEPS, { to: () => (u.effects ??= []) }));
  if (!u.switch || u.consumed !== undefined) kids.push(ui.check('Used up: the item is gone afterwards', u.consumed === true, (on) => { if (on) u.consumed = true; else delete u.consumed; }));
  // A switch holds its time and its words and nothing more; what else one opened with is still shown.
  if (!u.switch) kids.push(...fieldsOf(ctx, h, 'activate', at, drawn));
  if (cast) kids.push(ui.folding(`${at}.time.fold`, 'The time written on this use', [time()]));
  const acts = [];
  if (i > 0) acts.push(button('Move up', () => { e.activate.splice(i - 1, 2, u, e.activate[i - 1]); ui.changed(); ui.redraw(); }, 'sb-up'));
  acts.push(button('Remove', () => { e.activate.splice(i, 1); if (!e.activate.length) delete e.activate; ui.changed(); ui.redraw(); }, 'sb-remove'));
  return card(u, at, useTitle(u, i), ui, kids, acts);
}

function uses(e, ui) {
  const s = el('section'); s.append(el('h3', '', 'What it can be used for'));
  s.append(ui.check('It has charges', e.charges !== undefined, (on) => { if (on) e.charges = { max: 3, regain: '1d3' }; else delete e.charges; }, true));
  if (e.charges !== undefined) {
    const row = el('div', 'sb-grid'), c = e.charges;
    row.append(ui.number('charges.max', 'How many charges', c.max, (v) => { c.max = v; }, ITEM_SHAPES.charges.fields.max.range),
      ui.dice('charges.regain', 'Back at dawn (dice)', c.regain, (v) => { if (v) c.regain = v; else delete c.regain; }, '1d3, or empty for never'));
    s.append(row);
  }
  (Array.isArray(e.activate) ? e.activate : []).forEach((u, i) => s.append(use(e, u, i, ui)));
  const add = el('select', 'sb-add'); add.setAttribute('aria-label', 'Add a use'); add.dataset.add = 'activate';
  add.append(Object.assign(el('option', '', '+ Add a use\u2026'), { value: '' }), ...USES.map(([v, w]) => Object.assign(el('option', '', w), { value: v })));
  add.onchange = () => { if (!add.value) return; (e.activate ??= []).push(newUse(add.value, e.charges !== undefined)); ui.changed(); ui.redraw(); };
  const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); ui.fields.set('activate', { label: 'What it can be used for', err, input: null });
  s.append(add, err);
  return s;
}

// The fields a DM seldom needs, from the shapes: each has its control, the ones not filled in under "More options".
function rest(e, ui) {
  const s = el('section'), { ctx } = ui;
  if (e.trained === true) { s.append(ui.check('Usable without the usual training', true, (on) => { if (!on) delete e.trained; }, true)); }
  const skip = ['id', 'name', 'source', 'tier', 'checked', 'text', 'category', 'rarity', 'wear', 'attune', 'bonus', 'grants', 'charges', 'activate', ...(ui.fields.has('base') ? ['base'] : []), ...(e.trained === true ? ['trained'] : [])];
  s.append(...fieldsOf(ctx, holder(e), 'items', '', skip));
  return s;
}

export function itemSections(e, ui) {
  return [...(ui.fresh ? [makes(e, ui)] : []), basics(e, ui), changes(e, ui), uses(e, ui), rest(e, ui)];
}

// What homebrew.js is told (`initHomebrew({ item })`).
export const itemForm = Object.freeze({
  kind: 'items', id: 'ib', openerId: 'ib-open', noun: 'item', a: 'an item', Noun: 'Magic item', title: 'Magic item builder',
  blank: blankItem, finish: finishItem, problems: itemProblems, read: readDraft, sections: itemSections,
  shapes: ITEM_SHAPES, plain: PLAIN, words: WORDS,
  saved: savedWords,
});
