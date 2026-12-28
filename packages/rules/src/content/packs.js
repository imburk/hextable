// What a game says about the homebrew packs it needs, and how to tell that the packs installed are those
// (docs/specs/homebrew.md, Decision 3 "Where the pack is stored", row H5, task B5; build notes #390).
//
// `state.packs` is a list of `{ id, version, hash }`: ids, versions and hashes only, never pack data. The data lives
// with the table (the server) and is installed through the registry (registry.js). This module is pure, synchronous and
// has no Node-only import: the rules run in the browser too. No I/O, no clock, no randomness.
import { HOMEBREW_LIMITS } from './schema.js';
import { loadPack, overlayOf, PackError } from './registry.js';

// The same pattern as a pack id in the registry and the linter (lowercase letters and digits, single hyphens), with the
// length of a name: the id is also the prefix of every id in the pack (`hb-<pack id>-<kebab>`).
const PACK_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HASH = /^[0-9a-f]{64}$/;
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));

// ---------- SHA-256 (FIPS 180-4), in plain JavaScript ----------
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

// The SHA-256 of a string (as its UTF-8 bytes), as 64 lowercase hex letters.
export function sha256(text) {
  const data = new TextEncoder().encode(String(text));
  const n = data.length, total = Math.ceil((n + 9) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(data); m[n] = 0x80;
  const view = new DataView(m.buffer);
  view.setUint32(total - 8, Math.floor((n * 8) / 0x100000000));     // the length in bits, as 64 bits, high word first
  view.setUint32(total - 4, (n * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64), rotr = (x, k) => (x >>> k) | (x << (32 - k));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = (w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------- the hash of a pack ----------
// The canonical JSON of a value: object keys sorted at every depth (by code unit), no whitespace, lists in their order,
// strings and numbers as `JSON.stringify` writes them. A key whose value is undefined is left out, as JSON leaves it.
// Recursive: it is for a pack that passed the budget (depth 16), and refuses anything that is not plain data.
export function canonical(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new TypeError('canonical: a number JSON cannot hold'); return JSON.stringify(v); }
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (plain(v)) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  throw new TypeError('canonical: not plain data');
}

// SHA-256 of the canonical JSON of a pack document, as 64 lowercase hex letters. The same pack in any key order
// has the same hash. The server stores it beside the pack and in `state.packs`.
export const hashOf = (pack) => sha256(canonical(pack));

// ---------- what a state may say ----------
// The sentence a `state.packs` list is refused with, or null when it is whole: a list of at most `HOMEBREW_LIMITS.packs`
// records `{ id, version, hash }` and nothing else, ids in the pack pattern and not repeated, versions whole numbers
// of 1 or more, hashes 64 lowercase hex letters.
export function packsProblem(list) {
  if (!Array.isArray(list)) return 'The packs must be a list.';
  if (list.length > HOMEBREW_LIMITS.packs) return `A table can have at most ${HOMEBREW_LIMITS.packs} packs.`;
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const p = list[i], at = `Pack ${i + 1}`;
    if (!plain(p)) return `${at} must be a record with an id, a version and a hash.`;
    for (const k of Object.keys(p)) if (!['id', 'version', 'hash'].includes(k)) return `${at} has "${k}": a pack is named by its id, version and hash only.`;
    if (typeof p.id !== 'string' || !PACK_ID.test(p.id) || p.id.length > HOMEBREW_LIMITS.name) return `${at}: the id must be lowercase letters and digits with single hyphens, at most ${HOMEBREW_LIMITS.name} letters.`;
    if (seen.has(p.id)) return `The pack "${p.id}" is listed twice.`;
    seen.add(p.id);
    if (!Number.isInteger(p.version) || p.version < 1) return `The pack "${p.id}": the version must be a whole number of 1 or more.`;
    if (typeof p.hash !== 'string' || !HASH.test(p.hash)) return `The pack "${p.id}": the hash must be 64 lowercase hex letters.`;
  }
  return null;
}

// A clean copy of a list `packsProblem` accepts, in the order given.
export const copyPacks = (list) => list.map((p) => ({ id: p.id, version: p.version, hash: p.hash }));

// Whether the packs installed are exactly the packs a state names. Both are lists of `{ id, version, hash }` (the
// installed ones as the server keeps them, with their data left out). True when ids, versions and hashes all agree;
// otherwise a plain sentence naming the first difference, looking at the state's packs by id first, then at any
// installed pack the state does not name. The order of either list does not matter.
export function packsMatch(statePacks, overlayPacks) {
  const bad = packsProblem(statePacks) ?? packsProblem(overlayPacks);
  if (bad) return `The packs cannot be compared: ${bad}`;
  const byId = (list) => new Map(list.map((p) => [p.id, p]));
  const have = byId(overlayPacks), need = byId(statePacks);
  for (const id of [...need.keys()].sort()) {
    const n = need.get(id), h = have.get(id);
    if (!h) return `The game needs the pack "${id}" (version ${n.version}), which is not installed.`;
    if (h.version !== n.version) return `The game needs version ${n.version} of the pack "${id}", but version ${h.version} is installed.`;
    if (h.hash !== n.hash) return `The pack "${id}" is installed at version ${h.version} but its contents are not the ones the game was played with (the hashes differ).`;
  }
  for (const id of [...have.keys()].sort()) if (!need.has(id)) return `The pack "${id}" is installed, but the game does not name it.`;
  return true;
}

// ---------- what a player is sent of a pack (docs/specs/homebrew.md, Decision 5; moved from the server, #428) ----------
// What a member who is not the DM is sent of a pack: the pack's id, name and version and these lists. Never monsters. A new kind of
// homebrew is withheld from players until it is added here on purpose.
// `species` (docs/specs/species.md, Decision 5): a species is the character's own, like a feat, and a player picking one needs the list.
export const PLAYER_PACK_KINDS = ['spells', 'items', 'feats', 'weapons', 'armour', 'objects', 'subclasses', 'species'];

// One pack as a player may know it: id, name, version, the lists above, and no `dmNotes` at any depth.
function withoutNotes(x) {
  if (Array.isArray(x)) return x.map(withoutNotes);
  if (x === null || typeof x !== 'object') return x;
  const out = {};
  for (const [k, v] of Object.entries(x)) if (k !== 'dmNotes') out[k] = withoutNotes(v);
  return out;
}
export function packForPlayer(data) {
  const out = { id: data.pack.id, name: data.pack.name, version: data.pack.version ?? 1 };
  // `subclasses` and `species` are sent only when the pack has any, so a pack without them is sent (and hashed) exactly as it always was.
  for (const k of PLAYER_PACK_KINDS) if ((k !== 'subclasses' && k !== 'species') || data[k]?.length) out[k] = withoutNotes(data[k] ?? []);
  return out;
}

// The filtered copy of a pack that passed the check, and its hash: `{ data, hash }`. The hash a player is given is the hash of this
// copy, never of the whole pack: a hash of content they are not sent would be a fingerprint of it. Pure; the caller keeps the result.
export function forPlayers(pack) {
  const data = packForPlayer(pack);
  return { data, hash: hashOf(data) };
}

// ---------- checking stored packs, and a pack offered to a table (moved from the server, #428) ----------
// Check a list of stored packs `[{ id, version, hash, data }]` the way a pack that was just uploaded is checked: each one through the
// registry's own budget and strict lint, the id and version it claims, the hash of its data, and the whole set through `overlayOf`
// (the limit of four, the cross-pack id rules). Used for what a table's file holds at start-up, and for any table that is brought in
// from a file. Returns { ok: true, loaded: [loaded packs], overlay } or { ok: false, problems: [sentences] }. Pure.
export function vetPacks(list) {
  if (!Array.isArray(list)) return { ok: false, problems: ['The packs must be a list.'] };
  const loaded = [], problems = [];
  for (const [i, p] of list.entries()) {
    const at = `Pack ${i + 1}`;
    if (!p || typeof p !== 'object' || typeof p.hash !== 'string') { problems.push(`${at} is not a stored pack.`); continue; }
    const r = loadPack(p.data, { guest: !!p.guest });
    if (!r.ok) { problems.push(...r.problems.map((x) => `${p.id}: ${x}`)); continue; }
    let hash = null;
    try { hash = hashOf(p.data); } catch { /* not plain data: the hash below differs */ }
    if (r.pack.id !== p.id) problems.push(`${at}: its id is "${p.id}" but the pack inside is "${r.pack.id}".`);
    else if (r.pack.version !== p.version) problems.push(`${p.id}: its version is ${p.version} but the pack inside is version ${r.pack.version}.`);
    else if (hash !== p.hash) problems.push(`${p.id}: its hash does not match its contents.`);
    else loaded.push(r.pack);
  }
  const full = guestProblem(list.filter((p) => p?.guest));
  if (full) problems.push(full);
  if (problems.length) return { ok: false, problems };
  try { return { ok: true, loaded, overlay: overlayOf(loaded) }; }
  catch (err) { return { ok: false, problems: err instanceof PackError ? err.problems : [`The packs could not be put together (${err.message}).`] }; }
}

// Everything a table checks before it stores a pack it was offered, in the order the server has always checked it: the registry's budget
// and strict lint (`loadPack`); the id and, for an update, the version; for an update, that no
// entry the stored version had is dropped; the cross-pack rules (`overlayOf` on the set the table would then have); the hash.
//   tablePacks  the table's stored packs `[{ id, version, hash, data }]`
//   pack        the pack document as an object (a caller that was sent JSON text parses it first, and sets its own size limit)
//   opts.loaded the table's packs already loaded, if the caller kept them (the server does, per table); else they are vetted here, and a
//               set that does not pass counts as none loaded, as it does for the server
// Returns { ok: true, pack: <the loaded pack>, hash, record: { id, version, hash, data }, problems: [] } or
// { ok: false, problems: [sentences], form }, where `form` says how the server tells the DM, so that no sentence changes:
//   'error'   the one sentence is the whole message ({ error })
//   'refuse'  the problems are listed under a "The homebrew was refused: ..." message
// Pure: nothing is stored, and a refusal changes nothing.
function vetOffered(op, tablePacks, pack, opts = {}) {
  const r = loadPack(pack);
  if (!r.ok) return { ok: false, problems: r.problems, form: 'refuse' };
  const id = r.pack.id;
  const cur = (tablePacks ?? []).find((p) => p.id === id);
  const plainError = (sentence) => ({ ok: false, problems: [sentence], form: 'error' });
  if (op === 'add' && cur) return plainError(`The pack "${id}" is already on this table (version ${cur.version}). To change it, update it with a higher version.`);
  if (op === 'update' && !cur) return plainError(`The pack "${id}" is not on this table. Add it first.`);
  if (op === 'update' && !(r.pack.version > cur.version)) return plainError(`The pack "${id}" is at version ${cur.version} here; an update must be version ${cur.version + 1} or higher, and this is ${r.pack.version}.`);
  let have = opts.loaded;
  if (!have) { const v = vetPacks(tablePacks ?? []); have = v.ok ? v.loaded : []; }
  // An update may add and change entries but not drop one the earlier version had: an undo step could bring back a creature or a
  // sheet that names it. To drop entries, remove the pack (when nothing uses it) and add it again.
  const old = cur && have.find((p) => p.id === id);
  if (op === 'update' && old) {
    const now = new Set(r.pack.ids), dropped = old.ids.filter((x) => !now.has(x));
    if (dropped.length) return { ok: false, form: 'refuse', problems: [`Version ${r.pack.version} of "${id}" drops ${dropped.length} entr${dropped.length === 1 ? 'y' : 'ies'} that version ${cur.version} had (${dropped.slice(0, 5).join(', ')}${dropped.length > 5 ? ', and more' : ''}). An update may add and change entries but not drop them: remove the pack (when nothing uses it) and add it again instead.`] };
  }
  // Nor may it move a subclass to another class: a character's sheet names the subclass for the class it was taken in, and one made again would
  // quietly lose its features (homebrew-subclasses.md, B2).
  if (op === 'update' && cur) {
    const read = (d) => { try { return typeof d === 'string' ? JSON.parse(d) : d; } catch { return null; } };
    const was = new Map((read(cur.data)?.subclasses ?? []).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x.class]));
    for (const x of read(pack)?.subclasses ?? []) if (was.has(x.id) && was.get(x.id) !== x.class) return { ok: false, form: 'refuse', problems: [`Version ${r.pack.version} of "${id}" moves the subclass "${x.id}" from the ${was.get(x.id)} class to the ${x.class} class. An update may change a subclass's features but not the class it belongs to: add a new subclass for the other class instead.`] };
  }
  try { overlayOf([...have.filter((p) => p.id !== id), r.pack]); }
  catch (err) { return { ok: false, form: 'refuse', problems: err instanceof PackError ? err.problems : [`The packs could not be put together (${err.message}).`] }; }
  let hash;
  try { hash = hashOf(pack); } catch (err) { return { ok: false, form: 'refuse', problems: [`pack: could not be hashed (${err.message})`] }; }
  return { ok: true, pack: r.pack, hash, record: { id, version: r.pack.version, hash, data: pack }, problems: [] };
}
// A pack that is new to the table: its id is not on it yet.
export const vetAdd = (tablePacks, pack, opts) => vetOffered('add', tablePacks, pack, opts);
// A new version of a pack the table holds: a higher version, and no entry dropped.
export const vetUpdate = (tablePacks, pack, opts) => vetOffered('update', tablePacks, pack, opts);

