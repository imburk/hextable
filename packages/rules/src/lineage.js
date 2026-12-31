// The history of a character that travels between tables (docs/specs/portable-characters.md, Decisions 2, 3 and 6; stage P1).
//
// `lineageStep` says what one action did to a character, as entries of a closed list: numbers, pack ids, days, monikers and a few words, never
// text a person typed. A table server keeps the entries, puts them in blocks (`makeBlock`, `signBlock`) and signs the blocks; each block names
// the hash of the one before, so a block taken out, moved or changed breaks the chain. `verifyChain` reads a file's chain and says what it
// shows and no more: who signed (the official server, this one, one the table trusts, or nobody known) and whether it adds up. A signature
// says a server wrote it, never that the play was fair.
//
// Pure: no key, no clock, no storage. Keys and the day come from the caller. Hashes are the packs' own `sha256`; Ed25519 comes from Web Crypto
// (`globalThis.crypto.subtle`), which a page served without https or an old browser may lack: then `verifyChain` says `unchecked: true`.
import { canonical, sha256 } from './content/packs.js';
import { installed, using } from './content/registry.js';
import { classesOf, levelOf, validate } from './derive.js';
import { purseCp } from './market.js';
import { xpFor } from './rewards.js';

// Bounds on what is read from a file, checked before anything is hashed or verified. `depth` and `nodes` are for any value to be hashed.
export const LINEAGE_LIMITS = Object.freeze({ entries: 400, blocks: 100, keys: 8, depth: 12, nodes: 20000, string: 200 });
// The table settings a block may record, for the report "levelled at a table where ..." (compat.js).
export const BLOCK_RULES = Object.freeze(['conclusion', 'xpShare', 'passiveFind', 'vertical', 'climbing', 'cover', 'creatureCover']);
export const BORN_HOW = Object.freeze(['built', 'imported-fgxml', 'typed', 'pregen', 'table']);
export const VERDICTS = Object.freeze(['none', 'broken', 'self-reported', 'signed-unknown', 'signed-trusted', 'signed-here', 'official']);
export const SEGMENT_KINDS = Object.freeze(['arrived', 'official', 'here', 'trusted', 'unknown', 'granted', 'self', 'broken', 'empty']);

const isRec = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => Object.hasOwn(o, k);
const whole = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;

// ---------- the canonical text, and hashes ----------
// Refuses what the canonical text cannot hold the same way everywhere: a number that is not a whole one, a key every object has, and anything too deep or
// too large. A walk with its own stack, so a hostile value cannot overflow the real one.
export function plainProblem(root, limits = LINEAGE_LIMITS) {
  const stack = [[root, 1]];
  let nodes = 0;
  while (stack.length) {
    const [v, depth] = stack.pop();
    if (++nodes > limits.nodes) return 'It is too large.';
    if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean') continue;
    if (typeof v === 'number') { if (!(limits.fractions ? Number.isFinite(v) : Number.isSafeInteger(v))) return 'It has a number that is not a whole one.'; continue; }
    if (typeof v !== 'object') return 'It is not plain data.';
    if (depth > limits.depth) return 'It nests too deep.';
    if (Array.isArray(v)) { if (v.length > limits.nodes) return 'It is too large.'; for (const x of v) stack.push([x, depth + 1]); continue; }
    const p = Object.getPrototypeOf(v);
    if (p !== Object.prototype && p !== null) return 'It is not plain data.';
    for (const k of Object.keys(v)) { if (['__proto__', 'constructor', 'prototype'].includes(k)) return `It has a key "${k}".`; stack.push([v[k], depth + 1]); }
  }
  return null;
}
// Keys sorted at every depth, whole numbers only, no spaces. Throws on anything `plainProblem` refuses.
export function canonicalText(v) {
  const why = plainProblem(v);
  if (why) throw new TypeError(`canonicalText: ${why}`);
  return canonical(v);
}
export const sheetHash = (sheet) => sha256(canonicalText(sheet));
export const blockHash = (block) => sha256(canonicalText(block));
const unsigned = (block) => { const bare = { ...block }; delete bare.sig; return bare; };
const utf8 = (s) => new TextEncoder().encode(s);

