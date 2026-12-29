// What a table and an arriving character differ in, for the DM to decide (docs/specs/portable-characters.md, Decision 5; homebrew.md, Decision 4; stage P2).
//
// `compat(file, table)` gives a list of differences, each { key, kind, what, detail, can }, `can` naming what the DM may do. `playingCopy(file, table, choices)`
// makes the sheet that plays from the DM's choices, and lists everything it changed: nothing is taken off or stood in for that the DM did not choose, and nothing
// is changed without being told. The file itself is never touched. `gateBundle` judges the homebrew a file carries, piece by piece; `settlePieces` says what the
// DM's Allow comes to when pieces need each other.
//
// Each difference about homebrew carries a `reading` (content/reader.js, `readEntry`): of the file's piece when it passed the gate, of the table's own entry when
// that is the one that plays. Its `title` and `text` are the author's words. `guestPacks` puts the pieces the DM allowed into pack documents.
//
// The file is one `parseCharacterFile` passed. The table is told by its caller (the server):
//   settings: the game's settings, with the values in force; packs: [{ id, version }]; overlay: its homebrew (registry.js, `overlayOf`), the pieces the DM has
//   allowed included; homebrew: { entry id: hash } of the same entries; history: what `verifyChain` said of this file, on the server.
// Pure: nothing here reads a verdict or a total the file claims without saying whose word it is.
import { CONTENT } from './content/index.js';
import { readEntry } from './content/reader.js';
import { installed, installedPacks, using } from './content/registry.js';
import { lintEntry, nameKey, SKILLS } from './content/schema.js';
import { CARRY_KINDS, entryHash, HOMEBREW_CARRY, isName, standInName } from './characterfile.js';
import { derive, featuresOf, fixedSkills, heldItems, itemName, levelOf, speciesFeatures, validate } from './derive.js';
import { BLOCK_RULES } from './lineage.js';
import { gearWeapon } from './weapons.js';
import { change, COIN_CP, COINS, purseCp } from './market.js';

// When a character's coins and magic items are brought to the DM's eye. A highlight, never a block; the numbers are the lead's proposal (question 15).
export const CUSTOMS = Object.freeze({ coinsPerLevel: 50000, rare: 'rare', many: { of: 'uncommon', over: 3 }, overLeft: 10000 });      // coins in copper pieces
export const RULES_COMPARED = BLOCK_RULES;
const RARITY = ['common', 'uncommon', 'rare', 'very-rare', 'legendary', 'artifact'];
export const STAND_IN_MARK = "Subclass is a stand-in; its features are NOT this character's.";
export const NOT_THIS_CHARACTERS = 'not part of this character';
export const MISSING_MOST = 100;                        // things a sheet may name that a table lacks before the report stops listing them and only refuses

const isRec = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = (x) => (Array.isArray(x) ? x : []);
const own = (o, k) => typeof k === 'string' && isRec(o) && Object.hasOwn(o, k);
const isHb = (id) => typeof id === 'string' && id.startsWith('hb-');
const gp = (cp) => `${(cp / 100).toLocaleString('en', { maximumFractionDigits: 2 })} GP`;
const words = (r) => r.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const lend = (table, fn) => (table?.overlay && installed() === null ? using(table.overlay, fn) : fn());

// ---------- what a sheet names ----------
const holders = (sheet) => (Array.isArray(sheet.classes) ? sheet.classes.filter(isRec) : [sheet]);
const pickers = (sheet) => [...holders(sheet), ...list(sheet.feats).filter(isRec), ...(isRec(sheet.species) ? [sheet.species] : [])];
// The homebrew the sheet's `choices` name: [{ kind, id, key, f }], `key` the feature's place in `choices`. What a pick is depends on the feature that asks. Weapon Mastery
// picks are weapons. Where the feature has options, a pick it offers is that option's feat if it is one, and one it does not offer is a feat this table lacks (a homebrew
// Fighting Style), `f` the feature that wants another. A pick of a feature that is not loaded here goes with its subclass and is no thing of its own.
const isMastery = (key) => key === 'weapon-mastery' || key.endsWith('-weapon-mastery');
function homebrewPicks(sheet) {
  if (!isRec(sheet.choices) || !Object.values(sheet.choices).flat().some(isHb)) return [];
  let asks = []; try { asks = featuresOf(sheet).filter((x) => !x.species && !x.option && x.f.options).map((x) => x.f); } catch { /* a sheet nothing can be worked out from: `validate` says why */ }
  const out = [];
  for (const [key, v] of Object.entries(sheet.choices)) for (const id of [v].flat().filter(isHb)) {
    const f = asks.find((x) => x.id === key), o = f?.options.find((x) => x.id === id);
    if (o) { if (isHb(o.feat)) out.push({ kind: 'feat', id: o.feat, key }); }
    else if (f) out.push({ kind: 'feat', id, key, f });
    else if (isMastery(key)) out.push({ kind: 'weapon', id, key });
  }
  return out;
}
// The features that must have one option and name `id`, which they do not offer.
const wanting = (sheet, id) => homebrewPicks(sheet).filter((c) => c.id === id && c.f && !c.f.pick);
// Gives a feature its first option that no other feature has taken, as the Fantasy Grounds importer does, and says so.
function firstOption(sheet, f, from, why, log) {
  const rest = { ...sheet.choices };
  delete rest[f.id];
  const taken = Object.values(rest).flat();
  const o = f.options.find((x) => !taken.includes(x.id)) ?? f.options[0];
  sheet.choices = { ...rest, [f.id]: o.id };
  log.adjustments.push({ what: 'choice', from, to: o.name, why });
}
// [{ kind, id }], each once, in the order the report shows them. Tools and gear are names, not content.
export function namedBy(sheet) {
  const out = new Map(), add = (kind, id) => { if (typeof id === 'string' && id) out.set(`${kind}:${id}`, { kind, id }); };
  for (const h of holders(sheet)) { add('class', h.class); add('subclass', h.subclass); }
  if (isRec(sheet.species)) add('species', sheet.species.id);
  for (const f of list(sheet.feats)) add('feat', f?.id);
  for (const c of homebrewPicks(sheet)) add(c.kind, c.id);
  for (const p of pickers(sheet)) { for (const id of list(p.spells)) add('spell', id); for (const x of list(p.book)) add('spell', x?.id); }
  for (const x of list(sheet.items)) { add('item', x?.item); add('spell', x?.spell); if (own(CONTENT.weapons, x?.base) || !own(CONTENT.armour, x?.base)) add('weapon', x?.base); else add('armour', x.base); }
  for (const id of list(sheet.weapons)) if (id !== 'unarmed-strike') add('weapon', id);
  for (const id of [sheet.armour, sheet.armourCarried, sheet.shield]) add('armour', id);
  return [...out.values()];
}
const TABLES = { class: 'classes', species: 'species', feat: 'feats', spell: 'spells', item: 'items', weapon: 'weapons', armour: 'armour' };
const entryOf = (kind, id) => {
  if (kind === 'subclass') return own(CONTENT.subclasses, id) ? CONTENT.subclasses[id] : Object.values(CONTENT.classes).find((c) => c.subclass.id === id)?.subclass ?? null;
  return own(CONTENT[TABLES[kind]], id) ? CONTENT[TABLES[kind]][id] : null;
};

