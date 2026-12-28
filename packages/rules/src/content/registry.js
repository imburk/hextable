// A table's homebrew, as lookups the engine already reads (docs/specs/homebrew.md, Decision 3, row H4, task B4).
//
// `loadPack(data)` checks one homebrew pack and builds what its entries add to each lookup, once: spell profiles,
// monster records and actions (content/index.js, HOMEBREW_LOOKUPS). `overlayOf(packs)` puts a table's packs
// together and refuses ids that collide. `using(overlay, fn)` adds the overlay's ids INTO the same objects every
// read site uses (CONTENT.spells, SPELLS, MONSTERS, MONSTER_ACTIONS and the rest) for the length of `fn`, and takes
// them out in a `finally`: the objects keep their identity, their own keys and their key order. No read site changes
// (docs/PATH-TO-0.2.md, "Direct reads of content, and what the registry (B4) must do").
//
// The overlay is a hidden global while `fn` runs. It is safe because `fn` is synchronous and single-threaded: no
// other table's call can run in between. So `using` refuses an async or generator function and a result that is a
// promise, and refuses a second, different overlay while one is installed (the same overlay again is a no-op).
//
// Pure: no I/O, no clock, no randomness. What `using` changes is a registry of derived lookups, never game state.
import { budget, budgetTable, HOMEBREW_LIMITS, lintPack, packKeyProblem, srdSubclassesOf, useSrdReference } from './schema.js';
import { CONTENT, HOMEBREW_LOOKUPS, SRD_PACK_ID } from './index.js';

export const HOMEBREW_KINDS = Object.keys(HOMEBREW_LOOKUPS);
const PACK_KEYS = ['format', 'v', 'pack', ...HOMEBREW_KINDS];
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export class PackError extends Error {
  constructor(problems) { super(`The homebrew was refused: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` (and ${problems.length - 5} more)` : ''}`); this.problems = problems; }
}

// ---------- checking one pack ----------
// ===== SEAM for job B1 (budget, strict mode; docs/specs/homebrew.md, Decision 2, task B1) =====
// The budget runs on the document as given, before it is copied (a copy of a depth bomb would overflow the stack):
// one iterative walk, bounded by HOMEBREW_LIMITS, refusing prototype keys, functions and anything not plain data.
function budgetHomebrew(raw) {
  return budget(raw, HOMEBREW_LIMITS);
}
// The lint runs on the plain copy, the same data that is then built and played: strict, so every key is in its kind's
// list, every id carries the pack's prefix (an SRD id is named as one), the source is `homebrew:<pack id>` and nothing
// claims `checked: true`. The SRD ids are this module's own lookups (`HOMEBREW_LOOKUPS[kind][0]` is `CONTENT[kind]`).
// The SRD's subclasses are not in `CONTENT.subclasses` (which is the table's homebrew), so they are read from the twelve classes, by id and name; the class
// table and the feats are what a subclass's features are linted against (`classTable`: not `classes`, which would also change what a feat's freeCast cost may name).
// (Getters, so the classes are read when a pack is checked and not when this module loads: test/content-reads.test.js.)
const SRD_IDS = { pack: SRD_PACK_ID, ...Object.fromEntries(HOMEBREW_KINDS.map((k) => [k, HOMEBREW_LOOKUPS[k][0][0]])),
  get subclasses() { return srdSubclassesOf(CONTENT.classes); }, get classTable() { return CONTENT.classes; } };
useSrdReference(SRD_IDS);                      // lintPack and lintEntry then refuse the SRD's pack id, ids and names without being told
function lintHomebrew(data) {
  try { return lintPack(data, { strict: true, srd: SRD_IDS }); } catch (err) { return [`pack: could not be checked (${err.message})`]; }
}
// ===== end of the B1 seam =====

const LOADED = new WeakMap();                 // a loaded pack -> its built lookups (cached: built once per pack)
const DOCS = new WeakMap();                   // a loaded pack -> the document it was built from (the frozen copy)

function deepFreeze(root) {
  const stack = [root];
  while (stack.length) {
    const x = stack.pop();
    if (x === null || typeof x !== 'object' || Object.isFrozen(x)) continue;
    Object.freeze(x);
    for (const k of Object.keys(x)) stack.push(x[k]);
  }
  return root;
}

