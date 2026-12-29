// My characters (issue #308; docs/specs/portable-characters.md, Decision 1, option C): a list of characters kept in this browser,
// each one a character file the player can export and import, and the lobby's party step for a solo game. The first slice only:
// nothing here makes keys or signs blocks (a file's own are kept, for the level meter, levelmeter.js), and nothing here decides a rule. A sheet is the `derive.js` sheet; `validate` says
// whether the engine would play it, and every file and every stored entry is checked with it before it is used (a file is never trusted).
// The top half of this module is pure (no page, no storage) so a test can run it; `initMyCharacters` is the part that draws.
import { validate, classesOf, levelOf, derive, mod } from './shared/derive.js';
import { scoresLine } from './shared/scores.js';
import { PREGENS, CONTENT } from './shared/content/index.js';
import { pack } from './shared/content/srd52/pack.js';
import { openBuild } from './buildsheet.js';
import { startBar } from './startflow.js';
import { initImport } from './importfg.js';
import { historyProblem, verifyChain } from './shared/lineage.js';
import { parseCharacterFile, coinsProblem, standInsProblem, entryHash, isName, CARRY_KINDS, TABLE_PACK_ONLY, HOMEBREW_CARRY } from './shared/characterfile.js';
import { gateBundle, namedBy, NOT_THIS_CHARACTERS } from './shared/compat.js';
import { HOMEBREW_LIMITS } from './shared/content/schema.js';
import { levelMeter, meterModel, drawModel } from './levelmeter.js';

// Where My characters is reached from in the lobby (the party step of a new solo game): the first name of every trail on these pages.
export const ROOT = 'New solo game';