// ---------- the homebrew a file carries ----------
const PARK_KIND = { spells: 'spell', items: 'item', weapons: 'weapon', armour: 'armour', feats: 'feat', subclasses: 'subclass', species: 'species', companions: 'companion' };
// The homebrew ids an entry names, itself aside. Its text and name are words, not ids, and what it defines inside (a feature, an option, a lineage) is part of it
// and no other piece, however it is named again. A `feat` is always another entry: an option has the id of the feat it offers.
function namesIn(entry) {
  const named = new Set(), defined = new Set(), feats = new Set(), stack = Object.entries(entry).filter(([k]) => k !== 'id');
  while (stack.length) {
    const [k, v] = stack.pop();
    if (typeof v === 'string') { if (isHb(v) && !['text', 'name', 'manual', 'source'].includes(k)) (k === 'id' ? defined : k === 'feat' ? feats : named).add(v); }
    else if (v !== null && typeof v === 'object') for (const [j, x] of Object.entries(v)) stack.push([Array.isArray(v) ? k : j, x]);
  }
  const out = new Set([...[...named].filter((id) => !defined.has(id)), ...feats]);
  out.delete(entry.id);
  return [...out];
}
// Judges each piece of `file.homebrew.bundle`, in the order of homebrew.md, Decision 4: budget and lint, the hash, the kind, and whether it is this character's own.
// [{ kind, id, name, hash, needs, ok, why, entry, reading, pack, section }]: `kind` as `parked` has it, `needs` the other homebrew it names, `section` the list of
// a pack it belongs in; `why` is the sentence a refused one gets, and `entry`, `name` and `reading` are given only for one that passed. It never throws.
export function gateBundle(file) {
  const bundle = file.homebrew?.bundle ?? {}, need = new Map(list(file.needs?.homebrew).map((x) => [x.id, x])), out = [];
  const all = Object.keys(CARRY_KINDS).flatMap((k) => list(bundle[k]).map((e) => [k, e]));
  const of = (pack, k) => list(bundle[k]).filter((e) => typeof e?.id === 'string' && e.id.startsWith(`hb-${pack}-`));
  const contexts = new Map();
  for (const [k, entry] of all.slice(0, HOMEBREW_CARRY.entries)) {
    const n = need.get(entry.id), p = { kind: PARK_KIND[k], id: entry.id, name: null, hash: null, needs: [], ok: false, why: null, entry: null, reading: null, pack: n?.pack ?? null, section: CARRY_KINDS[k] };
    out.push(p);
    if (!n) { p.why = 'the file does not list it among what it needs'; continue; }
    const ids = (kind) => of(n.pack, kind).map((e) => e.id);
    // An item may name anything in the rules or beside it in the file; a subclass or species reads the entries of its own pack.
    const ctx = k === 'items' ? { spells: [...Object.keys(CONTENT.spells), ...ids('spells')], weapons: [...Object.keys(CONTENT.weapons), ...ids('weapons')], armour: [...Object.keys(CONTENT.armour).filter((id) => CONTENT.armour[id].category !== 'shield'), ...ids('armour')] }
      : ['subclasses', 'species'].includes(k) ? { spells: new Map(of(n.pack, 'spells').map((e) => [e.id, e])), weapons: new Set(ids('weapons')), feats: of(n.pack, 'feats') } : {};
    const said = lintEntry(CARRY_KINDS[k], entry, { pack: n.pack, ...ctx });
    if (said.length) { p.why = String(said[0]).slice(0, 300); continue; }
    p.hash = entryHash(entry);
    if (p.hash !== n.hash) { p.why = 'it is not the piece the file says it is (its hash differs)'; continue; }
    Object.assign(p, { ok: true, name: entry.name, entry, needs: namesIn(entry) });
    contexts.set(p, { pack: n.pack, ...ctx });
  }
  // Own-ness: what the sheet names, then what a piece that passed names, and so on. A companion is only ever named by a piece.
  const mine = new Set(namedBy(file.sheet).map((x) => `${x.kind}:${x.id}`)), byId = new Map(out.map((p) => [p.id, p])), reached = new Set();
  const queue = out.filter((p) => p.ok && mine.has(`${p.kind}:${p.id}`));
  for (const p of queue) reached.add(p);
  while (queue.length) for (const id of queue.pop().needs) { const q = byId.get(id); if (q?.ok && !reached.has(q)) { reached.add(q); queue.push(q); } }
  for (const p of out) if (p.ok && !reached.has(p)) Object.assign(p, { ok: false, why: NOT_THIS_CHARACTERS, entry: null, name: null });
  for (const p of out) if (p.ok) p.reading = readEntry(p.section, p.entry, contexts.get(p));
  return out;
}
// The reading of the entry the table has under `id`, or null.
function tableReading(id) {
  for (const { id: pack, data } of installedPacks(true)) for (const [section, entries] of Object.entries(data)) {
    const e = Array.isArray(entries) ? entries.find((x) => x?.id === id) : undefined;
    if (e) return readEntry(section, e, { pack, strict: false });
  }
  return null;
}
// What the DM's Allow comes to. `allow`: the ids ticked; `held`: { id: hash } the table has already. A piece is let in only with every piece it needs.
export function settlePieces(pieces, allow, held = {}) {
  const want = new Set(allow), inn = new Map(pieces.filter((p) => p.ok && want.has(p.id) && !own(held, p.id)).map((p) => [p.id, p])), denied = new Map();
  for (const p of pieces) if (!inn.has(p.id) && !(own(held, p.id) && held[p.id] === p.hash)) denied.set(p.id, own(held, p.id) ? "the table's version plays" : p.why ?? 'the DM did not allow it');
  for (let again = true; again;) {
    again = false;
    for (const [id, p] of inn) {
      const lack = p.needs.find((x) => !inn.has(x) && !own(held, x));
      if (lack) { inn.delete(id); denied.set(id, `denied because it needs ${lack}`); again = true; }
    }
  }
  return { allowed: [...inn.keys()], denied: [...denied].map(([id, why]) => ({ id, why })) };
}
// The DM's Allow as packs, one for each pack id the allowed pieces name: { packs, companions, allowed, denied }. The bundle is judged again here: nothing the
// caller says of a piece is taken, only the ids ticked. `companions` are the monster ids among them, which only their master may make (Decision 4; the engine does
// not check that yet). Nothing is added to `table`: the caller keeps the packs.
export const guestPacks = (file, table = {}, allow = []) => lend(table, () => {
  const pieces = gateBundle(file), { allowed, denied } = settlePieces(pieces, allow, table.homebrew ?? {}), packs = new Map(), companions = [];
  for (const p of pieces) {
    if (!allowed.includes(p.id)) continue;
    if (!packs.has(p.pack)) packs.set(p.pack, { format: 'hextable-pack', v: 1, pack: { id: p.pack, name: `Guest: ${p.pack}`, version: 1, license: 'Carried by a character', attribution: 'Carried by a character' } });
    (packs.get(p.pack)[p.section] ??= []).push(structuredClone(p.entry));
    if (p.kind === 'companion') companions.push(p.id);
  }
  return { packs: [...packs.values()], companions, allowed, denied };
});