// Checks one homebrew pack (a JSON text or the parsed object) and builds what it adds to each lookup.
// Returns { ok: true, pack } with a frozen record { id, version, name, ids } to pass to `overlayOf`, or
// { ok: false, problems: [sentences] }. The caller (B5) keeps the result, one per pack and hash, so the
// checking and the spell profiles are done once, not on every call.
// `opts.guest`: a pack of a table's guest store (homebrew.md, Decision 4): it may share its pack id with one of the table's own, and does not count among its four.
export function loadPack(input, { guest = false } = {}) {
  let data;
  try { data = typeof input === 'string' ? JSON.parse(input) : input; } catch (err) { return { ok: false, problems: [`pack: is not JSON (${err.message})`] }; }
  const over = budgetHomebrew(data);
  if (over.length) return { ok: false, problems: over };
  try { data = structuredClone(data); }                    // a plain copy: no getters, no functions, nothing the caller can change later
  catch (err) { return { ok: false, problems: [`pack: is not plain data (${err.message})`] }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, problems: ['pack: is not a pack document'] };
  const problems = [];
  if (data.format !== 'hextable-pack' || data.v !== 1) problems.push('pack: format must be "hextable-pack", v 1');
  for (const k of Object.keys(data)) if (!PACK_KEYS.includes(k)) problems.push(packKeyProblem(k));
  for (const k of HOMEBREW_KINDS) if (data[k] !== undefined && !Array.isArray(data[k])) problems.push(`${k}: must be a list`);
  if (problems.length) return { ok: false, problems };
  const id = data.pack?.id;
  if (id === SRD_PACK_ID) return { ok: false, problems: [`pack: "${id}" is the SRD pack's id`] };
  const lint = lintHomebrew(data);
  if (lint.length) return { ok: false, problems: lint };
  // Every id carries the pack's prefix (Decision 1), so it can never be an SRD id or another pack's.
  const prefix = `hb-${id}-`;
  for (const kind of HOMEBREW_KINDS) for (const e of data[kind] ?? []) {
    if (typeof e.id !== 'string' || !e.id.startsWith(prefix) || !ID.test(e.id.slice(prefix.length))) problems.push(`${kind}/${e.id}: a homebrew id is "${prefix}" and a kebab-case name`);
    if (e.checked === true) problems.push(`${kind}/${e.id}: homebrew is not checked against any rulebook (checked: false)`);
  }
  if (problems.length) return { ok: false, problems };
  deepFreeze(data);
  // What the pack adds: [target, id, value] for every lookup of every entry, in kind and list order.
  const ops = [];
  try {
    for (const kind of HOMEBREW_KINDS) for (const e of data[kind] ?? []) for (const [target, make] of HOMEBREW_LOOKUPS[kind]) ops.push([target, e.id, deepFreeze(make(e))]);
  } catch (err) { return { ok: false, problems: [`pack: an entry could not be built (${err.message})`] }; }
  const pack = Object.freeze({ id, version: data.pack.version ?? 1, name: data.pack.name, ids: Object.freeze(HOMEBREW_KINDS.flatMap((k) => (data[k] ?? []).map((e) => e.id))), ...(guest && { guest: true }) });
  LOADED.set(pack, ops);
  DOCS.set(pack, data);
  return { ok: true, pack };
}

// ---------- a table's overlay ----------
const OVERLAYS = new WeakMap();              // an overlay -> { ops, ids: Set, loaded: [pack] }
let active = null;                            // the overlay installed now, if any