// What a party and a character may be, in one place so it can change (the owner asked for "some limits").
export const LIMITS = { partyMin: 1, partyMax: 6, levelMin: 1, levelMax: 20, saved: 20, fileBytes: 96 * 1024, edits: 50 };
export const KEY = 'hextable.characters';          // the list, in localStorage
export const PARTY_KEY = 'hextable.party';          // the lobby's last party: { count, picks }
export const FORMAT = 'hextable-character';
export const FILE_EXT = '.hextable-character.json';
const TOP = ['format', 'v', 'cid', 'sheet', 'born', 'blocks', 'edits', 'keys', 'needs', 'parked', 'coins', 'homebrew', 'standIns'];
const HOW = ['built', 'imported-fgxml', 'typed', 'pregen', 'table'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CID = /^[A-Za-z0-9_-]{16,32}$/;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// A character's own id: 16 random bytes, base64url. It names the character, not a person.
export function newCid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const today = () => new Date().toISOString().slice(0, 10);

// Why a sheet cannot be played here ([] if it can): the engine's `validate` (which allows only SRD content and only the fields a sheet has),
// then the limits of this screen.
export function sheetProblems(sheet) {
  const bad = validate(sheet);
  if (bad.length) return bad;
  const n = levelOf(sheet);
  return n >= LIMITS.levelMin && n <= LIMITS.levelMax ? [] : [`A character here is level ${LIMITS.levelMin} to ${LIMITS.levelMax}.`];
}
// The classes alone, "Fighter" or "Fighter / Wizard", for "level 3 Fighter".
export const classNames = (sheet) => classesOf(sheet).map((k) => k.c?.name ?? '?').join(' / ');
export const classLine = (sheet) => classesOf(sheet).map((k) => `${k.c?.name ?? '?'} ${k.level}`).join(' / ');
export const levelLine = (f) => `${classLine(f.sheet)}${f.born.level === levelOf(f.sheet) ? `, created at level ${f.born.level}` : `, created at level ${f.born.level}, now ${levelOf(f.sheet)}`}`;

// A sheet read in plain words, for a DM who is asked to let it in (#757): [label, text] lines, from the sheet and what `derive` says of it. Nothing is decided here.
export function readSheet(sheet) {
  const lines = [['Class', classLine(sheet) || '?']];
  let r = null; try { r = derive(sheet).record; } catch { /* a sheet derive cannot work out is read from what it holds */ }
  // A species is `{ id, lineage?, ... }` since SP1 (an old sheet may hold a plain name): its name, and its lineage's (#1038, DEBT T125).
  if (sheet.species) {
    const at = typeof sheet.species === 'string' ? { id: sheet.species } : sheet.species, sp = CONTENT.species?.[at.id];
    const lin = at.lineage ? sp?.lineage?.options?.find((o) => o.id === at.lineage)?.name ?? at.lineage : null;
    lines.push(['Species', `${sp?.name ?? at.id}${lin ? ` (${lin})` : ''}`]);
  }
  if (sheet.background) lines.push(['Background', String(sheet.background)]);
  if (r) lines.push(['The numbers', `${r.hp} Hit Points, Armor Class ${r.ac}, Speed ${r.speed} ft`]);
  const a = r?.abil ?? sheet.abilities;
  if (a) lines.push(['Ability scores', ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((k) => `${k.toUpperCase()} ${a[k]} (${mod(a[k]) >= 0 ? '+' : ''}${mod(a[k])})`).join(', ')]);
  const rolled = scoresLine(sheet); if (rolled) lines.push(['How the scores were made', rolled]);
  for (const [label, v] of [['Skills', sheet.skills], ['Feats', (sheet.feats ?? []).map((f) => f.id ?? f)], ['Weapons', sheet.weapons], ['Spells', sheet.spells]]) if (Array.isArray(v) && v.length) lines.push([label, v.join(', ')]);
  if (sheet.armour) lines.push(['Armor', `${sheet.armour}${sheet.shield ? ', Shield' : ''}`]);
  lines.push(['History', 'None. This is a character from the player\'s own device; nothing vouches for how it was made.']);
  return lines;
}
// A character file for a sheet. `how` is how it came to be; `level` is the level it was created at.
export function makeFile(sheet, { how = 'built', cid = newCid(), level = levelOf(sheet), standIns } = {}) {
  return { format: FORMAT, v: 1, cid, sheet: structuredClone(sheet), born: { level, how, by: 'self' }, blocks: [], edits: [], keys: {}, needs: { packs: [{ id: pack.id, version: pack.version }], homebrew: [] }, parked: [], ...(standIns?.length && { standIns: structuredClone(standIns) }) };
}
// Does the sheet name anything homebrew? Such a file is one this device may not be able to judge, with or without the pieces themselves.
export function namesHomebrew(sheet) { try { return namedBy(sheet).some((x) => x.id.startsWith('hb-')); } catch { return false; } }
export const isCarried = (f) => f.homebrew !== undefined || namesHomebrew(f.sheet);
// A file that carries or names homebrew is checked as the server checks one (`parseCharacterFile`): this device's rules do not hold its pieces, so the sheet is not asked
// to be playable here, only to be a sheet these screens can read. The table it is offered to judges it.
function carriedProblems(file) {
  const r = parseCharacterFile(JSON.stringify(file));
  if (!r.ok) return r.problems;
  const { sheet } = file;
  try {
    const n = levelOf(sheet); classLine(sheet); readSheet(sheet);
    if (typeof sheet.name === 'string' && sheet.name.trim() && sheet.name.length <= 40 && n >= LIMITS.levelMin && n <= LIMITS.levelMax) return [];
  } catch { /* said below */ }
  return ['Its name or its level cannot be read.'];
}
// Why a file cannot be kept here or offered to a DM ([] if it can).
export const fileProblems = (f) => (isCarried(f) ? carriedProblems(f) : sheetProblems(f.sheet));
// What a file holds besides the sheet and its record, which every copy of it keeps.
const held = (f) => structuredClone({ ...(f.coins !== undefined && { coins: f.coins }), ...(f.homebrew !== undefined && { homebrew: f.homebrew }), ...(isCarried(f) && { needs: f.needs }), ...(f.standIns !== undefined && { standIns: f.standIns }) });
// The level meter's model of a file whose sheet may not be judged by these rules: what the sheet has wrong is not said as the history not adding up.
export const meterApart = (file) => verifyChain(file).then((r) => meterModel(file, { ...r, consistent: r.consistent || r.problems.every((p) => p.startsWith('The sheet cannot be played here')) }));

export const fileName = (f) => `${(f.sheet.name || 'character').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'character'}${FILE_EXT}`;
// Indented to be read, unless that would make a file too large to come back in (a long history, or carried homebrew at its limit).
export function fileText(f) {
  const text = JSON.stringify(f, null, 1);
  return f.homebrew || new TextEncoder().encode(text).length > LIMITS.fileBytes ? JSON.stringify(f) : text;
}

// Read the text of a file the player chose. Never throws. { ok, problems, notes, file }: `file` is rebuilt from the parts that were checked, so
// nothing else in the text is carried along. Signed blocks and keys of the shape lineage.js writes are kept, for the level meter to read; anything
// else in their place is dropped and a note says so. Nothing here checks a signature.
export function parseFile(text) {
  const bad = [], notes = [];
  if (typeof text !== 'string') return { ok: false, problems: ['That is not a text file.'], notes, file: null };
  const size = new TextEncoder().encode(text).length, tooBig = (most) => ({ ok: false, problems: [`That file is over ${most / 1024} KB, more than a character file can be.`], notes, file: null });
  if (size > HOMEBREW_CARRY.fileBytes) return tooBig(HOMEBREW_CARRY.fileBytes);
  let o;
  try { o = JSON.parse(text); } catch { return { ok: false, problems: ['That is not a character file: it is not JSON.'], notes, file: null }; }
  if (!isObj(o)) return { ok: false, problems: ['That is not a character file: it should hold one record.'], notes, file: null };
  if (o.homebrew === undefined && size > LIMITS.fileBytes) return tooBig(LIMITS.fileBytes);       // only carried homebrew makes a file larger
  if (o.format !== FORMAT) return { ok: false, problems: [`That is not a Hextable character file (its format is not "${FORMAT}").`], notes, file: null };
  if (o.v !== 1) return { ok: false, problems: [`This version reads character files of version 1; this one says ${JSON.stringify(o.v)}.`], notes, file: null };
  for (const k of Object.keys(o)) if (!TOP.includes(k)) bad.push(`The file has a field it should not: "${k.slice(0, 30)}".`);
  if (typeof o.cid !== 'string' || !CID.test(o.cid)) bad.push('Its id (cid) is missing or is not 16 to 32 letters, digits, - or _.');
  if (!isObj(o.sheet)) bad.push('It has no sheet.');
  else if (!isCarried(o)) for (const p of sheetProblems(o.sheet).slice(0, 4)) bad.push(`The sheet cannot be played: ${p}`);
  if (o.coins !== undefined && coinsProblem(o.coins)) bad.push(coinsProblem(o.coins));
  if (o.standIns !== undefined && standInsProblem(o.standIns)) bad.push(standInsProblem(o.standIns));
  const b = o.born;
  if (!isObj(b) || !Number.isInteger(b.level) || b.level < LIMITS.levelMin || b.level > LIMITS.levelMax || !HOW.includes(b.how) || !['self', 'table'].includes(b.by)) bad.push('Its "born" record (the level it was created at, and how) is missing or wrong.');
  const edits = [];
  if (o.edits !== undefined) {
    if (!Array.isArray(o.edits) || o.edits.length > 200) bad.push('Its list of edits is not a list of 200 or fewer.');
    else for (const e of o.edits) {
      if (isObj(e) && typeof e.at === 'string' && DAY.test(e.at) && Array.isArray(e.fields) && e.fields.length <= 30 && e.fields.every((x) => typeof x === 'string' && /^[a-zA-Z]{1,24}$/.test(x))) edits.push({ at: e.at, fields: [...e.fields] });
      else { bad.push('An entry in its edits is not { at: a date, fields: [names] }.'); break; }
    }
  }
  if (bad.length) return { ok: false, problems: bad, notes, file: null };
  const blocks = o.blocks ?? [], keys = o.keys ?? {}, signed = !historyProblem(blocks, keys) && blocks.length > 0;
  if (!signed && (o.blocks?.length || Object.keys(keys).length)) notes.push('The signed records in the file could not be read and were left out.');
  // With no signed record, "a table made this" is only the file's say. With one, the meter holds the file's word to it.
  if (!signed && b.by === 'table') notes.push('The file says a table made this character. Nothing signed says so, so it counts as made by the player.');
  const file = makeFile(o.sheet, { how: b.how, cid: o.cid, level: b.level });
  if (signed) { file.blocks = structuredClone(blocks); file.keys = structuredClone(keys); file.born.by = b.by; }
  file.edits = edits.slice(-LIMITS.edits);
  if (o.coins !== undefined) file.coins = structuredClone(o.coins);
  if (o.standIns?.length) file.standIns = structuredClone(o.standIns);
  if (isCarried(o)) {
    Object.assign(file, structuredClone({ ...(o.homebrew !== undefined && { homebrew: o.homebrew }), needs: o.needs ?? file.needs }));
    const why = carriedProblems(file);
    if (why.length) return { ok: false, problems: why, notes, file: null };
  }
  return { ok: true, problems: [], notes, file };
}

// The names of the sheet fields that differ between two sheets (the edit record names fields, never values).
export const changedFields = (a, z) => [...new Set([...Object.keys(a), ...Object.keys(z)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(z[k])).sort();

// ---------- the list: pure operations; each gives { ok, list } or { ok: false, error } and never changes the list it was given ----------
const full = () => `My characters holds ${LIMITS.saved}. Delete one first.`;
export function addFile(list, file) {
  if (list.some((f) => f.cid === file.cid)) return { ok: false, error: `${list.find((f) => f.cid === file.cid).sheet.name} is already in My characters (the same character id). Delete that one first to bring this one in, or duplicate it to keep both.` };
  if (list.length >= LIMITS.saved) return { ok: false, error: full() };
  return { ok: true, list: [...list, file] };
}
export const removeFile = (list, cid) => ({ ok: true, list: list.filter((f) => f.cid !== cid) });
export function renameFile(list, cid, name, day = today()) {
  const n = String(name ?? '').trim(), f = list.find((x) => x.cid === cid);
  if (!f) return { ok: false, error: 'That character is not in the list.' };
  const sheet = { ...f.sheet, name: n }, bad = fileProblems({ ...f, sheet });
  if (bad.length) return { ok: false, error: bad[0] };
  return n === f.sheet.name ? { ok: true, list } : { ok: true, list: list.map((x) => (x === f ? { ...f, sheet, edits: [...f.edits, { at: day, fields: ['name'] }].slice(-LIMITS.edits) } : x)) };
}
export function editFile(list, cid, sheet, day = today()) {
  const f = list.find((x) => x.cid === cid);
  if (!f) return { ok: false, error: 'That character is not in the list.' };
  const bad = sheetProblems(sheet);
  if (bad.length) return { ok: false, error: bad[0] };
  const fields = changedFields(f.sheet, sheet);
  return { ok: true, list: list.map((x) => (x === f ? { ...f, sheet: structuredClone(sheet), edits: fields.length ? [...f.edits, { at: day, fields }].slice(-LIMITS.edits) : f.edits } : x)) };
}
// The build screen saves a whole sheet: not over one that changed (another window, a send-off) since it was opened on `was`.
export function editUnchanged(list, was, sheet, day) {
  const now = list.find((x) => x.cid === was.cid);
  if (now && JSON.stringify(now.sheet) !== JSON.stringify(was.sheet)) return { ok: false, error: `${now.sheet.name} changed while you were editing. Nothing was saved: go back and edit again.` };
  return editFile(list, was.cid, sheet, day);
}
// A copy is a different character: a new id, a name that says so, nothing carried of the edits.
export function duplicateFile(list, cid, mk = newCid) {
  const f = list.find((x) => x.cid === cid);
  if (!f) return { ok: false, error: 'That character is not in the list.' };
  const name = `${f.sheet.name.slice(0, 33)} (copy)`.slice(0, 40);
  return addFile(list, { ...makeFile({ ...f.sheet, name }, { how: f.born.how, cid: mk(), level: f.born.level }), ...held(f) });
}

// ---------- the homebrew a character carries (stage P11; docs/specs/homebrew.md, Decision 4) ----------
// The player adds pieces from a pack file they hold. Nothing is judged by rules of this file's own: the shape and the size guard are
// `parseCharacterFile`'s, and whether a piece may be carried is `gateBundle`'s. Each gives a new file and never changes the one it was given.
const KIND_WORDS = { spells: 'spell', items: 'magic item', weapons: 'weapon', armour: 'armor', feats: 'feat', subclasses: 'subclass', species: 'species', companions: 'companion' };
const listOf = (x) => (Array.isArray(x) ? x : []);
// The other ids a piece names, its own words aside. Walked without recursion: a pack file is not trusted, and may be nested past the stack.
function refsIn(entry) {
  const out = new Set(), stack = [entry];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') out.add(v);
    else if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['text', 'name', 'manual', 'source'].includes(k)) stack.push(x);
  }
  out.delete(entry.id);
  return out;
}
const carried = (file) => Object.keys(CARRY_KINDS).flatMap((k) => listOf(file.homebrew?.bundle?.[k]).map((e) => ({ section: k, kind: KIND_WORDS[k], id: e.id, name: isName(e.name) ? e.name : e.id })));
export const carriedPieces = carried;
export function roomLeft(file) {
  const used = file.homebrew ? new TextEncoder().encode(JSON.stringify(file.homebrew.bundle)).length : 0;
  return { pieces: Math.max(0, HOMEBREW_CARRY.entries - carried(file).length), most: HOMEBREW_CARRY.entries, kb: Math.max(0, Math.floor((HOMEBREW_CARRY.bundleBytes - used) / 1024)), mostKb: HOMEBREW_CARRY.bundleBytes / 1024 };
}
// Reads the text of a pack file the player chose. { ok: true, pack: { id, name }, pieces: [{ section, kind, id, name, entry }] } or { ok: false, error }. Never throws.
export function readPack(text) {
  const no = (error) => ({ ok: false, error });
  if (typeof text !== 'string' || text.length > HOMEBREW_LIMITS.packBytes) return no(`That file is over ${HOMEBREW_LIMITS.packBytes / 1024} KB, more than a homebrew pack can be.`);
  let o; try { o = JSON.parse(text); } catch { return no('That is not a homebrew pack file.'); }
  if (!isObj(o) || o.format !== 'hextable-pack' || !isObj(o.pack) || typeof o.pack.id !== 'string') return no('That is not a homebrew pack file.');
  const pieces = [];
  for (const [key, list] of Object.entries(o)) {
    if (['format', 'v', 'pack'].includes(key) || !Array.isArray(list)) continue;
    const section = key === 'monsters' ? 'companions' : key;                      // a monster can only be carried as a companion
    for (const entry of list) if (isObj(entry) && typeof entry.id === 'string') pieces.push({ section, kind: key === 'monsters' ? 'creature' : Object.hasOwn(KIND_WORDS, section) ? KIND_WORDS[section] : 'table rule', id: entry.id, name: isName(entry.name) ? entry.name : entry.id.slice(0, 60), entry });
    if (pieces.length > HOMEBREW_LIMITS.entries) return no(`That pack holds more than ${HOMEBREW_LIMITS.entries} pieces.`);
  }
  return { ok: true, pack: { id: o.pack.id, name: isName(o.pack.name) ? o.pack.name : o.pack.id.slice(0, 60) }, pieces };
}
// The ids of a pack's pieces that are this character's: named by the sheet, or by a piece that is. For the order of the list and a hint; the gate decides.
export function ownIds(file, pieces) {
  let named = []; try { named = namedBy(file.sheet); } catch { /* none */ }
  const mine = new Set(named.map((x) => x.id));
  const refs = new Map([...pieces.map((p) => p.entry), ...Object.values(file.homebrew?.bundle ?? {}).flat()].map((e) => [e.id, refsIn(e)]));
  const byId = new Set(pieces.map((p) => p.id)), queue = [...refs.keys()].filter((id) => mine.has(id));
  while (queue.length) for (const id of refs.get(queue.pop()) ?? []) if (byId.has(id) && !mine.has(id)) { mine.add(id); queue.push(id); }
  return mine;
}
// Adds one piece of a read pack to the file's bundle, with the pieces of that pack it names (a subclass and the spells it grants are judged together, or neither
// passes), and lists them in what the file needs. { ok, file, added: [the names that came with it] } or { ok: false, error } (a sentence).
export function attachPiece(file, read, id) {
  const piece = read.pieces.find((p) => p.id === id), no = (why) => ({ ok: false, error: `${piece?.name ?? 'That piece'} was not added: ${why}.` });
  if (!piece) return no('it is not in that pack');
  if (!Object.hasOwn(CARRY_KINDS, piece.section)) return no(TABLE_PACK_ONLY);
  const have = new Set(carried(file).map((p) => p.id));
  if (have.has(id)) return no('the character already carries it');
  try {
    const byId = new Map(read.pieces.map((p) => [p.id, p])), group = [piece], taken = new Set([id]);
    for (const p of group) for (const x of refsIn(p.entry)) {
      const q = byId.get(x);
      if (q && !taken.has(x) && !have.has(x) && Object.hasOwn(CARRY_KINDS, q.section)) { taken.add(x); group.push(q); }
    }
    const bundle = { ...file.homebrew?.bundle }, needs = file.needs?.homebrew ?? [];
    for (const p of group) bundle[p.section] = [...listOf(bundle[p.section]), p.entry];
    const listed = group.map((p) => needs.find((x) => x.id === p.id) ?? { id: p.id, pack: read.pack.id, hash: entryHash(p.entry) });
    const next = structuredClone({ ...file, homebrew: { bundle }, needs: { packs: file.needs?.packs ?? [], homebrew: [...needs.filter((x) => !taken.has(x.id)), ...listed] } });
    const whole = parseCharacterFile(JSON.stringify(next));
    if (!whole.ok) return { ok: false, error: `${piece.name} was not added. ${whole.problems[0]}` };
    const judged = new Map(gateBundle(next).map((p) => [p.id, p]));
    const bad = group.find((p) => !judged.get(p.id)?.ok);
    if (!bad) return { ok: true, file: next, added: group.slice(1).map((p) => p.name) };
    const why = judged.get(bad.id)?.why;
    if (bad !== piece) return no(`it needs ${bad.name}, and ${why ?? 'that cannot be carried'}`);
    if (why !== NOT_THIS_CHARACTERS) return no(why ?? 'it cannot be carried');
    const own = ownIds(file, read.pieces), first = read.pieces.find((p) => p.id !== id && !have.has(p.id) && own.has(p.id) && refsIn(p.entry).has(id));
    if (first) return { ok: false, error: `${piece.name} comes with ${first.name}. Add ${first.name} to add both.` };
    return no(piece.section === 'companions' ? TABLE_PACK_ONLY : why);
  } catch { return no('it cannot be read'); }
}
// Takes one piece out, with every piece that names it (it cannot be let in without it) and any that was only there because of those. What the sheet itself names
// stays listed in what the file needs. { ok, file, gone: [ids], also: [the names taken besides it] } or { ok: false, error }.
export function detachPiece(file, id) {
  const had = carried(file);
  if (!had.some((p) => p.id === id)) return { ok: false, error: 'The character does not carry that.' };
  const next = structuredClone(file), bundle = next.homebrew.bundle, gone = new Set();
  const drop = (ids) => { for (const k of Object.keys(bundle)) { bundle[k] = bundle[k].filter((e) => !ids.includes(e.id)); if (!bundle[k].length) delete bundle[k]; } ids.forEach((x) => gone.add(x)); };
  const failing = () => gateBundle(next).filter((p) => !p.ok).map((p) => p.id);
  const before = new Set(failing());
  for (let more = [id]; more.length;) {
    drop(more);
    const naming = Object.values(bundle).flat().filter((e) => [...refsIn(e)].some((x) => gone.has(x))).map((e) => e.id);
    more = [...new Set([...naming, ...failing().filter((x) => !before.has(x))])].filter((x) => !gone.has(x));
  }
  const named = new Set(namedBy(next.sheet).map((x) => x.id));
  next.needs.homebrew = next.needs.homebrew.filter((x) => !gone.has(x.id) || named.has(x.id));
  if (!Object.keys(bundle).length) delete next.homebrew;
  return { ok: true, file: next, gone: [...gone], also: had.filter((p) => p.id !== id && gone.has(p.id)).map((p) => p.name) };
}
// The two as operations on the saved list, for `changeList`.
const onFile = (list, cid, op) => {
  const f = list.find((x) => x.cid === cid);
  if (!f) return { ok: false, error: 'That character is not in the list.' };
  const r = op(f);
  return r.ok ? { ...r, list: list.map((x) => (x === f ? r.file : x)) } : r;
};
export const attachTo = (list, cid, read, id) => onFile(list, cid, (f) => attachPiece(f, read, id));
export const detachFrom = (list, cid, id) => onFile(list, cid, (f) => detachPiece(f, id));

// ---------- storage: every access may be empty or throw ----------
const BLOCKED = 'This browser would not let the page read its saved characters. Nothing was lost; Export and Import still work.';
const UNKEPT = 'This browser would not keep the change (its storage is full or blocked). Export the character to keep it as a file.';
const GARBLED = 'The saved list could not be read, so it is shown empty. It is left as it was until you save something.';
// The stored text apart: what can be shown, and `held`, the entries that cannot be (unreadable here, or past the limit). A save writes those back as they were.
function readStored(raw) {
  if (raw == null) return { list: [], held: [], error: '' };
  let v;
  try { v = JSON.parse(raw); } catch { return { list: [], held: [], error: GARBLED }; }
  if (!Array.isArray(v)) return { list: [], held: [], error: GARBLED };
  const list = [], held = [], seen = new Set();
  let bad = 0;
  // Each entry is read as a file would be.
  for (const entry of v) {
    const r = parseFile(JSON.stringify(entry));
    if (r.ok && seen.has(r.file.cid)) bad++;                  // the same character twice: the first is it
    else if (r.ok && list.length < LIMITS.saved) { seen.add(r.file.cid); list.push(r.file); }
    else { held.push(entry); bad++; }
  }
  return { list, held, error: bad ? `${bad} saved character${bad === 1 ? '' : 's'} could not be read and ${bad === 1 ? 'is' : 'are'} not shown.` : '' };
}
export function loadList(storage = globalThis.localStorage) {
  let raw;
  try { raw = storage.getItem(KEY); } catch { return { list: [], error: BLOCKED }; }
  const { list, error } = readStored(raw);
  return { list, error };
}
export function saveList(list, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(list)); return { ok: true }; } catch { return { ok: false, error: UNKEPT }; }
}
// The one way the stored list is changed (#2302): read it again now (the send-off and other windows write it too), apply `op` (one of the operations
// above) to what is there, and save. What `op` did not remove stays, the unreadable entries too. { ok, list } or { ok: false, error }.
export function changeList(op, storage = globalThis.localStorage) {
  let raw;
  try { raw = storage.getItem(KEY); } catch { return { ok: false, error: UNKEPT }; }      // what cannot be read is not written over
  const { list, held } = readStored(raw);
  const r = op(list);
  if (!r.ok) return r;
  const gone = new Set(list.filter((f) => !r.list.some((x) => x.cid === f.cid)).map((f) => f.cid));
  const saved = saveList([...r.list, ...held.filter((e) => !gone.has(e?.cid))], storage);
  return saved.ok ? r : saved;
}
// A write made in this window by something other than the screen below (the send-off): the screen is told. Another window's arrives as a `storage` event.
const watchers = new Set();
export const listChanged = () => watchers.forEach((f) => f());