// ---------- taking a thing off a sheet ----------
// Changes `sheet` (a copy). Returns the magic items that went because of it, beyond the thing itself.
function takeOff(sheet, kind, id) {
  const gone = [], keep = (x, k, f) => { if (Array.isArray(x[k])) { x[k] = x[k].filter(f); if (!x[k].length) delete x[k]; } };
  if (isHb(id)) for (const c of homebrewPicks(sheet)) if (c.kind === kind && c.id === id) {
    const left = [sheet.choices[c.key]].flat().filter((x) => x !== id);
    if (left.length) sheet.choices[c.key] = left; else delete sheet.choices[c.key];
  }
  const items = (f, tell) => {
    const out = list(sheet.items).filter(f);
    if (!out.length) return;
    keep(sheet, 'items', (x) => !out.includes(x));
    if (out.some((x) => x.id === sheet.attuning?.item)) delete sheet.attuning;
    if (tell) gone.push(...out);
  };
  if (kind === 'spell') {
    for (const p of pickers(sheet)) {
      keep(p, 'spells', (x) => x !== id); keep(p, 'book', (x) => x?.id !== id);
      if (own(p.spellsAt, id)) { delete p.spellsAt[id]; if (!Object.keys(p.spellsAt).length) delete p.spellsAt; }
    }
    items((x) => x?.spell === id, true);
  } else if (kind === 'item') items((x) => x?.item === id, false);
  else if (kind === 'feat') keep(sheet, 'feats', (x) => x?.id !== id);
  else if (kind === 'weapon' || kind === 'armour') {
    if (kind === 'weapon') keep(sheet, 'weapons', (x) => x !== id);
    else { for (const k of ['armour', 'armourCarried', 'shield']) if (sheet[k] === id) delete sheet[k]; if (sheet.shield === undefined) delete sheet.shieldStowed; }
    items((x) => x?.base === id, true);
  } else if (kind === 'species') delete sheet.species;
  return gone;
}
// What the DM may do about a thing the table lacks. A homebrew subclass or species may stay on the sheet unplayed (homebrew-subclasses.md, species.md); any other
// subclass needs the stand-in from level 3, and there is nothing to stand in for a class.
function canMissing(sheet, kind, id, wanted = isHb(id) && wanting(sheet, id).length > 0) {
  if (kind === 'class') return ['refuse'];
  if (kind === 'subclass') return isHb(id) || holders(sheet).every((h) => h.subclass !== id || !(h.level >= 3)) ? ['refuse', 'without', 'stand-in'] : ['refuse', 'stand-in'];
  if (kind === 'species') return ['refuse', 'without'];
  if (kind === 'feat' && wanted) return ['refuse', 'stand-in'];      // the feature must have an option: it cannot go without
  return ['refuse', 'without', 'stand-in'];
}
// Does `way` for one missing thing to `sheet` (a copy), writing what it did in `log` ({ parked, adjustments, marks }).
function settle(sheet, kind, id, name, way, log) {
  if (kind === 'subclass') {
    for (const h of holders(sheet)) {
      if (h.subclass !== id) continue;
      const c = own(CONTENT.classes, h.class) ? CONTENT.classes[h.class] : null;
      if (way === 'stand-in' && c && h.level >= 3) {
        h.subclass = c.subclass.id;
        log.adjustments.push({ what: 'subclass', from: name, to: c.subclass.name, why: `${name} is not in this table's rules. ${c.subclass.name} is a stand-in: its features are NOT this character's.` });
        if (!log.marks.includes(STAND_IN_MARK)) log.marks.push(STAND_IN_MARK);
        // A feature of the stand-in that asks for a choice gets its first option, as the Fantasy Grounds importer does, or the sheet would not load.
        const ids = new Set(c.subclass.features.map((f) => f.id));
        for (const { f, cls } of featuresOf(sheet)) if (cls?.c?.id === c.id && [...ids].some((x) => f.id === x || f.id === `${c.id}-${x}`) && f.options?.length && !f.pick && sheet.choices?.[f.id] === undefined) {
          firstOption(sheet, f, '(none)', `${f.name} is the stand-in's and asks for a choice; the first is taken.`, log);
        }
      } else if (isHb(id) && h.level >= 3) log.adjustments.push({ what: 'subclass', from: name, to: '(not played here)', why: `${name} is not in this table's rules. The sheet keeps its name and plays without its features.` });
      else { delete h.subclass; log.adjustments.push({ what: 'subclass', from: name, to: '(none)', why: `${name} is not in this table's rules.` }); }
    }
  } else if (kind === 'feat' && way === 'stand-in' && wanting(sheet, id).length) {
    for (const { f } of wanting(sheet, id)) firstOption(sheet, f, name, `${name} is not something ${f.name} offers in this table's rules. The first option not taken is a stand-in.`, log);
    takeOff(sheet, kind, id);
  } else if (kind === 'species' && isHb(id)) log.adjustments.push({ what: 'species', from: name, to: '(not played here)', why: `${name} is not in this table's rules. The sheet keeps its name and plays without its traits.` });
  else {
    const with_ = takeOff(sheet, kind, id);
    log.adjustments.push({ what: kind, from: name, to: '(left aside)', why: `${name} is not in this table's rules.` });
    for (const x of with_) {
      const n = parkName(CONTENT.items[x.item]?.name, x.item);
      log.adjustments.push({ what: 'item', from: n, to: '(left aside)', why: `It is made with ${name}, which is not in this table's rules.` });
      log.parked.push({ kind: 'item', id: x.item, name: n });
    }
  }
  log.parked.push({ kind, id, name });
}
const parkName = (name, id) => (isName(name) ? name : String(id).slice(0, 60));