// Base64 with one spelling for each value: a second spelling of the same bytes is refused, or a changed letter could go unnoticed.
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
function fromB64(s, length) {
  if (typeof s !== 'string' || s.length > 200) return null;
  try { const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); return b.length === length && toB64(b) === s ? b : null; } catch { return null; }
}
// The id of a key: the first 16 hex letters of the SHA-256 of the public key's 32 bytes. `publicKey` is base64.
export async function keyIdOf(publicKey) {
  const raw = fromB64(publicKey, 32);
  if (!raw) throw new TypeError('keyIdOf: not an Ed25519 public key in base64');
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- the shapes ----------
const CID = /^[A-Za-z0-9_-]{16,32}$/, TID = /^[A-Za-z0-9_-]{8,32}$/, KEY_ID = /^[0-9a-f]{16}$/, HASH = /^[0-9a-f]{64}$/;
const PACK_ID = /^(?=.{1,120}$)[a-z0-9]+(-[a-z0-9]+)*$/;
// A moniker is one word: letters and digits, with _ . and - inside it. Not a sentence, so nothing else can travel as one.
const MONIKER = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,31}$/u;
const XP_MOST = 1e9, CP_MOST = 1e11;
export const isCid = (x) => typeof x === 'string' && CID.test(x);
export const isKeyId = (x) => typeof x === 'string' && KEY_ID.test(x);
export const isPublicKey = (x) => fromB64(x, 32) !== null;
// A day that exists, as YYYY-MM-DD.
export function isDay(x) {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(`${x}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x;
}
const isLevel = (v) => whole(v, 1, 20), isXp = (v) => whole(v, 0, XP_MOST), isId = (v) => typeof v === 'string' && PACK_ID.test(v), oneOf = (...l) => (v) => l.includes(v);
const isIds = (v) => Array.isArray(v) && v.length <= 60 && v.every(isId);

// Every entry kind, its fields and what each may hold (Decision 3). `opt`: fields that may be absent.
export const ENTRY_KINDS = Object.freeze({
  born: { fields: { level: isLevel, how: oneOf(...BORN_HOW), by: oneOf('self', 'table') } },
  joined: { fields: { level: isLevel, xp: isXp, from: oneOf('none', 'unsigned', 'broken', 'official', 'signed-here', 'signed-trusted', 'signed-unknown'), adjusted: (v) => whole(v, 0, 999) }, opt: { fork: isCid } },
  levelUp: { fields: { from: isLevel, to: isLevel, class: isId, xp: isXp, basis: oneOf('xp', 'dm') } },
  reset: { fields: { from: isLevel, to: isLevel, basis: oneOf('dm') } },
  xp: { fields: { n: isXp, foes: isXp } },
  item: { fields: { item: isId, why: oneOf('loot', 'dm', 'taken', 'bought', 'sold', 'used', 'found') } },
  left: { fields: { level: isLevel, xp: isXp, coins: (v) => whole(v, 0, CP_MOST), kept: isIds, stayed: isIds }, opt: { standIn: oneOf(true) } },
  revoked: { fields: { n: (v) => whole(v, 1, LINEAGE_LIMITS.blocks) } },
});
// What is wrong with one record against { fields, opt }, or null. Every key is on the list.
function shapeProblem(x, { fields, opt = {} }, what, also = []) {
  if (!isRec(x)) return `${what} is not a record.`;
  for (const k of Object.keys(x)) if (!own(fields, k) && !own(opt, k) && !also.includes(k)) return `${what} has a field it should not: "${k.slice(0, 30)}".`;
  for (const k of Object.keys(fields)) if (!own(x, k) || !fields[k](x[k])) return `${what}: "${k}" is missing or is not what it should be.`;
  for (const k of Object.keys(opt)) if (own(x, k) && !opt[k](x[k])) return `${what}: "${k}" is not what it should be.`;
  return null;
}
export function entryProblem(e) {
  if (!isRec(e) || typeof e.kind !== 'string' || !own(ENTRY_KINDS, e.kind)) return 'A history entry is of a kind this game does not know.';
  return shapeProblem(e, ENTRY_KINDS[e.kind], `A "${e.kind}" entry`, ['kind']);
}
const HEAD = { fields: { level: isLevel, xp: isXp, sheetHash: (v) => typeof v === 'string' && HASH.test(v) } };
const isRules = (v) => isRec(v) && Object.keys(v).every((k) => BLOCK_RULES.includes(k) && (typeof v[k] === 'boolean' || whole(v[k], 0, 1000) || (typeof v[k] === 'string' && /^[a-zA-Z-]{1,20}$/.test(v[k]))));
const BLOCK = {
  fields: { cid: isCid, n: (v) => whole(v, 1, LINEAGE_LIMITS.blocks), prev: (v) => v === null || (typeof v === 'string' && HASH.test(v)), tid: (v) => typeof v === 'string' && TID.test(v),
    dm: (v) => v === null || (typeof v === 'string' && MONIKER.test(v)), at: isDay, key: isKeyId, entries: (v) => Array.isArray(v) && v.length <= LINEAGE_LIMITS.entries, head: isRec },
  opt: { rules: isRules },
};
export function blockProblem(b, { signed = true } = {}) {
  const what = 'A block of the history';
  const why = shapeProblem(b, BLOCK, what, ['sig']) ?? shapeProblem(b.head, HEAD, 'The end of a block');
  if (why) return why;
  if (signed && !fromB64(b.sig, 64)) return `${what} has no signature that can be read.`;
  for (const e of b.entries) { const p = entryProblem(e); if (p) return p; }
  return null;
}
// What is wrong with the shape and size of a file's `blocks` and `keys`, or null. Counts first, so the work is bounded whatever was sent.
export function historyProblem(blocks, keys) {
  const L = LINEAGE_LIMITS;
  if (!Array.isArray(blocks)) return 'Its history (blocks) is not a list.';
  if (!isRec(keys)) return 'Its keys are not a record.';
  if (blocks.length > L.blocks) return `Its history has more than ${L.blocks} blocks.`;
  const ids = Object.keys(keys);
  if (ids.length > L.keys) return `It names more than ${L.keys} keys.`;
  let n = 0;
  for (const b of blocks) { n += Array.isArray(b?.entries) ? b.entries.length : 0; if (n > L.entries) return `Its history has more than ${L.entries} entries.`; }
  for (const id of ids) if (!isKeyId(id) || !isPublicKey(keys[id])) return 'One of its keys is not a key.';
  for (const b of blocks) { const p = blockProblem(b); if (p) return p; }
  return null;
}

// ---------- what an action did ----------
const classLevels = (sheet) => new Map(classesOf(sheet).map((k) => [k.c?.id ?? '?', k.level]));
const SPENT = { sell: 'sold', used: 'used', spell: 'used' }, GAINED = { loot: 'loot', dm: 'dm', buy: 'bought' };
// How much of a share came from the foes: the share the DM left alone is split as the rewards were; one set by hand is the DM's beyond what the foes gave.
function fromFoes(ev, conclusion) {
  const x = conclusion?.xp;
  if (!x) return 0;
  const base = Math.max(0, x.base | 0), all = base + (x.bonus ?? []).reduce((n, b) => n + b.amount, 0);
  if (base === 0 || all <= 0) return 0;
  const parts = (x.fixed ?? []).includes(ev.id) ? Math.max(1, (conclusion.party ?? []).length) : 0;
  return parts ? Math.min(ev.amount, Math.floor(base / parts)) : Math.min(ev.amount, Math.round((ev.amount * base) / all));
}
// The entries one action made for one character. `before` and `after` are the creature before and after `apply()` (null when it was not there; `apply()` changes the
// game it is given, so `before` is a copy taken first), `events` what it returned. Nothing but this creature's own sheet, level and XP, and its own events, is read. A character without a sheet has no history. One that an
// `admitted` event brought gets none here: the server writes `joined`, which holds the verdict only it knows.
export function lineageStep({ before = null, after = null, events = [] }) {
  if (!after?.sheet) return [];
  const id = after.id, mine = events.filter((e) => e && e.id === id), out = [];
  const to = levelOf(after.sheet);
  if (!before?.sheet) {
    if (events.some((e) => e?.type === 'admitted' && e.id === id)) return [];
    return [{ kind: 'born', level: to, how: 'table', by: 'table' }];
  }
  // XP first: a conclusion's share is what a level-up in the same action would rest on.
  const conclusion = events.find((e) => e?.type === 'conclusion');
  for (const e of mine) if (e.type === 'xp' && e.amount > 0) out.push({ kind: 'xp', n: e.amount, foes: fromFoes(e, conclusion) });
  const from = levelOf(before.sheet), a = classLevels(before.sheet), z = classLevels(after.sheet);
  const up = [...z].filter(([k, n]) => n > (a.get(k) ?? 0)).map(([k]) => k);
  if (mine.some((e) => e.type === 'std' && e.action === `reached level ${to}`) && to === from + 1 && up.length === 1) {
    // The XP the character had for it, not what making it again rounds up to (`carryPlay` never leaves XP under the new level's).
    const had = Math.max(0, Number.isSafeInteger(before.xp) ? before.xp : xpFor(from)) + mine.reduce((n, e) => n + (e.type === 'xp' ? e.amount : 0), 0);
    out.push({ kind: 'levelUp', from, to, class: up[0], xp: had, basis: had >= xpFor(to) ? 'xp' : 'dm' });
  } else if (to !== from || a.size !== z.size || [...z.keys()].some((k) => !a.has(k)) || up.length) out.push({ kind: 'reset', from, to, basis: 'dm' });
  for (const e of mine) {
    if (e.type !== 'gear' || e.why === 'granted') continue;             // what a spell makes for a while ends with the spell: it is not a thing gained
    out.push({ kind: 'item', item: isId(e.pack) ? e.pack : 'item', why: e.taken ? own(SPENT, e.why) ? SPENT[e.why] : 'taken' : own(GAINED, e.why) ? GAINED[e.why] : 'found' });
  }
  return out;
}

// ---------- what a table server keeps beside a character (packages/server/src/chars.js) ----------
const xpOf = (c) => Math.min(Number.isSafeInteger(c.xp) && c.xp > 0 ? c.xp : 0, XP_MOST);
// The facts of a creature that entries speak of (classes and levels, XP, things held), so that a server can tell which of them an undo took back. `key` is
// 'gone' for no creature and 'typed' for one with no sheet, which has no history. Nothing here is changed.
export function factsOf(creature) {
  if (!creature) return { key: 'gone' };
  if (!creature.sheet) return { key: 'typed' };
  const s = creature.sheet, held = (Array.isArray(s.items) ? s.items : []).map((x) => String(x?.item)).sort();
  return { level: levelOf(s), xp: xpOf(creature),
    key: sha256(JSON.stringify([[...classLevels(s)].sort(), xpOf(creature), held, (Array.isArray(creature.gear) ? creature.gear : []).map(String).sort()])) };
}
// What a block's `head` says of a creature with a sheet. The sheet is hashed as a file would carry it (through JSON).
export const headOf = (creature) => ({ level: levelOf(creature.sheet), xp: xpOf(creature), sheetHash: sheetHash(JSON.parse(JSON.stringify(creature.sheet))) });
// The entry for a character that leaves. The creature is as it leaves: a send-off (stage P9) hands over the leaving copy, with `leaving` naming what stayed
// behind and whether a piece of it is a stand-in; without one it takes what it holds.
export function leftEntry(creature) {
  const s = creature.sheet, kept = (Array.isArray(s.items) ? s.items : []).map((x) => x?.item).filter(isId).slice(0, 60);
  const stayed = (creature.leaving?.stayed ?? []).filter(isId).slice(0, 60);
  return { kind: 'left', level: levelOf(s), xp: xpOf(creature), coins: Math.min(Math.max(0, Math.trunc(purseCp(creature.coins)) || 0), CP_MOST), kept, stayed, ...(creature.leaving?.standIn && { standIn: true }) };
}
// The table settings a block records, from a game's settings; undefined when there are none.
export function blockRules(settings) {
  const out = {};
  for (const k of BLOCK_RULES) if (isRec(settings) && own(settings, k) && isRules({ [k]: settings[k] })) out[k] = settings[k];
  return Object.keys(out).length ? out : undefined;
}

// ---------- making blocks ----------
// The block that follows `prev` (the last signed block, or null). `keyId`, `at` (the day) and `tid` come from the server. Throws on anything a block may not hold.
export function makeBlock({ cid, prev = null, tid, dm = null, at, keyId, entries, head, rules }) {
  const b = { cid, n: (prev?.n ?? 0) + 1, prev: prev ? blockHash(prev) : null, tid, dm, at, key: keyId, entries: structuredClone(entries), head: { ...head }, ...(rules ? { rules: { ...rules } } : {}) };
  const why = blockProblem(b, { signed: false });
  if (why) throw new TypeError(`makeBlock: ${why}`);
  return b;
}
// The text a block's signature is of, and the block with a signature (base64) on it: for a signer that holds its own key (the server's identity.js).
export const blockText = (block) => canonicalText(unsigned(block));
export const withSignature = (block, sig) => ({ ...unsigned(block), sig });
// The same block with its signature. `privateKey` is a CryptoKey for Ed25519 that may sign.
export async function signBlock(block, privateKey) {
  return withSignature(block, toB64(new Uint8Array(await globalThis.crypto.subtle.sign('Ed25519', privateKey, utf8(blockText(block))))));
}

// ---------- reading a chain ----------
const WEIGH = ['official', 'here', 'trusted'];           // whose word counts; an unknown signer weighs what a self-reported line does
const VERDICT_OF = { official: 'official', here: 'signed-here', trusted: 'signed-trusted', unknown: 'signed-unknown' };
const LOW = ['unknown', 'trusted', 'here', 'official'];
const has = (set, x) => (set instanceof Set ? set.has(x) : Array.isArray(set) && set.includes(x));

// 20 segments, one a level: { level, kind, signer, weight, bonus? }. `weight` is 1 where the official server, this one or a trusted one says so, else 0; `bonus` marks
// a level whose XP came mostly from the DM's bonus lines. `levels` is [{ kind, signer, bonus }] by level, from `replay`.
function segments(levels, level, broken) {
  return Array.from({ length: 20 }, (_, i) => {
    if (i >= level) return { level: i + 1, kind: 'empty', signer: null, weight: 0 };
    if (broken) return { level: i + 1, kind: 'broken', signer: null, weight: 0 };
    const s = levels[i] ?? { kind: 'self', signer: null };
    return { level: i + 1, kind: s.kind, signer: s.signer, weight: WEIGH.includes(s.signer) ? 1 : 0, ...(s.bonus ? { bonus: true } : {}) };
  });
}

// Plays the entries over again, block by block, and says where they do not add up. The levels a character has as each block ends, and who says so.
function replay(file, signers) {
  const problems = [], say = (m) => { if (problems.length < 20 && !problems.includes(m)) problems.push(m); };
  const first = file.blocks[0]?.entries[0], signedBorn = first?.kind === 'born' ? first : null;
  let born = { level: file.born.level, by: 'self' }, bornSigner = null;
  if (signedBorn) {
    born = { level: signedBorn.level, by: signedBorn.by }; bornSigner = signers[0];
    if (file.born.level !== born.level || file.born.by !== born.by) say('The file says it was created another way than its first record does.');
  } else if (file.born.by === 'table') say('The file says a table made this character, and no record of a table says so.');
  let st = { level: born.level, hist: Array.from({ length: born.level }, () => ({ kind: 'arrived', signer: bornSigner })), xp: 0, bonus: 0 };
  let forked = false;
  const snaps = [], gone = new Set(), copy = (s) => ({ ...s, hist: [...s.hist] });
  const add = (upTo, seg) => { while (st.hist.length < upTo) st.hist.push(seg); st.hist.length = upTo; st.level = upTo; };
  file.blocks.forEach((b, i) => {
    const signer = signers[i], back = b.entries.filter((e) => e.kind === 'revoked').map((e) => e.n);
    snaps[i] = copy(st);
    if (back.length) {
      for (const n of back) {
        if (n > i || gone.has(n)) say(`Block ${b.n} takes back block ${n}, which is not there to take back.`);
        else if (file.blocks[n - 1].key !== b.key) say(`Block ${b.n} takes back block ${n}, which another server signed.`);
        else gone.add(n);
      }
      const low = Math.min(...back);
      if (low <= i) {
        for (let m = low + 1; m <= i; m++) if (!gone.has(m) && file.blocks[m - 1].entries.some((e) => e.kind !== 'revoked')) say(`Block ${b.n} takes back block ${low} and leaves block ${m}, which came after it.`);
        st = copy(snaps[low - 1]);
      }
    }
    b.entries.forEach((e, j) => {
      if (e.kind === 'born') { if (i || j) say('It is created a second time.'); }
      else if (e.kind === 'joined') {
        if (e.fork) { forked = true; if (e.fork === file.cid) say('It is a copy of itself.'); }
        if (e.level < born.level && !e.fork) say(`It joined a table at level ${e.level}, below the level ${born.level} it was created at.`);
        // Between tables a player may change the file: levels it brings that no block covers are the player's word.
        add(e.level, { kind: 'self', signer: null });
        st.xp = 0; st.bonus = 0;
      } else if (e.kind === 'xp') {
        if (e.foes > e.n) say('An award of XP has more from foes than there is of it.');
        st.xp += e.n; st.bonus += Math.max(0, e.n - e.foes);
      } else if (e.kind === 'levelUp') {
        if (e.from !== st.level) say(`It reaches level ${e.to} from level ${e.from}, but was level ${st.level}.`);
        if (e.to !== e.from + 1) say(`It goes from level ${e.from} to level ${e.to} in one step.`);
        if (e.basis === 'xp' && e.xp < xpFor(e.to)) say(`Level ${e.to} is recorded as earned with ${e.xp} XP; it takes ${xpFor(e.to)}.`);
        add(e.to, { kind: e.basis === 'dm' ? 'granted' : signer, signer, ...(e.basis === 'xp' && st.bonus * 2 > st.xp ? { bonus: true } : {}) });
        st.xp = 0; st.bonus = 0;
      } else if (e.kind === 'reset') {
        if (e.from !== st.level) say(`The DM made it level ${e.to} from level ${e.from}, but it was level ${st.level}.`);
        add(e.to, { kind: 'granted', signer });
        st.xp = 0; st.bonus = 0;
      } else if (e.kind === 'left' && e.level !== st.level) say(`It left a table at level ${e.level}, but was level ${st.level}.`);
    });
    if (b.head.level !== st.level) say(`Block ${b.n} ends at level ${b.head.level}, but its entries come to level ${st.level}.`);
  });
  return { problems, born, state: st, gone, forked };
}

const EMPTY = { consistent: false, born: null, level: 0, blocks: [], editedSinceLastBlock: false, forked: false, unchecked: false };
const result = (verdict, problems, more = {}) => ({ ...EMPTY, ...more, verdict, problems, meter: more.meter ?? segments([], more.level ?? 0, verdict === 'broken') });

// Reads a character file's history. Never throws, and does bounded work whatever it is given.
//   trusted: the key ids this table's DM (or its operator) trusts, a Set or a list; own: this server's key id; official: the project's public key, base64;
//   content: the table's overlay (registry.js, `overlayOf`), so a sheet that names the table's homebrew is checked with it.
// `verdict` is the weakest word in the chain, so one block from a server nobody knows is never covered by the good name of the next. `consistent: false` is a chain
// whose signatures hold and whose entries do not add up; `broken` one whose signatures, links or shape do not. `unchecked: true`: this device cannot check signatures.
export async function verifyChain(file, { trusted = [], own: mine = null, official = null, content = null } = {}) {
  try { return await verify(file, trusted, mine, official, content); } catch { return result('broken', ['The record could not be read.']); }
}
async function verify(file, trusted, mine, official, content) {
  if (!isRec(file) || !isRec(file.born)) return result('none', ['There is no history.']);
  const run = (fn) => (content && installed() === null ? using(content, fn) : fn());
  let bad = [], level = 0, hash = null;
  if (isRec(file.sheet) && !plainProblem(file.sheet) && JSON.stringify(file.sheet).length <= 20000) {
    hash = sheetHash(file.sheet);
    try { run(() => { bad = validate(file.sheet).slice(0, 5); level = levelOf(file.sheet); }); } catch { bad = ['The sheet could not be read.']; }
    if (!isLevel(level)) level = 0;
  } else bad = ['The sheet could not be read.'];
  const broken = (why) => result('broken', [why], { level });
  if (!isLevel(file.born.level) || !['self', 'table'].includes(file.born.by)) return broken('It does not say how it was created.');
  const blocks = file.blocks ?? [], keys = file.keys ?? {}, shape = historyProblem(blocks, keys) ?? (isCid(file.cid) ? null : 'It has no id of its own.');
  if (shape) return broken(shape);

  // Links first (cheap), then who signed, then the signatures.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.cid !== file.cid) return broken(`Block ${b.n} is another character's.`);
    if (b.n !== i + 1) return broken(`Block ${i + 1} is missing or out of order.`);
    if (b.prev !== (i ? blockHash(blocks[i - 1]) : null)) return broken(`Block ${b.n} does not follow the one before it.`);
  }
  const signers = [], subtle = globalThis.crypto?.subtle, known = new Map();
  let unchecked = false;
  if (blocks.length) {
    let officialId = null;
    try { officialId = official ? await keyIdOf(official) : null; } catch { officialId = null; }
    for (const [i, b] of blocks.entries()) {
      if (!known.has(b.key)) {
        const pub = b.key === officialId ? official : own(keys, b.key) ? keys[b.key] : null;
        if (!pub) return broken(`Block ${b.n} is signed with a key the file does not hold.`);
        let key = null;
        if (!subtle) unchecked = true;
        else {
          if (await keyIdOf(pub) !== b.key || (own(keys, b.key) && keys[b.key] !== pub)) return broken('A key in the file is not the key its name says.');
          try { key = await subtle.importKey('raw', fromB64(pub, 32), 'Ed25519', false, ['verify']); }
          catch (err) { if (err?.name !== 'NotSupportedError') return broken('A key in the file cannot be used.'); unchecked = true; }
        }
        known.set(b.key, { key, signer: b.key === officialId ? 'official' : b.key === mine ? 'here' : has(trusted, b.key) ? 'trusted' : 'unknown' });
      }
      const k = known.get(b.key);
      if (k.key && !await subtle.verify('Ed25519', k.key, fromB64(b.sig, 64), utf8(canonicalText(unsigned(b))))) return broken(`The signature of block ${b.n} does not match what it says.`);
      signers[i] = unchecked ? 'unknown' : k.signer;
    }
  }
  if (unchecked) signers.fill('unknown');

  const r = replay({ ...file, blocks }, signers), problems = [...bad.map((p) => `The sheet cannot be played here: ${p}`), ...r.problems];
  const edited = blocks.length > 0 && blocks.at(-1).head.sheetHash !== hash;
  if (!edited && blocks.length && level && blocks.at(-1).head.level !== level) problems.push(`The last block says level ${blocks.at(-1).head.level}; the sheet it seals is level ${level}.`);
  if (!blocks.length && level && r.born.level > level) problems.push(`It says it was created at level ${r.born.level}, above the level ${level} it is.`);
  if (unchecked) problems.push('This device cannot check signatures; the server will.');
  return result(blocks.length ? VERDICT_OF[LOW.find((s) => signers.includes(s))] : 'self-reported', problems, {
    consistent: !bad.length && !r.problems.length && problems.length === bad.length + (unchecked ? 1 : 0), born: r.born, level, editedSinceLastBlock: edited, forked: r.forked, unchecked,
    blocks: blocks.map((b, i) => ({ n: b.n, signer: signers[i], key: b.key, at: b.at, level: b.head.level, tid: b.tid, dm: b.dm, ...(r.gone.has(b.n) ? { revoked: true } : {}) })),
    meter: segments(r.state.hist, level, false),
  });
}