// ---------- the party ----------
export const starters = () => Object.entries(PREGENS).map(([id, p]) => ({ id, name: p.name, cls: p.cls, level: p.level }));
export const STARTER_IDS = starters().map((s) => s.id);
// A slot's pick is 'starter:<id>' or 'mine:<cid>' or '' (nobody yet). Why a pick cannot be used ('' if it can); `others` are the other slots' picks.
export function pickProblem(pick, list, others = []) {
  if (!pick) return 'Choose a character.';
  if (others.includes(pick)) return 'Already chosen for another place in the party. Duplicate it in My characters to play two of it.';
  const [kind, id] = [pick.slice(0, pick.indexOf(':')), pick.slice(pick.indexOf(':') + 1)];
  if (kind === 'starter') return STARTER_IDS.includes(id) ? '' : 'That starter character is not in this version.';
  if (kind === 'mine') { const f = list.find((x) => x.cid === id); return f ? sheetProblems(f.sheet)[0] ?? '' : 'That character is not in My characters any more.'; }
  return 'Choose a character.';
}
// The party for newGame's `party` option, and what is wrong with the picks: { party, problems }. A party of 1 to partyMax.
export function buildParty(picks, list) {
  const problems = [];
  if (picks.length < LIMITS.partyMin || picks.length > LIMITS.partyMax) problems.push(`A party is ${LIMITS.partyMin} to ${LIMITS.partyMax} characters.`);
  const party = picks.map((p, i) => {
    const why = pickProblem(p, list, picks.filter((_, j) => j !== i));
    if (why) { problems.push(`Character ${i + 1}: ${why}`); return null; }
    return p.startsWith('starter:') ? { pregen: p.slice(8) } : { sheet: structuredClone(list.find((x) => x.cid === p.slice(5)).sheet) };
  });
  return { party: problems.length ? null : party, problems };
}
// The first pick for a place that has none: a starter nobody has, else a character of mine that can be used and is not in the party.
export function defaultPick(picks, list) {
  const free = [...STARTER_IDS.map((id) => `starter:${id}`), ...list.map((f) => `mine:${f.cid}`)];
  return free.find((p) => !picks.includes(p) && !pickProblem(p, list, picks)) ?? '';
}