// ---------- what is in use (moved from the server, #428) ----------
// Where in the game state some of a pack is still in use: every place (up to `most`) holding an id for which `isMine(id)` is true,
// as a short path like "entities.m3 (Cinderling 1)". The timeline is the record of what happened, not what is on the table, and is
// not looked at. One iterative walk over keys and strings.
export function usesIn(state, isMine, most = 8) {
  const found = [], seen = new Set();
  const hit = (text) => { for (const id of String(text).match(/hb-[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? []) if (isMine(id)) return id; return null; };
  const note = (path, id) => {
    const where = path.slice(0, 2).join('.');
    if (seen.has(where)) return;
    seen.add(where);
    const name = path.length > 1 ? state[path[0]]?.[path[1]]?.name : undefined;
    found.push(`${where}${typeof name === 'string' ? ` (${name.slice(0, 40)})` : ''}: ${id}`);
  };
  const stack = Object.keys(state ?? {}).filter((k) => k !== 'timeline' && k !== 'packs').map((k) => [state[k], [k]]);
  while (stack.length && found.length < most) {
    const [v, path] = stack.pop();
    if (typeof v === 'string') { const id = hit(v); if (id) note(path, id); }
    else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const id = hit(k);
        if (id) note(path, id);
        stack.push([v[k], [...path, k]]);
      }
    }
  }
  return found;
}

