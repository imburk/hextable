// The character file: what travels between tables (docs/specs/portable-characters.md, Decision 1; stage P2).
//
// `parseCharacterFile(text)` reads a file somebody sent, which is never trusted: size first, then a bounded walk, then every key and value against a closed
// list. A file that fails is refused whole, with the reasons. What it does not say is whether the character can be played at a table (compat.js) or what its
// history is worth (lineage.js, `verifyChain`): a sheet that names content this table lacks is a good file. `characterFile(parts)` makes one, by the same rules.
// Pure: no storage, no clock, no key; the caller gives the `cid` and every day.
import { hashOf } from './content/packs.js';
import { HOMEBREW_LIMITS, nameProblem } from './content/schema.js';
import { HB_ID, validate } from './derive.js';
import { BORN_HOW, historyProblem, isCid, isDay, plainProblem } from './lineage.js';
import { COINS } from './market.js';

export const CHARACTER_FORMAT = 'hextable-character';
export const CHARACTER_EXT = '.hextable-character.json';
// The kinds of homebrew a character may carry (homebrew.md, Decision 4), each with the kind the linter knows it as.
export const CARRY_KINDS = Object.freeze({ spells: 'spells', items: 'items', weapons: 'weapons', armour: 'armour', feats: 'feats', subclasses: 'subclasses', species: 'species', companions: 'monsters' });
// The size guard for carried homebrew. It protects the server and nothing else: no honest character is near it.
export const HOMEBREW_CARRY = Object.freeze({ fileBytes: 192 * 1024, bundleBytes: 96 * 1024, entries: 48, problems: 10 });
// `bytes` is everything but the bundle. `coin` is the most of one kind of coin.
export const FILE_LIMITS = Object.freeze({ bytes: 96 * 1024, sheet: 20000, edits: 200, editFields: 30, packs: 8, homebrew: 200, parked: 200, coin: 10000000 });
// What a Fantasy Grounds import had to stand in for (#2267): { what, name (on the sheet, '' when it names none), id (the stand-in's; none when nothing stands in), class }.
// It is the file's word and proves nothing: compat.js says only what the sheet itself bears out, and only as text.
export const STAND_IN_LIMITS = Object.freeze({ count: 16, name: 60 });
export const STAND_IN_KINDS = Object.freeze(['subclass', 'species', 'lineage']);
export const PARKED_KINDS = Object.freeze(['spell', 'item', 'weapon', 'armour', 'feat', 'subclass', 'species', 'companion', 'coins']);
// How long a sheet's lists may be, checked before anything works through the sheet: no character needs more, and what a table works out about a sheet costs
// more than its length. `nodes` counts every field and list entry there is in it.
export const SHEET_SHAPE = Object.freeze({ classes: 12, list: 100, book: 300, nodes: 1500 });
export const TABLE_PACK_ONLY = 'that belongs in a table pack, ask the DM to add it';

const TOP = ['format', 'v', 'cid', 'sheet', 'born', 'blocks', 'edits', 'keys', 'needs', 'parked', 'coins', 'homebrew', 'standIns'];
const PACK = /^[a-z0-9]+(-[a-z0-9]+)*$/, HASH = /^[0-9a-f]{64}$/;
const isRec = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const whole = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;
const only = (x, keys) => isRec(x) && Object.keys(x).every((k) => keys.includes(k));
const kebab = (x, most) => typeof x === 'string' && x.length <= most && PACK.test(x);
const bytes = (s) => new TextEncoder().encode(s).length;
const thousands = (n) => n.toLocaleString('en');

// The hash of one homebrew entry, as `needs.homebrew` lists it: SHA-256 of its canonical JSON.
export const entryHash = (entry) => hashOf(entry);
export const isName = (x) => typeof x === 'string' && x.length > 0 && x.length <= HOMEBREW_LIMITS.name && !nameProblem(x);

export function coinsProblem(c) {
  if (!isRec(c)) return 'Its coins are not a record.';
  for (const k of Object.keys(c)) {
    if (!COINS.includes(k)) return `Its coins have a kind there is none of: "${k.slice(0, 30)}".`;
    if (!whole(c[k], 0, FILE_LIMITS.coin)) return `Its ${k.toUpperCase()} is not a whole number from 0 to ${thousands(FILE_LIMITS.coin)}.`;
  }
  return null;
}
const isParked = (p) => isRec(p) && (p.kind === 'coins' ? only(p, ['kind', 'coins']) && coinsProblem(p.coins) === null
  : PARKED_KINDS.includes(p.kind) && only(p, ['kind', 'id', 'name']) && kebab(p.id, 120) && isName(p.name));