// The heroes a module brings (its `pregens`, sheets the linter has already checked with the engine's own test) as a party for a new game: { party, names, problems }.
// `party` is null when there are none, more than a party may be, or one cannot be played here. Pure.
export function modulePregens(data) {
  const list = Array.isArray(data?.pregens) ? data.pregens : [];
  const problems = list.flatMap((p, i) => sheetProblems(p?.sheet).slice(0, 1).map((x) => `${p?.id ?? i + 1}: ${x}`));
  if (list.length > LIMITS.partyMax) problems.push(`A party is ${LIMITS.partyMin} to ${LIMITS.partyMax} characters; the module brings ${list.length}.`);
  return { party: list.length && !problems.length ? list.map((p) => ({ sheet: structuredClone(p.sheet) })) : null, names: list.map((p) => p?.sheet?.name ?? p?.id ?? '?'), problems };
}

// ---------- the screens ----------
// The chooser for a module's zip opens at once, inside the tap; the dialog (adventureimport.js, with the zip library behind it) is loaded only when a file is chosen.
const chooseZip = (onFile) => {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.zip,application/zip'; input.hidden = true;
  document.body.append(input);
  input.onchange = () => { const f = input.files?.[0]; input.remove(); if (f) onFile(f); };
  input.addEventListener('cancel', () => input.remove());
  input.click();
};
const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter((x) => x != null));
  return e;
}
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