// ---------- what the file says something stands in for (#2267) ----------
// `file.standIns` is the file's word and proves nothing. A line is said only where the sheet itself bears it out, the stand-in is the SRD's own, and the name off the
// sheet is only ever words. [{ s, key, what, line, now }].
function stoodIn(file) {
  const out = new Map(), sheet = file.sheet;
  for (const s of list(file.standIns)) {
    let what = null, now = null, line = null, key = `standin:${s.what}`;
    if (s.what === 'subclass') {
      const c = own(CONTENT.classes, s.class) ? CONTENT.classes[s.class] : null;
      if (!c || c.subclass.id !== s.id || !holders(sheet).some((h) => h.class === s.class && h.subclass === s.id)) continue;
      key += `:${s.class}`; what = `Stand-in: ${c.name} subclass`; now = c.subclass.name;
      line = `${s.name ? `${s.name} on the sheet` : 'The sheet names no subclass'}; ${now} stands in.`;
    } else if (s.what === 'species') {
      if (!s.name) continue;
      if (s.id === undefined) { if (sheet.species !== undefined) continue; line = `${s.name} on the sheet; no species stands in.`; }
      else { if (isHb(s.id) || !own(CONTENT.species, s.id) || sheet.species?.id !== s.id) continue; now = CONTENT.species[s.id].name; line = `${s.name} on the sheet; ${now} stands in.`; }
      what = 'Stand-in: species';
    } else {
      const id = sheet.species?.id, sp = !isHb(id) && own(CONTENT.species, id) ? CONTENT.species[id] : null, o = sp?.lineage?.options.find((x) => x.id === s.id);
      if (!o || sheet.species.lineage !== s.id) continue;
      what = `Stand-in: ${sp.lineage.name}`; now = o.name; line = `The sheet names no ${sp.lineage.name}; ${now} stands in.`;
    }
    if (!out.has(key)) out.set(key, { s, key, what, line, now });
  }
  return [...out.values()];
}
// The pieces of this table's packs that are what the sheet names: the same kind, the same class for a subclass, the same name (case and spacing aside). Only one is
// offered. `has` is what the table holds, { id: hash }: with nothing there, nothing is found.
function tablePieces(s, has) {
  if (s.what === 'lineage' || !nameKey(s.name)) return [];
  return Object.values(s.what === 'subclass' ? CONTENT.subclasses : CONTENT.species)
    .filter((x) => isHb(x.id) && own(has, x.id) && (s.what !== 'subclass' || x.class === s.class) && typeof x.name === 'string' && nameKey(x.name) === nameKey(s.name));
}
// The skills a list of features gives room for among the sheet's ticked ones, by where they come from ('class' or 'any').
const skillRoom = (features, from) => features.reduce((n, x) => n + (x.f.grants?.skills?.from === from ? x.f.grants.skills.n : 0), 0);
// After a swap: as many skills are ticked as the sheet's features (`before` and now) give room for, the first class's own list filled first. A skill that stops being
// a pick stays as a proficiency; one more is the character's own where one fits, else the first that does, as for any stand-in. Both are said.
function fitSkills(sheet, before, log) {
  const now = featuresOf(sheet), cls = skillRoom(now, 'class'), was = skillRoom(before, 'class'), delta = cls + skillRoom(now, 'any') - was - skillRoom(before, 'any');
  if (!delta && cls === was) return;
  const first = CONTENT.classes[holders(sheet)[0].class].skills, onList = (k) => first.from === 'any' || first.from.includes(k);
  const ticked = list(sheet.skills), spare = list(sheet.extraSkills);
  const elsewhere = [...now.flatMap((x) => (fixedSkills(x.f.grants?.skills) ? x.f.grants.skills.from : [])), ...Object.values(sheet.species?.choices ?? {}).flat()];
  const pool = [...ticked, ...spare, ...Object.keys(SKILLS).filter((k) => !ticked.includes(k) && !spare.includes(k) && !elsewhere.includes(k))];
  const total = Math.max(0, ticked.length + delta), keep = pool.filter(onList).slice(0, Math.min(total, first.choose + cls));
  keep.push(...pool.filter((k) => !keep.includes(k)).slice(0, total - keep.length));
  const out = ticked.filter((k) => !keep.includes(k)), mine = keep.filter((k) => spare.includes(k)), fresh = keep.filter((k) => !ticked.includes(k) && !spare.includes(k));
  sheet.skills = [...ticked.filter((k) => keep.includes(k)), ...mine, ...fresh];
  sheet.extraSkills = [...spare.filter((k) => !keep.includes(k)), ...out];
  if (!sheet.extraSkills.length) delete sheet.extraSkills;
  if (out.length) log.adjustments.push({ what: 'skills', from: out.join(', '), to: '(kept, not picks)', why: 'There is no longer room to pick them; the character stays proficient.' });
  if (mine.length) log.adjustments.push({ what: 'skills', from: '(proficient already)', to: mine.join(', '), why: 'There is room to pick them now.' });
  if (fresh.length) log.adjustments.push({ what: 'choice', from: '(none)', to: fresh.join(', '), why: 'There is room for more skills and none the character has fits; the first that does is taken.' });
}
// Puts the table's subclass where the stand-in is. The stand-in's choices go; what the real one asks for is chosen as for any stand-in here.
function useSubclass(sheet, classId, to, log) {
  const c = CONTENT.classes[classId], h = holders(sheet).find((x) => x.class === classId && x.subclass === c.subclass.id);
  const of = (sub) => { const ids = sub.features.map((f) => f.id); return featuresOf(sheet).filter((x) => !x.species && x.cls?.c?.id === c.id && ids.some((id) => x.f.id === id || x.f.id === `${c.id}-${id}`)); };
  const before = featuresOf(sheet), gave = of(c.subclass);
  for (const { f } of gave) delete sheet.choices?.[f.id];
  h.subclass = to.id;
  log.adjustments.push({ what: 'subclass', from: c.subclass.name, to: to.name, why: `The character's own file names it and this table has it.` });
  const now = of(to);
  for (const { f } of now) {
    if (sheet.choices?.[f.id] !== undefined) continue;
    const g = f.grants?.skills;
    if (f.options?.length && !f.pick) firstOption(sheet, f, '(none)', `${f.name} asks for a choice; the first is taken.`, log);
    else if (Array.isArray(g?.from) && !fixedSkills(g)) {
      const known = [...list(sheet.skills), ...list(sheet.extraSkills)], got = [...g.from.filter((k) => known.includes(k)), ...g.from.filter((k) => !known.includes(k))].slice(0, g.n);
      sheet.choices = { ...sheet.choices, [f.id]: got };
      log.adjustments.push({ what: 'choice', from: '(none)', to: got.join(', '), why: `${f.name} asks for skills.` });
    }
  }
  // What the subclass always has prepared is not listed a second time.
  const always = new Set(Object.entries(to.spells ?? {}).filter(([l]) => +l <= h.level).flatMap(([, ids]) => ids));
  if (Array.isArray(h.spells)) h.spells = h.spells.filter((id) => !always.has(id));
  fitSkills(sheet, before, log);
}
// Puts the table's species where the stand-in (or nothing) is: the species sets the size and the Speed, and what it asks for is chosen.
function useSpecies(sheet, to, log) {
  const was = sheet.species && own(CONTENT.species, sheet.species.id) ? CONTENT.species[sheet.species.id].name : '(none)';
  const before = featuresOf(sheet), at = { id: to.id };
  sheet.species = at;
  delete sheet.speed;
  log.adjustments.push({ what: 'species', from: was, to: to.name, why: `The character's own file names it and this table has it.` });
  if (sheet.size !== undefined && !to.sizes.includes(sheet.size)) {
    log.adjustments.push({ what: 'size', from: sheet.size, to: to.sizes[0], why: `${to.name} is not ${sheet.size}; the species' size is taken.` });
    delete sheet.size;
  }
  const chose = (what, name, why) => log.adjustments.push({ what, from: '(none)', to: name, why });
  if (to.lineage) { at.lineage = to.lineage.options[0].id; chose('choice', to.lineage.options[0].name, `${to.lineage.name} is a choice; the first is taken.`); }
  if (to.ability) { at.ability = [...to.ability].sort((a, b) => sheet.abilities[b] - sheet.abilities[a])[0]; chose('choice', at.ability.toUpperCase(), `The ability ${to.name}'s spells use: the highest it may be.`); }
  const taken = [];
  for (const x of speciesFeatures(sheet).filter((y) => !y.option)) {
    const f = x.f, g = f.grants?.skills;
    if (fixedSkills(g)) { if (sheet.extraSkills) sheet.extraSkills = sheet.extraSkills.filter((k) => !g.from.includes(k)); continue; }
    let pick = null;
    if (Array.isArray(g?.from)) {
      const known = [...list(sheet.skills), ...list(sheet.extraSkills), ...taken], got = [...g.from.filter((k) => !known.includes(k)), ...g.from].slice(0, g.n);
      taken.push(...got);
      pick = g.n === 1 ? got[0] : got;
      chose('choice', got.join(', '), `${f.name} asks for skills.`);
    } else if (f.options && !f.pick) { pick = f.options[0].id; chose('choice', f.options[0].name, `${f.name} asks for a choice; the first is taken.`); }
    if (pick !== null) at.choices = { ...at.choices, [x.key]: pick };
  }
  if (sheet.extraSkills && !sheet.extraSkills.length) delete sheet.extraSkills;
  fitSkills(sheet, before, log);
}
// The sheet with the table's piece in the stand-in's place, if it loads: { sheet, adjustments }, else { why }.
function withPiece(sheet, s, piece) {
  const copy = structuredClone(sheet), log = { adjustments: [] };
  try {
    if (s.what === 'subclass') useSubclass(copy, s.class, piece, log); else useSpecies(copy, piece, log);
    const bad = validate(copy);
    if (bad.length) return { why: bad[0] };
    derive(copy);
  } catch { return { why: 'it cannot be worked out' }; }
  return { sheet: copy, adjustments: log.adjustments };
}

