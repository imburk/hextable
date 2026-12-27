// The spell builder (docs/specs/homebrew.md, Decision 7, stage B9): a form over the vocabulary for the DM, so a spell is made without typing JSON.
//
// The draft IS the entry (Decision 1's shape); each control changes one field of it. The common steps and fields have controls of their own here; every other one
// (B10) gets its control from the shapes (homebrewcards.js), so a spell made elsewhere can be opened and changed. The form computes no rules: `lintEntry` judges,
// `readEntry` reads, `dryRun` tries it, and Save goes through the same `pack` message as the pack manager. Nothing is kept on the device. Everything is put on the page as text.
//
// One screen builds one kind of entry: the spell builder is this file's own, and the other kinds (the magic item of homebrewitem.js, the monster of
// homebrewmonster.js, the feat of homebrewfeat.js, the map object of homebrewobject.js) are passed to `initHomebrew` as descriptions (`item`, `monster`, `feat`, `object`):
// their words, blank, problems and sections. The pack, the drafts, the
// reading, the step cards and Save are the same code for all.
//
// The second screen, "Paste from an AI" (Decision 8, stage B11): the DM copies instructions (aibrief.js) into an AI of their own, pastes back what it made, reads the
// game's reading of it and approves that: the approval is for one hash, and a changed entry has none. No model is called and nothing is sent but the approved pack.
//
//   const HB = initHomebrew({ transport: () => T, isDM, packs: PK, item: itemForm, monster: monsterForm, feat: featForm, object: objectForm });   HB.sync() when the packs changed; HB.clear() when the table is left
import { HOMEBREW_LIMITS, HOMEBREW_RANGES, lintEntry, workOf } from './shared/content/schema.js';
import { ENUMS, schemaOf } from './shared/content/shapes.js';
import { loadPack } from './shared/content/registry.js';
import { canonical, hashOf } from './shared/content/packs.js';
import { readEntry } from './shared/content/reader.js';
import { CONTENT } from './shared/content/index.js';
import { readingNode, refusalNode, tierChip } from './packmanager.js';
import { aiBrief, readPaste } from './aibrief.js';
import { DRYRUN_LIMITS, dryRun } from './shared/content/dryrun.js';
import { OWN_FIELDS, SHAPES, STEP_WORDS, control, fieldsOf, holder, newStep, stepKindOf, under } from './homebrewcards.js';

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
}[kind]?.() ?? newStep(kind));
// The card a step gets; null for one the form has no card for (a push, a modifier, an attack with a weapon).
export const kindOf = (step) => (Object.hasOwn(step, 'attack') && step.kind !== 'spell' ? null : FORM_STEPS.find((k) => Object.hasOwn(step, k)) ?? null);
export const slugOf = (name, most) => String(name).normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, most).replace(/^-+|-+$/g, '');