// What stops a pack from being removed: the places in the game state (creatures, sheets, map objects, a pending conclusion, anything
// that names one of the pack's ids) that still use it, as a list of plain reasons, empty when nothing does. The server sends the list
// as `blockers`. An update cannot drop entries, so it never needs this. Pure.
export const inUse = (state, packId) => usesIn(state, (x) => x.startsWith(`hb-${packId}-`));

// ---------- a table file's packs at load (moved from the server, #428) ----------
// What a table file's `packs` may keep. Never throws, whatever the file holds: a value that is not a list, a record that is not exactly
// { id, version, hash, data }, data that fails the registry's check or whose hash is not the one written, or a set the registry refuses (five packs, ids in two packs) is dropped, with a sentence saying why. Returns
// { packs: [the records that pass, as new objects], dropped: [{ id, reason }] }. Nothing dropped is ever sent to anyone.
export function cleanPacks(records) {
  try {
    if (records === undefined) return { packs: [], dropped: [] };
    if (!Array.isArray(records)) return { packs: [], dropped: [{ id: null, reason: 'the saved packs were not a list' }] };
    const good = [], dropped = [];
    records.forEach((p, i) => {
      const id = typeof p?.id === 'string' ? p.id.slice(0, 60) : `pack ${i + 1}`;
      const keys = p && typeof p === 'object' && !Array.isArray(p) ? Object.keys(p).sort().join() : '';
      if (keys !== 'data,hash,id,version' && !(keys === 'data,guest,hash,id,version' && guestShape(p.guest))) return dropped.push({ id, reason: 'it is not a record of an id, a version, a hash and the pack' });
      const v = vetPacks([p]);
      if (v.ok) good.push({ id: p.id, version: p.version, hash: p.hash, data: p.data, ...(p.guest && { guest: p.guest }) });
      else dropped.push({ id, reason: v.problems.slice(0, 3).map((x) => String(x).slice(0, 200)).join('; ') });
    });
    const set = vetPacks(good);
    if (set.ok) return { packs: good, dropped };
    // The table's own packs are judged alone first, then the characters' one at a time: a bad guest record never costs the DM their own.
    const kept = [], out = (p, v) => dropped.push({ id: p.id, reason: `the packs cannot be on one table: ${v.problems.slice(0, 2).join('; ')}` });
    const own = good.filter((p) => !p.guest), ownSet = vetPacks(own);
    if (ownSet.ok) kept.push(...own); else for (const p of own) out(p, ownSet);
    for (const p of good.filter((x) => x.guest)) { const v = vetPacks([...kept, p]); if (v.ok) kept.push(p); else out(p, v); }
    return { packs: good.filter((p) => kept.includes(p)), dropped };
  } catch (err) { return { packs: [], dropped: [{ id: null, reason: `the saved packs could not be read (${String(err?.message).slice(0, 100)})` }] }; }
}