// ---------- customs ----------
const rank = (id) => RARITY.indexOf(own(CONTENT.items, id) ? CONTENT.items[id].rarity : '');
// The coins of the last `left` entry a signature stands behind and no later block takes back, in copper pieces, or null.
function lastLeft(file, history) {
  if (!history?.verdict?.startsWith?.('signed-') && history?.verdict !== 'official') return null;
  for (let i = file.blocks.length - 1; i >= 0; i--) {
    if (history.blocks?.[i]?.revoked) continue;
    const e = file.blocks[i].entries.findLast((x) => x.kind === 'left');
    if (e) return e.coins;
  }
  return null;
}
function customs(file, history, level) {
  const out = [], cp = purseCp(file.coins), most = CUSTOMS.coinsPerLevel * level, left = lastLeft(file, history);
  const why = [];
  if (cp > most) why.push(`${gp(cp)} in coins, more than ${gp(most)} for a level ${level} character`);
  if (left !== null && cp - left > CUSTOMS.overLeft) why.push(`${gp(cp)} in coins, ${gp(cp - left)} more than the ${gp(left)} it had when it last left a table`);
  if (why.length) out.push({ key: 'customs:coins', kind: 'customs', what: 'Coins', detail: `${why.join('; ')}. The player says so.`, can: ['accept', 'hold', 'without', 'refuse'], limit: most, worth: cp });
  const held = heldItems(file.sheet), rare = held.filter((y) => rank(y.x.item) >= RARITY.indexOf(CUSTOMS.rare)), some = held.filter((y) => rank(y.x.item) >= RARITY.indexOf(CUSTOMS.many.of));
  const show = some.length > CUSTOMS.many.over ? some : rare;
  if (show.length) out.push({ key: 'customs:items', kind: 'customs', what: 'Magic items', detail: `${show.map((y) => `${itemName(y.def, y.x)} (${words(y.def.rarity)})`).join(', ')}. The player says so.`,
    can: ['accept', 'hold', 'refuse'], items: show.map((y) => ({ id: y.x.id, item: y.x.item, name: itemName(y.def, y.x) })) });
  return out;
}
// As much of a purse as is worth `most` copper pieces or less, the largest coins first, and the rest: { coins, held }.
export function splitCoins(purse = {}, most = 0) {
  const coins = {}, held = {};
  let room = Math.max(0, Math.floor(most));
  for (const k of [...COINS].reverse()) {
    const has = purse[k] ?? 0, n = Math.min(has, Math.floor(room / COIN_CP[k]));
    if (n) coins[k] = n;
    if (has - n) held[k] = has - n;
    room -= n * COIN_CP[k];
  }
  return { coins, held };
}

// ---------- the report ----------
const VERDICT_WORDS = { none: 'There is no history: this is the player\'s word.', broken: 'The record does not add up: a signature or a link in it is wrong.', 'self-reported': 'No table has signed anything about this character: this is the player\'s word.',
  'signed-unknown': 'Signed by a server nobody here knows, which is worth no more than the player\'s word.', 'signed-trusted': 'Signed by a server this table trusts.', 'signed-here': 'Signed by this server.', official: 'Recorded by the official server.' };
const VOUCHED = ['signed-trusted', 'signed-here', 'official'];
const rangeOf = (v) => { const ok = (x) => Number.isInteger(x) && x >= 1 && x <= 20; return ok(v) ? { min: v, max: v } : isRec(v) && ok(v.min) && ok(v.max) && v.min <= v.max ? { min: v.min, max: v.max } : null; };
const RULE_WORDS = { conclusion: 'how the rewards of a fight are given', xpShare: 'how Experience Points are shared', passiveFind: 'what is found without looking', vertical: 'how height counts in a distance', climbing: 'climbing', cover: 'cover', creatureCover: 'cover from creatures' };