const hasManual = (steps) => steps.some((s) => plain(s) && ('manual' in s || Object.values(s).some((v) => Array.isArray(v) && hasManual(v))));
// The tier is worked out, never asked: all by hand is `manual`; anything handed to the DM (a step by hand, or what the reader says the engine does not do) is `assist`.
export function tierOf(entry) {
  if (entry.effects.length && entry.effects.every((s) => 'manual' in s)) return 'manual';
  return hasManual(entry.effects) || readSafely({ ...entry, tier: 'auto' }).doesNot.length ? 'assist' : 'auto';
}
// The reading of a draft; one so half made that the reader cannot take it reads as that.
function readSafely(entry) {
  try { return readEntry('spell', entry); } catch { return { title: String(entry.name || 'A spell'), lines: ['It cannot be read until what is listed below is filled in.'], doesNot: [], refused: false, problems: [] }; }
}
// The draft as it would be saved in the pack `pack`: its id (kept once it has one), its source and its tier. `base` is the spell as it was opened: an author who
// called one the engine plays `assist` (the description says more than the steps) is believed.
export function finish(draft, pack, id = null, base = null, { tier = tierOf, noun = 'spell' } = {}) {
  if (base && same(draft, base)) return structuredClone(base);      // saved unchanged is unchanged
  const e = structuredClone(draft);
  e.id = id ?? `hb-${pack}-${slugOf(e.name, 36) || noun}`; e.source = `homebrew:${pack}`; e.checked = false;
  e.tier = tier(e);
  if (base?.tier === 'assist' && e.tier === tier(base)) e.tier = 'assist';
  return e;
}
// The linter's sentence without its address.
const unaddressed = (line) => String(line).replace(/^\w+\/[^:]*: /, '');
// The id a pasted spell named `name` gets among the pack's `spells`. A spell of that name is the one replaced, whatever its id (one renamed in the builder keeps the id it
// had). With none, the id is the name's, numbered when a spell of another name holds it (two long names may be cut to one): no spell is replaced by another's name.
const nameKey = (name) => String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
export function pastedId(name, pack, spells = []) {
  const id = (tail) => `hb-${pack}-${slugOf(name, 36 - tail.length) || 'spell'}${tail}`;
  const named = spells.filter((s) => nameKey(s.name) === nameKey(name));
  if (named.length) return (named.find((s) => s.id === id('')) ?? named[0]).id;
  let free = id('');
  for (let n = 2; spells.some((s) => s.id === free); n++) free = id(`-${n}`);
  return free;
}
// A pasted spell as it would be saved in the pack `pack`, which holds `spells`. Its address (id, source, checked) is set here, since the DM chooses the pack and not the model; a claim of
// `auto` that the reading does not bear out is lowered, as the builder does. The rest is the model's, judged as it is. `hash` is of what was pasted: the approval is for it.
export function judgePaste(pasted, pack, spells = []) {
  const name = typeof pasted.name === 'string' ? pasted.name : '';
  const entry = { ...pasted, id: pastedId(name, pack, spells), source: `homebrew:${pack}`, checked: false };
  const problems = lintEntry('spells', entry, { pack }).map(unaddressed);
  if (problems.length) return { entry, problems };
  if (entry.tier === 'auto') entry.tier = tierOf(entry);
  return { entry, problems, read: readEntry('spell', entry), hash: hashOf(pasted) };
}
// The pack document with the entry in it: a new pack, or the next version of the one given.
export function packWith(doc, entry, head, kind = 'spells') {
  const d = doc ? structuredClone(doc) : { format: 'hextable-pack', v: 1, pack: { ...head, version: 1, license: 'Private, for this table', attribution: `Made by the DM in the ${{ spells: 'spell', items: 'item', monsters: 'monster', feats: 'feat', objects: 'map object' }[kind]} builder` } };
  if (doc) d.pack.version = (d.pack.version ?? 1) + 1;
  d[kind] ??= [];
  const i = d[kind].findIndex((s) => s.id === entry.id);
  if (i < 0) d[kind].push(entry); else d[kind][i] = entry;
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
    const say = unaddressed(line);
    let m;
    if (/^effects must be a non-empty list/.test(say)) return { at: empty.shift() ?? 'effects', say: entry.zone === undefined ? 'needs at least one effect: add one here' : 'needs at least one effect: add what the area does here (its save or its damage)' };
    if (/^`zone\.on` with casterTurn/.test(say)) return { at: 'zone.on', say: 'has the caster\u2019s turns ticked: tick no other time, set "At most" to "Not set", and use an area that stays where it was laid' };
    if (/^`zone\.on` lists/.test(say)) return { at: 'zone.on', say: 'needs at least one time ticked' };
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
export function problemsOf(entry, pack, { kind = 'spells', place = placeProblems, ctx = {} } = {}) {
  const probe = structuredClone(entry), out = [], seen = new Set();
  for (let round = 0; round < 5; round++) {
    let mended = false;
    for (const p of place(probe, lintEntry(kind, probe, { ...ctx, pack }))) {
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

// ---------- Try it, a cast at a time ----------
// `dryRun` runs all its casts at once, seconds of a phone's time for a heavy spell. Here it is asked for one seed at a time, the page let breathe between, and the
// casts are added up to what one call would have said (the test holds the two equal), under the same ceilings. `dry(options)` is one call; null once `stale()`.
export async function trySpell(entry, dry, { stale = () => false, pause = () => new Promise((r) => setTimeout(r)), every = 30 } = {}) {
  const first = dry({ seed: 1, runs: 1 });
  if (!first.ok || !first.ran) return first;
  const L = DRYRUN_LIMITS, each = 5 + Math.max(1, workOf('spells', entry).work, first.events.length), want = Math.max(1, Math.min(L.runs, Math.floor(L.work / each)));
  const casts = [first.repeated];
  for (let i = 1, since = Date.now(); i < want; i++) {
    if (Date.now() - since >= every) { await pause(); if (stale()) return null; since = Date.now(); }
    casts.push(dry({ seed: 1 + i, runs: 1 }).repeated ?? { refusedCasts: 1 });
  }
  const ran = casts.filter((c) => !c.refusedCasts), total = (k) => ran.reduce((n, c) => n + c[k], 0), mean = (k) => (ran.length ? Math.round((10 * total(k)) / ran.length) / 10 : 0);
  const rate = (a, b) => (total(b) ? Math.round((1000 * total(a)) / total(b)) / 10 : null);
  const rp = {
    ...(first.repeated.after ? { after: first.repeated.after } : {}),
    requested: L.runs, runs: casts.length, stopped: want < L.runs ? `stopped after ${want} cast${want === 1 ? '' : 's'}: the work ceiling (${L.work}) for a spell this heavy` : null, firstSeed: 1, lastSeed: casts.length,
    avgDamage: mean('avgDamage'), avgFriendDamage: mean('avgFriendDamage'), minDamage: ran.length ? Math.min(...ran.map((c) => c.minDamage)) : 0, maxDamage: ran.length ? Math.max(...ran.map((c) => c.maxDamage)) : 0, avgHealing: mean('avgHealing'),
    saves: total('saves'), savesMade: total('savesMade'), saveRate: rate('savesMade', 'saves'), attacks: total('attacks'), hits: total('hits'), hitRate: rate('hits', 'attacks'),
    castsHandedToDM: total('castsHandedToDM'), refusedCasts: casts.length - ran.length,
  };
  const facts = [
    (rp.avgDamage || rp.maxDamage) && `average damage ${rp.avgDamage} per cast (${rp.minDamage} to ${rp.maxDamage})`, rp.avgFriendDamage && `${rp.avgFriendDamage} of that falls on the friends standing in it`,
    rp.avgHealing && `average healing ${rp.avgHealing} per cast`, rp.saves && `saves held ${rp.savesMade} of ${rp.saves} (${rp.saveRate}%)`, rp.attacks && `attacks hit ${rp.hits} of ${rp.attacks} (${rp.hitRate}%)`,
    rp.castsHandedToDM && `something was handed to the DM in ${rp.castsHandedToDM} of them`, rp.refusedCasts && `the engine refused ${rp.refusedCasts} of them`,
  ].filter(Boolean);
  const line = `Over ${rp.runs} cast${rp.runs === 1 ? '' : 's'} (seeds 1 to ${rp.lastSeed})${rp.after ? `, ${rp.after}` : ''}: ${facts.join('; ') || 'there was no damage, healing, save or attack to count'}.${rp.stopped ? ` The repeats ${rp.stopped}.` : ''}`;
  const lines = rp.runs > 1 || rp.stopped ? [...first.summary.lines, line] : first.summary.lines;
  return { ...first, repeated: rp, summary: { ...first.summary, lines, text: lines.join('\n') } };
}

// ---------- the page ----------
// While the form is open the keys are its own: the menu and the game under it hear none (Escape would close the menu instead, a letter would act in the game).
// Listened for as the module loads, as spellcard.js does, so that it comes before the menu's own listener (drawer.js), which also takes the capture phase.
let escape = null;                           // closes the open form; null while there is none
if (typeof window !== 'undefined') window.addEventListener('keydown', (ev) => { if (!escape) return; ev.stopImmediatePropagation(); if (ev.key === 'Escape') { ev.preventDefault(); escape(); } }, true);
export function initHomebrew({ transport, isDM, packs, item, monster, feat, object }) {
  const store = packs.store, opener = document.getElementById('hb-open');
  let packSel = null, newName = 'My homebrew';       // the pack the DM saves in, the same for every screen
  // The choices of pack to save in: the table's, and a new one while there is room.
  const packChoices = () => [...store.list().map((p) => [p.id, p.name]), ...(store.list().length >= HOMEBREW_LIMITS.packs ? [] : [['new', 'A new pack']])];
  // The pack with the entry in it, checked as the table checks it and sent: null once it is kept, or why it was not.
  async function send(next, fresh, noun = 'spell') {
    const r = loadPack(next), tr = transport();
    if (!r.ok) return { error: `The pack would be refused with this ${noun} in it, so nothing was saved.`, problems: r.problems };
    if (!tr?.packOp) return { error: 'This game has nowhere to keep packs.' };
    try { await tr.packOp({ t: 'pack', op: fresh ? 'add' : 'update', pack: JSON.stringify(next) }); return null; }
    catch (err) { return plain(err) && err.error ? err : { error: String(err?.message ?? err) }; }
  }
  const casters = () => [...new Set(Object.values(CONTENT.spells).flatMap((x) => x.classes))].sort();
  // What the spell builder's screen is told of its kind; homebrewitem.js tells the same of a magic item, and draws its own sections.
  const SPELL = {
    kind: 'spells', reads: 'spell', id: 'sb', opener, noun: 'spell', a: 'a spell', Noun: 'Spell', title: 'Spell builder', blank: blankSpell,
    finish: (draft, pack, id, base) => finish(draft, pack, id, base), problems: (entry, pack) => problemsOf(entry, pack), read: readSafely,
    saved: (name, pack) => `Saved \u201c${name}\u201d in \u201c${pack}\u201d. To cast it once as a test, open Manage packs and press Try it. To give it to a hero, select the hero. Then open DM tools, Creatures, Characters, Edit sheet, Spells.`,
  };

  // ----- one screen: the drafts, the form, the dock and Save of one kind of entry -----
  function screen(what) {
  const { kind, noun } = what, entriesOf = (doc) => doc?.[kind] ?? [];
  const drafts = new Map();                  // 'new' or '<pack>/<entry id>' -> { entry, base }: what is being made, kept while the table is open
  let key = 'new', showAll = false, busy = false, message = null, armed = false;
  let root = null, form, dock, banner, reading, general, saveBtn, note;
  let fields = new Map();                    // path -> { label, err, input }
  const folded = new WeakSet();              // the step cards the DM closed

  const origin = () => (key === 'new' ? null : { pack: key.slice(0, key.indexOf('/')), id: key.slice(key.indexOf('/') + 1) });
  const stored = (o) => entriesOf(store.docOf(o.pack)).find((s) => s.id === o.id) ?? null;
  const dirty = (d) => !same(d.entry, d.base);
  function draft() {
    const o = origin(), have = drafts.get(key), src = o ? stored(o) : null;
    // One that nobody changed follows its pack, when that has changed; one with changes is kept.
    if (have && (!src || dirty(have) || same(have.base, src))) return have;
    const base = src ? structuredClone(src) : what.blank(), d = { entry: structuredClone(base), base };
    drafts.set(key, d);
    return d;
  }
  const target = () => origin()?.pack ?? (packSel === 'new' || !store.list().some((p) => p.id === packSel) ? 'new' : packSel);
  const packId = () => (target() === 'new' ? slugOf(newName, 20) || 'pack' : target());

  // What is wrong with the new pack's name, or with there being one more pack; null for a pack the table has.
  function packProblem() {
    if (target() !== 'new') return null;
    if (!newName.trim()) return { at: 'pack.name', say: 'is empty: give the pack a name' };
    const taken = packTaken(packId(), store.list(), store.info().dropped);
    if (taken) return { at: 'pack.name', say: taken };
    return store.list().length >= HOMEBREW_LIMITS.packs ? { at: '', say: `There are already ${HOMEBREW_LIMITS.packs} packs, the most there can be. Choose one of them.` } : null;
  }

  // ----- the state of the draft: the entry as it would be saved, what is wrong with it, and its reading -----
  function judge() {
    const o = origin(), pack = packId(), d = draft(), entry = what.finish(d.entry, pack, o?.id ?? null, o ? d.base : null);
    const problems = what.problems(entry, pack, target() === 'new' ? null : store.docOf(pack)), src = o ? stored(o) : null;
    if (isBehind(d, src)) problems.push({ at: '', behind: src, say: `This ${noun} was changed in its pack after you began. Saving yours would undo that change: choose which to keep.` });
    if (!o && target() !== 'new' && entry.name.trim() && stored({ pack, id: entry.id })) problems.push({ at: 'name', say: `is taken: this pack already has ${what.a} of that name` });
    const wrong = packProblem();
    if (wrong) problems.push(wrong);
    // The linter judges the entry alone; a table loads the whole pack. So a form with nothing wrong is asked once more as the pack it would be saved in, and Save is
    // never refused after a clean form.
    if (!problems.length) {
      const loaded = loadPack(packWith(target() === 'new' ? null : store.docOf(pack), entry, { id: pack, name: newName.trim() }, kind));
      if (!loaded.ok) problems.push(...loaded.problems.slice(0, 6).map((l) => ({ at: '', say: unaddressed(l) })));
    }
    return { entry, problems, read: what.read(entry) };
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
    saveBtn.classList.toggle('wait', busy || n > 0); saveBtn.textContent = busy ? 'Saving\u2026' : origin() ? 'Save changes' : `Save ${noun}`;
    return j;
  }
  const changed = () => { message = null; armed = false; note.replaceChildren(); update(); if (!what.sections) showTry(draft()); };

  // ----- controls -----
  // One labelled control: the input, and under it the place its problems are written.
  function field(at, label, input) {
    const box = el('div', 'sb-field'), l = el('label', '', label), err = el('p', 'sb-err');
    input.id = `${what.id}-${at.replace(/[^\w]+/g, '-')}`; input.dataset.at = at; l.htmlFor = input.id; err.id = `${input.id}-err`; err.hidden = true; err.setAttribute('role', 'status'); input.setAttribute('aria-describedby', err.id);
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
    s.append(row, ...aimRest(e));
    return s;
  }
  // The steps of one list: a card each, and the menu that adds one. `drop` says what becomes of a list that lost its last card.
  function steps(e, xs, at, label, kinds, add) {
    const box = el('div', 'sb-steps'); box.dataset.list = at;
    for (const [i, step] of (xs ?? []).entries()) box.append(card(e, xs, step, i, `${at}[${i}]`, add.drop));
    const s = el('select', 'sb-add'); s.setAttribute('aria-label', `Add an effect: ${label}`); s.dataset.add = at;
    const option = (k) => Object.assign(el('option', '', MENU[k] ?? STEP_WORDS[k]), { value: k }), more = el('optgroup'); more.label = 'More effects';
    more.append(...Object.keys(STEP_WORDS).filter((k) => !FORM_STEPS.includes(k)).map(option));
    s.append(Object.assign(el('option', '', '+ Add an effect\u2026'), { value: '' }), ...kinds.map(option), more);
    s.onchange = () => { if (!s.value) return; add.to().push((what.blankStep ?? blankStep)(s.value)); message = null; draw(); const c = form.querySelector(`[data-list="${at}"]`)?.querySelectorAll(':scope > .sb-card'); c?.[c.length - 1]?.scrollIntoView({ block: 'nearest' }); };
    const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); fields.set(at, { label, err, input: null });
    box.append(s, err);
    return box;
  }
  function card(e, xs, step, i, at, drop) {
    // A creature's own attack is a weapon attack with its bonus, and its save has a DC: it gets the attack and save cards with those on them.
    const own = !!what.creature, kind = own && step.kind === 'weapon' && Object.hasOwn(step, 'attack') ? 'attack' : kindOf(step), extra = kind ? null : stepKindOf(step), title = kind ? CARD[kind] : extra ? STEP_WORDS[extra] : `Not an effect the game knows: ${Object.keys(step)[0]}`;
    const d = el('details', 'sb-card'), sum = el('summary', '', title), body = el('div', 'sb-card-body');
    d.open = !folded.has(step); d.ontoggle = () => (d.open ? folded.delete(step) : folded.add(step)); d.dataset.step = at;
    const row = el('div', 'sb-grid'), name = (k) => `${at}.${k}`;
    if (kind === 'damage') row.append(dice(name('damage'), 'Damage', step.damage, (v) => { step.damage = v; }, '8d6'), select(name('type'), 'Type', step.type, list(ENUMS['step.damage.type'], { chosen: 'Chosen when cast' }), (v) => { step.type = v; }));
    if (kind === 'heal') {
      if (!plain(step.heal)) { row.append(dice(name('heal'), 'Healing', step.heal, (v) => { step.heal = v; }, '2d8')); if (!own || step.addMod !== undefined) body.append(check("Add the caster's spellcasting modifier", step.addMod, (on) => { if (on) step.addMod = true; else delete step.addMod; })); }
    }
    if (kind === 'manual') body.append(text(name('manual'), 'What the DM does', step.manual, (v) => { step.manual = v; }, 'The wind blows out every candle in the area.', 'textarea'));
    if (kind === 'condition') {
      const how = endsOf(step.ends), opts = [['none', own || e.duration === 'instant' ? 'When the DM removes it' : 'When the spell ends'], ...Object.entries(what.endsWords ?? ENDS_WORDS)];
      if (how === 'kept') opts.push(['kept', 'As it is in the pack']);
      row.append(select(name('condition'), 'Condition', step.condition, list(ENUMS['step.condition.condition']), (v) => { step.condition = v; }),
        select(name('ends'), 'It ends', how, opts, (v) => { if (v === 'none') delete step.ends; else if (v === 'save') step.ends = { on: 'save', save: 'con', at: 'turnEnd' }; else if (ENDS[v]) step.ends = { ...ENDS[v] }; }, true));
      if (how === 'save') row.append(select(name('ends.save'), 'The save that ends it', step.ends.save, list(ENUMS['step.save.save'], ABILITY), (v) => { step.ends.save = v; }));
    }
    if (kind === 'save') {
      row.append(select(name('save'), 'The target rolls', step.save, list(ENUMS['step.save.save'], ABILITY), (v) => { step.save = v; }));
      if (own) row.append(number(name('dc'), 'Save DC', step.dc, (v) => { if (v === null) delete step.dc; else step.dc = v; }));
      body.append(row, check('Half damage on a success', step.half, (on) => { if (on) step.half = true; else delete step.half; }, true));
    }
    if (kind === 'attack') row.append(select(name('attack'), 'Kind of attack', step.attack, own ? [['melee', 'Melee attack'], ['ranged', 'Ranged attack']] : [['ranged', 'Ranged spell attack'], ['melee', 'Melee spell attack']], (v) => { step.attack = v; }));
    if (kind === 'attack' && own) row.append(number(name('bonus'), 'Attack bonus (to hit)', step.bonus, (v) => { if (v === null) delete step.bonus; else step.bonus = v; }));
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
    // Everything else the step may hold (a zone's steps and a push among them): from the shapes.
    if (kind || extra) {
      const drain = kind === 'heal' && plain(step.heal), ctx = ctxOf(e), ownKeys = own ? { attack: ['bonus'], save: ['dc'], heal: ['addMod'] }[kind] ?? [] : [];
      body.append(...fieldsOf(ctx, holder(step), `step.${kind ?? extra}`, at, kind ? [...SHOWN[kind], ...ownKeys].filter((k) => !drain || !['heal', 'addMod'].includes(k)) : []));
      // The select above offers the usual endings; every other field of an ending is here.
      if (kind === 'condition') body.append(folding(`${at}.ends.detail`, 'The ending, in detail', fieldsOf(ctx, under(holder(step), 'ends'), 'ends', `${at}.ends`)));
    }
    const acts = el('div', 'row sb-card-acts');
    if (i > 0) acts.append(button('Move up', () => { xs.splice(i - 1, 2, step, xs[i - 1]); changed(); draw(); }, 'sb-up'));
    acts.append(button('Remove', () => { xs.splice(i, 1); if (!xs.length) drop?.(); changed(); draw(); }, 'sb-remove'));
    const err = el('p', 'sb-err'); err.hidden = true; err.setAttribute('role', 'status'); fields.set(at, { label: title, err, input: null });
    body.append(err, acts); d.append(sum, body);
    return d;
  }
  // What the controls from the shapes need of the builder (homebrewcards.js).
  const opened = new Set();
  const ctxOf = (e) => ({
    fields, opened, changed, prefix: what.id, shapes: what.shapes, plain: what.plain, words: what.words,
    redraw: () => { message = null; armed = false; draw(); },
    steps: (h, k, at, label) => steps(e, h.get()?.[k], at, label, FORM_STEPS, { to: () => (h.make()[k] ??= []), drop: () => { const o = h.get(); if (o) delete o[k]; h.prune?.(); } }),
  });
  function folding(name, label, kids) {
    const d = el('details', 'sb-more'); d.open = opened.has(name); d.ontoggle = () => (d.open ? opened.add(name) : opened.delete(name));
    d.append(el('summary', '', label), ...kids);
    return d;
  }
  // The target's other fields, and the fields of what it names.
  function aimRest(e) {
    const ctx = ctxOf(e), top = holder(e.target), out = [];
    if (e.target.creature) out.push(...fieldsOf(ctx, under(top, 'creature', true), 'creature', 'target.creature', ['count']));
    if (e.target.area) out.push(...fieldsOf(ctx, under(top, 'area', true), 'area', 'target.area', ['shape', 'size']));
    const more = el('div'); more.append(...fieldsOf(ctx, top, 'target', 'target', ['self', 'creature', 'area']));
    return [...out, more];
  }
  // The spell's other fields: areas that last, terrain, choices, a reaction and the rest. Drawn last, so that no field is given two controls.
  // A spell that has a zone, or an area that could, shows it at once; the rest are under "More options".
  function rest(e) {
    const s = el('section'), ctx = ctxOf(e); s.append(el('h3', '', 'Areas that last, choices and more'));
    if (e.zone !== undefined || e.target.area) s.append(control(ctx, 'zone', holder(e), 'zone', SHAPES.spells.fields.zone, 'spells'));
    s.append(...fieldsOf(ctx, holder(e), 'spells', '', [...SPELL_SHOWN, ...OWN_FIELDS]));
    return s;
  }
  // ----- Try it: the draft cast in a throw-away game (dryrun.js) -----
  const tries = new WeakMap();               // draft -> { slot, level, of: the entry tried, result }
  function trial(d) {
    const s = el('section'), e = d.entry, have = tries.get(d) ?? { slot: null, level: 1 }, row = el('div', 'sb-grid'), out = el('div', 'sb-try-out');
    tries.set(d, have); out.id = 'sb-try-out'; out.setAttribute('role', 'status');
    s.append(el('h3', '', 'Try it'), el('p', 'note', 'One cast in a game of its own, then the average of 200. Nothing at your table changes.'));
    const pick = (label, id, options, value, set) => {
      const box = el('div', 'sb-field'), l = el('label', '', label), sel = el('select'); sel.id = id; l.htmlFor = id;
      for (const [v, w] of options) { const o = el('option', '', w); o.value = v; sel.append(o); }
      sel.value = String(value); sel.onchange = () => { set(Number(sel.value)); have.result = null; have.run = null; have.busy = false; draw(); };
      box.append(l, sel); return box;
    };
    if (e.level) row.append(pick('With a slot of level', 'sb-try-slot', Array.from({ length: 10 - e.level }, (_, i) => [String(e.level + i), `Level ${e.level + i}`]), Math.max(e.level, have.slot ?? e.level), (v) => { have.slot = v; }));
    else row.append(pick('Caster level', 'sb-try-level', [1, 5, 11, 17].map((n) => [String(n), `Level ${n}`]), have.level, (v) => { have.level = v; }));
    const go = button(have.busy ? 'Trying it\u2026' : 'Try it', () => tryIt(d), 'sb-try'); go.id = 'sb-try';
    s.append(row, go, out);
    showTry(d, out);
    return s;
  }
  // The result of the last try, said to be old once the spell has changed.
  function showTry(d, out = form.querySelector('#sb-try-out')) {
    const have = tries.get(d), r = have?.result;
    if (!out || !r) return;
    if (r.problems) { out.replaceChildren(el('p', 'pm-line bad', 'It cannot be tried yet.'), ...r.problems.map((x) => el('p', 'pm-line bad', x))); return; }
    const kids = [], rp = r.repeated, one = el('ul');
    if (!same(have.of, d.entry)) kids.push(el('p', 'pm-line sb-stale', 'The spell has changed since this try. Try it again.'));
    for (const line of rp && (rp.runs > 1 || rp.stopped) ? r.summary.lines.slice(0, -1) : r.summary.lines) one.append(el('li', '', line));
    if (!r.summary.lines.length) one.append(el('li', '', r.summary.text));
    kids.push(el('h4', '', 'One cast'), one);
    if (rp) kids.push(el('h4', '', `Average of ${rp.runs} casts`), el('p', 'sb-average', r.summary.lines.at(-1)));
    out.replaceChildren(...kids);
  }
  function tryIt(d) {
    const have = tries.get(d);
    if (have.busy) return;
    const run = (have.run = {}), of = structuredClone(d.entry);
    have.busy = true; draw();
    setTimeout(async () => {                 // let the words show first
      // A run is let go once the spell, the slot or the draft it was for is no longer the one on the screen.
      const stale = () => have.run !== run || drafts.get(key) !== d || !same(of, d.entry);
      let result = null;
      try {
        const j = judge(), pack = packId(), doc = target() === 'new' ? null : store.docOf(pack), wrong = j.problems.filter((p) => !p.behind && p.at !== 'name' && !String(p.at).startsWith('pack'));
        if (wrong.length) result = { problems: wrong.map((p) => (p.at ? `${fields.get(p.at)?.label ?? p.at} ${p.say}` : p.say)) };
        else {
          const made = packWith(doc, j.entry, { id: pack, name: newName.trim() || 'My homebrew' });
          const how = { pack: made, level: have.level, ...(j.entry.level && have.slot > j.entry.level ? { slot: have.slot } : {}) };
          const r = await trySpell(j.entry, (o) => store.outside(() => dryRun('spell', j.entry, { ...how, ...o })), { stale });
          if (r) result = r.ok ? r : { problems: r.problems };
        }
      } catch (err) { result = { problems: [String(err?.message ?? err).slice(0, 200)] }; }
      if (have.run !== run) return;          // another slot was picked
      have.busy = false;
      if (result) { have.result = result; have.of = of; }
      // Only the button and the result are redrawn: the DM may be elsewhere in the form by now.
      const go = form.querySelector('#sb-try'); if (go && drafts.get(key) === d) go.textContent = 'Try it';
      if (drafts.get(key) !== d) return;
      if (!result) form.querySelector('#sb-try-out')?.replaceChildren(el('p', 'pm-line sb-stale', 'The spell changed while it was being tried. Try it again.'));
      else { showTry(d); form.querySelector('#sb-try-out')?.scrollIntoView({ block: 'nearest' }); }
    }, 30);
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
    s.append(row.childElementCount ? row : el('p', 'note', 'Damage and healing have their boxes here once an effect has them.'));
    const up = under(holder(e), 'higher'), ctx = ctxOf(e);
    s.append(...fieldsOf(ctx, under(up, 'slot'), 'slot', 'higher.slot'), ...fieldsOf(ctx, up, 'higher', 'higher', fields.has('higher.level.5') ? ['slot', 'level'] : ['slot']));
    return s;
  }
  function which() {
    const s = el('section'), row = el('div', 'sb-grid');
    const opts = [['new', `A new ${noun}${drafts.has('new') && dirty(drafts.get('new')) ? ' (not saved)' : ''}`]];
    for (const p of store.list()) for (const x of entriesOf(p.doc)) { const k = `${p.id}/${x.id}`, d = drafts.get(k); opts.push([k, `${x.name} \u00b7 ${p.name}${d && dirty(d) ? ' (not saved)' : ''}`]); }
    if (!opts.some(([k]) => k === key)) opts.push([key, draft().entry.name]);      // just saved: the table's new data is on its way
    row.append(select('which', what.Noun, key, opts, (v) => { key = v; showAll = false; }, true));
    s.append(row);
    return s;
  }
  function where() {
    const s = el('section'), o = origin(), row = el('div', 'sb-grid'); s.append(el('h3', '', 'Pack'));
    if (o) { s.append(el('p', 'note', `Saved in \u201c${store.list().find((p) => p.id === o.pack)?.name ?? o.pack}\u201d. Saving makes the pack\u2019s next version; characters who have the ${noun} get the change.`)); return s; }
    row.append(select('pack', 'Save it in', target(), packChoices(), (v) => { packSel = v; }, true));
    if (target() === 'new') row.append(text('pack.name', 'Name of the new pack', newName, (v) => { newName = v; }, 'My homebrew'));
    s.append(row);
    return s;
  }
  function spellSections(e) {
    const fx = el('section'); fx.append(el('h3', '', 'Effects'), el('p', 'note', 'What happens, in order. Whatever the list cannot say, add as something the DM does by hand.'),
      steps(e, e.effects, 'effects', 'The spell', FORM_STEPS, { to: () => e.effects }));
    return [basics(e), aim(e), fx, higher(e), rest(e), trial(draft())];
  }
  // What another kind's sections are drawn with (homebrewitem.js, homebrewmonster.js): the same controls and step cards.
  const ui = (e) => ({
    text, dice, number, select, check, group, steps, folding, changed, ctx: ctxOf(e), fields, pack: packId(), fresh: !origin(), base: draft().base,
    redraw: () => { message = null; armed = false; draw(); },
  });
  function draw() {
    if (!root || root.hidden) return;
    const at = document.activeElement?.dataset?.at, top = form.scrollTop, e = draft().entry;
    fields = new Map();
    const kids = [which(), ...(what.sections ? what.sections(e, ui(e)) : spellSections(e)), where()];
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
    const pack = packId(), fresh = target() === 'new', doc = fresh ? null : store.docOf(pack), mine = key, d = draft(), sent = structuredClone(d.entry);
    if (!fresh && !doc) { message = { error: 'The pack is still loading. Try again in a moment.' }; return draw(); }
    const next = packWith(doc, j.entry, { id: pack, name: newName.trim() }, kind);
    busy = true; message = null; draw();
    const why = await send(next, fresh, noun);
    if (why) message = why;
    else {
      drafts.delete(mine);
      const now = `${pack}/${j.entry.id}`; drafts.set(now, { entry: same(d.entry, sent) ? structuredClone(j.entry) : d.entry, base: structuredClone(j.entry) });      // what was typed while it was on its way is kept, as not saved
      if (key === mine) key = now;
      packSel = pack; showAll = false;
      message = { ok: what.saved(j.entry.name, next.pack.name, j.entry) };
    }
    busy = false; draw();
  }

  // ----- the screen -----
  let again = null;
  function shell() {
    if (root) return;
    root = el('div', `pm sb ${what.id}`); root.id = what.id; root.hidden = true;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', what.title);
    const head = el('header', 'pm-head'); again = button('Start again', () => { if (!armed && dirty(draft())) { armed = true; return draw(); } armed = false; drafts.delete(key); showAll = false; message = null; draw(); }, 'sb-again');
    head.append(el('h2', '', what.title), again, button('Close', hide, 'pm-close'));
    form = el('div', 'pm-body sb-form'); dock = el('aside', 'sb-dock'); reading = el('div', 'sb-reading'); reading.id = `${what.id}-reading`;
    banner = button('', () => { const on = dock.classList.toggle('open'); banner.setAttribute('aria-expanded', String(on)); }, ''); banner.id = `${what.id}-banner`; banner.setAttribute('aria-expanded', 'false'); banner.setAttribute('aria-controls', reading.id);
    general = el('div', 'sb-general'); note = el('div', 'sb-note');
    saveBtn = button(`Save ${noun}`, save, 'sb-save'); saveBtn.id = `${what.id}-save`;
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
  function hide() { if (!root || root.hidden) return; root.hidden = true; escape = null; what.opener?.focus({ preventScroll: true }); }
  if (what.opener) what.opener.onclick = show;
  return { show, draw, target, packId, packProblem, stored, clear() { drafts.clear(); key = 'new'; message = null; showAll = false; hide(); } };
  }
  const spells = screen(SPELL);
  // Not spread into a new object: that would read the monster's shapes, which it makes when first asked.
  const others = [item, monster, feat, object].filter(Boolean).map((k) => screen(Object.create(k, { opener: { value: document.getElementById(k.openerId) } })));
  const { target, packId, packProblem, stored } = spells;      // the paste screen saves a spell where the spell builder would

  // ----- paste from an AI (Decision 8, stage B11) -----
  // The screen's boxes stay in the page while the table is open, so nothing typed is lost; `aiUpdate` redraws only what follows from them.
  let ai = null, approved = null, aiMessage = null, aiBusy = false, pasted = '';
  const aiOpener = document.getElementById('ai-open');
  // The spells of the pack the paste would go into; none for a new pack, or one whose data is not here yet.
  const spellsOf = (pack) => (target() === 'new' ? [] : store.docOf(pack)?.spells ?? []);
  async function copyBrief() {
    const t = aiBrief({ schema: schemaOf('spell'), request: ai.request.value, pack: packId(), classes: casters() });
    ai.byHand.parentElement.hidden = true;
    try {
      await navigator.clipboard.writeText(t);
      ai.copied.textContent = 'Copied. Paste it into your AI, then paste its answer below.';
    } catch {
      // No clipboard here (a table served without https): the text is shown, selected, to be copied by hand.
      ai.byHand.value = t; ai.byHand.parentElement.hidden = false; ai.byHand.focus(); ai.byHand.select(); ai.byHand.scrollTop = 0;
      ai.copied.textContent = 'This browser would not copy it. Copy all of the text below by hand.';
    }
  }
  function aiUpdate() {
    if (!ai || ai.root.hidden) return;
    ai.pack.replaceChildren(...packChoices().map(([v, w]) => Object.assign(el('option', '', w), { value: v })));
    ai.pack.value = target(); ai.name.parentElement.hidden = target() !== 'new';
    const wrong = packProblem();
    ai.packErr.textContent = wrong ? (wrong.at ? `Name of the new pack ${wrong.say}` : wrong.say) : ''; ai.packErr.hidden = !wrong;
    const r = readPaste(ai.paste.value), pack = packId(), j = r.entry ? judgePaste(r.entry, pack, spellsOf(pack)) : null, good = !!j && !j.problems.length;
    ai.summary.textContent = good ? 'Advanced: show data' : 'The pasted text';
    if (!good) ai.data.open = true;
    const out = [];
    // Said only of the spell that was approved, changed since (by its name, or the id the AI gave it): another spell pasted after it is simply another spell.
    const again = !!j && !!approved && pack === approved.pack && (nameKey(j.entry.name) === nameKey(approved.name) || (typeof r.entry.id === 'string' && r.entry.id === approved.own));
    if (again && j.hash !== approved.hash) out.push(el('p', 'pm-line ai-void', `This is not what you approved: your approval was for \u201c${approved.name}\u201d as it was, and that is what the pack holds. Read this before you approve it.`));
    if (r.say) out.push(el('p', 'pm-line bad', r.say));
    if (j && !good) {
      const box = el('div', 'pm-refusal'); box.setAttribute('role', 'alert');
      const ul = el('ul'); for (const x of j.problems) ul.append(el('li', '', x));
      box.append(el('p', 'pm-error', 'The game cannot take this spell yet.'), ul, el('p', 'pm-sub', 'Give these sentences to your AI, ask for the whole spell again, and paste that.'));
      out.push(box);
    }
    if (good) {
      const asked = ai.request.value.trim(), head = el('p', 'ai-title'), chip = tierChip(j.read);
      head.append(el('strong', '', j.read.title), ...(chip ? [' ', chip] : []));
      if (asked) out.push(el('p', 'ai-asked', `You asked for: \u201c${asked}\u201d`));
      out.push(head, el('p', 'note', `${BANNER[j.entry.tier]}.`), readingNode(j.read));
      const there = target() === 'new' ? null : stored({ pack, id: j.entry.id });
      if (approved?.hash === j.hash && approved.pack === pack) out.push(Object.assign(el('p', 'pm-done', `Approved. \u201c${approved.name}\u201d is saved in \u201c${approved.packName}\u201d. To cast it once as a test, open Manage packs and press Try it.`), { role: 'status' }));
      else if (!j.read.refused) {
        if (there) out.push(el('p', 'note', 'This pack already has a spell of that name. Characters who have it get the change.'));
        const b = button(aiBusy ? 'Saving\u2026' : there ? 'Approve, and replace the one in the pack' : 'Approve and add it to the pack', () => approve(j.hash, j.entry.id, !!there), 'sb-save'); b.id = 'ai-approve';
        b.classList.toggle('wait', aiBusy || !!wrong);
        out.push(b);
      }
    }
    if (aiMessage) out.push(refusalNode(aiMessage));
    ai.out.replaceChildren(...out);
  }
  // What is approved is the entry whose reading is on the screen (`hash`): if the box says something else by now, the new reading is shown and nothing is kept.
  async function approve(hash, id, replaces) {
    if (aiBusy) return;
    const r = readPaste(ai.paste.value), pack = packId(), fresh = target() === 'new', j = r.entry ? judgePaste(r.entry, pack, spellsOf(pack)) : null;
    if (packProblem()) { (ai.pack.value === 'new' ? ai.name : ai.pack).focus(); return aiUpdate(); }
    // The button said which spell it adds or replaces: if the pack has changed since so that another would be, the screen is redrawn and nothing is kept.
    if (!j || j.problems.length || j.hash !== hash || j.entry.id !== id || (!fresh && !!stored({ pack, id })) !== replaces) return aiUpdate();
    const doc = fresh ? null : store.docOf(pack);
    if (!fresh && !doc) { aiMessage = { error: 'The pack is still loading. Try again in a moment.' }; return aiUpdate(); }
    const next = packWith(doc, j.entry, { id: pack, name: newName.trim() });
    if (fresh) next.pack.attribution = 'Written with an AI and approved by the DM';
    aiBusy = true; aiMessage = null; aiUpdate();
    const why = await send(next, fresh);
    if (why) aiMessage = why;
    else { approved = { hash, pack, name: j.entry.name, own: r.entry.id, packName: next.pack.name, entry: j.entry }; packSel = pack; }
    aiBusy = false; aiUpdate();
  }
  function aiShell() {
    if (ai) return;
    const box = el('div', 'pm ai'); box.id = 'ai'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Paste from an AI');
    const head = el('header', 'pm-head'); head.append(el('h2', '', 'Paste from an AI'), button('Close', aiHide, 'pm-close'));
    const area = (id, label, rows, hint = '') => {
      const wrap = el('div', 'sb-field'), l = el('label', '', label), t = el('textarea'); t.id = id; t.rows = rows; t.placeholder = hint; t.autocomplete = 'off'; l.htmlFor = id;
      wrap.append(l, t);
      return [wrap, t];
    };
    const step = (title, ...kids) => { const s = el('section'); s.append(el('h3', '', title), ...kids); return s; };
    const [wantBox, request] = area('ai-request', 'The spell you want, in your own words', 3, 'A level 3 fireball of green fire that also leaves creatures poisoned');
    request.oninput = () => { ai.copied.textContent = ''; ai.byHand.parentElement.hidden = true; aiUpdate(); };
    const copy = button('Copy instructions', copyBrief); copy.id = 'ai-copy';
    const copied = el('p', 'note'); copied.id = 'ai-copied'; copied.setAttribute('role', 'status');
    const [handBox, byHand] = area('ai-byhand', 'The instructions', 6); byHand.readOnly = true; handBox.hidden = true;
    const [pasteBox, paste] = area('ai-paste', 'What the AI replied', 7, 'Paste its whole reply here');
    paste.spellcheck = false;
    const data = el('details', 'ai-data'), summary = el('summary'); data.open = true;
    const clear = button('Clear', () => { paste.value = pasted = ''; aiMessage = null; aiUpdate(); paste.focus(); }); clear.id = 'ai-clear';
    data.append(summary, pasteBox, clear);
    paste.oninput = (ev) => {
      // A whole reply pasted in folds itself away behind its reading; someone editing it by hand keeps it open.
      const fresh = !pasted.trim() || ev.inputType === 'insertFromPaste'; pasted = paste.value; aiMessage = null; aiUpdate();
      if (fresh && summary.textContent === 'Advanced: show data') data.open = false;
    };
    const packField = el('div', 'sb-field'), packLabel = el('label', '', 'Save it in'), packSelect = el('select'); packSelect.id = 'ai-pack'; packLabel.htmlFor = packSelect.id;
    packSelect.onchange = () => { packSel = packSelect.value; aiMessage = null; aiUpdate(); };
    packField.append(packLabel, packSelect);
    const nameField = el('div', 'sb-field'), nameLabel = el('label', '', 'Name of the new pack'), name = el('input'); name.type = 'text'; name.id = 'ai-pack-name'; name.autocomplete = 'off'; nameLabel.htmlFor = name.id;
    name.oninput = () => { newName = name.value; aiUpdate(); };
    nameField.append(nameLabel, name);
    const packErr = el('p', 'sb-err'); packErr.id = 'ai-pack-err'; packErr.setAttribute('role', 'status');
    const grid = el('div', 'sb-grid'); grid.append(packField, nameField);
    const out = el('section'); out.id = 'ai-out';
    const body = el('div', 'pm-body');
    body.append(
      step('1. Say what you want', wantBox),
      step('2. Give the instructions to your AI', el('p', 'note', 'Any AI you already use. The game calls none and sends nothing: you copy and paste.'), copy, copied, handBox),
      step('3. Choose its pack', grid, packErr),
      step('4. Paste what it made, read it, approve it', data),
      out);
    box.append(head, body); document.body.append(box);
    ai = { root: box, request, copied, byHand, paste, data, summary, pack: packSelect, name, packErr, out };
  }
  function aiShow() {
    if (!isDM()) return;
    aiShell(); ai.root.hidden = false; escape = aiHide; aiMessage = null;
    if (packSel === null) packSel = store.list()[0]?.id ?? 'new';
    ai.name.value = newName;
    // An approval of a spell the pack no longer holds as it was approved (removed, or changed since) is forgotten.
    const doc = approved && store.docOf(approved.pack);
    if (approved && (!store.list().some((p) => p.id === approved.pack) || (doc && !same(doc.spells?.find((s) => s.id === approved.entry.id) ?? null, approved.entry)))) approved = null;
    aiUpdate(); ai.root.querySelector('.pm-close').focus({ preventScroll: true });
  }
  function aiHide() { if (!ai || ai.root.hidden) return; ai.root.hidden = true; escape = null; aiOpener?.focus({ preventScroll: true }); }
  function aiForget() {
    aiHide(); approved = null; aiMessage = null; pasted = '';
    if (ai) { ai.root.remove(); ai = null; }
  }
  if (aiOpener) aiOpener.onclick = aiShow;

  return {
    open: spells.show,
    sync() { spells.draw(); for (const k of others) k.draw(); aiUpdate(); },
    clear() { spells.clear(); for (const k of others) k.clear(); packSel = null; newName = 'My homebrew'; aiForget(); },
  };
}