// ---------- the packs an adventure module carries (docs/specs/adventure-module.md, Decision 3, "Homebrew", and the build notes of #1727) ----------
// A module's `homebrew` section is a list of pack documents, the DM's own packs in a DM's file. They go through the same gate as a pack the
// DM adds: `loadPack` (the budget, the strict lint, the prefix, `HOMEBREW_LIMITS`), then `overlayOf` for the set (four packs, the ids that may
// not collide). Nothing here stores anything: a table keeps the packs it is given (the server, in its `pack` handler's way), and these two
// functions say whether the module's may be added and what the table's list would then be.
//
// `vetCarried(list)`: the packs of a module as a lender and a list of records. Returns { ok, problems: [{ at, text }], records: [{ id, version,
// hash, data }], overlay }. `overlay` is the set of packs for `using` (null when there is none to lend or one is refused). Never throws. `at`
// is the path the linter gives the sentence ("homebrew/ember-folk"). The hash is `hashOf` the pack, as a table's own record has it.
export function vetCarried(list) {
  const problems = [], records = [], loaded = [], say = (at, text) => problems.push({ at, text: String(text).slice(0, 300) });
  if (!Array.isArray(list)) return { ok: false, problems: [{ at: 'homebrew', text: 'must be a list of packs.' }], records, overlay: null };
  if (list.length > HOMEBREW_LIMITS.packs) say('homebrew', `has ${list.length} packs; a table has at most ${HOMEBREW_LIMITS.packs}.`);
  list.slice(0, HOMEBREW_LIMITS.packs).forEach((p, i) => {
    const at = `homebrew/${typeof p?.pack?.id === 'string' && PACK_ID.test(p.pack.id) ? p.pack.id.slice(0, HOMEBREW_LIMITS.name) : i + 1}`;
    let r;
    try { r = loadPack(p); } catch (err) { say(at, `could not be checked (${err.message})`); return; }
    if (!r.ok) { for (const t of r.problems.slice(0, 3)) say(at, t); if (r.problems.length > 3) say(at, `and ${r.problems.length - 3} more problems with this pack.`); return; }
    let hash;
    try { hash = hashOf(p); } catch (err) { say(at, `could not be hashed (${err.message})`); return; }
    loaded.push(r.pack);
    records.push({ id: r.pack.id, version: r.pack.version, hash, data: p });
  });
  let overlay = null;
  if (!problems.length && loaded.length) {
    try { overlay = overlayOf(loaded); }
    catch (err) { for (const t of (err instanceof PackError ? err.problems : [err.message]).slice(0, 3)) say('homebrew', t); }
  }
  return { ok: problems.length === 0, problems, records, overlay };
}