// The differences, customs first, then what must be decided, then what is only to be known. A file may differ in nothing: the history and the level are always said.
export const compat = (file, table = {}) => lend(table, () => {
  const out = [], sheet = file.sheet, settings = table.settings ?? {}, level = levelOf(sheet), pieces = gateBundle(file), byId = new Map(pieces.map((p) => [p.id, p]));
  const need = new Map(file.needs.homebrew.map((x) => [x.id, x])), has = table.homebrew ?? {};
  out.push(...customs(file, table.history, level));

  const nameFor = (id) => parkName(byId.get(id)?.name, id), log = () => ({ parked: [], adjustments: [], marks: [] });
  // What the sheet names, and the features that want another option, are each worked out once: the report's cost grows with the sheet, not its square.
  const named = namedBy(sheet), lacks = named.filter((x) => !entryOf(x.kind, x.id)), many = lacks.length > MISSING_MOST;
  if (many) out.push({ key: 'sheet:0', kind: 'sheet', what: 'The sheet', detail: `It names more than ${MISSING_MOST} things this table does not have.`, can: ['refuse'] });
  const trial = structuredClone(sheet), wants = new Set(many ? [] : homebrewPicks(sheet).filter((c) => c.f && !c.f.pick).map((c) => c.id));
  for (const { kind, id } of many ? [] : lacks) {
    const can = canMissing(sheet, kind, id, wants.has(id)), piece = byId.get(id), name = nameFor(id);
    const letIn = piece?.ok && !(kind === 'feat' && wants.has(id));            // having the feat does not make the feature offer it
    const carried = !isHb(id) ? '' : piece?.ok ? !letIn ? ' The file carries it, but the feature that picked it does not offer it.' : ' The file carries it: read it, and allow it if you want it here.' : piece ? ` The file carries it, and it was refused: ${piece.why}.` : ' The file does not carry it.';
    out.push({ key: `${kind}:${id}`, kind: 'missing', what: `${words(kind)}: ${name}`, detail: `Not in this table's rules.${carried}`, can: letIn ? [...can, 'allow'] : can, thing: { kind, id, name }, ...(piece?.reading ? { reading: piece.reading } : {}), ...(piece?.needs.length ? { needs: piece.needs } : {}) });
    if (can.length > 1) settle(trial, kind, id, name, can.includes('without') ? 'without' : 'stand-in', log());
  }
  // The rest of the bundle: refused pieces are told, and one that passed and is named only by another piece (a companion) has its own Allow.
  const lacking = new Set(lacks.map((x) => x.id)), naming = new Set(named.map((x) => x.id));
  // A sound piece nothing of the character names any more (a spell taken off it at another table) is nobody's business (#2302): no row, so nobody reads it and nobody can allow it.
  const stray = new Set(pieces.filter((p) => p.why === NOT_THIS_CHARACTERS).map((p) => p.id));
  for (const p of pieces) if (!lacking.has(p.id) && !own(has, p.id) && !stray.has(p.id)) out.push({ key: `piece:${p.id}`, kind: 'piece', what: `${words(p.kind)}: ${nameFor(p.id)}`, detail: p.ok ? 'Homebrew the file carries for this character. It is not let in unless you allow it.' : `Refused: ${p.why}.`, can: p.ok ? ['deny', 'allow'] : [], ...(p.reading ? { reading: p.reading } : {}), ...(p.needs.length ? { needs: p.needs } : {}) });

  for (const p of file.needs.packs) {
    const here = list(table.packs).find((x) => x.id === p.id);
    if (here && here.version !== p.version) out.push({ key: `version:${p.id}`, kind: 'version', what: `Rules: ${p.id}`, detail: `Made with version ${p.version}; this table has version ${here.version}, and the table's plays.`, can: ['accept', 'refuse'] });
  }
  for (const id of many ? [] : new Set([...naming, ...need.keys()].filter(isHb))) {
    if (lacking.has(id) || stray.has(id) || !(own(has, id) || naming.has(id))) continue;
    const theirs = need.get(id)?.hash;
    if (theirs !== undefined && theirs === has[id]) continue;
    const reading = tableReading(id);
    out.push({ key: `version:${id}`, kind: 'version', homebrew: true, ...(reading ? { reading } : {}), what: `Homebrew: ${id}`, detail: theirs === undefined || has[id] === undefined ? 'It cannot be told whether this table\'s entry is the one the character was made with. The table\'s plays.' : 'This table has a different thing with the same name. The table\'s plays.', can: ['accept', 'refuse'] });
  }

  let bad = []; if (!many) try { bad = validate(trial); } catch { bad = ['The sheet cannot be read.']; }
  // What the file says stood in (#2267). A piece of this table's that is what the sheet names is offered, where the sheet loads with it.
  let so = trial;
  for (const x of many ? [] : stoodIn(file)) {
    const found = bad.length ? [] : tablePieces(x.s, has), piece = found.length === 1 ? found[0] : null, tried = piece ? withPiece(so, x.s, piece) : null;
    if (tried?.sheet) so = tried.sheet;
    const said = found.length > 1 ? ` This table has ${found.length} pieces by that name, so none is offered: with one of their packs switched off, the other is.` : !piece ? '' : tried.sheet ? ` This table has ${piece.name}.` : ` This table has ${piece.name}, but the sheet would not load with it, so the stand-in stays: ${tried.why}`;
    out.push({ key: x.key, kind: 'standin', what: x.what, detail: `${x.line}${said}`, can: tried?.sheet ? ['use', 'accept'] : ['accept'], ...(tried?.sheet && { offer: { id: piece.id, name: piece.name } }) });
  }
  for (const [i, m] of bad.slice(0, 5).entries()) out.push({ key: `sheet:${i}`, kind: 'sheet', what: 'The sheet', detail: m, can: ['refuse'] });
  if (!many && !bad.length) {
    const r = derive(trial).record, tiers = [...list(r.feats).map((f) => f.tier), ...heldItems(trial).map((y) => y.def.tier)], n = (t) => tiers.filter((x) => x === t).length;
    if (n('manual') + n('assist')) out.push({ key: 'tiers', kind: 'tier', what: 'Played by hand', detail: `Of this character's ${tiers.length} features and magic items, ${n('manual')} are for the DM to apply by hand and ${n('assist')} need some help.`, can: ['accept'] });
  }

  const rules = file.blocks.at(-1)?.rules ?? {};
  for (const k of RULES_COMPARED) if (own(rules, k) && rules[k] !== settings[k]) out.push({ key: `rule:${k}`, kind: 'rules', what: `Table rule: ${RULE_WORDS[k]}`, detail: `"${rules[k]}" at its last table; ${settings[k] === undefined ? 'not set' : `"${settings[k]}"`} here.`, can: ['accept'] });

  const range = rangeOf(settings.level), at = `Level ${level}, created at level ${file.born.level}`;
  if (!range) out.push({ key: 'level', kind: 'level', what: 'Level', detail: `${at}. Set a level range before admitting characters.`, can: ['refuse'] });
  else if (level > range.max) out.push({ key: 'level', kind: 'level', what: 'Level', detail: `${at}; this adventure is for levels ${range.min} to ${range.max}. It may come as a copy taken back to level ${range.max}.`, can: ['refuse', 'fork'] });
  else if (level < range.min) out.push({ key: 'level', kind: 'level', what: 'Level', detail: `${at}; this adventure is for levels ${range.min} to ${range.max}.`, can: ['refuse', 'accept', 'raise'] });

  const h = table.history, verdict = h?.verdict, vouched = VOUCHED.includes(verdict) && h.consistent === true && !h.editedSinceLastBlock;
  const said = [verdict ? VERDICT_WORDS[verdict] : 'The history has not been checked.', ...(verdict && verdict !== 'broken' && h.problems?.length ? [`It is inconsistent: ${h.problems.slice(0, 3).join(' ')}`] : []), ...(h?.editedSinceLastBlock ? ['The sheet was changed since the last record.'] : [])];
  const tick = verdict !== undefined && verdict !== 'broken' && !vouched && (settings.characters ?? 'own-trusted') === 'own-trusted';
  out.push({ key: 'history', kind: 'history', what: 'History', detail: said.join(' '), can: !verdict || verdict === 'broken' ? ['refuse'] : ['accept', 'refuse'], verdict: verdict ?? null, ...(tick ? { tick: true } : {}) });
  if (['imported-fgxml', 'pregen'].includes(file.born.how)) out.push({ key: 'imported', kind: 'imported', what: file.born.how === 'pregen' ? 'Ready-made hero' : 'Imported', detail: file.born.how === 'pregen' ? 'It began as a ready-made hero.' : `It was imported from Fantasy Grounds${file.born.adjusted === undefined ? '' : ` with ${file.born.adjusted} stand-in${file.born.adjusted === 1 ? '' : 's'}`}.`, can: ['accept'] });
  return out;
});