// A name off somebody's sheet, made fit to keep and to show: no control or direction characters, one space between words, cut short.
export const standInName = (x) => Array.from(String(x ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, STAND_IN_LIMITS.name).join('').trim();
const isStandIn = (x) => only(x, ['what', 'name', 'id', 'class']) && STAND_IN_KINDS.includes(x.what) && typeof x.name === 'string' && x.name === standInName(x.name)
  && (x.id === undefined ? x.what === 'species' : kebab(x.id, 120)) && (x.what === 'subclass' ? kebab(x.class, 40) : x.class === undefined);
export const standInsProblem = (list) => (Array.isArray(list) && list.length <= STAND_IN_LIMITS.count && list.every(isStandIn) ? null
  : `What it stands in for is not a list of ${STAND_IN_LIMITS.count} or fewer { what, name, id?, class? }.`);

function shapeProblem(sheet) {
  const stack = [['', sheet]];
  let nodes = 0;
  while (stack.length) {
    const [name, v] = stack.pop();
    if (v === null || typeof v !== 'object') continue;
    const kids = Object.entries(v);
    nodes += kids.length;
    if (nodes > SHEET_SHAPE.nodes || (Array.isArray(v) && v.length > (name === 'classes' ? SHEET_SHAPE.classes : name === 'book' ? SHEET_SHAPE.book : SHEET_SHAPE.list))) return 'Its sheet lists more than a character can have.';
    stack.push(...kids);
  }
  return null;
}

function bundleProblems(homebrew) {
  if (!only(homebrew, ['bundle']) || !isRec(homebrew.bundle)) return ['Its homebrew is not { bundle }.'];
  const bundle = homebrew.bundle, bad = [], seen = new Set();
  let n = 0;
  for (const k of Object.keys(bundle)) {
    if (!Object.hasOwn(CARRY_KINDS, k)) { bad.push(`Its homebrew has "${k.slice(0, 30)}": ${TABLE_PACK_ONLY}.`); continue; }
    if (!Array.isArray(bundle[k])) { bad.push(`Its homebrew ${k} are not a list.`); continue; }
    n += bundle[k].length;
    if (n > HOMEBREW_CARRY.entries) return [...bad, `It carries more than ${HOMEBREW_CARRY.entries} pieces of homebrew.`];
    for (const e of bundle[k]) {
      if (!isRec(e) || typeof e.id !== 'string' || e.id.length > HOMEBREW_LIMITS.string || !HB_ID.test(e.id)) bad.push(`A piece of its homebrew ${k} has no homebrew id.`);
      else if (seen.has(e.id)) bad.push(`It carries "${e.id}" twice.`);
      else seen.add(e.id);
    }
  }
  if (bad.length) return bad;
  // The walk is bounded before the text is made: a deep value would overflow the stack of JSON.stringify.
  const deep = plainProblem(bundle, { depth: HOMEBREW_LIMITS.depth + 8, nodes: 100000, fractions: true });
  if (deep) return [`Its homebrew cannot be read. ${deep}`];
  return bytes(JSON.stringify(bundle)) > HOMEBREW_CARRY.bundleBytes ? [`Its homebrew is over ${HOMEBREW_CARRY.bundleBytes / 1024} KB.`] : [];
}

// What is wrong with a file as an object, as plain sentences ([] when it is whole).
function fileProblems(o) {
  if (!isRec(o)) return ['That is not a character file: it should hold one record.'];
  if (o.format !== CHARACTER_FORMAT) return [`That is not a Hextable character file (its format is not "${CHARACTER_FORMAT}").`];
  if (o.v !== 1) return ['This version reads character files of version 1 only.'];
  const bad = [], say = (m) => bad.push(m);
  for (const k of Object.keys(o)) if (!TOP.includes(k)) say(`The file has a field it should not: "${k.slice(0, 30)}".`);
  const { homebrew, ...rest } = o, deep = plainProblem(rest);
  if (deep) return [...bad, `The file cannot be read. ${deep}`];
  if (bytes(JSON.stringify(rest)) > FILE_LIMITS.bytes) return [...bad, `The character and its history are over ${FILE_LIMITS.bytes / 1024} KB.`];
  if (!isCid(o.cid)) say('Its id (cid) is missing or is not 16 to 32 letters, digits, - or _.');
  if (!isRec(o.sheet)) say('It has no sheet.');
  else if (JSON.stringify(o.sheet).length > FILE_LIMITS.sheet) say(`Its sheet is over ${thousands(FILE_LIMITS.sheet)} letters.`);
  else if (shapeProblem(o.sheet)) say(shapeProblem(o.sheet));
  else {
    // Only the sheet's fields are judged here (`validate` names a stranger first); what the sheet says is for the table to weigh.
    let said = []; try { said = validate(o.sheet); } catch { say('Its sheet cannot be read.'); }
    for (const m of said) if (m.endsWith('is not something a sheet has.')) say(`Its sheet: ${m.slice(0, 200)}`);
  }
  if (!only(o.born, ['level', 'how', 'by', 'adjusted']) || !whole(o.born.level, 1, 20) || !BORN_HOW.includes(o.born.how) || !['self', 'table'].includes(o.born.by)
    || (o.born.adjusted !== undefined && !whole(o.born.adjusted, 0, 999))) say('Its "born" record (the level it was created at, and how) is missing or wrong.');
  const hist = historyProblem(o.blocks, o.keys);
  if (hist) say(hist);
  if (!Array.isArray(o.edits) || o.edits.length > FILE_LIMITS.edits) say(`Its list of edits is not a list of ${FILE_LIMITS.edits} or fewer.`);
  else if (!o.edits.every((e) => only(e, ['at', 'fields']) && isDay(e.at) && Array.isArray(e.fields) && e.fields.length <= FILE_LIMITS.editFields && e.fields.every((x) => typeof x === 'string' && /^[a-zA-Z]{1,24}$/.test(x)))) say('An entry in its edits is not { at: a date, fields: [names] }.');
  const n = o.needs;
  if (!only(n, ['packs', 'homebrew']) || !Array.isArray(n.packs) || !Array.isArray(n.homebrew) || n.packs.length > FILE_LIMITS.packs || n.homebrew.length > FILE_LIMITS.homebrew
    || !n.packs.every((p) => only(p, ['id', 'version']) && kebab(p.id, HOMEBREW_LIMITS.name) && whole(p.version, 1, 1e9))
    || !n.homebrew.every((p) => only(p, ['id', 'pack', 'hash']) && kebab(p.id, HOMEBREW_LIMITS.string) && HB_ID.test(p.id) && kebab(p.pack, HOMEBREW_LIMITS.name) && typeof p.hash === 'string' && HASH.test(p.hash))
    || new Set(n.homebrew.map((p) => p.id)).size !== n.homebrew.length) say('What it needs is not { packs: [{ id, version }], homebrew: [{ id, pack, hash }] }, each homebrew id once.');
  if (!Array.isArray(o.parked) || o.parked.length > FILE_LIMITS.parked || !o.parked.every(isParked)) say('What it left aside (parked) is not a list of { kind, id, name } and { kind: "coins", coins }.');
  if (o.coins !== undefined) { const c = coinsProblem(o.coins); if (c) say(c); }
  if (o.standIns !== undefined && standInsProblem(o.standIns)) say(standInsProblem(o.standIns));
  if (homebrew !== undefined) bad.push(...bundleProblems(homebrew));
  return bad;
}

const refused = (problems) => ({ ok: false, problems: problems.slice(0, HOMEBREW_CARRY.problems), file: null });

// Reads the text of a file. Never throws. { ok, problems, file }.
export function parseCharacterFile(text) {
  if (typeof text !== 'string') return refused(['That is not a text file.']);
  if (text.length > HOMEBREW_CARRY.fileBytes || bytes(text) > HOMEBREW_CARRY.fileBytes) return refused([`That file is over ${HOMEBREW_CARRY.fileBytes / 1024} KB, more than a character file can be.`]);
  let o;
  try { o = JSON.parse(text); } catch { return refused(['That is not a character file: it is not JSON.']); }
  try { const bad = fileProblems(o); return bad.length ? refused(bad) : { ok: true, problems: [], file: o }; } catch { return refused(['That file could not be read.']); }
}
// A file from its parts; what is left out is empty. { ok, problems, file }, the file a copy of its own.
export function characterFile({ cid, sheet, born, blocks = [], edits = [], keys = {}, needs = { packs: [], homebrew: [] }, parked = [], coins, bundle, standIns }) {
  let text;
  try {
    text = JSON.stringify({ format: CHARACTER_FORMAT, v: 1, cid, sheet, born, blocks, edits, keys, needs, parked, ...(coins !== undefined ? { coins } : {}), ...(bundle !== undefined ? { homebrew: { bundle } } : {}), ...(standIns !== undefined ? { standIns } : {}) });
  } catch { return refused(['That is not plain data.']); }
  return parseCharacterFile(text);
}
export const characterFileText = (file) => JSON.stringify(file);