// The overlay for a table's packs: loaded packs (from `loadPack`), or pack documents, which are loaded here
// (and throw PackError if refused). Packs are put in order of their ids, so two callers holding the same packs
// in another order build the same lookups in the same key order. Throws PackError on two packs of one id or an
// id that is already in the lookups (an SRD id).
export function overlayOf(packs = []) {
  if (!Array.isArray(packs)) throw new PackError(['packs: must be a list']);
  const loaded = packs.map((p) => {
    if (LOADED.has(p)) return p;
    const r = loadPack(p);
    if (!r.ok) throw new PackError(r.problems);
    return r.pack;
  }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const own = loaded.filter((p) => !p.guest);                              // guest packs have their own ceiling (packs.js)
  const problems = [...budgetTable(own)], ids = new Set(), ops = [], owner = new Map();
  const mine = active ? OVERLAYS.get(active).ids : null;
  const seen = new Set();
  for (const p of loaded) { const k = `${!!p.guest} ${p.id}`; if (seen.has(k)) problems.push(`pack: "${p.id}" is on the table twice`); seen.add(k); }
  // An id names one entry. Ids carry their pack's id as a prefix, and one pack's id may begin with another's ("a" and "a-b"
  // can both own "hb-a-b-x"), so a pack id that starts with another's followed by a hyphen is refused, and so is any
  // entry id that two packs hold, whatever their ids: the later pack must never replace an entry of the earlier.
  for (const a of own) for (const b of own) if (a !== b && b.id.startsWith(`${a.id}-`)) problems.push(`pack: "${a.id}" and "${b.id}" cannot be on one table: the second's id begins with the first's, and their entries' ids could be the same`);
  for (const p of loaded) for (const op of LOADED.get(p)) {
    const [target, id] = op;
    if (Object.hasOwn(target, id) && !mine?.has(id)) problems.push(`${id}: is already in the rules`);
    if (owner.has(id) && owner.get(id) !== p) problems.push(`${id}: is an entry of both "${owner.get(id).id}" and "${p.id}"; an id must name one entry`);
    owner.set(id, p);
    ops.push(op); ids.add(id);
  }
  if (problems.length) throw new PackError([...new Set(problems)]);
  const overlay = Object.freeze({ packs: Object.freeze(loaded.map((p) => p.id)) });
  OVERLAYS.set(overlay, { ops, ids, loaded });
  return overlay;
}

// The overlay installed now, or null. For tests and assertions; the engine never needs it.
export const installed = () => active;

const ASYNC = new Set(['AsyncFunction', 'AsyncGeneratorFunction', 'GeneratorFunction']);
const thenable = (x) => x !== null && (typeof x === 'object' || typeof x === 'function') && typeof x.then === 'function';

// Runs `fn()` with the overlay's ids in the lookups, and returns what it returns. Every id is taken out again
// however `fn` ends (a throw included). Refuses (throws, changing nothing): something that is not an overlay; an
// async or generator `fn`; a different overlay while one is installed; an id that is already in a lookup. If `fn`
// returns a promise, the ids are taken out and `using` throws: the rest of an async call would run without them.
export function using(overlay, fn) {
  const o = OVERLAYS.get(overlay);
  if (!o) throw new TypeError('using: not an overlay (make one with overlayOf)');
  if (typeof fn !== 'function' || ASYNC.has(fn.constructor?.name)) throw new TypeError('using: fn must be a plain synchronous function');
  if (active === overlay) return settle(fn());                                     // re-entered: already installed
  if (active) throw new Error("using: another table's homebrew is installed; overlays do not nest");
  for (const [target, id] of o.ops) if (Object.hasOwn(target, id)) throw new Error(`using: "${id}" is already in the rules`);
  const targets = [...new Set(o.ops.map(([t]) => t))], before = targets.map((t) => Object.entries(t));
  let result, i = 0, strayed = false;
  active = overlay;
  try {
    for (; i < o.ops.length; i++) { const [target, id, value] = o.ops[i]; target[id] = value; }
    result = fn();
  } finally {
    // Every id of the overlay goes (one `fn` deleted is simply not there), then any key `fn` added to a lookup, whether
    // `fn` returned or threw: the lookups come back with the keys they had.
    for (let j = i - 1; j >= 0; j--) delete o.ops[j][0][o.ops[j][1]];
    active = null;
    // Each lookup is compared with the snapshot taken on entry: if anything differs (a key added, deleted or changed, a delete
    // and an add that cancel in the count), it is put back as it was, every key and value in its original order.
    targets.forEach((t, k) => {
      const snap = before[k], now = Object.keys(t);
      if (now.length === snap.length && snap.every(([key, v], n) => now[n] === key && t[key] === v)) return;
      strayed = true;
      for (const key of now) delete t[key];
      for (const [key, v] of snap) t[key] = v;
    });
  }
  if (strayed) throw new Error('using: the content lookups were changed during the call; the lookups have been put back');
  return settle(result);
}
// ---------- lending beside the overlay installed (#2185: an adventure module's packs, at a table or a page that has packs of its own) ----------
// The packs of the overlay installed now, `[{ id, version, data }]`, for a caller to compare its own with. Empty when nothing is installed. Guest packs are
// left out unless `guests`: a module or a file that names a pack means the table's own.
export const installedPacks = (guests = false) => (active ? OVERLAYS.get(active).loaded.filter((p) => guests || !p.guest).map((p) => ({ id: p.id, version: p.version, data: DOCS.get(p) })) : []);

// `using`, for packs that are to be lent whether or not an overlay is installed. The packs of `overlay` that are not installed are added on top for the
// length of `fn` and taken out again; an installed pack stands for the one of `overlay` with its id (the caller says first if the two differ).
// Throws PackError, changing nothing, when the two sets cannot be on one table.
export function usingBeside(overlay, fn) {
  const o = OVERLAYS.get(overlay);
  if (!o) throw new TypeError('usingBeside: not an overlay (make one with overlayOf)');
  if (!active) return using(overlay, fn);
  const base = active, mine = OVERLAYS.get(base).loaded, more = o.loaded.filter((p) => !mine.some((m) => m.id === p.id && !m.guest));
  if (!more.length) return settle(fn());
  const both = overlayOf([...mine, ...more]), extra = overlayOf(more);
  active = null;                                                                   // `using` adds only the extra ids; the installed ones stay where they are
  try { return using(extra, () => { active = both; return fn(); }); }
  finally { active = base; }
}

// ---------- an overlay kept installed (a page that shows one table at a time; docs/specs/homebrew.md, B7) ----------
// `using` is for one synchronous call. A browser page that reads content all over its drawing code, for as long as one table is
// open, needs the same ids to stay in the lookups: `install(overlay)` puts them in, `uninstall(overlay)` takes them out and puts
// every lookup back exactly as it was (the same objects, keys, key order and values). Refused, changing nothing: something that is
// not an overlay; any overlay installed already (this one too: a second install is refused, take the first out first); an id that
// is already in a lookup. `uninstall` refuses an overlay that is not the one installed, and an overlay that `using` has installed.
// While one is installed, `using` of that same overlay runs `fn` as a no-op re-entry and `using` of any other overlay is refused
// ("overlays do not nest"), so a caller that wants a dry run or a second overlay uninstalls first and installs again after.
let held = null;                               // what `install` keeps: { overlay, targets, before }

export function install(overlay) {
  const o = OVERLAYS.get(overlay);
  if (!o) throw new TypeError('install: not an overlay (make one with overlayOf)');
  if (active) throw new Error(active === overlay ? 'install: this overlay is already installed' : "install: another overlay is installed; uninstall it first");
  for (const [target, id] of o.ops) if (Object.hasOwn(target, id)) throw new Error(`install: "${id}" is already in the rules`);
  const targets = [...new Set(o.ops.map(([t]) => t))], before = targets.map((t) => Object.entries(t));
  let i = 0;
  try { for (; i < o.ops.length; i++) { const [target, id, value] = o.ops[i]; target[id] = value; } }
  catch (err) { for (let j = i - 1; j >= 0; j--) delete o.ops[j][0][o.ops[j][1]]; throw err; }
  active = overlay;
  held = { overlay, targets, before };
}

export function uninstall(overlay) {
  const o = OVERLAYS.get(overlay);
  if (!o) throw new TypeError('uninstall: not an overlay (make one with overlayOf)');
  if (!held || held.overlay !== overlay) throw new Error('uninstall: this overlay is not the one installed with install');
  const { targets, before } = held;
  let strayed = false;
  try {
    for (let j = o.ops.length - 1; j >= 0; j--) delete o.ops[j][0][o.ops[j][1]];
    targets.forEach((t, k) => {
      const snap = before[k], now = Object.keys(t);
      if (now.length === snap.length && snap.every(([key, v], n) => now[n] === key && t[key] === v)) return;
      strayed = true;
      for (const key of now) delete t[key];
      for (const [key, v] of snap) t[key] = v;
    });
  } finally { active = null; held = null; }
  if (strayed) throw new Error('uninstall: the content lookups were changed while installed; the lookups have been put back');
}

function settle(result) {
  if (thenable(result)) {
    Promise.resolve(result).catch(() => {});                                       // refused, not left unhandled
    throw new TypeError('using: fn returned a promise; homebrew is installed for synchronous calls only');
  }
  return result;
}