// The sheet that plays, from the DM's choices: { ok, problems, sheet, coins, parked, adjustments, marks }.
//   choices: { [a difference's key]: one of its `can` }. A missing thing, a level out of range and a history that wants the DM's tick must be chosen; the rest are
//   accepted unless refused. A stand-in gives way to the table's own piece only where its choice is 'use'; `used` names those taken ([{ key, name }]). `coins`: the most to let in when `customs:coins` is 'hold', in copper pieces (the threshold when left out). `hold`: the item ids to
//   hold back when `customs:items` is 'hold' (all it names when left out).
// `ok: false` changes nothing: `sheet` is null. `adjustments` ({ what, from, to, why }) is every change there is, for the report, the DM's chronicle and the
// `joined` entry's count; `parked` is what to write into the player's file. `marks` are said in the sheet's header.
export const playingCopy = (file, table = {}, { choices = {}, coins: most, hold } = {}) => lend(table, () => {
  const refuse = (problems) => ({ ok: false, problems, sheet: null, coins: {}, parked: [], adjustments: [], marks: [] });
  if (table.settings?.characters === 'new') return refuse(['This table is set to new characters only.']);
  const diffs = compat(file, table), bad = [], pick = (d) => (own(choices, d.key) ? choices[d.key] : undefined);
  for (const k of Object.keys(choices)) if (!diffs.some((d) => d.key === k)) bad.push(`"${k.slice(0, 80)}" is not in this report.`);
  for (const d of diffs) {
    const c = pick(d);
    if (c === 'refuse') bad.push(`The DM refused: ${d.what}.`);
    else if (c === 'use' && d.kind === 'standin' && !d.can.includes(c)) bad.push(`${d.what}: this table's piece cannot be used now. ${d.detail}`);
    else if (c !== undefined && !d.can.includes(c)) bad.push(`"${String(c).slice(0, 20)}" is not a choice for ${d.what}.`);
    else if (c === 'allow') bad.push(`${d.what}: add the piece to the table first, then look at the character again.`);
    else if (c === 'fork' || c === 'raise') { if (c === 'fork') bad.push('A copy taken back to a lower level is made before the character is admitted.'); }
    else if (d.can.length === 1 && d.can[0] === 'refuse') bad.push(`${d.what}: ${d.detail}`);
    else if (c === undefined && (d.kind === 'missing' || d.kind === 'level' || d.tick)) bad.push(`The DM has not decided: ${d.what}. ${d.detail}`);
  }
  if (bad.length) return refuse(bad);
  let sheet = structuredClone(file.sheet);
  const log = { parked: [], adjustments: [], marks: [] }, used = [];
  for (const d of diffs) if (d.kind === 'missing') settle(sheet, d.thing.kind, d.thing.id, d.thing.name, pick(d), log);
  // The table's own piece for a stand-in: taken only where the DM's answer says so.
  for (const x of stoodIn(file)) {
    const d = diffs.find((y) => y.key === x.key);
    if (!d?.offer || pick(d) !== 'use') continue;
    const tried = withPiece(sheet, x.s, tablePieces(x.s, table.homebrew ?? {})[0]);
    if (!tried.sheet) return refuse([`This table's ${d.offer.name} cannot be used with the rest of what was chosen: ${tried.why} Keep the stand-in instead.`]);
    sheet = tried.sheet;
    log.adjustments.push(...tried.adjustments);
    used.push({ key: x.key, name: d.offer.name });
  }
  const bags = diffs.find((d) => d.key === 'customs:items'), purse = diffs.find((d) => d.key === 'customs:coins');
  if (bags && pick(bags) === 'hold') {
    const ids = hold ?? bags.items.map((x) => x.id), strange = ids.find((id) => !bags.items.some((x) => x.id === id));
    if (strange !== undefined) return refuse([`"${String(strange).slice(0, 40)}" is not one of the items customs named.`]);
    for (const it of bags.items.filter((x) => ids.includes(x.id) && list(sheet.items).some((y) => y.id === x.id))) {
      sheet.items = sheet.items.filter((x) => x.id !== it.id);
      if (sheet.attuning?.item === it.id) delete sheet.attuning;
      log.adjustments.push({ what: 'item', from: it.name, to: '(held back)', why: 'The DM held it back at customs.' });
      log.parked.push({ kind: 'item', id: it.item, name: parkName(it.name, it.item) });
    }
    if (sheet.items && !sheet.items.length) delete sheet.items;
  }
  let coins = splitCoins(file.coins, Infinity).coins;
  if (purse && ['hold', 'without'].includes(pick(purse))) {
    const limit = pick(purse) === 'without' ? 0 : most ?? purse.limit;
    if (!Number.isSafeInteger(limit) || limit < 0) return refuse(['The most coins to let in is a whole number of copper pieces.']);
    const s = splitCoins(file.coins, limit);
    coins = s.coins;
    if (Object.keys(s.held).length) {
      log.adjustments.push({ what: 'coins', from: gp(purse.worth), to: gp(purseCp(coins)), why: 'The DM held the rest back at customs.' });
      log.parked.push({ kind: 'coins', coins: s.held });
    }
  }
  const still = validate(sheet);
  return still.length ? refuse(still.slice(0, 5).map((m) => `The sheet can't be played here: ${m}`)) : { ok: true, problems: [], sheet, coins, ...log, ...(used.length && { used }) };
});