// What a table's packs would be with a module's added (the module's records from `vetCarried`), as if the DM had added each one with the `pack`
// message: a pack the table has already, with the same hash, is shared (nothing is added); one of the same id with other contents is refused
// ("a different thing with the same name", homebrew.md, Decision 4); a new one goes through `vetAdd`, which counts the table's four together.
// All or none. `tablePacks` is the table's stored packs `[{ id, version, hash, data }]`; `opts.loaded` as `vetAdd` takes it.
// Returns { ok: true, packs: [the table's list after], added: [the new records], reused: [ids] } or { ok: false, problems: [sentences] }. Pure.
export function addCarried(tablePacks, records, opts = {}) {
  let have = [...(tablePacks ?? [])];
  const added = [], reused = [];
  for (const rec of records ?? []) {
    const cur = have.find((p) => p.id === rec.id);
    if (cur) {
      if (cur.hash === rec.hash) { reused.push(rec.id); continue; }
      return { ok: false, problems: [`The module carries the pack "${rec.id}" (version ${rec.version}), and this table has a pack of that id with other contents (version ${cur.version}). A pack is one thing at a table: remove the table's, or update it, and add the module again.`] };
    }
    const v = vetAdd(have, rec.data, added.length ? {} : opts);
    if (!v.ok) return { ok: false, problems: v.problems.map((x) => `The module's pack "${rec.id}": ${x}`) };
    have = [...have, v.record];
    added.push(v.record);
  }
  return { ok: true, packs: have, added, reused };
}