// `twoTap(button, armedText, note, go)` is the app's own (a second tap within three seconds). Returns { party(), refresh() }.
export function initMyCharacters({ twoTap, toast, hostModule = null }) {
  let { list, error } = loadList();
  let slots = [], picks = [], msg = '', chooser = null;      // `chooser`: set while the player brings a character to a table (#757); each row then offers itself
  let count = STARTER_IDS.length;
  // The party the device remembers (or, with nothing remembered, the usual starters): its size and a pick for every place.
  function loadPicks(remembered) {
    count = Number.isInteger(remembered?.count) ? Math.min(LIMITS.partyMax, Math.max(LIMITS.partyMin, remembered.count)) : STARTER_IDS.length;
    picks = Array.isArray(remembered?.picks) ? remembered.picks.filter((p) => typeof p === 'string').slice(0, LIMITS.partyMax) : [];
    while (picks.length < LIMITS.partyMax) picks.push(defaultPick(picks.filter(Boolean), list));
    // A remembered pick that is gone or cannot be used gives its place to a starter or another character.
    picks = picks.map((p, i) => (pickProblem(p, list, picks.slice(0, i)) ? '' : p));
    picks = picks.map((p, i) => p || defaultPick(picks.slice(0, i).concat(picks.slice(i + 1)).filter(Boolean), list));
  }
  loadPicks(readJson(PARTY_KEY));
  const keepParty = () => { try { localStorage.setItem(PARTY_KEY, JSON.stringify({ count, picks })); } catch { /* storage unavailable */ } };
  const reread = () => ({ list, error } = loadList());
  const commit = (op) => { const r = changeList(op); if (!r.ok) { msg = r.error; reread(); return false; } list = r.list; error = ''; return true; };

  // ----- the lobby's party step -----
  const box = $('lobby-party');
  const countSel = $('lobby-party-count');
  countSel.replaceChildren(...Array.from({ length: LIMITS.partyMax - LIMITS.partyMin + 1 }, (_, i) => el('option', { value: String(i + LIMITS.partyMin), text: String(i + LIMITS.partyMin) })));
  const shown = () => picks.slice(0, count);
  const nameOf = (p) => (p.startsWith('starter:') ? starters().find((s) => s.id === p.slice(8))?.name : list.find((f) => f.cid === p.slice(5))?.sheet.name) ?? '';
  function drawParty() {
    countSel.value = String(count);
    const used = shown();
    $('lobby-slots').replaceChildren(...used.map((pick, i) => {
      const others = used.filter((_, j) => j !== i), why = pickProblem(pick, list, others);
      const opt = (value, text, off) => el('option', { value, text, disabled: off });
      const sel = el('select', { id: `lobby-slot-${i}`, 'aria-describedby': `lobby-slot-${i}-why` },
        ...(pick ? [] : [opt('', 'Choose…')]),
        el('optgroup', { label: 'Starter characters' }, ...starters().map((s) => { const v = `starter:${s.id}`; return opt(v, `${s.name}, ${s.cls} ${s.level}${others.includes(v) ? ' (already in the party)' : ''}`, others.includes(v)); })),
        ...(list.length ? [el('optgroup', { label: 'My characters' }, ...list.map((f) => { const v = `mine:${f.cid}`, bad = sheetProblems(f.sheet)[0]; return opt(v, `${f.sheet.name}, ${classLine(f.sheet)}${others.includes(v) ? ' (already in the party)' : bad ? ' (cannot be played)' : ''}`, others.includes(v) || !!bad); }))] : []),
        el('optgroup', { label: 'New' }, opt('__new', list.length >= LIMITS.saved ? `Create new… (My characters is full)` : 'Create new…', list.length >= LIMITS.saved)));
      sel.value = pick;
      sel.onchange = () => {
        if (sel.value === '__new') { sel.value = pick; return createNew(i); }
        picks[i] = sel.value; keepParty(); drawParty();
      };
      return el('div', { class: 'party-slot' }, el('label', { for: sel.id, text: `Character ${i + 1}` }), sel, el('p', { class: 'note party-why', id: `lobby-slot-${i}-why`, text: why, hidden: !why }));
    }));
    const { problems } = buildParty(used, list);
    $('lobby-party-sum').textContent = `Solo party (${count}): ${used.map(nameOf).filter(Boolean).join(', ') || 'nobody yet'}`;
    $('start-party-line').textContent = `Party: ${used.map(nameOf).filter(Boolean).join(', ') || 'nobody yet'}`;
    $('lobby-party-msg').textContent = problems.length ? problems[0] : '';
    $('lobby-party-msg').hidden = !problems.length;
    $('lobby-mychars').textContent = `My characters (${list.length})`;
    $('lobby-party-store').textContent = error; $('lobby-party-store').hidden = !error;
  }
  countSel.onchange = () => {
    count = +countSel.value;
    for (let i = 0; i < count; i++) if (!picks[i] || pickProblem(picks[i], list, picks.slice(0, count).filter((_, j) => j !== i))) picks[i] = defaultPick(picks.slice(0, count).filter((_, j) => j !== i), list);
    keepParty(); drawParty();
  };
  // "Create new…": the build screen, then back to the lobby with the new character saved and chosen for that place.
  function createNew(i) {
    openBuild({ mode: 'mine', trail: [ROOT, 'Party', 'New character'], onSave: (sheet) => {
      const file = makeFile(sheet, { how: 'built' });
      if (!commit((l) => addFile(l, file))) return msg;
      picks[i] = `mine:${file.cid}`; keepParty(); drawParty(); drawManager();
      toast(`${sheet.name} is saved in My characters and chosen.`, true);
      return '';
    } });
  }

  // ----- the manager: the list on this device -----
  const panel = el('aside', { id: 'mychars', class: 'panel mc', hidden: true, 'aria-label': 'My characters' });
  document.body.append(panel);
  const fileInput = el('input', { type: 'file', id: 'mc-file', accept: `${FILE_EXT},.json,application/json`, hidden: true });
  let notes = [], renaming = null, carry = null;      // `carry`: { cid, read } while a character's homebrew is shown
  const packInput = el('input', { type: 'file', id: 'mc-pack', accept: '.json,application/json', hidden: true });
  packInput.onchange = async () => {
    const f = packInput.files?.[0]; packInput.value = '';
    if (!f || !carry) return;
    let text = null; try { if (f.size <= HOMEBREW_LIMITS.packBytes) text = await f.text(); else text = ' '.repeat(HOMEBREW_LIMITS.packBytes + 1); } catch { return say(`${f.name} could not be read.`); }
    const r = readPack(text);
    if (!r.ok) return say(r.error);
    if (carry) { carry.read = r; say(''); }
  };
  // The homebrew of one character: what it carries, the room left, and the pieces of the pack file chosen.
  function drawCarry(f) {
    const bar = startBar(el, { backId: 'mc-hb-back', titleId: 'mc-title', onBack: () => { const cid = carry.cid; carry = null; say(''); $(`mc-hb-${cid}`)?.focus({ preventScroll: false }); } });
    bar.show([chooser ? 'Bring a character' : ROOT, 'Characters', `Homebrew of ${f.sheet.name}`]);
    const room = roomLeft(f), have = carried(f), read = carry.read, scroll = panel.scrollTop;       // the list keeps its place; the answer is pinned in view at the foot
    const act = (op, done) => { let got; if (commit((l) => (got = op(l)))) { msg = done(got); notes = []; } drawParty(); drawManager(); };
    const withThem = (names) => (names.length ? `, with ${names.join(' and ')}` : '');
    const item = (p, tag, button) => el('li', { class: 'mc-piece', 'data-id': p.id }, el('span', {}, el('strong', { text: p.name }), el('small', { class: 'note', text: tag ? `${p.kind}, ${tag}` : p.kind })), button);
    const own = read ? ownIds(f, read.pieces) : new Set();
    panel.replaceChildren(...[bar.bar,
      el('p', { class: 'note', text: 'Homebrew is made-up rules, such as a new spell or a companion. A character file can bring its own to a table. The DM reads each piece and chooses whether to allow it.' }),
      el('p', { id: 'mc-room', text: `Room left: ${room.pieces} of ${room.most} pieces, ${room.kb} of ${room.mostKb} KB.` }),
      el('h3', { text: 'In this character file' }),
      have.length ? el('ul', { class: 'mc-list', id: 'mc-carried' }, ...have.map((p) => item(p, '', el('button', { type: 'button', class: 'quiet', 'aria-label': `Take off ${p.name}`, text: 'Take off', onclick: () => act((l) => detachFrom(l, f.cid, p.id), (r) => `${p.name} was taken off${withThem(r.also)}.`) }))))
        : el('p', { class: 'note', text: 'Nothing yet.' }),
      el('h3', { text: 'Add from a pack file' }),
      el('p', { class: 'note', text: 'A pack file holds homebrew. Ask your DM, or whoever made it, for the file. Only pieces this character already uses can be added.' }),
      el('div', { class: 'row' }, el('button', { type: 'button', id: 'mc-pack-choose', text: read ? 'Choose another pack file' : 'Choose a pack file', onclick: () => packInput.click() }), packInput),
      read ? el('p', { class: 'note', text: `${read.pack.name}:` }) : null,
      read ? el('ul', { class: 'mc-list', id: 'mc-pieces' }, ...[...read.pieces].sort((a, b) => own.has(b.id) - own.has(a.id)).map((p) => {
        const added = have.some((x) => x.id === p.id);
        return item(p, own.has(p.id) ? 'used by this character' : '', el('button', { type: 'button', 'aria-label': `Add ${p.name}`, text: added ? 'Added' : 'Add', disabled: added, onclick: () => act((l) => attachTo(l, f.cid, read, p.id), (r) => `${p.name} was added${withThem(r.added)}.`) }));
      })) : null,
      el('div', { id: 'mc-msg', class: 'mc-pinned', role: 'status', 'aria-live': 'polite' }, msg ? el('p', { text: msg }) : null)].filter(Boolean));
    panel.scrollTop = scroll;
  }
  // Bring a character, route three (#783): read a Fantasy Grounds file on this device with the importer and its review; on confirm the sheet is kept here and offered.
  const FG = initImport({ act: () => {}, toast, getState: () => null, getSelected: () => null, id: 'fgi-bring' });
  function keepAndOffer(sheet, standIns) {
    const bad = sheetProblems(sheet)[0];
    if (bad) return `This sheet cannot be played here: ${bad}`;
    const file = makeFile(sheet, { how: 'imported-fgxml', standIns });
    reread();
    if (list.length < LIMITS.saved) {
      if (!commit((l) => addFile(l, file))) return msg;
      drawParty();
    }
    offer(sheet, file);
    return '';
  }
  // With no table (#1943): the same importer, and the character lands in the list as one made here does; nothing is offered.
  function keepOnly(sheet, standIns) {
    const bad = sheetProblems(sheet)[0];
    if (bad) return `This sheet cannot be played here: ${bad}`;
    reread();
    if (list.length >= LIMITS.saved) return `This browser keeps ${LIMITS.saved} characters. Delete one to make room.`;
    const file = makeFile(sheet, { how: 'imported-fgxml', standIns });
    if (!commit((l) => addFile(l, file))) return msg;
    msg = `${sheet.name} was imported from Fantasy Grounds.`; notes = []; drawParty(); drawManager();
    return '';
  }
  const say = (m, ...more) => { msg = m; notes = more; drawManager(); };
  function download(f) {
    const url = URL.createObjectURL(new Blob([fileText(f)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: fileName(f) });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0]; fileInput.value = '';
    if (!f) return;
    if (f.size > HOMEBREW_CARRY.fileBytes) return say(`${f.name} is over ${HOMEBREW_CARRY.fileBytes / 1024} KB, more than a character file can be.`);
    let text; try { text = await f.text(); } catch { return say(`${f.name} could not be read.`); }
    const r = parseFile(text);
    if (!r.ok) return say(`${f.name} was not imported.`, ...r.problems);
    if (!commit((l) => addFile(l, r.file))) return say(msg);
    say(`${r.file.sheet.name} was imported.`, ...r.notes); drawParty();
  };
  function drawManager() {
    const shownFile = carry && list.find((f) => f.cid === carry.cid);
    if (shownFile) return drawCarry(shownFile);
    carry = null;
    const bad = (f) => fileProblems(f)[0];
    // Carried homebrew this device does not hold: the file can be offered to a DM, and not played or built on here.
    const away = (f) => isCarried(f) && sheetProblems(f.sheet).length > 0;
    const meter = (f) => {
      if (!away(f)) return levelMeter(el, f);
      const box = el('div', { class: 'lm' });
      meterApart(f).then((m) => box.replaceChildren(...drawModel(el, m))).catch(() => {});
      return box;
    };
    const bar = startBar(el, { backId: 'mc-close', titleId: 'mc-title', onBack: () => { panel.hidden = true; chooser = null; $('lobby-mychars').focus?.({ preventScroll: true }); } });
    bar.show(chooser ? ['Bring a character', 'Characters'] : [ROOT, 'Characters']);
    const head = bar.bar;
    const row = (f) => {
      const edit = away(f) ? 'It carries homebrew: the build screen cannot open it here.' : f.sheet.classes ? 'Several classes: the build screen cannot open this one yet.' : '';
      const b = (id, text, on, off) => el('button', { type: 'button', id: `mc-${id}-${f.cid}`, class: 'quiet', text, onclick: on, disabled: !!off, title: off || undefined });
      const del = b('del', 'Delete', null);
      del.onclick = () => twoTap(del, 'Tap again to delete', '', () => { if (commit((l) => removeFile(l, f.cid))) { msg = `${f.sheet.name} was deleted.`; notes = []; } drawParty(); drawManager(); });
      const title = renaming === f.cid
        ? el('form', { class: 'mc-rename', onsubmit: (ev) => { ev.preventDefault(); const name = ev.target.elements.name.value; renaming = null; if (commit((l) => renameFile(l, f.cid, name))) { msg = ''; notes = []; } drawParty(); drawManager(); } },
          el('input', { type: 'text', name: 'name', value: f.sheet.name, maxLength: 40, 'aria-label': `New name for ${f.sheet.name}`, autocomplete: 'off' }), el('button', { type: 'submit', text: 'Save name' }), el('button', { type: 'button', class: 'quiet', text: 'Cancel', onclick: () => { renaming = null; drawManager(); } }))
        : el('strong', { text: f.sheet.name });
      return el('li', { class: 'mc-row', 'data-cid': f.cid }, title, el('small', { class: 'note', text: levelLine(f) }), scoresLine(f.sheet) ? el('small', { class: 'note mc-scores', text: `Scores: ${scoresLine(f.sheet)}` }) : null, bad(f) ? el('small', { class: 'note mc-bad', text: `Cannot be played: ${bad(f)}` }) : null, away(f) && !bad(f) ? el('small', { class: 'note mc-carried', text: 'It uses homebrew: it can be offered to a DM, not played solo.' }) : null, meter(f),
        el('div', { class: 'row' },
          ...(chooser ? [b('offer', 'Offer to the DM', () => offer(f.sheet, f), bad(f) ? `Cannot be played: ${bad(f)}` : '')] : []),
          b('edit', 'Edit', () => openBuild({ mode: 'mine', sheet: f.sheet, cid: f.cid, trail: [chooser ? 'Bring a character' : ROOT, 'Characters', `Edit ${f.sheet.name}`], onSave: (sheet) => { if (!commit((l) => editUnchanged(l, f, sheet))) return msg; msg = `${sheet.name} was saved.`; notes = []; drawParty(); drawManager(); return ''; } }), edit),
          b('rename', 'Rename', () => { renaming = f.cid; drawManager(); panel.querySelector('.mc-rename input')?.focus(); }),
          b('dup', 'Duplicate', () => { if (commit((l) => duplicateFile(l, f.cid))) { msg = `A copy of ${f.sheet.name} was made.`; notes = []; } drawParty(); drawManager(); }, list.length >= LIMITS.saved ? full() : ''),
          ...(isCarried(f) ? [b('hb', 'Homebrew', () => { carry = { cid: f.cid, read: null }; msg = ''; notes = []; drawManager(); panel.scrollTop = 0; $('mc-hb-back').focus({ preventScroll: true }); })] : []),
          b('export', 'Export', () => download(f)), del));
    };
    // Bringing a character: a character built here is kept in the list (when there is room) and offered at once.
    const add = el('button', { type: 'button', id: 'mc-new', text: 'New character', disabled: list.length >= LIMITS.saved && !chooser, onclick: () => openBuild({ mode: 'mine', trail: [chooser ? 'Bring a character' : ROOT, 'Characters', 'New character'], onSave: (sheet) => {
      reread();
      if (chooser && list.length >= LIMITS.saved) { offer(sheet); return ''; }
      const file = makeFile(sheet, { how: 'built' }); if (!commit((l) => addFile(l, file))) return msg;
      msg = `${sheet.name} was saved.`; notes = []; drawParty();
      if (chooser) offer(sheet, file); else drawManager();
      return ''; } }) });
    const imp = el('button', { type: 'button', id: 'mc-import', text: 'Import a file', disabled: list.length >= LIMITS.saved, onclick: () => fileInput.click() });
    const fg = FG.button('Import a Fantasy Grounds file', { use: chooser ? keepAndOffer : keepOnly, offer: !!chooser });
    fg.id = 'mc-fg'; fg.disabled = list.length >= LIMITS.saved && !chooser;
    panel.replaceChildren(...[head,
      el('p', { class: 'note', text: `These characters are kept in this browser on this device (${list.length} of ${LIMITS.saved}). Clearing the browser's site data deletes them, so use Export to keep a file of each one you care about.` }),
      chooser ? el('p', { class: 'note', id: 'mc-bring-note', text: 'Choose a character to offer to the DM, or make a new one. The DM reads it and lets it in or not. You keep your own copy either way.' }) : null,
      error ? el('p', { class: 'note mc-bad', id: 'mc-store', text: error }) : null,
      el('div', { class: 'row' }, add, imp, fg, fileInput),
      el('div', { id: 'mc-msg', role: 'status', 'aria-live': 'polite' }, msg ? el('p', { text: msg }) : null, notes.length ? el('ul', {}, ...notes.map((n) => el('li', { text: n }))) : null),
      list.length ? el('ul', { class: 'mc-list', id: 'mc-list' }, ...list.map(row)) : el('p', { class: 'note', id: 'mc-empty', text: 'Nothing here yet. Make a character with New character, or import a character file.' })].filter(Boolean));
  }
  // Hand the sheet, and the file it is in, to whoever opened the screen to choose, and close it.
  function offer(sheet, file = makeFile(sheet)) { const go = chooser; chooser = null; panel.hidden = true; go?.(structuredClone(sheet), structuredClone(file)); }
  // The stored list was written from somewhere else: show what is there now, keeping a name half typed.
  function follow() {
    reread(); drawParty();
    if (panel.hidden) return;
    const typed = panel.querySelector('.mc-rename input')?.value;
    drawManager();
    const box = typed === undefined ? null : panel.querySelector('.mc-rename input');
    if (box) box.value = typed;
  }
  watchers.add(follow);
  globalThis.addEventListener?.('storage', (ev) => { if (ev.key === KEY || ev.key === null) follow(); });
  function openManager() { reread(); msg = ''; notes = []; renaming = null; carry = null; drawManager(); panel.hidden = false; panel.scrollTop = 0; $('mc-close').focus({ preventScroll: true }); }
  $('lobby-mychars').onclick = () => { reread(); drawParty(); msg = ''; notes = []; renaming = null; carry = null; drawManager(); panel.hidden = false; panel.scrollTop = 0; $('mc-close').focus({ preventScroll: true }); };

  // ----- Start from a module, and Add a module: the import dialog (adventureimport.js; docs/specs/adventure-module.md, Decision 6) -----
  // The dialog reads the zip on this device, shows what the module is and what the game finds wanting, and only its one button changes anything. This file brings it what the lobby knows
  // (the party chosen above, the module's own heroes) and starts the game with the lobby's own Play solo once the module is held, so the writer claim (app.js soloGuard) comes first.
  const lobbyBack = () => ($('lobby-module') ?? $('lobby-solo'))?.focus?.({ preventScroll: true });
  const openDialog = (ctx) => chooseZip(async (f) => { const m = await import('./adventureimport.js'); m.importer().open(ctx, f); });
  $('lobby-module')?.addEventListener('click', () => openDialog({ how: 'start', back: lobbyBack, twoTap, mine: () => buildParty(shown(), list), heroes: modulePregens, count: () => shown().length, started: () => $('lobby-solo').click() }));
  // Host's "A module" (#2019): the same dialog and report, then the zip is held and handed to `hostModule` (app.js), which hosts the table and sends it as the first thing the table does.
  $('host-module')?.addEventListener('click', () => openDialog({ how: 'host', back: () => $('host-module')?.focus?.({ preventScroll: true }), heroes: modulePregens, chosen: (pick) => hostModule?.(pick) }));
  $('dm-add-module')?.addEventListener('click', () => openDialog({ how: 'add', back: () => $('dm-add-module')?.focus?.({ preventScroll: true }) }));

  drawParty();
  return {
    // The party the lobby has chosen, for newGame: { party, problems }.
    party: () => buildParty(shown(), list),
    list: () => list,
    // At a table: open My characters to choose a sheet (or build one); `onOffer(sheet, file)` is called with it, and the screen closes.
    bring: (onOffer) => { chooser = onOffer; openManager(); },
    refresh: () => { drawParty(); },
    // Start over: the party goes back to the usual starters and the device forgets the one it remembered.
    resetParty: () => { try { localStorage.removeItem(PARTY_KEY); } catch { /* storage unavailable */ } loadPicks(null); drawParty(); },
  };
}