// ---------- the send-off (Decision 5, "What changes in play, and what leaves"; stage P9) ----------
// What leaves a table is the character as it stands less what the DM leaves unticked, and only what was gained here can be unticked. `came` is the server's
// record of the character as it arrived: { sheet, gear, coins, xp }. Pure; run it with the table's homebrew lent.
const sameItem = (x) => JSON.stringify([x.item, x.base ?? null, x.type ?? null, x.spell ?? null]);
const token = (name) => String(name).trim().toLowerCase().replace(/\s+/g, '-');
// A name in `gear` that is no weapon, as { base, n, write(k) }: "Arrows (10)", "20 Arrows", "Rope x3" or one thing. A bare plural that a use spends from is its
// bundle (content/srd52/objects.js, `cost.bundle`).
const BUNDLES = { 'iron spike': 10 };
const kindOfName = (x) => x.trim().toLowerCase().replace(/\s+/g, ' ').replace(/s$/, '');
function stackOf(g) {
  const name = String(g).trim();
  let m;
  if ((m = /^(.*?)(\s*\()(\d{1,6})\)$/.exec(name))) { const [, base, mid, n] = m; return { base, n: Number(n), write: (k) => `${base}${mid}${k})` }; }
  if ((m = /^(\d{1,6})(\s*[x\u00d7]\s+|\s+)(.+)$/i.exec(name))) { const [, n, mid, base] = m; return { base, n: Number(n), write: (k) => `${k}${mid}${base}` }; }
  if ((m = /^(.*?)(\s+[x\u00d7]\s*)(\d{1,6})$/i.exec(name))) { const [, base, mid, n] = m; return { base, n: Number(n), write: (k) => `${base}${mid}${k}` }; }
  return { base: name, n: (/s$/i.test(name) && BUNDLES[kindOfName(name)]) || 1, write: (k) => `${name} (${k})` };
}
// What a name in `gear` is: { t: what kind of thing, n: how many, base, write(k): the name with `k` left }.
function named(g) {
  const w = gearWeapon(g);
  if (w) return { t: w.id, n: w.count, base: CONTENT.weapons[w.id].name, write: (k) => (w.rest ? w.rest(k) : k > 1 ? `${g} x${k}` : String(g)) };
  const x = stackOf(g);
  return { ...x, t: token(kindOfName(x.base)) };
}
// Every plain thing a character holds: each name in `gear`, readied weapons, armour and Shield. A weapon, suit or Shield that both `gear` and the sheet's own list
// name is that listing (weapons.js, the mirrored weapon): its slot is a `mirror` and counts nothing of its own.
function thingsOf(sheet, gear) {
  const out = list(gear).map((g, at) => ({ ...named(g), where: 'gear', at, name: String(g) }));
  const carried = new Set(out.map((x) => x.t)), listed = new Set(list(sheet.gear).map((g) => named(g).t));
  const slot = (t, where) => { const mirror = carried.has(t) && listed.has(t); out.push({ t, where, n: mirror ? 0 : 1, mirror }); };
  for (const w of list(sheet.weapons)) slot(w, 'weapons');
  for (const k of ['armour', 'armourCarried']) if (typeof sheet[k] === 'string') slot(sheet[k], k);
  if (sheet.shield) slot(sheet.shield === true ? 'shield' : String(sheet.shield), 'shield');
  return out;
}
const tally = (xs, key, n = () => 1) => xs.reduce((m, x) => m.set(key(x), (m.get(key(x)) ?? 0) + n(x)), new Map());
const held = (sheet, gear) => tally(thingsOf(sheet, gear), (x) => x.t, (x) => x.n);
// Every spell a sheet holds: those it names (its lists and a spellbook's) and those its class, species and feats give. Not a scroll's, which is an item.
function spellsHeld(sheet) {
  const out = new Set(pickers(sheet).flatMap((p) => [...list(p.spells), ...list(p.book).map((x) => x?.id)]).filter((id) => typeof id === 'string'));
  try { for (const id of derive(sheet).record.spells ?? []) out.add(id); } catch { /* a sheet nothing can be worked out from: what it names */ }
  return out;
}
// The names of the spells `sheet` (a leaving copy, or the hero's own) holds that the hero did not arrive with. Homebrew names need its packs lent.
export function spellsLearned(came, sheet) {
  const had = spellsHeld(came.sheet);
  return [...spellsHeld(sheet)].filter((id) => !had.has(id)).map((id) => (own(CONTENT.spells, id) ? CONTENT.spells[id].name : id)).sort();
}
// What was gained here: { level: { from, to, xpFrom, xp }, coins: { now, came }, items: [{ key, name, qty?, what?, t?, pack? }] }. Of what is counted by name only what
// was added is gained: what is left of what was brought is never in it.
export function gainedSince(came, creature) {
  const items = [], had = tally(list(came.sheet.items), sameItem), now = list(creature.sheet.items), first = new Set(list(came.sheet.items).map((x) => `${x.id} ${sameItem(x)}`));
  for (const x of now) if (first.has(`${x.id} ${sameItem(x)}`) && had.get(sameItem(x)) > 0) had.set(sameItem(x), had.get(sameItem(x)) - 1);
  for (const x of now) {
    if (first.has(`${x.id} ${sameItem(x)}`)) continue;
    const k = sameItem(x);
    if (had.get(k) > 0) had.set(k, had.get(k) - 1);
    else items.push({ key: `item:${x.id}`, what: k, name: (own(CONTENT.items, x.item) && itemName(CONTENT.items[x.item], x)) || x.item, pack: x.item });
  }
  const old = held(came.sheet, came.gear), things = thingsOf(creature.sheet, creature.gear);
  for (const [t, n] of held(creature.sheet, creature.gear)) {
    const more = n - (old.get(t) ?? 0);
    if (more <= 0) continue;
    const pack = isName(t) && /^[a-z0-9-]+$/.test(t) ? { pack: t } : {};
    const rules = own(CONTENT.weapons, t) ? CONTENT.weapons[t] : own(CONTENT.armour, t) ? CONTENT.armour[t] : null;
    if (rules) for (let i = 1; i <= Math.min(more, 100); i++) items.push({ key: `thing:${t}#${i}`, t, qty: 1, name: rules.name, ...pack });
    else {
      const listings = things.filter((x) => x.where === 'gear' && x.t === t);
      const name = !old.get(t) && listings.length === 1 ? listings[0].name : listings.length ? (more > 1 ? `${listings[0].base} x${more}` : listings[0].base) : t;
      items.push({ key: `thing:${t}#1`, t, qty: more, name, ...pack });
    }
  }
  return {
    level: { from: levelOf(came.sheet), to: levelOf(creature.sheet), xpFrom: came.xp ?? 0, xp: creature.xp ?? 0 },
    coins: { now: { ...creature.coins }, came: { ...came.coins } },
    items,
  };
}
// The ticks the table's rule sets (`takeaway`), or the DM's own where given. A tick that names nothing gained is dropped.
export function takeTicks(rule, gained, given = null) {
  const all = rule !== 'level-only' && rule !== 'nothing', keys = gained.items.map((x) => x.key);
  if (!given) return { level: rule !== 'nothing', coins: all, items: all ? keys : [] };
  return { level: given.level === true, coins: given.coins === true, items: keys.filter((k) => list(given.items).includes(k)) };
}
// The copy that leaves: { ok, problems, sheet, coins, xp, stayed }. `stayed` names (pack ids) what was gained here and stays.
export function leavingCopy(came, creature, ticks) {
  const gained = gainedSince(came, creature), ticked = new Set(ticks.items), stays = gained.items.filter((x) => !ticked.has(x.key));
  const sheet = structuredClone(ticks.level ? creature.sheet : came.sheet);
  const gone = new Set(stays.map((x) => x.key));
  const items = list(creature.sheet.items).filter((x) => !gone.has(`item:${x.id}`)).map((x) => structuredClone(x));
  delete sheet.items; delete sheet.attuning;
  if (items.length) sheet.items = items;
  // Plain things: take out as many of each kind as stay, from what is put away first.
  const drop = tally(stays.filter((x) => x.t !== undefined), (x) => x.t, (x) => x.qty), dropped = new Set(drop.keys());
  const things = thingsOf(creature.sheet, creature.gear);
  for (const where of ['gear', 'armourCarried', 'weapons', 'armour', 'shield']) for (const x of things) {
    if (x.where !== where) continue;
    x.gone = Math.min(x.n, drop.get(x.t) ?? 0);
    if (x.gone) drop.set(x.t, drop.get(x.t) - x.gone);
  }
  // A mirrored slot goes with its listing.
  for (const x of things) if (x.mirror && dropped.has(x.t) && !things.some((g) => g.where === 'gear' && g.t === x.t && g.n > g.gone)) x.gone = 1;
  const weapons = things.filter((x) => x.where === 'weapons' && !x.gone).map((x) => x.t);
  const gear = things.filter((x) => x.where === 'gear').map((x) => {
    // One readied beside one listed, where the sheet's own list did not name it: the leaving list counts both, since from here on the listing stands for the readied one.
    const spare = things.filter((y) => y.where !== 'gear' && !y.mirror && !y.gone && y.t === x.t && things.find((g) => g.where === 'gear' && g.t === x.t) === x).length;
    const left = x.n - x.gone + spare;
    return !left ? null : left === x.n ? x.name : x.write(left);
  }).filter((g) => g !== null);
  for (const [k, v] of [['weapons', weapons], ['gear', gear]]) { delete sheet[k]; if (v.length || Array.isArray(creature.sheet[k])) sheet[k] = v; }
  for (const k of ['armour', 'armourCarried', 'shield', 'shieldStowed']) {
    delete sheet[k];
    if (creature.sheet[k] !== undefined && !things.some((x) => x.where === (k === 'shieldStowed' ? 'shield' : k) && x.gone)) sheet[k] = creature.sheet[k];
  }
  delete sheet.copying;      // a request waiting on this table's DM (stage SS5), no part of the character
  // Training in armour is a DM's grant at this table.
  if (came.sheet.trainedArmour === undefined) delete sheet.trainedArmour;
  // Unticked: what is held goes whole when it is worth no more than what was brought (change in smaller coins is not lost), else as much as was brought.
  const coins = {}, over = ticks.coins ? 0 : purseCp(creature.coins) - purseCp(came.coins), from = over > 0 ? came.coins : creature.coins;
  for (const k of COINS) if (from?.[k] > 0) coins[k] = from[k];
  const problems = validate(sheet);
  return { ok: !problems.length, problems, sheet, coins, ...(over > 0 && { coinsStay: change(over) }), xp: (ticks.level ? creature.xp : came.xp) ?? 0, stayed: stays.filter((x) => x.pack).map((x) => x.pack) };
}
// What of a file was stood in for when it was admitted (the playing copy), for the file it goes home in: the subclass or species a table did not have.
export function standInsMade(file, played) {
  const filed = file.sheet, carried = Object.values(file.homebrew?.bundle ?? {}).flat();
  const out = [], said = (id) => standInName(carried.find((e) => e.id === id)?.name ?? id);
  for (const h of holders(played)) {
    const was = holders(filed).find((x) => x.class === h.class);
    if (was?.subclass && h.subclass && was.subclass !== h.subclass) out.push({ what: 'subclass', name: said(was.subclass), id: h.subclass, class: h.class });
  }
  const a = filed.species?.id, z = played.species?.id;
  if (a && a !== z) out.push({ what: 'species', name: said(a), ...(z && { id: z }) });
  return out;
}