// ---------- the guest store (docs/specs/homebrew.md, Decision 4; B8) ----------
// The homebrew the DM allowed from characters. It is kept beside the table's packs, in the same list, each record marked
// `guest: { from: [character names], companions: { monster id: [] } }`. A guest pack holds the pieces of one pack id. Which character is a companion's master is not
// kept here but in the game state (`state.brought`), so that an undo takes it back with the character; the lists stay empty.
export const GUEST_LIMITS = Object.freeze({ bytes: 1024 * 1024, entries: 400 });   // across all characters, apart from the table's four packs
const isRecordOfNames = (x) => Array.isArray(x) && x.length <= 100 && x.every((v) => typeof v === 'string' && v.length <= 60);
const guestShape = (g) => plain(g) && Object.keys(g).sort().join() === 'companions,from' && isRecordOfNames(g.from) && plain(g.companions) && Object.values(g.companions).every(isRecordOfNames);
const SECTIONS = (data) => Object.keys(data).filter((k) => Array.isArray(data[k]));
export const entryIds = (data) => SECTIONS(data).flatMap((k) => data[k].map((e) => e.id));

// The sentence a set of guest records is refused with for being too large, or null.
export function guestProblem(records) {
  const entries = records.reduce((n, p) => n + (plain(p.data) ? entryIds(p.data).length : 0), 0);
  const size = records.reduce((n, p) => n + new TextEncoder().encode(JSON.stringify(p.data ?? null)).length, 0);
  return entries > GUEST_LIMITS.entries || size > GUEST_LIMITS.bytes
    ? `The table's store of characters' homebrew is full (${GUEST_LIMITS.bytes / (1024 * 1024)} MB, ${GUEST_LIMITS.entries} pieces for all characters).` : null;
}
const guestRecord = (data, guest) => ({ id: data.pack.id, version: data.pack.version, hash: hashOf(data), data, guest });

// The table's records with the pieces one character brought (compat.js `guestPacks`: `packs`, `companions`) added to the store: { ok, packs, added: [pack ids] } or
// { ok: false, problem }. An entry the store has already is left as it is. Nothing is changed in `records`. `from` is the character's name.
export function addGuests(records, { packs = [], companions = [] }, from) {
  let next = [...records];
  const added = [];
  for (const doc of packs) {
    const cur = next.find((p) => p.guest && p.id === doc.pack.id);
    if (cur && cur.enabled === false) return { ok: false, problem: `The characters' pack "${cur.id}" is switched off. Switch it on first, or deny these pieces.` };
    const data = structuredClone(cur?.data ?? doc), have = new Set(entryIds(data));
    if (cur) { data.pack.version = cur.version + 1; for (const k of SECTIONS(doc)) for (const e of doc[k]) if (!have.has(e.id)) (data[k] ??= []).push(e); }
    const guest = structuredClone(cur?.guest ?? { from: [], companions: {} });
    if (!guest.from.includes(from) && guest.from.length < 100) guest.from.push(String(from).slice(0, 60));
    for (const id of companions) if (doc.monsters?.some((e) => e.id === id)) guest.companions[id] ??= [];
    const rec = guestRecord(data, guest);
    next = cur ? next.map((p) => (p === cur ? rec : p)) : [...next, rec];
    added.push(rec.id);
  }
  const problem = guestProblem(next.filter((p) => p.guest));
  if (problem) return { ok: false, problem };
  // Judged as if every pack were on: a set that could not all be switched on is not one to keep.
  const v = vetPacks(next.map(({ enabled, ...p }) => p));
  return v.ok ? { ok: true, packs: next, added } : { ok: false, problem: `These pieces cannot be let in: ${v.problems.slice(0, 2).join('; ')}` };
}
// A table's own entry takes the place of a guest entry of its id (the table's version plays): the store without the ids `taken`, a pack with nothing left
// dropped. The records that lose nothing are the same objects.
export function shadowGuests(records, taken) {
  return records.flatMap((p) => {
    if (!p.guest || !entryIds(p.data).some((id) => taken.has(id))) return [p];
    const data = structuredClone(p.data), guest = structuredClone(p.guest);
    for (const k of SECTIONS(data)) { data[k] = data[k].filter((e) => !taken.has(e.id)); if (!data[k].length) delete data[k]; }
    if (!SECTIONS(data).length) return [];
    for (const id of Object.keys(guest.companions)) if (taken.has(id)) delete guest.companions[id];
    data.pack.version = p.version + 1;
    return [{ ...guestRecord(data, guest), ...(p.enabled === false && { enabled: false }) }];
  });
}
